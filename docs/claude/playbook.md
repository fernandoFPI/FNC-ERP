# Debugging playbook: bug classes that have actually occurred here

Rule: when a NEW bug class is found, add an entry here (name, real example, how to spot it, how to fix).
Don't re-derive, check these first.

1. **Phantom column/table (most common).** SQL references a column/table that no migration created.
   Check names against `packages/db/migrations` before writing or trusting any SQL. Hot spots:
   `services/gateway/src/routes/mobile-sync.ts`, `services/gateway/src/graphql/resolvers.ts`, finance
   report routes. Many paths have zero tests or mock the DB, so nothing caught it. Examples:
   `createVendor` inserted non-existent `withholding_tax_type`; `journal_lines` has no
   `company_id`/`created_at` (they live on `journal_entries`); `users` has no company_id/role (use
   `user_company_roles`); `locations` is `stock_locations`; `avg_cost` is `average_cost`;
   `outbox_dead_letter_queue` is `outbox_dead_letters`; `purchase_orders.vendor_name` never existed (join `vendors`).
   Audit technique: dump `information_schema.columns` from a migrate-only DB, regex-extract
   `alias.column` from SQL template literals, cross-check.

2. **A fix can mask a second bug.** Removing the phantom column exposed `withholding_tax_rate` sent as
   NULL into a NOT NULL DEFAULT 0 column. After unblocking a crash, re-check adjacent constraints.

3. **LEFT JOIN + filter leak.** Put company/date filters in a subquery, not a second JOIN condition, or
   non-matching rows leak into SUM() (Budget vs Actual).

4. **Duplicate resolver keys.** `resolvers.ts` merges base `Query`/`Mutation` with
   `phase5QueryResolvers`/`phase5MutationResolvers` via `Object.assign`; phase5 ALWAYS wins. Check BOTH
   copies before deciding which is buggy. Past hits: missing `system_admin` checks (retry/dismiss DLQ,
   resetStuckEvents), invalid CHECK value `status='retrying'`, cross-tenant leak (`intercoStockTransfer`
   detail had no company filter). Diff top-level keys by script; the file is 20k+ lines.

5. **Duplicate GraphQL schema fields** (`rejectPO`/`cancelPO` declared twice): graphql-tools silently
   merges args instead of erroring. Look for repeated field names in `schema.ts`.

6. **Money totals recomputed in several places.** PO totals had 3 separate recalc paths (`recalcPO`,
   `applyPOEditChanges`, `setPOLineActualPrice`), only one in the original plan. Changing money logic =
   grep for every path that writes the total.

7. **Migrations that compensate balances.** When a migration disables the trigger and fixes balances,
   use an upsert mirroring `update_stock_balance()`'s `ON CONFLICT`, never a bare `UPDATE` (no-ops when
   no row exists). Dev artifacts from earlier iterations can hide this; verify on a clean DB.

8. **DB errors masked as auth failures.** `packages/auth` middleware once turned DB errors into 401;
   real failures should be 500. A mysterious 401 may be a DB problem.

9. **Stale shared package.** Fix in `packages/*/src` "did nothing": `dist/` wasn't rebuilt. Check before
   re-diagnosing logic.

10. **Dev DB ≠ prod schema.** A bug invisible on `fnc_erp_dev` (drifted) but real on a migrate-built DB.

11. **dev/test DB split.** "column does not exist" in gateway tests right after migrate → migration not
    applied to `fnc_erp_test`.

12. **Dead code vs live code.** Before fixing/removing, grep callers across `apps/web`, `apps/mobile`,
    `scripts`. procurement/interco/manufacturing REST services were dead and removed. hr, inventory,
    notifications, rental, reporting REST are MIXED-LIVE (mobile punch, worker stock-move, unread-count
    poll, maintenance, cash-flow/WHT reports): do not delete wholesale. finance and projects are live.

13. **"Dead" status that isn't.** Query real data before removing a status/field (a live PO sat at the
    "dead" status; removal was correctly abandoned).

14. **Tests that mock the DB prove nothing about SQL.** Run the real query against a migrated DB.

15. **Test script hangs.** `"test": "vitest"` = watch mode; use `vitest run`. A hang can be hidden
    because an earlier package fails first and aborts the pipeline.

16. **CI-only env failures.** Turbo strict env mode stripped env vars; invisible locally because the
    shell already had them and direct vitest bypasses turbo.

17. **Flaky tests under parallel run.** Shared fixtures/DB races. Re-run the service alone; if it
    passes, it's the harness, not the code. Add `fileParallelism:false` for 2+ test files.

18. **Save/DB failure triage.** Check column data types and DECIMAL precision/overflow before assuming a
    missing column. Browser/cPanel JS errors: consider document.ready scope and caching first.

19. **Permissions not taking effect.** Needs gateway + auth restart and re-login; identity/permission
    state is dormant until re-login.

20. **New document_attachments entity_type → also widen its CHECK constraint.** Wiring a new
    entity_type into `verifyAttachmentEntityOwnershipGW` and `entityAttachments`'s union query
    (resolvers.ts) is not enough — `document_attachments.entity_type` has a separate allow-list CHECK
    constraint (`document_attachments_entity_type_check`), rewritten additively by a long chain of
    migrations (117, 135, 171, 188, 201, 233, 264, 284, 293...). Missing it throws at insert time:
    `new row for relation "document_attachments" violates check constraint
    "document_attachments_entity_type_check"` (hit live when wiring expense_claim/expense_claim_line
    receipt attachments — fixed in migration 293). Before trusting a new entityType end-to-end, grep
    `document_attachments_entity_type_check` across migrations and add a new migration with the full
    current list plus the new value(s), same pattern as migration 284.

22. **A removed position check can silently orphan real `po_position_assignments` rows.**
    `procurement_2nd` was a real, dedicated position gating PO/Requisition price_verification
    (migration 030). A later refactor (commit 081bae3, accidentally entangled via a pathspec
    `git commit` quirk, then redone properly in f82efe5) replaced the check with organizer-or-
    admin on both PO and Requisition, and dropped `procurement_2nd` from the assignable
    `PO_POSITIONS` list (po-constants.ts) — but never touched existing `po_position_assignments`
    rows. Found live: 6 active rows, all one real employee (Nadia Saleh, scoped per-department),
    silently unchecked and unmanageable (not in the Settings UI list) ever since. The DB
    `position` CHECK constraint (migration 204) still allowed the value the whole time — nothing
    errored, it just quietly stopped mattering. Fixed by reverting Requisition's gate back to
    `userHasPositionForRequisitionGW(...,'procurement_2nd')` and re-adding it to `PO_POSITIONS`;
    left PO's gate on organizer (narrower scope, user's explicit choice). Before removing or
    replacing ANY position-based (or role-based) authorization check, query
    `po_position_assignments` (or the equivalent table) grouped by that value for real rows, not
    just grep the app code — the app layer can go quiet while the data stays live.

21. **`po_line_purchases.receipt_attachment_id` points AT `document_attachments.id`.** Every other
    attachment consumer just tags a row by `entity_type`/`entity_id`; this is the one FK that goes the
    other way, no `ON DELETE` action. Deleting the referenced `document_attachments` row without
    clearing/reassigning this column first throws `violates foreign key constraint
    "po_line_purchases_receipt_attachment_id_fkey"`. Already fixed once in `rejectTolerancePurchase`
    (delete `po_line_purchases` before `document_attachments` — that path deletes the whole purchase,
    so order alone works) but the SHARED `removeAttachment` helper (`packages/db/src/attachments.ts`,
    used by every `detachFile` call) still hit it for the "remove just one photo, keep the purchase"
    case — fixed there by nulling/promoting `receipt_attachment_id` before the delete. Any new code
    that deletes a `document_attachments` row needs to check this FK, not just assume entity_type/
    entity_id tagging is the only relationship.

23. **Two code paths for the same source_type can drift (one fixed, one not).** The worker's
    monthly `runMonthlyDepreciation` job already created 'depreciation' journal entries as
    'draft' (with `asset_depreciation_schedule.status='draft'` as an intermediate state, flipped
    to 'posted' later by `postJournalEntry`'s own source_type branch) — but
    `services/finance/src/routes/assets.ts`'s user-triggered `run-depreciation` REST endpoint,
    creating the exact same kind of entry, still inserted straight to 'posted' and skipped the
    'draft' intermediate schedule status entirely. Found while auto-posting ~20 journal_entries
    INSERT sites company-wide (now draft-first, Finance posts via the existing `postJournalEntry`
    + `finance.journals.approve` flow). Grep every `INSERT INTO journal_entries` for a given
    source_type, not just the first hit — a feature with both a scheduled job and a manual
    REST/GraphQL trigger is a classic place for the two to only get updated once.

24. **A worklist query that re-implements its action gates drifts from them.** The queue pages
    (`myRequisitionApprovalQueue`, legacy `myApprovalQueue`) each hand-wrote their own copy of
    "who can act on this stage", and the copies went stale: price_verification still routed to
    the organizer after the gate moved to `procurement_2nd` (so those holders saw nothing);
    position scope compared the CALLER's department instead of the organizer's, ignored branch,
    and treated a branch-only grant as company-wide (it matched every requisition); a department
    head matched on their own department so they saw ALL pending_approval items; `po_admin` and
    `company_admin` were missing. Symptoms: "my queue is empty though I hold the position", or a
    queue item that errors "Not authorized" when opened. Fix pattern: each queue branch must
    mirror, one for one, the mutation that leaves that stage (`userHasPositionForRequisitionGW`,
    `userIsDeptHeadForRequisitionGW`, `approveRequisition`, `hasProcurementAuthorityGW`), and
    whenever a gate changes, grep every queue/list that encodes the same rule. Regression test:
    `services/gateway/tests/requisition-queue-positions.test.ts` (one non-admin user per position).

25. **RTL (Arabic) layout and i18n conventions (apps/web).** `src/i18n` (i18next) sets `<html dir/lang>`
    on language change; the language is kept in `localStorage['fnc-language']`. In RTL work: never
    write physical `marginLeft/Right`, `paddingLeft/Right`, `borderLeft/Right`, `left:`/`right:` or
    `textAlign: 'left'|'right'` in new code. Use the logical forms (`marginInlineStart/End`,
    `borderInlineStart/End`, `insetInlineStart/End`, `textAlign: 'start'|'end'`). Exceptions that stay
    physical: viewport-coordinate popovers (`ListKit` RowMenu `left`) and `translateX` slides, which
    must be flipped by hand with `useIsRtl()` (Sidebar mobile drawer). Directional glyphs: the
    angle quotes `‹ ›` (and `« » < > ( ) [ ]`) ARE mirrored by the browser in an RTL page, so use them as they are and never swap
    them (swapping flips them back: playbook #104); arrows (`→ ←`), triangles (`▸ ◂`) and chevron SVGs are NOT mirrored and
    need `useIsRtl()`. Non-component modules
    (`lib/po-constants.ts`, `lib/procurementStages.ts`) translate with `i18n.t(key, { defaultValue })`
    so an untranslated key falls back to the English label. Tab/stage *keys* stay English internally
    and only the displayed label is translated (`PanelTabs` `labels` prop). Arabic plurals need all six
    forms (`_zero _one _two _few _many _other`). Run `node` key-parity check (en vs ar) after adding
    keys. Backend strings (approval_log `action`, error messages) are still English.
    Tests: `apps/web/src/test-setup.ts` imports `./i18n`; without it `useTranslation()` renders raw key paths
    (`req.form.newRequisition`) in any test whose component tree doesn't happen to import the i18n module.
    Module-level label maps (status/priority/purpose) can't call the `t` hook: keep the English map as the
    `defaultValue` and translate at the use site with `i18n.t(key, { defaultValue })`. Never put a `t()` result in a
    `useMemo`/`useCallback` without `t` in its deps, or it keeps the old language after a switch. Text that is
    saved to the database (e.g. auto-filled rejection reasons) stays English on purpose.
    **Six traps found while bulk-translating (Finance, Projects, HR):**
    (a) *Never compare a value that came from `t()` against an English literal.* A nested ternary had its branches
    translated while later code did `execStatus === 'On Schedule'` (colour/health flag in `ProjectDetail`), and
    Finance label/value tuples did `k === 'Original Amount'`. In English everything still works, in Arabic the
    comparison silently goes false. Keep a stable key (`execKey = 'onSchedule'`) for logic and translate only at
    display, or compare against `t(...)` of the same key. Spot it: grep `(===|!==) '[A-Z]` in converted files.
    (b) *Codemods must not extract non-prose strings.* Hex colours (`text: '#1d4ed8'`), MIME types
    (`'image/svg+xml'`), document-type codes (`CAL`, `DRG`, `OTH`) and currency codes (`USD`) were turned into
    translation getters. They need no translation and a translated one corrupts the value. Grep
    `defaultValue: "#` and `defaultValue: "[a-z]+/` after any bulk run.
    (c) *Don't match translations on alnum-normalised English.* `Planned` and `Planned %`, `Start` and `▶ Start`,
    `Drawing #` and `+ Drawing`, `Advance` and `Advance #` all normalise to the same string, so one variant's Arabic
    (with its `+`/`*`/`:`/`%`) leaked into the other (33 Finance and 22 Settings/Admin keys were wrong, e.g. FX `Rate`
    showed "النسبة %", expense-claim `Advance` showed "رقم السلفة"). Match the exact English string first; the
    loose match is only a fallback and its collisions must be audited.
    (d) *A key slug that equals a CLDR plural word* (`hdr_other`) is read as the `_other` form of `hdr`, which fails
    the six-form Arabic parity test; `tlh()` now suffixes such slugs with `Text`.
    (e) *Raw enum values rendered as text bypass every codemod.* `<Badge>{claim.status}</Badge>`, `{r.purpose}`,
    `{p.punch_type}` and `status={req.status}` show the DB value (`approved`, `in_progress`, `full_time`) in English
    even in the Arabic UI, because there is no string literal to extract (57 sites across Finance, Inventory, Projects,
    HR…). Render them with `enumLabel(value)` (`src/i18n`): English returns the raw value unchanged, other languages read
    `enum.<value>`, unknown values fall back to the raw value, so it is always safe to wrap. Add new values to the
    `enum.*` group in both locale files. Never use the label for logic. Spot new ones by grepping for JSX children
    like `>{x.status}<` / `{r.type}` / `{p.punch_type}` that are not wrapped in `t(`/`enumLabel(`.
    (f) *A guard that matches on message text silently disappears in another language.* `PayrollRunForm` blocked
    "a posted run overlaps" with `overlapWarning.includes('Cannot')`; in Arabic the run could be created over a
    posted one. State the *kind* (`'posted' | 'overlap'`) and derive both the message and the guard from it
    (regression test `payroll.i18n.test.tsx`, runs in en and ar).

26. **A new i18n key pasted into the wrong nested namespace silently falls back to the raw key.** Both locale
    files are one giant object with many same-shaped sibling namespaces (`req.bought`, `req.detail`,
    `po.detail`, `perm.reg`, …) sharing lots of identically-named leaf keys (`create`, `status`, `cancel`,
    `couldNotPrepareUpload`…). Grepping for a neighboring key like `"couldNotPrepareUpload"` and inserting
    right after it can land the new key in a *different* namespace than the one the component actually reads
    from (`t('req.detail.coveredFromInventory')` resolved to nothing because the key got added under
    `req.bought` instead — same mistake recurred for `reply`/`replyCount`, which real users hit live:
    `req.detail.reply` literally printed on screen). i18next falls back to the raw key string with no error,
    so this never fails a build or typecheck. Fix/detection: after adding a key, verify the EXACT namespace
    object it landed in with a one-off Node script — `JSON.parse` both locale files, extract every
    `t('a.b.key'` usage from the touched component via a `t\('a\.b\.([a-zA-Z0-9_]+)'` regex scan, and confirm
    each resolves inside `en.a.b` / `ar.a.b` (treating an `_one`/`_other`/Arabic six-form suffix as present if
    any `key_*` sibling exists) — not just that the string exists *somewhere* in the file. Do this for every
    new key, not just the one the user happened to report.

27. **A `query()` read for a mutation's return value, called from inside `withTransaction`'s own callback,
    races the `COMMIT`.** `withTransaction(ctx, fn)` only runs `COMMIT` *after* `fn(client)` resolves
    (`packages/db/src/transaction.ts`); `fn`'s own writes go through the transaction's dedicated `client`,
    but the shared `query()` helper used for "fetch this row to return it" patterns (`getXForReturn(id)`)
    runs on a *different* pooled connection. Calling `getXForReturn(id)` as the last line *inside* `fn` reads
    on that other connection before the transaction committed, so under Postgres's default read-committed
    isolation it sees the pre-write row — found live in `approveProductCostChange`, which returned a
    `status: 'pending'` row immediately after the same function had just set it to `'approved'`, caught by a
    test asserting the mutation's own return value (not just the DB state after). Fix: let `fn` return only
    what's needed to build the follow-up query (or nothing), call `withTransaction(...)` without `return`ing
    its result directly, and do the `getXForReturn(id)` read as a separate statement *after* `await
    withTransaction(...)` has resolved. (A `getXForReturn` called with the transaction's own `client` instead
    of the shared `query()` helper would also work, but changes that helper's signature everywhere it's used.)

28. **A document number derived from `COUNT(*)+1` breaks the moment rows leave the set.** `nextClaimNumber`
    (`services/finance/src/routes/expense-claims.ts`) numbered expense claims as `COUNT(*)+1`. Three claims
    (0023 to 0025) were moved from Al Watanyia to Nishtimani Yakam, leaving Al Watanyia with 25 claims but a
    highest number of 0028. Count + 1 gave 0026, which already existed, so every submit in that company hit the
    `(company_id, claim_number)` unique key and returned a generic 500 "Failed to submit expense claim". The route
    catches everything into one message and the form shows only `error.message`, so the user saw no cause and the
    server logged nothing. How to spot it: one company fails on every submit while others work; compare
    `count(*)` with the highest suffix per company (`max_n > count`); the Network response carries
    `error.details.code = 23505` with a `..._claim_number_key` constraint. Fix: take the highest existing suffix
    plus one inside the submitting transaction under `pg_advisory_xact_lock` (regression test:
    `services/finance/tests/expense-claim-numbering.test.ts`). The same `COUNT(*)+1` pattern is still in
    `petty-cash.ts` (`nextReplenNumber`), the gateway resolvers and `worker/src/jobs/interco-stock-transfer.ts`;
    check each before trusting it, and prefer `nextDocumentNumber` (a real sequence) for new document types.

29. **Removing a service can leave its web callers behind, silent, plus a status list that drifted.**
    Commit 297fcf5 deleted the REST `services/procurement`, including `/procurement/purchase-orders/:id/returns`.
    The three Returns screens (`PurchaseOrderDetail` Returns tab, `POReturnForm`, `POReturnDetail`) kept calling
    it, and the list call ended in `.catch(() => { /* ignore */ })`, so the tab just looked empty instead of
    failing. On top of that, the "Create Return" gate was a hard-coded status list
    (`['received','invoiced','completed','payment_pending','closed']`) that had never been updated: `received` is
    not a status any more and `goods_received` was missing, so a PO that had just received its goods (e.g.
    NF-PO-2026-0083) could not start a return even before the missing backend mattered. Fix: returns are now
    GraphQL in the gateway (`poReturns`, `createPOReturn`, …) and the web gate is one shared constant
    (`PO_RETURNABLE_STATUSES` in `po-constants.ts`, mirrored in the gateway resolvers; change both together).
    How to spot it: a feature whose list is "just empty" for everyone; grep `apps/*/src` for the removed
    service's URL prefix, and for `.catch(() => {})` around an `api.get`. Before deleting a REST service, grep
    for every caller including ones that swallow errors. Hard-coded status arrays in JSX are a drift risk: lift
    them to a named constant next to the status vocabulary (`PO_STATUSES` / `CHILD_PO_STATUSES`).
    Regression test: `services/gateway/tests/po-returns.test.ts`.

30. **A web option list that drifts from what the backend accepts, behind a silent fallback, looks like "the
    dropdown doesn't change".** ProjectDetail's inline contract form (Contract Management tab) carried its own
    billing-method list (`lump_sum`, `remeasure`, `unit_rate`, `milestone_based`, `hybrid`), separate from the
    standalone `ContractForm`'s. The database only accepts four values (`project_contracts.default_billing_method`
    CHECK, migration 021), and the gateway's `updateProjectContract` maps the incoming value through a table with
    `?? 'fixed_lump_sum'` as the fallback, so every value it didn't recognise was saved as fixed lump sum with no
    error. The user saw the billing method "not changing" (screenshot: always "fixed lump sum"). Edit also
    pre-selected the wrong option, because the stored value (`milestone`, `progress`, `fixed_lump_sum`) wasn't in
    the dropdown at all. How to spot it: a select that saves without error but reads back as one fixed value; two
    forms for one entity with their own hard-coded option arrays; a `?? default` fallback on a value map in a
    resolver. Fix: one shared list in `apps/web/src/lib/contractBilling.ts`, used by both forms, with a test that
    pins it to the DB's four values and fails if either form defines its own again
    (`apps/web/src/lib/__tests__/contractBilling.test.ts`). Related to #24 and #29 (parallel lists drifting).
    The silent fallback itself is gone too: `createProjectContract`, `updateProjectContract` and
    `createProjectInvoice` now go through `resolveContractBillingMethod` / `resolveInvoiceBillingMethod`
    (`services/gateway/src/lib/contractBilling.ts`), which reject an unknown value with a clear error naming the
    allowed ones instead of storing `fixed_lump_sum` (`services/gateway/tests/contract-billing-method.test.ts`,
    real Postgres). Same class, same form: its contract status list offered `suspended` and `terminated`, which
    `project_contracts.status` (CHECK: draft/active/completed/cancelled) rejects, so picking either failed on
    save; it now uses `lib/contractStatus.ts`. Contracts can also now be tagged `remeasure` / `unit_rate` /
    `hybrid` (migration 306, contract level only): `project_invoices.billing_method` still allows only the
    four methods `packages/billing` can build lines for, so those three are labels, not invoice types, and the
    invoice resolver rejects them. Widen BOTH the CHECK and the resolver list together, and check what reads
    the column before assuming a new value does anything.

31. **A requirement fixed on one of two paths still bites on the other (vendor receipt asked for twice).**
    In a G1 requisition the buyer uploads the vendor's receipt while sourcing (Items Bought stores it per
    purchase: entity `po_line_purchase`, category `attachment`). At receiving, the Store In detail page and the
    server's `confirmReceipt` were taught to accept that, but the jobsite delivery form
    (`ReceiptForm.tsx`, project PO with `delivery_destination='jobsite'`, which skips Store In) still demanded
    a fresh "Vendor receipt (required)" photo, so users uploaded the same receipt twice (REQ-2026-0001 /
    NY-PO-2026-0026). The jobsite path's server mutation `recordDirectDelivery` checks no receipt at all, so only
    the form enforced it. How to spot it: a user "has to upload X again" after a stage change; grep every
    place that asks for the same document (`po_receipt_document`, `vendor_receipt`) and compare their rules.
    Fix: one shared rule, `hasBuyerReceipt` in `apps/web/src/lib/buyerReceipt.ts`, used by both pages (it counts a
    `po_line_purchase` attachment, or category `po_receipt_document`, and deliberately not the PO page's
    "Delivery Photos", category `attachment` on the PO itself); the buyer's receipt now fully satisfies the
    requirement and the form says so. Tests: `lib/__tests__/buyerReceipt.test.ts` and
    `pages/procurement/receipts/__tests__/ReceiptForm.test.tsx`. Related to #23 (two paths for one thing).

32. **A UI-only bypass of a server-enforced check is a button that still gets refused; a bypass of a check the
    server never made can't be proven, only declared.** Goods receipts need a vendor receipt and a materials
    photo. `confirmReceipt` (Store In) rejects without them, so an admin "skip photos" button alone would have
    been refused by the server; the jobsite delivery path is the opposite, its photo rule exists only in
    `ReceiptForm.tsx` and `recordDirectDelivery` checks nothing. The admin override
    (`feat/receipt-photo-admin-bypass`) therefore enforces the role and reason on the server for both
    (`services/gateway/src/lib/receiptPhotoBypass.ts`: `system_admin` only, not `company_admin`; reason required;
    max 500 chars) and records every use in `po_approval_log` (action `receipt_photos_bypassed`, shown on the PO
    Log tab) and `audit_log`. `confirmReceipt` logs only what was actually skipped (nothing if both photos were
    present); for a jobsite delivery the server can only record that an admin declared it. How to spot a
    half-done override: grep where the rule is enforced (server mutation vs form) before adding a way around it,
    and make the escape hatch role-checked where the rule is enforced. Web control:
    `components/procurement/AdminPhotoBypass.tsx`, shown only to `system_admin` and only while a photo is
    missing. Tests: `services/gateway/tests/receipt-photo-bypass.test.ts` (real Postgres),
    `pages/inventory/store-in/__tests__/StoreInDetail.test.tsx`, `pages/procurement/receipts/__tests__/ReceiptForm.test.tsx`.
    Note the hidden-input `Checkbox` is invisible to `getByRole('checkbox')`; use `getByLabelText`.

33. **A deny-list of "post" statuses silently auto-approves every status added after it was written.** The gate
    deciding whether a PO edit request needs an admin (`POST_APPROVAL_PO_STATUSES`) listed the post-approval
    statuses and let everything else auto-apply. It dates from Aug 2026; the requisition-split child POs (Sept:
    `bought`, `finance_review`, `payment_pending`, `closed`) were never added, so an edit to a child PO in Finance
    review, including quantities and prices, was applied by the requester with no review: the row reads
    "approved", reviewed by the requester, "Auto-applied — PO not yet approved" (NY-PO-2026-0042, qty 1 to 2). 12
    edits on 10 POs between 6 and 21 Oct, among them `unit_price` 0.75 to 750, 300000 to 30000, USD to IQD and
    `qty_ordered` 4.7 to 40.7. Same family as #29 (a status list that drifted) but with the opposite, unsafe default.
    How to spot it: an approval gate written as a list of statuses that REQUIRE review, so a new status passes by
    omission; grep `po_edit_requests` for `reviewed_by = requested_by` with review_notes "Auto-applied", and
    `po_approval_log` `edit_applied` rows whose `from_status` is a post-approval status. Fix: invert it to an
    allow-list of the pre-approval statuses that may auto-apply (`AUTO_APPLY_PO_STATUSES`,
    `services/gateway/src/lib/poEditApproval.ts`), so an unknown or future status needs approval by default; the
    test reads every status from the `purchase_orders_status_check` constraint and fails until a new one is
    classified (`services/gateway/tests/po-edit-request-approval-gate.test.ts`, real Postgres). The requisition
    equivalent (`POST_APPROVAL_REQUISITION_STATUSES`) is complete today but is still a deny-list.

34. **A list resolver that hard-codes `[]` for a child collection makes the screen look "not working" while the data
    saves fine.** The project's Contract Management tab reads the `projectContracts` list query, whose resolver
    returned `milestones: []` and `invoices: []` without ever querying the tables (since the initial commit). Adding
    a milestone worked (row in `project_milestones`, refetch ran) but the tab said "No milestones defined" and its
    Invoices box was always empty; the Edit / Mark reached / Delete actions could never be used. Production held 2
    milestones and 5 invoices it could not display. The standalone contract page worked because it uses the
    single-contract query (`projectContract`), which does load them. How to spot it: "I saved it and it isn't
    there" where the row IS in the table; grep the resolvers for `: [],` literals on a field the page renders, and
    compare the list resolver with the detail resolver for the same type. Related: the mutation responses
    (`createProjectContract`, `updateProjectContract`, ...) also return `milestones: []`; they are not rendered, but
    Apollo merges the response into the cached contract by id, so any new screen reading those fields right after a
    mutation would flash empty. Fix: the list loads milestones and invoices for every returned contract in two
    `= ANY($1)` queries (not one per contract), and both resolvers map rows through one shared helper
    (`services/gateway/src/lib/contractRows.ts`) so they cannot drift (regression test
    `services/gateway/tests/project-contracts-list.test.ts`, including a list-versus-detail parity check). Same family
    as #24, #29 and #30 (two code paths for one thing).

35. **A test that polls for "the first row" of a multi-row, fire-and-forget write passes on a small database and fails
    on a big one.** `requisition-approval-notification-prefs.test.ts` waited until `service_outbox` held at least one
    row for the requisition, then asserted the opted-in admin was in it. The notifier
    (`notifyDeptHeadsAndAdminsForRequisitionGW`) is `void`-fired and inserts one row per recipient, one `await`ed
    INSERT after another, and its admin query is every active `system_admin` in the whole database. With a few admins
    the loop finishes inside the poll's first 100 ms sleep, so the test passed locally every time; on CI's freshly
    seeded database, with many more, the second poll caught the loop half-written (`expected [ Array(1) ] to include
    '<uuid>'`) and failed on 3 of 4 dev runs, then went green on a re-run, which is why it looked flaky. Reproduced
    locally by inserting 80 extra active system_admins (fails 2 of 3), and confirmed fixed by the same padding
    (passes 5 of 5). How to spot it: a failure whose message shows a list one element long where you expected a
    specific member; a poll that returns on `rows.length > 0`; a test that only fails where the shared DB holds more
    fixture users. Fix: poll until the row count stops changing between two polls, not until the first row appears.
    Left alone on purpose: that admin query has no `company_id` filter, so a requisition notifies the system_admins
    of every company; whether that is intended for platform admins is a product decision, not a test fix.

36. **A history record that stores only the ids of rows it then deletes can never say which row it was.** A PO edit
    request kept `changes.lines.removed` as bare line ids and its line edits with no line name. While the request is
    pending the line still exists, but approving a removal deletes the `po_lines` row, so the Edit Request History could
    only ever say "1 line removed" or "line qty ordered 1.0000 → 540", with no way to tell which line (21 of the 24
    removals already on production are unrecoverable). The reader code and the payload type already supported names
    (`description` on edits, objects on removals) but nothing wrote them, so it looked like a display problem. How to
    spot it: an audit/history entry that shows counts or ids, for rows whose action deletes or rewrites the thing it
    points at; query the stored JSON for how many entries are a bare string (`jsonb_typeof(e) = 'string'`). Fix: write
    the name, quantity and price into the payload at submission, while the row exists
    (`services/gateway/src/lib/poEditChanges.ts`), and make the reader handle every generation of payload that is already
    stored (`apps/web/src/lib/poEditChanges.ts`); old rows whose line is gone stay unnamed and the card says so.
    Related: an "auto-applied" request was recognised only by its English review note; the note is now one constant
    shared by the INSERT and the `auto_applied` flag the API returns, so the page never matches on message text (#25f).
    The requisition side had a worse case of the same payload-shape mismatch: its form sends a removed line as an
    object (`{ id, description, qty, ... }`), and the post-approval guard in `submitPOEditRequest` put those objects
    straight into a `pl.id = ANY($1)` uuid query, so removing a line from an already-approved requisition failed at
    submit with `invalid input syntax for type uuid: "{"id":...}"` and never reached the review queue. Fixed with
    `removedLineId`. When a payload field is typed as a union (`string | object`), grep every consumer of it, not just
    the function that applies it.
    Regression tests: `services/gateway/tests/po-edit-request-details.test.ts` and
    `requisition-edit-request-details.test.ts` (real Postgres), `apps/web/src/lib/__tests__/poEditChanges.test.ts`,
    `components/procurement/__tests__/EditRequestCard.test.tsx`. Both the PO and the requisition page render the one
    `EditRequestCard`.
    The card also shows what a request does to the totals, and that number is never re-computed (see #6 for what
    happens when it is): a pending request is dry-run by really applying it with `applyPOEditChanges` /
    `applyRequisitionEditChanges` inside a transaction that is always rolled back, reading every line's stored
    `total_price` before and after (`dryRunEditImpact`, `lib/poEditImpact.ts`); a reviewed request keeps the same
    before/after snapshot taken around the real apply (`changes.impact`). To preview "what would this do" without a
    second copy of the arithmetic, run the real code and roll back; it also returns the real error when approving would
    fail (no stock source, no exchange rate, a line already bought against). The apply functions must touch the database
    only through their own client for this to be safe: check that before reusing the trick on another action. A first
    version of this card copied the Cost Change Approvals panel (source / if approved / if rejected) onto edit requests
    with generic sentences that said nothing about the request being reviewed; ask what the reviewer has to decide, not
    what a neighbouring screen shows.

37. **`eslint --fix` on a legacy file reformats the whole file.** Most of `apps/web` was never run through prettier
    (`PurchaseOrderDetail.tsx` alone reports ~5,000 prettier findings), and ESLint runs prettier as a rule, so
    `eslint --fix` on a file you only meant to touch in one place rewrote ~10,000 lines (and once reformatted an
    unrelated query in `graphql/inventory.ts`). Use `--fix` only on files you created. For an existing file, lint
    without `--fix` and look only at findings inside your own changed line ranges (`git diff -U0` hunks), then fix those
    by hand. On this Windows checkout (`core.autocrlf=true`) also pass
    `--rule '{"prettier/prettier":["error",{"endOfLine":"auto"}]}'`, otherwise every line reports `Delete ␍`.
    Check `git diff --stat` after any auto-fixer: a one-line change that shows thousands of lines is the tell.

38. **Making a column nullable without checking the GraphQL type that exposes it.** Migration 308 dropped NOT
    NULL on `purchase_orders.subtotal`/`total_amount` and `recalcPOTotalsGW` began writing NULL for a
    mixed-currency or line-less PO, but `PurchaseOrder.total_amount` stayed `String!`. GraphQL does not return a
    NULL for a non-null field: it nulls the nearest nullable parent. `purchaseOrder(id)` and `myPOQueue` came
    back `null`, a row of `purchaseOrders` became `null` (the web filters null rows, so the PO silently
    vanished from the list), and `requisitionChildPurchaseOrders` is `[PurchaseOrder!]!`, so ONE mixed child PO
    nulled the requisition's whole Child POs list. It shipped because every gateway test calls the resolver
    functions directly (`resolvers.Query.purchaseOrder(...)`), which never runs the schema's nullability
    checks, and the web tests mock Apollo. How to spot it: a migration that drops NOT NULL, or any new code path
    that can write NULL; then grep `schema.ts` for the field and every `!` on it, and `[Type!]!` lists that
    return it. Fix: make the field nullable and read the per-currency figure instead (`lib/poTotals.ts` on the
    web is the one place that decides what to show). Test it at the GraphQL layer:
    `services/gateway/tests/po-mixed-currency-graphql.test.ts` runs the real `ApolloServer({ typeDefs,
    resolvers }).executeOperation` against real Postgres with the selection sets the web sends. Do not build the
    schema yourself with `graphql()` + `makeExecutableSchema` in a vitest file: it loads two copies of `graphql`
    (`Cannot use GraphQLSchema ... from another module or realm`). Related to #14 (tests that skip the layer the
    bug lives in) and #34 (a screen that looks empty while the data is fine).

39. **A rollback note that says "backward-compatible" without checking what the migration removes.** The
    release notes called a code-only rollback safe because "nothing the old code read was removed or renamed".
    Migration 309 drops `fx_to_budget()`, which the previous release's `project` query calls, so rolling the code
    back would have broken every project page; it also said the deploy pipeline had a backup step, and
    `deploy.yml` has none. How to spot it: for every `DROP` / `RENAME` / `SET NOT NULL` / view rewrite in a
    migration, `git grep` the PREVIOUS release's commit for the name (`git grep -n fx_to_budget <prev-sha>`).
    If anything uses it, the rollback section must say "no code-only rollback past migration N" and name the
    only real options (fix forward, or restore a dump taken before the migration). Confirm a backup claim in the
    workflow file, not in the notes.

40. **A shared table that forces every cell onto one line hides columns on any screen narrower than its longest
    value.** `components/ui/Table.tsx` set `white-space: nowrap` on every body cell, so a single long text value sets
    the width of the whole table; anything wider than the card sits behind a horizontal scrollbar at the bottom of the
    list (the component's own `maxHeight` comment describes it). On the requisition Lines tab the item names are
    supplier catalogue descriptions of 100+ characters ("110-003-019 UNIVERSAL SLIM WC SEAT MODEL 2 - ROUND FORM
    (DUROPLAST, SOFT-CLOSING, DETACHABLE METAL HINGE, TOP FIXING)"), and at pending approval the table has eight
    columns (flag, #, item, qty, from stock, store / market / verified price), so on a normal laptop the user saw
    flag, #, item and a clipped "Qty" and none of the prices. It looked fine for the developer on a wide monitor, and
    an earlier workaround (the flag checkbox moved to the leftmost column "because only leading columns are guaranteed
    visible") treated the symptom. How to spot it: "the columns don't fit on his screen but they do on mine"; open the
    page in a narrow window (or at 125 to 150 % zoom) with a realistic, long value in the free-text column. Fix: an
    opt-in column option, `wrap: true` (with a `minWidth`), so only the free-text column wraps and every numeric
    column stays on one line; nothing changes for the ~90 other tables. `overflow-wrap: anywhere` is deliberate (it
    lets a long part number break too), which is why `minWidth` is needed: without it the column could collapse to a
    sliver. Other tables with long free text (PO lines, Items Bought, stock moves) have the same cells and have not
    been checked. Tests: `components/ui/__tests__/Table.test.tsx` and `RequisitionDetail.test.tsx`; these prove the
    style, not the pixels (jsdom has no layout), so check a narrow window by eye after changing a table.
    Why a wide window can still be too narrow: `useBreakpoint` (phone / tablet / desktop) reads `window.innerWidth`,
    but the Lines table lives in the right-hand panel next to the Next Step panel, so on a 1440px window it can be
    about 700px wide while the hook says "desktop". Anything that must adapt to the room a table actually has needs the
    width of its own container (a `ResizeObserver`, as `ScrollFadeRow` does), not the window's.
    The Lines table now lets the person choose its columns and row spacing (`useTableView`, `ColumnsMenu`,
    `DensityToggle`). The choice is kept in `localStorage` per user and per table (`fnc_table_view_v1_<user>_<table>`),
    and only the columns the person actually switched are stored, as overrides of each column's default; storing the full
    list would freeze stage-dependent columns (store price) and hide any column added later.

41. **Two screens on one page can define "received" differently.** On a PO at Goods received, the Next Step coverage
    list counts a line as fulfilled when `qty_received + qty_from_stock >= qty`
    (`PurchaseOrderDetail.tsx`, `const fulfilled = Math.min(ord, rcv + fromStk)`), while the Lines table's Received
    column counts only `qty_received >= qty`. A line covered entirely from stock therefore reads 100 % in the panel and
    "0/n received" in the table. Found while designing a combined "9 of 11 lines fully received" summary, which needs one
    answer; NOT fixed yet (changing it changes what users see, so check real data first: lines with
    `qty_from_stock > 0` on POs that are past receiving). Same family as #23 and #34 (two code paths for one thing): when
    a number is shown in two places, put the rule in one function both call, with a test that feeds it a
    from-stock line.

42. **A popover drawn inside a `Card` is clipped by the card.** `components/ui/Card.tsx` sets `overflow: hidden`
    (line 56), so anything absolutely positioned inside it that sticks out past the card's own edge is cut off. The
    Lines table's "Columns" menu showed only its first five tick boxes on a one-line purchase order (the card was only
    as tall as the table) and looked like a broken list; on a long order it looked fine, so it was missed. How to spot
    it: a menu, tooltip or date picker that is complete on a big screen or a long page and cut at a straight edge on a
    small one; look for `position: 'absolute'` inside a `Card`. Fix: draw it with `createPortal(…, document.body)` and
    `position: 'fixed'`, placed from the trigger's `getBoundingClientRect()` (right edge in English, left edge in
    Arabic, never off the window, flipped upward when there is no room below, `max-height` with its own scroll,
    repositioned on window resize and ancestor scroll). A portal leaves the natural Tab order, so move focus into it
    on open and back to the trigger on Escape (React still sends the portal's key events to the component that owns
    it). `SearchableSelect` and `Modal` already portal; `components/ui/Dropdown.tsx` is absolutely positioned with no
    portal and has not been checked for the same clipping. Tests: `ColumnsMenu.test.tsx` ("where the list appears").
    The same screen also had the Next Step panel and the Lines table both set to `flex: 1 1 460px`, so each took half
    of a wide screen; the lines are now `40 1 460px` against Next Step's `4 1 460px` (Next Step about 535px on a wide
    screen; they still wrap and stack at the same window width). Equal `flex-grow` on two columns means "split the room in half", which is rarely intended
    when one of them holds a table.

43. **"The store price" is two different figures, and a field added to a shared line type has two builders.**
    A request for "the price of the item saved in inventory, not the store price" had a trap in the word: a line's
    `store_price` (`po_lines.store_price`) is what the store keeper typed on THAT line while pricing it, whereas the
    inventory figure is the catalog product's own Cost (`products.standard_cost` + `cost_currency`), the one Cost
    Change Approvals manages. Showing `store_price` would have answered a different question. The new
    `inventory_cost` / `inventory_cost_currency` come from the `products` join in BOTH line builders (the PO lines SQL
    and the requisition lines SQL), because the GraphQL type `POLine` serves both pages; adding it to one builder
    leaves the other page's column silently empty (same family as #23 and #34). Three data rules that the cell has to
    respect: `standard_cost = 0` means "never recorded" (the SQL uses `NULLIF(p.standard_cost, 0)`, so it arrives as
    null and shows a dash, never "0 USD"); a cost can be saved with no `cost_currency` (about 2,000 Nishtimani
    Factory products from legacy imports), which is shown with a "currency not set" tag and never given a guessed
    currency; and a product cost is often in a different currency than the line (about a third of recent lines), so it
    is never converted, compared or added into a total (no cross-currency conversion in this system). How to spot the
    mistake: a "reference" column that equals a number already on the line, or a column that is filled on one page and
    empty on the other. Tests: `services/gateway/tests/po-lines-inventory-cost.test.ts` (real Postgres, through
    `ApolloServer.executeOperation`, both `purchaseOrder` and `requisition`, including another company's user and a
    cost that changes after the line was made), `components/procurement/__tests__/InventoryCost.test.tsx`, and the
    "inventory cost" blocks in `poLinesView.test.tsx` and `RequisitionDetail.test.tsx`.

44. **A delivery-destination check was allowed to switch off the Store Out for stock-covered lines, and a wrong first
    fix then hid the gap.** The business rule (stated by the user, not derived from the code): the delivery
    destination only decides what happens to PURCHASED goods (to inventory: a Store In; to the jobsite: straight to the
    jobsite, no Store In). Anything covered from inventory ALWAYS gets a draft Store Out that reserves its quantity until
    it is confirmed; confirming deducts it and releases the reservation. The destination is chosen when the requisition
    is created, long before approval, so it can never be a reason to skip that Store Out. The code did the opposite:
    since August (`e40d5a0`) `issueStockForRequisitionLines` and `issueStockForPOLines` return early for a project
    document delivered to inventory ("isn't consuming anything yet"), so those stock lines got no Store Out. Found live:
    REQ-2026-0075 (9 stock lines, 72 units; STEEL-018: 18 units reserved, available 0, nothing to confirm). Scale on
    production: 7 project requisitions delivered to inventory, 40 stock lines, about 1,885 units with no Store Out line
    and 0 issued (4 open, 253 units, still reserved; the other 3 are pre-G1 `REQ-MIG-*` imports, see below); jobsite
    requisitions work (28 of 29). Because project cost is posted when a Store Out is confirmed, those projects were never charged for that
    stock, and a Store Out made by hand with no `po_line_id` can draw only the UNRESERVED part, so nobody could issue the
    reserved units manually either. Second gap, any destination: a buyer can "resolve a line from stock" at Items Bought
    (`resolveRequisitionLineFromStock`); it reserves the stock but creates no Store Out, because Store Outs are only built
    once, at approval (REQ-2026-0010, 0.1 unit, stuck in Sourcing since 4 Oct).
    **A wrong first fix (commit `1cdfbb6`, live on production for a few hours, then undone):** I read the skip as the
    intended rule and made the COMPLETION check ignore stock lines for that kind and release the reservation when the
    requisition completed. That would have closed REQ-2026-0075 with 72 units never issued and never charged to the
    project, and, together with the real fix (a draft Store Out per stock line), it cannot coexist: the reservation would
    be released first, so confirming the draft later fails with "Reservation mismatch". Lesson: when code and a business
    rule disagree, ask which one is right BEFORE building on either; "the code says X deliberately" (a comment, a commit
    message) is evidence of what was decided once, not of what is wanted now. A completion rule must keep waiting for
    the thing that releases the reservation.
    Kept from that commit: `materialIssues(requisitionId)` also returns Store Outs made against the requisition's child
    POs (scoped to the caller's company), and the requisition's Store Outs card shows a PO Number column.
    The real fix: the destination skip and `projectStockStaysInInventory` are gone; one function,
    `coverRequisitionStockLines`, gives every stock-covered line its draft Store Out for the part no non-cancelled Store
    Out line covers yet, so it is safe to run again. Approval, `resolveRequisitionLineFromStock` and the backfill all
    call it (one function for one rule, so they cannot drift). The PO-side `issueStockForPOLines` lost the same skip
    (no standalone project PO delivered to inventory had stock lines, so it changes no existing data). The backfill for
    requisitions approved before the fix is `services/gateway/src/scripts/backfill-stock-store-outs.ts`, compiled by the
    gateway build and run on the VPS (`tsx` is NOT installed there, only `tsc`) from `services/gateway` after sourcing
    `/opt/fnc-erp/.env`: `node dist/scripts/backfill-stock-store-outs.js --company "<company name>" --requisitions REQ-A,REQ-B`
    (`--company` is required because requisition numbers repeat across companies: REQ-2026-0047 exists in two) is a dry run (reads
    only, takes no Store Out number, refuses a requisition whose reservation is smaller than its drafts would need,
    because confirming would then fail with "Reservation mismatch"); adding `--apply --actor-email <admin>` writes one
    transaction per requisition, records the drafts and an `audit_log` row under that administrator, and running it
    twice creates nothing the second time. Back the database up first (`scripts/backup-db.sh`). It creates DRAFTS only:
    nothing moves, nothing is charged and no reservation changes until a person confirms each draft. Deliberately NOT
    run for the three completed `REQ-MIG-*` requisitions (20 stock lines, 1,632 units): they are pre-G1 historical POs
    that migration 258 moved onto synthetic requisitions, 14 of the 20 lines have no source location, only 52 of the
    1,632 units are available today, and their project already has its cost booked through other entries
    (`stock_issue`, `po_direct_delivery`), so a Store Out would fail or double-deduct and double-charge; treat them as
    history. How to spot this class: a requisition in `sourcing` whose child POs are all
    finished; compare "what does approval create for X" with "what does completion wait for for X", and look for every
    other place `qty_from_stock` is set after approval. Tests:
    `services/gateway/tests/requisition-stock-lines-completion.test.ts` (real Postgres: both destinations, fully and
    partly from stock, remainder marked short, resolve from stock, reuse of the open draft, project cost charged on
    confirm, Store Outs by child PO), `backfill-stock-store-outs.test.ts` (dry run writes nothing, refusals, apply,
    idempotence, audit, the created draft can be confirmed) and the Store Outs block in `RequisitionDetail.test.tsx`.
    Related to #23, #24 and #34.

45. **A line removal that several tables silently forbid, and a raw foreign key error as the only explanation.** Approving
    an edit request that removes a PO line ran `DELETE FROM po_lines` straight away. Twelve foreign keys point at
    `po_lines` and seven have NO delete action (`po_receipt_lines`, `stock_moves`, `vendor_invoice_lines`,
    `po_return_items`, `advance_settlement_lines`, `project_material_return_lines` and `po_lines.origin_line_id`; four
    cascade and `project_material_issue_lines` sets null), so a doomed removal
    reached the review queue and only failed when an admin clicked Approve, with
    `update or delete on table "po_lines" violates foreign key constraint "po_receipt_lines_po_line_id_fkey"` (the Edit
    Request card prints it as "Approving this would fail right now"). The requisition path had a guard for bought or
    forked lines; the PO path had none. Found live on PO-2026-0021: a 19-unit pipe line that was never received (the
    line itself said 0 received) was blocked by a row on a CANCELLED receipt (RCPT-1788941844304, 37 lines, no stock
    moves) that had nothing to do with receiving. Fix (`lineRemovalBlocks`, `assertLinesRemovable`,
    `clearCancelledReceiptLines` in `resolvers.ts`): name the real blockers in plain words at submission AND at approval,
    for POs and requisitions; receipts count by STATUS (confirmed and draft block; cancelled and reversed do not), and
    only a stock move still in effect (`superseded_at IS NULL`) blocks; see the follow-up below for what happens to the
    history of a cancelled or reversed receipt. The check is scoped to
    the PO's or requisition's own lines, so naming another document's line reveals nothing.
    **My own mistake worth keeping:** I first told the user both pending removals were "goods received" because the
    query counted any `po_receipt_lines` row and the PO status was `goods_received`. A PO's status says nothing about one
    line, and a receipt row says nothing without the receipt's status. When asked "was this received?", read the line's
    own `qty_received` AND the receipt's `status`. How to spot this class: before deleting from a table, list every FK that
    points at it (`pg_constraint`, `confdeltype`) and check each one; a delete behind an approval screen needs the same
    check at submission, or the problem is only found by the approver.
    Tests: `services/gateway/tests/po-line-removal-blockers.test.ts` (real Postgres: cancelled receipt cleared with
    the line and only that line, other receipts untouched, confirmed / draft / reversed / stock-moved / split-from /
    several reasons refused with the reason, the approval-time check for a request raised before the goods arrived and
    the plain text in the preview, no probing of another PO's lines, an untouched line still removed).
    **Follow-up, same day it shipped (NF-PO-2026-0066): the advice in the message led into a second block.** The message
    for a confirmed receipt said "reverse that receipt first". The user did, with the real `reverseReceipt`, and the
    removal was refused again: a reversed receipt keeps the receipt and its stock moves as history (both moves
    superseded, netting to zero) and the first version treated that history as a blocker. A refusal that tells the user
    how to fix it must be tested along that exact path, with the real mutations (receive, confirm, reverse, then
    remove), not with rows inserted by hand; the hand-built "reversed" fixture is what let the dead end through. Rule
    now: a reversed or cancelled receipt does not block, and a stock move blocks only while it is in effect. When such a
    line is removed its history is DETACHED, never deleted (`detachDeadLineHistory`): the line's rows leave the
    receipt, and the stock moves that still point at the line or its receipt lines keep every amount, quantity,
    location and date and only lose the two link columns (`po_line_id`, `po_receipt_line_id`), which is allowed on
    superseded moves only (the ledger is append-only; `stock_moves` has an insert trigger for balances and no update
    guard). The old links are written to the edit request (`changes.detached_history.stock_moves`) so they stay
    recoverable. The preview (`dryRunEditImpact`) runs the same code inside its rolled-back transaction, which is why
    the detach must go through the apply function's own `client` and never the shared `pool`. A mutation check caught a
    gap in the first set of tests: both live-move tests linked the move through the line AND the receipt line, so
    either half of the check alone passed; each path now has its own test (a Store Out leaves a move linked to the line
    only).

46. **A screen built around the old parent document silently hides everything made under the new one.** Material
    Returns were scoped to a Purchase Order (migration 272): `returnableMaterialIssueLines` filtered `pmi.po_id IS NOT
    NULL` and `createMaterialReturn` took a required `poId`, with a comment saying a Store Out with no PO "can never be
    completed through this flow". After the requisition split (G1) the Store Out for a stock-covered line is made
    against the REQUISITION (`project_material_issues.requisition_id`, no `po_id`), so none of them could be returned:
    the dialog said "nothing outstanding on any purchase order" and nothing errored (Nishtimani Yakam, PLMB-727,
    SO-00004 / 00008 / 00014, 12 units issued from the central warehouse; 50 of 289 issued Store Outs on production
    belong to a requisition). The filter was deliberate and commented, which is why it survived: a comment records what
    was decided once, not what is wanted now (same lesson as #44). How to spot it: a feature scoped by `po_id` that
    "finds nothing" for recent documents; grep the resolvers for `po_id IS NOT NULL` and required `poId` inputs and ask,
    for each, what the requisition equivalent is. Store Out numbers repeat across companies (SO-00004 exists in both
    Nishtimani Factory and Nishtimani Yakam), so identify a Store Out by company and project, never by number alone.
    Fix: migration 310 adds `project_material_returns.requisition_id` (CHECK: never both parents); a return hangs off
    exactly one of PO / requisition; the project cost offset reverses the Store Out's OWN `project_id` (what
    `issueMaterialIssue` charged), not the parent's; the list and the mutation response now share one SELECT and one row
    mapper (`MATERIAL_RETURN_SELECT`, `mapMaterialReturnRow`) so they cannot drift (#23, #34). The cross-company return
    path (`postCrossCompanyMaterialReturnMove`: stock back into the central warehouse, a posted transfer and a PENDING
    reversing bill for Finance) already existed and had no test; it now has one. Still not returnable, on purpose: the
    156 manual Store Outs that have neither a PO nor a requisition (no parent to hang a return on; separate decision).
    Same session, same screen: cross-company stock-move notes carried the raw company id ("Store Out SO-00014 to company
    00000000-0000-0000-0000-000000000001"); they now use `companyNameForNote`. Writing that fix also showed
    `createIntercoStockTransfer`'s receiving-side note said "from company <caller>" even when the source company was a
    different one (central warehouse or system_admin initiating); it now names the real source. Existing rows keep the
    old text (stock moves are an append-only ledger; not rewritten). Tests:
    `services/gateway/tests/material-return-requisition.test.ts` (real Postgres: same company and cross-company, over-
    return, two-step return, another company's user, wrong-requisition line, PO-delivery line, notes) and the
    "requisition Store Out" tests in `apps/web/src/pages/inventory/__tests__/inventory.test.tsx`; the three fixes that
    matter most (the PO-or-requisition filter, the company name in the notes, the web submit by requisition) were each
    checked by undoing them and watching the matching tests fail.

47. **An upload check that compares the file's extension with the browser's content type refuses real files when the
    list of accepted types is the textbook one, not the one browsers send.** Uploading a bid archive to the Bidding
    stage failed with `INVALID_FILE: File extension .rar does not match content type application/x-compressed`.
    `validateFile` (`packages/storage/src/validate.ts`) cross-checks the extension against `EXTENSION_MIME_MAP` as a
    spoofing defence, and it runs even for the blocklist-only `attachment` category. The map listed only the
    registered names (`application/vnd.rar`, `application/x-rar-compressed`), but a Windows browser reports
    `application/x-compressed` for `.zip`, `.rar` and `.7z` once WinRAR or 7-Zip has registered the extension, so the
    same file passed or failed depending on which tools were installed on the user's PC. The error showed `.rar` while
    the user said "zip file": read the extension in the message before assuming what was uploaded. Nothing caught it
    because `validate.test.ts` had no archive case at all. Fix: `application/x-compressed` added to the three archive
    entries, with tests for each, for the still-refused cases (`fake.pdf` sent as an archive type, `.rar` sent as
    `image/jpeg`, the `contract` category) and a check that undoing the fix fails exactly the three new tests. (Superseded
    by #50: a file whose type the browser could not determine, sent as `application/octet-stream`, is no longer a mismatch.) How to spot it: "this file won't upload but a colleague's will"; the message shows the
    type the browser sent, so add THAT type to the map rather than loosening the check. Related to #30 (a web or
    server list that drifted from what actually arrives). Rebuild `packages/storage` and restart the gateway for it to
    take effect (#9).

48. **A write action guarded only by "logged in" while its permission key sits unused, and a re-assignment that
    silently re-prices stock.** `createIntercoStockTransfer` (the Inter-company > Stock Transfers form) moves stock
    out of one company into another, yet it checked only that the caller was authenticated. The registry already
    had `interco.stock_transfers.edit` (`packages/permissions/src/registry.ts`) but nothing read it: the route and the New Transfer button
    asked only for `view`, so any user could send their own company's stock to ANY company by calling the mutation
    directly. Zero manual transfers had ever been made on production (only 25 automatic ones from Store Outs), so
    nothing had exposed it. How to spot it: for every `*.edit` key in the permission registry, grep for a consumer
    (`requirePermGW(... 'key'`, `withPerm('key'`, `can('key'`); a key with none is a guard that was never wired.
    Fix: the mutation now needs that permission (admins pass) AND the right to act in the destination company
    (`callerHasCompanyAccessGW`: a system admin, or an active role there; a company admin of the source alone is
    not enough), the route and the button follow the same key. Still open on that mutation: the destination
    location is not checked to belong to the destination company, and it checks on-hand but not on-hand minus
    reserved. Tests: `services/gateway/tests/interco-stock-transfer-permission.test.ts` (real Postgres: no
    permission, view-only, no destination access, company admin without a destination role all refused with the
    stock untouched; editor with both roles and a system admin succeed) and the New Transfer button block in
    `apps/web/src/pages/interco/__tests__/interco.test.tsx`.
    The same work produced the one-off `services/gateway/src/scripts/consolidate-stock-into-central.ts`: the group
    now keeps ONE inventory, in Nishtimani Factory (`docs/claude/domain.md`), so what other companies still hold is
    folded into it with two plain stock-ledger entries (source type `company_consolidation`), no bill, no price,
    no journal. Three traps it had to respect. (1) Items are never matched across companies by SKU: all 77 SKUs
    that Yakam and Factory share are DIFFERENT items (KIT-004 is Kleenex in one, chicken in the other), so an
    item the destination does not own refuses the run. (2) Stock is valued at its LAST cost, and a move's cost
    replaces the location's cost (migration 283's trigger): moving 4 units at 20 into a location holding 6 at 10
    makes all 10 read 20. A re-assignment must not re-price what is already there, so the incoming entry takes the
    destination's own cost and currency when it already holds the item (my first test assumed a weighted average
    and failed, which is how it showed). (3) `logAudit` swallows its own errors, and a failed statement inside a
    transaction turns COMMIT into a silent ROLLBACK, so the script re-reads the committed rows before reporting
    success. Run as a dry run first; `--apply` is all-or-nothing per company, unless `--skip-blocked` is given
    (move what can move, report the rest as LEFT BEHIND, run again later). `--create-missing-items` copies an item the
    destination does not own into its catalog instead of refusing it: always a NEW item (a copy keeps the source SKU only
    if the destination has none like it, otherwise it takes the next number of the destination's own store sequence,
    the same numbering as the Add Product form; the dry run previews the number without using it up). Found on
    production: all three Yakam-owned items with stock (FACT-001, GEN-004, GEN-023) had a DIFFERENT Factory item on the
    same SKU, so none could keep its SKU. A refused `--apply` once printed `APPLIED` in its closing line (the label
    keyed on the flag, not the status); read the status and the database, not that word. Tests:
    `services/gateway/tests/consolidate-stock-into-central.test.ts` (31; the safeguards were each mutation-checked, except
    the final left-behind-count post-check, which correct operation never trips).

49. **Mutation-checking by swapping in `git show HEAD:file` can corrupt the file on Windows.** The check "put the
    original back, run the tests, restore the fix" is right, but `git show HEAD:file | Set-Content -NoNewline`
    joins the array of output lines with nothing between them, so a 40,000-line file became one line (and the
    tests failed to PARSE, which looks like a pass for the mutation and proves nothing). The fix was restored from
    a saved copy and checked byte-for-byte (`cmp`, and `git diff --stat` showing only the intended lines).
    Do it this way instead: save a copy of the fixed file first, write the original with
    `cmd /c "git show HEAD:path > file"` (bytes preserved) or edit a copy with `String.Replace`, run the tests
    inside `try { ... } finally { restore the copy }`, and read the failing test NAMES, not just "failed".

50. **"Allow all file types" is four separate restrictions, and relaxing one leaves the others.** The Bidding
    Stage packages, Attachments and Preliminary Engineering tabs each limited what could be uploaded in a different
    place. (1) The browser's file dialog: `accept=".zip,.rar,.7z"` on the bid packages, an `ACCEPT` list on Attachments
    (`.xlsx,.pdf,.doc…`), and `input.accept = '.pdf,.dwg,…'` on Preliminary Engineering (Client Documents already used
    `*/*`). (2) The type the page sends: Attachments and the two Bidding uploads sent the raw `file.type`, which is `''`
    for any type the PC has no program registered for (a `.dwg` or `.rvt` without the CAD software), and the gateway
    rejects an empty `mimeType` (`z.string().min(1)`), while a request with an empty `Content-Type` is not read as a
    body at all; the other pickers already sent `file.type || 'application/octet-stream'`. (3) The server's
    extension-versus-type cross-check (`validateFile`), which refused a known extension (`.pdf`, `.docx`, `.zip`…)
    whose declared type was `application/octet-stream`, although "unknown" cannot be a spoof of another type. (4) The
    server's deliberate blocklist (`.exe .bat .cmd .sh .ps1 .js .php .py .rb .pl .vbs .jar .com .scr`, and
    `.html .htm .xhtml .shtml .svg`, the last group because a previewed upload would run script); that one was NOT
    relaxed, see the decision recorded with the change. How to spot it: "it only fails for some files"; in the Network
    tab a 400 `VALIDATION_ERROR` means an empty type, `INVALID_FILE` means the server check. Fix: one helper,
    `uploadMimeType(file)` (`apps/web/src/lib/uploadMimeType.ts`), used by every upload in those tabs; no `accept`
    filter on them; `validateFile` skips the cross-check for `''` / `application/octet-stream` (categories with a fixed
    allowlist, e.g. `contract`, still refuse it). Other `/files/upload-url` callers still send the raw `file.type`
    (`ExecUploadButton`, the machinery photo, `FileAttachments`, the HR/PO/receipt forms): switch them to the helper when
    they are touched. Tests: `packages/storage/tests/validate.test.ts` (unknown type accepted for nine real cases,
    blocked extensions still blocked, spoof check intact, fixed-allowlist categories unaffected; undoing the rule fails
    7), `apps/web/src/lib/__tests__/uploadMimeType.test.ts`. Follow-up, same day (`some ZIP types still not accepted`): the three archive
    extensions now share ONE family of type names (`ARCHIVE_MIME_TYPES`: zip, x-zip-compressed, zip-compressed, x-compressed,
    x-rar, vnd.rar, x-7z-compressed, gzip, tar…) because the name a PC reports depends on which program registered the
    extension and people rename one format to another; anything that is not an archive type (`image/jpeg`,
    `text/html`…) is still a mismatch, and the refusal text names the extension and the type. Production data: 140
    ZIP uploads have worked, all `application/x-zip-compressed`, the largest 49.1 MB, and the one RAR `x-compressed`. The
    real ceiling for ANY file is 50 MB: nginx `client_max_body_size 50m` (`/etc/nginx/sites-enabled/fnc-erp`) and the
    gateway upload proxy `express.raw({ limit: '50mb' })` (`routes/files.ts`) both stop a bigger body before the
    application sees it (nginx answers 413 with an HTML page), while `MAX_FILE_SIZE_BYTES` says 250 MB, so the server's
    own size message never appears first. The gateway request log records neither 400 refusals nor 413s, so a failed
    upload leaves no trace on the server: the screen has to say why. Every upload toast in the four tabs now appends the
    server's message or the 50 MB limit (`uploadFailureMessage`, `apps/web/src/lib/uploadMimeType.ts`) instead of a
    bare `Upload failed`. Related to #47 (the same validator) and #30 (a list in the
    page that drifts from the server's).

51. **`<Trans>` keys that never got any text print the raw key on screen, and a build never notices.** The Bidding
    Stage drop area showed `proj.detail.dropZipHereOr` and the Attachments tab `proj.detail.dropFileHereOr` /
    `willBeTaggedAsExcelPdf`. The i18n codemod turned JSX text with a highlighted part into
    `<Trans i18nKey=… components={[<span/>]} />` but never wrote the matching strings: `proj.detail` has no value with a
    `<0>…</0>` in it in either language. A scan of `ProjectDetail.tsx` found 26 such keys (all `<Trans>`; the plain
    `t('…')` keys were complete); the five on the upload areas are fixed, 21 remain (`isCurrentlyWorkingOnThisDocument`,
    `supersedingMarksTheCurrentAsBuilt`, `typeToUnlockTheConfirmButton`, `workPackage`, `voRef`, `ptw`, …). Same family as
    #26 (a missing key falls back to the raw key, silently) but a different cause: not the wrong namespace, no text at all.
    How to spot it: a label on screen that looks like a dotted code. Detect it with a script, not by eye: collect every
    `t('a.b.c'` and `i18nKey="a.b.c"` in the file and check each resolves in both locale files (treat a `key_*` plural
    sibling as present). Fix: add the text to BOTH files with `<0>{{value}}</0>` where the component puts its highlighted
    part, then render the real `<Trans>` in each language and assert there is no `proj.detail` in the output and the
    highlighted word sits in the `<0>` span (`apps/web/src/i18n/__tests__/uploadAreaKeys.test.tsx`; removing a key fails
    it). Run the scan for any file that a codemod touched before trusting its translations.

52. **A list built on one `entity_type` shows only what was uploaded through that screen, while the project's files
    live in twenty places.** The project's Attachments tab read `/files/attachments?entityType=project`, so it listed
    only files uploaded through itself. Every other tab keeps its files elsewhere: Client Documents in
    `project_client_documents.file_id`, Preliminary Engineering in `engineering_documents.file_id`, the bid packages,
    deliverables and technical queries as `document_attachments` rows of their own entity types (`bid_package_technical`,
    `bid_package_commercial`, `bid_deliverable`, `tq`), meetings, drawings, punch photos, transmittals, RFIs, NCRs,
    contract and invoice documents, and so on. AW-PRJ-2026-0080 had a Client Document (a WhatsApp image) and the Attachments
    tab said "0 documents". On production only 1 file in the whole system had ever been attached through that tab,
    against 198 in Client Documents and 152 bid packages. How to spot it: "it is in the other tab but not here"; compare
    the entity types in `document_attachments_entity_type_check` and every `file_id` column
    (`information_schema.columns`, name ending `file_id`) with what the screen queries. Fix: one GraphQL query,
    `projectFiles(projectId, tabs)`, over one registry (`services/gateway/src/lib/projectFiles.ts`: one entry per kind of
    file, tagged with the project tab it lives in). Rules it keeps: the project's own view guard
    (`requireProjectViewGW`); a tab's files only to a caller holding the permission that tab's own queries already
    require (`PROJECT_FILE_TAB_PERMISSION`: client_documents, engineering, bidding, meetings, contracts, handover,
    execution, attachments), so it never shows more than the tabs do; bid-pricing files (the Commercial bid package,
    supplier quotations, contract and invoice documents) are kept from a plain technical team member exactly as the
    Bidding tab hides its Commercial sub-tab (`canSeeProjectCommercialFilesGW`: an admin, the PM, a holder of
    `projects.edit`, or anyone who is not a technical member sees them). The page asks only for the tabs the viewer can
    open (`lib/projectFiles.ts`), each file shows where it came from with a link to that tab, and only a file uploaded
    through the Attachments tab (it has an attachment id) can be removed there. Deliberately NOT in the list: files that
    belong to procurement, inventory or finance documents (`purchase_order`, `po_receipt`, `po_line_purchase`,
    `po_return`, `material_issue`, `expense_claim*`, `journal_entry`, `vendor`, `employee`, ...), which stay in their own
    modules. To add a new place that takes uploads: one registry entry plus one seeded row in the test, which fails
    until every registered source returns its file. The machinery photo of a daily report is queried but not seeded
    (it needs a purchase order). Tests: `services/gateway/tests/project-files.test.ts` (real Postgres, one real file
    per source, so a wrong column fails there; per-tab permission, the Commercial rule, deleted and other-company
    files, newest first), `apps/web/src/lib/__tests__/projectFiles.test.ts`, and
    `apps/web/src/pages/projects/detail/__tests__/AttachmentsTab.test.tsx` (renders the real tab; `AttachmentsTab` is
    exported only for that). Related to #34 (a list that is empty while the data is fine) and #23 (one thing, several
    code paths). Lint trap met on the way: `@typescript-eslint/non-nullable-type-assertion-style` rewrites
    `x.closest('…') as HTMLElement` into `x.closest('…')!`, which `no-non-null-assertion` then forbids, and the `!`
    leaves the type as `Element`; use `closest<HTMLElement>('…')` and throw if it is null.

53. **A fixed-position page decoration (the stamp) over a page whose length was decided by a row count.** On the
    letterhead invoice (`apps/web/src/lib/invoiceHtml.ts`, printed from the Invoice > PDF tab) the company stamp is
    `position: fixed; bottom: 43mm`, so it repeats at the same spot on EVERY printed page (about 43 to 77 mm up from the
    bottom edge, label included). Pages were cut server-side at 6 rows (`FIRST_PAGE_ROWS`), whatever those rows measured.
    A description that wraps to four lines (supplier-style text in a 170 px column) makes page 1 taller than the space
    above the stamp, so rows 5 and 6 and the "Continued on next page" bar printed on top of it. It stayed invisible for
    years only because the stamp image had a solid background that painted over the rows; the first transparent stamp
    exposed it. In the worst case Chrome cut the table at the sheet edge and the rest landed on top of the next page's
    letterhead header (reproduced on the old code: rows 5 and 6 of the user's own invoice were not on page 1 at all).
    How to spot it: text visible through a transparent stamp or logo; a layout whose page length is a constant ("6 rows")
    rather than a measurement; anything `position: fixed` in a print stylesheet (it repeats on every sheet and takes no
    room in the flow, so nothing in the flow knows to stay away from it). Fix: the generated page carries a script that
    re-paginates from real heights, filling a page with rows until the next one would end the table below
    `297 - topPadding - 85` mm and then starting a new one, and moving the totals/payment block on if it does not fit
    either. Traps met while writing it:
    (a) *Measure with the print geometry, not the screen's.* The on-screen iframe is wider and wraps less, so it
    under-measures what the printer lays out. The script switches `html.measuring` on while it measures; that class
    applies the same rules as `@media print` (A4 width, print paddings, stamp out of the flow), and both come from ONE
    function (`printGeometryCss(scope)`) so they cannot drift. The measurement gave identical splits at a 500 px and a
    1100 px viewport.
    (b) *Convert mm to px with a probe element*, not `96 / 25.4`: the verification page injects `html { zoom }` into the
    same HTML and `getBoundingClientRect` reports zoomed pixels.
    (c) *`appendChild` moves a node, it does not copy it.* My first version re-appended rows into a tbody that still held
    the old rows and silently re-ordered them (page 1 came out empty). Empty the old tbody first.
    (d) *A flag measured for the last element has to be undone when that element moves.* The final row is measured without
    the "continued" bar; when it overflowed to a new page, the page it left kept no bar. A unit test on the page
    structure caught it; a screenshot check did not.
    (e) *Let the script wait for the web font* (`document.fonts.ready`, a 3 s timer in case the font request hangs, and
    `beforeprint`): Arial and Inter wrap differently.
    (f) *`.page2-break.page-mid` has `padding-bottom: 85mm`* and the page's own footer bar sits below the table, so a
    page filled to the limit overflows its sheet by the footer's height and Chrome prints a blank sheet after it. The
    original output has such near-blank sheets already (a sheet holding only a footer bar, seen on a 20-row invoice);
    pages made by the script are not `page-mid`. `makePage()` in the totals overflow used to create `page-mid` pages too, and that did print
    an empty sheet (NY-INV-2026-0011); fixed, see #63.
    (g) *One shared stamp position was set by the worst letterhead.* The first fix kept the stamp 43 mm up and reserved
    85 mm for it everywhere, and that number exists only because Al Watanyia's footer artwork rises to 41 mm from the
    bottom edge; Yakam's starts at 24.7 mm and Factory's at 23.9 mm, so those two wasted about 18 mm a page (page 1 of a
    24-line test invoice held 2 rows where 3 fit). Fixed by reading the footer from each company's own letterhead image
    (`placeStamp` / `footerStartMm`: the bottom 40 % drawn on a canvas over white, first row with 3 or more dark pixels):
    the stamp goes 2 mm above it (floor 12 mm, cap 75 mm), published as `--stamp-bottom` for the print and measuring CSS,
    and the reserve becomes `stampBottom + 34.3 + 4` mm. Anything that stops it (image not decoded yet, tainted canvas,
    no 2D context) keeps the old 43 mm / 85 mm, so the worst case is the previous behaviour. Measured stamp positions:
    Yakam 26.7, Factory 25.9, Al Watanyia 43.2 mm. The 34.3 mm is the stamp block (110 px image, margin, label); change it
    together with `.lh-stamp-img`'s `max-height`. A tighter clearance leaves the "Authorized By" label about 3 mm above
    Yakam's footer rule; 4 mm clearance and 7.7 mm gap (the first version) is airier but gives page 1 one row less.
    Unread so far: a letterhead with a faint full-width watermark in its bottom 40 % (luminance 240 or more is treated as
    paper) would let the stamp sit over it, which is harmless with a transparent stamp. Per-company positions are not a
    setting anywhere; if one is ever needed, put it on the company next to `stamp_image`, and let it override the scan.
    Other levers that were measured and NOT used: a 90 px stamp (almost no gain), and narrower money columns (112/112/124
    px instead of 140/140/150: the 24-line invoice drops from 7 pages to 5, 4 rows on page 1; a visual change nobody has
    asked for yet). The description column is only about 130 px wide because the five numeric columns take 522 of 680 px,
    which is why one catalogue-style description wraps to 7 lines.
    How it was verified, and how to repeat it (a unit test cannot see layout): render `buildInvoiceHTML` with a stand-in
    letterhead and a transparent stamp in headless Chrome (`puppeteer-core` is in `packages/pdf`), print to PDF with
    `preferCSSPageSize`, and with PyMuPDF (`fitz`) list the words whose box intersects the stamp band (x 225 to 370 pt,
    y 623 to 720 pt on A4, minus the stamp's own "AUTHORIZED BY" / "FNC"). Also assert that rows 1..N each appear exactly
    once, or an empty page passes trivially (it did, first). The old code fails it on the user's case; the new one is clean
    on six invoice shapes (short, 9 mixed rows, 20 rows, 5 very tall rows, one row taller than a sheet, no rows), four of
    them also with bank details. Regression test (stand-in layout, runs the real generated script):
    `apps/web/src/lib/__tests__/invoiceHtmlPagination.test.ts` (14 tests, the stamp placement ones use a fake image and
    canvas); each safeguard was mutation-checked. Local fake data: five `TESTPAG-0x` invoices on contract BA-3437-2021 of
    Nishtimani Yakam in `fnc_erp_dev` (the local Yakam stamp is an opaque JPEG, so the bug only shows once a transparent
    stamp is uploaded). Related to #40 (a table
    that cannot adapt to the room it has) and #23 (one thing, several code paths).

54. **A document built as an HTML string puts database text in as markup, and the iframe that shows it runs scripts.**
    Every `apps/web/src/lib/*Html.ts` builder (invoice, PO, requisition, Store In, Store Out, expense claim, payment
    voucher) interpolates names, descriptions and addresses straight into a template literal, and the page shows the result
    with `<iframe srcDoc=...>` with NO `sandbox`, so the document runs with the app's own origin. A line description of
    `<img src=x onerror=...>` on an invoice ran in the browser of everyone who opened it, and the public QR verification
    page (`InvoiceVerifyPage`, token only, no login) renders the same HTML. Found while reading `invoiceHtml.ts` for
    another change, not exploited; confirmed by test, not in the field. Four ways in, all fixed for the invoice:
    (a) element text and attribute values: `esc()` (`apps/web/src/lib/htmlEscape.ts`, the five characters `& < > " '`);
    (b) an image source placed in `src="..."` or a CSS `url('...')`: a quote or a `)` ends it and carries markup
    (`x');}</style><script>...`), so `safeImageSrc()` accepts only a `data:image/(png|jpeg|gif|webp|svg+xml)` URL with a
    quote-free payload or an `http(s)` URL with no quote, bracket or space, and the invoice drops anything else;
    (c) text that reaches the page through a JS string and then `innerHTML` (the pagination script builds the page
    footers that way): escape it as HTML first and then as a JS literal (`jsStringLiteral`), in that order;
    (d) numbers and enum words (status, currency) are strings too: wrap them as well.
    How to spot it: grep `lib/*Html.ts` and any `srcDoc=` / `document.write(` for `${x.field}` with no `esc(`, and read
    every `innerHTML =` in a generated `<script>`. Regression test: `lib/__tests__/invoiceHtml.test.ts` puts a hostile
    string in EVERY field of both the standard and the letterhead invoice (bank block, company name, image sources)
    and asserts no extra `<script>`, no `on*` attribute, and that the text is shown literally; each `esc` / `safeImageSrc`
    call was removed in turn and the test failed. **Still open: five of the six sibling builders above (`expenseClaimHtml.ts` was escaped on 2026-12-01 when its
    print was added to the requester's popup, test in `expenseClaimHtml.test.ts`; `poHtml.ts` escapes only the new
    requisition reference, the rest is not done) and `PaymentVoucherDetail`'s `document.write`**: about 300
    interpolations, none escaped. The new advance print (`advanceHtml.ts`) escapes everything from the start. Do them one at a time with the
    same hostile-field test, because each document's look must stay identical. A `sandbox` on the iframe is NOT the
    fix by itself: the invoice's own pagination script needs `allow-scripts`, and without `allow-same-origin` the page
    can no longer call `contentWindow.print()`.

55. **One label, two fields ("RFQ #"); and a new header field with three builders and two meanings of "empty".**
    The invoice header's "Contract No." printed `project_contracts.contract_number`, our internal reference
    (`BA-3437-2021`, and `IMPORT-BA-...` on 40 of 45 invoiced contracts), when the client expects its own contract / PO /
    RFQ number. That lives in `projects.rfq_number` (labelled "RFQ #" on the project form and detail page; values like
    `PO 4500140630`, `RFQ098`, `025/PC/24`, filled on 23 of 45 invoiced projects). The Projects LIST column headed
    "RFQ #" deliberately shows `contract_name` instead (`ProjectsPage.tsx`, filled on 2 of 45): so "RFQ #" is two
    different fields depending on the screen. Before wiring anything to "the field called X", find the column
    behind the label on the screen you were pointed at.
    Design of the invoice header block (migration 311, `project_invoices`: `client_contract_no`, `bill_to_address`,
    `deliver_to_address`, `delivery_date`, `period_of_performance`): the invoice keeps its own copy, prefilled from the
    project, editable on the create wizard and on the edit screen. NULL means "never set" and the value is derived from
    the project at read time (so the invoices made before the migration print a useful header); '' means the person
    cleared it on purpose and it stays blank. A DATE column cannot hold '', so clearing Date of Delivery falls back to the
    project's actual end date. One helper, `services/gateway/src/lib/invoiceHeader.ts`, decides all of it, because three
    code paths build the invoice shape (`projectInvoice`, the re-fetch inside `updateProjectInvoice`, and the public
    `/verify/invoice/:token` route) and a field added to some of them reads as empty on the others (#23, #34, #43).
    Two details worth keeping: the wizard sends the header only when the person touched it (`header: null` otherwise,
    and the server derives the same defaults), and the edit screen sends only the fields that CHANGED
    (`changedInvoiceHeader`), so saving a line edit on an old invoice does not freeze the derived values as if somebody
    had typed them. The create form's prefill comes from a query over the same derivation (`projectInvoiceDefaults`), so
    the form and an old invoice cannot disagree. Tests: `services/gateway/tests/invoice-header-fields.test.ts` (real
    Postgres through `ApolloServer.executeOperation`; the three builders compared; tenancy; validation; seven
    mutation-checked safeguards), `components/ui/__tests__/InvoiceBuilder.test.tsx`,
    `components/projects/__tests__/InvoiceHeaderFields.test.tsx`, `lib/__tests__/invoiceHtml.test.ts`.
    Tooling traps met on the way: PowerShell's `ConvertFrom-Json` refuses `en.json` (it has `Company` and `COMPANY`
    keys; use Node), and `Get-Content | Set-Content -Encoding utf8` on a file with `→` or `–` turns them into
    mojibake and adds a BOM (edit those files with Node or the editor tools, never a PowerShell round trip).

56. **An approved edit that rewrites one copy of a value leaves its other copies, and the control that reads them, on
    the old value.** A requisition line holds its price in four places: `unit_price` (the total is built from it),
    `market_price` and `verified_price` (what Market pricing and Price verification recorded; the Lines table shows
    both) and `approved_unit_price` (frozen at approval; Items Bought flags a purchase above it plus the company's
    tolerance, 5 % up to 25,000 IQD / 20 USD). `applyRequisitionEditChanges` wrote only the edited field and the total.
    REQ-2026-0057 (Al Watanyia): an admin approved 148 to 145 and the table kept 148 under Market and Verified price
    beside a total of 1,160 (REQ-2026-0056 the same). It was more than a label. REQ-2026-0077 (Nishtimani Factory):
    58,000 to 64,000 approved, the buyer bought 20 at exactly 64,000, and the purchase was flagged over tolerance
    against the stale 58,000 (ceiling 60,900), so a price an admin had approved needed a second approval; a price DROP
    kept the old, higher ceiling (REQ-2026-0055: 3,500 to 2,000 left 3,675 unflagged). All five post-approval price
    edits on production were stale. The PO side had fixed the same thing for `market_price` long before (comment in
    `applyPOEditChanges`), so this is #23 / #34 / #43 again: one of two code paths fixed. How to spot it: a price
    column that disagrees with the total on a line that had an edit approved; `unit_price` different from
    `approved_unit_price` on a line with an `edit_approved` row in `requisition_approval_log` and no purchase yet.
    Fix: when a `unit_price` edit is applied, `market_price`, `verified_price` and `approved_unit_price` move too, but
    only the ones that are already set. Before a stage is reached they are empty, and a draft-stage price must not
    become a "market price" (the Market pricing form pre-fills from the line's saved `market_price`). The old value
    stays in the request's `changes` and the requisition log. Do NOT repair this generally ("every line where
    `market_price` differs from `unit_price`"): after Price verification that difference is normal, the verifier's
    price replaces the quote. The five lines edited before the fix are corrected by
    `packages/db/scripts/requisition_price_edit_stage_prices_backfill.sql` (dry run by default, refuses unless it
    finds exactly those five, `-v apply=1` to write; its SELECT and UPDATE were run from the file against a synthetic
    line before use). Tests: `services/gateway/tests/requisition-edit-price-stage-fields.test.ts` (real Postgres
    through the real submit, approve and `recordLinePurchase`; each safeguard mutation-checked: without the
    approved-price update 3 fail, without the verified-price update 1, without the "only if already set" guard the
    no-invented-prices test fails). Not checked: whether quantity, description or unit-of-measure edits leave stale
    copies (stock-line quantities against their Store Out: 0 mismatches). Same family, not fixed: a line's from-stock
    `store_price` / `store_price_currency` is a copy taken at Inventory Check and never refreshed when Inventory later
    corrects the product's cost or currency (REQ-2026-0133, Pipe 1.5" PVC: IQD on the line, USD on the product, 36
    seconds after the confirm). Tooling traps: when mutation-checking a file that also holds someone else's
    uncommitted work, swap only the exact line and swap it back (check it matched once), never copy the whole file and
    restore it; and `CREATE TABLE AS`, even `TEMP`, is refused inside a read-only transaction, so a "forced read-only
    dry run" cannot build a working table (the production dry run caught it before anything was applied).

57. **A "fix it and resubmit" path that only the people who never file can use, built on an edit that deletes and
    re-inserts its children.** A rejected expense claim was a dead end. `POST /:id/reject` set the terminal
    `rejected`; `PUT /:id` and `submit` accepted only `draft`; and the Edit button needed `finance.expenses.edit`.
    But 8 of the people who file claims (58 of 105 claims on production) hold no `finance.expenses.*` key at all:
    they file through the self-service route (`request-self`, login only), cannot open the claim page (route needs
    `finance.expenses.view`) and see a read-only popup built from `/mine`, which had the rejection reason in its data
    and never rendered it. EXP-2026-0043 (Al Watanyia, 19 lines) was rejected today with "Line 10 has an incorrect
    price": lines had no number (they sorted by `expense_date, id`, a random uuid, so same-date lines had no order),
    so the approver counted rows by hand and typed "10", and the employee could only refile everything. 13 rejected
    claims existed; the reasons were "upload the receipts" (the most common), "correct category", "line 10".
    How to spot it: ask, for every "send it back to the author" state, WHO the author is and whether the control that
    leaves that state is gated by something the author holds (compare the owner's `user_permissions` with the
    permission on the edit route, query it on production). Fix (migration 312, `POST /:id/revise`): a rejected claim
    stays `rejected` (so the 13 existing ones become fixable at once, no status migration) and the filer, or an admin,
    can edit and resubmit it; who may is decided by ONE function (`canReviseClaim`) used by the route and returned as
    `can_revise` on the reads, so the button cannot drift from the server (#24). Lines carry a stable `line_number`
    (a trigger hands out the next from `expense_claims.line_counter`, so no insert path can forget it and a removed
    line's number is never reused) and optional per-line flags like requisitions (`flag_reason`, addressed on
    resubmit, resolved by an approver); flags are optional here, unlike requisitions, because about half the rejections
    are about the whole claim ("wrong company").
    Three traps in the old edit path that the new one had to avoid: (1) it deleted every line and re-inserted them, so
    each edit gave every line a new id and the 109 line-level receipts on production
    (`document_attachments.entity_type='expense_claim_line'`) were left pointing at deleted rows, and a number or a flag
    could not survive. Match children by id: update in place, insert the new, delete the left-out (with their receipts
    and the `files.status` bookkeeping `removeAttachment` does). (2) The edit screen blanked every line's category
    (`category_id: ''`) and the API demanded one per line, so every edit meant re-picking every category; the editor
    sends the line's own category and the server keeps its GL account when it is unchanged. (3) The route resolved a
    reimbursement account that self-service claims deliberately do not have and threw for a currency without a default
    cash account; the new route never touches it and only clears it when the currency changes, so Post Payment
    resolves it again (it prefers a stored one, which would be the wrong currency).
    Smaller things met on the way: a `total_amount` summed in JS (`reduce`) is now summed in SQL after the writes; the
    reject route wrote no audit row (now does); a claim resubmitted after being rejected at `approved` must clear
    `approved_by/at`; the old rejection becomes a "Previously rejected" note, not a live red banner (the banner is keyed
    on `status`, not on `rejection_reason`, which stays on the row as history).
    Test traps: (a) PostgreSQL `42P08` ("inconsistent types deduced for parameter") when one `$5` is assigned to a
    `varchar` column and compared in a `CASE`: cast every use (`$5::varchar(3)`); (b) test users sharing one
    `refresh_token_hash` string silently lose their session (`ON CONFLICT DO NOTHING` on the unique hash), which shows
    up as a wall of 401s, not as a setup error: suffix the hash with the user id; (c) a leftover session from a
    throwaway debug test has the same effect on the next run; (d) a `Fragment` is needed for a `<tbody>` child that
    returns two `<tr>`s. Mutation-checked: 14 backend safeguards (owner check, finance.expenses.edit not extending a
    rejected claim, company scope on revise / reject / resolve, approval cleared on resubmit, flags addressed on
    resubmit, receipts removed with a line, line ids from another claim, duplicate ids, neither-reason-nor-flag) and 13
    web ones; three first survived (duplicate line id, popup Edit gating, banner on a non-rejected claim) because the
    assertions were too loose, and were tightened. Regression tests:
    `services/finance/tests/expense-claim-revise.test.ts` (real Postgres through supertest, 30 tests, the owner is a
    plain `user` with no permission), `apps/web/src/components/finance/__tests__/{ExpenseClaimEditor,MyExpenseClaimModal}.test.tsx`,
    `pages/finance/expenses/__tests__/ExpenseClaimDetail.test.tsx`, `lib/__tests__/{expenseClaimFlags,expenseClaimHtml}.test.ts`.
    The migration's backfill (numbering existing lines in the order everyone sees today) was re-run on real dev rows in a
    transaction that rolls back, against the `(expense_date, id)` order. Not verified in a browser: the screens
    themselves (layout, RTL, the receipts panel inside the popup). Still open, not part of this change: the list page's
    status maps have no `audited` entry (46 claims on production), and `expenseClaimHtml.ts` interpolates unescaped
    strings (#54).

58. **An approval step with no "send it back", and a shared shape that more than one reader builds.** A project
    invoice goes draft, review, approved, issued, and from `review` the only button was Approve
    (`InvoiceDetail.tsx`, `routes/invoices.ts`): an approver who saw a wrong line had to tell the creator outside the
    system. Approve is gated by the same key as edit (`projects.invoices.edit`), so there is no separate approver
    permission and nobody to hand a rejection to except whoever can edit. Fix (migration 313, the expense claim flow
    of #57 applied to a second document): `POST /:id/reject` sends a `review` invoice back to `draft` with optional
    per-line flags and an overall reason, `submit-for-review` marks the open flags "addressed", `POST
    /:id/lines/:lineId/resolve-flag` lets an approver confirm a fix. It lands in `draft` (not a new `rejected` status
    as for expense claims) because a draft already has Edit, Submit for review and Void, nothing was posted yet
    (sources are only marked invoiced at Approve, so there is nothing to undo), and no existing rows are stuck. The
    gate for reject and resolve is the same as Approve, so nobody gained a permission. The reject panel asks for ONE
    reason at a time: the invoice-level one while no line is ticked, each ticked line's own once one is (the server
    composes the invoice's reason from them); a reason typed before the first tick is hidden and not sent.
    Three things this work turned up. (1) *Three readers build the invoice shape*, as #55 already said: the
    `projectInvoice` query and the re-fetch inside `updateProjectInvoice` each carried their own copy of the line
    mapping, and the PUBLIC QR page (`routes/verify.ts`, no login) a third. Flags are internal review notes, so they
    had to reach the first two and never the third. The two app readers now share one SQL and one mapper
    (`services/gateway/src/lib/invoiceReview.ts`, a test asserts both return identical flags); the public route maps
    explicit fields (no row spread, so a new column cannot leak) and a test fetches it with a flagged invoice and
    checks neither the reason text nor the words "flag" / "rejection" appear. The printed invoice gets the same
    treatment (`invoiceHtmlReviewNotes.test.ts`: the page passes the builder the whole GraphQL invoice, which now
    carries the notes). (2) *A global stub outlives its test file.* The gateway suite runs every file in one process;
    `mobile-sync.test.ts` replaced `fetch` with `vi.fn()` in two tests and never restored it, so any later file that
    calls `fetch` got `undefined`: the new public-page test (which sorts after it) passed alone and failed in the full
    run with "Cannot read properties of undefined (reading 'status')", 3 ms in. Spot it by running the failing file
    alone and then after its alphabetical predecessors; fix is `vi.unstubAllGlobals()` in an `afterEach` (done there,
    verified by restoring the original file and watching the two files fail together). (3) Line numbers on an
    invoice are positional: `updateProjectInvoice` renumbers lines 1..n on every save, so unlike expense claims
    (#57) a removed line shifts the rest. A flag stays attached to its own line, so only the "Line N" wording
    inside an old overall reason can go stale; left as is.
    Not changed, worth knowing: the edit mutation allows editing in every status, even issued or paid, with only a
    currency check; and there is no separation of duties (the creator can approve or reject their own invoice, as
    with Approve today). Production held 13 project invoices (12 draft, 1 in review, none ever approved), so there was
    no data to migrate. Tests: `services/projects/tests/invoice-review-flags.test.ts` (real Postgres through
    supertest, 17 tests, with an editor, a view-only user and another company's admin; 14 safeguards
    mutation-checked), `services/gateway/tests/project-invoice-review-flags.test.ts` (real ApolloServer, the two
    readers and the public route), `apps/web/src/pages/projects/invoices/__tests__/InvoiceDetail.test.tsx` (18 tests,
    10 mutation-checked). Header fields (migration 314, same work): the one-reason-at-a-time rule left a mixed case, a wrong line plus a wrong
    Bill To, with nowhere to say so, so the ten fields of the printed header (Date of Issue, Due Date, Invoice No.,
    Deliver To, Bill To, Contract No., Job, Period of Performance, Date of Delivery, Reference) can be flagged like
    lines. One row per field per invoice in `project_invoice_header_flags` (CHECK on the field list), same lifecycle
    (raised, addressed on resubmit, resolved by the approver), `POST /:id/header-flags/:field/resolve-flag`. The
    GraphQL `headerFlags` list on `ProjectInvoice` is NULLABLE on purpose (#38): the other mutations that return an
    invoice do not fill it, and a non-null list would null the whole invoice. The composed reason lists header fields
    before lines. Invoice No., Job and Reference are not editable on the invoice (generated / taken from the project);
    they can still be flagged and the card says "Not editable on the invoice". The invoice page never showed the header
    values in normal view (only the PDF tab and Edit), so reject mode draws a card of all ten with their current
    values and outside it the card shows only flagged fields. Three copies of the field list (the CHECK, the projects
    service, the web) are pinned to each other (the #30 pattern): the projects test reads `pg_get_constraintdef`, the
    web test reads the migration file and the service source. A trap met on the way: once the header card added ten tick
    boxes above the lines, every existing test that clicked `getAllByRole('checkbox')[n]` clicked a header box; scope
    such queries to the table they mean. Tests: 15 more in `invoice-review-flags.test.ts`, 2 more in the gateway test, 13
    more in `InvoiceDetail.test.tsx`, `lib/__tests__/invoiceHeaderFlags.test.ts`; 13 backend and 12 web mutations, one of
    which first died on a SQL error (an ambiguous column) instead of the intended test and was tightened.
    Not verified in a browser. Related to #57, #55 and #54.

59. **Making a step happen by itself breaks every caller that did "action, then the manual next step", and every cleanup
    that did not know the step creates rows.** Market pricing and Items Bought used to need a position for the WHOLE
    requisition (`procurement_officer`, `buyer`), so an organizer who bought some items himself could not record it.
    Migration 315 lets the organizer take lines (`po_lines.owner_handles`); each side submits its own part of Market
    pricing (`requisitions.owner_pricing_submitted_at` / `procurement_pricing_submitted_at`, both cleared in
    `reqTransition` whenever the stage is entered) and the requisition moves on when every side that has lines has
    submitted; Finish Buying now happens by itself the moment the last purchased line is bought or marked short, every
    purchase has a receipt and every over-tolerance purchase is approved (`tryAutoFinishBuying`, called after
    `recordLinePurchase`, `markRequisitionLineShort`, `resolveRequisitionLineFromStock`, `approveTolerancePurchase` and
    an `attachFile` on a `po_line_purchase`). The auto step is what bit: 37 existing gateway tests in 5 files bought the
    last line and then called `finishBuyingRequisition`, which now threw `Requisition must be in items_bought status to
    finish buying`, and two suites failed in `beforeAll` with `purchase_orders_requisition_id_fkey` because their cleanup
    deleted `po_lines` and `requisitions` but not the child POs the auto step now creates, leaving rows on the shared
    test DB. Fix: the manual button returns the requisition unchanged when it is already in `sourcing` (a click on a
    stale screen is not an error), and the cleanups delete `po_lines` by `po_id` and `purchase_orders` first. How to spot
    it: before wiring an automatic transition, grep every test, web screen and script that performs the triggering
    action and then the manual next step; any cleanup that deletes `requisitions` needs the child `purchase_orders`.
    Rules kept for such a step: best effort (caught and logged; the action that triggered it has already committed and
    must not fail because of it), the manual button stays as the fallback, one readiness function shared by both
    (`finishBuyingNotReadyReason`), and a row lock (`FOR UPDATE`) in the fork so two last actions landing together do
    not both do the work. `reqTransition` also locks and re-checks the status, so the final state is the same without
    the new lock; the lock only stops the loser from doing the work first (and burning a PO number), so the race test
    asserts the LOSER'S message (`must be in items_bought status`, not `Expected 'items_bought', got ...`), which is the
    only thing that tells the two apart.
    Who may act on a line is decided in ONE place on each side: `callerMayBuyRequisitionLineGW` (admin, buyer position,
    or the organizer for a line with `owner_handles`) on the server and `canBuyLine` on the Items Bought page. The
    organizer is limited to his own lines; procurement and admins can step in on any line, including pricing and
    submitting the organizer's part (`side: OWNER`). `submitRequisitionMarketPricing` without a `side` still means
    procurement's, so an older client keeps its single submit; a requisition where the organizer took nothing behaves
    exactly as before (procurement's one submit advances it). A side with no lines counts as done, and the organizer's
    part additionally requires every line he took to have a market price (procurement's keeps the old rule).
    Every line says who handles it: a "Handled by" column in the requisition Lines table (right after Item, from Market
    pricing on, optional in the Columns menu; a line fully covered from stock shows a dash because nobody buys it) and an
    "Organizer's item" / "Procurement's item" tag on the Items Bought page. The Market pricing cards carry it too. Not
    done: the child PO page does not show it. The marker is the SIDE the line was given to (`owner_handles`); the NAME
    beside it is who has actually acted, from one function used by all three screens (`lib/lineHandler.ts`): whoever
    recorded a purchase on the line (so a procurement buyer stepping in on the organizer's line is named, not the
    organizer), else the organizer on his lines, else on procurement's lines the procurement officer who submitted
    procurement's part (`Requisition.procurementOfficerName`, from `requisitions.procurement_officer_id`, an EMPLOYEE id,
    joined within the same company; null until procurement has submitted, or when an admin without an employee record
    did). That is who PRICED the requisition, not a per-line buyer assignment: procurement has no named person per line
    until a purchase is recorded. The name comes back on both builders that return a requisition (the detail query and
    `getRequisitionForReturn`); each was mutation-checked (company scope, the select itself).
    NOT done: `myRequisitionApprovalQueue` lists a requisition at `market_pricing` / `items_bought` only for
    `procurement_officer` / `buyer` holders, so an organizer who took lines does not see it in his queue (#24); the
    queue is a visibility decision, so it was flagged rather than changed.
    What the mutation checks found: a test that passed for the wrong reason (the "submit outside market pricing" fixture
    had one line, so the transition caught the wrong stage anyway; with a second pending line nothing else stops the
    write, and the status guard is what refuses it), an untested notification (the organizer is told to verify prices
    once, when the last part lands, not after the first), and the race test above. 30 backend and 39 web mutations, all
    killed except one cosmetic badge colour. Web traps met: `SearchableSelect` options choose on `mouseDown`, not
    `click`; in this vitest `vi.fn<[Args], Return>()` takes the argument tuple and the return type separately; the
    `@typescript-eslint/non-nullable-type-assertion-style` autofix turns `as HTMLInputElement` into `!` (#52), so write
    `if (!el) throw`. Tests: `services/gateway/tests/requisition-owner-split.test.ts` (real Postgres, 40 tests: both
    submit orders, taking and handing back a line, the stage guards, the buy gates, the auto finish after each of the five
    triggers, the manual button after an auto finish, the race), the "Market pricing in two parts" block in
    `RequisitionDetail.test.tsx` and the organizer / record-all blocks in `ItemsBoughtPage.test.tsx`. Not verified in a
    browser. Related to #24 (a gate and the list that mirrors it) and #23 (one thing, several code paths).

60. *(The marked-buyer approval itself was removed on 2026-11-22, folded into the organizer review, #115. Its traps below still apply.)* **An approval layer for chosen users, and four traps it turned up (a mark with no home, a screen that shows one company
    and writes to another, a notification the worker cannot read, and a mock that loops).** An admin can now mark users
    whose purchases at Items Bought must be approved by the requisition's organizer before the requisition continues
    (migration 316). Design, and why:
    (a) *Where the mark lives.* Not on `user_company_roles` (one row per user, company AND module), not a PO position
    (positions belong to employees, come from a CHECK-constrained list, and a normal user has no employee record): its
    own table, `user_purchase_review_marks (company_id, user_id)`, so it works for a procurement buyer and a normal user
    alike. Managed by the same admins as PO positions (`system_admin` or the PO Admin position).
    (b) *The purchase remembers.* `po_line_purchases.needs_organizer_approval` is stamped when the purchase is recorded,
    from the buyer's mark at that moment, so marking someone later never traps a requisition already in progress and
    un-marking never frees a purchase that already exists. Existing rows default to false (nothing in flight changed).
    (c) *One rule, three consumers.* `canApproveMarkedPurchaseGW`: the organizer or an admin, never the person who bought
    it (so when a normal user buys his own lines only an admin can approve). It decides `approveItemsBought`,
    `sendBackPurchase` and the per-purchase `caller_can_approve` the page reads, so the page keeps no copy; the queue
    mirrors it in SQL (`bought_by IS DISTINCT FROM organizer`), because a queue that re-implements a gate drifts (#24).
    (d) *The wait is a fourth Finish Buying gate, last on purpose,* so that "only the organizer is missing" is
    recognisable (`ORGANIZER_APPROVAL_PENDING_REASON`) and is the moment the organizer is notified. No new requisition
    status: the existing auto-finish simply continues the moment the last approval lands. An approval step needs a
    send-back as well (#58): `sendBackPurchase` removes the purchase and its receipt links in the same order as
    `rejectTolerancePurchase` (purchase first, #21), logs the reason and tells the buyer.
    The traps:
    1. *A Settings screen with a company switcher that writes to the session company.* The user's Roles tab shows one
    company at a time, but `userPOPositions` / `assignPOPosition` (and my first version of the mark) act on the admin's
    SESSION company, so an admin looking at Company A could silently mark someone in Company B. The mark now takes an
    explicit `companyId` (the one the tab shows); another company than the session's needs `system_admin`, and the target
    must hold an active role in the company shown. The PO positions on the same tab had the same flaw and were fixed the
    same way (user said "fix point 3"): `userPOPositions(userId, companyId)` lists the company shown (omitted still means
    every company's, which the Stock Adjustment and Pending Catalog screens rely on), `assignPOPosition` takes
    `companyId` and either `employeeId` (the Positions page) or `userId` (the Roles tab; the server finds the user's
    employee record in that company), and `removePOPosition` finds the position's own company. Another company needs
    `system_admin`. It also exposed how broken the Add Position modal was: it sent `poPositions[0]?.employeeId ?? ''`, the
    employee of the user's FIRST position (possibly another company's, giving a row whose company and employee disagree),
    or an empty string for a user with none, so a first position could never be added there; and nothing checked that the
    employee, or the typed-in project / department / branch id, belonged to the company. The server now checks all of
    them. Still open: the modal asks the admin to type a raw project / department / branch UUID. How to spot it: a
    per-company setting on a screen that has a company switcher; check which company id the mutation really uses.
    2. *A notification payload whose id key the worker does not read.* The worker's `REQ_*` handlers read
    `payload.requisitionId`; `notifyUserGW` sends `poId`. Found on production while designing this: 192
    `REQ_PRICE_VERIFICATION_REQUIRED` events failed, five attempts each, `invalid input syntax for type uuid:
    "undefined"` (74 others, sent by the helper that does carry `requisitionId`, were delivered). That is
    `submitRequisitionMarketPricing`'s "Price verification required" notice to the organizer, which has never reached
    anyone. The new notices go through `notifyUserForRequisitionGW` (payload `{ userId, requisitionId, ... }`), and a test
    asserts the key. The existing "Price verification required" call in `submitRequisitionMarketPricing` was moved to the same
    helper once the user said "fix it" (regression test in `requisition-owner-split.test.ts`: the payload carries
    `requisitionId`, no `poId`, and goes to the organizer); the 192 old failed rows are left as they are (stale notices
    must not be replayed). Repeated failures also count toward the worker's `notifications` circuit breaker (5 failures
    within a minute opens it for 2 minutes), which could delay other notices. How to spot it: a `service_outbox` row with
    `status='failed'` and the same `last_error` on every attempt; compare the payload keys of the failing rows with the
    ones that were delivered.
    Found beside it, and fixed on the user's "same for that other finding": the worker had no `case` for
    `REQ_INVENTORY_CHECK_REQUIRED` or `REQ_STORE_PRICING_REQUIRED`, and a notification event type it does not know is only
    logged ("unknown notification event") and then marked delivered, so those notices were silently dropped (53
    inventory-check events on production show `delivered` with no notification of that type). Both now share the REQ_
    block, so the store keepers and store-pricing holders get the in-app notice AND the email, governed by the existing
    `email.requisition_pricing_stage` setting (on by default; Settings > notifications turns it off; its description now
    names inventory check). The old dropped events are not replayed. Guard test:
    `services/worker/tests/req-notification-handlers.test.ts` reads the gateway and worker sources and fails if a
    `REQ_*` type the gateway sends has no worker case, or if one is sent through `notifyUserGW`. How to spot it:
    `service_outbox` rows `delivered` for a type that has no rows in `notifications`.
    3. *A mock that returns a fresh object each render loops a component whose effect depends on query data.* The roles
    tab does `useEffect(..., [permsData])` and sets state inside it; my mock built `permsData` anew on every call, so the
    worker ran out of memory (`ERR_WORKER_OUT_OF_MEMORY`) instead of failing a test. Build mock results once and hand back
    the same reference. Also: the page's `Input` does not tie its label to the box, so `getByLabelText` cannot find it.
    4. *My own edit-file format kept the blank line before the next `=== FILE` marker as part of the last replacement,*
    leaving stray blank lines (some inside a `gql` template, which no linter flags). After any scripted edit, lint the
    hunks and scan template literals for blank lines.
    Tests: `services/gateway/tests/purchase-organizer-approval.test.ts` (real Postgres through the real mutations and the
    real schema, 44 tests: marking incl. another company, the stamp, the wait in either tolerance order, approve and send
    back by each role, the buyer-is-organizer and admin-is-buyer cases, the queue, the notification and its key),
    `UserRolesTab.purchaseReview.test.tsx`, and the approval blocks in `ItemsBoughtPage.test.tsx` and
    `RequisitionDetail.test.tsx`. 34 backend and 19 web mutations, all killed. Not verified in a browser. Related to #24,
    #58 and #59.

61. **A printed block that silently disappears when its optional data is unset, and a list gated by a different
    permission than the screen.** "Some invoices print and preview without the bank account information, others are fine."
    The invoice builds its Banking Information block only when `payment_type != 'cash' AND a bank account is chosen`
    (`buildInvoiceHTML`), and `project_invoices.bank_account_id` is nullable with `payment_type` defaulting to
    `wire_transfer`; nothing sets the account at creation and nothing checked it before the invoice left draft, so an
    invoice with no account simply printed without the block, no error anywhere (NY-INV-2026-0004, already PAID, and
    AW-INV-2026-0001, a draft). Second cause, same symptom: the page finds the account by looking it up in the
    `bankAccounts` query, which needs `finance.ar.view`; a user without it (two people on production) gets no list, so the
    block is missing for them on EVERY invoice, including ones that do have an account. How to spot it: compare the
    invoices that print with the ones that do not on `bank_account_id IS NULL` and `payment_type`; then ask the same user
    to open a good invoice (still missing = the permission, not the data). Fix: one shared check
    (`services/projects/src/lib/invoiceBankAccount.ts`, `invoiceBankCheck`) used by `submit-for-review`, `approve` and
    `issue`: a wire-transfer invoice needs an ACTIVE account, Cash is exempt, a deactivated account counts as none, a
    wrong-status error still wins, the lookup is scoped to the company, and the refusal is a 409 `BANK_ACCOUNT_REQUIRED`.
    The submit/approve/issue transitions live only in the projects service (the gateway's only status writers for
    project invoices are payment recording, void and cancel), so there is no second path around it. The page shows a red
    warning and disables the three buttons, and the warning is keyed on the invoice's OWN `bankAccountId`: only the
    "chosen account is inactive" wording needs the loaded list, so someone who cannot load it is never told the invoice
    has no account when it does. Data fix for the paid invoice: set to the account the client's other invoices use after
    a manual `pg_dump` backup, one row, one `audit_log` row (the edit mutation refuses issued/paid invoices, so it had to
    be SQL). Test traps: tightening a rule breaks every fixture that relied on the old permissive behaviour (17 existing
    projects tests got 409 until they attached an account: `attachTestBankAccount` in `tests/setup.ts`, whose cleanup
    deletes only test accounts no invoice still points at because `bank_accounts` has no `company_id`); a new
    `role="alert"` warning broke 3 older tests that assert on the single alert, so the warning has no role; the
    "bank list unavailable" case needs the query mock to be configurable (`bankQueryData`) or the permission half of the
    bug cannot be tested. Mutation-checked: 10 web and the server safeguards (cash exemption, inactive account, the
    loaded-list guard, each button held back, the status exclusion, the wording). Tests:
    `services/projects/tests/invoice-bank-account-required.test.ts` (real Postgres, 12) and the "needs a bank account"
    block in `InvoiceDetail.test.tsx`. Still open, by the user's choice or out of scope: `setInvoiceBankAccount` checks
    only that the caller is logged in; a user without `finance.ar.view` sees no hint that the list could not load (the
    user grants the permission instead); a bank account deactivated later makes its invoices need a new choice before
    they can move on. Related to #23 (a rule on one path) and #34 (looks empty while the data is fine).

62. **Page furniture drawn from a page's edge lands in a different place on pages that are built differently.** The
    letterhead invoice's footer (company name and invoice number on the left, "Page N of M" on the right, a rule above
    it) and the "Continued on next page" row inside the table were replaced by one marker per page, bottom right, just
    above the letterhead's footer artwork: "Page N of M" with the note under it on every page but the last
    (`.page-footer-bar` in `apps/web/src/lib/invoiceHtml.ts`; the table's own `tfoot` bar is gone for letterhead invoices,
    the plain layout still has both). In print it is `position: absolute` from the page's own top
    (`top: calc(297mm - var(--stamp-bottom, 43mm) - 9mm)`, valid because every page starts at the top of a sheet) and
    takes no room in the flow, so the pagination budget no longer has to leave space for a footer bar; on screen it stays
    in the flow. `markContinued()` runs last, after the totals block has had its chance to move to a page of its own,
    because that move turns the page it left into a "continued" one (a note written at pagination time would be wrong).
    Traps met: (a) *Continuation pages are not all built the same way.* The pages `paginate()` makes are appended INSIDE
    the first `.page`, so they are inset by its 15 mm side padding; the extra page `fixTrailing()` makes from page 1 is a
    sibling in `<body>`, full width. `right: 15mm` therefore put the marker 29.8 mm from the edge on pages 2+ against
    14.8 mm on page 1 (measured from the PDF, below). Fixed with `.page .page2-break > .page-footer-bar { right: 0 }`.
    The existing continuation header (`.p2-print-hdr`, the INVOICE title and QR on pages 2+) had the same flaw: it printed
    30.3 mm from the edge against 15.3 mm on page 1. Fixed later with a rule of the same shape, see #64.
    (b) *Anchoring a box by its bottom (`translateY(-100%)`) moves its first line when a second line appears.* The page
    number sat 4.6 mm higher on pages with the note than on the last page; a fixed top (two lines high) keeps it at one
    height. (c) *A test that asserted "company text from the database reaches the footer as text"* lost its subject when
    the text left the footer; the check that matters now is the continuation header the script builds with
    `insertAdjacentHTML` from an already escaped string (hostile invoice number, forced split, `invoiceHtmlPagination.test.ts`).
    (d) `tsx` injects a helper (`__name`) into functions passed to puppeteer's `page.evaluate`, which then throw in the
    page: hand it a string. And `python -I` cannot import PyMuPDF installed in the user site; leave `-I` off for your own PDFs.
    How it was verified (a unit test cannot see layout): the real HTML printed to PDF in headless Chrome with a stand-in
    letterhead (footer artwork 25 mm up, a stamp, a QR) for 15 row counts from 12 to 42 (2 to 5 pages, including
    layouts where only the totals overflow); PyMuPDF word boxes show "Page N of M" at the same right and bottom distance
    on every page, the note on exactly the pages before the last, nothing from the table in the marker's band. Tests:
    `lib/__tests__/invoiceHtmlPagination.test.ts` (22) and `invoiceHtml.test.ts`; 10 mutations, all killed. Not checked: a
    letterhead whose footer rises higher than the stamp scan expects (the marker follows `--stamp-bottom`, like the stamp,
    so it should move with it); the real company letterheads. Related to #53 (its remarks about an in-flow footer bar no
    longer apply to letterhead invoices) and #23 (one thing built on several paths).

63. **A block that cannot be split, with padding below it, is moved whole to the next sheet: an empty page, then the block
    at the top of an unmarked sheet over the logo.** NY-INV-2026-0011 printed 4 sheets while its own footers said "Page N of
    3": sheet 3 was only the title block, "Continued from previous page" and "Page 3 of 3"; the payment type and Banking
    Information block sat alone at the very top of sheet 4, over the letterhead's logo, with no title block and no page
    marker. Cause: the page the script makes when the totals / payment block does not fit under the last rows
    (`makePage()` in `fixTrailing`) still had the class `page-mid`, which adds `padding-bottom: 85mm` in print. Chrome has no
    legal break between the last block of a box and the padding under it, and the payment section is
    `break-inside: avoid` (about 85 mm tall with an intermediary bank), so the block, the 85 mm and the first page's own
    50 mm bottom padding (continuation pages are nested inside it) all had to fit under the header: 87 + 84.7 + 85 + 50 =
    306.7 mm against a 297 mm sheet. They did not, so the section went to the next sheet, which as a continuation fragment
    has no top padding (hence over the logo). The script measures in `html.measuring` mode, which never included
    `page-mid`'s padding, so it believed page 3 fitted. It hit every WIRE-TRANSFER invoice of 5 or more rows (18 of 22 row
    counts tried, 1 to 30); with 1 to 4 rows the new page is a sibling of the first page, not nested in it, so the 50 mm was
    not glued on; cash invoices have a much smaller block, which is why the sweep behind #62 (cash) missed it. It is older
    than the page-marker change: the code from before it fails the same way (page number on the wrong sheet), and #53(f) had
    flagged `makePage()`'s `page-mid` for exactly this. Fix: `makePage()` makes a plain `page2-break` (`newLinesPage` already
    did); the static, script-less fallback keeps `page-mid` on its non-last pages. How to spot it: the number of sheets is not
    the "of M" on the markers; a sheet with only a title block; a block at the top of a sheet over the logo. How to check (a
    unit test cannot see fragmentation): print the real HTML to PDF in headless Chrome for row counts 1 to 30 with a
    wire-transfer invoice that has intermediary bank details, and with PyMuPDF assert for every sheet a page marker that
    matches its position, a title block from sheet 2, some table / totals / payment text, and sheets == the markers' total; do
    it for the tightest letterhead too (footer artwork 41 mm up, Al Watanyia's). Before the fix 18 of 22 failed; after, 0 of 22
    and 0 of 7. Test: `invoiceHtmlPagination.test.ts` ("no page-mid" on the page that receives the moved totals; the old
    class makes it fail). General rule: anything in a print stylesheet must satisfy "content bottom + every padding glued under
    it up to the end of the nearest breakable ancestor <= the sheet", and the measuring mode has to include the same paddings.
    Related to #53, #62.

64. **Anything drawn at a fixed spot in a letterhead's header corner lands on some company's artwork.** Al Watanyia's
    printed invoice (AW-INV-2026-0003) had the verification QR code on top of the Arabic company name in the top right of
    the letterhead, and on pages 2 and 3 the invoice number sat on the same Arabic text. The corner was free on the
    letterheads the layout was tried on (Yakam, Factory), and the invoice cannot know what a company's artwork looks like:
    the header zone is whatever the uploaded image contains. Two things made page 2+ worse: the continuation title block
    sat 15 mm further in than page 1's (the pagination script's pages are nested inside the first page's side padding, see
    #62), which moved it from beside the artwork onto it, and it carried the number under the title, right where the
    Arabic line is. Fix (letterhead layout only; the plain layout keeps its QR in the bottom row): the header corner holds
    only the word INVOICE; the QR code moved to the bottom left of every page, in the footer band the letterhead scan already
    keeps clear (`placeStamp` / `--stamp-bottom`, #53g), where the stamp is centred and the page number sits at the right.
    It is one box per page, `.page-footer-bar` (QR left, page number and "continued" note right, 19 mm high, bottom level
    with the stamp), so the script builds it with the same function for every page it creates and the nested-page offset (`left: 0;
    right: 0`) is written once. Pages 2+ show the invoice number on the row above the rule, beside "Continued from previous
    page", which is below any header artwork, and the title block there got the same `right: 0` offset. How to spot this
    class: a layout element placed by millimetres from the top of the page rather than relative to something the page
    measures; a printout of ONE company's letterhead looks fine and another's does not. Before putting anything in a
    letterhead's margins, check it against each company's letterhead (Yakam's header text ends left of where the QR used
    to sit, Al Watanyia's Arabic text fills it; the footers rise 24 to 41 mm; Factory's header was not looked at); the only
    zone every letterhead has to keep empty is the one above its footer artwork, because the stamp already needs it. How it was verified (layout is invisible to unit tests):
    the real HTML printed to PDF in headless Chrome with a stand-in letterhead that has text filling the top right and a
    footer rising 41 mm, for 8 row counts (1 to 30), and the earlier 25 mm footer sweep for 14 more; PyMuPDF shows exactly
    one 19 mm QR image per sheet, 15 mm from the left edge, bottom level with the stamp, never in the top 60 mm, no text
    overlapping it, no invoice number in the header art region, and the sheet / marker checks of #63 still pass. NOT done:
    scanning the printed QR code (no decoder is installed here; it is the same image, same 19 mm size, on plain white), and
    the real company letterheads. Tests: `invoiceHtml.test.ts` ("letterhead title block and QR code", 6) and
    `invoiceHtmlPagination.test.ts` (3 more, plus the geometry strings); 10 mutations, all killed. Related to #53, #62, #63.

65. **A document step that records a reversal but moves no money, and a derived cost row that is copied once and never
    follows its source.** RTN-NY-PO-2026-0101 (Nishtimani Yakam, 6 of 6 LED strip back to the vendor, 9.00 USD) was a
    correct record that did nothing. The vendor return flow (`createPOReturn` / `approvePOReturn` / `creditPOReturn`) was
    record-only: the 9.00 stayed in `project_cost_actuals` (source `po_direct_delivery`), the PO total never said a return
    existed, and `completePO` posted the whole PO to the project expense and to payable, returned item included. Three
    separate faults sat behind that one question:
    (a) *A reversal that does not write where the original wrote.* The delivery wrote a cost row; the return wrote nothing.
    Spot it: list every writer of a ledger-like table (`INSERT INTO project_cost_actuals`) and ask, for each document that
    can be undone, where its undo writes. The material-return flows already counted `approved | credited` returns as
    returned (`createMaterialReturn`'s returnable-quantity check) while the cost, the journal and the PO page ignored
    them: two parts of the system disagreeing about whether a return had happened.
    (b) *A hard-coded currency label.* `recordDirectDelivery` inserted `'IQD'` as the currency of the cost whatever the
    line's currency, so a USD line booked its plain USD amount labelled IQD (127 rows on production on 2026-11-07, about
    38.9K USD, first on 2 Sept and still being written; Al Watanyia 38 / Factory 18 / Yakam 71). The per-currency cost views
    (migration 304) then showed USD material cost missing from the USD totals and tiny amounts inside the IQD ones. The
    material-return offset (`createMaterialReturn`) had the same literal, and a return mixing two currencies was one IQD
    number adding unlike units. Spot it: `SELECT cost.currency_code, line.currency_code, count(*)` where they differ, and
    grep for a quoted currency in any INSERT that also takes an `amount`. Fix: the cost takes the LINE'S currency; a
    material-return offset is written once per currency.
    (c) *A copy that does not follow its source.* The cost row is `qty x price` copied at delivery. A price edited after
    delivery (`applyPOEditChanges`, `applyAdminPOCorrection`) rewrote the line and left the cost: 15 rows on production
    differed from received qty x price (NY-PO-2026-0101 line 8: 31.50 posted, 21.00 after the edit; NY-PO-2026-0100 line 9:
    36.00 against 3.60). A removed line left its cost behind. Same family as #56 (an approved edit that rewrites one copy
    of a value) and #6 (a total with several writers). Fix: ONE module, `services/gateway/src/lib/directDeliveryCost.ts`
    (add, reprice, drop, offset), called by every path, so they cannot drift.
    Design decisions, so they are not re-litigated: (1) a vendor return takes its value off the project cost and off what
    the PO pays AT APPROVAL, not at credit (the user did not answer the question; chosen because the goods have already
    left and the credit note arrives later; `credited` adds nothing on top). Say so if it is wrong: moving it to credit
    means calling `offsetVendorReturnCost` from `creditPOReturn` instead of `approvePOReturn` and narrowing the status
    filter in `getPONetCurrencyTotals` and the backfill. (2) The offset is a NEGATIVE cost
    row (`po_vendor_return`, source = the return ITEM, unique per item by migration 317), never an edit of the delivery
    row, because the cost table is append-only history like `stock_moves`. (3) The offset needs a delivery cost row to
    cancel: a project PO delivered to INVENTORY costs the project nothing until a Store Out, so returning it takes nothing
    off (test: "cost the project nothing yet"). (4) The PO keeps its lines and `currencyTotals` as ordered; the page shows
    "Returned" and "After returns" per currency from the server (`PurchaseOrder.returnedTotals`, computed in SQL, never
    added across currencies) and the completion journal posts ordered minus returned per currency (a fully returned
    currency posts nothing). (5) A repeated delivery is ADDITIVE at the price current when it arrives (the weighted average
    material returns read); only an EDIT re-prices what was already delivered. My first version recomputed
    `received x price` on every delivery and broke two existing weighted-average tests (expected 12, got 15): a simpler rule
    that changes an existing number needs those tests read before it is kept.
    Also found and fixed on the way: `recordDirectDelivery` updated `po_lines` by line id alone, so a line id from another
    purchase order (or company) could be delivered and charged through this PO's project; the UPDATE now requires
    `po_id = the PO` and refuses otherwise (`not a line of this purchase order`, tested).
    The backfill for rows the old code left (`services/gateway/src/scripts/backfill-direct-delivery-cost.ts`, compiled by
    the gateway build and run on the VPS from `services/gateway` after sourcing `/opt/fnc-erp/.env`, same pattern as #44):
    `node dist/scripts/backfill-direct-delivery-cost.js [--company "<name or id>"]` is a dry run listing four steps: (1)
    relabel USD-line rows labelled IQD to the line's currency (the amount was never converted, so only the label moves);
    rows converted at the old ~1,546 rate are recognised by `fx_rate_to_base <> 1` or an amount 100 times the line's value
    and left alone; (2) re-price stale amounts, ONLY with `--reprice` (it changes a figure someone may have reported on, so
    read the list first); (3) the offset for approved or credited returns that never got one (RTN-NY-PO-2026-0101);
    (4) relabel the material-return offsets of a single-currency direct-delivery return, and REPORT, never change, one that
    mixed a Store Out with a direct delivery or two currencies (its IQD number cannot be split). `--apply --actor-email
    <admin>` does it in ONE transaction, writes one `audit_log` row per project, then re-reads the COMMITTED data on a
    second connection and fails if anything it should have fixed is still wrong or an audit row is missing. Audit rows are
    plain SQL, not `logAudit`: `logAudit` swallows its own errors, and a failed insert inside the transaction would have
    turned COMMIT into a silent ROLLBACK while the script printed APPLIED (#48). Take `scripts/backup-db.sh` first.
    Traps met: (i) *a "report the ambiguous ones" query that flags correct data.* My first step 4 listed every IQD
    material-return row of a return that has a foreign direct line, which also matched returns the NEW code wrote
    correctly (one row per currency: IQD for the stock part, USD for the direct part). Reading the query against what the
    current code produces, then adding a test that runs the real mutation on a mixed return, found it; a backfill's
    "suspicious" filter must exclude what current code writes. (ii) the test fixtures are the OLD state, which the old code
    can no longer produce: build the row with the real mutation, then age it with SQL (relabel to IQD, delete the offset,
    change the price directly), and say so in the test. (iii) a test that plans over the whole company reads other tests'
    rows: scope by a project made per test and clear the cost rows in `beforeEach`. (iv) `createPOReturn` refuses a line
    that was never received, so "a return on a line with no jobsite cost row" needs `qty_received` set by SQL.
    Mutation-checked: 19 on the gateway code (the cost, offset, journal and display paths), 3 on the page and 14 on the
    backfill; two survivors (the Store Out line and the converted-delivery guards of step 4) each got a test and then
    died. Tests: `services/gateway/tests/po-direct-delivery-cost.test.ts` (real Postgres, 18),
    `backfill-direct-delivery-cost.test.ts` (23), one more case in `project-material-return.test.ts`, and
    `apps/web/src/pages/procurement/__tests__/procurement.test.tsx` (the Returned / After returns lines).
    Still open, not part of this change: the stock side of a vendor return on a PO delivered to inventory (the goods are
    still counted as received); `stock_issue` and Store Out `material_return` rows are still labelled IQD (a Store Out is
    costed from the product's own cost, which has its own currency question, #43); the completion journal and the
    direct-delivery cost may both charge the same goods to the project (a known open item, G17, not checked here); a PO funded by an employee advance is
    not netted; the cost uses `unit_price` where the receipt screens use `actual_unit_price`. Related to #6, #23, #44, #48, #56.

66. **A field that meant "the owner" when a document was created by hand silently means "the person who clicked last" once
    a system step creates the document.** Before the requisition split (G1) a purchase order was created by its organizer,
    so `purchase_orders.created_by` and `organizer_id` were the same person and code could read either. The fork
    (`finishBuyingRequisitionCore`) creates the child PO when Finish Buying runs, and it wrote `created_by = auth.userId`,
    the user whose action happened to complete the set (a buyer recording the last purchase, an admin approving the last
    over-tolerance purchase, or the organizer), while `organizer_id` correctly carried the requisition's organizer. On
    production 250 of 297 requisition-linked POs named that person in `created_by` (45 already matched, 2 belong to
    requisitions with no organizer, 0 were anything else). The user saw the buyer's name where the organizer's belonged
    and the organizer "losing ownership". `organizer_id` was never overwritten (checked on every row: 0 differ); only two
    places read `created_by` for a PO: the PO page's "Created by" box (`fetchFullPurchaseOrderGW`,
    `PurchaseOrderDetail.tsx`) and the non-admin gate of `submitPOEditRequest` (`created_by OR assigned_to OR project
    member`, no organizer, so an organizer who was not on the project was refused with "You are not associated with this PO
    or its project": 85 of 297 POs, 82 still open). Every other PO check uses `organizer_id` (`userIsOrganizerGW`).
    Same family as #23 and #24 (a rule that was right for one creation path drifts when a second path is added).
    Decision (the user's, after I recommended the narrower fix of letting the organizer through the gate and showing an
    Organizer box): the forked PO continues the requisition's ownership, so `created_by` is the requisition's organizer,
    falling back to the finisher only when the requisition has no organizer (`created_by` is NOT NULL). Who finished the
    buying is not lost: it stays in `requisition_approval_log` (action `finish_buying`, `actor_id`). Consequence to know:
    the finisher (typically a buyer) no longer passes the `submitPOEditRequest` gate through `created_by`; they still can
    as an admin, an assigned user or a project member. If buyers should keep that, widen the gate; it was deliberately
    not touched here.
    The backfill (`services/gateway/src/scripts/backfill-po-ownership.ts`, compiled by the gateway build and run on the VPS
    from `services/gateway` after sourcing `/opt/fnc-erp/.env`): `node dist/scripts/backfill-po-ownership.js [--company
    "<name or id>"]` is a dry run; `--apply --actor-email <admin>` sets `created_by` to the requisition's organizer in one
    transaction, writes one `audit_log` row per PO with the OLD and NEW `created_by` (so it can be undone from there), then
    re-reads the committed data on a second connection and fails if anything is still wrong or an audit row is missing.
    It only touches a PO whose `created_by` is an actor of a `finish_buying` row of ITS OWN requisition, i.e. exactly what
    the fork wrote: a PO somebody created by hand or a legacy one on a `REQ-MIG-*` requisition keeps its creator; a
    requisition without an organizer is counted and left. `organizer_id` is never written. Take `scripts/backup-db.sh`
    first. Audit rows are plain SQL, not `logAudit` (#48).
    Traps met: (i) a test that makes the PO with the SAME user as organizer and finisher (the existing Finish Buying
    fixtures do) can never see this bug; the fixture needs two users. (ii) A mutation survived the first tests: removing
    `po.created_by <> r.organizer_id` from the plan changed nothing because the finisher guard alone excluded the PO, since
    in my fixtures the organizer was never also the finisher. The common real case, an organizer who finished their own
    buying, needed its own test (it would otherwise list a no-op and make the guarded UPDATE count differ). (iii) Cleanup of
    a test that makes attachments: `po_line_purchases.receipt_attachment_id` points AT `document_attachments` (#21), so the
    purchases of EVERY test company go before any attachment, and cleanup finds its companies by name prefix so a run that
    died half way cannot poison the next one (it did: 8 leftover companies after a few failed runs).
    Mutation-checked: 2 on the fork line (finisher again; no fallback) and 7 on the backfill, all killed. Tests:
    `services/gateway/tests/po-ownership-from-requisition.test.ts` (real Postgres, 14, two users through the real
    requisition flow). Related to #23, #24, #21, #48.

67. **A legacy column still read by screens after the write path moved to another column, and a cost label that is
    copied to a second table and never follows.** Two screens said "Last Cost" and both were wrong, for different
    reasons. (1) The Products list showed `products.average_cost` (migration 008, `DEFAULT 0`). Only the old inventory
    import ever set it (`routes/inventory-import.ts` inserts it once and its upsert never updates it again); the one
    per-product Cost today is `products.standard_cost` with `cost_currency`, written only by `applyProductCostChange`
    with a trail in `product_cost_history`. So every product of Nishtimani Yakam and Al Watanyia (181) showed 0, and
    Nishtimani Factory showed stale import numbers on 2,649 of 3,545 products (AC-008: 4.25 shown, real cost 4,500 IQD).
    Nothing errored: the column exists and is a valid number. (2) The product page's "Stock by Location" shows
    `stock_balances.average_cost` and `last_cost_currency`, which only a stock move changes (the trigger from migration
    283), so it is a copy of the product's cost taken when stock last moved. A Stock Adjustment cost correction that
    keeps the same number and changes only the currency (STEEL-018: 35 IQD to 35 USD on 26 Oct) updated the product and
    then hit `if (i.unit_cost === currentCost) return null` in `createStockAdjustment` (resolvers.ts), which compares
    the amount and ignores the currency, so the location kept saying 35 IQD. How to spot it: the same field name on two
    GraphQL types with different meanings (`Product.average_cost` is the legacy products column, `ProductBalance` /
    `StockBalance.average_cost` is the stock_balances one); a column that is 0 for some companies and plausible for
    another; `count(*) FILTER (WHERE p.average_cost > 0)` against the same for `standard_cost` per company; a cost
    history whose newest row disagrees with the location row.
    Production, read-only, 2026-11-09: of 979 Factory and 38 Yakam balance rows whose product has a cost currency, 765
    and 13 carry a different currency label, and 714 and 13 of those have exactly the same amount (the label is the
    only difference, "IQD" under a USD product); of the 548 such rows that hold stock, 507 were last set by an
    `opening_balance` move. `stock_balances.last_cost_currency` and `stock_moves.currency_code` both default to
    `'IQD'`, so legacy and backfilled rows were tagged IQD whatever the import's currency was.
    Fixed (1 of 3): the Products list reads `standard_cost` / `cost_currency`, a never-recorded cost (0) is a dash, and a
    cost without a currency keeps the "Currency not set" tag (`ProductsPage.test.tsx`, 4 mutations killed).
    Fixed (2 of 3): `createStockAdjustment` treats a currency change at the same amount as a correction. A location that
    holds stock gets the usual `cost_correction` move in the new currency; a location that holds nothing is re-tagged
    directly (a move needs qty > 0 and there is no value to restate; it used to THROW when the amount also differed, and
    the throw rolled back the product-level Cost change too); a currency counts only when one was actually given
    (explicit, or the product's own), so the IQD fallback cannot flip a location that is correctly tagged; a location
    with no balance row at all still throws. Tests in `stock-adjustment-cost-correction.test.ts` (5 new, 6 mutations
    killed).
    Fixed (3 of 3, data): `services/gateway/src/scripts/backfill-location-cost-currency.ts` (compiled by the gateway
    build, run on the VPS from `services/gateway` after sourcing `/opt/fnc-erp/.env`:
    `node dist/scripts/backfill-location-cost-currency.js [--company "<name or id>"]` is a dry run, `--apply
    --actor-email <admin>` writes). The rule comes from the user: the PRODUCT's currency is the corrected one, so a
    location tagged IQD under a product whose cost currency is USD, at exactly the same amount, becomes USD. Products
    that are IQD are genuinely IQD (the user has both kinds) and are never touched; a product with no currency has
    nothing to follow; rows whose amount differs (about 50 on production: 20,098 IQD under a 0.50 USD product, but also
    0.2405 under 0.24) are LISTED for a person and never changed; a product held in another company's location (11 rows
    at Yakam) and virtual locations are skipped. A row holding stock gets a `cost_correction` move (same location to
    itself, full quantity, same cost, USD), which keeps the append-only ledger in step; the balance's `last_move_at` is
    put back (a correction is not a physical movement, and transfer pricing ranks lots by it); an empty row is
    relabelled directly. One transaction, one `audit_log` row per row (old and new label, and how it was done), plain
    SQL for the audit rows (#48), then a re-read of the COMMITTED data on a second connection (label, quantity, amount,
    last movement). By the script's own rules on production (read-only SQL, 2026-11-09): 716 rows, 547 holding stock and
    169 empty, none lot-tracked or negative, 58 with a reservation (which a correction leaves alone); all in Nishtimani
    Factory except 2 empty ones at Yakam. Tests: `backfill-location-cost-currency.test.ts` (12, real Postgres, fixtures
    built with real stock moves; 13 mutations killed).
    Traps met: (a) a count taken before an exclusion was designed (727 rows) is not what the finished script acts on
    (716): rerun the real rule before quoting a number. (b) `psql` reads the apostrophe in an `\echo` as an unterminated
    quote and prints an error line while the queries still run, so a stray "unterminated quoted string" above a result
    is the echo, not the query. (c) `CREATE TEMP TABLE ... ON COMMIT DROP AS SELECT ... WHERE id = ANY($1)` takes a bound
    parameter, and keeps `last_move_at` exact where a JavaScript round trip could lose digits.
    Fixed (step 3, same day): the Stock Balances page and `stockBalanceSnapshot`. The page labelled every row's last cost
    and value `IQD` and added every row into one "Total Inventory Value" labelled IQD, although a location's last cost has
    its own currency (`stock_balances.last_cost_currency`) and nothing here is ever converted. Now every snapshot row
    carries `currency_code`, the snapshot returns `totals` (one figure per currency, summed in SQL, ordered by currency),
    and the page shows one value card per currency and each row in its own currency. `totalValue` / `currency` stay on the
    type only for a browser tab still open on the previous release and are now the IQD rows' total alone, labelled IQD
    (removing a field would break such a tab with a validation error). `currency_code` is nullable on purpose (#38: a
    non-null violation would null the whole snapshot). Tests: `stock-balance-snapshot-currency.test.ts` (9, through the
    real ApolloServer, 6 mutations killed) and the "currencies" block in `inventory.test.tsx` (4, 6 mutations killed).
    Found, NOT fixed: the Inventory Valuation Report query (`inventoryValuationReport`) does not work at all. Its SQL names
    the column `average_cost` but the mapper reads `row.avg_cost`, so every `avgCost` is NaN and GraphQL refuses it
    (`Float cannot represent non numeric value: NaN`, reproduced through the real schema against dev data, so any company
    with stock gets an error instead of a report). Behind that it hard-codes `'IQD'`, adds every currency into one
    `totalValue`, does not exclude virtual locations, returns `totalLocations: 0` / `lowStockItems: 0` /
    `byLocation: []` as literals (#34), and the page draws the headline total with `currency="USD"` while its rows say
    IQD. Fix the column first, then the currency the same way as the snapshot (a currency on every row, totals per
    currency). Nothing caught it because no test runs that query through the schema (#14, #38).
    Still open: `BOMForm.tsx` (`standard_cost: parseFloat(p.average_cost)`, so BOM cost planning starts from the legacy
    number) and `StoreOutPage.tsx` (the unit price prefill reads `prod.average_cost`) read the same legacy field through
    the same `PRODUCTS_QUERY`; 1,982 Factory products have no cost currency at all. Related to #43 (which "store price" a
    screen means), #56 (a copy that does not follow its source) and #34 (a report that looks empty while the data is fine).

68. **A printed document in a variable web font becomes Type 3 text cut into pieces at every space and hyphen, and a PDF
    program that re-flows it puts letters on top of each other.** The invoice number in the payment line of NY-INV-2026-0005
    ("Reference invoice number NY-INV-2026-0005 in your payment.") showed its "Y-I" overlapping, in a PDF saved from the
    Invoice page and opened in a PDF program (dotted boxes around the text blocks, the look of an editing viewer). It could
    not be reproduced on screen: the stored number is plain ASCII (checked on production, all 14 invoice numbers), the page
    rendered cleanly in Chrome and Edge at 100, 125 and 150 % display scaling and at the zoom the public verification page
    uses, and the PDF was clean in Chrome's viewer and in MuPDF. What the PDF did show: `invoiceHtml.ts` loaded Inter from
    Google Fonts, which is a VARIABLE font, and Chrome wrote it as Type 3 fonts. The payment line was 32 separate text runs
    alternating between two Type 3 fonts at every space and punctuation mark (`NY` | `-` | `INV` | `-2026-0005`), one PDF
    held 29 to 98 Type 3 fonts, and two pages weighed 233 KB (59 KB with real fonts). A program that re-flows text places
    each run itself, and the seams between a letter and a hyphen have no space to hide an error in: `Y-I` is exactly such a
    place. That this is what the user's program does is inferred (the dotted boxes, the location of the overlap), not
    observed: the program was never named and could not be run here.
    Fix: STATIC Inter (latin and latin-ext, 400/500/600/700, woff2, from @fontsource/inter 5.0.19, SIL OFL, licence file
    included) in `apps/web/public/fonts`, declared by `lib/documentFonts.ts` (`INTER_FONT_FACES`) and used by
    `buildInvoiceHTML` instead of the Google `@import`. It is the same Inter: page breaks were identical for 1 to 30 rows,
    plain and letterhead (10 cases) and a line's width differed by under 1.4 pt. Checked in headless Chrome with the real
    code behind a server serving `public/` the way nginx does: the `srcDoc` preview iframe loads the fonts from the
    root-relative path (200), nothing is requested from Google, and the printed PDF has 0 Type 3 fonts (real Inter Regular,
    SemiBold, Bold and a latin-ext Inter Regular), the payment line is one run, and Kurdish letters (Ş ş û ê ç) are in one
    run too. Production serves the app from `/opt/fnc-erp/apps/web/dist` with `try_files $uri /index.html` and no CSP, so
    `/fonts/` is served from `dist/fonts` (Vite copies `public/`); after a deploy check
    `curl -I https://erp.npbsco.com/fonts/inter-latin-400-normal.woff2` answers 200 `font/woff2` (a missing file would
    return index.html with 200 and the page would quietly fall back to Arial).
    How to spot it: `page.get_fonts()` in PyMuPDF lists `Type3`; text extraction returns dozens of spans for one line; a
    two-page document of plain text is hundreds of KB; copy and paste from the PDF comes out wrong. Any Chrome-printed
    page that uses a Google variable font does it, not only Inter.
    NOT done, same cause: the other six document builders still import Google's variable Inter, so their PDFs are Type 3
    too (`expenseClaimHtml.ts`, `poHtml.ts`, `requisitionHtml.ts`, `storeInHtml.ts`, `storeOutHtml.ts`, `voucherHtml.ts`);
    the fix is one line each with the same `INTER_FONT_FACES`. The worker's `packages/pdf` templates have their own markup
    and no Inter import. Tests: `lib/__tests__/documentFonts.test.ts` (7, 6 mutations killed: the Google import back, the
    unicode ranges dropped, the wrong folder, a variable weight range, a subset left out, a font file missing).
    Related to #53, #54 (the invoice's print path) and #14 (a test cannot see how a PDF looks; the PDF was inspected).

69. **A new field on a line that several screens and renderers show: the unit of measure on invoice lines.** The request
    (a screenshot of the printed table) was a "Unit" column right after Qty with Ea, M, Lot, Roll, Set, Box. Before
    building: `project_invoice_lines` had no unit (migration 021), all 189 production lines (14 invoices) were typed by
    hand with no source record to take a unit from, and units elsewhere in the system are inconsistent free text (`po_lines`
    alone has 'pc', 'No.', 'EA', 'EA.', 'Nos', 'box', 'Box', 'L.S', 'LS' as separate values), so a free text box would have
    repeated that. The user chose (asked, not assumed): pick from a list or type your own, the list Ea, M, Lot, Roll, Set,
    Box, Kg, L, Pack, Pair, Day, existing lines left blank (a dash), new lines start as Ea.
    Design. Migration 318: `uom VARCHAR(20)`, nullable, `CHECK (uom IS NULL OR btrim(uom) <> '')`; NULL means "never set"
    (every older line, not guessed at). The server accepts any text up to 20 characters and has NO whitelist
    (`services/gateway/src/lib/invoiceUnit.ts`: trim, collapse inner spaces, empty becomes NULL, over 20 refused), so the
    web's list (`lib/invoiceUnits.ts`) is only a convenience and there is no second list to drift (#30). Units are checked
    before a document number is taken (`nextDocumentNumber` is a sequence, so a refusal after it would burn a number). On
    edit, a unit left out keeps the stored one, an empty one or null clears it. Readers: the shared `mapInvoiceLine`
    (`projectInvoice` and the re-fetch inside `updateProjectInvoice`) and the public verification route, which maps explicit
    fields (#55, #58). The public route's pinned list of line keys (`project-invoice-review-flags.test.ts`) failed when `uom`
    was added: that guard exists so an internal review field can never leak, and `uom` is a printed field, so the list was
    updated deliberately. Web: `UnitSelect` (a select with the list, a stored value that is not in the list kept as a
    choice, and "Other..." turning into a text box limited to 20), a Unit column in the create wizard and the edit screen and
    the on-screen lines table, `lib/invoiceLineInputs.ts` for the create mapping, a locale group `invoiceUnit` in both
    languages (every key used was checked to resolve in both, #26).
    The printed table. The unit goes in through `esc()` (#54; a hostile unit is tested). Adding a column cost the printed
    Description column width: at print width it fell from 157 px to 104 px (a four-line description), because the money
    columns were 140/140/150 px hints with wrapping allowed, far wider than their numbers. Fix: money cells are
    `white-space:nowrap` and the hints are 120/120/132, which gave Description 159 px for ordinary amounts (130 px only when an
    amount has seven digits, because nowrap makes the column fit its number). Page breaks were identical to the previous
    layout for 1 to 30 rows, plain and letterhead (10 cases, long descriptions). Measured in headless Chrome on the real HTML.
    Not changed: the worker's own invoice PDF template (`packages/pdf/src/templates/invoice.ts`, its own table and no Unit
    column; on production its 4 `PROJECT_INVOICE_PDF_REQUESTED` events all failed, so it is not in use) and the REST create
    route in the projects service (it builds lines from sources and leaves the unit NULL; every production line is manual).
    Traps met. (a) A test that asserts "the next invoice number is the previous plus one" proves nothing for a company
    with no `document_sequences` row: `nextDocumentNumber` then returns `INV-<milliseconds>-<random>`, and the assertion
    passed once and then failed every run. Give the test company a real sequence row. (b) My mutation script said KILLED for
    a mutation whose pattern matched nothing: the Bash heredoc had swallowed a backslash in the regex (`\s` became `s`), the
    code was unchanged, and the "kill" was that flaky test. Write scripts that contain regexes with the file tool, and
    treat a result as meaningful only when the script also reports that the pattern was found exactly once. (c) `eslint
    --fix` removed a type cast I needed for `.value` and left an error-typed return (use the generic form
    `getAllByLabelText<HTMLSelectElement | HTMLInputElement>(...)`); auto-fix is for new files only (#37). Tests:
    `services/gateway/tests/invoice-line-unit.test.ts` (18, real Postgres through ApolloServer and the public route, 9
    mutations killed), `lib/__tests__/{invoiceUnits,invoiceHtmlUnit,invoiceLineInputs}.test.ts`,
    `components/ui/__tests__/{UnitSelect,InvoiceBuilderUnit}.test.tsx`, `pages/projects/invoices/__tests__/InvoiceDetailUnit.test.tsx`
    (21 web mutations killed). Related to #55, #58, #54, #30 and #63 (the print layout).

70. **A list that keeps its filters in component state loses them on Back, and the product page's own Back button would
    have defeated a URL-only fix.** The report: filter Products by category, open a product, click Back, the filter is
    gone. `ProductsPage` held its five filters (search, category, store, Low Stock Only, Manufactured Only) in `useState`,
    and the page unmounts when a row is opened. The product page's Back is `<PageHeader backPath="/inventory/products">`,
    which calls `navigate(backPath)`: a fresh visit to the bare path with no query string, not a step back in history.
    Keeping the filters in the URL would therefore have fixed only the browser's Back button, which is why the fix follows
    the convention the Projects and Requisitions lists already use instead: `sessionStorage`, key `products-page-filters`,
    written on every change and read when the page opens. Read defensively: a category that is not one of the four is
    dropped, a store is kept only under Raw Material (it means nothing under another category), values of the wrong type
    are ignored, and corrupt or blocked storage (an accessor that throws) just starts with no filters. It lasts for the
    browser tab: closing the tab resets it, by the same rule as the other two lists. Tests: `ProductsPageFilters.test.tsx`
    (14) walks the real flow through a router (open a product, then the Back button and then the browser's back) for the
    category, the store, the search text and both toggles, plus a cleared filter being remembered as cleared and each of the
    defensive reads; 12 mutations killed.
    Audit, approximate (pages that render `<FilterBar>` and mention neither `sessionStorage` nor `useSearchParams`): 25 of
    28 keep nothing, among them Vendors, Employees, Users, Manufacturing Orders and Requests, Payment Vouchers, Leave
    Requests, Stock Balances, Accounts, Locations, the two interco lists and the reports. `useSearchParams` in Lots and
    Stock Moves may only READ incoming links, so those two are not confirmed to keep anything. NOT changed (the request was
    Products). The same ten lines now exist three times (Projects, Requisitions, Products): if more lists get this, move
    them into one hook rather than a fourth copy. **My Queue followed on 2026-11-21 (the fourth copy, key
    `my-queue-filters`):** it keeps the search, the Type and Action boxes, the KPI tile (Needs My Approval, Overdue) and the
    page the person was on; an explicit `?filter=approval` link still wins over a remembered tile; the "back to page 1 when a
    filter changes" effect must skip its first run or it throws away the remembered page. A first set of tests left four
    mutants alive, each naming a missing assertion: the Action box was never exercised, the saved page was never read back
    from storage, an unknown tile value was only checked through the rows (check the "My Queue" tile is the pressed one), and
    the page-1 reset used a search that matched fewer rows than a page (the clamp hid it; use a filter that still matches
    more than one page). The older `MyQueuePage.test.tsx` now clears `sessionStorage` before each test, because state that
    persists leaks between tests of one file. Tests: `queue/__tests__/MyQueuePageFilters.test.tsx` (13, through a real router
    with a Back link to the bare path); 14 mutations killed.
    Traps met in the test. `Select` with `options` is a searchable portal select, not a native `<select>`: open it by
    clicking what it currently shows and choose the option on `mouseDown` (#59), and a store name is also printed in a
    product row, so take the LAST text match and assert on which rows are shown instead of on ambiguous text. A "mutation
    killed" can be a compile error (`Tests  no tests`), so a result without a test count is not a kill. `eslint --fix`
    strips casts it thinks are unnecessary (#69); give the query a generic instead.

71. **Adding a "configurable" lifecycle phase means finding every place that still holds the list, the shortcut that
    jumps over it, and the message nobody sees.** The project lifecycle is company config (`lifecycle_phases`,
    migrations 166 / 175), so the stage bar picked up a new Financing step (between Execution and Closeout) from one
    migration row. Everything else that still knew "the six phases" did not: the new-company seed
    (`company-management.ts`), the admin override's valid list (`adminSetPhase`) and its dropdown, the web's fallback
    stage list, the project form's stepper (its index came from `status`, so Closeout would have shown as step 6 of 7),
    and the Settings sentence "The six phases are fixed". Found by grepping `closeout` across the repo, not by the
    feature itself. Same family as #30 (parallel lists drifting). Fix: one list on the gateway
    (`services/gateway/src/lib/projectLifecycle.ts`), and a test that parses the migrations and the new-company seed and
    fails when they disagree with it. The test must parse the SOURCES: `fnc_erp_test` has no `lifecycle_phases` rows at
    all (166 seeds only the companies that exist when it runs), so a test that reads the table checks nothing.
    The design itself: Financing is a PHASE, not a status. `projects.status` stays `approved` through it, so every
    existing check on an approved project (POs, costs, invoicing, the state machine) is untouched, and the move is
    phase-only like `advancePhase` for Scope Review to Bidding. Execution to Financing is `advancePhase('financing')`
    (End Execution, with a confirm bar); `completeProject` (Close Project) now demands phase `financing` and a settled
    invoice list. Three things this turned up:
    (a) *A shortcut that skips the new step.* `completeProject` went straight from Execution to Closeout, and a second
    path, the REST `POST /projects/:id/complete` in the projects service, closes a project without ever setting a phase.
    Gating only the GraphQL one would have left the rule bypassable, so the invoice rule is one function in
    `packages/db/src/projectCloseout.ts` used by both (the REST route does not use phases, so only the invoice rule
    applies there). Grep every writer of `status='completed'`.
    (b) *A refusal the user never sees.* The status bar's `executeBtn` had no catch and the Apollo error link toasts
    nothing for GraphQL errors, so the new, clear server messages ("1 invoice is not fully paid yet (1 issued, unpaid)")
    would have been an unhandled rejection and a button that seemed dead. Every status-bar button now toasts the
    server's message. How to spot it: a mutation call with no `.catch` / `try` and no `onError`.
    (c) *A hint that depends on which tab you visited.* The invoices query was `skip`ped unless the Contract Management
    tab was open, so the Close Project button would only have learned about unpaid invoices after a visit there. It loads
    in the Financing phase whatever tab is open; the server stays the authority and the web mirror
    (`lib/projectFinancing.ts`) is pinned to the server file by a test (#58 pattern).
    Rule chosen on purpose (#33): an allow-list of what SETTLES an invoice (`paid`, or `cancelled` / `void` which are not
    invoices), so a status added to `project_invoices_status_check` later blocks the close by default instead of letting
    it through; a test fails until a new status is classified. The unknown-status safeguard could only be tested through a
    pure function (`summariseInvoiceStatusCounts`) because the CHECK constraint refuses to store an unknown status: the
    first version of the test fed the blocker a hand-built state and the mutation that put the deny-list back SURVIVED.
    Who may end execution and close out: the project's own manager (`project_manager_id`, an employee linked to the user)
    OR a `projects.approve` holder (admins pass); one function, `callerCanCloseOutProjectGW`. A manager who lacks
    `projects.approve` can now close their own project (before, `completeProject` needed the permission); the user asked
    for this. A project with no invoices (or only cancelled / void ones) can be closed only by an administrator
    (system / company admin or a projects module admin); an unpaid invoice blocks everyone. The Admin Override panel
    (`adminSetPhase`) is untouched and can still move a project to any phase.
    Tooling traps met. (i) `node -e` through Bash and a `String.replace` patch of a script both mangled a regex / newline
    (#69): write scripts with the file tool. (ii) A mutation pattern that matches twice is skipped, not killed: the admin
    expression existed in two places, so the pattern needed its neighbouring line. (iii) The projects service creates an
    analytic account coded `PRJ-` + the project code in a `varchar(20)`, so a test project code over 16 characters
    returns a bare 500. (iv) `eslint --fix` on new files only (#37).
    Tests: `services/gateway/tests/project-financing-phase.test.ts` (real Postgres and the real ApolloServer, 30; 13
    mutations killed), `services/projects/tests/project-close-invoices.test.ts` (REST, 3; mutation-checked),
    `apps/web/src/components/projects/__tests__/ProjectStatusBar.test.tsx` (10) and `lib/__tests__/projectFinancing.test.ts`
    (8) (10 mutations killed). Not covered by an automated test: `ProjectDetail`'s wiring of the gate (no page harness for
    a 36k-line file) and the screens in a browser. Related to #30, #33, #58, #12.

72. **Removing a form field can orphan the control that served it, and a number to calculate from may be a field nobody
    fills.** The request: take Budget Amount off the new-RFQ and edit-project forms and put withholding tax (WHT) there,
    "calculated from the Bid Price". Three things were hiding behind it.
    (a) *The Currency selector served the removed field.* The form's one Currency box sent only `budgetCurrency`;
    `projectValueCurrency` was never sent, so `createRFQ` stored the Bid Price's currency as `'IQD'`
    (`i.projectValueCurrency ?? 'IQD'`) whatever was picked (production: the one project with a Bid Price is labelled IQD
    beside a USD budget). With the Budget gone the selector would have labelled nothing, and a tax amount has to carry a
    currency. Fix: the form sends both currencies from the one selector. Same family as #65(b) (a hard-coded `'IQD'`
    label). Visible side effect, deliberate: the cost summary's `grossMargin` is shown only when a currency equals
    `projectValueCurrency`, so a USD project now gets a margin it never had. Spot it: for any field you remove, grep what
    else its inputs fed (here `currencyCode` also set `budget_currency`, the header's display currency).
    (b) *Production data decided the base.* "Bid Price" is three different things here: `projects.project_value` (typed on
    the form, labelled "Bid Price (Project Value)"), the Bidding tab's computed price (`bid_commercial_summary` and
    `project_bid_revisions`) and `rfq_lines.bid_unit_price`. Read-only SELECTs on production (152 projects) showed 1
    project with a typed Bid Price, 0 with a bid summary or revision, 0 priced RFQ lines, 20 contracts, and 1 project
    with a Budget Amount (so removing it breaks almost nothing, and nothing else sets the budget afterwards). The tax
    therefore calculates from the typed field, shows no amount (null, not 0) until one is typed, and says so on the form.
    Check what people actually fill in before choosing the number a calculation hangs on.
    (c) *Store the settings, calculate the figure.* Migration 320 adds `projects.wht_applies`, `wht_scenario`, `wht_rate`
    (same shape and CHECK as `project_invoices`, migration 063; a table CHECK `projects_wht_consistent` also keeps
    "applies needs a scenario, off means no scenario and a zero rate" true whatever writes the row). The amount is
    `project_value x wht_rate`, rounded to four decimals like an invoice, computed in `projectRowToGQL` on every read;
    storing it would go stale the moment the Bid Price changed (#56). `project_value` is `NUMERIC(.,2)`, so the tax is
    worked out from the stored two-decimal price (a test typed 1234.5678 and expected 40.7407, the stored 1234.57 gives
    40.7408). The GraphQL fields are all nullable (#38). Settings change only when the update input mentions them: the
    status bar's schedule update sends none of the three, and a `COALESCE` per column cannot clear a scenario, so the
    UPDATE uses `CASE WHEN $27::boolean` with every parameter cast (#57 trap (a)). Validation runs BEFORE the project
    number is taken or the analytic account is made, and an unknown scenario or an out-of-range rate is refused with a
    message, never quietly replaced (#30). A rate may have at most two decimals of a percent; the form and the server
    both refuse more instead of rounding what the person typed.
    Kept on purpose: the API still accepts `budgetAmount` (an old browser tab keeps working), an edit that omits it keeps
    the stored budget (`COALESCE`), and `EditProjectDrawer` (a second Budget field, imported nowhere) was deleted with its
    30 `proj.edit.*` strings. Invoices are untouched: their WHT is still typed per invoice (the wizard starts at 3%, as the
    project form does, and ignores the company default `system_configuration.default_wht_rate`, also 3% everywhere).
    Tooling traps met. (i) A mock whose `useQuery` returns a fresh `data` object each call loops a component whose effect
    depends on it until the worker runs out of memory; the run then HANGS instead of failing (#60.3): hand back one
    object, run vitest with `timeout` and output to a file, and stop the leftover node processes. (ii) A test that calls
    `createRFQ` needs the company's `project` and `rfq` document sequences (`deriveRfqNumber` reads `.rows[0].prefix` and
    throws a bare TypeError without them); the test adds and removes them, and removes the analytic accounts
    `createProject` makes, or the next run collides on the same code. (iii) The shell patch trap again (#69): write
    scripts that hold regexes or newlines with the file tool.
    Tests: `services/gateway/tests/project-withholding-tax.test.ts` (real Postgres through the real ApolloServer, 26; 13
    mutations killed), `apps/web/src/pages/projects/form/__tests__/ProjectForm.test.tsx` (14, drives the real form) and
    `lib/__tests__/projectWht.test.ts` (11, pins the scenario list and rounding to the server file) (16 mutations killed).
    Not covered by an automated test: the Overview's Withholding Tax row in `ProjectDetail` (no page harness) and the
    screens in a browser. Related to #30, #38, #56, #65, #71.

73. **A "catch-all" branch in a type-to-label mapping, and a sibling screen on a different permission key.** The
    Bidding tab's file areas were two: Technical and Commercial, stored as `document_attachments` of entity type
    `bid_package_technical` / `bid_package_commercial` (migration 171). `bidPackageFileList` mapped the stored type
    back to the name the page uses with `entity_type === 'bid_package_technical' ? 'technical' : 'commercial'`, and
    the upload and delete resolvers each repeated the pair. Adding Cost Analysis and Clarifications (migration 321)
    through that code would have labelled both as Commercial, with no error, and the page, which files by that
    label, would have shown a Cost Analysis upload under Commercial. Fix: one map
    (`services/gateway/src/lib/bidPackages.ts`: entity type, label and whether the API hides it from a technical
    member, per area) used by all three resolvers, with a lookup that THROWS on an unknown type
    (`bidTypeFromEntityType`) and an upload that refuses an unknown `bidType` with a message naming the allowed ones.
    How to spot it: a two-value ternary or `else` that decides what a stored value means; adding a third value is
    where it breaks. Grep the resolvers for `=== '...' ? '...' : '...'` on a type column before adding a value.
    The same change turned up four more things:
    (a) *The old Clarifications Bid was a different feature on a different permission key.* It was the Technical
    Queries screen (`project_tqs`, ~1,000 lines of UI, ten GraphQL operations) gated by `projects.qaqc.*`, while the
    two sub-tabs beside it used `projects.bidding.*`. A user could open the Bidding tab and get a permission error
    inside one of its sub-tabs. Spot it: compare the permission key each sub-tab's queries and mutations ask for with
    the key the tab itself needs. Before removing the screen, production was read: 0 TQs and 0 TQ attachments, so
    nothing was lost; the table `project_tqs` and the `tq` value of the entity-type CHECK were KEPT (empty), so a
    code-only rollback still works (#39). Removing a feature also means removing its entry in the project Attachments
    registry (`lib/projectFiles.ts`) and its label under `proj.detail.fileSource`, and re-running codegen.
    (b) *A new Attachments source needs a label in both languages, and nothing fails without it.* The Attachments tab
    prints `proj.detail.fileSource.<source>`; a source with no label shows the raw dotted key. I had added the two
    sources to the registry and the page and only found the missing labels by asking what else reads the registry.
    `lib/__tests__/projectFileSourceLabels.test.ts` now reads every source key out of the gateway file and fails
    for a source with no label, or a label for a source that is gone, in en and ar (#26, #51).
    (c) *The page hid Commercial from technical-only team members; the API never did.* `bidPackageFiles` has always
    returned Commercial files to anyone holding `projects.bidding.view`, and the upload notice goes to every team
    member with the file name. Cost Analysis is pricing material, so it is enforced on the server for the list, the
    upload (and the list it returns) and the delete, with the same rule as the Attachments tab
    (`canSeeProjectCommercialFilesGW`). Commercial was first left as it was (narrowing it is the user's call) and was
    closed the same day on the user's instruction ("fix the API"): it narrows only what a technical member can fetch by
    calling the API directly, nothing the page showed them. One flag per area in `lib/bidPackages.ts`
    (`apiHiddenFromTechnicalMembers`), pinned equal to the page's list by `bidPackageTabs.test.ts`. A delete a
    technical member is not allowed returns `true` and matches nothing: the test reads the row afterwards instead of
    trusting the result. Still open, by the user's choice or out of scope: the upload notification naming a Cost
    Analysis or Commercial file to technical members (user: keep as it is), and the Commercial BUILDER queries
    (`bidCostItems`, `bidSupplierQuotations`, `bidCommercialSummary` and their mutations), which still need only
    `projects.bidding.view`; they feed the full (non-simple) bid mode, which all three companies have switched off.
    (d) *Tooling.* jsdom's `File` has no `arrayBuffer()`, which the real upload code calls, so every upload test
    failed at first, Technical included, which looked like a regression in code that had not changed; give the test
    file one. The Bidding tab had no render test at all (a 36k-line file with no harness); `BiddingTab` is now
    exported for tests, like `AttachmentsTab`, and rendered with its props. A scan of ProjectDetail's translation keys
    against the locales showed 21 keys already missing before this change (the list in #51 plus `directCostTotal2`,
    `raisedBy2`, `drawing3`, `spec`, `location`, `inspector2`, `attendees2`, `acknowledged2`, `resp`,
    `totalWorkforceToday`, `totalCriticalCompleteInProgress`, `activitiesDependencies`, `submittedValue`,
    `isCurrentlyWorkingOnThisVo`, `workPkg`); to tell yours from older ones, run the same scan on the pre-change
    source against the locale files at `git HEAD` and compare. All 21 were then added on the user's instruction: the
    English is what stood in the JSX before the conversion (`git show 760645f -- ProjectDetail.tsx`, the removed `-`
    lines), with `<0>` where the page puts a `<strong>` / `<span>` and `{{name}}` equal to the `values` it passes; the
    Arabic is mine and reuses the file's own terms. `i18n/__tests__/projectDetailKeys.test.ts` now reads every literal
    `t('...')` and `i18nKey` out of ProjectDetail.tsx and fails for any key missing in en or ar, and checks each of the
    21 has the same highlighted parts in both languages (an Arabic string may drop a value, never add one).
    (e) *A phrase to type, translated, against a code constant that is not.* The as-built "Supersede" confirmation
    unlocks its button only when the input equals `requireConfirmPhrase` (`'SUPERSEDE'`, ProjectDetail.tsx), but the
    instruction and the placeholder showed `t('proj.detail.supersede2')`: in Arabic "استبدال". An Arabic user was told
    to type a word the code would never accept, so the destructive action could not be confirmed (same trap as #25a,
    found while writing the Arabic for "Type <0>…</0> to unlock the confirm button"). Both now show the constant itself,
    in both languages, and the unused `supersede2` key is gone. Spot it: a `requireConfirmPhrase`, or any `=== 'ENGLISH'`
    comparison, next to a text the user is told to type. The page has no harness for that modal, so the test pins the
    source lines (`projectDetailKeys.test.ts`); check it by eye in Arabic.
    Tests: `services/gateway/tests/bid-package-files.test.ts` (real Postgres through the real ApolloServer, 24: each
    area uploads, lists under its own name and deletes; the four kept apart; unknown type refused; another company's
    file and project; view-only, no permission, technical member, commercial member, PM, admin; the old TQ operations
    are gone from the schema), `project-files.test.ts` (the two new sources, the Cost Analysis visibility),
    `apps/web/src/pages/projects/detail/__tests__/BiddingTab.test.tsx` (24: the sub-tabs per viewer, each area's own
    files and heading, where a dropped file goes, any file type, delete and no-edit), `lib/__tests__/bidPackageTabs.test.ts`
    (pins the four kinds and the hidden ones to the gateway file), `projectFileSourceLabels.test.ts` and
    `i18n/__tests__/projectDetailKeys.test.ts`. 11 mutations on the gateway, 10 on the web and 6 on the translations,
    all killed (one survived at first: nothing pinned the placeholder of the phrase box). Related to #20 (the CHECK
    constraint), #24, #25, #29, #30, #51, #52.

74. **A line's currency guessed by a fallback chain on the screen, defaulted to IQD by three writers, and a form that
    cannot see what is stored.** NF-PO-2026-0163 (Nishtimani Factory, USD): the Order total read "24 IQD + 695.25 USD"
    while the Lines table printed that line as "24 USD". Line 3 ("Corner angle") was ADDED by an approved edit request on
    7 Nov. The requisition's edit form had no currency for an added line, so the payload carried none and the server
    filled in `?? 'IQD'` (`applyRequisitionEditChanges`; the PO side fell back to the company base currency). The totals
    group by `po_lines.currency_code` (IQD); the page printed `market_price_currency ?? requested_currency_code ??
    po.currency_code` and never looked at the stored column, so it showed the PO's USD. Nothing here was caused by the
    9 Nov backfills: they write `stock_moves`, `stock_balances` and `purchase_orders.created_by`, never `po_lines`, and
    this line was IQD two days before any of them ran (audit_log lists every backfill row; none points at it).
    Four separate faults, one symptom:
    (a) *The screen's fallback chain.* The Actual price, Unit price, Total and Initial price cells, the buying panel, the
    print and the Edit PO form all repeated the chain. Fix: one function, `poLineCurrency`
    (`apps/web/src/lib/poLineCurrency.ts`), stored currency first; the old columns only when the stored one was not
    loaded, and the page query now asks for `currency_code` (a test reads the query document, because the page tests mock
    Apollo and could not tell). The Market pricing form's default currency keeps the old chain on purpose: it answers "what
    should this be priced in", not "what is it stored in".
    (b) *A form that compares against the same wrong guess.* The Edit PO form started each line's currency from the chain
    and decided "did it change" by comparing to the chain, so a user setting line 3 to USD compared USD with USD and saved
    NOTHING, with no error ("I fixed it and it still shows the same"). A control and the check of whether it changed
    must read the stored value, not a display heuristic.
    (c) *A silent default for a new row's currency.* `resolveAddedLineCurrency` (`lib/poEditChanges.ts`): the currency
    the request names, else the one every existing line shares, else an error naming the currencies; never IQD. It runs
    at submission (the request itself then carries the currency and the Edit Request card shows it, and the person
    asking is refused, not the approver) and again at approval for requests already pending. The requisition edit form
    gained a currency box (starts on the shared currency, empty on a mixed requisition, submit waits for one). The two
    older creation paths (`createPurchaseOrder`, `createRequisition`) set only `requested_currency_code` and left the
    stored one at the column default; they now store it. An existing test (`po-edit-request-impact`) had a mixed
    IQD/USD PO adding a line with no currency and relied on the old fallback; it now names the currency like the form.
    (d) *Store In labelled every receipt IQD.* `confirmReceipt` and `completeStoreInLineForResolvedProduct` inserted
    `stock_moves` without `currency_code` (migration 258 had already said the column was dead), and booked the product's
    cost against the BASE currency whatever the line was in. The cost written is `unit_price x fx_rate_to_base`, so only a
    converted line (rate other than 1) is really in the base currency; a G1 line (no rate) is in its own. Production, 8
    weeks to 11 Nov: 142 of 485 Store In moves were USD lines labelled IQD (the location's "last cost" copies that label,
    so receipts kept re-creating the kind of wrong Stock Balances currency the 9 Nov backfill relabelled once; most of
    those 716 rows came from opening balances, not receipts), and 37 product costs were
    recorded as IQD from USD lines (36 Factory, 1 Yakam). Reproduced through the real receipt flow before the fix: a USD
    product at 6.25 USD, receiving a 6.25 USD line, became 6.25 IQD. One function, `receiptCostCurrency`
    (`lib/receiptCost.ts`: base currency when converted, else the line's), used for the move, the product cost and, through
    `original.currency_code`, the reversal / repost helper. Consequence to know: with the correct currency a USD
    receipt that moves a USD product's price beyond the company tolerance now PARKS in Cost Change Approvals instead of
    silently flipping the product to IQD. How to spot it: a total and a row on one page in different currencies; a Store
    Out / balance labelled IQD under a USD product; `stock_moves.currency_code <> po_lines.currency_code` for
    `source_type='po_receipt'`; a request that "saves" and changes nothing (compare the payload with the form's initial value).
    What the data looked like (production, read-only, 11 Nov): 29 lines on 12 POs print a currency different from the stored
    one, in four families that need different answers, so none was bulk-changed. Stored IQD with no other hint on a USD PO
    (0163 line 3, 0102 lines 4 to 6, PO-2026-0011, 0014, 0015): the stored IQD is almost certainly the default and the PO's
    USD was the intent. Stored IQD but requested USD (0028, 0029, 0030, PO-2026-0008, all closed or payment pending, 0029
    with purchases recorded in IQD at prices like 5.625): the creator asked for USD, the column kept its default. Stored
    USD but a stale requested IQD (0041, 0046): the stored USD is right and the old chain printed the wrong one. 0095:
    stored IQD at 3,792 a unit with market and verified labels USD. After this change the table prints what is stored, so
    the first two families now LOOK wrong (they are, in the data); fixing the stored values, and what the journals of the
    closed ones posted, is a finance decision, not a code one.
    Tooling traps met. (1) `grep -c $'\r'` in Git Bash reports 0 on a CRLF file (it strips the CR before matching), so I
    called a CRLF file LF, wrote a mutation script with `\n` patterns and half of them matched nothing ("SKIPPED"):
    detect line endings with node (`text.includes('\r\n')`) and write patterns in the file's own ending; the Edit tool
    is ending-tolerant, a node swap is not. (2) A mutation SURVIVED because the assertion found "24 IQD" in the order
    summary box instead of the buying panel it meant: scope an assertion to the element it is about. (3) A mutation
    result of "pattern matched 2 times" is not a result: add a neighbouring line until it is unique. (4) The first run of
    the neighbouring suites in the same pass caught the fixture that relied on the old fallback; run the suites that
    share a function before calling it done.
    Not done, on purpose: the data (line 3 of 0163 and the other 28 lines; the 37 product costs; stock moves and location
    labels written since the 9 Nov backfill, 13 on 8 receipts at the time of writing, are covered by re-running
    `scripts/backfill-location-cost-currency.ts` after this is deployed, not before); the other `recordProductCostChange`
    call sites were not read for the same base-currency label; the requisition page's own lines table already read
    `line.currency_code` and was not changed. Tests: `lib/__tests__/poLineCurrency.test.ts`,
    `pages/procurement/__tests__/poLineCurrencyPage.test.tsx` (the table, the order total agreeing with it, the Edit PO
    form, the print, the query), the "added line" block in `RequisitionDetail.test.tsx`,
    `services/gateway/tests/added-line-currency.test.ts` (28, real Postgres, both documents, requests pending from before)
    and `store-in-currency.test.ts` (11, through the real receipt, reversal, admin correction and cataloguing paths); 33
    mutations, all killed. Related to #43 (a currency shown without conversion), #65 (a hard-coded IQD label), #67 (the
    location's currency label) and #23 (one thing, several code paths).

75. **Information drawn in the app's pale "muted" grey is hard to read, and a mockup in a darker grey hides it.** A
    reviewer of the phone mockup said the line "40 pcs · Store 8.50 USD" "cannot be seen easily". The mockup used the
    secondary grey (`#5f6368`, 6.05:1 on white) at 13px regular and it already looked faint; the real app's
    `theme.textMuted` is `#9aa0a8` in the light theme, which is 2.64:1 on white and 2.43:1 on the canvas (text needs
    4.5:1), so the built screen would have been worse than what was reviewed. It is not a one-off: `theme.textMuted` is
    used 167 times on `RequisitionDetail`, `PurchaseOrderDetail` and `RequisitionForm`, and the old Summary tiles put
    their labels in it at 11px, and the shared `Table` phone cards print every field label in it (11px). Compute the
    ratio (a ten-line `node` script over the hex values, not by eye) before approving a mockup, and build from the real
    token, not the colour the mockup used. Rule for the requisition and PO redesign: a label is `theme.textSecondary`,
    a figure (qty, price, total, date, name) is `theme.textPrimary` with weight 600, and `textMuted` is only for hints
    nobody needs to read. Not changed on purpose: the `textMuted` token itself (one value, every screen in the app; ask
    first) and the shared `Table` card styling (about 90 tables; the Lines table gets an opt-in layout instead). Same
    pass: the Summary's Priority came from the English-only map `REQUISITION_PRIORITY_LABELS`, so Arabic showed "High"
    (#25e); it now uses `getRequisitionPriorityLabel`. Tests: the "Summary labels in the secondary grey" and "priority
    name in Arabic" cases in `RequisitionDetail.test.tsx`; each was mutation-checked. Also met: the checked-out branch's
    `RequisitionDetail.tsx` was about 100 lines longer than the copy read a day earlier, so line numbers quoted from an
    earlier read were wrong; re-read the exact text before an edit and replace blocks by their text, never by line number.

76. **Moving an entry form out of a side panel and into the table it describes: the person's own controls can undo it,
    and the old layout leaves ghosts.** The requisition page's three pricing steps (store, market, verified price) had a
    side panel with a second copy of every line and a price box per copy; the redesign puts the box in the Lines table
    cell of the line it belongs to and keeps only the step's button, in a bar at the bottom of the page
    (`StageActionBar`). Traps met:
    (a) *A control that hides columns can hide the input.* The Columns menu lets a person switch off Store, Market and
    Verified price; with the box now in that column, switching it off would leave a step with nothing to type in and no
    error. The column of the step in progress (and Handled by, which carries "take this line" at Market pricing) is
    added to `lockedLineColumns`, so the menu shows it ticked and disabled. Ask of any column that becomes an input:
    can the person remove it?
    (b) *An emptied column still takes its share of the width.* The side panel column is `flex: 1 1 340px`; with no
    panel in it, it still squeezed the table to about 60 % of the page. It is `display: none` while the step is done
    on the lines (a test finds it by its flex value). jsdom has no layout, so assert the style, then look at a real
    window.
    (c) *Move the UI, keep the strings.* The old tests pinned button names, the `0.00` placeholder, the validation
    messages and the "Qty to buy" caption, so keeping those exact strings kept ~140 old tests guarding the old
    behaviour (two-part Market pricing, take / hand back, blank-line blocking, stock-covered lines left out); only the
    two that asserted the old card itself were rewritten. The submit gates and payloads are untouched.
    (d) *A mutation that survived named a missing test.* "Take / hand-back buttons drawn at every stage" survived:
    the buttons moved into a table cell that exists at every later stage, and nothing checked they stay away once the
    step is over (the rule behind them, "no price yet", can still be true). Added; killed. A run that prints `Tests no
    tests` is not a kill (#70).
    (e) *A new element can match an old query.* The header's new "More actions" button matched an older test's
    `/more/i` ("no More button on the phone card"), and the phase bar made `getByRole('listitem')` see seven items
    instead of two. Name lists and menus (`aria-label`) and scope queries to them.
    (f) *Sticky and fixed bars live outside a `Card`* (`overflow: hidden`, #42). Desktop: `position: sticky; bottom:
    12px`. Phone: fixed above the 64 px bottom navigation, with a spacer in the page so the last line is reachable.
    (g) *Lint `prefer-nullish-coalescing`* flags `l.description || l.product_name`; an empty description must still
    fall back, so a helper tests truthiness explicitly (`lineName`).
    Phone cards: `Table` gained an opt-in `mobileLayout="fields"` (label above value, two to a row, `mobileFullWidth`
    for entry boxes, nothing behind "More"); the default is unchanged for the other ~90 tables. The Log tab is an
    `ActivityTimeline` (sentence per action from `req.logAction.*`, colour from the action NAME, never from the
    translated sentence, #25a) and a phone header folds Print and Cancel into `OverflowMenu`. Not verified in a
    browser. Tests: `StageActionBar`, `LinePriceInput`, `ActivityTimeline`, `OverflowMenu` test files, the "prices typed
    on the lines" and "activity timeline and the phone header menu" blocks in `RequisitionDetail.test.tsx`, the "phone
    cards" block in `Table.test.tsx`; 22 + 19 mutations. Related to #40, #42, #70, #75.

77. **Moving a control leaves the sentences that describe where it was, and a test regex without the `i` flag fails with
    the right element on screen.** The requisition's price-verification "Not ready to approve?" card was moved under the
    Lines table (#76), and its hint kept saying "Check the line(s) that need attention in the Lines tab on the right":
    the user's own screenshot showed the card under the table with a sentence pointing right. Grep the strings that
    describe position ("on the right", "above", "below", "side panel") whenever a block moves. The card itself was then
    replaced by a **Send back** button in the action bar (disabled until a line is ticked and has a reason; the bar says
    which of those is missing) that opens `SendBackDialog`: the destinations (price verification: market pricing, store
    pricing, inventory check, draft; pending approval: the same without store pricing), the flagged lines with their
    reasons, an overall reason (empty means "use the lines' reasons", as before), and a confirm button that names the
    place ("Send back to Market pricing"). Rules kept on purpose: nothing is pre-selected (a default could send the work
    to the wrong team); each destination calls its own mutation with the same payload as the old buttons; the dialog
    closes in the mutation's `onCompleted` (so a failed send back keeps it open with the flags, and the toast from
    `onError` still shows), tested by calling the `onCompleted` the page handed to `useMutation`.
    Test traps: (a) `getByRole('button', { name: /^send back to / })` is case-sensitive, the name is "Send back to
    Market pricing", and the failure ("Unable to find ... button") printed the very button in its list of roles: read
    the role dump before suspecting the code. (b) The bar's "Send back" and the dialog's confirm both match `/^send
    back$/i`, and the page header's Cancel matches the dialog's: take the LAST match (the dialog is drawn after the
    page) or scope to the bar. (c) The shared `Modal` has no `role="dialog"` or `aria-modal`, so tests find the dialog
    by its title; adding the role would help every modal in the app, but it is shared by dozens of screens and was not
    changed here. (d) A `no raw key` assertion (`not.toMatch(/req\.(detail|status)\./)`) only means something if the
    regex has single backslashes; check it can fail.
    Inventory check followed the same pattern as #76: stock levels, the location (a native `InlineSelect`, so every
    choice is in the page and none is clipped) and the quantity are cells of the Lines table, `invMaxFor` keeps the old
    cap (the line's need, or the chosen location's stock if less), choosing a smaller location still pulls a larger
    quantity down, and the draft in localStorage is untouched. One behaviour is new: a chosen location can be put back to
    "nothing chosen" (the old list of buttons could not be unselected); nothing chosen sends no location, as before.
    The From stock column is locked on at that step. **Not done: the Items Bought page** (`ItemsBoughtPage.tsx`, 1,560
    lines, a page of its own with batch features: same vendor for all lines, same receipt for all, Record all). The sketch
    for it left those out, so it needs a decision before a table-first rebuild. Tests: the "send back" and "inventory
    check on the lines" blocks in `RequisitionDetail.test.tsx`, `InlineSelect.test.tsx`; 23 mutations. Related to #76,
    #75, #24 (a gate and the list that mirrors it).

78. **A page of per-line cards turned into one list without touching its logic, and an edit script that cut one line too
    many.** `ItemsBoughtPage.tsx` (1,560 lines: purchases, "same vendor for all", "same receipt for all", Record all,
    resolve from stock, mark short, tolerance and organizer approvals) kept every function, mutation and test; only the
    render changed. Each line is a row of one joined list (a header row names Item, Ordered, From stock, Left to buy,
    Approved price, Status once; every row uses the same grid, `LINE_COLUMNS`, so they line up like a table); the line
    that still has something to buy is the active one (`data-needs-buying`, a tinted row with an accent edge) and carries
    the existing entry strip; Finish buying is a `StageActionBar` whose reasons it cannot be used yet are badges. A
    screen reader always gets each value's label (visually hidden on a desktop, shown above the value on a phone), and
    the header row is `aria-hidden` for that reason. A real `<table>` was not used on purpose: the strip, the purchases
    list and the inline forms under a line are 600 lines of JSX at one indentation, and moving them into table cells
    would have re-indented all of it (the file already has ~200 prettier findings, so `--fix` is not an option, #37)
    for no behavioural gain. All 52 existing tests passed unchanged on the new layout, which is the point of keeping the
    logic where it was.
    The trap: my edit script replaced "everything after the line holding `data-needs-buying`" with the new header, but
    the row's own `style={{...}}` and closing `>` came after that line, so the file no longer parsed (`tsc` caught it at
    once). Fix: restore from the backup copy, end the opening tag with a unique marker comment, replace from the marker
    and delete the marker afterwards. When a script cuts "between two anchors", make the first anchor the LAST line of
    the construct you are keeping, and run `tsc` before any test. The second trap, again: `\n` typed inside a bash
    heredoc or a `node -e` string became a real newline in the generated script (#69); write scripts with the file tool.
    Tests: the "lines as one list" block in `ItemsBoughtPage.test.tsx` (header row, one row per line in order, the values
    of a row, each state, only the active row marked, entry strip only under it, desktop versus phone labels, the Finish
    buying bar for buyer / non-buyer / after Items Bought); 10 mutations, all killed. Related to #76, #77, #75.

79. **The shared `Checkbox` hid its real input with `display: none`, so a keyboard user could not reach it; and the page
    next to it kept the browser's own boxes.** Items Bought's two batch toggles ("all items are from the same vendor",
    "attach one receipt for all items") were native `<input type="checkbox">` in the browser's blue, unlike every other
    checkbox in the app, which is `components/ui/Checkbox.tsx` (an accent-bordered box with a drawn tick). Switching to it
    as it was would have made keyboard use worse: its input was `display: none`, which removes it from the Tab order
    and the accessibility tree (no focus, no Space to toggle, invisible to `getByRole('checkbox')`: the "hidden-input
    Checkbox" trap in #32). Fixed in the shared component, so its six other users gain too: the input stays in the page
    (`position: absolute; opacity: 0`, label-wrapped so the label still toggles it), and the box shows a focus ring only
    for keyboard focus (`:focus-visible`, treated as true where a browser does not know the selector, never after a
    plain mouse click). The look is otherwise identical; the label is `textSecondary`. Not changed: the flag-to-reject
    checkbox in the requisition Lines table (a native input at price verification and pending approval; many tests
    find it with `getByRole('checkbox', { name: /flag this line/i })`), and the ones in ColumnsMenu. How to spot it: a
    checkbox in a different colour from its neighbours, or one you cannot Tab to. Test traps: (a) `vi.spyOn(Element
    .prototype, 'matches').mockReturnValue(...)` breaks every `getByRole` (testing-library calls `matches`), so answer
    only `:focus-visible` and pass every other selector to the real one; (b) restore the spy in `afterEach`, or one
    failing test poisons the next ones with "Unable to find an accessible element"; (c) `fireEvent.click` on a disabled
    input still dispatches in jsdom, where a browser would not: assert `disabled`, not the click.
    The same pass finished the requisition page's last steps: Approved, Items bought and Sourcing use the bar; Completed
    and the stopped states are a banner above the lines; the lines take the whole row, and what is left of the old side
    column (the purchase orders and Store Outs cards) is a full-width row under them (`flex: 1 1 100%; order: 3`),
    hidden when empty (the old 340px column would otherwise keep squeezing the table, #76b). The Items Bought page is
    full width too (`maxWidth` 1800px like the requisition page, was 1100px). Tests: `Checkbox.test.tsx` and the "later
    steps" block in `RequisitionDetail.test.tsx`; 13 mutations. Related to #76, #77, #78, #32.

80. **A "plain looking" form is usually a hierarchy problem, fixed with opt-in controls, not by restyling the shared ones;
    and a second card built from the same parts must not keep its own copy of the old ones.** The user said the Items Bought
    dropdowns and buttons "seem very plain" and chose a form card from three sketches: vendor picker with one-tap chips,
    a quantity stepper, the price with its currency inside the box and a live total, a receipt drop zone with file chips, and
    a footer with one solid main action. The shared `Button`, `Input` and `Select` are used by about 90 screens, so nothing
    shared was restyled: five new opt-in components (`ActionButton`, `QuantityStepper`, `MoneyField`, `ChipButton` in
    `components/ui`, `ReceiptDropZone` in `components/procurement`) and one opt-in prop, `SearchableSelect field` (40 px, 10 px
    corners, the readable edge), so the vendor picker lines up with the boxes beside it. The record-a-purchase card is
    `renderEntryCard` in `ItemsBoughtPage.tsx`; every function behind it (`handleUploadAndRecord`, the validations, the batch
    toggles) is the page's own and untouched, which is why all 67 older tests passed unchanged on the new entry card (only the two "divider between the groups" tests of the batch card were rewritten later, when its groups became tiles).
    The user then pointed at the "Apply to all items" card above the lines (a plain picker, a grey "+ New", plain buttons) and
    asked for the same style. It now uses the same parts: `renderVendorChips` (Cash, up to three vendors already used on this
    requisition, newest first, one entry per vendor, the cash vendor excluded because it has its own chip, and a dashed
    "+ New vendor") is ONE function used by a line's card and by the batch card, and the shared receipt is a
    `ReceiptDropZone` with a solid "Record all purchases". When one vendor is used for all items the lines lose their own
    chips and the batch card shows them instead.
    Its two toggles (the small grey checkboxes "All items are from the same vendor" / "Attach one receipt for all items")
    went through a sketch round first: a page with the same card drawn four ways (switch rows, choice tiles, a per-line /
    for-all segmented choice, chip toggles), each clickable in the app's own colours, and the user picked the tiles. They are
    now two `ChoiceTile`s (`components/ui/ChoiceTile.tsx`, opt-in like the others): an icon, the title, a line saying why
    ("Choose the vendor once instead of on every line"), a round tick, the whole header as the tap target, and what the
    choice opens inside the tile once it is on. The accessibility is part of the component, not an afterthought: the header
    is a real `<button role="checkbox" aria-checked>` named by `aria-labelledby` (the title) and described by
    `aria-describedby` (the reason), and what the tile opens is a SIBLING of that button, never inside it (a control inside a
    button is invalid and the click would toggle the tile). `aria-labelledby` also keeps every older test that finds the
    toggle with `getByLabelText(/all items are from the same vendor/i)` working, because testing-library's label lookup does
    not use a name derived from content.
    One more thing on the same page: a line's Arabic name appeared at the right end of the item column, under the handler's
    name, not under the item's (the user's screenshot, highlighted). Cause: the Arabic `<div dir="rtl">` had
    `textAlign: 'start'`, and in a right-to-left block "start" is the RIGHT edge, so the name hung off the far side of the
    cell. Fix: the block keeps the page's own direction (`textAlign: 'start'`, no `dir`) and only the text inside it, a
    `<span dir="rtl">`, is right-to-left; it now starts under the English name in English and under it in Arabic too, since
    both follow the page. It is also 14 px (was 12) with a 1.5 line height, in the secondary grey. How to spot it: a
    right-to-left snippet that sits somewhere other than under its neighbour; the rule is "put `dir` on the inline text,
    not on the block whose alignment you need to follow the page". Same pattern NOT changed (not asked for): the requisition
    Lines table item cell (`dir="rtl"` with a physical `textAlign: 'left'`, 12 px in the pale `textMuted`, which also breaks
    #75) and the inventory-check "replaced by" line in `RequisitionDetail.tsx` (`dir="rtl"` with `textAlign: 'start'`, the
    same bug as here); `PurchaseOrderDetail`, `StoreInDetail`, `StoreInPage` and `CostChangeApprovalsPage` also print an
    Arabic product name and were not read. Tests: the "Arabic name of a line" block in `ItemsBoughtPage.test.tsx` (7; 7
    mutations).
    Colour facts, computed rather than eyeballed (#75): the pale accent on its own tint is 4.19:1 in the light theme (text needs
    4.5), so text on a tint (soft button, picked chip, dashed "add" chip) uses `accentSolid` (4.96 and 4.72 on the tints);
    the new `borderField` edge is 3.15:1 (light) and 3.49:1 (dark) against the card (a box a person must find needs 3:1); white
    text on `accentSolid` is 5.47:1 and 6.81:1 under the pointer. `theme/__tests__/controlColours.test.ts` computes all of
    these in both themes, so a later token change that drops under fails there. How to spot the class: a control that reads as
    "plain" has one weight for every action, a faint edge and no state (hover, focus, busy); give the main action one solid
    button, the rest outline / ghost, an edge that passes 3:1 and a keyboard focus ring (`:focus-visible`, never after a click).
    Things worth keeping from the batch card: (a) it had a latent gap. The shared receipt keeps the uploaded file ids so the
    files are uploaded once for all lines, and only ADDING a file cleared them; there was no way to remove one. With a remove
    button, "Record all" stops at a line with a bad price, the buyer removes b.jpg, fixes the price and records again: the old ids
    (a and b) would be reused and b attached to every purchase. Removing now clears the cache like adding does
    (`globalReceiptFileIdsRef`); a test walks exactly that (the cache is shown by the number of extra-file attach calls).
    (b) The live total is a JS product for display only (the server stores quantity and price, never the product); there is
    no rounding convention in JS here (domain rule), so it is formatted with `fmtN` and nothing is saved from it.
    Test traps met. (1) The first run of the page file timed out on its first seven tests and the immediate re-run passed all
    67 in 4.7 s: a cold dynamic import on a OneDrive checkout, not the code (#17: re-run alone). (2) `ThemeProvider` adds no
    wrapper, so `container.firstElementChild` is the component's own root; my first stepper test took its first child (the minus
    button, `height: 100%`) and failed on a 40 px assertion: a test bug, not a component bug. (3) The page fetches the cash
    vendor's id as it opens; a test that taps Cash and then Record must flush that first (`await act(async () => {})`), or the
    page refuses with its own "cash vendor is not ready" toast, which the mocked toast store hides, so it looks like
    "recordPurchase was never called". (4) `const x: string | undefined = record[key]` is narrowed back to `string` by the
    assignment, so a later `??` trips `no-unnecessary-condition`; write `record[key] as string | undefined`. (5) `eslint --fix`
    removed the cast on `describe.each(Object.entries(themes) as ...)`, and I had also dropped a different `as string` by hand;
    `tsc` caught it at once (some tokens are not strings), so read a token's type before parsing it as a colour. (6) A test that
    said "no drop zone anywhere while one receipt is shared" became wrong when the batch card gained the zone: scope such
    assertions to the card they are about. (7) A mutation script that edits a file the editor is also changing overwrites the
    edit when it restores; do not touch the mutated files while it runs (only docs, locale files and brand-new files are
    safe). (8) A helper that finds a card by its English text cannot find it in Arabic; find it by `i18n.t(...)` of the same
    key. (9) The mutation script's first classifier called 28 real kills "not by assertion" because jest-dom failures read
    `expect(element).toHaveStyle()` / `Expected the element ...`, not `AssertionError`; classify a kill as "tests failed, the
    output has an assertion message, and no TypeError / ReferenceError / SyntaxError", and re-run what was not confirmed. (10)
    Three mutations survived at first and each named a test that proved nothing: hover on a disabled button (jsdom never
    delivers the event to a disabled button, so hover first, then disable it with `rerender`), the file picker being emptied
    (jsdom's file input always reads back `''`, so watch the write with a `value` setter), and adding a shared file clearing
    the cached uploads (the twin of the removal test; both walk "Record all stops at a bad line, the buyer changes the files,
    records again" and count the extra-file attach calls). (11) The keyboard-focus check was written three times
    (`ActionButton`, `ChipButton`, `ChoiceTile`); it is one helper now, `components/ui/keyboardFocus.ts`.
    Not done: the shared `Modal` (the user has not answered whether to sketch it first), the new-requisition form (D), the PO page,
    and the flag checkboxes in the Lines table are still native. Not verified in a browser (the layout of the card at a real
    window width, the drag-and-drop, the phone). Tests: `ActionButton`, `QuantityStepper`, `MoneyField`, `ChipButton`,
    `ChoiceTile` in `components/ui/__tests__`, `ReceiptDropZone.test.tsx`, `theme/__tests__/controlColours.test.ts`, the
    `field` block in `SearchableSelect.test.tsx`, and the "record-a-purchase card", "apply-to-all card" and "the batch card"
    blocks in `ItemsBoughtPage.test.tsx`; 79 mutations (49 on the entry card and the batch card, 23 on the tiles, 7 on the
    Arabic name), all killed. Related to #25, #75, #76, #78, #79.

81. **A flex-basis written for a row is a HEIGHT in a column, and a global "stop the iOS zoom" rule loses to inline styles.**
    Two phone findings from the user's iPhone (Safari, the LAN address of the dev server), both invisible in jsdom.
    (a) The bottom action bar (`StageActionBar`, requisition page and Items Bought) was a tall, mostly empty white panel
    covering about half the screen: a title at the top, a gap, then the button. The text block had `flex: '1 1 320px'`, right
    for the desktop row ("take the free width, at least 320px"), but on a phone the bar is a flex COLUMN, where the basis
    is the block's height: 320px of it. Fix: `flex: isPhone ? '0 0 auto' : '1 1 320px'`. How to spot it: a block that is far
    taller than its content in a column layout; grep `flex: '... Npx'` inside any container that switches to
    `flexDirection: 'column'` on a phone. The component test existed and passed, because jsdom has no layout: assert the
    style that decides the layout (`flexBasis` is `auto` on a phone, `320px` on a desktop), then look at a phone.
    (b) "The system zooms in by itself and I have to undo it" (all screens). iOS Safari zooms the page into any text field
    whose text is under 16px and never zooms back out. `themes.css` already had `input, select, textarea { font-size: 16px }`
    for phones ("prevents iOS auto-zoom on focus"), but the shared `Input`, `Select` and `SearchableSelect` size their text
    inline (13px), and an inline style beats a stylesheet rule, so the rule never applied in years. Fix: a block keyed on
    a touch screen (`@media (pointer: coarse)`, not `max-width: 767px`: an iPhone turned sideways is wider than that) with
    `font-size: 16px !important` on text fields only (checkbox, radio, range, file, colour and button inputs are excluded),
    plus `touch-action: manipulation` on the page and on the things people tap twice (the + of a stepper, two lines in a
    row), which turns off the double-tap zoom and keeps scrolling and pinch zoom. The viewport meta is left alone on purpose:
    `maximum-scale=1` or `user-scalable=no` would also stop the zoom but takes pinch zoom away from people who need it.
    What could break: text fields on touch screens are now 16px wherever they were 13 or 14, so a dense inline editor or a
    fixed-height box can look a little larger; the controls built for the new Items Bought card already used 16px on a phone.
    How it was checked: jsdom does not apply stylesheets (and Vitest turns a `.css?raw` import into an empty string, so a
    first version of the test passed on nothing: read the file with `fs` and assert it is non-empty), so
    `theme/__tests__/mobileZoom.test.tsx` pins the source: the rule is `!important`, touch-keyed, excludes the non-text
    inputs, no plain overridable 16px rule is left behind, `manipulation` covers the page and the tap targets, the viewport
    keeps pinch zoom, and a test shows the shared `Input` really has an inline 13px (the reason `!important` is needed);
    10 mutations, all killed. NOT verified on a device: the user has to reload on the iPhone and tap into a few fields. If
    the page still jumps, the cause is something else (a page wider than the screen makes iOS zoom out; ask which tap does
    it). Related to #40 and #75 (layout that only shows at a real width), #76 and #79 (the bar and the Items Bought page).

82. **A file that prints with the invoice: a dedicated attach path, sheets that sit above fixed print furniture, and a
    print button that must not outrun the file.** The request: "add an attachment (a picture or a PDF) that displays as
    the last page of the printed invoice, after the bank information". The user chose: exactly ONE attachment per invoice,
    changeable at ANY status (nothing locks after issue), and NOT on the public QR verification page. Everything else
    (JPG, PNG, PDF; 10 MB; at most 10 printed sheets; PDF pages drawn as pictures; letterhead not repeated; invoices
    without an attachment unchanged) was proposed and accepted. No migration: the file is a `document_attachments` row on
    the invoice (`project_invoice` was already allowed, migration 025), told apart from any other file attached to the
    invoice by its label `invoice_print_page`.
    (a) *Never the generic attach routes (#48, #20).* The gateway's `/files/attach` asks only that the caller is logged in,
    the projects service mount asks only for VIEW access, and `verifyAttachmentEntityOwnershipGW` answers `true` for
    `project_invoice`, so anyone could have put any file of the company, including another document's, on an invoice that
    prints for the client. `setInvoicePrintAttachment` / `removeInvoicePrintAttachment` (`resolvers.ts`) need
    `projects.invoices.edit`, lock the invoice row in the caller's company, lock the file row in the caller's company, and
    run `checkPrintAttachmentFile` (`services/gateway/src/lib/invoicePrintAttachment.ts`): JPG / PNG / PDF, at most 10 MB,
    status `uploaded` (confirmed and used by nothing, so a file id cannot be borrowed from elsewhere), uploaded by the caller,
    category `attachment`. A new file removes the old one in the same transaction; the audit row is plain SQL inside it
    (`logAudit` swallows errors, #48); the value returned is read AFTER the commit (#27). `ProjectInvoice.printAttachment`
    is a field resolver, so every reader of the invoice shape gets it (#23, #55), and it is NULLABLE so a failure cannot
    null the invoice (#38). The public route maps explicit fields and was never touched; a test fetches it with an
    attachment present and finds no filename, id or label.
    (b) *Fixed elements print on EVERY sheet, including these.* The letterhead (`.lh-bg`, z-index -1) and the stamp
    (`.lh-stamp`, z-index 10) are `position: fixed`, so Chrome repeats them on each printed sheet (#53). An attachment
    sheet would have carried the letterhead artwork and the stamp over the client's own document. The sheet is an opaque
    `position: relative; z-index: 20` block, 210 x 296 mm with a 2 mm white shadow below (296, not 297: a block as tall as
    the sheet prints an empty sheet after it, #53f, #63; the shadow covers the last millimetre of footer artwork). It is a
    SIBLING after the last `.page` and carries none of the classes the pagination script looks for (`.page`,
    `.page2-break`, `.page-footer-bar`, `.page-count`), so the script never sees it, the sheets always land after the
    pages the script inserts (it inserts with `insertBefore(newPage, currentPage.nextSibling)`), and "Page N of M" counts
    invoice pages only. The CSS and the markup exist ONLY when there are pages: `buildInvoiceHTML` with no attachment
    returns exactly the bytes it did before (compared with the committed version for 10 shapes x 3 absent forms). Every
    image source goes through `safeImageSrc` (#54), and a 14 MB data URL passes it quickly (the check is a linear character
    class, not a backtracking pattern). Known and left: the stamp's text ("AUTHORIZED BY") still sits in the PDF's text
    layer under the white sheet; nothing is visible.
    (c) *A PDF cannot be embedded in a printed page.* Chrome prints an iframe/embed PDF as a grey box. `lib/pdfToImages.ts`
    draws each page to a canvas (about 1654 px wide, JPEG 0.88) with pdfjs, so the text in the print is not selectable. Traps
    met: `destroy()` is on the pdfjs LOADING TASK, not on the document proxy (tsc caught it); pdfjs takes ownership of the
    bytes it is given (it transfers them to its worker), so the File itself is what gets uploaded, never those bytes; a JPEG
    has no alpha, so a page drawn on a clear canvas would print black where it is blank (fill white first); a PDF over the
    page limit is refused BEFORE any page is drawn. A picture is checked against its first bytes (a renamed file would
    otherwise print as a broken image icon). The page checks the file (type, size, "opens", page count) BEFORE uploading, and
    keeps the pages it just drew under the new file id so the preview does not download them again.
    (d) *Print must not outrun the file.* While the attachment loads, or when it could not be made (download failed, file
    unreadable, too many pages), the Print button is disabled with a reason, because an invoice that prints without the
    file someone attached looks finished and is wrong. The hook's answer belongs to a file id: after a replace, one render
    shows "loading", never the old file's pages (a test records every render). Only a failed DOWNLOAD offers Try again.
    The pages are built only while the PDF tab is open.
    (e) *Tests that could not see the bug until a second company existed.* The first 33 gateway tests killed 21 of 24
    mutations; the three survivors (the file's company scope on write, the file's and the invoice's on read) all needed an
    invoice of a SECOND company plus a file of the first, uploaded by the second company's user; with a single company the
    unscoped query returns the same row. A web mutation survived because the test file's type already equalled the one
    sent; a file with an EMPTY type (what a PC with no program registered for the extension reports) is what distinguishes
    them. How to spot it: a scoped query whose mutation "removed the company filter" and nothing failed.
    (f) *Verified in real Chrome, because layout is invisible to unit tests.* A bundle of the real `buildInvoiceHTML` and the
    real `renderPdfPages` (esbuild, served locally with the fonts and the pdfjs worker) printed to PDF in headless Chrome 157
    for letterhead and plain layouts x 1, 6, 12, 30 rows x no attachment / PNG / landscape JPEG / 1-page PDF / 3-page PDF
    (40 cases), analysed with PyMuPDF: page count = pages without the attachment + one sheet per picture; the invoice pages'
    text is identical with and without; no navy (letterhead) or magenta (stamp) pixel on an attachment sheet; the picture
    sits inside a 12 mm margin; no blank sheet; "Page N of M" unchanged. The real pdfjs path gave 1 / 3 pictures for 1 / 3 page
    PDFs, refused a 12-page PDF with both numbers, and refused a broken PDF. Harness traps: a Windows path with backslashes
    written into a generated TS import string loses its backslashes (convert to `/`); `page.setContent` keeps the origin of
    the page it replaces, so go to the local server first or `/fonts/...` does not load; `ActionButton` with `loading`
    changes its accessible name, so find a busy button by its text.
    NOT verified: the panel and the preview in the running app (layout, Arabic, a phone), and the print from the user's own
    browser. Not done on purpose: more than one attachment, downscaling a large photo (a 10 MB JPEG is about 13 MB inside the
    page), the worker's own invoice PDF template (`packages/pdf`, not in use), attachments on the public QR page. Existing
    behaviour seen on the way, not changed: the PLAIN (no letterhead) layout prints a 1-row wire-transfer invoice with
    intermediary bank details on two sheets.
    Tests: `services/gateway/tests/invoice-print-attachment.test.ts` (real Postgres through the real ApolloServer and the
    public route, 33; 24 mutations killed), `apps/web` `lib/__tests__/{invoicePrintAttachment,invoiceHtmlAttachment,
    pdfToImages,loadPrintAttachment}.test.ts`, `hooks/__tests__/usePrintAttachmentPages.test.tsx`,
    `components/projects/__tests__/InvoiceAttachmentPanel.test.tsx` and
    `pages/projects/invoices/__tests__/InvoiceDetailPrintAttachment.test.tsx` (100; 62 mutations killed). Related to #48, #20,
    #53, #54, #55, #58, #63 and #38.
    **A mistake worth keeping, same day it shipped:** `InvoiceAttachmentPanel.tsx` imported `ActionButton`, a component of the
    requisition redesign that was NOT committed, so the commit did not build in CI (TS2307) and the first production deploy
    stopped at its build gate (nothing was deployed; "Deploy to VPS" was skipped). My working tree held that file, so every
    local `tsc` and test passed, and I had not re-run `tsc` after writing the test files either (a second error, TS2322, was in a
    test). When a working tree holds another session's uncommitted work, "it builds here" proves nothing about the commit. Before
    pushing: extract the committed tree (`git archive -o x.tar HEAD apps/web`, then `tar -xf`; piping `git archive` through
    PowerShell corrupts the bytes), overlay your fixes, junction the installed `node_modules` in, and run `tsc` and `vite build`
    there; keep a negative control (put the committed versions of the changed files back and see the same errors CI reported)
    so a pass means something. Then push to `dev` first and promote to `production` only after the dev CI "Test" job (build, migrations, full tests) is
    green. The dev "Lint" job has been red for days on old prettier findings in other files; read WHICH job failed, not just
    that the run is red.

83. **A screen built on its own tables, next to a system that moved on: the Cost Control tab showed 0 for everything on a project
    with real cost.** NY-PRJ-2026-0032 (Nishtimani Yakam, "Mr.Rizgar's House") had 170 cost rows (about 8.9 million IQD and 6.7
    thousand USD), 20 purchase orders waiting on payment and 0 on the Cost Control Overview: Total Budget, Committed, Actual
    Cost, Forecast, Remaining, Variance all `USD 0`, while the project header showed "Actual 550.50 USD" and an "Other Currency
    Budgets" card showed 8,886,863.05 IQD. Three screens, three sources:
    (a) *The header* reads the cost ledger, `v_project_cost_by_currency` (migration 304), per currency, in `project`'s
    `cost_summary`. (b) *The Cost Control Overview* (`projectCostSummary`) read only its OWN planning tables: budget from
    `project_cost_codes`, committed from `project_committed_costs` (filled only by a "Sync PO" button), actual from
    `project_labor_entries` and `project_equipment_log`. Production had 0 rows in all four of those tables, anywhere, while 23
    projects had ledger cost, so on 23 of 23 the tab showed zero actual. (c) *The Sync PO button* selected POs by
    `status IN ('approved','ordered','partially_received','received','closed')`, the statuses of the flow before the requisition
    split (G1); 'ordered', 'partially_received' and 'received' no longer exist and these POs are all `payment_pending`, so
    pressing it would have found nothing. A status list that drifted, same family as #29, #33 and #71. How to spot it: a tile
    that reads 0 while another screen of the same project shows a number; compare the SQL behind each, and grep the statuses a
    query lists against `purchase_orders_status_check`.
    Fix (`lib/costControlPurchases.ts`, `projectCostSummary`, `syncPOCommitments`; no migration, nothing in the database
    changed): ACTUAL adds the ledger cost of the selected currency, from the same view the header reads (so the two agree, and a
    row whose journal is not posted is not counted); `availableCurrencies` also lists currencies that have cost, not only
    committed rows. COMMITTED from a PO is what was ordered and NOT yet received, per line and per line currency:
    `GREATEST(qty_ordered - qty_from_stock - qty_received, 0) x COALESCE(actual_unit_price, unit_price)`, summed in SQL, for POs
    in `COMMITTED_PO_STATUSES` (approved through payment_pending, not draft/pending/cancelled/completed/closed). A received line
    is already Actual (delivered to the jobsite) or is stock (cost reaches the project when issued), so counting it in both
    would charge the project twice. Sync PO now writes that figure, brings the row of a PO that has since been received in full,
    cancelled or completed down to 0 (it used to leave the old amount), leaves manual commitments alone, and is scoped to the
    caller's company on the PO and its vendor. Opening the tab as someone who may edit cost control runs the sync once
    (idempotent upsert); a view-only user sees the figure as of the last sync. The sync takes a transaction.
    Decisions to confirm (mine, taken from "fix the gaps"): "committed = ordered and not yet received", and that a purchase
    delivered to INVENTORY is committed only until received. Not changed on purpose: the project header's Remaining Budget
    (it subtracts every open PO's header total on top of the cost already booked, and sums that total under the header currency,
    not the line currencies; with no budget set it reads -18,053.41 USD where the spent amount is about 6,682), the "Pending POs"
    / "Approved POs" tiles (they count `NOT IN ('completed','deleted')` and `= 'approved'`: 20 awaiting payment plus 1 cancelled,
    and 0), the 73 jobsite deliveries of USD purchases still labelled IQD (#65b: the 7 Nov fix covers new rows only; the
    backfill's step 1 was never applied), and G17 (below).
    **G17 is real in the code, not yet in the data.** `postPOCompletionJournal` posts the WHOLE PO's net total to the project
    expense when the PO is completed, with nothing that excludes lines already booked as `po_direct_delivery` cost. When Finance
    posts that entry, a jobsite PO is charged a second time. Production has only 2 completed jobsite POs and 1 completion cost
    row, none with both, so it has not happened yet; it will when these 20 payment_pending POs are paid and completed. Decide
    before completing them (do not complete POs to tidy a tile).
    Tests: `services/gateway/tests/cost-control-purchases.test.ts` (real Postgres, through the real resolvers, 16; 19 mutations
    killed: the remainder rule, each status, the company scope, the counted-rows view, the currency filter, the zeroing of
    finished POs and the manual-row guard; one survived first, a line received OVER its quantity, and got its own test),
    `apps/web/src/pages/projects/detail/__tests__/CostControlSyncOnOpen.test.tsx` (5; 5 mutations killed); the two older tests that
    share these resolvers (`sync-po-commitments-multicurrency`, `project-cost-codes-per-currency`) pass unchanged. Traps met: a
    test that creates a PO of ANOTHER company pointing at this project blocks deleting the project, so clean up purchase orders of
    all test companies before projects, and find leftovers by company-name prefix so one aborted run cannot poison the next;
    `\echo` with an apostrophe makes psql print "unterminated quoted string" (#67b). Not verified in a browser. Related to #6,
    #29, #33, #65, #71, #74.

84. **The employee-advance flow was written for the statuses before the requisition split, the funding choice could not be
    undone, and every PO sat on the default funding.** NY-PO-2026-0090 (Nishtimani Yakam, vendor "Cash Purchase", jobsite,
    750,000 IQD) showed the AP panel (GL Account, Cost Center, "Create in AP", Mark as Completed) and the question was what to
    choose. Cash purchases are paid from an employee advance, so they belong on the advance flow. Read-only checks on production
    (12 Nov): all 315 POs had `funding_source = 'vendor_ap'` (the column default); 186 of the 187 at payment_pending had
    `funding_decided = false` (0090 was the one confirmed, as AP); 5 advances existed and 0 settlements; 0 vendor invoices, 0 payment
    vouchers and 1 completion journal had ever been made; 154 requisitions sat at "sourcing" only because their POs never
    completed. The advance flow had never been used end to end, and three things in it were wrong:
    (a) *Status drift (#29, #33, #83).* The settlement queue (`GET /advances/:id/pending-po-lines`) and the bundle-and-settle path
    selected `po.status = 'completed'`; a child PO of the current flow closes as `closed` (completePO: payment_pending -> closed),
    so an advance-funded PO of the current flow could never be settled. Both statuses are now settleable
    (`SETTLEABLE_PO_STATUSES`, `services/finance/src/lib/advancePOLines.ts`).
    (b) *A second source of project cost (G17, #65, #83).* The settlement journal tagged every project line with the project's
    analytic account, and `sync_project_cost_actuals` copies every journal line with an analytic account into project cost, so a
    line whose cost was already booked at jobsite delivery (`po_direct_delivery`, source_id = the PO line) was charged again, and
    so was stock bought for a project (a Store Out charges it). A line whose cost is already on the project, or that is delivered
    to inventory, now settles on its GL account and cost center only (`PROJECT_COST_ALREADY_BOOKED_SQL`); the tag stays for older
    POs, where the settlement is the only place the cost is booked. The "project has no analytic account" refusal now applies only
    to a line that would carry the tag.
    (c) *A decision that could not be corrected.* `setPOFunding` refused a second call ("Funding source has already been set"),
    and the PO page only showed the picker while `funding_decided` was false. Now Finance (`finance.ap.approve`, the same key as
    before) can change it while the PO is at invoiced or payment_pending, unless a line is already settled against an advance or
    a vendor invoice other than a cancelled one exists. The write repeats what was read (decided, source, advance) in its WHERE
    clause so two people cannot overwrite each other, and the old and new values go into `audit_log` in the same transaction.
    The page shows "Change funding source" (and "Currently: ...", "Keep current funding") only inside the views of a PO whose funding
    is decided, and not while a vendor invoice exists.
    What I found but did NOT change, to settle before the backlog is touched: (1) completing a `vendor_ap` PO posts the whole PO
    to project expense and to payable (`postPOCompletionJournal`), which charges the project twice for a delivered jobsite PO (G17,
    #83), and it needs the company's `expense_default` posting account, which no company has, so today it is refused with
    `POSTING_ACCOUNT_NOT_CONFIGURED: expense_default`. DO NOT set that account to make the error go away: it would turn the refusal
    into silent double booking (draft journals). (2) Which advance pays which cash purchase is not recorded anywhere (the advance
    belongs to an employee; the PO has the buyer): Finance picks per PO, or a rule has to be agreed. (3) The 186 undecided POs, and
    0090 itself, are data: 0090 can now be moved to an advance in the page; nothing was bulk-changed. (4) An AP invoice tagged with
    the project's analytic account would add the project cost again for a jobsite PO; not yet exercised, nobody has made one.
    Tests: `services/finance/tests/advance-settlement-po-lines.test.ts` (real Postgres through the real routes, 7; 10 mutations
    killed), `services/gateway/tests/po-funding-change.test.ts` (12; 11 of 12 mutations killed, the survivor is the company
    scope on the write, redundant because the PO's company is checked before it), `apps/web/src/pages/procurement/__tests__/
    poFundingChangePage.test.tsx` (14; 9 mutations killed after two dead guards were removed). Traps met: a trigger (migration
    139) gives every new project an analytic account, so a "project without one" fixture must clear the link afterwards;
    `cost_centers.type` is NOT NULL and `purchase_orders.purpose` allows only project, manufacturing, stock; a PO page rendered
    without a `<Route path=":id">` has no `id` and silently skips the vendor-invoice lookup; a race can be tested deterministically
    by holding the row lock in a second connection, starting the call, waiting, then committing; and a bash heredoc swallowed the
    backslashes of a regex again (#69), found because the script failed to parse and touched nothing. Related to #29, #33, #44,
    #48, #65, #83.

85. **Splitting one click into two steps by two people: what the old path did silently, the cash that has to move with it,
    and a status whose meaning must not change.** The request: file an advance from Requisitions (Purpose: Advance) exactly
    like an Expense, except that the manager's approval and the paying out are two steps by two people, the second by the
    cashbox handler who chooses which cashbox the money leaves; a rejected request is edited and sent again like a rejected
    expense claim (#57). Before: `POST /finance/advances/:id/approve` approved AND issued in one click, posting the issuance
    journal against the advance's default cash account; no cashbox was involved and nobody chose one.
    Design (migration 322): `pending_approval` -> (manager, `finance.advances.approve`) `pending_issue` -> (cashbox handler,
    `finance.petty_cash.edit`) `approved`. `approved` KEEPS its meaning, "issued and open for settlement", so the settlement
    queue, the funding choice on a PO and the dashboards, which all select `('approved','partially_settled')`, needed no change
    and the advances already issued stay as they are; only the label changed ("Issued", `lib/advanceStatus.ts`, one name for
    every screen). New columns `issued_by`, `issued_at`, `petty_cash_float_id`; `approved_by/at` still mean the manager.
    Approve is one atomic UPDATE whose WHERE holds the status guard (two managers approve it once). Issue is one transaction
    that locks the advance AND the cashbox (`FOR UPDATE`) and checks the box in ONE function, `cashboxProblem` (this company's,
    active, the advance's currency, a GL account, holding at least the amount), used by the route and by `GET /:id/issue-options`
    so a box shown as usable is one the server accepts. It posts a DRAFT journal (Dr the employee's advance account, Cr the
    box's GL account), takes the cash out of the box and logs it as a petty-cash `spend`, and writes its audit row in plain
    SQL inside the transaction (#48). The issuance lines carry NO analytic account: `trg_sync_project_costs` copies any journal
    line with one into project cost, and handing out cash is not a project cost, only settling it is (#84b).
    Things worth keeping:
    (a) *The void would have left the cashbox short.* The existing void of an issued advance reversed the journal only. With the
    cash now coming out of a box, that leaves the box's balance 200,000 below its GL account for ever. Found while writing
    the void's test (my first version asserted the cash "left as it was paid"), before the first run; the void now returns the cash to the box as an `adjustment` row (the
    petty-cash page shows anything that is not a spend as "+"). An advance approved but not yet paid out can be cancelled with
    nothing to reverse. Same family as #65a: for every path that moves cash OUT, ask where its undo writes.
    (b) *A reference the request names was never checked against the company.* `request-self` accepted any `project_id` (no
    company check, the foreign key does not care), so a request could point at another company's project; the request and the
    revise route now check project and cost center by company (`validateRequestRefs`). Tenancy again: joins and references count.
    (c) *One function for "who may edit a rejected request".* `canReviseAdvance` (owner = `created_by` or the employee the advance
    belongs to, or an admin; only a `rejected` request) is used by the revise route and returned as `can_revise` by the three
    reads (`/mine`, the list, the detail), so the button cannot drift from the server (#24). The popup also requires status
    `rejected` itself. Revise demands a real change (`NO_CHANGES`), keeps the rejection reason on the row as history, and a
    different currency re-resolves that currency's accounts.
    (d) *A refused action that nobody saw.* `EmployeeAdvanceDetail.act()` caught every error with a comment "handled" and did
    nothing, so a refused approve or void looked like a dead button (#71b). It now shows the server's message.
    (e) *The Approve dialog asked the manager for something only Finance knows.* The old one-click Approve & Issue carried an
    optional Cost Center picker ("classify this advance now that you know what it's for"); the split moved it, unchanged, onto
    the manager, who cannot know it (user: "approver does not know which CC to select, this placement is incorrect"). It is not
    decoration: `employee_advances.cost_center_id` is what an expense claim settled against the advance (post-payment) and the
    employee's self-settlement copy onto the settlement line, and both refuse an advance without one (`NO_COST_CENTER`;
    `advance_settlement_lines.cost_center_id` is NOT NULL). So it moved to the step done on the Finance side, the issue (the
    user's choice of three: at issue / Finance sets it on the advance page / at settlement): an optional picker in the Issue
    dialog, validated as this company's AND active (400 `INVALID_COST_CENTER`, nothing moves), replacing the advance's own only
    when the handler picks one (`COALESCE`), recorded in the audit row, named on the advance page (the join is company-scoped, so
    an old advance pointing at another company's cost center shows none). `issue-options` carries the company's active cost
    centers because the handler holds the cashbox permission, not necessarily the one that lists cost centers. Approve is a plain
    confirmation; its route still accepts an optional `cost_center_id` so a tab opened before the change keeps working, and
    nothing sends it. **Still open:** if the handler leaves it empty, nothing in the app sets it afterwards, so that advance cannot
    be settled by the employee or through an expense claim (`NO_COST_CENTER`) until a cost center is set in SQL; the other two
    placements would have covered this. Lesson: when one step is split between two people, ask for each input of the old step who
    actually knows it; do not carry the form over. Cost center mutations: 16 of 17 killed (11 on the finance routes, 5 on the web screens); the survivor removes a redundant reset of the picker, which is hidden while the options load and then overwritten by the loaded value, so it is an equivalent change.
    (f) *Not done, on purpose or not known yet.* No notification is sent to the cashbox handler when a request is approved (the list
    has a Need Action tile and the handler's worklist `GET /awaiting-issue`). `request-self` still demands the company's default
    cash account for the currency (Settings > Advance Automation) even though the cash account is now the box's: a company that never
    configured it cannot file, though the account is no longer used at issue. A company with no active cashbox cannot issue (the dialog
    says so). The hard stop on a box holding less than the amount, and "anyone holding `finance.petty_cash.edit` may issue", were my defaults, accepted with the user's "go"; say so if either is wrong. Production: apply
    migration 322 only through the deploy pipeline; requests already waiting at `pending_approval` simply get the new two-step road.
    Test traps met: (1) a permission granted to a user in the middle of a test is not seen (their permissions were already loaded):
    grant everything in `beforeAll`. (2) Finance's request route needs the company's default cash account and the employee's
    advance control account configured, or every request is a 422 that looks like a test failure. (3) The `min="0"` on the amount
    box stops `requestSubmit()` before the handler runs, which is correct: assert the attribute and that nothing was sent, not a toast.
    (4) A component that runs a query while closed (`MyAdvanceModal`'s project list) crashed every EXISTING test of the page that
    mounts it under a blanket Apollo mock: the editor (and its query) is mounted only while editing, which also stops a needless
    fetch on each list visit; edit state is keyed by request id and cleared on close, or the same request reopens in its form.
    (5) `eslint --fix` on a new test turned `as HTMLInputElement` into forbidden `!` again (#52, #80): use a helper that throws.
    (6) `PillSelect` is a native `<select aria-label>`; `SearchableSelect` opens on click and chooses on `mouseDown` (#59).
    Mutation-checked: 41 on the finance routes (one survived first, `can_revise` on the detail read for a request that is not
    rejected, and got its own assertion), 53 on the web screens (52 killed; the one that survived changed only the never-shown `defaultValue` fallback of the "Issued" label, and the same mutation on the `en.json` value that really shows is killed by 2 tests). Tests: `services/finance/tests/advance-issue-step.test.ts` (real Postgres
    through the real routes, 45: a manager with only the approve permission, a cashier with only the cashbox permission, a plain
    owner, another company), `components/finance/__tests__/{IssueAdvanceModal,MyAdvanceModal}.test.tsx`,
    `pages/procurement/requisitions/__tests__/{RequisitionFormAdvance,RequisitionsPageAdvances}.test.tsx`,
    `pages/finance/advances/__tests__/EmployeeAdvanceDetailIssue.test.tsx`. Not verified in a browser. Related to #57, #58, #84,
    #71, #65, #48, #24.

86. **A document number written in code cannot be controlled, and a number taken from a counter must still never collide.**
    The user pointed at an advance numbered `ADV-1794641600903-f89d2f` and asked to control numbering in Settings > Document
    Numbering, and the same for expenses. Read-only looks at both databases first: (a) the long number is the fallback
    `nextDocumentNumber` returns for a company with NO saved rule for the type (#69a). Local dev had no `employee_advance` rule
    for any company; production's three companies already had `NY-ADV`, `AW-ADV`, `NF-ADV`, so advances were already
    controllable there (the page lists every type in `DOC_TYPES`, saved or not). (b) Expense claims were not a type at all:
    `nextClaimNumber` hard-coded `EXP-<year>-NNNN`, the highest of the year plus one (#28).
    Fix: `expense_claim` is a document type; migration 323 seeds, for every existing company, the rule that reproduces today's
    numbers and continues from them (prefix EXP, year on, 4 digits, next = highest of this year + 1; production 54 / 15 / 52);
    `createCompany` seeds it for new companies; `nextClaimNumber` builds the number from the rule. The user chose "A": one running
    counter like every other document type, which does not restart each January by itself (reset it in Settings).
    Design that mattered. The counter is read and advanced INSIDE the submitting transaction under a row lock
    (`nextDocumentNumberInTransaction`, packages/db), unlike `nextDocumentNumber`, whose separate pool query keeps the counter on
    a rollback: for a document with a unique number a failed save should give the number back (tested). It never issues a number
    already in use: the floor is `MAX(existing) + 1` over numbers of THIS rule's shape (`documentNumberPattern`; prefix and
    separator are admin-typed text, so they are regex-escaped, checked against Postgres's own regex engine with prefixes like
    `A.B`, `A+B`, `A|B`, `A(B)`), so an admin lowering the counter, or numbers from before the rule, cannot reproduce #28. A
    company with no rule keeps the original format and no rule is created behind its back. One formatter
    (`formatDocumentNumber`) now serves both generators.
    Traps: (1) a company that existed before the migration on an already-set-up test database gets the seeded rule, so the older
    numbering tests, which assume none, delete it up front (in CI the fixture company is created after the migration). (2) The
    mutation "the year is left out of the pattern" survived the first tests because every guard test used a rule without the year;
    a year-numbered "existing number of this year is in use" test killed it. (3) A heredoc ate the backslashes of a script's regex
    again (#69); write scripts with the file tool.
    Not done: the optional "create the default rule on first use for any type that has none" (it changes number generation for
    every document type; the user did not answer), and the other generators with a hard-coded or count-based number
    (`nextReplenNumber` in petty cash, see #28). Rebuild `packages/db` and restart gateway and finance for the Settings list and
    the numbering to change (#9). Tests: `services/finance/tests/expense-claim-numbering-rule.test.ts` (27, real Postgres
    through the routes), `expense-claim-numbering.test.ts` (the no-rule path),
    `services/gateway/tests/create-company-expense-numbering.test.ts` (3, including the migration file's SQL run against known
    claims); 21 mutations, all killed. Related to #28, #69, #9.

87. **A new requisition purpose is a value several places read, and the one that refuses it is the last step.** The request:
    "add direct supply to requisition purpose, always tied to a project, Draft > Pending approval > Items bought > Sourcing >
    Completed, the rest as is, Est. Unit Price typed at creation as now, the approver can see it". The user answered my two
    questions: any project (not only projects of the Direct Supply TYPE, migration 291, a different thing with the same name:
    a project that skips the tender), and the destination fixed to the jobsite. No migration: `requisitions.purpose` is a
    free VARCHAR(30). Design: `services/gateway/src/lib/directSupply.ts` holds the rules (purpose, destination, the create and
    submit checks, the child PO purpose); the state machine gets one edge, draft to pending_approval (`submit_direct_supply`);
    `submitRequisitionDirectSupply` is the button's mutation (organizer or admin, company-scoped, same gate as the inventory
    check submit, same approver notice as `submit_for_approval`).
    Traps found before and while building:
    (a) *The value passes create, submit, approve and buy, and fails only at Finish Buying.* The fork copies `req.purpose` onto the
    child PO, and `purchase_orders.purpose` has its own CHECK (project, manufacturing, stock; migration 047). Storing
    `direct_supply` there would throw after the buyer had recorded every purchase. The jobsite delivery path
    (`recordDirectDelivery`, `ReceiptForm`, the project cost) also asks for a PO whose purpose is `project`, so the child POs
    are plain project POs and the requisition keeps `direct_supply` for its own screens (`childPurchaseOrderPurpose`). How to
    spot it: before adding a value to a column, grep every place it is COPIED to and every CHECK on the target table; the test
    drives a requisition all the way to a forked PO for this reason.
    (b) *A flow that skips a step also skips what that step set.* The creation form never collected a line currency (market
    pricing sets it later) and `createRequisition` stores `requested_currency_code ?? 'IQD'`. With no market pricing every line
    would stay IQD, and Items Bought only checks the tolerance when the purchase's currency equals the line's, so a USD purchase
    would never be checked against the typed price: no error, no flag (#74 again). The form now asks for a currency on every
    direct supply line (starting on the previous line's), the server refuses a line without one, and the summary totals each
    currency on its own. For any step you skip, list what it wrote.
    (c) *A skipped stage needs a refusal on the server, not only a missing button* (#32). Three mutations could still send a direct
    supply into stages that have nothing in them: `submitRequisitionToInventoryCheck`, `rejectRequisitionToMarketPricing` and
    `rejectRequisitionToInventoryCheck`; they now refuse it (`refuseForDirectSupplyGW`, company-scoped) with a message that says
    what to do instead, and the send-back dialog offers Draft only. An edit request could also have moved its delivery
    destination off the jobsite (`applyRequisitionEditChanges`); it is ignored for this purpose.
    (d) *The approver could not see the price.* The Lines table shows Store, Market and Verified price and the Total, and never the
    line's own `unit_price` (the Est. Unit Price typed at creation); for every other requisition that number is replaced by those
    prices on the way. Direct supply gets an Est. Unit Price column (in the line's currency) and drops From stock, Store price,
    Market price and Verified price, which would only ever show dashes (and so leave the Columns menu too). The progress bar has
    no Price phase (`requisitionPhasesFor`).
    (e) *Found, not changed.* `createRequisition` for Project Supply never checks that the project belongs to the caller's company
    (the project is only read for its cost center); direct supply does and answers "Project not found". The approver notice's
    admin query is not company-scoped (#35). The organizer cannot take lines for a direct supply, because taking happens at Market
    pricing, so only buyers and admins buy. The English `enum.direct_supply` was the raw value, so it now reads "Direct supply"
    (the Project Profitability report's project type column shows the same label in English), and the page subtitle now goes
    through `enumLabel` (the Arabic UI no longer shows the purpose in English).
    Test traps: `po_lines.qty_ordered` has a CHECK above zero, so "a line with no quantity" cannot be created and that rule is
    covered by the pure test only; approval-log rows written by one transaction share `created_at` (approve and start_buying), so
    order them by what they moved from, never by time; the page registers every mutation hook, so assert "was not called", not
    "does not exist"; a shell one-liner ate the backslashes of a regex again (#69), found because it failed to parse and wrote
    nothing; cleanup needs `po_edit_requests` and `service_outbox` rows removed before the requisitions.
    Needs `packages/workflow` rebuilt and the gateway restarted (#9). Not verified in a browser. Tests:
    `services/gateway/tests/requisition-direct-supply.test.ts` (real Postgres, 31: create, submit and its gates, the refused
    stages, the approver notice and the key the worker reads, approval into Items Bought with the typed price as the ceiling, a
    purchase within and above tolerance, Finish Buying forking project POs delivered to the jobsite, completion; 21 mutations
    killed), `RequisitionFormDirectSupply.test.tsx` (11), `RequisitionDetailDirectSupply.test.tsx` (14), three more in
    `RequisitionsPage.test.tsx` and the pinned purpose list in `RequisitionFormAdvance.test.tsx` (21 web mutations killed). One
    gateway mutation (the project's cost center) was first killed only as a side effect of the project check and got its own
    mutation. Related to #24, #29, #32, #33, #44, #74.

88. **A global phone rule with `!important` silently undid a component's own layout, and the whole requisition flow was a
    scroll of chrome around the one thing a person came to do.** The user: "for the phone all the screens of requisition look
    like a mess, prioritize ease of navigation and simple UI." Measured in a real browser (headless Chrome, 390px, touch,
    logged in against the dev stack; jsdom cannot see any of this) the screens were: requisitions list 12,051px for 35 rows
    (five KPI cards of about 110px each, then cards of about 215px that hid the STATUS behind "+3 more"); a requisition at
    price verification, one line card about 700px with every value on its own row; Items Bought 4,494px for four lines
    (every line that still needed buying drew its whole entry card); a bottom bar about 190px (a quarter of the screen) with
    the step's whole explanation in it; a header of four rows and a summary card of seven before the first tab.
    (a) *The root cause of the 700px line card.* The `Table` "fields" layout (playbook #76) is a two-column grid, but
    `themes.css` had `@media (max-width: 767px) { main dl[style] { grid-template-columns: 1fr !important } }`, a global rule
    meant for label/value lists, and an `!important` rule beats an inline style. The two-up layout never applied on a phone
    (the DOM said `grid-template-columns: 270px`, one column). Same family as #81(b) (the iOS zoom rule that lost to inline
    sizes, here the opposite: the global rule wins). Fix: the rule is `main dl[style]:not([data-phone-grid])` and a grid that
    sets its own phone layout carries `data-phone-grid` (the Table card and the summary's "All details"). How to spot it:
    ask the browser, not the source: `getComputedStyle(el).gridTemplateColumns` on the element that should be two-up; grep
    `themes.css` for `!important` before trusting an inline layout on a phone. Test: `theme/__tests__/phoneGrid.test.tsx`
    reads the stylesheet with `fs` and pins the rule, the opt-out and the attribute on the Table card.
    (b) *Design rules used for the pass (phone only; every desktop layout is unchanged).* One job per screen. A header is
    one row (`PageHeader compact`: arrow named by `backLabel`, number, status, menu). A summary is Total beside Priority, the
    project across the card, organizer beside the date, details behind a text link. A line is a two-up card with no second
    card around it. The bottom bar is the title, the ONE thing that blocks the step, and the buttons side by side; the
    explanation sits behind an info button (`StageActionBar` `more` prop: shown above `status` on a desktop, behind "About
    this step" on a phone; its spacer is the measured bar height, not a constant). A list row is three short lines (number and
    status, purpose and project, stage, organizer and age) and a tap goes straight to the record, because a docked preview
    panel is an extra step on a phone. The KPI cards are a row of chips that scrolls sideways (`ListKit`), the four dropdown
    filters are behind one button that shows how many are set, the CSV export is not offered on a phone, Create on the form
    is in the bar above the bottom navigation. Items Bought is an accordion: one line open at a time, the first that still
    needs buying open to begin with, "Apply to all items" one row until opened (kept MOUNTED and hidden with `display: none`,
    so a vendor or receipt chosen earlier is never lost). Result on the same data: list 12,051 to 5,230, Items Bought
    4,494 to 1,729, a requisition at market pricing 1,738 to 1,224 (verification and the form see the same chrome savings; the
    form is about the same length, its Create button moved).
    (c) *A state updater that reads a ref the effect overwrites.* The accordion hands over to the next line when the line
    being bought is finished. First version: `setOpenLineId((current) => ... previouslyNeeding.current.has(current) ...)` and
    then `previouslyNeeding.current = now` on the next line. React runs the updater LATER, when the ref already holds `now`, so
    the check never fired and nothing stayed open on a finished line. The test "hands over to the first line that still
    needs buying" caught it. Read the ref into a local (`const before = previouslyNeeding.current`) before the state call.
    (d) *Smaller things met.* The shared `PageHeader` is used by hundreds of pages, so `compact` is opt-in and only affects a
    phone. `ListKit` (list page title, KPI tiles) is used by exactly three procurement pages (requisitions, purchase orders,
    My Queue), so its phone mode is automatic; the PO list and the queue were not looked at in a browser. The app scrolls
    inside `<main>`, not the window, and the document is always one screen tall: a harness that scrolls `window` or picks
    "the tallest scrollable element" picks the hidden mobile drawer instead. Git Bash rewrites an argument like
    `name=/procurement/x` into a Windows path (use `MSYS_NO_PATHCONV=1`), and a heredoc swallowed a test block again (#69):
    write test code with the file tool. A literal `new URL('../x', import.meta.url)` in a Vitest file is rewritten by Vite
    into an http asset URL that `fileURLToPath` refuses; pass the path through a variable (as `mobileZoom.test.tsx` does).
    `eslint --fix` turned two casts into forbidden `!` again (#52); and a block appended to a CRLF file with a heredoc is LF
    (prettier flags every line): convert it (`crlf-block.mjs` idea: replace `\r?\n` with `\r\n` from the first line of the block).
    A real-browser check of a local page needs a login: the seeded admin's password was supplied by the user and was read
    from an environment variable, never written to a file or a doc.
    NOT done: the purchase-order page and My Queue on a phone (PO page is next in the redesign plan), the shell's breadcrumb
    that prints the first characters of the requisition's UUID ("#29ee62b4"), the primary `Button` look (a pale blue-grey
    that reads like a disabled one next to the bar's disabled Send back), and the new-requisition form's own content
    (purpose cards, mockup D). Not verified on a physical phone: the user must look.
    Tests: `StageActionBar.test.tsx` (info button, `more`, measured spacer, nothing with a px flex-basis), `PageHeaderCompact`,
    `ListKitPhone`, `phoneGrid`, `RequisitionsPagePhone` (15), `RequisitionFormPhone` (7), the "lines as one list" accordion and
    apply-to-all blocks in `ItemsBoughtPage.test.tsx` and the "on a phone: compact header, summary, lines and bar" block in
    `RequisitionDetail.test.tsx`; 42 mutations, all killed. Four first attempts were not results and were rewritten: a
    mutation that removed only the back arrow's `aria-label` survived because the button also has a `title` with the same
    text (both had to go), one pattern matched twice, one override was cancelled by a later `border: 'none'` in the same
    object, and one run was labelled a crash by a regex that matched text inside a DOM dump (the tests had failed by
    assertion). After the first screenshots two more things were fixed in `ListKit`: the search box's 200px minimum pushed
    the refresh button onto a row of its own (phone minimum is now 120px), and a page with two title actions (Purchase
    Orders) squeezed its title, so the actions wrap under it. Related to #40, #75, #76, #78, #80, #81.

89. **A form that hard-codes a field the server accepts, with no edit path behind it, leaves a wrong value for ever; and
    a page total that adds across currencies hides it.** Two USD petty cash floats on production were stored as IQD:
    Nishtimani Yakam "Main Cash USD" (created 15 Nov) and Nishtimani Factory "Main Cash Box USD" (5 Oct). The user
    "could not change it on production". Why: `POST /finance/petty-cash/floats` accepted `currency_code` (default IQD), but
    the New Float form had no currency box and posted its state default, `currency_code: 'IQD'`; `PUT /floats/:id` did not
    accept the field at all; and the page had no Edit button. It mattered beyond the label: every journal line a spend,
    top-up or advance issue writes against a float carries the float's currency, and an advance can only be issued from a
    box in its own currency (`cashboxProblem`, `CURRENCY_MISMATCH`), so an IQD-tagged "USD" box could not pay a USD advance.
    The page's three summary cards also added every float into one number labelled IQD (58,797,839.94 IQD was 58,603,502
    IQD plus 194,337.94 of the "USD" float), the same trap as the Stock Balances page (#67).
    How to spot it: a form whose state has a field with a default and no input for it; the POST body compared with the
    form's inputs; a PUT schema that omits a column the POST takes; `SELECT name, currency_code FROM petty_cash_floats`
    where the name says USD and the column says IQD; a "total" card with a hard-coded currency over rows that have their own.
    Production fix (the user said "fix it on production for both companies"): a manual `pg_dump`
    (`/var/backups/fnc-erp/manual_pre_petty_cash_float_currency_*.sql.gz`), then ONE transaction from a file that aborts
    unless exactly those two ids are still IQD and no advance, expense claim or payment voucher points at them, changes only
    `petty_cash_floats.currency_code`, and writes one `audit_log` row per float (action
    `petty_cash_float_currency_corrected`, old and new value); re-read on a second connection afterwards (amounts,
    transactions and the journal untouched). A first draft had `SELECT count(*) ... FOR UPDATE`, which Postgres refuses
    ("FOR UPDATE is not allowed with aggregate functions"); it would have failed safely, but lock with `PERFORM 1 ... FOR
    UPDATE` and count in the next statement.
    Left alone, on purpose, and reported: Factory's float is not just an opening balance. It has a top-up (PCR-2026-0002,
    847,491.68, posted on 14 Nov as a DRAFT journal whose two lines, both on account 1211, are still labelled IQD with
    `amount_company_currency` equal to the same number), and its balance (972,039.68) is far above its authorized limit
    (124,548.00). Whether that top-up was IQD or USD, and what the draft should say, is a Finance decision; both lines net
    to zero on 1211 either way. All four floats share GL account 1211 "Main Cashbox", which is tagged IQD in the chart; the
    company's default cash account for USD is also 1211 and 1211 already carries USD-labelled lines (an expense claim, an
    advance), so a USD float on it matches how the companies already run USD cash.
    Code fix. (1) New Float has a Currency box (IQD, USD, EUR, TRY, AED, the list the other finance screens use; the
    server takes any three letters, normalises to upper case and answers 422 for anything else). (2) Edit Float (new
    button and dialog, `finance.petty_cash.edit` as before, no permission change) can change the currency, but only while
    the float holds nothing but its opening balance: no spend, no top-up request (even a pending one: its journal would be
    written in the float's currency at approval), no advance issued from it, no expense claim or payment voucher paid from
    it. After that the server answers 409 `FLOAT_HAS_ACTIVITY` with a plain sentence and the dialog shows the currency box
    disabled with the same reason; changing a currency under posted journals would relabel history. One SQL fragment,
    `FLOAT_HAS_ACTIVITY_SQL` (`services/finance/src/lib/floatCurrency.ts`), feeds the list's and the detail's
    `has_activity` and the guard on the edit route, so the screen's lock cannot drift from the server's refusal (#24); a
    server that does not send the flag is treated as locked. A change writes an `audit_log` row (`petty_cash_float_currency_
    changed`) in plain SQL inside the same transaction (`logAudit` swallows its own errors, #48). A request that does not
    mention the currency keeps the stored one (an older tab). (3) The summary cards give one row per currency
    (`lib/pettyCashTotals.ts`), nothing converted; the float header names the currency on the authorized limit too.
    (4) Create and Edit now toast the server's message on a refusal. The shared axios client shows nothing on error and this
    page's handlers were `catch { /* handled */ }`, so a refused create (duplicate name) looked like a dead button (#85d);
    the spend, top-up and approve handlers on the same page still swallow errors and were not changed.
    Race, and a trap worth keeping: the edit takes the float's row lock FIRST and reads the history in a SECOND statement.
    In one `SELECT ... EXISTS (...) ... FOR UPDATE` the subqueries use the snapshot taken before the lock wait, so a top-up that
    committed while the edit was waiting would not be seen and the currency would flip under it. The test holds the lock from
    a second connection, starts the edit, commits a top-up, and expects the 409 (without the lock the edit goes through).
    Still open: the spend, top-up and issue routes read the float outside their own transaction and never lock it, so a spend
    and a currency edit landing in the same few milliseconds on a float with no history could still leave one IQD-labelled
    journal under a USD float (closing it means locking the float first in each of those routes); and spend / top-up journals
    write `amount_company_currency` equal to the raw amount for any float, so a USD float writes a USD number into a
    base-currency column (the existing ambiguity, `feedback_amount_company_currency_ambiguity`).
    Test traps: an active chart account needs a four-digit code (`chk_code_format`), so a fixture for another company's cash
    account needs `9941-07`, not a readable code (find it for cleanup by name); two floats made in one test share a name
    unless the helper numbers every call (a 409 turns the second into `undefined`); `PageHeader` needs a `MemoryRouter`
    (`useNavigate`); `Table`-less pages find a field by the label's sibling when the label has no `htmlFor`.
    Tests: `services/finance/tests/petty-cash-float-currency.test.ts` (real Postgres through the real routes, 27: create
    with and without a currency, malformed codes, change on a fresh float with and without an opening row, the audit row,
    the five kinds of history each refusing, the lock race, the flag in list and detail, view-only, edit-only and another
    company's administrator; 18 mutations killed), `apps/web/src/lib/__tests__/pettyCashTotals.test.ts` (6) and
    `pages/finance/petty-cash/__tests__/PettyCashPage.test.tsx` (21; 21 mutations killed (the first run of the mutation script was not a result: apps/web runs vitest 1.6, which names a failing test on a `FAIL  file > test` line, not the `×` line vitest 2 prints in the services, so every mutation read as "suite did not run"; check the classifier against one known kill first)). Not verified in a browser. Related to #48
    (an unwired write path), #67 (a total across currencies), #85 (a refused action nobody saw) and #24 (a gate and the
    flag that mirrors it).

90. **A link that holds ONE value on a document whose lines are in several currencies.** A PO paid from employee advances
    could be linked to one advance only: `purchase_orders.funding_advance_id` is a single column (migration 197) and
    `setPOFunding` refused any advance whose currency was not the PO's one HEADER currency. A PO with lines in IQD and USD
    (21 were waiting on production on 2026-11-15, all at payment pending, none funded; header currency IQD on some, USD on
    others) could therefore be linked to an IQD advance or a USD one, never both: "I can only select one advance, either IQD
    or USD". The page made it look like a choice (one dropdown listing every currency of the employee's advances) and the server
    then refused the one that was not the header's. Worse, the settlement side joined on the same single column and bundled lines by
    `po.funding_advance_id = advance`, then booked the SUM of `total_price` in the advance's currency
    (`createSettlementFromPOLines`): a USD line settled against an IQD advance would have become an IQD amount, with no
    conversion and no error. Nothing had gone wrong yet (7 POs linked to advances on production, all single-currency, none
    settled; no settled line with a currency different from its advance), because nobody had funded a mixed PO.
    How to spot it: a column holding one id on a document that has per-line currencies; a check against `po.currency_code`
    (the header) where the money is in the lines; a queue or settlement that joins on the header link.
    `SELECT po_id FROM po_lines GROUP BY po_id HAVING count(DISTINCT currency_code) > 1` against the funding state.
    Fix (migration 324): ONE ADVANCE PER CURRENCY of the PO, chosen by Finance, not one per line. `po_funding_advances (po_id,
    currency_code, advance_id, company_id)`, primary key (po, currency); the migration backfills the 7 existing links in the
    advance's own currency. `setPOFunding` takes `fundingAdvances: [{ currencyCode, advanceId }]`: every currency the PO has
    lines in needs exactly one advance, none may be named for a currency the PO has no lines in, none twice, each must be usable
    (approved or partially settled), this company's and in the currency of its slot. The currencies come from the LINES (stored
    `po_lines.currency_code`), not the header (an all-IQD PO with a USD header needs an IQD advance); a PO with no lines yet
    falls back to the header. The old single `fundingAdvanceId` is still accepted for a PO in one currency (a browser tab opened
    before the change) and refused, with the reason, for a mixed one. The rules are plain functions
    (`services/gateway/src/lib/poFundingAdvances.ts`: `planFundingSlots`, `advanceProblem`, `primaryAdvanceId`) so one test
    file pins each. `purchase_orders.funding_advance_id` stays as the PO's PRIMARY advance (the one in the header currency, else
    the first by currency) so the PO page link, the two resolver joins and the GraphQL fields that read it keep working; the
    per-currency rows are the source of truth and `setPOFunding` writes both in one transaction. Settlement (finance
    `pending-po-lines` and the bundle) now joins `po_funding_advances` on the advance AND on the line's own currency, so an IQD
    advance only ever sees a PO's IQD lines and a USD advance its USD lines, each settled in its own currency; the "over
    settlement" check is therefore in the advance's currency by construction. A line added later in a currency that already has
    an advance inherits it; one added in a NEW currency has none, and `completePO` refuses to close an advance-funded PO that has
    lines in a currency with no advance linked, naming it and pointing at "Change funding source" (otherwise those lines could never
    be settled). `PurchaseOrder.fundingAdvances` (nullable list, #38) carries the rows to the page. Page: after the employee is
    chosen, one advance box per currency of the PO (each listing only that currency's usable advances, labelled "IQD advance" /
    "USD advance" when there are several, with what the PO holds in that currency), the only advance on offer for a currency is
    taken for you, the confirm button waits until every currency has one, a currency with none says "No open USD advance for this
    employee"; a one-currency PO keeps its single "Advance" box (which now lists only that currency). The "Funded by advance" tile
    names both advances with their currency, each linking to its own page.
    Decisions, so they are not re-litigated: per currency, not per line (the user asked "do I have to decide for each line?";
    no, at most one choice per currency); one employee picker on the page (the server does not require the two advances to
    belong to the same employee; the page offers one employee at a time); completion is blocked when a currency has no advance.
    Traps met. (1) *Lock first, compare in a second statement.* The guard against two people changing the funding at once reads
    the per-currency rows as well as the primary advance, and a change that touched ONLY the USD advance would not change the
    primary column. A subquery in the same statement as `FOR UPDATE` uses the snapshot taken before the lock wait, so it would
    not see the other session's committed change; the guard now locks the PO row, then re-reads the columns and an aggregate of
    the rows in a new statement and compares them with what the request read (same pattern as the float currency edit, #89). The
    test holds the lock from a second connection, changes only the USD row, commits, and expects "changed by someone else";
    without the lock or without the aggregate the edit overwrites it. (2) *A fixture that writes only the old column has
    no settleable lines any more:* the finance settlement fixture and the audit assertion of `po-funding-change.test.ts` were
    updated on purpose (the audit record now also carries `funding_advances`, before and after); any new code, script or
    fixture that sets `funding_advance_id` must write the per-currency row too. (3) `employee_advances.outstanding_amount` is a
    GENERATED column: a fixture cannot insert it. (4) `exactOptionalPropertyTypes`: a parameter object that passes `undefined`
    for an optional property needs `| undefined` in its type. (5) A page test whose `useQuery` mock builds a fresh result object
    on every call runs the worker out of memory on any component with an effect that depends on query data (#60.3 again, found
    the same way): build the results once. (6) Run against `fnc_erp_dev` AND `fnc_erp_test` (`run-migrate.sh dev|test`; the
    runner does not read `.env`, so `DATABASE_URL` was empty on the first try).
    Open, not changed: the vendor-AP path (Create in AP) for a mixed-currency PO was not looked at; the PO header
    `currency_code` is still one value and still decides the legacy column's primary; a code-only rollback past migration 324 is
    safe only while no mixed PO has been funded with two advances (old code would see just the primary one and bundle by it,
    which is the mislabel above); the 21 waiting mixed POs were NOT funded or changed: Finance chooses the advances in the page.
    After a deploy, check that nothing slipped through the window between the migration and the restart (old code writing only the
    legacy column): `SELECT count(*) FROM purchase_orders po WHERE po.funding_advance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM
    po_funding_advances f WHERE f.po_id = po.id)` must be 0 (Finance re-saves the funding of any that is not).
    Tests: `services/gateway/tests/po-funding-advances-per-currency.test.ts` (through the real ApolloServer and real Postgres, 31:
    the planning rules alone, both advances saved and read back, primary by header currency, audit before and after, every
    refusal leaving nothing written, another company's advance, one-currency POs and a PO with no lines, change and clear, the
    second-session race, the page field and its company scope, completion), `po-funding-change.test.ts` (13, one audit assertion
    updated), finance `advance-settlement-per-currency.test.ts` (11, real routes: each advance's queue, every wrong-currency
    bundle refused, the two halves settled in their own currencies with the journal in USD, over-settlement judged in the line
    currency), `advance-settlement-po-lines.test.ts` (7, fixture updated), web `lib/__tests__/poFundingAdvances.test.ts` (17) and
    `pages/procurement/__tests__/poFundingPerCurrencyPage.test.tsx` (14, renders the real page; `poFundingChangePage.test.tsx`
    passes unchanged); 34 mutations, all killed (14 on the gateway rules and the page field, 4 on the settlement joins, 16 on the web picker). Not verified in a browser. Related to #84 (the advance flow), #83 (status drift), #65 and #74 (a
    hard-coded or guessed currency), #38 (a nullable list) and #89 (lock first, compare second).

91. **A picker that offers accounts the database will refuse, a save that never checks them, and an error swallowed on the
    screen where it finally shows.** The first settlement of an advance ever attempted on production (Nishtimani Yakam, the
    cash purchases funded by NY-ADV-2026-0006 and NY-ADV-2026-0007) failed with `Failed to create settlement`. The raw error was
    P0001 from `fn_enforce_postable_account()` (migration 237): a journal line may not post to a header account. All 68 funded PO
    lines carried GL account `1000 Assets`, a header account (`is_postable = false`); the user had picked it while testing,
    because it is the first entry of the PO page's GL Account picker. Nothing was half-posted (the settlement is one transaction,
    and production held 0 settlement lines). Four separate faults, one symptom:
    (a) *The picker offered it.* `glAccountOptions` mapped every active account of `ACCOUNTS_QUERY`, headers included, although
    `is_postable` was already in the query. (b) *The save never checked.* `setPOLineAccounting` wrote whatever id it was sent: a
    header account, an inactive one, and an account or cost center of ANOTHER company (the ids were never compared with the
    caller's company; tenancy again, #48). (c) *No way back.* Classification is allowed only at invoiced / payment pending, and by
    the time Finance settles, the PO is `closed`; the Advance page only printed the line's account. (d) *The refusal was
    swallowed twice.* The settlement route let the trigger raise, so the answer was a bare 500, and the page's
    `handleBundleSettlement` ended in `catch { /* handled */ }` (the shared axios client shows nothing on error, #85d), so the
    reason existed only in the browser's Network tab. How to spot it: a value that only a database trigger or CHECK judges, at a
    later step than the one where it is chosen; a dropdown fed by an unfiltered list of something that has a flag
    (`is_postable`, `is_active`); a closed document with lines nobody can edit; `/* handled */` around a mutation that Finance
    depends on. Query: `po_lines JOIN chart_of_accounts ON ... WHERE NOT is_postable` for lines already in a funding table.
    Fix (no migration; the user chose the in-app control over a SQL fix because they did not know which account is right):
    ONE rule in small libs (finance `lib/poLineAccounting.ts` and `lib/settlementLineAccounts.ts`, gateway
    `lib/poLineAccounting.ts`) feeding every reader. The pending-lines list (`loadPendingPOLines`) now returns `account_problem`
    (`missing` | `not_found` | `not_postable`) and `cost_center_problem` (`missing` | `not_found`) from the same SQL fragments the
    settlement uses, joined WITH the PO's company so another company's account never reads as fine. `createSettlementFromPOLines`
    checks BEFORE writing anything and answers 422 `LINES_NEED_ACCOUNTING` naming the PO, the line, the item and the reason for
    every offending line (five, then "and N more"), plus `ADVANCE_ACCOUNT_NOT_POSTABLE` when the advance's own (credit) account
    is a header account; the whole bundle is refused, good lines included. `PUT /finance/advances/:id/po-lines/:lineId/accounting`
    (new) changes a line's GL account and cost center from the Advance page: gate `finance.ap.approve`, the same as the PO
    page's own picker, so nobody gained a permission (an advances editor who can settle but does not hold it gets 403); only a line
    that is already in THIS advance's queue (finished PO, this advance for the line's currency, not yet settled, this company)
    and it takes the line's row lock (`FOR UPDATE OF pl`) so a settlement claiming it at the same moment either goes first (404
    here) or waits; the replacement must be this company's, active and postable (cost center: this company's and active); old
    and new values go to `audit_log` (`po_line_accounting_changed`) in the same transaction; the answer is read AFTER the commit
    (#27). `setPOLineAccounting` (PO page) validates the same way, but only a CHOICE is judged: a value the line already holds
    and that is sent back unchanged passes, because the page sends the line's current account along when only the cost center
    changes, and a line that already holds a header account must still get its cost center fixed. Web: the PO picker lists only
    postable accounts (`is_postable !== false`, the server is the authority); the Advance page flags each line's problem in
    words, holds flagged lines back from the selection (box disabled with the reason, a click on the row does nothing), has a
    Change control (inline editor, accounts from `/finance/accounts?is_postable=true&is_active=true`, inactive cost centers
    hidden, nothing pre-selected for a bad account, Save waits for both) and a note above the list, and toasts the server's
    message for a refused settlement, a refused manual settlement and a refused change (the editor stays open with what was
    chosen).
    The manual "New Settlement" path (same hole on its own routes) was fixed in the same change, at the user's request. Its
    dropdown listed the whole chart (`/finance/accounts?limit=500`, headers and inactive accounts included), `POST /settlements`
    inserted `gl_account_id` and `cost_center_id` without looking at them (another company's too), and `POST
    /settlements/:id/approve` posted to the account and died in the trigger. Now: the form's account list is the postable-only one
    the page loads for the line editor, fetched for anyone who can edit advances (not only those who hold finance.ap.approve),
    and its cost center list hides inactive ones; `POST /settlements` judges EVERY line with the same functions as the edit route
    (`manualLinesRefusal`: this company's, postable and active; cost center this company's and active) BEFORE a settlement number is
    taken, and answers 422 or 400 with "Line N (item): ..." for every bad line (five, then a count; status and code from the first);
    `POST /settlements/:id/approve` pre-checks what the DATABASE would refuse (`postedLinesRefusal`: a header account or another
    company's, plus the advance's own account) and answers 422 `LINES_NEED_ACCOUNTING` / `ADVANCE_ACCOUNT_NOT_POSTABLE` naming the
    line, leaving the draft submitted, nothing posted and the advance balance untouched. Approve deliberately does NOT apply the
    choice rules: a draft made before them may hold an account deactivated since, which the database accepts, and judging old
    data by new choice rules would block drafts that post fine (a test pins it). `actOnSettlement` (Submit, Approve, Reject)
    now shows the server's reason; it used to swallow it.
    Decision, so it is not re-litigated: the 68 lines were NOT changed by script. The user was testing and did not know the right
    account; the candidates in Yakam's chart are the postable accounts under Project Materials (3211 to 3219) and Supplies and
    Consumables (3251, 3254), and Finance picks per line in the new editor. Until then those lines stay flagged and unsettled.
    Found and NOT changed (reported to the user): the returns form's Cash Account dropdown still lists the whole chart, and
    `actOnReturn` / `handleCreateReturn` still swallow errors, same as `/* handled */` in the page's initial load; the manual create
    does not check `project_id` against the company; the self-service settlement (`request-self`) resolves its account from the
    expense CATEGORY, so a category pointed at a header account is only caught at approval (now with the message); the RETURNING
    sub-selects of `setPOLineAccounting` read the account code without a company filter (only reachable with an id the line already
    held); the old advance `ADV-1786869944615` points at an inactive account (`5600-LEGACY`), which the trigger allows.
    Traps met. (1) A heredoc ate the backslashes of a regex in a script AGAIN (#69, three times in this change: the locale-key
    script, a test patch and a patch script); each failed to parse and wrote nothing, which is the only reason it did not matter.
    Write scripts with the file tool, or use the edit tool for a patch. (2) `eslint --fix` on a new file reformatted lines that
    the mutation script pattern-matches (`if (!account.is_active) return` became two lines, an `addToast({...})` call became a
    block), so those mutations were skipped, not killed: reread the patterns after any auto-fix, and treat SKIPPED as a gap.
    (3) Prettier wanted a long `const [a, b, ...] = await Promise.all([...])` re-indented as a whole when one element was added;
    fetching the extra list in its own statement kept the diff to my own lines. (4) My option matcher for "the account list" also
    matched the cost center's SHOWN value (`CC1 — Site`); match the shape you mean. (5) The page already made an unrelated
    `/finance/accounts?limit=500` call, so an assertion on "the accounts calls" must name the `is_postable` one; and a test that
    needs "the whole chart" must make that call return one that CONTAINS the header account, or it proves nothing about the
    filter. (6) In Arabic the section heading is not English, so a helper that waits for it fails only in the Arabic test: wait
    for the rows. (7) A mutation of "the reply is the changed line" survived because the changed line happened to sort first in
    the queue: make the line under test sort LAST and be the second line of its PO. (8) `tar` on Windows reads `C:` as a host
    name: pass `--force-local` (found while verifying the committed tree for the previous change). (9) A test line that compares a
    value with itself (`expect(x).toBe(x)`) passes forever; read the assertions back. Related to #48 (a write path with no check),
    #85 (a refused action nobody saw), #84 (the advance flow), #23 (two paths for one thing: the manual form is the second) and #27
    (read after commit).
    Tests: finance `po-line-accounting-advance.test.ts` (real Postgres through the real routes, 31: the message builder alone,
    the list's flags, every refusal naming its lines and leaving nothing written, the fix then settle on the new account, the
    change's validations, the claimed-while-waiting race, who may change it), `manual-settlement-accounts.test.ts` (17: the rules
    alone, create refusing each kind of bad account and cost center and naming the lines, create / submit / approve end to end,
    approve refusing drafts that already hold a header or foreign account, approve still posting an account deactivated since,
    the advance's own account, the balance not moving), gateway `po-line-accounting.test.ts` (17, the resolver against real
    Postgres: each refusal, the unchanged-value rule, clearing, another PO's line, permission), `g1-child-dual-vocab` and the two
    older settlement files unchanged and green, web `EmployeeAdvanceDetailAccounting.test.tsx` (30, renders the real page, English
    and Arabic: flags, held-back lines, the editor, the manual form's lists, approve's refusal) and `poLineAccountPicker.test.tsx`
    (3, renders the real PO page); 72 of 73 mutations killed (the survivor is the Save handler's own "both chosen" guard, redundant with the disabled Save button and unreachable from the screen). Some mutations first survived or did not run for test-side reasons and were fixed: the change route's reply was only asserted for a line that happened to sort first in the queue (the test now changes the SECOND line of a PO that sorts last), and reformatting changed patterns the script matches (a SKIPPED mutation is a gap, not a pass). Not verified in a browser.

92. **A figure that counts finished purchase orders as open because its status list drifted, a total that reads one header
    number where the lines are in several currencies, and a page that lists only what is tagged.** NY-PRJ-2026-0032
    (Nishtimani Yakam, 22 POs `closed` and 1 cancelled, every advance settled, every journal posted) showed Pending POs 23,
    Committed (incl. store) 17,802.91 USD, Remaining Budget -18,653.41 USD, "Project is over budget" and, on the Overview, a
    PO Summary of "Closed 22 ... 0.00 USD"; its analytic account said "Total Lines 0 / No journal lines yet". None of it was a
    posting problem. Five separate faults:
    (a) *Every "is this PO open?" carried its own copy of `status NOT IN ('completed','deleted')`*, a list from before the
    requisition split (G1): a child PO of the current flow ends as `closed` (payment_pending -> closed), never `completed`,
    so every finished PO counted as open. Found nine copies, not one: the project header's open count and its Committed /
    Remaining Budget, the projects list (gateway and REST), the project detail REST route, the GraphQL completion blockers, the
    REST `/projects/:id/complete` blocker (a project whose POs were all closed could not be completed through it), the cancel
    guard `assertProjectCancellable` (a closed PO blocked cancelling for ever) and the company dashboard's openPOs. Fix: one
    definition, `FINISHED_PO_STATUSES` (`completed`, `closed`, `cancelled`, `deleted`) with a SQL tuple built from it, in
    `packages/db/src/poStatus.ts`, used by all of them; the web mirror (`lib/projectPoSummary.ts`) is pinned to that file by a
    test, and a test reads `purchase_orders_status_check` and fails until a status added there is classified. `rejected` stays
    OPEN on purpose (the old flow can reopen it to draft). It is a deny-list of finished statuses, so an unknown status counts as
    open (visible), never silently hidden: the opposite default from #33. Same family as #29, #33 and #83.
    (b) *The header's Committed added up the HEADER total of every PO that was not `completed`.* The 9 USD-header closed POs summed
    to exactly 17,802.91, and Remaining was 0 - 850.50 actual - 17,802.91 (the arithmetic matched to the cent, which is how the
    cause was proved). One of them, NY-PO-2026-0063, holds 1,276.96 USD of lines and one 10,000 IQD line, and its header total adds
    them into 11,276.96 "USD". Committed is now the Cost Control tab's rule (#83): ordered and NOT yet received, per LINE currency,
    for POs from approved to payment pending, from ONE SQL expression (`COMMITTED_LINE_VALUE_SQL`, `lib/costControlPurchases.ts`)
    used by both screens so they cannot disagree. Visible consequence to know: a draft or pending-approval PO no longer counts as
    committed on the header (it did before), and a currency with nothing left to receive is no longer listed.
    (c) *The Overview read a key the data does not have.* The PO Summary used `totalAmount ?? amount`; the resolver's key is
    `total_amount`, so every amount was 0 (the header tiles had been fixed for this once, the Overview block had not). It also
    added every amount into one number labelled with the project's currency, counted the cancelled PO in the total but gave it no
    row (total 23, rows 22), and "Approved POs" counted only status exactly `approved` (0 for a project of 22 received and closed
    POs). Now `recentPos` carries `line_totals` (what the lines hold, per currency) and `lib/projectPoSummary.ts` does the
    counting: rows per status in workflow order, money per currency, cancelled and deleted POs out of rows and total alike,
    "approved" = approved OR LATER. The PO tab list shows each PO's money per currency instead of the raw header total.
    (d) *A budget row of 0 is "no budget", not minus everything spent.* Every new project gets a `project_budgets` row of 0 (Budget
    Amount left the forms in #72), so Remaining Budget and the "Project is over budget" alert were -(all spending). The resolver
    returns `budgetRemaining` NULL unless the budget is above 0; the tile and the Overview row say "No budget", and the alert needs a
    budget. Not changed: Forecast Cost at Completion, Expected Profit and Profit Margin still print 0 with no budget.
    (e) *The analytic account page lists only journal lines tagged with the account, and almost nothing is tagged on purpose.* The
    project's two settlement journals (154 lines on 3211: 8,916,887.30 IQD and 10,269.69 USD, equal to the PO lines) carry no tag
    (#84b: `sync_project_cost_actuals` copies every tagged line into project cost, so a delivery already booked must not be tagged
    again), and a project's cost lives in `project_cost_actuals` (deliveries, Store Outs, returns), written without a journal. 14 of
    the 15 projects with the most cost rows have 0 tagged lines; only that trigger and this page read the tag. Fix, no accounting
    change: a gateway query `projectCostLedger(projectId)` (`lib/projectCostLedger.ts`) behind the project's own view guard
    (`requireProjectViewGW`, deliberately NOT a copy of that rule in the finance service, #24), listing the cost rows newest first
    with the PO and line, Store Out, return or journal reference, totals per currency taken from the same view the header reads, a
    limit of 500 with a "cut short" note, and every reference lookup scoped to the company; `ProjectCostLedgerCard` shows it on the
    analytic account page of a project. A person who can open the account but not the project sees a note, not figures.
    Production data (2026-11-15, the user's "fix everything"): the Actual Cost of 850.50 USD was also understated. 73 jobsite-delivery
    cost rows of USD PO lines were labelled IQD (6,131.44, a USD amount under the wrong label, the #65(b) hard-coded IQD; the
    backfill's step 1 was never applied); the project's USD cost is 6,981.94 once relabelled. Fixed for THIS project only, with a
    one-off SQL file (`psql -f`, one transaction, aborts unless it finds exactly 73 rows totalling 6131.44, all IQD -> USD, with a
    rehearsal that ends in ROLLBACK first), after a manual `pg_dump` (`/var/backups/fnc-erp/manual_pre_cost_label_ny0032_*.sql.gz`).
    Only the label changed; one `audit_log` row (`relabel_direct_delivery_cost_currency`) holds the 73 ids, so it is reversible
    (`UPDATE project_cost_actuals SET currency_code='IQD' WHERE id IN (...)`). The script `backfill-direct-delivery-cost.ts` was
    NOT used: it applies relabel, offsets and material-return steps together and cannot be limited to one project. STILL WRONG, not
    changed: the same fault on 10 other projects (Al Watanyia 7 projects, 36 rows, about 21,085 USD; Nishtimani Factory 3 projects,
    18 rows, about 11,208 USD); decide and run the backfill's step 1 for them. Also left: Store Out (`stock_issue`) cost rows are
    still booked as IQD whatever the product's currency (#43, #67); 2 IQD jobsite-delivery rows (860.50) of this project have no PO
    line behind them any more.
    How to spot the class: a tile that reads a count of "open" things after the work is done (grep every `NOT IN ('completed'` for
    purchase_orders, not only the screen reported); a figure that equals the sum of header totals instead of lines; a 0 on a screen
    whose neighbour shows a number (compare the keys the code reads with the keys the resolver returns); an "empty" page for data
    that is tagged in a different place. The arithmetic of the wrong tile against production (committed + actual = the tile) is the
    quickest proof of which rows feed it.
    Traps met. (1) A diagnostic query joined a journal to every PO line it settled, so each journal's lines were counted once per PO
    line (12,254 lines from 2 journals); count over DISTINCT journals first. (2) A `psql` script whose first line lacked its
    backslash (`set ON_ERROR_ROLLBACK on` without `\`) fused with the next statement and failed, so the `BEGIN READ ONLY` never ran
    and the rest ran outside a transaction (only SELECTs, but check the first lines). (3) A `sed` replacement lost a backslash in
    a psql meta-command (#69 again): write such files with the file tool. (4) `cancelProjectAfterApproval` really cancels the
    project when nothing blocks it, so a test of "not blocked" must put the status back. (5) The projects list resolver returns
    `{ data, pagination }` and the REST list wraps it once more (`body.data.data`). (6) A failing `expect(src).toContain(...)` on a
    36,000-line source prints the whole file, which overflowed the mutation runner's buffer and made three kills look like "not a
    result": write source pins as booleans with a message. (7) A pin that forbids a string must be scoped to the block it is about
    (`amount2` is legitimate in the Financial Summary table).
    Not verified in a browser (the Overview, the tiles, the analytic account page in Arabic and on a phone); `ProjectDetail.tsx` has
    no render harness, so its wiring is pinned at the source and its logic tested in the lib.
    Tests: `services/gateway/tests/project-open-po-rule.test.ts` (real Postgres through the real ApolloServer and resolvers, 31),
    `services/projects/tests/project-close-open-pos.test.ts` (REST, 5), `apps/web/src/lib/__tests__/projectPoSummary.test.ts` (20),
    `components/finance/__tests__/ProjectCostLedgerCard.test.tsx` (14), `pages/finance/analytic-accounts/__tests__/AnalyticAccountDetail.test.tsx`
    (4), `pages/projects/detail/__tests__/projectDetailPoWiring.test.ts` (8); 44 mutations (23 backend, 21 web), all killed. Needs
    `packages/db` rebuilt and gateway and projects restarted (#9). Related to #29, #33, #65, #83, #84, #38, #24.

93. **A route that sends its response from INSIDE the transaction callback answers before the commit, and a client that follows up
    at once gets "not found".** `POST /projects` (projects service) called `sendOk(res, row, 201)` as the last line of
    `withTransaction`'s callback, so the 201 left before the COMMIT. A caller that went straight on (the web page opening the
    new project, a script, a test helper) could reach its next request while the row was still uncommitted, and
    `transitionProject`'s `SELECT status FROM projects WHERE id = $1 FOR UPDATE` found nothing: `404 Project not found` on the
    very next call. It never showed on a fast local database (a commit takes well under a millisecond: 0 misses in 150
    attempts) and it failed the production deploy gate once, in the `a rejected PO can be reopened` test of
    `project-close-open-pos.test.ts` (setup: create a project, then `/start`), with `expected 404 to be 200`, while the same
    commit had passed the dev CI run. The deploy gate stopped before "Deploy to VPS", so nothing reached the server. Not a flaky
    test: the older `project-close-invoices.test.ts` has the same helper and had only been lucky. Proved, not assumed: a
    deferred constraint trigger on `projects` that sleeps 50 ms at COMMIT (test database only, dropped afterwards) makes the old
    code fail 17 of 20 follow-ups, and the same probe passes 20 of 20 with the fix.
    Fix: build the response value inside the transaction, send it AFTER `await withTransaction(...)` resolves. Same family as #27
    (a read on another connection racing the commit), from the other side: there the READ ran too early, here the ANSWER did.
    How to spot it: `sendOk(` / `res.json(` / `res.status(` inside a `withTransaction(... async (client) => { ... })` callback;
    a 404 or empty result on the first request after a create that "always works locally"; a failure whose only symptom is
    timing. Only two transactions exist in `services/projects/src/routes` (this one and `transitionProject`, whose callers answer
    after the await); other services were not searched. Regression test:
    `services/projects/tests/project-create-answers-after-commit.test.ts` (installs the slow-commit trigger for its own run, 8
    follow-ups in a row, plus the 201 body and a refused create leaving nothing behind; mutation-checked: the old code gives
    `[200, 200, 404, 200, 404, 404, ...]`). Related to #27, #17 and #92.

94. **A cost row labelled by a literal, in a flow where the currency lives on the item.** "Why is Actual only 6,981.94 USD?"
    (NY-PRJ-2026-0032, whose closed POs hold 10,269.69 USD). Two things explained the gap and only one was a bug. By design,
    USD goods delivered to INVENTORY (9 lines, 3,330.65 USD; 79,950 IQD of IQD lines) cost the project nothing until a Store Out
    issues them (#44, #65). The bug: `issueMaterialIssue` wrote ONE `project_cost_actuals` row per Store Out with `'IQD'`
    hard-coded, and a return of stock offset it with another `'IQD'` literal. A Store Out line has a unit cost and NO
    currency, and most of what the group issues is priced in USD, so the project's 14 Store Outs sat in the ledger as 99,835.60
    "IQD" that was really 97,365.03 IQD-tagged items plus 2,470.57 USD of USD-tagged items (174 lines): USD Actual understated,
    IQD Actual overstated by the same amount. The same family as #65(b) (a hard-coded `'IQD'` label next to an amount), which had
    been fixed for deliveries and left for Store Outs ("still open" in #65, #43 and #67).
    Scale on production when found (read-only, 2026-11-15): 92 Store Out cost rows in 3 companies and 11 projects, all labelled
    IQD, over issued lines priced USD 28,931.43 (Al Watanyia 10,411.69, Nishtimani Factory 16,040.29, Nishtimani Yakam 2,479.45),
    plus Factory lines whose products have no currency (44 lines, 6,404.51: kept IQD, never guessed); 20 stock-return lines.
    Fix (`lib/stockIssueCost.ts`, migration 325): a Store Out books ONE ROW PER CURRENCY, the currency being the PRODUCT's cost
    currency (`products.cost_currency`, the trusted one per the domain rules; a missing or blank one is `'IQD'`, exactly as
    before; the code is trimmed and upper-cased). The amounts are summed in SQL (NUMERIC), so what is booked adds up to what the
    Store Out holds to the cent. One SQL fragment (`stockCostCurrencySql`) decides the currency for BOTH the confirm and the
    return, so they cannot drift; a return of stock now offsets per project AND per currency. Migration 325 replaces the unique
    index `(source_id)` of migration 141 with `(source_id, currency_code)`: without it the second currency's row is refused;
    every existing row (one per source) already satisfies it. Cancelling already deleted every row of the Store Out by source_id,
    so it needed no change. `bookStockIssueCost` is idempotent and removes a currency the Store Out no longer has.
    NOT done by this change: the existing 92 rows are still IQD (they are split by a separate, rehearsed SQL file after a backup,
    one project at a time, and only after Finance has confirmed the currency of the products that look mis-tagged: on
    NY-PRJ-2026-0032 Thermal pad 21.65 (its PO line was USD), Pipe 4" PVC 33.50, Clear Nylon 57, Welding Wire 4.63, Hole Saw 2.40,
    Grinder Cutter 0.35, light gauge frame sheet 0.88 are tagged IQD with USD-sized prices, about 1,065 in all: #74(d) recorded 37
    product costs as IQD from USD receipts and the data was left to a person). The product tag is read at booking time, so a
    product corrected later does not change a row already booked.
    How to spot the class: `grep "INSERT INTO project_cost_actuals"` for a quoted currency; a ledger row whose amount is a
    mixture of items priced differently; a Store Out whose lines show a USD-sized unit cost under an IQD total; a project whose
    USD Actual is lower than the USD of what was delivered to it. Also: "Actual" is what the project CONSUMED (deliveries to the
    jobsite plus Store Outs minus returns), not what was ordered, so it will not equal a PO total.
    Tests: `services/gateway/tests/store-out-cost-currency.test.ts` (real Postgres through the real `issueMaterialIssue`,
    `cancelMaterialIssue` and `createMaterialReturn`, 16: mixed, USD-only, no-currency, lower-case and blank codes, zero cost, no
    project, conservation, the project header, cancel, return per currency, idempotent booking, the index); every safeguard
    mutation-checked. The ten older gateway files that touch Store Out cost rows pass unchanged (their products have no
    currency, which keeps IQD). Apply migration 325 to `fnc_erp_dev` AND `fnc_erp_test` (#11). Related to #65, #43, #67, #74, #83, #92.

95. **One project, three screens, three different totals, and none of them labelled with what it counts.** NY-PRJ-2026-0032
    (Mr.Rizgar's House): the Overview's Purchase Order Summary said 8,916,887.30 IQD and 10,269.69 USD, the analytic account's
    cost ledger 10,131,604.55 IQD and 10,359.00 USD, and the SAME analytic page's top cards "Total Lines 18" and 1,210,250 IQD.
    "Two different numbers on the analytic account and the overview." Nothing was wrong in the data; each screen counts a different
    thing and said so nowhere. (1) The PO Summary is the value ORDERED on the project's POs (`po_lines.total_price`, per line
    currency). (2) The cost ledger, the project header's Actual and the Cost Control Actual are what has been BOOKED
    (`v_project_cost_by_currency`: jobsite deliveries, Store Outs, returns, posted journals). (3) The analytic account's old top
    cards counted only the journal lines TAGGED with the account, which is the expense claims and nothing else, because settlement
    journals are untagged on purpose (#84b); I had added the ledger card below them for #92 and left the old cards above it, so one
    page carried two contradicting numbers.
    The reconciliation, rebuilt from the database on 2026-11-16, matches to the cent and is the way to explain any such gap (per
    currency, never across): USD ordered 10,269.69 - 3,330.65 delivered to INVENTORY (not a project cost until a Store Out issues
    it, #44/#65) = 6,939.04 ordered for the jobsite; + 42.90 (a price edited after delivery, the cost was booked at the old price)
    = 6,981.94 jobsite deliveries booked; + 3,377.06 Store Outs net of returns (stock from the central warehouse, never on these POs)
    = 10,359.00. IQD ordered 8,916,887.30 - 79,950.00 inventory-bound = 8,836,937.30; - 4,743.25 price drift = 8,832,194.05; + 860.50
    (two delivery rows that point at no PO line) = 8,833,054.55; + 88,300.00 Store Outs net; + 1,210,250.00 expense claims posted
    that morning = 10,131,604.55. The price drift and the two orphan rows are the only real errors in it (fix 3, still waiting for the
    user to read the list); the rest are different questions.
    Fix: the analytic account page of a PROJECT shows `ProjectCostSummaryCards` instead of the tagged-journal cards: one card per
    currency, the project cost as the headline and its kinds (jobsite delivery, Store Out, return, combined journal...) under it,
    from the same ledger the header reads. The kinds come from the gateway (`projectCostLedger.byKind`, summed in SQL over the same
    view, grouped by currency and kind) and NOT from the listed entries, which are cut at 500; a test proves they add up to each
    currency's total even when the list is cut. Any other analytic account keeps its journal cards unchanged. The journal table of a
    project account is headed "Journal lines tagged to this account" with one line saying the full cost is in the ledger above. The PO
    Summary's money column is headed "Ordered" (was "Amount") with a note under the table: value ordered, goods delivered to inventory
    are not a project cost until issued, the project cost ledger shows what is booked. The kind names live in one place
    (`lib/projectCostKinds.ts`, with a fixed display order) and the ledger list uses it too, so a combined journal reads "Combined
    journal entry" there as well instead of the raw word `combined`.
    How to spot the class: two screens of one project with different totals, or one page with two numbers for what looks like the same
    thing. Ask what each counts, then rebuild the reconciliation per currency before changing a figure; the fix is almost always a
    label and the sentence that says what the number leaves out, not new arithmetic. Related to #41 (a number shown in two places
    with two rules), #83 and #92.
    Found on the way, NOT changed: the 18 expense-claim cost rows of this project exist TWICE in `project_cost_actuals`: 18 live rows
    with `source_type 'combined'` behind the posted journal COMB-MWIV5D1D, and 18 `source_type 'expense_claim'` rows (same 18 amounts,
    1,210,250 IQD) whose `journal_line_id` points at journal lines that no longer exist (the posting replaced the claims' own
    journal). The view counts a journal-backed row only while its journal is posted, so the orphans are invisible to the ledger, the
    header and every figure on this page; a reader of the RAW table would count 1,210,250 twice (`services/projects/src/routes/projects.ts`
    lists `SELECT * FROM project_cost_actuals`; the older `v_project_profitability`, migration 019, joins the raw table and was not
    checked). Not known yet: whether every combined posting leaves such orphans, or only this one.
    Tests: `services/gateway/tests/project-open-po-rule.test.ts` (real Postgres through the real ApolloServer: the kinds per currency, the
    kinds adding up when the list is cut, a cost with no source kept as its own kind, an unposted journal absent until posted, another
    company's id giving nothing), `apps/web` `components/finance/__tests__/ProjectCostSummaryCards.test.tsx`,
    `lib/__tests__/projectCostKinds.test.ts`, `pages/finance/analytic-accounts/__tests__/AnalyticAccountDetail.test.tsx` (a project account
    has the cost cards and not the tagged totals, a plain account keeps them), `pages/projects/detail/__tests__/projectDetailPoWiring.test.ts`
    (the column and the note); the safeguards were each mutation-checked. Not verified in a browser.

96. **A product has ONE cost and ONE currency, so a price typed in the other currency replaces both, and a label fix needs the
    number fixed with it.** Seven Nishtimani Factory products on NY-PRJ-2026-0032's Store Outs were tagged IQD with USD-sized costs, and
    Store Out cost is booked in the product's cost currency (#94), so the project's USD Actual stayed low. Two causes, found from
    `product_cost_history`: FOUR (FRAME-003, Hole Saw GEN-175, Welding Wire GEN-392, Pipe 4" PVC PLMB-527) were USD until USD-line
    RECEIPTS on 8 to 10 Nov flipped the tag to IQD (the Store In currency bug of #74(d), fixed in `receiptCost.ts` since); THREE
    (Thermal pad FACT-277, Clear Nylon GEN-431, Grinder Cutter GEN-415) were changed by a requisition MARKET PRICE typed in IQD
    (REQ-2026-0125 and REQ-2026-0126, earlier REQ-2026-0025): `recordProductCostChange` writes the new price AND its currency into the
    single `products.standard_cost` / `cost_currency`, and a change of currency is never flagged for approval (no honest way to compare
    magnitudes across currencies), so 21.65 USD became 33,470.90 IQD (exactly 1,546 times) and 57 USD became 85,000 IQD. A label flip
    alone would have made Thermal pad 33,470.90 USD: for those three the cost number had to be chosen with the currency (the user
    took my defaults: 21.65, 57, 0.35 USD; the other candidates were the last IQD purchase converted at 1,546, or 250 IQD = 0.16 USD).
    Four other products on the same Store Outs (Expansion Bolt 150, drinking water 1,750, Cross Plastic 2,000, Square wood 2,150) are
    genuinely IQD and stay IQD: "all the products should be USD" cannot be applied by rule (the user has both kinds, domain.md).
    How it was fixed (2026-11-16, production data, no code): ONE SQL transaction from a file after a `pg_dump` and a rolled-back
    rehearsal, guarded (aborts unless the 7 products still hold exactly the values read, no pending cost change request, exactly the 6
    Factory Main Warehouse rows with the quantities read), which wrote the product cost and USD tag with a `product_cost_history` row each
    (source_type `cost_correction`), a `cost_correction` self-move for each location holding stock (the 9 Nov backfill method: the
    trigger sets the location's cost and label from the move, quantity unchanged, `last_move_at` restored), and an `audit_log` row per
    product and per location with the old values (reversible); re-read on a fresh connection. Then the 14 Store Out and 16 return cost
    rows of NY-PRJ-2026-0032 were split by currency from the corrected tags, also one rehearsed transaction with per-row audit rows
    (`split_cost_row_currency`: old currency and amount, ids of the rows added): USD Actual 6,981.94 to 10,359.00, IQD 10,134,981.61 to
    10,131,604.55, the numbers unchanged per source type, only their labels. The rule for each row: a Store Out by the product cost
    currency of its lines; a return of Store Out lines by the issue line's product; a return of direct-delivery lines by the PO LINE's
    currency (what `createMaterialReturn` does), which relabelled two USD returns (-30.00, -24.30) that had been booked as IQD. The 78
    Store Out rows of the other 10 projects were NOT split: their products may be mis-tagged the same way and need their own review.
    How to spot it: a `product_cost_history` row whose currency differs from the one before it with a magnitude jump of about 1,500
    (`new_cost / old_cost` near the exchange rate); a product whose `standard_cost` is thousands under an IQD tag while its location cost
    is single digits under the same tag; a Store Out line with a USD-sized unit cost under an IQD total. Not guarded in code: nothing stops
    the next IQD market price on a USD product from doing this again (options: refuse or flag a currency change from market pricing, or
    keep a price per currency; a product decision). Related to #43, #67, #74, #94.

97. **A shared component that silently drops an attribute its callers pass, and a form whose "what is missing" list and
    whose refusal are two different pieces of code.** The request: build the new-requisition form (mockup D: purpose
    cards, only the fields that apply, a "before you create it" card) and do the PO pages (progress bar, phone header,
    list). Four things came out of it.
    (a) *`Card` never forwarded `data-tour`.* The onboarding walkthrough (`components/help/tours.ts`) finds its steps with
    `[data-tour="..."]`, and four anchors were put on `<Card data-tour="...">`: the requisition form's details, lines and
    summary cards and the PO form's lines card. TSX accepts any hyphenated attribute on any component, even one whose props
    do not declare it, so there was no error, and `Card` ignored it, so the walkthrough pointed at nothing. Found because the
    test for my new checklist card looked the card up by its anchor and got `null`; `git log -S"data-tour"` on `Card.tsx`
    shows it never forwarded one (`EmployeeForm` works around it with a wrapping `<div data-tour>`). Fix: an optional
    `'data-tour'` prop on `Card` (adds nothing when absent), `ui/__tests__/Card.test.tsx`. How to spot it: a test or tour step
    that cannot find an element you know you rendered; grep `<Card[^>]*data-tour` and `Card\n *data-tour`, and read the
    component for the prop. Any component that takes a `data-*` attribute from callers must declare and forward it.
    (b) *One list drives both the card and the refusal (#24 applied before it could drift).* The form's old checks lived in
    `handleSubmit` (project, destination, order, branch, lines, direct-supply price) and in the two money handlers (expense
    lines, advance amount). The checklist needs the same rules to say "2 of 4 done", and a second copy would drift. Now
    `requirements` in `RequisitionForm.tsx` is the only place: each item has a label, a toast message and `done`; the card
    draws it and `handleSubmit` toasts the message of the first item that is not done, then calls the right handler (their own
    guards were removed, not left as a second copy). The walkthrough (tour mode) has no real project, destination, order or
    branch, so those items are not listed while it runs, as before. Create is never disabled: pressing it names the first
    thing missing. Test: `RequisitionFormChecklist.test.tsx` runs every kind of request and asserts the toast equals the
    message of the first item the card lists; 15 mutations on those rules, all killed.
    (c) *Replacing a `<select>` with cards changes how every existing test finds it.* The purpose was "the first native
    select on the page" in four test files (and the second select was the currency on an advance); with `PurposeCards` (one
    real radio per card, named by its title, described by its line) they use `getByRole('radio', { name })`. The cards are
    three to a row at most (`minmax(max(240px, calc((100% - 24px) / 3)), 1fr)`, so six purposes sit 3 x 2, not 4 + 2), and on
    a phone only the icon and the name are drawn (a word like "Manufacturing" does not fit beside an icon and a tick in half a
    phone, found in a screenshot) with the chosen purpose's description once under the group; every description is still the
    radio's accessible description. Same family as #76 (move the UI, keep the strings): numbered section headings added a bare
    "1" to the page, so a test that counted every "1" on the page (`getAllByText('1')`) had to read the Summary card instead.
    (d) *The PO page.* `PhaseBar` (built for the requisition) now replaces the dot bar on the PO page: `PO_PHASES` groups the
    whole-flow statuses into six phases and `CHILD_PO_PHASES` gives a forked child PO its five statuses as phases, named as the
    statuses are (`po-constants.ts`; `poPhases.test.ts` fails when a status is added and not placed). On a phone: a compact
    header, the status beside the title, the "forked from" link and the priority in a row under it, and Print, Create return,
    View/Create invoice and Delete behind one "⋯" menu with the SAME gates as the desktop buttons (a phone no longer has a bar
    fixed to the bottom with three buttons in it); the summary is two tiles to a row with the total across the first; the
    Next Step panel can be folded away (kept mounted, `display: none`, so nothing typed in it is lost; its toggle sits inside
    the edit-lock `fieldset`, so it is disabled while someone else holds the lock); the lines are the labelled two-up cards
    (`mobileLayout="fields"`). The list is the requisition list's phone treatment (three lines per PO, status and total
    visible, a tap opens the PO, one Filters button, no CSV): 6,213px to 2,867px on the same data. The PO page's
    own internals are NOT redesigned: the Next Step panel is about 2,600 lines of stage forms and every one of them is as it was.
    Traps met. (i) The local gateway on :3000 was older than the web app: the page asks for `PurchaseOrder.fundingAdvances`
    (committed work), the running gateway did not know it, the whole `purchaseOrder` query failed validation and the page said
    "PO not found". One unknown field takes a whole page down; check the Network tab for `GRAPHQL_VALIDATION_FAILED` before
    suspecting the data, and restart the gateway after pulling schema changes (#9, #19). For screenshots only, the harness
    strips that one field from the page's own request. (ii) My script that re-formats one region with prettier cut one line
    too many and dropped the closing `]` of an array; `tsc` caught it at once. Format a region by wrapping it in a function and
    keeping the wrapper's last line out of the slice, then run `tsc` before anything else. (iii) A PO page test without
    `<Route path="/procurement/purchase-orders/:id">` has no `id` and silently skips the vendor-invoice lookup (#84), and
    importing the 8,000-line page inside the first test can exceed the test limit: import it once in `beforeAll`. (iv) The
    shell tests first hung for 70 seconds, not failed: a `waitFor` that clicked a toggle button on every retry; assert after one
    click. (v) The heredoc ate a regex backslash again (#69); the failing script wrote nothing. Not verified in a browser:
    Arabic / right-to-left on the new cards and the PO page, the PO page's Next Step panel at every status, a physical phone.
    Not done: the legacy `PurchaseOrderForm`, the PO returns pages, My Queue on a phone, a lock-aware test of the menu's Delete
    (it is disabled while someone else edits; there is no test that mocks the lock). NUMBERING: this working copy ends at #91
    but the checked-out branch (`fix/cost-screens-one-voice`) already holds #92 to #96, so this entry is #97 to avoid a clash
    when the two meet; the file in the working tree does not contain #92 to #96, so a commit must MERGE them in, not overwrite
    (`git diff HEAD -- docs/claude/playbook.md` shows 215 deletions for that reason).
    Tests: `Card.test.tsx`, `PurposeCards.test.tsx` (18), `RequirementsChecklist.test.tsx` (8),
    `RequisitionFormChecklist.test.tsx` (24), `poPhases.test.ts` (7), `poDetailShell.test.tsx` (27),
    `PurchaseOrdersPagePhone.test.tsx` (15), `OverflowMenu.test.tsx` (15, `disabled` items); the four older form test
    files were changed to drive the cards. Related to #24 (a gate and the list that mirrors it), #75, #76, #88 (the phone pass),
    #84 and #9.
    (e) *A shared dropdown that draws every option freezes on a long list, and it looked like my change.* The user, right
    after the form change: "the Custom item dropdown is glitching and taking a long time to load, on mobile and desktop".
    Measured in a real browser (headless Chrome, `phone-shots/select-perf.mjs`: a real click, a MutationObserver for the
    first option, the `longtask` observer): the product picker drew ALL 6,909 products (the company's own plus the central
    warehouse's, `includeCentralWarehouse`), took 2,133 ms to open with one 1,513 ms freeze, and every mouse move over the
    list took about 270 ms because `onMouseEnter` sets the highlighted row and re-renders every row. The untouched PO form's
    picker gave the same numbers (6,909 options, 2,070 ms, 278 ms per move), so the form change did not cause it; the list
    had simply grown past what an unbounded list can draw (the central warehouse's catalogue was added to it, and every
    product has an Arabic line under it). Do not accept "it started after my change" without measuring the same component
    on a page you did not touch. Fix in the shared `SearchableSelect`: it draws at most `maxVisible` options (default 200),
    searches ALL of them (a hidden option comes up as soon as its name or code is typed), the keyboard works on the drawn
    list, and a line under the list (not at the end of it) says "Showing the first 200 of 6,909. Type to narrow the list."
    Lists of 200 or fewer (employees, branches, projects) are drawn exactly as before. After: 66 ms to the options, 147 ms
    painted, 16 ms per mouse move, longest freeze 66 ms, on a desktop and on a phone. The form also builds its product
    options once per load (`useMemo`), not on every keystroke in any field. Tests: `SearchableSelectLongList.test.tsx`
    (14; 7 mutations, all killed). How to spot it: any dropdown or list fed by a catalogue (products, vendors, accounts)
    that "got slow" as data grew; count the DOM nodes it creates when it opens, and time one mouse move over it.
    Left alone: the picker lists some products twice (AC-006 and AC-007 each appear twice, one from the company and one
    from the central warehouse, which carry the same SKU on purpose or by import); per the domain rule, items are never
    matched across companies by SKU, so that is data to look at, not something to hide here. Other screens that pass a very
    long `options` list to a plain `<select>` (not this component) were not looked at.

98. **A shared dialog that was a dialog only to the eye, and a key that closed more than it was meant to.** The user asked
    "what about the Modal" (the shared `components/ui/Modal.tsx`: 49 files, 91 uses, 48 of those files put inputs in it).
    Probed first, in a throwaway unit test that printed what it does today (and was deleted after), and read in the code:
    (1) no `role="dialog"`, no `aria-modal`, no name, and a close button whose only text is "✕" (read as "multiplication X");
    (2) Esc inside an OPEN dropdown closed the whole modal (measured: gone after one Esc), losing everything typed;
    (3) one Esc closed every stacked modal at once (both outer and inner gone); (4) a click on the dark area closed a
    half-filled form (only 3 of 91 uses opt out); (5) focus went to the panel on open but landed on the page body on close;
    (6) Tab walked out into the page behind; (7) on a phone the grab handle did nothing; (8) the cross was in `textMuted`
    (2.64:1) and the animations ignored `prefers-reduced-motion`; also (9) closing one of two stacked modals unlocked the page
    scroll under the other (one boolean, no count). The user chose: a click on the dark area is ignored once something was typed
    or chosen (Esc, the close button and Cancel still close), and the phone handle gets a real swipe-down-to-close. Fix, props
    unchanged, so no screen was edited: a module-level stack of open modals (Escape belongs to the last only, and not when
    `e.defaultPrevented`, which is how a dropdown or menu inside says "I used this key": `SearchableSelect` now calls
    `preventDefault` and `stopPropagation` when Escape closes its list); `role="dialog"`, `aria-modal`, `aria-labelledby` /
    `aria-describedby` from the title and description (`useId`); a "Close" label (`ui.generic.close`, en and ar) with the drawn
    cross hidden from a screen reader and in `textSecondary`; focus remembered on open and given back on close (also when the
    parent unmounts the modal; skipped when the opener left the page); a Tab trap (wraps at the first and last control; skips a
    disabled or `display:none` control, judged by computed style because jsdom's `offsetParent` is always null); a counted
    scroll lock; the swipe on the handle only (90 px, springs back, ignores an upward pull and a cancelled touch); a
    reduced-motion rule in `themes.css` keyed on `data-modal-panel` / `data-modal-backdrop` with `!important` (the
    animation is inline, #88); and a short bump of the panel (Web Animations, not under reduced motion) when a click on the
    dark area is ignored, so it does not look dead. Traps met. (a) A dropdown's list is a PORTAL: React sends its key and mouse
    events up the REACT tree, so they reach the modal panel's handlers. The Tab trap therefore acts only when
    `document.activeElement` is inside the panel's own DOM (focus in the dropdown's search box is left alone), and "something
    was chosen" cannot be seen as an input event (choosing an option fires none inside the panel), so a mouse press or Enter
    that comes from OUTSIDE the panel's DOM counts as dirty. (b) A synthetic `stopPropagation` in a handler on a portal stops
    the native event before it reaches `document`, where the modal listens. (c) jsdom has no `scrollIntoView`, `matchMedia` or
    `Element.animate`: stub them in the test, and play pointer events as `MouseEvent`s of the pointer type. (d) My first
    "skips folded-away controls" test put the hidden button in the middle, where it can never matter; the mutation that
    removed the rule survived until the hidden and disabled controls were put at the END of the footer, where the trap's
    first/last logic reads them. Test each skip rule at the edge it guards. Not done: `Drawer`, `StageEditDrawer`,
    `SearchPalette` and `HelpDrawer` are separate overlays and have the same gaps (no role, no focus return); a native
    `<select>` open inside a modal and Esc was not tested; dragging the title row (only the handle drags); the phone sheet was
    checked in a unit test, not on a physical phone. Tests: `Modal.test.tsx` (47; 31 mutations, all killed).
    Related to #42 (a popover and its clipping), #79 (a control that hid its real input) and #88.

99. **A two-column page leaves an empty column when one side is conditional, hard-coded light colours break the dark theme,
    and "redesigned" is not the same as "built from the newest controls".** After the PO page shell (#97) the user came
    back three times in one session: "the PO pages still show the old UI on some of the stages" (a Closed PO: the Next
    Step column is not drawn, but its column still was, so the lines sat shoved to the right with 40% of the page empty),
    "this UI is not correct" (my first fix made the Next Step card full width while its form stopped at 960px, so the status
    tag sat at the far right edge, away from a form with empty space beside it), and "the compact strip's colours and size
    don't match the new design" plus "these two also" (the Employee and Advance pickers: a default-height box beside a
    native grey 7px-padded select with a paler, bolder label). Fixes: (a) ONE column: the Next Step card above the tabs only
    while a form is wanted, the lines across the whole width (the old test that pinned a 4:40 flex ratio between the two
    columns was replaced by "one column, the card above the lines, nothing reserves space at Closed"). (b) The stages whose
    only step is "record the delivery" (approved, bought, goods received with nothing recorded: a message and one
    button) have no card: the message and the button are the `StageActionBar` at the bottom, like the requisition's steps;
    the draft-receipt notice stays above the tabs; `hasAnyReceipt` was lifted out of the stage block and the now-dead
    "nothing recorded" branch deleted. (c) The Next Step is a compact strip: a small-caps label, no status tag (the header
    and the progress bar already say it), the funding choice as two `ChipButton`s with Confirm on the same row (a solid
    40px `ActionButton`, under the advance pickers once "Employee advance" opens them), and the card body at 960px only
    for the longer forms. (d) The two pickers use SearchableSelect's `field` look and a native select styled to the same
    40px / 10px corners / `borderField` edge / one label style. (e) The message boxes in the Next Step region were fixed
    light colours (`#f0fdf4`/`#16a34a`/`#166534` green, orange, red trios) that are unreadable on the dark theme, which the
    user's earlier screenshot was in; they are now `successBg`/`successBorder`/`success` and `warning` / `danger`
    tinted by alpha. Traps. (i) I checked my layout in a 1,440px window and the user's window is 1,690px wide: a cap that
    looks fine at one width leaves a stranded element at another; look at the page at the user's width, and never cap a
    body while its header spans the card. (ii) "Match the new design" means the controls, not only the card: before saying
    a screen is done, list every button, select and chip inside it and compare each with what the newest screen uses
    (`ActionButton` solid 40px, `ChipButton`, a `field` box); the shared `Button` primary is a pale tint and a bare
    `<select>` is a grey box. A native select in the same row as a styled one is the giveaway. (iii) `ActionButton` did
    not forward `data-tour` either (the same class as `Card`, #97a); the walkthrough anchor `po-record-receipt-btn` would
    have gone dead when the button was swapped, so the prop was added and tested. (iv) Several messages arrived while I
    worked and each was short; when two readings are possible for a layout, one question with drawn options (a strip, a
    bottom bar, a side column) settled it in a single round. (v) A mutation first survived because the "confirmed receipt"
    test also had a line already received, so either half of the check alone passed; the test now has a confirmed receipt
    and an unreceived line. Not done, by design: the long forms inside the Next Step card (finance review and audit, the
    items-bought checklist, the pricing panels of whole-flow POs) keep their inside look; only the card around them, its
    message boxes and the Payment pending strip were rebuilt. Tests: `poDetailShell.test.tsx` (56, most of them for this
    pass: the bar stages, the card, the strip, the two pickers; 33 mutations on this pass, all killed),
    `poLinesView.test.tsx` (the layout test). Related to #97, #75, #80, #88.

100. **An overlay that rolls its own behaviour keeps every gap the shared one just fixed, and a form's boxes drift into
    three families.** The user: "do the Drawers and the rest of the PO forms", with a screenshot of the new-requisition form:
    the Priority box and the Expected Delivery date drawn in the browser's own grey chrome (a black arrow, a thin pale edge,
    36px) between searchable pickers in the newer style, and the second column starting at a different place on each row.
    (a) *Drawers.* `Drawer` (6 screens), `StageEditDrawer`, `HelpDrawer` and `SearchPalette` each rolled their own overlay: not
    a dialog for a screen reader, no Tab trap, no focus return, a `Drawer` fixed at 460px on a 390px phone. `HelpDrawer` stayed
    mounted off screen while closed, so its buttons were still reachable by Tab and a screen reader, and `AppShell`'s own global
    Escape handler closed Help and Search on ANY Escape, even one meant for a dialog opened on top of them. The Modal's behaviour
    moved into one module, `components/ui/overlay.ts` (`useOverlay`: Escape for the TOP overlay only and not when something inside
    used the key, a counted page lock, focus in and back; `trapTab`; `useDirtyGuard`: a click on the dark area is ignored once
    something was typed or chosen; `nudge`). Modal, `Drawer`, `StageEditDrawer` (rebuilt on `Drawer`), `HelpDrawer` and
    `SearchPalette` all use it, so a dialog opened from a drawer is on top of the stack for Escape. `AppShell` no longer closes
    Help and Search itself, and its "type anywhere opens the search" shortcut now stays out of the way while a modal dialog is
    open (focus sits on the dialog's panel, not in a box, so a letter typed there used to open the search behind it). A closed
    `HelpDrawer` is `aria-hidden` and `visibility: hidden` after its slide (`transition: ... visibility 0s linear .28s`).
    How to spot it: an overlay with its own `addEventListener('keydown')` and a `position: fixed` backdrop (`grep -rn "Escape"`
    across components); Tab from the last control reaching the page behind; a drawer whose `role="dialog"` is in the DOM while
    it is closed. `Drawer` keeps its props and gains `description`, `footer` and `closeOnBackdrop`; the six screens that use it
    were not edited.
    (b) *A save that threw out of the click handler.* `StageEditDrawer.handleSave` was `try { ... } finally { setSaving(false) }`
    with no `catch`: a refused save was an unhandled rejection and the person saw nothing (the class of #85d and #89). Found
    because the new test of a refused save made vitest report an unhandled rejection. It now toasts the server's sentence (REST
    `response.data.error.message`, else the GraphQL error's own message, never axios' "Request failed with status code 500") with
    a translated fallback (`proj.stageEdit.couldNotSave`).
    (c) *The field look.* `Input`, `Select` and `Textarea` take an opt-in `field` prop (the searchable select already had one): 40px,
    10px corners, the readable `borderField` edge, the focus edge turning to the accent and back to the FIELD edge (not the pale
    one), and a native select with the browser arrow hidden and the searchable select's own 12px chevron drawn as a background
    image (on the left in Arabic). One source, `components/ui/fieldStyles.ts` (`fieldControlStyle`, `fieldTextareaStyle`,
    `denseFormStyles`). Applied to every box of the requisition form, the PO form, the receipt form and the return form, and to the
    PO page's Edit PO / Admin correction / receipt-draft forms and the requisition page's edit-request form, which carried three
    copies of one `inputStyle` (7px 10px, 6px corners, canvas fill, hairline edge): now `denseFormStyles` (36px, 8px corners,
    `borderField`, the shared chevron). Details that matter. A raw `<input>` has no focus handler, so the dense styles do NOT set
    `outline: none` (the browser's focus ring stays; the component versions draw the accent edge instead). The old labels were 11px
    uppercase `textMuted` (2.6:1, #75), now 12px/500 `textSecondary`. The flag-reason box on a flagged line and the comment box used
    fixed light colours (`#fff`, `#fca5a5`, `#991b1b`) and were unreadable in the dark theme, now tokens. The store-price,
    market-price and actual-price boxes of the pricing panels use the same boxes (and `field` on the currency pickers beside them).
    Left alone on purpose: the vendor and receiver selects inside the PO summary tiles (large and borderless by design), the admin
    override status select (a danger-bordered control), the funding advance select (already styled in #99), and every `Input` /
    `Select` / `Textarea` of the other ~90 screens (the prop is off by default).
    (d) *Rows that lined up only by accident.* The requisition form's detail rows were flex rows with `flex: 1 1 240px`, `1 1 200px`,
    `1 1 160px`, so the second column started 10 to 30px apart from row to row. Now one grid per row,
    `repeat(auto-fit, minmax(min(100%, 240px), 1fr))`, children `minWidth: 0` (the PO form the same with 210px), one column on a
    phone. How to spot it: a form whose columns "wobble" down the page; any `flex: '1 1 Npx'` with a different N on each row.
    (e) *Harness traps, all found by reading the `Errors` line and not only the pass count.* Vitest exits 1 when there are unhandled
    errors even if every test passes, and `Modal.test.tsx` had been doing that: jsdom has no `setPointerCapture` (the phone-sheet swipe
    tests threw inside the handler, so stub it), and two tests assigned `HTMLElement.prototype.animate` / `window.matchMedia` stubs
    that `vi.restoreAllMocks()` does not remove, so the NEXT test's ignored-click bump read `matchMedia(...)` as undefined (keep the
    originals at module level and put them back in `afterEach`). A hidden dialog has no accessible name in testing-library, so
    `getByRole('dialog', { name, hidden: true })` fails (look it up without the name). jsdom drops a three-value
    `background-position`, so the chevron's side is tested on the style function. A report of "all green" must include the `Errors`
    line and the exit code.
    (f) *A listener re-registered on every render misses the event that caused the render (found in a real browser, not by any
    unit test).* The first version of `useOverlay` registered its Escape listener in an effect that depended on `onClose`, and
    `AppShell` passes `onClose` as a new inline function on every render. On a phone the shell's own Escape handler runs first
    and changes state (it also closes the phone navigation); the synchronous re-render swapped the overlay's listener in the middle
    of that dispatch, and a listener added during a dispatch is NOT called for that event, so the Help drawer, opened from the
    phone menu, ignored Escape (40 Tab presses stayed inside, Escape did nothing; on a desktop nothing re-renders, so the same code
    worked). Moving Help and Search off the shell's global handler would have shipped that as a regression on every phone and
    tablet. Fix: the listener is registered once per opening and calls the NEWEST `onClose` through a ref
    (`components/ui/overlay.ts`). The jsdom test reproduces the mechanism, not the symptom: an earlier listener calls
    `flushSync` to re-render the page during the same Escape (`overlay.test.tsx`; the old code fails 3 of its 5). How to spot it:
    an overlay that "ignores Escape" only where some other handler also reacts to the key; any `addEventListener` inside an effect
    whose deps include a callback prop. Check overlays in a real browser at a phone width, with another handler for the same key.
    (g) *`StageEditDrawer` is unreachable.* `'stages'` is not in the project page's `ALL_TABS` and nothing calls
    `setTab('stages')`, so the Stages tab block of `ProjectDetail` (its Add Stage button, the stage list, the only callers of
    `StageEditDrawer`) cannot be shown; the drawer was rebuilt and unit-tested but could not be opened in a browser. NOT removed
    (not asked, and someone may mean to bring the tab back); remove it or restore the tab on the user's word. Grep the callers of a
    component AND how its trigger state is set before spending time on its look (#12).
    (h) *A translation called without the value it interpolates prints the raw placeholder.* The notifications drawer's "unread"
    section heading was `t('shell.notifDrawer.unread')`, a `{{count}} unread` string, called with no `count`, so the page showed
    `{{COUNT}} UNREAD` above a badge that already had the number (it is in the user's own screenshot of the drawer). It is now its own
    string, `unreadSection` ("Unread"), in both languages; the test fails on any `{{` in the drawer's text. How to spot it: a
    translation key with `{{x}}` called with no options; a label on screen with braces in it.
    Not done: `NotificationsDrawer` (a `Drawer` user) was not checked beyond its heading and its title alignment; the forms outside procurement still
    have the plain boxes (add `field` where they are touched; the vendor form was done with the PO forms); `Dropdown`, `ColumnsMenu` and `Tooltip` popovers were not
    checked; Arabic / right-to-left of the drawers and the chevron side, the dark theme of the new boxes, and a physical phone were
    not looked at in a browser (a real browser WAS used for the desktop requisition form, the Help, notifications and search overlays at
    a desktop and a phone width, Tab and Escape).
    Tests: `overlay.test.tsx` (5), `Drawer.test.tsx` (29), `HelpDrawer.test.tsx` (14), `SearchPalette.test.tsx` (11),
    `StageEditDrawer.test.tsx` (18), `NotificationsDrawer.test.tsx` (4), `fieldControls.test.tsx` (23),
    `RequisitionFormFieldLook.test.tsx` (8), `VendorFormFieldLook.test.tsx` (2), the "Edit PO form: its boxes are in the shared
    field look" block in `poLineCurrencyPage.test.tsx` (5), and `Modal.test.tsx` (47, now exit 0). Mutation-checked: 68, all killed
    except one equivalent mutant (Tab trapped for focus outside the panel: with focus outside, the first/last test can never match,
    so nothing observable changes); three survived at first and each named a weak test (a "does not treat other keys as Tab" test
    that never focused the box, so the early return answered; a save button never checked while saving; the equivalent one).
    Related to #98 (the Modal), #97, #99, #75, #85d, #12.

101. **A restyled control whose OPEN state the browser draws, and a "done" report that left the same old thing in many
    places.** After #100 the user sent a screenshot of the Priority box on the New Requisition form: the closed box was in
    the field look, the list under it was the browser's own grey Windows popup, and they wrote "you did an amazing job with
    some but left some other same as they were". An earlier screenshot said the same about the searchable picker's list
    ("the dropdowns itself still is the old"). The `field` prop of #100 reshaped the CLOSED box only. A `<select>` opens a
    popup that inline styles cannot reach at all, and the searchable select's list was a hand-drawn panel that still used
    `#ffffff`, `#1a1a2e`, an indigo that is not the accent, 8px corners against the 10px boxes, no tick on the chosen row,
    a physical `text-align: left` on the Arabic line and no focus ring or focus return. How to spot it: for every control,
    look at its OPEN state and its keyboard state, not only the resting one; count every place a pattern lives before
    saying "done" (`grep -c '<select'` found 113 raw selects and 54 `<Select>` boxes with `<option>` children, none of them
    reached by the first pass).
    What was done (all local, uncommitted):
    (a) *One menu look.* `components/ui/menuStyles.ts` (`menuPanelStyle`, `menuItemStyle`, `menuSeparatorStyle`,
    `menuFocusRing`): a 12px card on `bgSurface` with the `borderStrong` edge, rows that are 8px pills (concentric
    corners), the accent tint under the pointer or keyboard, a stronger tint plus the solid accent text (the pale accent is
    4.19:1 on its own tint) plus a TICK on the chosen row (not colour alone), 40px rows and 44px on a phone, a danger row
    that tints red. The searchable select's list, the Columns menu and the "⋯" menu all use it; the entrance animation is
    `fnc-menu-in` in `themes.css`, off under reduced motion.
    (b) *The searchable select.* The value `''` row ("Select branch...", "Custom item") is "no choice" and is never drawn
    as chosen (the old list drew it as a selected blue italic row, which is what the user's first screenshot showed); the
    list opens on the chosen row; `role=button` + `aria-haspopup=listbox` on the field, `listbox` / `option` /
    `aria-selected` / `aria-activedescendant` in the list; focus goes back to the field on select, Escape and Tab (the list
    is a portal, so focus was simply lost before); the field has a keyboard-only focus ring; scrolling the LIST no longer
    re-places it and re-draws up to 200 rows on every wheel tick; the highlighted row is kept in view by measuring the
    list's own scroll box, not `scrollIntoView` (which also scrolls the page, and does not exist in jsdom: using it made
    two `MyAdvanceModal` tests throw as soon as the list opened on a chosen row); the Arabic line is a block that follows
    the page's direction with only the text `dir="rtl"` (#80), and an English name is a `<bdi>` so `PVC pipe 1.5"` does
    not put its closing quote on the wrong side in an Arabic row.
    (c) *Native selects.* Chrome and Edge 135+ can draw a select's popup from CSS (`appearance: base-select`,
    `::picker(select)`, `option:checked::checkmark`). One `@supports (appearance: base-select)` block in `themes.css`
    gives EVERY `<select>` (all 167) the same menu look with no markup change and no test rewrite, reading the theme through
    CSS variables (`ThemeContext.applyTokens` now also publishes `--border-field`, `--accent-solid`, `--accent-solid-hover`,
    `--accent-solid-text`). It needs `!important` for `appearance`, `background-image` (the field look draws its own chevron
    as an inline background) and `padding-inline-end` (36px of room for that chevron); the chevron is the select's own
    `::picker-icon`. A multiple select is left alone. Browsers without it (Safari, Firefox) keep their own popup and the
    inline chevron, and a phone keeps its own picker. NOT covered: the calendar of a native `<input type="date">`, which no
    CSS can restyle (the date boxes still open the browser's calendar; the `DatePicker` component is the replacement, used
    on two pages). A first version of the block shipped for a few minutes with the CLOSED box broken (the user's next
    screenshot: the label stuck to the top of the 40px box and the chevron right beside it): a customizable select lays its
    content out itself, so the rule must say `display: inline-flex; align-items: center; justify-content: space-between`,
    and the browser's own outline on the focused row doubled the chosen row's edge (`outline: none`; the tint shows focus).
    Check BOTH states (closed and open) of a restyled control in a real browser before reporting it.
    (d) *Other popovers.* `DatePicker` was rebuilt (a portal so a card cannot clip it, the solid accent for the chosen day,
    today outlined, days outside min / max dimmed and disabled, a Today button, Escape, labelled month arrows that swap in
    Arabic; it read `"2026-12-01"` through `new Date(...)`, which is midnight UTC and so November in a negative offset, and
    now reads the numbers). `OverflowMenu` moved to a portal (found in a browser: inside a `Card` it was clipped, #42) and
    has hover and focus states it never had. `NotificationItem` was a `div` with an `onClick`: a keyboard user could not open
    a notification at all (now `role=button`, tabbable, Enter and Space), and its times were hard-coded English in the Arabic
    UI (`shell.notifDrawer.justNow` ... `daysAgo`). The notifications drawer's buttons are `ActionButton`s.
    (e) *The PO pages.* The 46 shared `Button`s on the PO page (whose primary is a pale tint) and the ones on the receipt,
    PO, return and edit-request forms are `ActionButton`s (primary to solid, secondary to outline); the fixed `#2563EB` and
    `#16A34A` brand constants, `PRIMARY_CTA_STYLE` and about 100 literal hex colours (light pink and green boxes, bright red
    text, unreadable in the dark theme) became theme tokens by role (danger, success, warning, info and their backgrounds
    and borders; a codemod keyed on the hex maps each one to the token of the same ROLE, turns `'1px solid #fecaca'` into a
    template string, and `tsc` then finds the module-level uses that have no `theme`). A white tick on a coloured fill
    became the theme's pale tint (white on the dark theme's light green is 1.7:1). The PO print dialog and the comments
    dialog (both hand-rolled overlays with no Escape, focus trap or dialog role) are the shared `Modal`; `LineCommentsModal`
    (the requisition twin) is too.
    (f) *The field look everywhere.* `field` was added by script to every LABELLED `Input` / `Select` / `Textarea` /
    `SearchableSelect` / `DatePicker` outside filter bars (about 345 tags in ~90 files): a control with no `label` is a
    filter or a table cell and stays compact. `lib/__tests__/formLookCoverage.test.ts` reads the source and fails for a
    labelled control without `field` (filter bars are an explicit list, itself checked) and for a fixed hex, brand constant
    or shared `Button` in the PO files.
    Still the OLD look (not done): other hand-rolled overlays with no Escape or focus trap (the `RequisitionDetail` print
    dialog, `StoreInDetail`, `StoreOutDetail`, `POReturnDetail`, the photo viewer on the PO page, and the `position: fixed`
    dialogs of about twenty finance pages); the shared `Dropdown` (no caller anywhere); raw `<button>`s that are toggles or
    links; the native calendar of `type="date"`; the INSIDE arrangement of the PO Next Step forms (their boxes, buttons and
    colours moved, the layout did not); hard-coded hex elsewhere in the app (`InvoiceBuilder`, the category icons of
    `NotificationItem`, many pages).
    Traps met. (1) `Select` with a placeholder prepends `{ value: '', label: placeholder }`, which is the "Select branch..."
    row. (2) `role="button"` on the picker's field made its accessible name collide with a vendor chip of the same name in
    `ItemsBoughtPage` (`getByRole('button', { name })` found two): select the pressed one. (3) A heredoc and `node -e` ate
    regex backslashes or refused to parse three more times (#69): write scripts and long text with the file tool. (4) I
    could not log in to the dev app (the password is deliberately never written down), so the popovers were checked in a
    STANDALONE page: esbuild bundles the real components, headless Chrome opens each one (`scratchpad/menus/`: `harness.tsx`,
    `build.mjs`, `shoot.mjs`; theme and language come from localStorage; the base-select popup is a top-layer element, so a
    screenshot shows it). A page that renders the real component with no login is a good way to see a popover when the app
    needs credentials. (5) A mutation run edits the real source files: do not build the harness or edit those files while
    it runs (a build in the middle could bundle a deliberately broken file).
    Tests: `menuStyles.test.ts`, `SearchableSelectMenu.test.tsx`, `DatePicker.test.tsx`, `NotificationItem.test.tsx`,
    `LineCommentsModal.test.tsx`, `theme/__tests__/nativeSelectPopup.test.tsx` (pins the CSS block and that every variable it
    reads is set by the theme provider), `formLookCoverage.test.ts`, more cases in `ColumnsMenu.test.tsx`,
    `OverflowMenu.test.tsx` and `poDetailShell.test.tsx` (the print dialog is a named modal; the stage button is the theme
    accent in both themes). Related to #100, #98, #80, #75, #42, #25.

102. **A receipt form that asked for the same facts in three places, and one rule for "what is still missing".** The Record Goods
    Receipt page (`pages/procurement/receipts/ReceiptForm.tsx`) was redone in the newer look: numbered cards (details, what arrived,
    proof of delivery), a sticky summary with a checklist, and a bottom bar with Cancel and the one main action. The page's old
    refusals were scattered through `handleSubmit`; now `lib/receiptLines.ts` holds ONE list, `receiptRequirements` (receiver, items,
    vendor receipt, materials photo; the admin override counts both photos as done), and the checklist card, the bar's status line and
    the submit refusal all read it, so a card cannot say "ready" while the button refuses (same family as #24 and #97b). A line with
    nothing left to receive can no longer be ticked (it used to be tickable and then refused at submit). Traps met: (a) the lines
    table was wider than its card, so "Receive now" sat behind a horizontal scrollbar (#40 again): the from-stock column became a
    sub-line of the item, the tick column's header is hidden from sight (a screen reader still hears it) and the Received header is
    shorter; (b) the shared `Checkbox` gained `ariaLabel` and a `large` size for a phone tap target, with the unticked border left as
    `borderInput` because its own test pins it; (c) `getByRole('button')` found two buttons after a `role="button"` picker was added,
    so tests select the pressed one. Real browser: Store In and jobsite destinations, desktop, phone, dark theme and Arabic, with the
    dev login typed on the command line only, never written to a file. Mutation-checked: 46 mutations, all killed. Not exercised: a
    real submit of a receipt (it writes to the dev database). Tests: `lib/__tests__/receiptLines.test.ts`,
    `receipts/__tests__/ReceiptFormLayout.test.tsx` (46), `ReceiptProofTile.test.tsx`. Related to #40, #76, #97.

103. **The PO page at Goods received, Finance review and every tab, and a picture window for the auditor.** Sessions of "the page
    still looks old" came back to four causes, all fixed here.
    (a) *Two meanings of "received" on one page (#41, now fixed).* `lib/poLineCoverage.ts` answers "how much of this line has arrived"
    (received plus what stock covers, `arrived` uncapped so an over-receipt still reads 6/4, `covered` capped for the bar), and one
    component, `LineCoverageCell`, draws it in the Lines table's Received column and in the Finance audit, so a line covered from stock
    reads 5/5 in both (it used to read 0/n in the table and 100 % in the panel). The Goods received "Next Step" card (a coverage list per
    line) is gone: its job is the Lines table plus a bar.
    (b) *A step that is a message and a button is a bar, and a bar is outside the card's `<fieldset disabled={lock.lockedByOther}>`.*
    Goods received (something recorded) and Finance review are `StageActionBar`s. The old Next Step card hard-blocked every control
    while someone else held the edit lock by sitting inside one `fieldset`; a bar does not, so each button carries `disabled={lock.lockedByOther}`
    itself (tested and mutation-checked for each). Who sees what did not change: Send to Finance Audit is for whoever saw it before; the
    audit controls are for system-level users and the finance team (`callerIsFinanceTeam`); everyone else at Finance review gets a bar that
    only explains and no buttons (before, an empty "Next Step" card).
    (c) *The Actions popover used `window.prompt` for the cancel reason, and cancelled the PO whichever button was pressed in the
    prompt.* `const reason = window.prompt(...) ?? ''` then `cancelPO(...)` ran even on Cancel. Actions is now a button that opens the
    shared `Modal` (Escape, focus trap, a real reason box, Cancel PO as an explicit danger button), with the same gates: every viewer until
    the PO is cancelled or deleted, system-level always; the admin status override only for system-level. On a phone it is an item in the ⋯
    menu. The override list is the same 20 statuses.
    (d) *The audit lives in the Lines card, not beside it (the user's call: "merge Finance Audit with Purchase Order Lines").* A first
    version drew a second card with its own table; it repeated Item, quantity and prices. Now, while the order is at Finance review and
    the viewer may audit: the Lines table gets a Check column (OK / Flag, `aria-pressed`, named for the line), the Actual price column is on
    by default with "▲ +10.0% vs PO" (red) or "▼ -10.0% vs PO" (green) under it, a warning when the buyer has not recorded a price, short /
    over under Received, a tint for checked lines, the flag-reason box under the line, and a progress bar in the card header. The Check column
    is not in the Columns menu (it cannot be hidden while there is an audit, #76a). `lib/poAudit.ts` is the one rule: `auditProgress` feeds
    the header, the bar's badge and the Pass Audit label (pending is named before flagged, because that is what blocks first), and
    `auditPrices` the variance. Pass Audit stays disabled until nothing is flagged or pending, as before; an order with no lines can be passed,
    as before. The mutations (`setPOLineAuditStatus`, `passPOAudit`, `failPOAudit`) and their variables are unchanged.
    (e) *"Finance has to flip between the Receipts tab and the Lines tab to read a receipt photo and then find the line again."* Solution
    (the user's idea, after three layouts were sketched): the receipts and photos open in a window of their own that can be dragged to a
    second screen. `PoPhotoViewer` (`components/procurement`) shows every picture of the order grouped (buyer receipts, vendor receipt,
    materials, delivery photos, other files), with zoom (wheel, + and -, double click), drag, rotate (receipt photos are often sideways), the
    arrow keys (swapped in Arabic) and a PDF in a frame. It needs no backend change: the receipts' `photos` plus `entityAttachments` and
    `fileDownloadUrl` for the attached files; a cancelled receipt's pictures are left out; signed links are asked for again when the window
    is clicked back into after ten minutes (a window left on a second screen for an hour holds expired links). Two ways to open it:
    a pop-up window (`lib/poPhotoViewer.ts`, route `/viewer/purchase-orders/:id/photos` outside the app shell, position and size remembered
    per browser in `localStorage`, an open window is focused rather than reloaded, a phone gets a tab) and, where the browser has it, a
    floating Document Picture-in-Picture window. The second exists because the first cannot be made plain: **a pop-up always shows the
    browser's title bar and address bar and a page cannot hide them** (the user asked to remove "the edges marked in yellow"); the
    picture-in-picture window has only a thin title bar, floats above other windows and can be dragged to any screen. It is a portal of
    the PO page (`hooks/usePhotoPip.ts`, `components/procurement/PhotoPipPortal.tsx`, styles and root attributes copied by
    `lib/photoPip.ts`), so language, theme and data connection are the page's own, it follows the PO shown, and it closes with the page
    (a picture-in-picture window cannot outlive the page that opened it, so leaving the PO closes it; the pop-up survives). Buttons: in the
    Lines card header while auditing (for whoever audits) and at the top of the Receipts tab. Verified in a visible Chrome (headless cannot
    open one): the window opens on a real click, the viewer renders in it with the app's styles and the receipt photo fits. NOT verified:
    the title bar of the window in Edge, a physical second monitor, Arabic and phone in the viewer.
    Traps met. (1) *An effect keyed on a flag that does not mean "the element exists".* The viewer measured its picture area in an effect
    that depended on `!!selected`; the area is drawn only after the order's data arrives, and the attachments can arrive first, so the
    effect ran while the area was not mounted and never again: the first photo showed at its native 3024 x 4032 instead of fitted (found in
    the first real-browser screenshot, invisible to every unit test). Keep the element in state (`ref={setEl}`) and key the effect on it.
    (2) *A mocked hook that returns a new object every render hangs a test instead of failing it* (#60.3, #72i): `useApolloClient` mocked as
    `() => ({ query })` re-ran the page's fetch effect for ever, and vitest sat for 400 s; mock one stable object. (3) `vi.restoreAllMocks()`
    in an `afterEach` empties every `vi.fn().mockResolvedValue(...)` of the file, so the NEXT test throws "Cannot read properties of
    undefined (reading 'then')" from inside the component (twice; restore only the spies you made). (4) jest-dom refuses an element of a
    document with no window (`document.implementation.createHTMLDocument`): read the attribute directly. (5) jsdom has no `PointerEvent`:
    play pointer events as `MouseEvent`s of the pointer type, and stub `setPointerCapture`. (6) A shell one-liner with backticks inside
    double quotes truncated `graphql/procurement.ts` while appending a query (the file ended at `= gql`); use the edit tool for code with
    template literals (#69), and `git diff --stat` after any scripted append. (7) `eslint --fix` re-wraps long ternaries, so a mutation
    pattern written before the fix stops matching (the runner says "PATTERN MATCHED 0 TIMES", which is not a result): re-read the formatted
    lines before mutating. (8) A test for "no card, one instruction" has to look for the text ONCE on the whole page, not inside a card.
    Lines cards on a phone (asked for after seeing the PO beside the requisition): the PO's item cell is the requisition's (name, Arabic
    name under it, SKU; the catalog name only when the description was edited to say something else, it used to be printed twice), the
    fields follow the column order (Qty first, Total, Received and Notes last: the PO had `mobilePriority` numbers that put Notes and
    Total on top), and the cards have a gap because the page's `getRowStyle` no longer paints over them. Root cause of "no space between
    the rows": `getRowStyle` returned `background: 'transparent'`, a 1px bottom border and a 3px transparent left edge for EVERY row, which
    is right for a `<tr>` and wipes out a phone card's fill and edge, so the Table's 8px gap between cards was between two invisible boxes.
    A style function shared by the desktop row and the phone card must say when it has nothing to add (`{}`). The Lines card around the
    cards is only a heading on a phone (no second border). The SKU needed no backend change: the PO line builder already returned it and
    the page's query had never asked (`sku` added to the lifecycle query, its generated type and `POLine`). Tests: the two "Lines" blocks
    at the end of `poGoodsReceivedPage.test.tsx`; 8 mutations killed.
    The other tabs. Receipts: location and receiver as a definition list, a Confirmed badge, secondary text in the readable grey (#75).
    Returns: each card is a keyboard link (`role="link"`, Enter and Space, a focus ring), the raw status goes through `enumLabel` (new
    `enum.credited`). Approval Log: the shared `ActivityTimeline` (now taking `actionLabel` and `actionTone`; the PO's words and colours are
    `getPOLogActionLabel` / `getPOLogActionTone` in `lib/po-constants.ts`, decided from the action NAME, #25a), a composer with the shared
    textarea, notes as quotes. Edit requests: Remove / Restore are real buttons, the form and the history no longer touch each other.
    Comments dialog: the flag choice is the shared `ChipButton`, left edges are logical. Everywhere: translucent `rgba(...)` literals that
    only suited the light theme are theme tokens with an alpha suffix, figures use tabular digits instead of a monospace face, the Arabic
    name under an item follows the page's direction (#80). Shared pieces gained opt-in options only: `TabBar readable` (inactive tabs in the
    readable grey, active in the solid accent, a keyboard ring; used by the PO and requisition pages), `Textarea autoFocus`,
    `Checkbox ariaLabel` / `large`, `ActivityTimeline` label and tone functions.
    Tests: `poGoodsReceivedPage.test.tsx` (42), `poFinanceAuditPage.test.tsx` (37), `PoPhotoViewerPage.test.tsx` (37), `poLineCoverage`,
    `poAudit`, `poPhotoViewer`, `photoPip`, `usePhotoPip`, `OpenPhotosButton` and `TabBar` tests, and the older shell and lines suites updated
    where they pinned the old layout (the phone menu now lists Actions; Goods received has a bar, not a card). Full web suite: 185 files,
    2,835 tests, tsc and the new files' lint clean. Mutation-checked: 112 mutations on this work, all killed (receipt page: 46 of 46).
    Two lessons from the run. (a) *A mutation run edits the files the dev server is serving*, so the user's open browser would have shown
    deliberately broken code; the first attempt was stopped, and a kill in the middle left `PurchaseOrderDetail.tsx` mutated (found by
    comparing every target with a backup copy taken first, then restored). Run mutations in a copy of the app (`src` copied, `node_modules`
    junctioned, `node node_modules/vitest/vitest.mjs run`, never pnpm there) and keep backups either way. Also never kill the runner by a
    command-line pattern that matches your own waiting shell. (b) One survivor was a real missing test (a price difference of 0.001 % must
    not be reported), the other printed `Tests no tests`, a transient collection failure that was killed on a clean rerun (#17): rerun a
    "no tests" result alone before reading it as a survivor. Related to #24, #40, #41, #42, #60, #75, #76, #80, #97, #98, #100, #101.

104. **A list kit four screens share, two angle quotes the browser already mirrors, and a floating list inside a scrolling
    panel.** The request: "now lets redo these two pages" (Purchase Orders and Requisitions lists), and the user chose all
    four areas: summary tiles, table rows, filters and search, page header and actions.
    (a) *What changed, and who else gets it.* `components/procurement/ListKit.tsx` is the kit of four screens (the PO list,
    the Requisitions list, My Queue and Cost Change Approvals), so the restyle reaches all four; the user was told, and the
    two other screens were NOT looked at (no login, see (d)). New or rebuilt pieces: calm KPI tiles (a filter tile says
    whether it is on with `aria-pressed`; a tile that navigates does not), `SearchBox`, `PillSelect` (what it filters, then
    what it is set to), `MoreFilters` (a named dialog, Escape returns the focus), `FilterChips` (EVERY applied filter is a
    chip that can be taken off, including the ones no visible box shows: a tile's quick filter, "only mine"), `EmptyState`
    with a way out, `PriorityTag`, `PersonCell` (a soft tint with a dark letter, #75), `StageMini`, `RowMenu` (a real menu:
    arrows, Home, End, Escape, Tab, `menuitem`), `Pagination` (a landmark, `aria-current`), `SelectionBar` (a region).
    Shared components gained OPT-IN options only: `Table readable` (headings in the readable grey, a row that opens something
    is a keyboard stop with Enter, Space and a keyboard-only ring), `Checkbox indeterminate` (the select-all box says "some"),
    `FilterPresets inline`. `FilterPresets` is used by 12 pages and got a polish that changes them all: readable greys, the
    readable edge, the menu card, a solid Save button (white on the pale accent was 4.19:1), and the name box lost an
    `outline: none` that left it with no focus indicator (#100).
    (b) *`‹` and `›` are mirrored by the browser in an RTL page, so swapping them in code flips them back.* Playbook #25 said
    "directional glyphs (`‹ ›`, arrows, chevrons) don't mirror by themselves: swap them with `useIsRtl()`". For arrows and
    triangles that is true; for the angle quotes it is wrong (they are Bidi_Mirrored characters, like brackets). Found in a
    ZOOMED capture of the Arabic pager, not by any test: Previous, at the page-1 end, pointed AWAY from page 1 and Next
    pointed the wrong way too. HEAD had the same swap, and so did three more places: `AttendanceCalendar` (older code),
    `DatePicker` (#101, mine) and `PoPhotoViewer` (#103, mine), both copied from #25. The `DatePicker` test even pinned the
    double flip as correct. All four now draw the same two characters in every language; #25 is corrected. jsdom does not
    mirror, so the tests pin the SOURCE characters in both languages (undoing the fix fails them). How to spot it: in the Arabic
    UI, a Previous / Next arrow that points away from the thing it moves toward; grep `rtl ? '›'` across `apps/web/src`. The
    attendance calendar's two month buttons also have no accessible name (they hold only the glyph): found, not changed.
    (c) *A popover inside a scrolling panel is cut off at the panel's edge (#42 again).* `FilterPresets` sits inside the
    More Filters panel (`overflow-y: auto`, `max-height: 70vh`); its floating list lost the Save row at the panel edge and
    overlapped the next field (found in a screenshot, not by a test). The other 10 pages that use it put it in an open
    toolbar, so a portal everywhere was not needed, and for this spot it would have fought the panel's own outside-press
    handler (the panel closes on a press outside its box, and a portal is outside it). Fix: the opt-in `inline` prop opens the
    list in the flow of the panel, under the button; the two lists pass it. Each list has a test that the list is not
    `position: absolute` in the panel.
    (d) *Verification without a login.* The dev password is deliberately never written down, so this pass could not open the
    real pages. A login-free harness (`scratchpad/lists`: esbuild bundles the REAL kit pieces and the real `Table readable`
    with fake rows laid out like the page, headless Chrome with the theme and language in localStorage) gave desktop light, dark,
    Arabic, phone light and phone dark Arabic, the open More Filters panel, the row menu, the presets, the keyboard ring and the
    empty state, plus a 3x zoom of the pager. NOT verified: the two real pages with real data on a phone, in the dark theme and in
    Arabic; My Queue and Cost Change Approvals; the phone search placeholder is cut ("Search PO, vendor, p...") in both languages.
    (e) *Lint on a legacy file without `--fix` (#37).* The pages already carried ~110 prettier findings each, and 48 of them sat
    on lines I wrote (the chip arrays). ESLint's own fix ranges can be applied selectively: run ESLint with `-f json`, keep only
    the messages whose line is inside a `git diff -U0` hunk, apply their `fix.range` replacements from the end of the file
    backwards, repeat until none are left (`scratchpad/fix-in-hunks.mjs`). Findings in my hunks went 48 to 0, and each file's total
    fell by exactly the number fixed (107 to 84, 111 to 88), so nothing else was touched. For the NEW test files use
    `--fix --fix-type layout` only: the `non-nullable-type-assertion-style` autofix turns `x as HTMLElement` into a forbidden `!`
    (#52, #85); use a helper that throws (`must`). A block appended to a CRLF file with a heredoc is LF (#88).
    (f) *Mutation check: 68 mutations, all killed in the end.* One survived first and named a weak test: "the picture is hidden from
    a screen reader" passed with the attribute removed, because the `Icon` svg hides itself, so `querySelector('[aria-hidden]')`
    found it anyway; the test now takes the picture's own circle. A pattern that matched twice and one whose text had changed in a
    refactor are "not a result", fixed by taking a unique neighbouring line. The session ended in the middle of the run and left the
    scratch copy's `ListKit.tsx` mutated: compare the working tree with the backups by hash (it was untouched), resync the copy,
    re-run only what had not finished. Never read a half-finished run as a pass.
    (g) *Small traps.* jsdom keeps a `boxShadow` set from JavaScript as the hex string you wrote (not `rgb(...)`), so compare with the
    token; the pager's nav is named "Pages" in English (`common.pagination`), not "Pagination"; a stray `python -` in a command waits
    on stdin for ever (stop the task); after the select-all box was made "some", a test that clicked `getAllByRole('checkbox')[0]`
    would hit it, so name the boxes (`Select all`, `Select PO-...`).
    Tests: `components/procurement/__tests__/ListKitPieces.test.tsx` (46: chips, empty state, tag, pill, More Filters, row menu, pager,
    person and stage cells, selection bar), `ListKitPhone.test.tsx`, `components/ui/__tests__/FilterPresets.test.tsx` (15),
    `AttendanceCalendar.test.tsx` (3), the "readable" block in `Table.test.tsx` (7) and the "indeterminate" block in `Checkbox.test.tsx`
    (6), `pages/procurement/__tests__/PurchaseOrdersPageList.test.tsx` (11) and `requisitions/__tests__/RequisitionsPageList.test.tsx`
    (10: chips and their removal, clear all, empty state with a way out, priority tag, select-all "some", presets kept in the panel),
    the arrow tests in `DatePicker.test.tsx` and `PoPhotoViewerPage.test.tsx`. Related to #25 (corrected), #37, #40, #42, #75, #88, #100,
    #101, #103.

105. **A pick list fed by an unfiltered query of something that has a type, and a project that was never charged because
    the goods went into the system's "used up" bucket.** The reconciliation of NY-PRJ-2026-0032 (Mr. Rizgar's House)
    against a colleague's sheet ended on one gap that no screen could explain: USD 3,330.65 and IQD 79,950 of goods on the
    project's purchase orders that were received, and never cost. The project's inventory-destination POs
    (NY-PO-2026-0032, 0033, 0040, 0041) had been received into the location **Virtual Consumption**. Every company has two
    SYSTEM locations, `virtual_in` ("Virtual Receipts") and `virtual_out` ("Virtual Consumption"): a receipt moves stock
    from Virtual Receipts into a real place, a Store Out moves it from a real place into Virtual Consumption, and stock
    "in" Virtual Consumption is by definition used up. A receipt booked into it therefore moved the goods from the one
    virtual place to the other: they never became stock, no Store Out could ever issue them, and a project PO delivered to
    inventory costs the project nothing until a Store Out (#65), so nothing ever reached the project's cost. Nothing
    errored: the location exists, is active, and the move is a valid ledger entry.
    Three faults, one symptom. (a) The Record Receipt form listed every active location (`stockLocations(isActive: true)`),
    virtual ones included. (b) `recordReceipt` and `confirmReceipt` took whatever location id arrived and wrote it (the
    admin correction's `warehouse_location_id` too). (c) `confirmReceipt`, given no location, fell back to the company's
    warehouse and, failing that, to "any active location", which could be a virtual one. On production: 13 confirmed
    receipts system-wide (10 in October, 3 in November): this project's four POs, and 8 on stock POs (Nishtimani Factory
    5 POs, IQD 1,170,000 and USD 37,223; Al Watanyia 2 POs, IQD 1,143,500; Yakam 1 PO, IQD 28,000), which were NOT touched.
    Looked at afterwards (read-only, 2026-11-18, the user asked for "any of the same cases"): there is no other project PO in this
    situation (this project's four POs are the only ones; the three live ones are charged, NY-PO-2026-0040 is cancelled and was
    left uncharged on the user's word). The 8 stock-PO receipts are services and consumables catalogued as raw materials in the
    Logistics and Kitchen stores (labour, security guards, a municipal fee, a crane rental, fuel, groceries; only 7 units of concrete
    and 14 oranges are materials, both used up), so moving them into a real location would invent stock nobody holds: they are left
    as booked. Receiving into Virtual Consumption was the exception, not the practice (44 of about 760 receipt lines in the last 90
    days, against 645 into the default warehouse), so refusing it removes a way of saying "used up on receipt", which now means
    receiving into the warehouse and issuing it. Same family, NOT traced: 5 cancelled POs still hold a confirmed receipt
    (NF-PO-2026-0108, 0117, 0126 in the default warehouse, PO-2026-0002 legacy, and 0040), and four of them have no cancel entry
    in the PO log, so some cancel path logs nothing and reverses no receipt.
    How to spot it: a purchase order that is closed and fully received whose goods are on no stock balance and on no cost
    row; `SELECT ... FROM po_receipts r JOIN stock_locations sl ON sl.id = r.location_id WHERE sl.type IN
    ('virtual_in','virtual_out')`; a pick list built from an unfiltered list of rows that carry a `type` or `is_*` flag
    (same family as #91, where the GL account picker offered header accounts): for every select, ask what each row TYPE of
    the list means and whether the action behind it can accept it.
    Fix (no migration): ONE rule per side. Server: `services/gateway/src/lib/receivingLocation.ts`
    (`assertReceivableLocation`: an unknown id and any virtual type are refused with a sentence that names the location),
    called by `recordReceipt`, by `confirmReceipt` for old drafts that already name a virtual location, and by the admin
    correction when it moves a receipt; the no-location fallback now skips virtual locations (the company's warehouse, else
    the first real active location by name, else the existing "No active stock location is configured" refusal). Web:
    `apps/web/src/lib/receivingLocations.ts` (`receivableLocations`; `receivableLocationsKeeping` for the admin
    correction, which still shows the location a receipt already sits in so the box tells the truth); the receipt form and
    the PO page's admin-correction select use them. The rule is the location TYPE, never its name (a warehouse called
    "Virtual stock room" is a real place, tested). Left alone on purpose: `completeStoreInLineForResolvedProduct` (it
    finishes historic receipts, which may already sit in a virtual location); the PO line's "source location" select on
    the PO page (not a receiving location); and the location lookup is not scoped to the PO's company (a real location of
    another company passes the type check; reported, not changed).
    The data: the project was charged by one audited SQL file, after a manual `pg_dump`
    (`manual_pre_charge_virtual_receipts_ny0032_202611180902`) and a rehearsal with ROLLBACK: 11 `po_direct_delivery` cost
    rows, one per received line of POs 0032 (2), 0033 (3) and 0041 (6), amount `ROUND(qty_received * unit_price, 4)` in the
    LINE's currency (#65b), dated the last confirmed receipt, plus 11 `audit_log` rows (`charge_project_virtual_receipt`).
    Its guards aborted unless exactly 11 lines matched (closed inventory-destination PO of this project, no cost row yet,
    fully received into virtual locations) and the totals were USD 3,330.65 and IQD 79,950.00. The project's ledger went from
    USD 11,107.48 / IQD 10,149,104.55 to USD 14,438.13 / IQD 10,229,054.55, re-read on a second connection; reversible by
    deleting the audited ids. NY-PO-2026-0040 (cancelled, yet RCPT-00006 was confirmed for 2 units, IQD 12,000, with no
    cancel entry in the PO log) was NOT charged: a cancelled PO that was received is a question for a person.
    Two lessons from the reconciliation itself. (1) *A bridge with a plug is not a bridge.* The 16 Nov explanation of the
    USD gap contained two plug items (22.00 and 50.85) that I had not traced; the real causes were a requisition not yet
    issued (72.50) and one line priced 22.00 on the PO and 21.65 in the store (0.35). Trace every difference to a row, and
    say "unexplained" for what is left. (2) *A sheet of printed totals is not the ledger.* The colleague's sheet adds each
    requisition's printed Total (line currency) plus "From stock" at store price: it does not net returns, counts goods
    bound for inventory and a cancelled PO, and includes a row of another project. The per-requisition bridge to the ledger
    was exact once those were named; the remaining USD 115.99 and IQD 23,195.45 (before expense claims) are returns, price
    drift and stale rows, listed in the project memory.
    Test traps: the shared test company has other real locations, so "no warehouse, so the one real location" needs the
    others switched off for the test and restored in a `finally` (`withOnlyRealLocations`); a mutation script that writes a
    1.8 MB file on OneDrive can fail with `UNKNOWN: open` (a file lock) and, because the restore is in a `finally` that
    throws the same way, leaves the file mutated: write through a retry loop and keep a byte-exact backup first.
    Tests: `services/gateway/tests/receipt-location-virtual.test.ts` (real Postgres through the real mutations, 14: the rule
    alone, record refusing virtual and unknown ids and writing no receipt, real warehouse and site accepted, confirm of a
    legacy draft refused and still a draft, the fallback with and without a warehouse, the admin correction),
    `apps/web/src/lib/__tests__/receivingLocations.test.ts`, `receivingLocationsWiring.test.ts` (pins the PO page, which has
    no render harness) and `pages/procurement/receipts/__tests__/ReceiptFormLocations.test.tsx` (renders the real form; finds
    the box by its "Select location…" choice so it also works on the older form). Mutation-checked: 8 on the server (each of the three call sites and the fallback, both virtual types, the unknown-id refusal, the named refusal) and 7 on the web (the form's filter, each virtual type, name instead of type, the keep-current variant both ways, the PO page's select), all killed; one server mutation first read as surviving and was killed by 3 tests on a rerun alone (#17), so a runner "SURVIVED" is a reason to rerun, not to conclude.
    Not verified in a browser. Related to #44 (what a destination decides), #65 (a project PO delivered to inventory costs
    nothing until a Store Out), #91 (a picker offering what the database refuses) and #83 (a screen that reads zero while
    the money exists).

106. **A shell that "looks old" is its rows, its focus ring and its menus, and a ring borrowed from a menu is too faint for
    a control you Tab to.** The user, with a screenshot of the PO page whose sidebar and top bar were outlined in green: "update
    the side bar and top bar also to match the new UI look". Redone, all local and uncommitted: `Sidebar` (pill rows, group rows,
    the icon rail, the phone drawer), `Topbar` (breadcrumb, search, language, theme, bell, avatar menu), `EntitySwitcher` (company
    menu), `ThemeSwitcher`, `LanguageSwitcher`; `BottomNav` got a token pass only (readable grey, solid accent, `aria-current`);
    the phone toast now sits under a 56px bar plus the notch inset. Shared pieces: `components/shell/shellParts.tsx`
    (`TopbarButton`: one 36px button for every control, `useShellMenu`, `ShellMenuPanel`, `MenuRow`, `MenuTick`, `MenuCaption`,
    `shellFocusRing`), `components/ui/menuKeys.ts` (`handleMenuKeyDown`: arrows wrap, Home, End, Escape returns the focus to
    the button, Tab closes; the Row menu in `ListKit` now uses it too) and `useFocusRing` moved into `components/ui/keyboardFocus.ts`.
    Things that were wrong, and the rule each one gives:
    (a) *A group row was a `div` with a click handler.* The keyboard could not reach it and a screen reader did not know it
    opens. It is a real `<button aria-expanded>`, with `aria-controls` only while its list exists (an id that points at nothing is
    worse than none). The old code also tinted the parent AND the page inside it at once; now an open group only turns its own
    text accent and the page inside carries the tint, and a closed group carries the tint, so there is always one place to look.
    (b) *The focus ring borrowed from the menus was invisible on a tab stop.* `menuFocusRing` is a 12% tint, right for a menu row
    that is also tinted, and the first screenshot of the sidebar showed almost no ring. Every shell control uses
    `shellFocusRing`: a 2px gap and a 2px solid accent. A focus indicator needs 3:1 against what it sits on; compute it (#75).
    (c) *The hairline token is 1.26:1.* The guide line beside an open group's pages (meant to be seen) was invisible in the same
    screenshot; it is `borderStrong`. The hairline stays for dividers nobody has to find. Section headings and secondary text were
    `textMuted` (2.64:1), now `textSecondary`.
    (d) *A dead CSS rule hid a missing safe area.* `.fnc-topbar` in `themes.css` set a 52px height and the notch padding, but the
    bar's own inline style always won, so the bar never owned the inset. The bar now sets `calc(56px + var(--safe-top))` and the
    padding itself (56px: the sidebar's header is 56px too, so the two hairlines meet in one line), which means a phone with a
    notch now gets the room the old rule was supposed to give (behaviour change; `index.html` already has `viewport-fit=cover`).
    The old rule is still in `themes.css`, harmless and dead.
    (e) *A menu that closes when the pointer wanders off.* The avatar menu closed on mouse-leave; a keyboard user whose pointer
    was elsewhere lost it. It now closes on an outside press, Escape and Tab only.
    (f) *Right-to-left.* Chevron SVGs are NOT mirrored by the browser: the sidebar's collapse chevron swaps and a closed group's
    chevron points the other way in Arabic (`useIsRtl()`); menu panels use `insetInlineStart/End`, never `left/right`; the angle
    quotes in the breadcrumb are left alone (they ARE mirrored, #104).
    (g) *Icon-only rows have no name.* In the rail a row is its icon, so it carries `title` and `aria-label` (the page name plus its
    count), and a count becomes a dot there instead of vanishing: a waiting queue is not invisible in the rail.
    Not changed: the breadcrumb still prints `#29ee62b4` (the first characters of the UUID) for record pages, because a page
    would have to register its own title; `Ctrl K` is not turned into `⌘K` on a Mac; the sidebar's items and permission gates are
    untouched (`isItemVisible`, `permKeys`, system-level pass-through), only how rows look and answer keys.
    Traps met. (1) jsdom (cssstyle) drops a `var()` inside the `padding` shorthand, so a test saw `paddingTop` as `''`; the bar sets
    `paddingTop`, `paddingBottom` and `paddingInline` as longhands (also what the real browser handles best). It also reports `0` as
    `'0'`, so `insetInlineEnd: 0` reads back as `'0'`, not `'0px'`. (2) `vi.restoreAllMocks()` empties a `vi.fn().mockRejectedValue`
    that a test file put in a module mock (`lib/axios`), so the NEXT test threw `Cannot read properties of undefined (reading
    'then')` from inside the component; this is the #103 trap again, in two files. Restore only the spies the tests made.
    (3) A selector `button[aria-expanded="true"]` also matched the header's collapse button (it says whether the sidebar is
    expanded); the group buttons are the ones with `aria-controls`. (4) `robocopy` called from Git Bash gets its flags turned into
    paths by MSYS (`/MIR` became `C:/Program Files/Git/MIR`), exits 16 and syncs nothing, so the scratch copy for the mutation run
    silently stayed old; run it from PowerShell (and exit code 1 there means "files copied", which is success). (5)
    `@typescript-eslint/non-nullable-type-assertion-style` turns `x as HTMLElement` into a forbidden `!` once more (#52, #85, #104):
    use a `must()` helper that throws. (6) One sequential mutation run took about 50 seconds per mutation (153 would be over two
    hours). The runner takes `WEB=<copy>` and `SKIP=<n>` from the environment, so split the list by name prefix across several scratch
    copies of `src` (`web-mut` to `web-mut6`, each with a `node_modules` junction) and run one runner per copy in parallel; on 24 cores
    all 153 took about 15 minutes. Mutating the working tree is not an option while the dev server is up, and a full test suite run at
    the same time times out (see below). (7) After a lint `--fix --fix-type layout` the test files' string quoting can change
    (`'company\'s'` became `"company's"`), so an Edit that quotes the old text the way you wrote it no longer matches: re-read the
    file before editing it again. (8) `vi.mocked(api.get)` trips `@typescript-eslint/unbound-method`; hold the mock function in
    `vi.hoisted` and use that.
    How it was checked (layout is invisible to jsdom): a login-free harness (`scratchpad/shell`: esbuild bundles the REAL `Sidebar`,
    `Topbar` and `BottomNav` with the stores filled in and the queue count stubbed) in headless Chrome: desktop light, dark and
    Arabic, the collapsed rail, a tablet rail, a phone, and the phone drawer. NOT verified: the real pages with real data and a real
    login, a physical phone with a notch, Safari and Firefox, Arabic with the company menu open.
    Tests: `components/shell/__tests__/{SidebarLook (47), Topbar (34), shellParts (29), EntitySwitcherMenu (21), ThemeSwitcherMenu
    (8), LanguageAndBottomNav (9), shellKeys (36)}.test.ts(x)` and `components/ui/__tests__/menuKeys.test.ts` (11); the older Sidebar,
    SidebarPhase5, ThemeSwitcher, EntitySwitcher and NotificationsDrawer tests pass unchanged. `shellKeys.test.ts` reads every
    `t('...')` of the shell sources and fails for a key missing in `en.json` or `ar.json` (#26, #51).
    Mutation check: 153 mutations (rows, groups, rail, chevrons, the top bar, the shared parts, the menu keys, the company, theme and
    language controls, the bottom bar). 129 were killed by the first tests; **24 survived**, and every survivor named an assertion that
    was missing, not a dead guard: the current row's heavier weight, the child count's danger tint, the expand chevron in Arabic, the
    56px header, a plain number as an id in the trail, the search button's edge, the open avatar's edge and menu alignment, a hidden
    badge and divider, sign out closing its menu, the profile being fetched only for a completed profile, the open edge of a bordered
    button, the caller's own `onMouseLeave`, the panel's motion marker and width cap, rows being out of the Tab order, the keyboard
    tint on a row, the tick on the logical side, the caption grey, the keyboard returning to the company button after a switch, the
    round badge's `aria-expanded`, the tick on the active company, an empty API answer not emptying the company list, and the bottom
    bar's buttons really navigating. Each got a test and was killed on a second pass (one first read "no tests", a transient
    collection failure, and was killed on the rerun, #17). Lesson: a first set of tests that "covers the screen" killed 85 % of the
    mutations; the rest is where the visible rules live (an edge, a weight, an `aria-hidden`), so mutate before saying "tested".
    Full web suite after the last change, run with the machine idle: 201 files, 3,154 tests, exit 0, `tsc` clean, lint clean in my
    lines. An earlier full run, made while six mutation runners were busy, failed 3 tests in two files (`UserRolesTab.purchaseReview`,
    `InvoiceDetail`: a timeout and a "found multiple elements" after it); both passed alone (53 tests) and in the idle run, so do not
    run a full suite while mutation runners are busy (#17).
    Related to #25, #42, #75, #80, #88, #98, #100, #101, #103, #104.

107. **Equipment that must come back: a Store Out that could only consume, three paths that confirm one, and a design
    rejected for the number of places it would touch.** The user's mockup (a Store Out with returnable lines, a Returnables list,
    temporary stores, transfers in transit) needed equipment to come back to inventory. Confirming a Store Out moved stock into
    `virtual_out` ("used up"), a manual Store Out (200 on production, no PO or requisition) could not be returned at all, and a
    Store Out had no "issued to". Decisions (the user's): everything in the mockup in phases, equipment tracked by quantity,
    nothing charged to the project on issue and a loss charged as stock issued, a loan from the central warehouse to another
    company with no price and no bill. Phase 1 (this entry) is equipment and returnables; phases 2 and 3 (temporary stores,
    transfers in transit, history) are in STORE_OUT_EQUIPMENT_PLAN.md and not built.
    Design, and what it replaced. (a) *A new "Out with people" location type was rejected.* Every availability query leaves
    `virtual_in` / `virtual_out` out by name (77 places in application code, 19 in resolvers.ts, plus the negative-stock trigger of
    migration 254), so a new type would have been counted as available stock everywhere unless each was found. Equipment goes to
    `virtual_out` while it is out, as a consumable does, and comes back through a move out of it, as Material Returns already do;
    "out with people" is read from the Store Out lines (`lib/equipmentReturns.ts`, ONE base query for the list, its summary and
    the product page's `qty_out`). Before adding a value to a type column, count the places that filter by the existing values.
    (b) *Three paths confirm a Store Out.* The GraphQL `issueMaterialIssue` (the web), the requisition flow's auto-made lines (which
    never heard of equipment) and the REST `POST /projects/material-issues/:id/issue` the mobile app calls. A line is equipment
    when ticked OR when its product is flagged, decided at confirm; the REST route refuses equipment with 409
    `EQUIPMENT_NEEDS_STORE_OUT` (it queues a stock move and knows nothing of returns). Same family as #23.
    (c) *Everything that read "an issued line" now has to ask whether it is equipment:* project cost (`bookStockIssueCost`), the
    invoice source lists (`packages/billing`, projects `invoices.ts`), the Material Return list and `createMaterialReturn`
    (it would offset a cost never booked), and `cancelMaterialIssue` (it never reverses stock, so cancelling issued equipment
    would leave it "out" for ever: refused once issued).
    (d) *Tenancy of a loan.* The Store Out belongs to the borrowing company, the stock to the lender. The list shows a line to
    both; only the company that HOLDS the equipment (the shelf it left) takes it back (`can_receive_back`, decided in SQL, the
    page keeps no copy, #24); the lender never sees the borrower's project; a loan's loss is a write-off in the lender only (a
    charge would need an inter-company bill). Lending from a company that is not the central warehouse is refused.
    (e) *Pre-existing bug found, not fixed:* the projects service mounts `materialIssuesRouter` at `/projects/:id/material-issues`
    without `mergeParams`, so `requireParam('id')` throws and POST and GET of that route always answer 500 / fail. Only the
    `/material-issues/:id/issue` route works. Nothing in the web uses the REST create; the mobile sync does, so mobile Store Out
    creation through it is probably dead. Check before relying on it.
    Traps met. (1) The currency-SUM guard (`currency-sum-guard.test.ts`) failed the full gateway run on two quantity sums: a SUM
    of units needs a `-- currency-safe` marker even inside a test. (2) My mutation runner counted "suite did not run" as KILLED:
    one mutation (Material Return guard off) let a return land on an equipment line, left rows the test's cleanup did not delete,
    so every later run failed in `beforeAll` and 16 mutations read as killed for the wrong reason. A kill needs
    `Tests N failed`; anything else is "not a result", and cleanup must cover every table a broken run can write. (3) A race test
    that fires two calls at once can pass without the row lock (it did); hold the line lock from a second connection, start the
    call, wait until it shows as waiting in `pg_stat_activity`, let the other return land, release, and expect the refusal.
    (4) `SearchableSelect` with an empty-value option shows that option's label, not the placeholder, so a "none" row needs its own
    words ("No employee (type a name)"). (5) A mocked `useQuery` must honour `skip`, or a create form loads an edit form's data.
    (6) The page `Input` does not tie its label to the box: find the box inside the label's wrapper.
    Done after the first pass: returnable fields on an existing draft Store Out, the detail page and the printout (escaped, #54), and the
    Returnables page rebuilt in the PO / requisition list style (PageTitle, KpiTile that filter, SearchBox, PillSelect, FilterChips,
    readable Table, ActionButton, ChipButton for the condition, QuantityStepper). Not done: an "Out with people" column on Stock
    Balances (the product page shows it), a sidebar count badge, who may edit (the screens reuse
    `inventory.stock_moves.view` / `projects.execution.*`, an odd pair for store keepers), the lost-loan recharge, and everything
    in phases 2 and 3. Migration 326. Tests: `services/gateway/tests/equipment-returnables.test.ts` (28, real Postgres; 27
    mutations killed), `services/projects/tests/material-issue-equipment-guard.test.ts`, web `ReturnablesPage`,
    `StoreOutEquipment`, `ProductFormEquipment`. Related to #23, #24, #44, #46, #65, #105.

108. **Stock that is moving between two stores must be somewhere in the ledger, and "instant" transfers hide shortages.** Phase 2
    of STORE_OUT_EQUIPMENT_PLAN.md (migration 327): temporary stores, goods received into them with a final destination, and store
    transfers with an In Transit state. `createManualTransfer` moves stock between two locations at once: nothing said "sent, not yet
    received", and a short delivery left no trace. Now `stock_transfers` / `stock_transfer_lines` and one library
    (`services/gateway/src/lib/storeTransfers.ts`): SEND moves stock From the location into the company's transit location (made the
    first time it is needed), RECEIVE moves what arrived into the To location and writes the rest off to Virtual Consumption with the
    reason on the line (status `received_short`), CANCEL (only while in transit) puts it all back. Same company only: a transfer
    between companies stays an inter-company transfer.
    What it turned up. (a) *A new location type, but this time safe:* `temporary` is a REAL location (every stock query counts it like
    a warehouse, no query changed), unlike the `issued` type rejected in #107. The type CHECK is replaced
    (`stock_locations_type_check`, and the REST `/locations` zod enum and the Locations page list it). The transit location is the
    opposite: stock waiting there is on a truck, so `assertReceivableLocation` (server) and `receivableLocations` (web) now refuse
    it as a receiving place, and `confirmReceipt`'s "any active location" fallback skips it; the #105 tests that said transit
    passes were changed on purpose. (b) *What waits, and for how long:* one SQL (`TEMP_STORE_ITEMS_SQL`) behind the list and the
    summary. Age is the age of the OLDEST arrival still making up what is on the shelf (newest arrivals are assumed to be the ones left,
    a running sum over incoming moves), so a late top-up does not hide a pallet that has waited weeks and a pallet already sent on
    does not make new stock look old (two tests). The 7-day limit is a constant (`TEMP_WAIT_DAYS`), not a company setting. Supplier,
    PO and destination come from the receipts those arrivals belong to (`po_receipts.final_destination_location_id`, required when the
    receiving location is temporary, refused otherwise, checked before a receipt number is taken). (c) *Tooling traps:* a JS
    `String.replace` replacement string turns `$$` into one `$`, so `$$${params.length}` became `${params.length}` and the SQL
    read `t.id = 2` (found by "operator does not exist: uuid = integer"); the document loader of graphql-codegen cannot resolve an
    interpolation INSIDE a selection set (use a `fragment` interpolated at the top, like the Store Out fields); the transfer lines
    come back in a fixed order that is not the order they were typed in, so a test must find a line by its item; the Bash safety check
    refused two harmless commands that contained `$$`, so write such edits with the edit tool. (d) *Tests:*
    `services/gateway/tests/store-transfers.test.ts` (18, real Postgres, 16 mutations killed, the transfer row lock proved by holding
    it from a second connection), web `TempStorePage.test.tsx` (13, 10 mutations killed; one first SURVIVED, the same store at both ends
    after changing From, and got its own test), `ReceiptFormLocations.test.tsx` and `receiptLines.test.ts` for the destination.
    Not done: the destination is not shown on the receipt/Store In page itself (only on Temp Store & Transit), a "send on" shortcut
    from the receipt, a sidebar count badge, the 7 days as a company setting, a form-level test that submitting a temporary-store
    receipt without a destination is refused (the rule is unit-tested in `receiptRequirements`). Related to #105, #107.

109. **A history that is one query over four tables, not four lists glued together.** Phase 3 of STORE_OUT_EQUIPMENT_PLAN.md (no
    migration): Inventory > Store History lists every Store In (goods receipt), Store Out, store transfer and equipment return,
    newest first, filtered by kind, by store and by a search. `services/gateway/src/lib/storeDocuments.ts` is ONE statement, a
    `UNION ALL` of the four inside a CTE, so the filters, the ordering and the limit (500, the page says when it was cut) are applied
    once to all of them. Rules it keeps: each branch is scoped to the caller's company through its own parent (a receipt through its
    purchase order, the others through their own `company_id`); Store In rows also follow the Store In list's branch scope
    (`branchScopedPOFilterGW`), the same call as `poReceipts`; the "store" filter matches ANY store the document touched
    (`location_ids`: a receipt's receiving location AND its final destination, every shelf a Store Out took from, both ends of a
    transfer, every place a return put equipment back), so a transfer is found at both ends; a search is a LIKE pattern with `%`,
    `_` and `\` escaped (a person typing "%" gets nothing, not everything). A click opens the document's own page when it has one
    (Store In, Store Out) and otherwise the page that works with it (Temp Store & Transit, Returnables).
    Traps met. (1) *An unused SQL parameter is a crash, not a no-op:* breaking a filter by replacing its clause with `true` leaves the
    `$3` placeholder unused and Postgres refuses the statement ("could not determine data type of parameter"), so seven tests fail
    for the wrong reason and the mutation looks killed; keep the parameter in the mutated text (`OR true`). Same family as the
    suite-did-not-run trap of #107. (2) A mutation string with backslashes written through a shell heredoc lost one level of them (the
    pattern matched nothing, "SKIPPED"): write such lists with the file tool and `String.raw`. (3) `PillSelect` draws its own "All" for
    the empty value, so adding an empty option of your own makes two. (4) A test of ordering needs a document with an older date, or
    `ASC` and `DESC` are indistinguishable (the first version survived the mutation). Not covered by a test: the branch scope on Store
    In rows (it is the existing helper, unchanged) and the colour of the cancelled badge. Not done: dates as a range filter, export, a
    detail page for a transfer or a return. Tests: `services/gateway/tests/store-documents.test.ts` (7, real Postgres, 12 mutations
    killed), web `StoreHistoryPage.test.tsx` (7, 8 of 9 killed, the survivor is a badge colour). Related to #107, #108.

110. **A list cached under one set of variables is not refreshed by a create made under another, and a link to a record needs
    a way to fetch records the list never loaded.** The user made a Temporary location on Inventory > Locations, opened the
    Record Receipt form and it was not in "Receiving Location". The row was in the database (code TEMP, active, right company)
    and the server returned it; the page showed a stale list. Apollo caches `stockLocations` per variables: the Locations page
    refetched only its own (`variables: {}`) after a create, while the receipt form reads `{ isActive: true }`, so in the same
    browser session the form kept the list from before. Fix: the create evicts the whole `stockLocations` field
    (`cache.evict({ fieldName }); cache.gc()`) so every cached variant refetches when next used. How to spot it: "I created X and
    it is not in the dropdown until I reload"; the same query with different variables on two screens; a `refetchQueries` that
    names one set of variables. Read the database and the Network response before blaming the filter.
    Same session, Store History links: a click on a transfer opens its details through the address (`?transfer=<id>`), one
    mechanism for both the Temp Store list and Store History (Back closes it). The Temp Store page loads only the newest 200
    transfers, so `storeTransfers` gained an optional `id` (company scope kept, a malformed id is "none", not a database error,
    because it comes from a URL) and the page fetches by id only when the list does not hold it; an unknown id says so with a
    toast and closes. Traps: (a) a mocked `useQuery` ignores `skip`, so a skipped by-id query returned the whole list and the
    dialog opened on the first transfer in every test; derive "what is open" from the address first, then from data. (b) Two
    buttons named "Close" in a shared Modal (the corner cross and a footer button): take the last. (c) Do not drive a mutation
    script from a nested shell with regexes in it (#69): a script run through `spawnSync` reported every mutation as killing all
    21 tests while the same mutation by hand killed exactly one, so check a "kill" on one case by hand before trusting a runner's
    count. Tests: `TempStorePage.test.tsx` (open from a row, from a link, a cancelled transfer, an older one fetched by id, no
    fetch when listed, unknown id), `StoreHistoryPage.test.tsx` (transfer link carries the id), gateway `store-transfers.test.ts`
    (by id, another company, malformed id); 7 mutations killed. Related to #108, #109.

111. **A price copied from a field nobody looks at, and an alert that would have fired on 94 % of the catalogue.** The request:
    "if an item is covered from stock and its price has not moved for more than a month, flag it, alert the store keeper, highlight the
    item and say to double check its store price." What reading the code and the data showed before anything was built:
    (a) *Store Pricing is no longer a human step.* `confirmRequisitionInventoryCheck` copies `products.standard_cost` (falling back to the
    location's last cost) into each from-stock line's `store_price` and moves straight on, so the "store price" that can go stale is the
    product's own Cost, not a figure anyone typed (the two figures called "store price" of #43). (b) `product_cost_history` logs only REAL
    changes (a save that changes nothing returns early) and only since 20 Sept 2026 (migration 282), so for most products "last changed" is
    unknown and the creation day is the only date there is. (c) Sizing on production, read-only, 2026-11-21: of 667 stock-covered
    requisition lines in 90 days, 27 % had a Cost older than 30 days (Al Watanyia 66 %, Nishtimani Factory 23 %, Yakam 18 %), and 1,716 of
    the 1,833 products holding stock (94 %) had not changed in 30 days. A bare "unchanged for 30 days" rule would flag about one line in
    four, and the same stable items every time: an alert people learn to ignore. So the flag needs a way to say "I checked, it is right".
    Design (the user's answers): the clock restarts on a real Cost change OR on a store keeper's **Price confirmed** (migration 328,
    `products.cost_confirmed_at / cost_confirmed_by`, nullable, additive; mutation `confirmRequisitionStockCost`). Its gate is the inventory
    check's own (a Store Keeper of THAT requisition, or an admin: `hasProcurementAuthorityGW` / `userHasPositionForRequisitionGW`), the
    requisition must be the caller's company's, the product must be on one of its lines (so it can never touch an arbitrary product), and it
    is audited (`CONFIRM_STOCK_COST`); it changes neither the Cost nor its history. The alert is on screen at the Inventory Check (the line
    is tagged and tinted as the quantity is typed, and a notice above the lines lists each item with its age, a link to the item and the
    button) plus a notification, `REQ_STALE_STOCK_COST`, to the store keepers of the requisition when the check is confirmed: only items
    actually saved as drawn from stock, one entry per item however many lines draw on it, the person who confirmed left out (they saw it
    on screen). Nothing is blocked.
    ONE rule, `services/gateway/src/lib/staleStockCost.ts`: the AGE of a Cost is the whole days since the newest of its last change, its last
    confirmation and, with neither, the product's creation day (`GREATEST` ignores NULLs); stale is more than 30 days (`STOCK_COST_STALE_DAYS`,
    a constant like `TEMP_WAIT_DAYS`, not a company setting) while the requisition is in an ALLOW-listed stage (inventory check to sourcing:
    a finished requisition would only age for ever). The test reads `requisitions` CHECK and fails until a status added later is classified
    watched or unwatched (#33). The requisition lines reader returns `cost_age_days` and `cost_stale`, nullable (#38); the PO lines reader
    deliberately does not (a child PO's lines are bought, not drawn from stock). Whether a line is actually drawn from stock is the SCREEN's
    question (`lib/staleStockCost.ts` on the web): at the Inventory Check the quantity is typed and saved only on confirm, so the page
    combines the server's flag with the quantity it holds; an item the keeper replaced at the check is not judged (the server's age belongs
    to the original; the notification covers the replacement because it reads after the commit). The web's limit is a mirror pinned to the
    server file by a test (#58 pattern).
    How to spot the class: an alert or flag built on "has not changed for N days" over data most rows legitimately never change (size it
    on production first: what share would it flag?); a derived figure whose real source is a column no screen shows (find what the
    copy comes from before deciding what can be stale); a history table that starts later than the data (a missing row means "unknown",
    not "never").
    Traps met. (1) A new `REQ_*` notice with no worker `case` is only logged and marked delivered (#60): the case was added at once and
    `req-notification-handlers.test.ts` covers it; the email line "is waiting on you" is wrong for this notice, so the worker has its own
    sentence for the type. (2) A mutation that took the confirmer out of the recipients SURVIVED: the administrator who confirms in the
    test never holds the Store Keeper position, so they were never a recipient anyway; the test needs a keeper who confirms and a second
    keeper who is told. (3) A "keeps the oldest age" web test passed when the code kept the LAST age because the fixture listed ages in
    ascending order; put the oldest first. (4) A literal `new URL('../x', import.meta.url)` in a Vitest file is rewritten by Vite and
    refused (#88d): `path.resolve(__dirname, ...)`. (5) A mocked `useMutation` hides what the page does when the call finishes: capture
    the options the page passed (`onCompleted`, `onError`) and call them, or the refetch that clears the flag and the release of the
    busy button are untested (two mutations survived until then). (6) The lint rule `no-unnecessary-condition` sees `arr[i]` as never
    undefined here (no `noUncheckedIndexedAccess`), so use `.at(i)` when a missing element is a real possibility, and a throwing helper
    instead of `!` (#52). (7) jsdom cannot show the replaced-item case by typing: the page keeps its Inventory Check draft in
    `localStorage` (`fnc_inv_check_draft_<id>`), so a test seeds the draft.
    Not done, on purpose or not asked: the older whole-flow PO path (`confirmPOInventoryCheck` auto-fills a store price the same way and its
    page shows no flag; no live PO uses it); a second warning when a draft Store Out is confirmed (offered, not chosen); the 30 days as a
    company setting; the line's own copy of the price (`po_lines.store_price`) is not refreshed when the product's Cost is corrected later
    (#56): the notice sends the keeper to the item to correct its Cost, which restarts the clock but does not rewrite lines already priced.
    Not verified in a browser (the tint, the notice, the Arabic text, the phone layout).
    Tests: `services/gateway/tests/stale-stock-cost.test.ts` (20, real Postgres through the real ApolloServer: the age from creation, change and
    confirmation, the limit's edges, a custom line, the watched stages and the CHECK pin, the notice's recipients, text and exclusions, Price
    confirmed's gates and effects; 17 mutations killed), web `lib/__tests__/staleStockCost.test.ts` (the rule, the pin to the server's limit,
    the translations), `components/procurement/__tests__/StaleCostNotice.test.tsx` (6) and `RequisitionDetailStaleCost.test.tsx` (17: the
    tag, the tint, the notice, who gets the button, the Inventory Check as the quantity is typed, a replaced item, the refetch, Arabic; 17
    mutations killed). Related to #33, #38, #43, #56, #58 and #60.

112. **After approval only an administrator may change a requisition or a purchase order, and every fixture that modelled the
    organizer as a plain user had to change with it.** The rule (the user's, with three answers to my questions): once a
    requisition or PO is past approval, an employee, the organizer and the creator included, can neither edit it nor even
    file an edit request; only a `system_admin`, `company_admin` or `module_admin` can (the same three roles that could already
    approve or reject one). The two-step flow stays: an administrator files the request, an administrator approves it, and
    it may be the same person. Before approval nothing changes: the organizer or an associated user still edits and it applies
    at once (recorded as an auto-approved request). Buying, receiving, pricing, comments and the small setters (priority,
    receiver, vendor) are NOT edit requests and are untouched. Five employee requests already pending on production were left
    in the queue for an administrator (approve or reject as usual).
    What it turned up.
    (a) *The two documents had different kinds of gate.* The PO side already had an allow-list of statuses that may auto-apply
    (`AUTO_APPLY_PO_STATUSES`, #33). The requisition side still had a DENY-list (`POST_APPROVAL_REQUISITION_STATUSES`), so a
    status added later would have been open to everyone by omission. It is now an allow-list too
    (`AUTO_APPLY_REQUISITION_STATUSES`, `requisitionEditNeedsApproval`), both in `services/gateway/src/lib/poEditApproval.ts`
    with the roles (`EDIT_ADMIN_ROLES`, `isEditAdminRole`) and the one refusal sentence (`approvedEditRefusal`). A test reads
    the `requisitions` and `purchase_orders` status CHECK constraints and fails until a status added there is classified.
    (b) *The refusal comes before every other check in `submitPOEditRequest`.* A stranger and the organizer get the same
    sentence ("Only an administrator can change an approved requisition. Ask an administrator to make the change."), not "you
    are not associated with this PO", which would have been true for one and false for the other.
    (c) *The page mirrors the rule and the server stays the authority* (the #58 / #30 pattern): `apps/web/src/lib/approvedEdit.ts`
    holds copies of the roles and both lists, `approvedEdit.test.ts` reads the server file and fails if they differ, and the
    two pages hide "Start editing" for a person the server would refuse and say why (`req.detail.onlyAnAdminAfterApproval`,
    `po.detail.onlyAnAdminAfterApproval`, both languages, checked to sit in the group the page reads, #26). The requisition
    page used to decide with `isSystemLevel || isOrganizer`; that cannot express "module admin", so after approval it asks
    `isEditAdminRole(role)` instead.
    (d) *Eleven older test files filed edit requests as the organizer or a plain user on an already approved document.* 78
    gateway tests failed on the first run, every one a fixture, none a bug: they now file as an administrator
    (`adminSubmits`), and two tests that asserted the OLD behaviour were rewritten, not patched: "an auto-applied request is
    recognised by its flag" (now before approval) and the #66 test that proved the organizer passes the gate through
    `created_by` (after approval the gate is the role, so it now proves an organizer who is not an admin is refused with the
    administrator sentence). A rule change that removes a permission from a role is a fixture change in every suite that
    exercised that permission: grep every `submitPOEditRequest` caller in `tests/` before running the suite, not after.
    How to spot the class: a permission decided on the screen by one expression (`isSystemLevel || isOrganizer`) and on the
    server by another (a scope query), so each answers a different question; an approval gate written as a list of statuses
    that REQUIRE review (#33); a test fixture that makes the actor the owner of the document and so can never see a rule that
    removes the owner's rights (#66 trap (i), same shape).
    Not changed on purpose: the review queue (`pendingPOEditRequests`) still lists every pending request to an administrator,
    including the five employee ones; a module admin is an administrator here for ALL modules (that is what the approve gate
    already meant, so nobody gained the ability to approve); the mobile app has no edit-request screen.
    Tests: `services/gateway/tests/edit-request-admin-only-after-approval.test.ts` (real Postgres through the real resolvers,
    32: every post-approval status of both documents refused for an organizer and a stranger, every pre-approval status still
    applying at once, the three administrator roles queueing a pending request, a legacy pending request approvable only by an
    administrator, the CHECK-constraint classification and the lib agreeing; 11 mutations killed), the updated
    `po-edit-request-approval-gate.test.ts` and ten more edit-request files, web `lib/__tests__/approvedEdit.test.ts`,
    `RequisitionDetailAdminOnlyEdit.test.tsx` and the "who is offered it after approval" block in `poLineCurrencyPage.test.tsx`
    (13 web mutations killed). Needs the gateway restarted and a hard refresh (#19). Not verified in a browser. Related to #33,
    #58, #66, #26.
113. **A worklist that was written before a document type existed, and tests that mock every permission as "no".** The user:
    expense claims and advances do not show under My Queue's "Needs My Approval". Production (read-only, 2026-11-21) said why,
    and it was three separate things. (a) *Advance REQUESTS were never in the queue.* The page loaded expense claims and advance
    SETTLEMENTS from Finance and nothing for an advance request (migration 322: `pending_approval` for its manager, then
    `pending_issue` for the cashbox handler), so the 5 Yakam advances waiting for cash, and any future request, were invisible there
    although the Requisitions list shows them. The queue is a hand-written list of sources (#24); a document type added later is
    missing until someone adds it. (b) *Funding decisions were excluded from the tile on purpose.* `needsApproval: !funding` kept
    "approved" expense claims (waiting for Finance to choose reimburse / advance / petty cash) out of "Needs My Approval", so the one
    claim each at Factory and Al Watanyia and five at Yakam were in the list but not in the tile. A funding decision is a sign-off that
    waits on that person, so it now counts. (c) *Nothing was wrong with the expense route for approval itself:* no claim was at
    `submitted` on production, which is why that part looked empty. How to spot it: a tile that reads lower than what the same
    person sees in another list; read the production counts per company and status before changing the code, then compare each status
    with what the queue asks for.
    Fix: `MyQueuePage` loads advance requests for the two people who act on them, each behind the key the server's own step asks for
    (`finance.advances.approve` reads `GET /finance/advances?status=pending_approval`; `finance.petty_cash.edit` reads
    `GET /finance/advances/awaiting-issue`), a new Kind `advance` (tag ADV, Type filter "Advance request", locale keys in both
    languages), an approver sees "Approve advance request", a cashbox handler "Issue advance cash" (waiting since the manager
    approved it, not since it was filed), and both count under "Needs My Approval". The cash-issue rows are counted there because the
    user's complaint was that advances were missing and those are the only ones waiting on production; if that is too wide, set
    `needsApproval: false` on that one row (a one-line change, and one test names it). A cashbox handler without
    `finance.advances.view` cannot open the advance page from the row (the Requisitions list opens a dialog for them instead); not
    changed.
    Test trap worth keeping: `MyQueuePage.test.tsx` mocked `can: () => false`, so no Finance code path had ever run in a test. The new
    file (`MyQueuePageFinance.test.tsx`, 19) mocks the permission per key and the finance service per URL and status, so each gate and
    each endpoint is exercised. A mutation that dropped `advancePending` / `advanceIssue` from the memo's dependencies SURVIVED
    until the Apollo mock stopped returning a fresh result object every render (a fresh object makes the page recompute its list on
    every render and hides a stale one; same family as #60.3 from the other side) and the test delivered the advance rows after
    everything else. Remembered filters for this page are #70. Tests: 13 mutations on the Finance part killed (after the two fixes
    above). Not verified in a browser. Related to #24, #85, #70.
    **Follow-up, 2026-11-28: the tile was narrowed to requisitions only on 11-23 (commits 8712670, 1a5c418) and hid real sign-offs.**
    A user who approves expense claims saw "Needs My Approval 0" above three claims labelled "Pending approval". The narrowing was
    deliberate and commented, which is why it survived (#44, #46: a comment records what was decided once). The tile now counts what
    the list itself calls a sign-off: requisitions at Pending approval and Re-approval, expense claims at Pending approval, advance
    requests at Pending approval and advance settlements at Pending approval. Still NOT counted, on purpose: the funding decision that
    follows an approved claim (Finance's own step), the cash issue (a payment, 8712670) and purchase orders at pending approval
    (whole-flow POs, left out on 11-23; say if they should count). Rule of thumb: the tile and the rows' status badge must agree, so
    a row that says "Pending approval" is in the tile. Tests: `MyQueuePageFinance.test.tsx` (the "Needs My Approval" block; each of
    the three flags mutation-checked, 4 kills).

114. **A document filed in one company on another company's project: the guard existed on one purpose only, and a token refresh
    changed the company underneath a form that was already filled in.** NY-REQ-2026-0074 (Nishtimani Yakam, 44 electrical lines
    for NF-PRJ-2026-0006 "SEC Office Caravan", a Nishtimani Factory project) was created on 21 Nov 2026, 11:13 UTC, by a user with
    active roles in all three companies, and sat at inventory check. The requisition's company comes from the session
    (`ctx.auth.companyId`), its project from the form, and nothing compared them: `createRequisition` looked the project up scoped by
    company only to read its cost center, and refused a foreign one (`Project not found`) for direct supply alone; Project Supply and
    every other purpose stored whatever id arrived (playbook #87e had already noted this and left it). Its branch was a Yakam branch,
    so the row was half Factory (project, all 44 products) and half Yakam (company, branch), which is what points at the cause.
    How the form got a Factory project under a Yakam session (probable, not reproduced; the audit log has no session id): a refresh
    answers with the company the SESSION was last active in (`auth.ts`, `/refresh`), and every tab of one login shares that session. If
    another tab switches company, this tab's next refresh (every 15 minutes) silently becomes that company while its screens keep the
    old data. The two refresh handlers (`axios.ts` for REST, `apollo.ts` for GraphQL) stored the new token and company but, unlike the
    manual switch (`EntitySwitcher`), never cleared the Apollo cache, so the `projects` list (cached with variables that carry no
    company) stayed Factory's while the branch list (variables carry `companyId`) reloaded as Yakam's. The REST handler did not even
    move the company badge, and neither loaded the new company's permissions. That user made 33 company switches that day across three
    concurrent sessions. Scale on production: this was the only requisition with a project or branch of another company and there was no
    such purchase order.
    Fix. (1) Server: `createRequisition` refuses any `project_id` and any `branch_id` that is not the caller's company's, for every
    purpose (`Project not found` / `Branch not found`, before a number is taken); the project's cost center still applies to Project
    Supply and direct supply only, the branch's to the rest, exactly as before. `createPurchaseOrder` had the same hole for
    `linkedProjectId` (the lookup was scoped, a miss was ignored) and now refuses too. (2) Web: both refresh paths call one function,
    `applyRefreshedToken` (`lib/refreshedSession.ts`): store the token, put user and company badge in step with it, load that company's
    permissions, and when the company differs from the one the tab was using reset the Apollo cache and show a warning toast
    (`shell.companyChangedNotice`, en and ar). It resets with `cache.reset()`, not `clearStore()`: `clearStore` also cancels the queries in
    flight, including the one the refresh is retrying, while open screens do refetch after `cache.reset()` (a test proves it with a real
    client). The form's own React state (the project already chosen) is NOT cleared and the page is NOT reloaded (a reload would lose a
    44-line form); with the server guard the stale project is now refused at Create instead of being filed. Still open, by design: the
    session itself holds one company for all tabs, so a switch in tab B still changes tab A's next refresh (the real fix is to carry the
    company in the refresh token or refuse a refresh that would change it); the stale cache is dealt with, the surprise is only announced.
    Data: moved to Nishtimani Factory as NF-REQ-2026-0186 (Factory's own counter, locked and advanced, nothing already in use), branch
    cleared (the user's choice), after a `pg_dump`, a rehearsal that rolled back, one transaction from a file whose guards abort unless the
    record is exactly as read (Yakam, inventory check, Factory project, 44 lines of Factory products with no account, cost center, stock or
    location, no PO, purchase, Store Out, return or approved total, an active system_admin actor), one `audit_log` row
    (`move_requisition_company`, old and new company, number and branch), and a re-read on a fresh connection. The lines needed no cost center
    or account: the project has none and Factory has no default purchase account. No notification pointed at it (checked), so nothing stale
    is left for Yakam's store keepers, and Factory's store keepers were not told it arrived: it is in their inventory-check list.
    How to spot the class: a row whose parent references (project, branch, vendor, employee) belong to different companies; for each
    reference a create or edit takes from the client, grep whether a company-scoped lookup's MISS is turned into an error (a lookup that is
    scoped but whose empty result is ignored guards nothing); `SELECT ... FROM <doc> d JOIN <ref> x ON x.id = d.<ref>_id WHERE x.company_id <>
    d.company_id` for every document table. A form that mixes two companies' data is a sign the client's company changed after the form loaded.
    Tests: `services/gateway/tests/requisition-project-company-guard.test.ts` (real Postgres, 17: every purpose refuses a foreign or unknown
    project, a foreign branch, nothing written, own project / branch accepted, the cost-center rules unchanged, the purchase order path; 8
    mutations killed), `apps/web/src/lib/__tests__/refreshedSession.test.ts` (14: the helper, the real REST path through axios, the real
    GraphQL path through Apollo's error link with a stubbed `fetch`, the registered handler wiping a real cache, a watching query refetching
    after `cache.reset()`, source pins; 13 mutations killed). Traps met: `vi.resetModules()` plus dynamic imports gives the real module's
    registered handler, where a test that re-registers one proves nothing about the app's; `@typescript-eslint` flags `!` and a void arrow
    in a test, so use a throwing helper and braces. Not verified in a browser (the toast, a two-tab switch). Related to #85b (a reference
    the request names was never checked against the company), #87e, #60.1 (a screen that shows one company and writes to another) and #9.

115. **A step inserted in front of a fork: everything that did "last action, then the fork" has to change, a rule decided by role must be one
    function, and a test helper that acts as admin can make a refusal vanish.** The user asked for a step between Items Bought and Sourcing:
    the organizer double-checks what was bought and its receipts, may change it, and a change needs a PO Admin's approval before the
    requisition "becomes a PO". Before building, the questions that were the user's to decide were asked with the numbers from production
    (258 requisitions finished buying in 60 days, the organizer bought everything himself on 30 of them, one PO Admin per company, Items
    Bought takes a median of 31 hours): the organizer may change price and quantity and send the requisition back to Items Bought (not the
    vendor or the receipts); when the organizer recorded any purchase himself the review always needs a PO Admin; the marked-buyer
    approval (#60) is folded in and removed (production had 0 marked users and 0 flagged purchases, so nothing was lost); the review is
    always shown, even when nothing was bought. A requisition that skips Items Bought altogether (all covered from stock, approved
    straight to Sourcing) has no review: there is no Items Bought step for it to follow. The rules are in `domain.md`.
    What changed in the code. (a) *The fork moved.* `finishBuyingRequisitionCore` used to check readiness, fork one child PO per vendor
    and move to Sourcing. It now only checks readiness and moves to `organizer_review` (action `finish_buying`, which now means "buying is
    finished"), and tells the organizer; the fork became `forkChildPurchaseOrders(reqId, auth, fromStatus, action, { beforeFork })`,
    called by `confirmReview` and `approveReview`. The state-machine edge `items_bought -> sourcing` is gone. (b) *One place for who may
    do what*: `lib/requisitionReview.ts` (`canActOnReview`, `canApproveReview`, `reviewNeedsApproval`, `nextReviewOriginals`), the server
    sends the answers to the page as `review.caller_can_edit` / `caller_can_approve` (the page keeps no copy), and the My Queue SQL carries
    the same rule for the approver (until 2026-11-25 never the organizer, even an organizer who is an admin; see #122). (c) *The first edit keeps what it was*
    (`po_line_purchases.review_original_qty` / `_price`, migration 329); editing back clears it, so a no-op review needs nobody; an edit
    re-judges over-tolerance against the approved price, a changed price loses an earlier sign-off, and approving signs off what the
    edit brought back inside the same transaction as the fork (`beforeFork`). (d) *Send back* removes the chosen purchases and their
    receipts (purchase first, #21), clears the markers and returns to Items Bought; it comes back to the review by itself. (e) Four new
    `REQ_*` notices (organizer, approvers, decision, buyers) each need a worker case (#60); the guard test covers them. (f) The removal
    of the marked-buyer approval left the table `user_purchase_review_marks` and three columns of `po_line_purchases` in place, unused
    (migrations are forward-only; drop them in a later one).
    Traps met. 1. *71 tests in 11 files assumed the fork happens when the last purchase is recorded* (grep for who calls
    `recordLinePurchase` or `finishBuyingRequisition` and then reads `purchase_orders`). Fixed with one helper, `tests/review-helpers.ts`
    (`passReview`: confirm, or submit and approve when a PO Admin is needed; the single-user fixtures, where one admin creates, buys and
    organizes, need a different approver, so it makes a shared helper admin). Each file was then read for what it MEANT: a test of "the PO
    belongs to the organizer, not whoever finished" still confirms as an admin acting for him. 2. *Status lists that name a status
    to include it.* Six column lists in `RequisitionDetail` (handled by, from stock, the three prices, bought) would have emptied during
    the review; the stale-cost watch list, the stock Store Out backfill and the edit-approval classification tests (they fail until a
    new status is classified) needed the two statuses. Grep every list that names `items_bought` before adding a status after it. 3. *A
    helper that acted as an admin for every user.* My first test helpers called the mutations with `role: 'system_admin'` for "stranger"
    and "buyer" too, so the refusals never happened and the tests failed for the wrong reason; call the mutation with the user's own
    role and keep an admin context only for the setup that needs one. 4. *Mutation survivors named weak tests*: a test that edited a
    purchase and then sent back the very purchase it had edited (so the "markers are cleared" check had nothing to check), a flag with no
    status assertion, and only Confirm (not Submit) being held while a row is open. 5. *A sticky bar pins only when it is the last thing
    in the page*, but the review's table belongs near the top: the panel draws its bar through a portal into a slot at the end of the
    page. 6. *The worktree shares `dist` with the main checkout*: `packages/workflow` in the worktree is a junction into the main
    checkout's, so building it there overwrote the main checkout's `dist` (and the gateway tests in the worktree load the main
    checkout's copy). The main checkout's `packages/workflow/dist` must be rebuilt from its own source after the work (done by the end of
    this session, see the memory note), or its dev gateway would run the old source against the new state machine. 7. The shared
    `Input` has no accessible-name prop and the shared `Textarea` does not tie its label to the box: use `LinePriceInput` (it has
    one) for numbers and find a lone textarea by role. 8. A test of "the page opens the right place" that skips rows which are not
    links proves nothing: click the row and read the router's location.
    Not done, by the user's choice or out of scope: the progress bar still shows one "Buy" phase for items bought, the review, the approval
    and sourcing; there is no reminder when an organizer leaves a review waiting (median 31 hours at Items Bought today, so expect it to
    be noticed); the 22 requisitions in Items Bought when this was built simply pass through the review when they finish; the Items
    Bought page keeps its "no longer at Items Bought, read-only" notice for the two review statuses; nothing was looked at in a
    browser. Tests: `services/gateway/tests/requisition-organizer-review.test.ts` (real Postgres through the real mutations and the real
    schema, 39 tests; 24 mutations killed, two survived first), `review-helpers.ts`, the updated older files above, the worker's
    `req-notification-handlers.test.ts`, web `OrganizerReviewPanel.test.tsx` (36), `RequisitionDetailReview.test.tsx` (14),
    `MyQueuePageReview.test.tsx` (5); 34 web mutations killed (one survived first). Related to #24 (a gate and the list that mirrors it),
    #33 (a status list), #59 and #60 (the automatic step it follows and the feature it replaced), #21, #44 and #112.

116. **Letting a reviewer add and remove lines after approval, without the admin edit path: three things hang off a line, a deleted
    row needs a snapshot, and an addition skips the whole pricing chain.** The user, after the organizer review (#115) went live:
    the organizer must be able to add an item that was bought and forgotten and to remove a line that should not be there, and
    "the admin edit I don't want it to be used if it's not necessary", so the review does it itself. Decisions (the user's): both
    count as changes a PO Admin must approve; an added item skips the inventory check and the pricing steps (the approval is its
    sign-off); a removal needs a reason; a removed line's purchases and receipts go with it. Migration 330: `po_lines.review_added_by/at`
    marks an added line; `requisition_review_removed_lines` keeps what a removed line was.
    (a) *A history that stores only the ids of rows it deletes can never say which row it was (#36).* The approver has to read what
    was removed, and the line, its purchases and their receipts are gone the moment it is removed, so the name, quantity, unit, price,
    currency, reason and a JSON snapshot of the purchases (vendor, qty, price, currency, whether it had a receipt, who bought it) are
    written first, in the same transaction. The page's "was" total for a currency is read back from those snapshots (a purchase on an
    ADDED line counts 0 in "was": it was not part of what was bought when the review began). A line the organizer added in this same
    review and then removes was never approved, so it is deleted with no snapshot and leaves nothing to approve.
    (b) *Everything that hangs off a line, in the order the foreign keys allow.* `assertLinesRemovable` (the existing check from #45)
    names what blocks it (a receipt, an invoice, a return, a split line ...) as a sentence; stock already issued to the project
    (a confirmed Store Out line) is refused by name; the line's reservation is released; its DRAFT Store Out lines are deleted and a
    Store Out left empty is cancelled, not deleted (its number stays in the history). That last step is the one that matters:
    `project_material_issue_lines.po_line_id` is ON DELETE SET NULL, so deleting the line alone leaves a draft Store Out line pointing
    nowhere with its reservation already released, and confirming it later fails with "Reservation mismatch" (#44). The purchases go
    before their receipt attachments (#21). Found by reading, NOT reproduced and NOT changed: the edit-request removal path
    (`applyRequisitionEditChanges`) releases the reservation but does not touch the draft Store Out lines, so it has the same hazard.
    (c) *The counts must survive a send-back and a rejection, or a change is forgotten.* The review decides whether a PO Admin is
    needed from counts (`reviewCountsGW`: edited, organizer-bought, unsigned tolerance, and now added and removed). The edited-purchase
    originals were cleared when the requisition was sent back to Items Bought (#115: "a new review starts clean"), which meant an
    edit made, then sent back, then returned, no longer needed approval; that was a hole, and it is closed (the marks now stay with
    their "was" values, the user's rule: a change is a change however many round trips it makes). Added lines and removals stayed
    from the start (a row, and a row in its own table).
    (d) *The approved totals snapshot goes stale when lines change.* `requisition_approved_totals` is written at approval; when an item
    was added or removed it no longer matches the lines, so `refreshApprovedTotalsGW` rewrites it per currency (dropping a currency
    with no line left) inside the fork's transaction, only when something was added or removed (a price edit leaves it as it was).
    (e) *An added line carries its own approved price.* `approved_unit_price` is set to the price paid, otherwise the first check
    against it (the over-tolerance flag) compares with nothing. The purchase is the organizer's own (`bought_by`), which already
    forces a PO Admin; the receipt goes through one shared helper (`attachPurchaseReceiptGW`, used by `recordLinePurchase` too, so
    the two cannot drift). The currency must be named (upper-cased, three letters, never defaulted, #74). A catalog product must be this
    company's or the central warehouse's, the same two lists the requisition form offers.
    (f) *Left as it is, on purpose.* An administrator can still file an edit request while a requisition is in the review (#112
    keeps that path admin-only, and applying it already refuses any line that has a purchase); it is not blocked. The stock loop
    ("send some items back to the inventory check") is NOT built yet.
    (f2) *The first real use found what the first version refused: a quantity over the order, and a wrong currency (migration 331).*
    The organizer tried to make a purchase 15 where the line was ordered for 1 and got "Cannot make it 15: the line needs 1 in all and
    the other purchases already cover 1" (a message that also misreported the room left as "already covered"), and the Change row had
    no currency box. A review that cannot express "I really bought 15" or "this was in dinars" sends people to remove and re-add the
    line, which loses the line's history. Rules now: any quantity above zero is accepted; a quantity above the order raises the line's
    ordered quantity, below it leaves the shortfall as an accepted short (the same thing "marked short" means at Items Bought); both
    are settled ONCE, when the purchase orders are made (`settleReviewLineQuantitiesGW`, rule in `settleLineQuantity`), so nothing is
    written to the lines while the organizer is still changing his mind, changing it back is no change, and a short mark on a line
    that is fully bought again is cleared. The review skips the Items Bought coverage gate for that reason (`skipCoverage`); the PO
    Admin's approval is the control, and he sees "was / now". A currency change is remembered like quantity and price
    (`review_original_currency`, migration 331), counts as a change on its own, and the review's per-currency "was" totals are read
    in the ORIGINAL currency while "now" is read in the current one (before, a changed currency would have moved the old value into
    the new currency's column). A purchase moved to a currency other than its line's cannot be compared with the approved price (nothing
    is converted), so it is never flagged over tolerance; any change of price or currency drops an earlier tolerance sign-off. A send
    back to Items Bought for a line left under-bought makes the buyers buy the rest or mark it short (the normal Items Bought gate).
    The approved-totals snapshot is also rewritten when a quantity was settled. How to spot the class: a refusal rule written for the
    buying step that is carried unchanged into a review step whose whole job is to correct it; a message that prints a derived number
    under the wrong label.
    (g) *Test traps met.* The fixture company `TEST-FIXTURE-GATEWAY-B` is flagged as the central warehouse in the test database, so a
    "product of another company" taken from it is correctly accepted: use a non-central company (`TEST-FIXTURE-HR`) for the refusal and
    prove the central case by switching the flag on and off inside the test and restoring it. The shared `Input` does not tie its
    label to the box (find the box next to the label's text). jest-dom reads an empty number input as `null` (compare `.value`). A
    state change made by calling a mutation's `onCompleted` outside `act` is not flushed. A long Node script inside a Bash heredoc
    with backticks and quotes can be mis-parsed by the shell and runs nothing: write it to a file (the failed run changed nothing, which
    is the only reason it did not matter). The worktree's `vitest` hit the duplicate-React error again; the web tests ran in the scratch
    copy of the app. A mutation whose only symptom is a database error (lower-case currency refused by a CHECK) is a real kill but
    prints no assertion text: read its message before counting it.
    Mutation-checked: 32 of 33 backend mutations killed (three survived at first: an addition by an administrator alone not needing approval, a currency with no line left staying in the approved totals, and the company filter on the removed-lines query; the first two each got a test and died, the third is redundant because the requisition itself is already company-checked, so it is an equivalent change), 31 of 31 web mutations killed (one survived first, closing the dialog while saving, because the test only clicked the disabled Cancel; it now presses Escape and the cross too). Not verified in a browser. Tests:
    `services/gateway/tests/requisition-review-add-remove.test.ts` (real Postgres through the real mutations and the real schema, 33 tests),
    the updated rules test in `requisition-organizer-review.test.ts`, web `OrganizerReviewLines.test.tsx`, `AddReviewItemModal.test.tsx`
    and the parity test in `OrganizerReviewPanel.test.tsx` (now reads both sources). Related to #115 (the review), #36 (a history that
    keeps only ids), #44 and #45 (what hangs off a line), #21, #74, #112 (the admin-only edit path this does not use).

117. **Covering a shortfall from stock inside the review: reserve now, make the Store Out only after the approval, and one shelf per
    line.** The user wanted every case of the review settled ("a solid flow"), and the last one was an item that turns out to be on
    the shelf. Design, chosen by me and stated in the answer (not asked): the organizer lowers a purchase (the quantity he does not
    buy is the SHORTFALL: ordered, minus stock, minus bought) and covers all or part of it from stock instead of accepting it as
    short (`takeReviewLineFromStock`, `putBackReviewStock`, migration 332 `po_lines.review_stock_qty/by/at`). A line bought in full
    that should come from stock entirely is "send back to Items Bought with that purchase removed, then resolve from stock" (the
    existing path), because a purchase has a receipt and a vendor and a real purchase is not quietly replaced. It counts as a change
    a PO Admin approves (`stocked` in `ReviewCounts`, "N items were taken from stock").
    (a) *Reserve at once, make the Store Out at the approval.* The Items Bought "resolve from stock" reserves the stock AND makes the
    draft Store Out immediately, which is right there (the requisition is approved). In the review nothing is approved yet, and a
    draft Store Out can be confirmed by a store keeper, which issues stock to the project and charges it. So the review only reserves
    (nobody else can take it) and marks the quantity; `forkChildPurchaseOrders` calls `coverRequisitionStockLines` (idempotent: only
    the part no Store Out covers yet) when a line was taken from stock, in the same transaction as the purchase orders. Undo is then
    just releasing the reservation and restoring the line: no Store Out line to delete. The one hole: a buyer's resolve-from-stock
    after a send-back covers the WHOLE uncovered quantity, including what the review reserved, so a Store Out can exist before the
    approval; "Put back" refuses in that case, naming the Store Out.
    (b) *One shelf per line.* A line has one `source_location_id` and its Store Out is drawn from it (the existing resolve overwrites
    it). Taking more for a line that already draws from another shelf would silently move the earlier quantity's source, so it is
    refused with "take the rest from the same one". Put back keeps stock the inventory check had given the line (only what this review
    took goes back) and clears the shelf only when nothing is left.
    (c) *The same checks as the other two ways in.* The location must be the company's, the central warehouse's, or a company the caller
    has a role in (same rule as the inventory check and resolve-from-stock), and not a virtual location (#105: a Virtual Consumption
    "reservation" is meaningless); the available quantity (on hand minus reserved) is read under a row lock on the balance; a custom
    item has no stock. Who may: the organizer or an admin, in Organizer Review only (`canActOnReview`).
    (d) *Marks survive a send-back (and the old behaviour was a hole).* #115 cleared the edited-purchase marks on a send-back so an edit,
    sent back and returned, no longer needed approval. That is fixed here with the quantity / currency work: nothing the organizer
    changed is forgotten, and `review_stock_qty` stays too.
    (e) *Quantity and currency were the first gap the real use found (migration 331).* Any quantity above zero is accepted (the line's
    ordered quantity follows what was bought when the purchase orders are made, a shortfall becomes an accepted short), and a currency
    can be changed; the PO Admin approves it, seeing "was / now". Both live in `settleLineQuantity` and
    `settleReviewLineQuantitiesGW` (the fork), the coverage gate is skipped in the review (`skipCoverage`), and the review's per-currency
    "was" totals read the ORIGINAL currency. Details are in the tests of `requisition-organizer-review.test.ts`. A parameter used in two
    expressions needs a cast (`$2::numeric`, #57 trap (a)); the first run of put back failed on exactly that.
    (f) *Not built.* A line bought in full going entirely to stock without a send-back (see above); the Store Out is not confirmed here
    (a store keeper does that after the PO Admin's approval and the stage Sourcing, as for any stock-covered line); a second warning for
    stale stock cost (#111) is not repeated in the review, the stock levels are not shown per location in the dialog (the server refuses
    an insufficient shelf with the numbers), and nothing was looked at in a browser.
    Mutation-checked: 16 of 16 backend mutations killed (one first read as surviving only because that run covered a single test file; the rules test in the other file kills it). Tests: `services/gateway/tests/requisition-review-add-remove.test.ts` (block
    "taking part of a line from stock", real Postgres through the real mutations: reserve, mark, no Store Out yet, approval makes it once,
    too much, nothing left, two parts, shelf cannot give, virtual / unreachable / custom / second shelf, who and when, put back (also with
    inventory-check stock and with an existing Store Out), marks through a send-back and a rejection, removal releasing the reservation),
    `requisition-organizer-review.test.ts` (rules), web `TakeFromStockModal.test.tsx` (13), the "taking part of a line from stock" block in
    `OrganizerReviewLines.test.tsx` (13) and the key-parity test of `OrganizerReviewPanel.test.tsx`. Related to #44, #105, #115, #116.

118. **A step that is "remove the purchase, then take from stock" must be one transaction, must keep what it deleted, and has a side that
    cannot be undone.** After #117 the user asked what to do when a line that was bought in full should come from stock (their screen:
    cash purchases of one unit each). The only road was a send-back with the purchase removed and the buyer's resolve-from-stock, which
    is a long way for a one-unit item. `replaceReviewPurchasesWithStock` (the "Use stock instead" button, migration 333
    `po_lines.review_replaced`) does it in one step: the line's purchases and their receipts are removed, what they were is kept on the
    line, and the line's whole remaining quantity (ordered minus what stock already covers) is reserved from the shelf. It counts as a
    change a PO Admin approves (`review_stock_qty` is set, so `stocked` counts it), the buyers are told (the existing
    `REQ_REVIEW_LINE_REMOVED` notice, with its own words), and the Store Out is made only after the approval, as for Take from stock.
    (a) *Reserve BEFORE deleting, in the same transaction.* The shelf's availability is read under a row lock; when it cannot give the
    whole quantity the call throws and the purchase AND its receipt are still there (a test reads both afterwards). Doing the deletes
    first and the reservation last would have been correct only if the throw rolled back, which it does here, but the order also keeps
    the failure message from describing a state that never existed.
    (b) *What it deletes is kept for the approver, as it was when the review began* (a purchase the organizer had already edited keeps its
    original quantity, price and currency in the snapshot, `COALESCE(review_original_*, current)`), in the same shape the removed lines
    use, so the page draws both with one block. The review's per-currency "was" totals read these snapshots too (a line added in the
    review contributes nothing to "was": it was not part of what was bought when the review began), and removing the line afterwards
    carries them into the removed-line record, otherwise a line replaced and then removed would show an empty purchase list.
    (c) *The one thing it cannot undo.* "Put back" restores a line to its state before the stock was taken, but the purchases are gone, so
    putting the stock back would leave the line covered by nothing (and the fork would silently leave it unresolved). It is refused for a
    replaced line, with the road back named (send the requisition back to Items Bought to buy it again), and the page hides the button.
    Say what cannot be undone in the dialog text before the click, not only in the refusal after it.
    (d) *Two checks, two mutations: one helper each.* Taking from stock and replacing purchases need the same location rule (the company's,
    the central warehouse's or one the caller has a role in; never a virtual location) and the same reservation (available quantity under a
    row lock, refusal with the numbers). They were first written inline in the take mutation; the second user made them
    `assertReviewStockLocationGW` and `reserveReviewStockGW` instead of a copy (the two-paths-for-one-thing rule, #23).
    (e) *A test that "failed" after an unrelated change was a tie, not a bug.* After the fork both purchases sit on line 1 of their own
    purchase order, so `ORDER BY line_number` has no order, and a test that took `[first]` read whichever row the heap returned (it passed
    with my changes stashed, failed with them, and passed again when the test found its purchase by id). A result that flips when you
    stash is not proof the code is at fault: look for an ordering that depends on physical row order (#35).
    (f) *Not built.* A line with nothing bought uses Take from stock (the refusal says so); the replaced purchases are not shown on the
    requisition's own Lines table, only in the review; "Use stock instead" for a custom item is refused (no stock to use).
    Mutation-checked: 28 of 28 backend mutations killed (one first survived because no test edited the quantity before replacing; it has one now). Tests: `services/gateway/tests/requisition-review-add-remove.test.ts` (block
    "use stock instead of the purchases": the whole replacement, the review totals, an edited purchase kept as it was, approval makes the
    Store Out and a purchase order for the other line only, short mark cleared, the buyers told, the refusals, nothing removed when the
    shelf cannot give it, a second shelf, an existing Store Out, who and when, Put back refused, removal after a replacement, a
    send-back), web `TakeFromStockModal.test.tsx` (replace mode) and the "use stock instead of the purchases" block of
    `OrganizerReviewLines.test.tsx`. Related to #44, #105, #115, #116, #117.

119. **Two tables for one thing: the review drew its own table next to the Lines table, so the same line was read twice.** The user,
    with a screenshot of an organizer review ("Review what was bought" above the Lines table): "can we merge the review table with the
    existing lines table". Both showed the item, quantity, price, total and what was bought. They differed in grain: the review had one
    row per PURCHASE (a line bought from two vendors was two rows), the Lines table one row per LINE. Done (web only, no server or
    permission change; the gates `caller_can_edit` / `caller_can_approve` still come from the server):
    (a) *One controller, pieces for the page.* `components/procurement/OrganizerReviewPanel.tsx` now exports `useOrganizerReview`
    (every state and mutation; called by `RequisitionDetail` before its early returns, null-safe), `ReviewPurchasesCell` (the Lines
    table's Bought cell during the review: each purchase with vendor, quantity @ price, total, what it was, Changed / over-tolerance
    badges, receipts, who bought it and its own Change button, edited in place), `ReviewActionsCell` (the last column, "Status": Take
    from stock, Use stock instead, Put back, Remove item, the Added badge), `ReviewRemovedLines` (under the table: a removed line has no
    row) and `OrganizerReviewPanel` (the slim card, the dialogs and the action bar, now `{ ctl, barSlot }`). The page builds the cells
    only while `reviewCtl.active` (the two review statuses and a `review` from the server), so every other status draws exactly the Lines
    table it did.
    (b) *A column that is the input cannot be switched off* (#76a): Bought and the review column are in `lockedLineColumns` while the
    review is on; the earlier pricing columns (inventory cost, store, market, verified price) start switched OFF in the review so the
    table stays readable, and the Columns menu still offers them (a person's own saved choice wins). The review column exists only for
    someone who can act or when a line was added.
    (c) *Whole-line actions are per line, not per purchase.* Use stock instead and Remove item used to hang on the first purchase row
    (`firstOfLine`); with one row per line they are drawn once, and step aside while one of the line's purchases is being edited.
    (d) *Dead strings go with the table.* Six `req.review.*` texts (item, vendor, total, receipts, nothingBought, noPurchase) were only
    headers and the empty state of the old table; the test that fails for a text nobody uses made them leave both locale files. A
    key the page itself uses (`req.review.state`, the column header) must be in that test's source list.
    (e) *Tests.* The panel tests now render a small harness (`__tests__/reviewHarness.tsx`: the hook, the card and a Table of the two
    cells) instead of a table of their own; 84 of 87 passed unchanged, three were about the old table. The page test asserts one table on
    the page, the review inside the line's row, who sees the buttons, the default columns and the other statuses unchanged. Six new tests
    cover a line with two purchases in one row, the Total column and the removed-lines block. Mutation-checked: 29 mutations, all killed (three survived at first and each named a missing test: the not-bought note on a line with no purchase, and the removed-lines block outside the review and on the page).
    (f) *"It looks like a mess" was the first layout, and only a photograph showed why.* The first cell was a wrapping row of badges, a link,
    the buyer and a Change button, so every purchase had its buttons in a different place, the Total column (the estimate: 1,000) beside a
    purchase of 15,000 disagreed, and on a phone the half-width field squeezed each purchase to a few characters. Now each purchase is one block (quantity
    @ price = total, vendor and buyer, what it was, then View receipt and the badges, with Change top-right), a hairline separates a line's
    purchases, the whole-line actions are one column of equal buttons, the Total column sums what was bought per currency
    (`reviewLineTotals`) while the review is on, and the Bought cell is `mobileFullWidth`. Checked in a login-free page of the real cells
    (`scratchpad/review`, esbuild + headless Chrome: desktop, dark, phone) before showing it. A saved Columns choice beats the new default, so a
    person who had switched Inventory cost on will still see it.
    NOT done: the real page with real data and Arabic; the phone layout was only checked in that standalone page. Related to #76 (the table cell as the input), #115 to #118 (the review).
    Later the same day: the line's buttons were rearranged (Change sits first under the purchase text, Remove item is an outline button, the column is `mobileFullWidth` so on a phone they are two to a row under the purchases and the bottom bars stack their buttons, `StageActionBar stackButtonsOnPhone`), and the stock dialogs list the stores that hold the item (the existing `requisitionStockAvailability` query, not `product.balances`, which is company-scoped and misses the central warehouse). Then #120.

120. **A step that deletes rows and keeps only a text summary cannot be undone; store the whole rows when a step must be reversible, and
    refuse the undo when anything touched the line since.** The user, looking at a line in the organizer review that "Use stock
    instead" had already replaced: "what if I want to cancel this while it's still in review" and "what if I want to grab half or a third
    of the quantity from inventory". The first had no answer: #118 deleted the line's purchases and their receipts and kept only
    `review_replaced` (vendor NAME, quantity, price, currency, "had a receipt"), which is enough for the approver to read and not enough to
    rebuild a purchase (no vendor id, no receipt file), so Put back was refused for a replaced line and the only roads back were Remove
    item (deletes the whole line) or a send-back. The second was possible only in two steps (Change the purchase down, then Take from
    stock for the shortfall), and not at all on a line already fully replaced.
    Fix (migration 334, `po_lines.review_stock_undo` JSONB, an array of operations): each "Use stock instead" writes one entry holding the
    line as it was (`line_before`), what the line covers from stock afterwards, the purchases it REMOVED as full rows
    (`to_jsonb(po_line_purchases)` plus `to_jsonb(document_attachments)` of their receipts), the purchases it only REDUCED (their old
    quantity and review "was" marks), the quantity reserved and where, and how many `review_replaced` summaries it added.
    `undoReviewStockInstead` reverses the LAST entry: it puts the rows back with `INSERT ... SELECT * FROM jsonb_populate_record(NULL::table,
    $1)` (so a column added to either table later is carried without editing the code; the receipt attachment goes in BEFORE the purchase
    because the purchase points AT it, #21), restores reduced quantities and marks, releases the reservation and restores the line.
    It refuses, naming why, when the line was touched since (`undoBlockedReason`: the quantity covered from stock or a reduced purchase no
    longer holds what the operation left, otherwise restoring old rows would overwrite what the organizer did afterwards), when a Store
    Out exists for the line, or when a receipt file is gone. A send-back clears every entry (the buyers record the purchases again, so the
    saved rows would no longer match anything). Lines replaced before this migration have no entry and keep the old behaviour. Put back
    is refused for a line that has an entry (it would leave the line under-covered) and says to undo instead.
    Part of a line: `replaceReviewPurchasesWithStock` takes an optional `qty`. Left out, or the whole remaining quantity, it is the full
    replacement as before. Less covers only that much: first the part never bought (the shortfall) needs no purchase to change, the rest
    comes off the purchases NEWEST first (`planPurchaseReduction`, `splitStockQuantity` in `lib/reviewStockUndo.ts`), a purchase nothing is
    left of is removed with its receipt, and a reduced one keeps its vendor and receipt and gets its "was" mark like a Change. The
    dialog has a quantity box in both modes and compares each store's quantity with the part chosen, not the whole line.
    How to spot the class: a "replace / merge / convert" action that deletes rows and logs a string; ask whether anyone will ever want to
    reverse it, and if so keep `to_jsonb(row)` of everything it deletes in the same transaction.
    Traps met. (1) A mutation runner that spawns vitest from node gave "91 failed" for EVERY mutation: the web suite fails there even
    unmutated (duplicate React, `Cannot read properties of null (reading 'useState')`), so each mutant looked killed. Run the unmutated
    command through the same runner first; here the web runs go through PowerShell with node only applying the patch
    (`mutate-web-step.mjs apply <i>`, restore from a saved copy), and the real kill counts were 1 to 3 per mutant. (2) A heredoc turned
    `\r\n` inside a generated script into real newlines and the script did not parse (#69 again): write scripts with the file tool.
    (3) A new test helper used the name of an existing top-level helper for a different label; rename the nested one.
    Not done: the Store Out / stale-cost checks are not repeated in Undo beyond the Store Out refusal; the buyers are not told when a
    replacement is undone (the log has `review_stock_undone`); nothing was looked at in a browser. Tests:
    `services/gateway/tests/review-stock-undo-rules.test.ts` (14, pure rules), `requisition-review-add-remove.test.ts` ("part of a line
    from stock, and undo", real Postgres through the real mutations: one and two purchases, newest first, shortfall first, whole quantity,
    refusals, approval makes a Store Out for just the part, undo of a full replacement compares the purchase row column for column,
    undo of a part, two stacked operations, undo then a different part, each refusal, send-back clears, another company), web
    `TakeFromStockModal.test.tsx` and `OrganizerReviewLines.test.tsx` (quantity box, hint, qty sent only when smaller, Undo button gates).
    Mutation-checked: 13 backend and 11 web, all killed. Related to #115 to #119, #21, #36, #118.

121. **A review table that shows everything about every line at once is busy; one status per line, one menu, and details on demand,
    with the actions kept in ONE list.** The user, after #115 to #120: "its busy and confusing now for both mobile and desktop." On the
    screen with four lines each row carried up to 12 pieces of text and controls (two or more full-width buttons, Change, View, badges,
    was / now lines, stock notes), ten columns of which at least four meant nothing in the review, and a "Double-check the store price"
    banner that belongs to the inventory check. A clickable mockup (an Artifact with the same four lines) was agreed first, then built:
    (a) *One status per line.* `reviewLineChips(line)` decides what a line shows: Needs attention (an over-tolerance purchase nobody has
    signed off, the only thing that blocks the review), Added, From stock, Not fully bought, Changed; a line nothing happened to says
    As bought, From inventory (the inventory check covered it) or Not bought. Several can apply, so the cell shows every one that does.
    (b) *Details only when opened.* The Bought cell keeps `qty @ price`, vendor, buyer, Change and the "Taking N from stock" line;
    everything else (what it was before, each purchase's total and receipt, the over-tolerance flag, what stock replaced, what is not
    bought, the added-item warning) is `ReviewLineDetails`, drawn under the row by the Table's own `renderExpanded` when the arrow is
    pressed (`ctl.expanded`). (c) *The rare actions are a ⋯ menu.* `reviewLineMenuItems(ctl, line, t)` is the ONE list (Use stock
    instead, Take from stock, Undo, Put back, Remove item, each with exactly the old conditions); the desktop `RowMenu` and the phone sheet
    both read it, so they cannot drift (#23, #24). `RowMenu` gained an optional `ariaLabel` (default unchanged), so the button is named
    "More actions for <item>". Nothing the buttons used to say is lost: the per-line `aria-label`s are gone because the menu button now
    carries the line's name, and six now-unused strings were removed from both locale files (the key-parity test fails for an unused one).
    (d) *A summary line above the table* (`ReviewSummaryStrip`): Items, Needs attention, Changed, Added, From stock as counts, and Removed
    as a chip that opens the removed-items list (a removed line has no row). The list moved from under the table to behind that chip. The
    labels are "Changed: 1", not "1 changed", on purpose: no plural forms, so Arabic needs none.
    (e) *Fewer columns by default.* During the review Handled by, From stock and Notes start switched off (with the earlier pricing
    columns); the Columns menu brings every one back, and Notes can be switched off only during the review (every other stage keeps it
    always on). The Status column is now drawn for everyone, the approver included, because the chips and the details are what the
    approver reads; only the ⋯ menu needs the right to edit.
    (f) *The store-price banner and the row tag are hidden during the review* (`isStaleLine` returns false while it is on; they still show
    at the other stages, and a test proves the fixture can show them).
    (g) *Phone: a compact card per line and a sheet.* `ReviewPhoneList` replaces the Table on a phone while the review is on: name and
    total, a one-line purchase summary, the chips and an arrow; a tap opens the shared `Modal` (a bottom sheet on a phone) with the status,
    the purchases with Change (the inline editor works inside the sheet), the details and the actions from the same menu list, plus the
    line's notes button the page passes in. The Columns button is not drawn on a phone in the review.
    Traps met. (1) *A runner that spawns vitest from a node script reported every mutation killed.* The web suite fails there even
    unmutated (duplicate React, `Cannot read properties of null (reading 'useState')`), so each mutant looked dead with the same count of
    failures. Run the unmutated command through the same runner first, and drive vitest from PowerShell with node only applying the
    patch (`mutate-web-step2.mjs apply <i>`, restore from a saved copy); the real counts were 1 to 19. (2) A mutation pattern that
    matched nothing ("NOMATCH 0") is not a result: the page file had been re-indented, so the pattern was rewritten from the live text.
    (3) *Wrapping JSX in a conditional re-indents the whole block.* Wrapping the Lines Table in `{!(isPhone && reviewCtl.active) && (` would
    have left ~150 lines of prettier errors in a legacy file; a small script re-indented only the two blocks I wrapped (the remaining
    findings there were already over width before). Check `git diff --stat` after. (4) `RowMenu` closes on a window resize, so a
    full-page screenshot (which resizes the window) never shows an open menu: take a plain viewport screenshot. (5) The browser kept the
    language in `localStorage`, so the next page of the same origin came up in Arabic: set the language explicitly on every harness load.
    (6) `fireEvent.mouseDown(document.body)` closes an open `RowMenu` in a test, so two lines' menus never answer one query.
    How it was checked: the real components in a login-free page (`scratchpad/review`: esbuild + headless Chrome) for desktop resting and
    opened, the ⋯ menu, dark, Arabic, a phone list and its sheet. Not verified: the real page with real data, a physical phone, Safari.
    Tests: `OrganizerReviewLines.test.tsx` (77), `OrganizerReviewPanel.test.tsx`, `RequisitionDetailReview.test.tsx` (29, including the
    phone view of the real page), `reviewHarness.tsx` mirrors the page; 26 mutations, all killed. Related to #76, #88, #98, #115 to #120.
    First look at the real page (the user's three screenshots, same day), three fixes:
    (h) *A cell whose parts wrap wherever they land looks different on every row.* The desktop Status column was one flex row with
    `flexWrap: 'wrap'`: chip, arrow and ⋯ ended up under the chip or beside it depending on the chip's width (the user highlighted
    the scatter). It is now a two-part grid (`review-status-cell`): the chips on the left, one under the other and left aligned
    (`ReviewStatusChips stacked`), the arrow and the ⋯ together on the right, centred on the row, with the column given a 170px
    minimum and the cell a 220px cap so a wide column cannot pull the two parts apart. Rule: give a cell with two kinds of
    content fixed slots, never a wrapping row.
    (i) *Phone sheet: the buttons of one purchase belong together.* Change was beside the purchase text and View sat in a Receipts
    block further down. `ReviewPurchasesCell sheet` draws each purchase as its text, then Change and View in one row of two equal
    columns (full-size buttons; one alone takes the row; "No receipt" stands where View would be), and `ReviewLineDetails
    omitReceipts` drops the Receipts block the sheet no longer needs (the over-tolerance badge moved up beside the purchase,
    since it lived in that block). The line's actions (`SheetActions`) are the ordinary ones two to a row
    (`auto-fit, minmax(140px, 1fr)`, one alone takes the row) and Remove item alone on its own row at the bottom, so the
    destructive button is never next to a harmless one. Still the same menu list as the desktop (`reviewLineMenuItems`).
    (j) *A step bar that covers the lines on a phone can fold.* `StageActionBar collapsible` (opt-in; only the two review bars use it):
    on a phone an arrow in the title row folds the bar down to its title (the status, the info button, its text and the buttons are
    hidden), and the spacer under the page follows the new height because the effect that measures the bar lists the folded state. It
    starts open and is not remembered; a desktop bar is never folded. Strings `req.detail.collapseStep` / `expandStep`.
    Traps met. The formatter re-wrapped a line a mutation pattern matched (`{status && !isFolded && <div ...>}`), so that mutation
    printed "NOMATCH 0" (not a result) until the pattern was rewritten from the live text; a test file that mocks a child component
    as an empty element (`EntityAttachments` here, text elsewhere) must assert that it appears, not its text. Tests: 12 in
    `OrganizerReviewLines.test.tsx` (the status grid, the sheet pairs and actions), 6 in `StageActionBar.test.tsx` (collapsible), 1 on
    the real page; 18 mutations, all killed. Not verified: the real page with real data, a physical phone.

122. **A step that reads "no buttons" for the person who made it, and a viewer built for one document reused for the one before it.**
    The user, a system administrator, opened a requisition in "PO Admin approval" and found no Confirm or Reject: "i am a system
    admin but no button". Not a bug at the time: the organizer of that requisition (REQ-2026-0059) was the same account, and
    `canApproveReview` (`lib/requisitionReview.ts`) deliberately refused the organizer even as an administrator (separation of
    duties, #115), with a page that only said "Waiting for a PO Admin" and nothing about why. I added a sentence explaining it and
    asked whether to keep the rule; the user answered "allow organizer to approve himself", so the sentence is gone again and the rule
    changed: `canApproveReview` is now just "an administrator or a PO Admin", organizer or not (an organizer who is neither still
    cannot, so the approval is never only the organizer's say-so as a plain user). Everything that mirrored the old rule moved
    together: the two mutations (`approveReview`, `rejectReview`) and their messages, `caller_can_approve`, and the My Queue SQL
    (`req.organizer_id IS DISTINCT FROM $2` removed, so an organizer-admin now sees their own approval in the queue); the approver
    notification still leaves the organizer out (they just submitted it and see the buttons). Lesson: when a rule is decided on the
    server, a screen that hides the action must say why, and a rule that exists in a lib, two mutations and a SQL copy has to be
    changed in all four. How to spot "I am an admin and the button is missing": compare the document's creator / organizer with the
    viewer before looking at roles. Tests: the pure rule and the organizer-admin approve and send-back cases in
    `requisition-organizer-review.test.ts`, the queue case, a plain organizer still refused in `requisition-review-add-remove.test.ts`,
    and the approver buttons in `OrganizerReviewPanel.test.tsx`.
    Same session: the status `review_approval` was renamed from "PO Admin approval" to **Re-approval** (en and ar, status label only;
    the button "Submit for PO Admin approval" and the log sentences keep the PO Admin wording because they name who acts).
    The Finance-audit receipts window (#103) now also opens for a requisition in its review, where no purchase order exists yet:
    `PoPhotoViewer` takes `requisitionId` instead of `poId`, reads the requisition's purchases (`REQUISITION_PHOTOS_QUERY`) and each
    purchase's receipts as `po_line_purchase` attachments (one query per purchase, a failing one is skipped), and shows them under
    Buyer Receipts named "#line description · vendor"; route `/viewer/requisitions/:id/photos`, `openRequisitionPhotoViewer` (its own
    window key, so a requisition and a PO with the same id never share a window), `OpenPhotosButton requisitionId` and
    `PhotoPipPortal requisitionId`; the button sits beside the review summary on a desktop only (a phone cannot float a window).
    Not covered by a test: the floating (picture-in-picture) portal of the requisition page; verified only by reading and by the PO's
    own tests. Tests: `RequisitionPhotoViewerPage.test.tsx` (9), the "receipts window" block in `RequisitionDetailReview.test.tsx`,
    `OpenPhotosButton.test.tsx`, `poPhotoViewer.test.ts`; 10 mutations on the viewer and its wiring, 9 killed (the survivor, skipping the PO queries when a requisition is shown, is equivalent: with no `poId` the id is
    empty and the same `skip` applies). Related to #103, #115, #121, #24.
    **Same day, flagging lines when sending the review back.** The approver can now tick lines in the Re-approval table (a tick
    column on a desktop, a "Flag this line for the organizer" box in the phone sheet) and give each its own reason, as at the
    approval stages; `rejectReview` takes optional `lineFlags` (`applyLineFlags`, `flagged_from_status = 'review_approval'`, one
    transaction with the move back), unlike the other reject mutations where a flag is required, because a rejection can be about
    the whole requisition. With flags the overall reason can stay empty (the lines' reasons are composed); a flagged line without
    its reason holds the button back. The organizer sees a "Flagged" status, who flagged it and why in the line's details;
    resubmitting marks them "Flag answered" (`markAllOpenFlagsAddressed`); when the review ends (confirm or approve, in
    `forkChildPurchaseOrders`) the review's own flags are resolved, so none hangs on a requisition in Sourcing; a PO Admin may also
    resolve one by hand (`resolveLineFlag`, which only knew the other two origins). Flags of other steps are never touched.
    Same family as #24 (a gate and what mirrors it): the web tick column reads `caller_can_approve` from the server and keeps no rule
    of its own. Tests: gateway `requisition-organizer-review.test.ts` (10 more, real Postgres incl. the real schema), web
    `OrganizerReviewPanel.test.tsx` (11 more) and `RequisitionDetailReview.test.tsx` (4); 21 mutations, all killed.
    **My lint check of my own hunks was vacuous for a while** (the diff paths carried `apps/web/` and the lint paths did not, so
    nothing ever matched and it printed "0 findings"): it found real prettier and `!` findings once the prefix was fixed, and
    `formLookCoverage` caught a labelled `Textarea` without `field`. When a check reports 0, make it fail once on purpose.
    Dev needs the gateway restarted for the new argument.

123. **A sign-off between two approvals: who may decide, what a "no" means, and every place that mirrors the gate.** The user, last
    thing on the review: when the organizer took items from stock, "the store keeper has to approve" in Re-approval BEFORE the admin,
    "give him permissions to see and act there", and "the store out and the PO make them happen after admin approval". Decisions (the
    user's answers to three questions): one sign-off (not per line); the store keeper CANNOT send the review back, a "no" is a reason the
    administrator reads and the administrator has the final say (only he sends it back to the organizer); the same people as the inventory
    check (a store_keeper position holder whose scope covers the requisition, `userHasPositionForRequisitionGW`, plus administrators); and
    the administrator's Approve is blocked until the store keeper has signed. Nothing needed changing for "Store Out and PO after the
    admin": `forkChildPurchaseOrders` already makes both, only in `approveReview` (the sign-off itself makes neither; a test checks it).
    Design (migration 335: `requisitions.stock_review_status` NULL / approved / rejected, `_by`, `_at`, `_reason`). The step exists only
    while a review item was taken from stock (`reviewNeedsStoreKeeper`: `stocked > 0`, the same count that already forces a PO Admin);
    with none there is no store keeper step and nothing changes. `approveReviewStock` / `rejectReviewStock` (one function,
    `decideReviewStockGW`: role gate, row lock, log rows `approve_stock_review` / `reject_stock_review`, notice to the approvers);
    a store keeper may change their mind until the administrator acts; `approveReview` refuses with the reason (`stockGateReason`, pending
    or rejected); every new submission and every send back clears the decision (a stale approval must never carry into a new round).
    `RequisitionReview.stock_review` and `caller_can_decide_stock` are decided on the server and the page keeps no copy (#24). The rule
    lives in four places that must agree: the lib, the mutation gate, the My Queue SQL (a store keeper sees the requisition until they have
    signed, `req.stock_review_status IS DISTINCT FROM 'approved'`) and the page flags. New notice `REQ_REVIEW_STOCK_APPROVAL_REQUIRED`
    (needs a worker case, #60: the guard test covers it).
    Page: the Re-approval bar shows the store keeper "Approve stock" / "Reject stock" (a reason dialog), the administrator a disabled Approve
    with what is holding it ("Waiting for the store keeper..." or the rejection and its reason, with Send back still open), and the card
    says who signed. Traps. (1) Adding a gate breaks every older test that approved a review with stock in it (4 tests in
    `requisition-review-add-remove.test.ts`); a `signStock` helper signs as an administrator where there is stock, and the gate has its
    own tests. A rule that blocks an existing action is a fixture change in every suite that performs it (#112). (2) A mutation that
    removed the reset on submission SURVIVED because the send back also resets: it is defence in depth, so a test plants a stale
    `approved` row and submits. (3) A "the administrators were told" check passed without the notice, because the submission had already
    sent one of the same type: match on the body. (4) Not done: the My Queue row still words a store keeper's item as "Approve the changes"
    (the queue knows the status, not which role the row is for); a store keeper who is not an approver sees no line ticks (flagging is for
    the one who can send it back). Tests: `requisition-review-add-remove.test.ts` (14 new, real Postgres incl. the real schema and the
    queue), `OrganizerReviewPanel.test.tsx` (12 new); 22 mutations, all killed. Apply migration 335 to dev AND test (#11); restart the
    gateway and worker. Related to #24, #60, #112, #115, #117, #122.

124. **A discount recorded next to a price: one price has to count everywhere, and "price" in the review has to mean that one.**
    The request (Items Bought): "a new field in each item row, price after discount, because some vendors give discounts; when it
    is filled the system counts it toward the total and the actual price becomes only informational." The example that settled the
    reading: quantity 5, actual price 42.50 USD, price after discount 40 USD, PER UNIT (212.50 becomes 200.00). I first read 42.50
    as a line total, because my own earlier example had printed "5 @ 8.50 = 42.50"; asking cost one message and avoided building a
    line-total field. When a user's example repeats a number you wrote, check which reading they mean before designing.
    Design (migration 336): `po_line_purchases.discounted_unit_price NUMERIC(20,4)`, nullable (NULL = no discount, every older
    purchase unchanged), with a CHECK that it is above 0 and not above `actual_unit_price`. The quoted price stays on the purchase
    as information; the price that counts is `COALESCE(discounted_unit_price, actual_unit_price)`, written once
    (`services/gateway/src/lib/purchaseDiscount.ts`: `effectiveUnitPrice`, `effectivePriceSql`, `discountedPriceProblem`) and
    mirrored for the page (`apps/web/src/lib/purchaseDiscount.ts`, pinned to the server file by a test). A discount is per purchase,
    in the purchase's own currency, nothing is converted, and the quoted price is NOT carried to the child PO line (the PO line
    holds the price that counts in both `unit_price` and `actual_unit_price`; keeping the list price there would need another column).
    Where the price is read, and what each does with the discount (nine places, found by grepping `actual_unit_price` and
    `po_line_purchases`, not by the screen the user named): the fork that makes the child POs (price, line total and PO total); the
    over-tolerance check at `recordLinePurchase` and again in `editReviewPurchase` (judged on the price that counts, so a quoted 42.50
    against an approved 40 with a 41 ceiling is over tolerance alone and fine after a discount of 40); the review's per-currency "was"
    and "now" totals; the snapshot kept for a removed line and for purchases replaced by stock (they record the price that counted,
    so the approver reads what was bought); the added line's own price and approved price; the Lines table's Total during the review;
    and every place the page prints a purchase. The undo entry for "Use stock instead" keeps the whole row (`to_jsonb(plp)`) and
    rebuilds it with `jsonb_populate_record`, so the new column rode along with no change there.
    Rules that were decisions, not accidents. (1) In the review, "price" means the price that counts: `review_original_price` holds
    what counted when the review began, so adding or removing a discount is a price change a PO Admin has to approve, while changing
    only the quoted price under an unchanged discount changes nothing that counts and is saved as information (no approval, no
    "was"). (2) A discount equal to the quoted price is accepted (no saving, harmless); above it, or zero, is refused by the page
    (inline, before anything is sent), by the server (a sentence) and by the database. (3) On the edit mutation the argument is
    "given or not": `'discountedUnitPrice' in args` tells an omitted argument (keep) from `null` (take the discount off); the page
    sends the key only when it changed, so an edit that does not touch the discount sends no key. A first read of this as
    `args.discountedUnitPrice ?? current` would make a discount impossible to remove (mutation-checked).
    Traps met. (a) The discount box reused the price box's "Currency" accessible name, so five older page tests that find the price's
    currency by that name saw two; the second pill has its own name. (b) Two of my first gateway tests never reached the review: one
    bought only one of two lines, one recorded an over-tolerance purchase, which holds a requisition at Items Bought until someone else
    signs it off (`tryAutoFinishBuying`); buy every line, and sign off an over-tolerance one, before expecting "organizer_review".
    (c) The review harness table has no Total column (the page draws that), so a row-total assertion belongs on the pure
    `reviewLineTotals` function, not on the harness row. (d) A shell heredoc with an apostrophe and backticks in the middle of a script
    failed to parse and wrote nothing (#69 again): test files and patch scripts go through the file tool.
    Not done: the "Apply to all items" batch card shares only the vendor and the receipt, so a discount is entered on each line's own
    card (a shared discount makes no sense across different items); the quoted price is not on the child PO page; a discount given as a
    line total is not an input. A DISCOUNT PERCENTAGE box was added later (2026-12-01): beside Price after discount on the Items Bought entry card, kept in sync both ways (typing a percentage fills the price after discount, from the actual price, to 4 decimals; typing the price shows its percentage; changing the actual price re-applies a typed percentage). A percentage off the line total is the same percentage off the unit price, so the server and the database are unchanged and the percentage is still never stored; a percentage of 0 or 100 and over is refused on the page before recording (it would otherwise leave the price empty and drop the discount silently). Not tried in a browser; no tests were run or written for it. Not verified in a
    browser or in Arabic. Needs migration 336 on dev AND test (#11) and the gateway restarted.
    Tests: `services/gateway/tests/purchase-discounted-price.test.ts` (real Postgres through the real mutations and the real schema,
    20: the user's example, tolerance with and without a discount, refusals leaving nothing written, the database CHECK, both prices
    through the schema, the review totals, the fork's line and PO totals, every Change case including removing a discount and "back to
    the start is no change", the added line, the removed-line snapshot), `apps/web/src/lib/__tests__/purchaseDiscount.test.ts`, the
    "price after discount" blocks in `ItemsBoughtPage.test.tsx` (9), `OrganizerReviewPanel.test.tsx` (10) and
    `AddReviewItemModal.test.tsx` (6). Mutation-checked: 13 backend mutations (fork, tolerance on record, review totals was and now, discount storage, each of the three validations, edit current and next price, removing a discount, the added line, the removed-line snapshot), all killed; the web side was covered by tests only. Related to #6 (a total with several writers), #56 (an approved edit that
    rewrites one copy of a value), #74 and #115 to #118 (the review).

125. **A new list on a screen that already has a sibling: reuse the query that exists, take the labels from the screen that already names
    the data, and gate it by the key the full page uses.** The request: "under projects, Procurement, add a new tab named Requisitions
    that lists all requisitions of that project, same as the Purchase Orders tab." Found before building: the gateway's
    `requisitions(projectId)` query already exists (company scoped, branch scoped like the Requisitions page, newest first, up to 2,000),
    so no backend change and no migration. The Procurement tab (`ProjectDetail.tsx`) has sub-sections kept in `procSection`
    (Purchase Orders, Manufacturing Requests, Store Out); Requisitions is a fourth, placed after Purchase Orders, and the default
    section is still Purchase Orders.
    What it does. A count ("2 requisitions", six Arabic plural forms) and a "+ New Requisition" button (the same right as the Purchase
    Orders section's button, `canEdit.procurement`, going to `/procurement/requisitions/new?projectId=`), then a table on a desktop
    (number, purpose, organizer, created, status) or cards on a phone; a row opens `/procurement/requisitions/:id`. The drawing is its own
    component (`components/projects/ProjectRequisitionsList.tsx`, props only), because ProjectDetail has no render harness; the
    page-side wiring is pinned at the source (`projectDetailRequisitionsWiring.test.ts`, with `between(from, to)` so a check cannot be
    satisfied by an unrelated part of a 36,000-line file).
    Decisions. (1) *Permission.* The tab section, and the query behind it, need `procurement.po.view`, the key that guards the
    Requisitions route; the server query itself checks nothing but login and branch scope, so without this a project member could read,
    on this tab, a list the Requisitions page would refuse them. The Purchase Orders section needs no such key because it reads the
    project's own `recentPos`; if the two should match, widen or narrow this one deliberately. (2) *Labels.* Purposes are named with
    `req.purpose.<value>` (Project Supply, Direct Supply...) exactly as the Requisitions page names them; `enumLabel` alone would have shown
    the raw word `project`, because `project` is not an `enum.*` key (only `direct_supply` is). Status uses
    `getRequisitionStatusLabel` and `getRequisitionStatusVariant`, the same as the Requisitions page. (3) A row is a keyboard link
    (`role="link"`, Enter and Space), unlike the Purchase Orders rows beside it, which are click-only `div`s; those were left as they are.
    (4) The chevron is an SVG, which the browser does not mirror in Arabic, so it flips by hand with `useIsRtl()` (#25).
    Traps met. (a) *A mutation or a test pinned to a text the formatter had already rewritten.* `eslint --fix --fix-type layout` on a new
    file re-wraps long lines, so a patch script written against the text I had typed matched nothing ("matched 0 times") and the
    first script of the pair never ran at all; read the file after a fix, and patch with the Edit tool when the text moved. (b) The
    type-aware lint rules refuse `!` after an index read (it changes nothing without `noUncheckedIndexedAccess`) and an
    `any`-typed `vi.fn()` in a new test file; type the mock (`vi.fn<[string], unknown>()`) and a locale as
    `Record<string, Record<string, Record<string, string> | undefined> | undefined>`, then guard instead of asserting. (c) `||` for
    "empty falls back to a dash" is flagged by `prefer-nullish-coalescing`, and `??` would not catch an empty string; spell it out
    in a small `orDash`. (d) A shell heredoc with apostrophes in the middle of a command line failed to parse (#69): scripts and tests
    go through the file tool.
    Not done: Purchase Orders rows were not changed to be keyboard links; the list shows no amounts (a requisition has no total of its
    own until it is priced, and the Requisitions page does not show one either); no filter or search on the tab (a project rarely holds
    more than a few dozen); a project with more than 2,000 requisitions would be cut at the server's limit. Not verified in a browser or
    in Arabic. Tests: `components/projects/__tests__/ProjectRequisitionsList.test.tsx` (16: count and plural, rows, dashes for missing
    values, headings, empty state, click and keyboard, who sees the button, phone cards, the arrow in Arabic, every string in both
    languages and all six Arabic plural forms) and `pages/projects/detail/__tests__/projectDetailRequisitionsWiring.test.ts` (4).
    Mutation-checked: 12 mutations (the button's right, a click, Space, phone cards, the empty message, the mirrored arrow, a missing number, and on the page the permission on the query, the project filter, the permission on the list, who may create, the sub-nav entry), all killed; one survived first (a missing number could render empty) and got a stricter assertion. The mutation runner must call vitest from the shell, not spawn it from node (the web suite fails there even unmutated, duplicate React). Related to #12 (check what exists before building), #25 (RTL), #73 and #82 (a component exported for a page with
    no harness), #104 (a list that is a link).

126. **A filter on a list the page already loads whole: do it in the page, drop what no longer matches, remember it, and name the status
    the way everything else does.** The request: "add filtering to both requisitions and purchase orders under project procurement, I
    want to see rejected and filter the statuses." Checked first, so nothing was built on a guess: the project's POs (`recentPos`,
    one subquery of the `project` query) have NO status filter in SQL, and the requisitions query excludes only `deleted`, so rejected
    and cancelled ones were already on the page, just unlabelled and unfilterable. No backend change, no migration.
    What it does. Above each list (Purchase Orders and Requisitions of a project's Procurement tab) a row of chips: **All** with the total
    and one chip per status that actually occurs, each with its count, in workflow order with Rejected right after the live statuses and
    before Cancelled. Ticking several shows all of them; ticking none shows everything; "Showing 2 of 5" appears beside the count only
    while something is ticked. The count in the header and the sub-navigation stay the totals. With one status only there is nothing to
    choose, so no chips are drawn. The Requisitions section got it inside `ProjectRequisitionsList`; the Purchase Orders list is still
    inline in `ProjectDetail.tsx` (no render harness), so it uses the same pieces and is pinned at the source.
    One set of pieces, so the two lists cannot drift: `lib/projectProcurementFilter.ts` (`statusOptions`, `effectiveSelection`,
    `filterByStatus`, `toggleStatus`, `REQUISITION_STATUS_ORDER`, `PO_STATUS_ORDER`), `hooks/useStatusFilter.ts` and
    `components/projects/StatusFilterChips.tsx`.
    Rules worth keeping. (1) *An old filter must never hide every row.* The selection is remembered for the browser tab (sessionStorage,
    one key per project and list, the #70 pattern, because opening a PO and coming back otherwise throws the filter away), so it can name a
    status no row carries any more (the last rejected one was reopened). `effectiveSelection` drops such a status before anything is drawn;
    only statuses that occur are ever offered, so a filtered list is never empty and no "nothing matches" screen is needed. (2) The order of
    the chips is data, not accident: the workflow order of the two status vocabularies (`ALL_PO_STATUSES` includes the child-PO statuses
    bought, finance_review, payment_pending and closed), then rejected, cancelled, deleted; a status the order does not know is put last
    rather than dropped, so a status added later is still filterable (a test pins that both orders hold every status the constants define).
    (3) The PO row printed its status raw (`<Badge variant="neutral">pending_approval</Badge>`) while a chip would say "Pending approval";
    the row now uses `getPOStatusLabel` and `getPOStatusVariant` like the PO page and the chip, which changes how the existing PO list
    reads (the user was told). (4) A chip's accessible name is "Rejected 2": the label and the count are separate elements, and a
    browser or jsdom joins them with nothing unless a space is there ({' '} costs nothing in a flex row).
    Traps met. (a) `proj.detail.allStatuses` already existed and means "All Statuses" (used elsewhere); the chip needed a short "All", so
    it has its own key. The locale script refuses an existing key and wrote nothing, which is how this showed. (b) `eslint --fix --fix-type
    layout` re-wrapped two calls my source-pin test searched for as one line, so the pin failed for formatting, not for meaning: such pins
    compare without whitespace and trailing commas (`hasNorm`). (c) The mutation runner must call vitest from the shell, not spawn it from
    node: from node the web suite fails even unmutated (duplicate React), so every mutation would look killed (#120, #121).
    Not done: the filter is not in the page address (it is for the tab, not shareable); the Manufacturing and Store Out sections have none;
    there is no free-text search on these lists; a project with more than 2,000 requisitions is cut by the server's limit. Not verified in a
    browser or in Arabic. Tests: `lib/__tests__/projectProcurementFilter.test.ts` (rules, both orders), `hooks/__tests__/useStatusFilter.test.tsx`
    (kept, per key, corrupt or blocked storage), `components/projects/__tests__/StatusFilterChips.test.tsx`, the "status filter" block of
    `ProjectRequisitionsList.test.tsx` (counts and order, ticking and unticking, stale statuses, one status, phone, Arabic) and
    `pages/projects/detail/__tests__/projectDetailProcurementFilterWiring.test.ts` (the Purchase Orders side at the source). Mutation-checked: 20 mutations (chip order, rejected before cancelled, stale statuses, nothing-ticked, untick, empty status, the single-status rule, All pressed, the count, a cleared filter staying stored, non-string storage, another project inheriting a filter, the Showing text, both lists ignoring the filter, the PO stale-status drop, the requisition filter memory, the PO badge colour, the per-project PO key), all killed, from a clean 72-test baseline.
    Related to #12, #25, #70, #125.

127. **A line total that counted units nobody buys: "amount to purchase" has to subtract what stock covers, in every writer.**
    NF-REQ-2026-0195 (Nishtimani Factory, at price verification), line 1: 12 ordered, 8 from inventory, market price 11 USD, Total
    132 USD (12 x 11) for 4 units to buy. The units from the shelf were counted at the purchase price, so the requisition read 88 USD
    too high (795 against 707; the requisition total and the approval snapshot both). The rule had been written on 15 Aug (commit
    889d611, "a line fully covered from stock contributes 0") and only the FULLY covered case was handled: every pricing step wrote
    `total_price = qty_ordered x price`, so a PARTLY covered line counted its whole quantity. The page's own comment already called
    the total "amount to purchase", so code and meaning disagreed. Production held only 4 such lines (this one at price
    verification, two at Items Bought, one cancelled), because partial coverage is rare.
    Fix (user chose option A of two): a line's total is (qty_ordered - qty_from_stock, never below 0) x price, written once in
    `services/gateway/src/lib/lineToPurchase.ts` (`toPurchaseQty`, `toPurchaseTotalSql`) and used by every statement that sets a
    requisition line's total (found by grepping `total_price`, nine writers, not the one reported): the inventory check, market
    pricing, price verification, resolve-from-stock at Items Bought, an approved edit request on a requisition, and in the organizer
    review Take from stock, Put back, Use stock instead (and its Undo, which restores the saved value) and the quantity settlement at
    the fork. The row the fork leaves behind (the stock or accepted-short part) is 0, since nothing on it is bought. In SQL a column
    on the right of a SET reads the OLD row value, so the writers that change `qty_from_stock` in the same statement pass the new value
    (`fromStock: '$1::numeric'`) instead of reading the column. The page still shows the stock part, now beside the total for a
    partly covered line too (store price x qty from stock, "+ 60 USD (from stock)"); a fully covered line still shows only that value.
    The PO-side writers (whole-flow POs: `applyPOEditChanges`, `confirmPOInventoryCheck`, PO pricing) were NOT changed: no live PO
    uses that path and its lines are bought whole.
    Not changed, and what it means for data: totals already stored on the other open lines (two at Items Bought) and the approval
    snapshots (`requisition_approved_totals`) keep their old figures; NF-REQ-2026-0195 corrects itself when price verification is
    submitted again (that step rewrites the total by the new rule). The over-tolerance check compares unit prices, so it was never
    affected, and the child purchase orders are built from the purchases, so they never carried the extra units.
    How to spot the class: a total that disagrees with qty x price of what is actually bought; "full" handled and "partial" not
    (a CASE with only the 0 branch); a comment that says what the number means next to code that computes something else.
    Traps met: an existing test pinned the old behaviour on purpose ("total_price is untouched, 10 x 10", "125 while 6 are still
    bought") and two more assert 120 / 75 now; the page test that said "keeps showing its real purchase total" was rewritten, not
    patched. A test of the whole path needs the real steps (inventory check, market pricing, verification, approval, buy, fork), which
    is what `requisition-partial-stock-total.test.ts` drives.
    Tests: `services/gateway/tests/requisition-partial-stock-total.test.ts` (real Postgres through the real mutations and schema, 10:
    the rule alone, the user's case 12 / 8 / 11 = 44, the total through the schema and the approval snapshot, resolve-from-stock,
    the fork, fully-from-stock still 0, nothing-from-stock unchanged), a block in `requisition-edit-price-stage-fields.test.ts` (3),
    the review take-from-stock assertion, `RequisitionDetail.test.tsx`. Mutation-checked: 8 mutations (each writer back to the old
    rule, the floor, the stock term), all killed; one survived first (the review's Take from stock) and got its assertion.
    Related to #6 (a total with several writers), #23, #44 and #56.

128. **A summary screen that shows one currency's cost, no breakdown, and a neighbouring box that looks like cost but is not.**
    The user, on NY-PRJ-2026-0032: "the cost breakdown in the project overview is confusing; the analytic account shows the
    correct numbers and breakdown, the overview does not." Both were right; they counted different things and the Overview did not
    say so. The Overview's Financial Summary read `cost_summary.actualCosts` in the project's ONE header currency (USD), so the
    10.2 million IQD of cost appeared nowhere on it; there was no breakdown (jobsite delivery, Store Out, returns, combined journal);
    and the Purchase Order box beside it, which is what was ORDERED (8.9 million IQD, 10,169.69 USD), sat next to a cost figure it
    cannot match (inventory-bound goods, Store Outs from the central warehouse and expense claims never pass through those POs).
    First fix (shipped 2026-11-26, e6ac0f4, then taken off the same day): the Overview drew the analytic account's
    `ProjectCostSummaryCards` above its first row of cards, dropped the Financial Summary's Actual Cost row and labelled it "USD
    only". The user's verdict on seeing it live: "i dont like this" (two wide plain boxes in a different style from the cards below,
    pushing Project Information down). Asked what to change, the answer was "undo it". What stays: the PO box is titled "Purchase
    Orders: Value Ordered" and its note says it is what was ordered and will not match the project's Actual Cost, and why. The
    Overview's Financial Summary is as it was (Actual Cost row back, single currency, no label), so the missing IQD still has no
    place on the Overview: it is on the analytic account page and the header. If this is picked up again, the open design questions
    are style (the same card style as its neighbours) and place (inside Financial Summary, or one compact card), not whether to show
    both currencies. Lesson: a UI change that adds a new block above existing ones changes the whole page's look, so show a mockup
    of the placement first (the Artifact route used for the review) instead of building from a description.
    How to spot the class: two screens of one project with different totals (#95), a summary that reads a single `currencyCode`
    while the data holds two, a box whose title says "summary" without saying of what.
    Second attempt, same day, after a mockup the user approved ("build it as drawn"): the two cards keep their size and place and
    become components. `ProjectFinancialSummaryCard` (figures from `lib/projectFinancialSummary.ts`) has one column per currency of
    `costSummary` (IQD and USD for NY-PRJ-2026-0032), labels that say what each figure is, and a figure that cannot be worked out
    shows what is missing ("No budget set for this project", "Needs a budget", "Needs % complete", "Needs a budget and % complete")
    instead of 0.00. Two corrections to the mockup, because the arithmetic said so: the FORECAST needs only a % complete (the old
    code forecast from actual cost divided by % complete and never used the budget), so it says "Needs % complete"; and a currency
    with no budget beside one that has one shows a dash in its own cell. `ProjectPoSummaryCard` has one column per currency, "POs"
    instead of "Qty", a "Total ordered" row, and a "Booked as project cost" row from the same per-currency cost as the Financial
    Summary (`financialModel.columns[].actual`), with one note on why the two differ; a currency that has cost but no orders is
    still a column. The booked figure is deliberately NOT reconciled against the ordered one (the gap cannot be computed from what
    the page holds). Pins and tests: `lib/__tests__/projectFinancialSummary.test.ts` (9),
    `components/projects/__tests__/ProjectOverviewMoneyCards.test.tsx` (20, real NY-PRJ-2026-0032 figures, English and Arabic),
    `projectDetailPoWiring.test.ts` (the page builds both from every currency and keeps no table of its own); 17 mutations killed.
    Traps met: a mutation runner that spawns vitest from node reports every mutant of a web render test as killed because the suite
    fails there even unmutated ("Cannot read properties of null (reading 'useState')", identical counts of 21 to 23 for every
    mutant were the tell); drive vitest from the shell and let node only patch and restore (`mutate-step.cjs apply|restore <i>`), and
    run an identity mutant first; `line_totals` on a project PO is an array of `{currency_code, amount}`, not an object. Not verified
    in a browser or in Arabic. Related to #83, #92, #95.

129. **Sending a document back to a step it already left, without undoing it: reopen that step for the documents it made, keep their numbers, and give every copy a link back to its source.** Finance fails a child PO at Finance review ("prices on the invoice do not match"); the fix is made in the requisition's Organizer Review and the PO must keep its number. Raising a quantity or adding an item also needs a new goods receipt. Decided with the user in three rounds: the requisition really goes back to Organizer Review (first answer typed wrongly, corrected), first version is price / quantity / currency / discount / add / remove only (no new vendor, no stock changes), a receipt that exists must be reversed before its line is cut, and the PO returns to Finance review.
    **Why the fork was not undone.** `forkChildPurchaseOrders` allocates the PO number once (`nextDocumentNumber`, resolvers.ts) and moves the requisition's lines onto the PO. By Finance review those lines have confirmed receipts, stock moves and project cost rows pointing at them (#45, #65), and nine review queries filter `po_id IS NULL`, so the review cannot see them. Un-forking would break those links and a re-fork would issue a new number. Instead nothing is undone: the PO stays, locked, in the new status `returned_to_organizer` (migration 337), and the requisition goes `sourcing -> organizer_review` (`reopen_review`). The POs in that status are the ONLY thing the reopened review may change (`heldPurchaseOrdersGW`); a purchase belongs to a PO through its vendor (one child PO per vendor per requisition). Approving applies the changes to those same POs in place (`reapplyHeldPurchaseOrdersGW`, called from inside `forkChildPurchaseOrders`, so every caller of confirm / approve is unchanged), then each PO goes back to Finance review, or to Goods received when a quantity was raised or an item added (`lineNeedsNewReceipt`, `lib/poReturnReview.ts`): Record Receipt works at goods_received and Pass Audit needs every line fully received, so sending a raised PO straight back to Finance review would only strand it. Its lines are reset to `pending` so Finance audits from scratch.
    **The missing link.** The fork recorded only a line's origin and the PO's vendor, which cannot tell two purchases of the same item from the same vendor apart. `po_lines.purchase_id` (migration 337, set by the fork from now on) is the link; the migration backfills the existing POs by ranking (origin line, vendor) groups and links only where purchases and lines are equal in number. Send-back refuses, naming the line, a PO with a line no purchase explains (added later by an edit request) or a purchase with no line. How to spot the class: a copy made from a source with no id pointing back (`origin_line_id` without the purchase it came from); any feature that must update "the copy of X" needs that link first.
    **Rules kept.** Only Finance (`finance.ap.approve`, like Return for Correction) sends a PO back, with a reason, from `finance_review` only. A second PO of the same requisition joins the open review; one cannot be sent back while an earlier send-back waits for approval. While reopened the server refuses (`assertNotReopenedGW`, one sentence): take / put back / use stock, undo, send back to Items Bought, requisition and PO edit requests. A purchase can be changed only if its vendor has a held PO; an item added only for such a vendor; a quantity cannot go below what is received (checked when edited and again when applied); removing an item names what blocks it (#45), keeps each held PO at least one line, and drops the project cost booked for the removed line. Changed prices re-price the jobsite cost (`repriceDirectDeliveryCost`). The purchase is first brought level with its PO line, because an approved edit request changes the line and not the purchase (the discount is dropped only where the two disagree). When the round ends its marks stop counting: `review_original_*` cleared, `review_added_at` cleared, the removed-line rows closed (`closed_at`, counts filter on it) so the next send-back starts clean. Cancel of the requisition counts a held PO as a blocker.
    **Traps met.** (1) Classification guards fail until a new status is placed: the edit-approval test (`po-edit-request-approval-gate`, a held PO is "needs approval" but refuses every edit request outright, so it has its own list) and `projectPoSummary.test.ts`, which read the status list from migration 258 (now 337). (2) My cancel test passed by luck: the OTHER PO at Finance review also blocks a cancel and the message names whichever row comes first; the mutation run caught it, the test now puts the other PO at `bought`. (3) Two mutations survived because one fixture broke two checks at once (a line with no purchase is both "loose" and "unmatched"); one fixture per check. (4) `RowMenu` was drawn empty for a line with nothing to offer; it is drawn only when there are items. (5) A test that finds a row by a line's description fails when the row shows its product name. (6) The mutation runner in PowerShell 5.1 with `$ErrorActionPreference='Stop'` dies on vitest's stderr: switch it to Continue around the native call, and parse `Tests  N failed | M passed` rather than the Test Files line. (7) A shell heredoc ate quotes and backslashes again (#69): scripts that hold either go through the file tool.
    **Not done, on purpose or not yet.** A new vendor (needs a new PO number), stock changes, and a PO whose lines were added by an edit request after it was made cannot go through this; they use the administrator's edit request. The approver's bar and My Queue were not re-worded for a reopened review (they still say purchase orders are created); the organizer's notice reuses `REQ_REVIEW_REQUIRED` (the worker needs no new case). Not verified in a browser, in Arabic or on a phone. Apply migration 337 to dev AND test; rebuild `packages/workflow`; restart the gateway. Also found while testing the receipt path: `poHasNewVocabBuyRecordsGW` (which decides whether Send to Finance Audit goes to `finance_review` or the older `finance_audit`) looked only at purchases attached to lines already on the PO, so a PO whose remaining lines were split from another line fell to the OLD status; it now also trusts `po_lines.purchase_id`. And a scoped lint fix (ESLint's own fix ranges, only on my changed lines) cut `<div` to `<di` in the 7,500-line PO page once: after any scoped fix run `tsc` and read the diff, never trust "0 findings". (8) A shell heredoc died on quotes in a long script again: file tool for anything with quotes or backslashes (#69).
    Tests: `services/gateway/tests/po-return-to-organizer-review.test.ts` (real Postgres through the real mutations, 28, including a real jobsite delivery of the extra quantity followed by Send to Finance Audit; 26 safeguards mutation-checked, the two that survived first were fixed with one test per check), `apps/web` `components/procurement/__tests__/OrganizerReviewReopened.test.tsx` (18) and `pages/procurement/__tests__/poReturnToOrganizerPage.test.tsx` (13; 15 mutations killed). Related to #44, #45, #65, #112, #115, #116, #122, #33.

130. **A tab computed from logs: who is blamed, which date counts, and a permission whose key the test database did not have.**
    The request: "a performance tab on each employee to monitor how many times their requisitions get rejected ... and anything else we can
    monitor". Before building, the data on production (read-only) decided the design: 447 requisitions by 16 organizers, 87 ever sent back; the
    requisition log already says who did every step, so nothing needs storing. A clickable mockup with invented figures was agreed first (#128),
    then built as drawn. It is a read: `employeePerformance(employeeId, days)` in the gateway (`lib/employeePerformance.ts`) runs about ten
    queries against the logs on every open; there is no migration and nothing to backfill, so past months are right from day one.
    Rules worth keeping.
    (a) *Blame goes to the person who did the rejected step.* A requisition sent back is counted against its ORGANIZER in "their requisitions", but
    in "their work that others sent back" the rejection is credited to the actor of the latest earlier log row that moved the requisition INTO the
    status the rejection came from (`CREDITED_STEP_SQL`, a LEFT JOIN LATERAL). A rejection at price verification therefore lands on whoever
    submitted market pricing, not on the organizer, and a rejection at approval lands on whoever submitted price verification. Rows whose from and
    to status are the same (`edit_applied`, `review_*`) are not steps, so an edit between a submission and its rejection cannot steal the
    credit (tested). `send_back_to_buying` is the organizer sending it back himself and is not a rejection; `reopen_review` is Finance returning a
    PO and has its own bar ("Returned by Finance"). The labels on the first mockup ("price verification", "pending approval") were illustrative; the
    real buckets are where the requisition was sent TO (draft, inventory check, store pricing, market pricing, organizer review, Finance return).
    (b) *Which date counts.* The requisition figures are a COHORT: requisitions created in the period, with every send-back they ever had, so a rate
    is "of the 31 made in these 90 days, 9 were sent back" and can never exceed 100 %. "Work others sent back" and the approver section are EVENTS
    dated by the decision. A rate always carries its count and a rate over zero things is a dash, never 0 %.
    (c) *Who may open it*, decided once on the server (`canViewEmployeePerformanceGW`) and read by the page through `canViewEmployeePerformance`
    so the tab is offered exactly when the query would answer: an administrator, a holder of the new key `hr.employees.performance` (view), or the
    employee's direct manager (`employees.manager_id` is the caller's own employee). The employee does not get their own tab, and the employee
    must belong to the caller's company (another company's id answers "no", and every query repeats the company filter: a test plants the same
    people's records in a second company and expects them to count for nothing).
    (d) *A new permission key needs the permissions table row before anyone can be granted it.* `user_permissions.permission_key` has a foreign key
    to `permissions`, so a test (or a script) that grants `hr.employees.performance` fails with `user_permissions_permission_key_fkey` on any
    database where `pnpm seed:permissions` has not run since the registry changed. CI runs the seeds; locally run it against `fnc_erp_test` AND
    `fnc_erp_dev`. Both copies of the registry were edited (`packages/permissions/src/registry.ts`, `apps/web/src/lib/permissionRegistry.ts`).
    Found and NOT changed: the Employee page's Salary tab gates on `hr.employees.manage_salary` / `view_salary`, keys that are in no registry, so only
    administrators can ever pass them (same class as #48: a key with no grant path).
    (e) *Tests that pass first time are not yet tests.* All 23 gateway and 28 web tests passed on the first run, so the mutation check came before any
    claim: it found two things the fixtures did not exercise (a deleted requisition of the employee's, and the approver section excluding a Finance
    `reopen_review` it did not itself do), both got a fixture and a test. An "unused" mutation that survives can be genuinely equivalent: dropping the
    `reopen_review` exclusion from the work query changes nothing because `WORK_KEY_BY_REJECTED_FROM` has no entry for its status.
    (f) *Test-fixture traps met.* `companies` needs `legal_name`; `employee_advances` points at `chart_of_accounts` twice; one parameter used both
    as a value and inside a `CASE` needs a cast on every use (`$4::varchar`, #57); log rows written in one test share a clock, so order them with
    explicit offsets (`NOW() - make_interval(hours => n)`), never by insertion. The TabBar renders plain buttons (no `tab` role), so a test finds the
    tabs with `getByRole('button', { name })`.
    Mutation-checked: 32 on the gateway rules (blame, company scope, period, audit, claims, approver, access) and 19 on the page, all killed except one gateway mutation that is equivalent (the work query's `reopen_review` exclusion, which `WORK_KEY_BY_REJECTED_FROM` already makes redundant). Not done, by design: no score and no ranking between people; "waiting on them now" for approvers (it would copy each stage's gate, #24); attendance
    and leave (they live on their own tabs); nothing was looked at in a browser, in Arabic on a real page, or on a phone, and the SQL has been run only
    against the dev and test databases, not production. Apply nothing to the database for this change except `pnpm seed:permissions` (the deploy
    pipeline runs it). Tests: `services/gateway/tests/employee-performance.test.ts` (real Postgres through the real resolvers), web
    `pages/hr/employees/__tests__/EmployeePerformanceTab.test.tsx`, `EmployeeDetailPerformanceTab.test.tsx` and `lib/__tests__/employeePerformance.test.ts`.
    Related to #24, #48, #128, #34.

131. **A "send it back" action with one overall reason leaves the receiver hunting for what failed; reuse the columns that already hold the per-line
    answer.** Finance's Return to Organizer (#129) took one reason for the whole purchase order, so the organizer opened the reopened review and had to guess
    which of the lines was wrong. The requisition's own send-backs already flag lines with a reason each; this one did not. Fix, no migration: the window
    lists the order's lines, Finance ticks each failing line and writes what is wrong with it (at least one line, a reason for every ticked line, plus the
    overall reason as before), and the server saves them in the columns the Finance audit already uses for a flagged line (`po_lines.audit_status='flagged'`,
    `audit_note`, `audit_flagged_by_email`, `audit_flagged_at`). A line flagged in the audit earlier and not ticked now goes back to pending, so what the
    organizer sees is exactly the ticked set; the window opens with the audit-flagged lines already ticked with their note. The line ids must be lines of THIS
    purchase order (another document's id is refused and nothing is written). The reopened review reads the flag through `po_lines.purchase_id` (#129's link
    from a PO line to the purchase it was made from) and puts `finance_flag_reason` / `finance_flagged_by` / `finance_flagged_at` on the PURCHASE (a line can
    have purchases from two vendors and only one order came back), only while that order is in `returned_to_organizer`; once the round ends the order moves on
    and the existing reapply resets its lines' audit to pending, so the flag disappears without any new cleanup code. The organizer sees the failing line in
    red on the Lines table row, a "Flagged by Finance" tag before every other status, the reason and the person on the purchase itself (not behind the arrow),
    and on a phone a red card with the reason. Lessons: (a) before adding a column for a new kind of per-line note, look for the column that already holds the
    answer (here the audit flag), it saved a migration and kept the audit table and the review telling the same story; (b) a field the old client does not send
    is a clear refusal on the server, not a silent empty list (`lineFlags` is nullable in the schema so an old tab gets "Tick at least one line", not a
    validation error); (c) a mutation that must change the data of ALL lines of one document (flag the ticked, reset the rest) needs a test where a line is
    flagged and NOT ticked. Mutation-checked: 14 on the gateway (one equivalent survivor: the lookup's requisition match, because a purchase belongs to exactly
    one requisition) and 19 on the web (one equivalent survivor: clearing the window's state after sending, because opening it resets the state anyway); six
    first survived or were missing a test (the phone card's colours, the overall reason being required, unticking, a passed line's note) and got one each.
    Not done: the flag is not marked "answered" when the organizer changes the purchase; the notification to the organizer does not list the flagged lines. Not
    verified in a browser, in Arabic on a real page or on a phone. Tests: `services/gateway/tests/po-return-to-organizer-review.test.ts` (6 more),
    web `poReturnToOrganizerPage.test.tsx`, `components/procurement/__tests__/OrganizerReviewFinanceFlags.test.tsx` and `RequisitionDetailReview.test.tsx`.
    Related to #129, #24, #36, #58.

132. **Cards of different heights in a grid look ragged, and a source-pin test that slices the page between two anchors breaks when
    the JSX is reordered.** The project Overview (`ProjectDetail.tsx`) had two card grids with `alignItems: 'start'`, so every card was
    as tall as its own content and the rows ended at different heights (the user's screenshot). Fixed with `alignItems: 'stretch'`, then
    the user picked "Idea B" from a mockup (Artifact, four options): four rows, each its own grid and each stretched. Row 1 Project
    Information, Project Health, Team Members (three equal columns); Row 2 the two money cards (#128) at half width each; Row 3 Schedule
    Overview (3fr) beside Recent Activities (2fr); Row 4 Upcoming Activities beside Alerts. Phone: one column. No card's content
    changed. The mockup had left Schedule Overview out; it was kept, in Row 3, because its timeline chart needs the width (my decision).
    The reorder is a block move done by script (`overview-b.mjs`: find each card by its numbered comment, slice, rebuild four grids,
    keep the file's CRLF), so `git diff` shows moved hunks, and `git diff -U0 --ignore-cr-at-eol` is the readable view. Traps met.
    (a) *Anchors move with the JSX.* `projectDetailPoWiring.test.ts` reads the Overview source from `// ── overview-local computations`
    up to the Project Health card title; Health now comes BEFORE the money cards, so three tests failed (`expected -1 to be greater than
    -1`). The end anchor is now the comment `Row 3: schedule and recent activities`, which starts right after the money cards. When a
    test pins a slice of a page, the anchors are part of the layout contract: reorder, then run the pins first. (b) The three remaining
    lint findings in my hunks are old prettier findings on code that only moved (`setTab('team');` and one wrapped expression), not new
    ones: ProjectDetail already has ~2,900 findings and `--fix` is not allowed on it (#37). (c) Not verified in a browser, in Arabic or
    on a phone. The same session also produced a mockup of a shared frame for ALL project tabs (header with summary, one main action and
    totals; five patterns: list with preview, records with children, sub-sections with side menu, numbers with a currency switch,
    people and timeline). The user liked it; it is NOT built, to be applied one tab at a time with the user checking each. Related to
    #40, #88, #128.

133. **First tab in the shared project-tab frame: Procurement. When a button moves to a header, the two older copies have to go, and
    a pin test that finds its anchor by a string finds the FIRST occurrence.** After the Overview (#132) the user picked the
    Procurement tab as the first to move into the shared frame, from a clickable mockup (Artifact, sample data): top tabs rather than a
    side menu, the totals row stays on a phone, Manufacturing Requests and Store Out folded under "More". Built, no backend and no
    migration (every figure is already on the page): `ProcurementHeader` (title, the section's one main action, four tiles: purchase
    orders and how many are still open, value ordered per currency never added together, awaiting payment = status payment_pending,
    requisitions and how many wait for approval; the requisition tile is left out for someone who may not see requisitions),
    `ProcurementSectionTabs` (Purchase Orders and Requisitions as tabs with their totals; the rest under a "More" tab that names the
    open section while one of them is open) and an opt-in `tab` look on the shared `OverflowMenu` (the default square "⋯" button is
    untouched). Rules and traps.
    (a) *One main action, moved, not removed.* "+ New Requisition" used to appear only inside the Purchase Orders list (and again in the
    Requisitions list); "New Request" only inside Manufacturing. Both now sit in the header, behind the SAME gate (`canEdit.procurement`),
    contextual: New Requisition on Purchase Orders and Requisitions, New Request on Manufacturing, none on Store Out (it keeps its own
    two buttons). The in-section copies were deleted, and the Requisitions list gets `canCreate={false}` (the component keeps the feature
    and its tests). A moved button that is not deleted from its old place shows twice; a test pins that the text exists in ONE place.
    (b) *Counts that use a list of finished statuses.* The header's open count is `pos.filter(isOpenPo)`: a finished PO (closed,
    cancelled, deleted) is not open, so cancelled orders never reach it, and the money total comes from `summarisePosByStatus`, which
    leaves cancelled and deleted out (#92). A first version filtered dead POs first as well; a mutation check showed that was an
    equivalent change, so it was removed instead of tested.
    (c) *Plain `getAllByText` fixtures that hide a wrong status.* Two closed and two payment-pending orders in the test fixture made
    "awaiting payment" read 2 whether the code counted payment_pending or closed (the mutation survived); the fixture now has three
    closed orders.
    (d) *A pin that slices the page between two anchors takes the FIRST occurrence of the first anchor.* The new header (built earlier in
    the file than the Manufacturing section) contains `procSection === 'manufacturing'`, so a pin anchored on that text read the header
    and reported the old button as still there. Anchor on the section's comment (`{/* Manufacturing Requests */}`) instead. And the
    older pin that wanted `canCreate={canEdit.procurement}` on the Requisitions list was updated on purpose (it now wants
    `canCreate={false}`; the gate is pinned on the header).
    (e) *The "More" tab is a menu, so it is a portal.* The tab row scrolls sideways on a phone (`overflow-x: auto`), which would clip an
    absolutely placed list (#42); `OverflowMenu` already draws its list at the end of `<body>`, so the tab look only changes the button.
    The row is a `<nav>` with `aria-current="page"` on the current tab, not `role="tablist"` (a menu button is not a tab).
    (f) *Copy.* Nine new keys under `proj.detail` in both languages (checked to resolve in that exact group, #26), with a named value
    `{{n}}` and not `{{count}}`: `count` makes i18next look for plural forms. Text that carries a count is written so Arabic needs
    no plural forms ("Open: {{n}}").
    Mutation-checked: 12 on the new components and the tab look (header: open count, payment status, pending-approval status, tile count
    without requisitions, phone columns, the action; tabs: the primary keys, the More tab's current state, its text, the aria-current,
    the More tab itself; menu: its colour), all killed after one fixture and two tests were tightened. Not mutation-checked: the wiring
    in `ProjectDetail.tsx` (pinned at the source by `projectDetailProcurementFrameWiring.test.ts`). Not verified in a browser, in
    Arabic on the real page or on a phone. Tests: `components/projects/__tests__/ProcurementHeader.test.tsx` (11),
    `ProcurementSectionTabs.test.tsx` (10), `components/procurement/__tests__/OverflowMenuTab.test.tsx` (6),
    `pages/projects/detail/__tests__/projectDetailProcurementFrameWiring.test.ts` (4). The other project tabs are still to do, one at a
    time, with a mockup first. Related to #42, #126, #132.

134. **Second tab in the shared project-tab frame: Execution. Collapse a long list by hiding the body, not by removing it; a header that
    becomes a button must leave its own controls alone; and a mockup can invent a button the real screen does not have.** The user picked,
    from a clickable mockup (sample data): compact rows that open on a click, and QA/QC as ONE tab with its three lists as filters. Built
    with no backend and no migration. The tab now has `ExecutionHeader` (title, the open section's one main action, four totals from lists
    it already has: open RFIs and how many are past their required date, open NCRs and how many are major or critical, inspection requests
    still pending, date of the last daily report and the days since), the six sections as the shared `ProjectSectionTabs` (the Procurement
    component renamed and given an `ariaLabel`; Execution has no "More" tab), and above each record list `ExecutionListBar` (status chips with
    counts and a search box, the same chips as Procurement, #126). The rules are pure functions with tests: `lib/executionSummary.ts`
    (what counts as open, overdue, serious; "not closed" is the NCR rule so a status added later still counts) and `lib/executionRecords.ts`
    (every word typed must be found in the number or title, any order). RFIs, site instructions, inspection requests, NCRs and HSE records
    are one line each (number, status, title, "Answered" tick, attachment count, dates) and open with a click, Enter or Space; ITPs and daily
    reports keep their own layout but ITPs get the same chips and search.
    (a) *Hide, do not remove.* The body of a closed record is `display: none`, not unmounted, so a half-typed upload or an open file picker
    inside it is never thrown away by closing it, and the card needed no re-indenting (a 36,000-line legacy file, #37). The edit was five
    regex replacements with exact-once assertions (header props, title and extras, body `display`, footer `display`, the body's duplicate
    title); each one failing loudly beats a script that silently matches nothing (#69).
    (b) *A header that becomes a button.* `recHead(id)` gives the header `role="button"`, `tabIndex`, `aria-expanded`, a click and Enter/Space,
    but only when the key was pressed ON the header itself (`e.target === e.currentTarget`); the HSE permit's status `<select>` sits inside that
    header, so its click stops propagating or choosing a status would also open the record. Both are mutation-checked (the keyboard guard
    survived until a test pressed a key on a child).
    (c) *The mockup invented a button.* It showed "+ Add drawing" on the IFC Drawing Register; the real register is read-only (its drawings are
    made on the engineering tab, `ifcDocs`), so that section has no main action. Check what a section really lets you do before drawing a
    button for it.
    (d) *Moved, not removed.* Each section's own title-and-Add bar (`execSectionHeader`, and inline copies in HSE and Daily Reports) is gone, the
    Add buttons are one in the header per section behind the SAME `isEditable` gate, and the shared function was deleted with its five callers
    (no dead code). A test counts that each opener is referenced exactly twice (its definition and the header action).
    (e) *A remembered filter must not hide everything* (#126): each of the six lists keeps its ticked statuses for the browser tab under its
    own key (`project-exec-rfis:<project>`, `-si`, `-itps`, `-irs`, `-ncrs`, `-hse`); a status no record carries any more is dropped; the search
    text starts empty when another section is opened. Status words are written as words (`Pending close`) through `execStatusLabel` (the Arabic
    enum value, else the humanised raw word), never the stored `pending_close`.
    (f) *Making the tab testable.* `ExecutionTab` is now exported (like `AttachmentsTab` and `BiddingTab`) and rendered with fixtures in
    `ExecutionTab.test.tsx` (31 tests: totals, actions per section and per right, tabs, QA/QC filters, open and close by click and key, the permit
    select, filters and their memory, search, no-match message, HSE type buttons plus chips, Arabic). All 28 first tests passed on the first run, so the
    mutation check came before any claim: 34 mutations, 30 killed at once; the 4 survivors named missing tests (a key pressed on something inside
    the line, the closed header's bottom edge, the HSE tab total while a type is picked, the HSE "nothing matches" message) and each got one.
    (g) *Tooling.* jsdom drops `border-bottom: none` and `transparent` shorthands, so assert what must NOT be there (`not.toContain('solid')`).
    `sed -i` on the CRLF working copy turned ProjectDetail.tsx into LF (HEAD is LF; `core.autocrlf` hides it); harmless, but check line endings
    after a stream edit. Lint on a legacy file: apply ESLint's own fix ranges only for the lines of my hunks (`fix-lines.mjs`), never `--fix` (#37).
    Not done, on purpose: the forms and dialogs inside the sections (RFI response, NCR resolve, ITP items, Daily Report form) keep their look, to be
    restyled in one later pass; Daily Reports and ITP cards are not compacted; the IFC register has no search. Not verified in a browser, in Arabic on the
    real page or on a phone. Tests: `ExecutionTab.test.tsx` (31), `ExecutionHeader.test.tsx` (14), `ExecutionListBar.test.tsx` (8),
    `ProjectSectionTabs.test.tsx` (12), `lib/__tests__/executionSummary.test.ts` (14), `executionRecords.test.ts` (7),
    `projectDetailExecutionFrameWiring.test.ts` (8). Related to #37, #69, #126, #132, #133.

135. **A project tab opened in a window: one function draws a tab, data loads for "either place", and wrapping 3,400 lines of JSX in a
    function triples the prettier noise unless it is re-indented.** The user asked to open the project tabs as individual modals, chose
    "the project tabs" (not their sections), "a large modal on the page", a small icon on EACH tab (after seeing a mockup of that and of one
    button beside the bar), and "Escape does nothing while a form is open inside". Every tab gets it; there is no new permission and no new data.
    The icon (`TabBar onPopOut`, opt-in; the bar is exactly as it was without it) sits at the end of each tab as a SIBLING of the tab button
    (a button inside a button is invalid): drawn while the pointer is over the tab, while the icon has keyboard focus (`:focus-visible`, not
    after a click) and on the active tab; on a phone, which has no hover, on the active tab only; hidden icons take no clicks. The window is
    `ProjectTabModal` (the shared `Modal`, size 2xl, a bottom sheet on a phone). Rules and traps.
    (a) *Two places show tabs now, so data loading is keyed on "open anywhere".* `ProjectDetail` skipped 18 queries with `tab !== 'x'`; a
    tab opened in the window while the page sits on another would have shown empty. They all ask `!isTabOpen('x')` now
    (`tab === key || modalTab === key`), and a test fails if a `tab !== '` is left in the hook area. Grep every `skip:` that reads the
    page tab before adding a second place that renders a tab.
    (b) *One function of the tab key draws every tab.* The 17 inline `{tab === 'x' && ...}` blocks became `renderTab(key)` (`{key === 'x' && ...}`),
    called once for the page and once for the window. The page and the window never both draw the SAME tab (two copies would fight over
    the section state kept in the page, and a tab such as Execution has its own hooks): when the tab in the window is the page's tab, the
    page shows a short note and a "Close the window" button instead. The window is only opened for a tab in `TABS` (the ones the person may
    see). A link inside a tab that goes to another tab (Overview's cards, the Attachments tab's links) calls `goToTab`, which closes the
    window and shows that tab on the page; a test fails if a block still calls `setTab(` directly.
    (c) *Escape and half-typed forms.* The tabs' forms (RFI, NCR, milestone and others) draw their own full-screen overlay with an inline
    `position: fixed`; the shared Modal's Escape handler knows nothing about them, so one Escape would close the whole window and lose what
    was typed. `ProjectTabModal` notes Escape in a capture-phase listener and ignores a close request that comes within 100 ms of an Escape
    while the window's body contains an element with `position: fixed` in its inline style (`[style*="position: fixed"]`); the cross, the
    Close button, a swipe and the backdrop still close it. Dialogs drawn by the shared Modal are portals outside the body and are handled
    by its own Escape stack. It is a heuristic on inline styles: a form that draws its overlay by a CSS class would not be seen; check
    this when a new tab form is built (use the shared Modal, which is better anyway).
    (d) *A prop that nothing can use is dead code.* I first added a `flat` option to Modal so a glass theme's `backdrop-filter` would not trap
    those fixed overlays (a blurred panel becomes their containing block); both themes have `hasBlur: false`, so it did nothing and was
    removed. Check that a theme can reach the case before adding a guard for it.
    (e) *Wrapping JSX in a function triples the lint findings.* Putting the 3,454 lines of tab blocks inside `renderTab` moved them one level
    deeper, and ProjectDetail went from 2,932 to 6,133 prettier findings. A script re-indented exactly that region by 4 spaces (it refuses a
    region with a multi-line template literal, which indentation would change), and the closing `(() => {...})()` was written the way
    prettier wants it (`&&` then the call, no extra parentheses): 2,967 findings, +35 where lines now pass the width. The diff is large in
    blame but `git diff -w` shows the real change (the wrapper and the key swaps).
    (f) *The pins that named the old condition changed on purpose:* `projectDetailRequisitionsWiring` (the query skip) and
    `projectDetailPoWiring` (the Overview card's link) now name `!isTabOpen('procurement')` and `goToTab('procurement')`.
    Not done: the window has no address of its own (a link cannot open it, and a refresh closes it); a tab's own forms are not yet the
    shared Modal; the page's note is plain, not a placeholder of the tab's shape; nothing was looked at in a browser, in Arabic or on a phone.
    Mutation-checked: 23 mutations (the icon's visibility rules, its click, padding, hover, focus and name; the Escape rule's three parts, its
    time window, its selector and its listener; on the page the open-anywhere rule, a skip, the note, goToTab, the icon prop, the window's
    content and a block still keyed on the page tab), 21 killed and 2 equivalent or transient (the listener guard `if (!open) return`
    changes nothing observable; one run printed "no tests" and was killed on a rerun alone, #17). Tests:
    `components/ui/__tests__/TabBarPopOut.test.tsx` (13), `components/projects/__tests__/ProjectTabModal.test.tsx` (10),
    `pages/projects/detail/__tests__/projectDetailTabWindowWiring.test.ts` (7). Related to #98 (the Modal), #100 (overlays),
    #134 (the Execution tab) and #37.

136. **Third tab in the shared project-tab frame: Contract Management. Check for an existing empty state before adding one, a list that
    was click-dead gets a link only behind the right that opens its target, and a total must leave out what is not part of the money.**
    The user answered only one of three questions ("four tiles": keep the contract card's four figure tiles). Defaults taken for the
    rest, to be confirmed: the totals row is Contracts (with how many are active) / Contract Value / Total Invoiced / Outstanding (no
    separate Paid tile), and the browser `window.confirm` questions on Reach and Delete are left as they are (not in this pass). No
    backend, no migration: every figure is already on the page.
    What it is: `ContractHeader` (title, the one main action `+ New Contract` behind the admin gate it always had, four totals per
    currency from `lib/contractTotals.ts`), the three sections (Milestones, Invoices, Contract Revisions, each with its count) as the
    shared `ProjectSectionTabs`, status chips with counts on the invoices (`useStatusFilter`, remembered per project and contract), and a
    `RowMenu` (Edit, Delete) per milestone beside the Reach button. `ContractManagementTab` is exported for render tests.
    Rules and traps.
    (a) *Check what the screen already does before adding to it.* I wrote a "no contracts yet" block and a locale key for it; a test
    showed the tab already returns early with its own "No Contracts" card and a `+ New Contract` button, so mine was unreachable. Both
    were removed. Grep the component for early returns before adding an empty state.
    (b) *Hide, do not remove (as #134).* The milestones and invoices cards are `display: none` when their section is not the open one, so
    the 1,500 lines of JSX were not re-indented and a half-filled form in a hidden section is not lost. The revisions section is drawn only
    when open (it is a plain list).
    (c) *A click-dead list gets a link only where the target is allowed.* Invoice rows did nothing when clicked; they now open
    `/projects/invoices/:id`, but only when the caller holds `projects.invoices.view` (`canOpenInvoices`, passed by the page, default
    FALSE so a caller that forgets it never offers a link to a page that would refuse). A test renders the component with the prop
    omitted; the mutation "default true" survived until then.
    (d) *A total must leave out what is not money.* A cancelled contract is listed in the picker but counts in no figure and not in the
    Contracts count; each currency is summed on its own and never added across (the usual rule). A figure that arrives as a numeric
    string or is missing reads as 0 (`num`). An unknown status counts as a contract that is not active, never as dropped.
    (e) *The outstanding figure turns red only while above zero* (`theme.danger`); the test reads the colour from the theme, not a
    literal rgb (a first version hard-coded one and failed on the colour model jsdom reports).
    (f) *A shared pin by anchor.* The page wiring is pinned in `ContractManagementTab.test.tsx` by rendering, not by slicing the 36,000-line
    source, because the tab is exported; prefer that to source pins whenever the component can be exported.
    Lint: 8 prettier findings on my own lines were fixed with ESLint's own fix ranges for just those lines (#37), never `--fix` on the
    legacy file; ProjectDetail stays at ~2,970 findings, all older. An unused `contractInvoiceFilterEmpty` key (the chips never draw an
    empty list, because only statuses that occur are offered) was removed from both locale files.
    Mutation-checked: 25 mutations (the totals rules, each header gate, the phone columns, the red colour, the default section, each
    section's display, the revisions count and message, the delete and Reach confirmations, the invoice filter and its memory key, the stale
    status drop, `aria-pressed`, the new-contract gate, the invoice link and its default, the status label), all killed after the default
    test and a pattern with a non-ASCII character were fixed. Full web suite: 254 files, 4,016 tests, `tsc` clean. Not verified in a
    browser, in Arabic on the real page or on a phone. Tests: `pages/projects/detail/__tests__/ContractManagementTab.test.tsx` (30),
    `components/projects/__tests__/ContractHeader.test.tsx` (8), `lib/__tests__/contractTotals.test.ts` (7). Related to #133, #134, #135.

137. **Fourth tab in the shared project-tab frame: Cost Control. A currency switch is only honest for the figures that HAVE a currency,
    and an edit script that searches from the top of a 36,000-line file can anchor on the wrong function.** The user approved a mockup
    ("as drawn, build it"): four figures in the header (Budget, Committed, Actual, Remaining) with a consumption bar, a currency switch
    that replaces the separate "Other Currency Budgets" strip, one action per section, five tabs and four under More. No backend and no
    migration (`projectCostSummary` already takes a `currencyCode`, but the page does not need to pass one, see below).
    What the code showed before building, which changed the design:
    (a) *Most of the tab has no currency.* The summary resolver sums cost-code budgets, labor, equipment and client billing with no
    currency filter, and only commitments and the ledger actual are filtered by currency; the tab labelled all of it with the project's
    main currency. A switch that simply re-ran `projectCostSummary` for IQD would have shown the USD cost-code budget under IQD and
    added the labor entries into IQD actual. So the main currency keeps the tab's own summary; another currency takes its budget from
    the extra budget an administrator added for it, its actual from the project header's per-currency ledger entry
    (`project.costSummary`, the figure the header already shows) and its committed from the commitment rows of that currency; the
    sections without a currency show a note ("recorded in USD only") and no list, and have no add action (a new row would be filed under
    the main currency and vanish from the view). One pure module decides it, `lib/costControlFrame.ts` (`headerFigures`,
    `availableCurrencies`, `effectiveCurrency`, the section lists), so the header and the tests read the same rules.
    (b) *A budget of 0 is no budget* (#92d): Remaining, the used share, forecast and variance say what is missing ("No budget set",
    "Needs a budget") instead of "minus everything spent". The old Overview printed the raw numbers, and its consumption bar divided by
    the budget, so with a 0 budget it drew NaN widths.
    (c) *Found, not changed:* subcontracts carry a `currency_code` on the row and the API returns it, but the create form has no currency
    box and the list has always been labelled with the main currency; a subcontract in another currency shows under the wrong label in
    the main view. The summary resolver's labor and equipment actuals are currency-blind (they are added to whichever currency is asked
    for), which is why the page does not ask for another currency's summary. Cost-code budgets are likewise main-currency only.
    (d) *The card moved, it did not go.* `OtherCurrencyBudgets` (unchanged, administrators only, shown only while there is cost in
    another currency or its form is open) is now the `budgetSlot` at the top of the Budget section instead of `topSlot` above the tab.
    An administrator can still not add a currency budget before there is cost in that currency (as before); the mockup's always-visible
    "Budget per currency" card was NOT built.
    (e) *Tooling: an anchor searched from the top of the file.* My edit script looked for `renderOverview` with `findIndex` from line 0
    and matched the Planning tab's function (line 28,863) instead of Cost Control's (31,434); the first splices landed right (they were
    anchored to later text) but the inserted guard went after the wrong function's `if (!s)`. Caught by printing the anchor indexes
    before anything else; the backup was restored and the script rerun with its search started after `export function CostControlTab`.
    A file with several functions of the same name needs the search to start inside the one you mean, and the script should print
    where it matched. Also: wrapping a block in a ternary re-indents it and adds hundreds of prettier findings in a legacy file; render
    the alternative as a sibling conditional instead (`{x && !main && ...}` beside `{x && main && render()}`).
    (f) *Mutation check: 38 mutations, all killed in the end; five survived or did not run first and each named a weak test.* The status
    filter's memory key without the currency survived (the test used a status IQD does not have, so the shared key dropped it anyway:
    use a status both currencies carry); the list labelled with the main currency instead of the chosen one survived (assert the label
    on a row, 'IQD 2.40M'); the main currency hard-coded to USD survived (a fixture whose main currency is not USD); two patterns matched
    nothing (a multi-line array after the formatter re-wrapped it, and a template literal whose `${` PowerShell had eaten inside
    double quotes: use single-quoted strings for patterns with `${`). The runner matches each pattern exactly once and reports
    "NOT A RESULT" otherwise.
    The tab's More tab is named "More sections" for a screen reader whatever it shows, and marks the open section by weight, not
    `aria-current` (a test that looked for either failed first).
    Not verified in a browser, in Arabic on the real page or on a phone. Tests: `lib/__tests__/costControlFrame.test.ts` (21),
    `components/projects/__tests__/CostControlHeader.test.tsx` (13), `pages/projects/detail/__tests__/CostControlTab.test.tsx` (35: the
    header, the sections, the actions, the budget slot, the commitments' chips and their memory per currency, the switch, the notes, the
    page's wiring pinned at the source); the old `CostControlTopSlot.test.tsx` was replaced. Full web suite: 256 files, 4,080 tests,
    `tsc` clean. Related to #83, #92, #95, #128 (the money screens and their currencies), #133 to #135 (the frame).

138. **Fifth tab in the shared project-tab frame: Variation Orders. A dialog that formats a money value must be handed the currency
    with it, and "the default" of a formatter is a bug waiting for the second currency.** The user approved the mockup ("as drawn, two
    currencies, fix the bug and build it"). No backend, no migration. A header (title, `+ New VO`, a currency switch, four figures:
    VOs and how many wait for a decision, Approved, Pending, Schedule impact), Register and Analysis as the frame's two tabs, one compact
    line per VO with status chips and a search (the Execution tab's `ExecutionListBar`), the next step on the line (Submit, Under Review,
    Approve) and Edit / Reject / Delete in a menu, the facts the old metadata band carried shown when the VO is opened.
    (a) *The bug: the Approve dialog printed the submitted value in USD whatever the VO's currency.* `fmt(approveModal.voValue)` used the
    formatter's default currency, because the dialog state held only the VO's id, number and value. A 12,500,000 IQD VO read "USD 12.50M"
    in the dialog an approver uses to decide, next to a field where they type the approved amount. Found by reading the tab's formatter
    (`fmt(n, currency = 'USD')`): grep every `fmt(` call in a tab for a missing second argument. Fix: the dialog state carries
    `currencyCode` (set where it opens) and the call passes it; a page source pin fails if the one-argument call comes back, and a
    rendered test opens the dialog for an IQD VO and finds no "USD". The same default exists in Analysis for projects with no VOs
    (nothing to format there).
    (b) *Which figures a currency switch may scope.* Money (approved, pending, draft, rejected values and the Analysis breakdown) is per
    currency and never added across; the VO count and the number of VOs waiting are not money, and the schedule impact is days, which have no
    currency: a delay approved on an IQD VO delays the project as much as one on a USD VO. Today's Analysis summed days only over the most
    common currency; the header now sums approved VOs of every currency (`scheduleDays`, one function in `lib/variationOrders.ts`,
    pinned by a test with approved VOs in two currencies). The switch scopes the header and Analysis only; the register always lists every
    VO in its own currency, so nothing is hidden by choosing a currency. The first currency shown is the one most VOs use (ties
    alphabetically), the old behaviour made visible.
    (c) *A bar measured against a total that can be smaller than a part.* Analysis divided each status's value by the sum of all VO values;
    an omission (negative value) shrinks that sum, so shares could pass 100 %, and an approved value above the asked value can too. The
    bars are measured against the sum of ABSOLUTE values and clamped to the track (`grand`, `Math.min(100, ...)`); the clamp needed its own
    test (approved 150 on a VO asked at 100), because without it the mutation "no clamp" survived.
    (d) *Same traps as the earlier tabs, met again.* A pattern that matched two places (the Execution tab's key handler is the same text as
    mine: anchor on a neighbouring line); a mutation that survived because a SECOND guard covered it (the actions wrapper stops key events,
    so only a key on a non-button part of the line shows whether the line checks its own target: test the title); a fixture whose
    insertion order equals the sorted order cannot show that a sort is needed (put the smaller group first); PowerShell patterns that
    contain `${` or a backtick go in single-quoted strings, and one script failed to parse before running anything, which is the safe way
    for that mistake to show. `useRecordLock` calls Apollo when a dialog opens on a record, so the tab test mocks it (and
    `useBreakpoint`, to test the phone layout).
    (e) *Status colours.* Pills and the row's left edge come from theme tokens (draft secondary text, submitted and on hold warning, under
    review and partial the solid accent, approved success, rejected danger) instead of seven hex values; the pill label is the same
    humanised status the chips use (`execStatusLabel`).
    Not done: the cost, correspondence and drawing sub-tabs inside an opened VO, the create/edit/approve/reject dialogs and the correspondence
    cards keep their old look and hex colours (one later pass over the forms of all tabs); the VO number suggestion in the new-VO form is
    still `VO-` plus the count of VOs plus one (the `COUNT(*)+1` shape of #28: deleting a draft and creating another can repeat a number;
    the server is the authority and was not checked); nothing was looked at in a browser, in Arabic on the real page, or on a phone.
    Tests: `lib/__tests__/variationOrders.test.ts` (15), `components/projects/__tests__/VariationHeader.test.tsx` (13),
    `pages/projects/detail/__tests__/VariationOrdersTab.test.tsx` (46: header, switch, register lines, keyboard, facts, the buttons per
    status and who sees them, the approve dialog's currency, chips and their memory, search, Analysis, phone, Arabic, page pins). 41
    mutations (the summary rules, each header condition, the status and permission of every button, the chip memory and its stale
    drop, the search fields, the dialog's currency, the phone layout, the bar clamp), all killed after five were tightened. Full web
    suite: 259 files, 4,154 tests, `tsc` clean. Related to #128, #134, #137 and #28.

139. **Sixth tab in the shared project-tab frame: Bidding Stage. A destructive one-click control is a finding, not a style; and strings the
    new layout stops using are pinned by tests that have to move with them.** The user approved the mockup ("as drawn, build it"). No
    backend, no migration. It is the file-area version (simple bid mode, which all three companies run); the full bid mode (deliverables
    table, cost builder, quotations, approval workflow) is switched off everywhere and keeps its own content untouched under the new tabs.
    A header (title, one **Upload to <area>** button, four figures: files and areas, total size, last upload, empty areas), the four areas as
    the frame's tabs with their file counts, one list of files per area with a hint line, the drop zone on top, Download on the row and Delete
    in a ⋯ menu.
    (a) *The delete had no confirmation.* The red `×` on a bid file called `onDeletePackageFile` at once: one mis-click removed a client's
    bid file with no undo. The menu item now opens a dialog naming the file, and only its Delete button calls the mutation (tests: the
    mutation is not called when the menu item is chosen, not called on Cancel, called once with the right id after confirming, and the
    mutation that calls it straight from the menu fails them). Grep a tab for `onDelete…(` directly inside an `onClick` before trusting
    it; the same one-click delete exists on the Variation Orders cost lines, correspondence and drawings (not changed).
    (b) *Totals count only what the viewer may open.* Commercial Bid and Cost Analysis are pricing material kept from a technical-only
    member at the page AND at the API (#73); a total that counted them would leak how many pricing files exist and how big they are. One
    function, `summariseBidFiles(files, visibleKinds)` (`lib/bidFiles.ts`), takes the list of areas the viewer may open (the same
    `visibleBidPackageKinds` the tabs use), so the figures and the tabs cannot disagree; a technical member's figures read 2 files in 2 areas
    where an administrator's read 4 in 4. The empty-areas figure names the area, because "1 empty" does not say which.
    (c) *The Upload button follows the open area.* In simple mode every area is a file area; in the full mode only Cost Analysis and
    Clarifications are (Technical and Commercial are the builder screens), so the button is drawn only there. It opens the same hidden file
    input the drop zone uses and sets which area the file is for (`data-pkg-bidtype`), so a file chosen from the header goes to the open area
    (tested for the first area and a later one: the mutation that always names Technical fails it).
    (d) *Strings the layout stops using, and the tests that pin them.* The old card was headed `ZIP: <area>` and the drop zone said "Drop your
    file here", which wrongly suggested only ZIPs. Both are gone, and so are the five locale strings behind them (`…BidPackage` x4, `zip`,
    `dropZipHereOr`). `bidPackageTabs.test.ts` pinned the four heading keys and `uploadAreaKeys.test.tsx` pinned `dropZipHereOr`: they now pin
    the new hint keys and `bidDropAny`. Delete what a redesign orphans in the locale files in the same change, and move the pins with it.
    (e) *One tab at a time was already tested, and its tests had to be rewritten, not patched.* The 24 existing `BiddingTab` tests found a tab by
    its exact name and the delete by its `title`; with counts on the tabs and a menu they failed 17 of 24 at first. They were rewritten to
    the new shape (49 now) keeping every rule they covered (who gets which area, where an upload goes, any file type, a failed upload attaches
    nothing, view-only gets no controls).
    (f) *Mutation check: 32 real mutations, all killed; two survived or did not match first.* The phone card's grid template was untested (a
    test now reads the row's layout on a phone and a desktop); a pattern matched two places (`{f.downloadUrl && (` exists in another file list
    of the same page: anchor on the next line); one "mutation" added an attribute and changed nothing, which is not a result. A PowerShell
    script that contains a non-ASCII character (the em dash of the empty size) failed to parse: keep mutation scripts ASCII and mutate a
    prefix of the expression instead. The full run also printed one unhandled error, `EBUSY` on a file under `node_modules` (OneDrive holding
    it), with every test green: a file lock, not a failure.
    Not done: nothing shows who uploaded a file (the data has no uploader); the full-mode screens keep their old look; two lint findings carried
    over with the code (`if (file)` after `files[0]`, `zipState &&`); not looked at in a browser, in Arabic on the real page or on a phone.
    Tests: `lib/__tests__/bidFiles.test.ts` (10), `components/projects/__tests__/BiddingHeader.test.tsx` (9),
    `pages/projects/detail/__tests__/BiddingTab.test.tsx` (49: the areas per viewer and their counts, each area's own files and hint, the
    pricing tag, archives, the figures per viewer, the header Upload per area and per bid mode, upload to each area and any file type,
    confirmed and cancelled delete, view-only, phone, Arabic). Full web suite: 260 files, 4,167 tests, `tsc` clean. Related to #73, #47, #50,
    #134, #138.

140. **A check that blocks a screen the person cannot fix from: the review demanded a receipt photo on every purchase, and its own
    receipts window was read-only.** REQ-2026-0147 (Nishtimani Factory) sat in Organizer Review, reopened when Finance sent
    NF-PO-2026-0182 back, and the organizer got "Attach a receipt photo to every recorded purchase before finishing buying" with
    nothing on the page to attach one to. Read-only production SELECTs (three, rolled back) showed 10 purchases and 10 photos:
    purchase #2 had TWO photos (attached one second apart) and purchase #5 (Circular Light energetic ZDL1110-Y 25W, 3 x 11,000 IQD,
    bought 13 Nov) had none and never had one on record. A viewer that shows "10 receipts" looked complete: the check counts purchases
    that have a photo, not photos. How the photo went is not known: the requisition had passed Finish Buying on 21 Nov under the same
    check, nothing in `audit_log` or the requisition log names it, and removing a photo from a purchase (`removeAttachment`, playbook #21)
    clears the link without a trace. Do not guess the cause from the symptom; say what the data shows and what it does not.
    The dead end is the class: the check (`buyingGatesReason`, gate 2) also runs when the organizer confirms or submits the review, the
    review's receipts dialog is `readOnly` (`EntityAttachments`), Items Bought is read-only in the review statuses, and the generic
    `attachFile` has no screen there. A rule written for the buying step, carried into a later step, needs a way to satisfy it at that
    step (same family as #116f2: a refusal rule from the buying step that a review step is meant to correct). Grep every message that
    names something the person must DO ("Attach...", "Record...", "Choose...") and walk to the screen where they would do it.
    Fix (the user chose it over a one-off data fix): `attachReviewPurchaseReceipt(purchaseId, fileId)` in the gateway and an **Attach
    receipt** button on a purchase that has none, in the review. Rules, all enforced on the server and mirrored on the screen:
    only the organizer or an admin (`canActOnReview`, the same people as Change; a PO Admin, a buyer and a stranger are refused), only in
    `organizer_review` (not once submitted for approval, not after the purchase orders exist), only for a purchase with NO receipt (one that
    already has a photo is never replaced from here: "already has a receipt"), in a reopened review only for the returned order's
    purchases (`assertPurchaseInHeldPOGW`, the same rule as Change), the file must be this company's, uploaded by the caller, confirmed
    (`status='uploaded'`, so a file another document already uses cannot be borrowed) and a plain attachment; the requisition row is
    locked first so a submit landing at the same moment either goes first or sees the receipt; one log row, `review_receipt_attached`,
    names the purchase. It reuses `attachPurchaseReceiptGW`, the helper `recordLinePurchase` and `addReviewLine` use, so there is one
    way a receipt is linked. Not changed: the receipts window of the review stays read-only (no replacing a photo, no deleting), and a
    PO Admin who only approves cannot attach (the table the user approved).
    Web: `AttachReceiptModal` (one file, upload then attach, the server's own message on a refusal, cannot be closed or sent twice
    while it works, forgets the file when closed) and the shared `hooks/useReceiptUpload.ts`, which the add-an-item form now uses too
    instead of its own copy of the upload code. The panel says "No receipt" on the purchase itself (desktop: under the vendor line, no
    need to open the line; phone: in the sheet) and the button sits there; `ReviewController.canAttachReceipt` is the one rule.
    Tests: `services/gateway/tests/requisition-review-attach-receipt.test.ts` (22, real Postgres through the real mutations: the dead end
    end to end (confirm is refused, attach, confirm works), the log row and the link, who may, the stages, every file refusal, a reopened
    review, the lost photo made with the real `detachFile`), web `AttachReceiptModal.test.tsx` (15, the real upload hook with the network
    mocked), `OrganizerReviewAttachReceipt.test.tsx` (10: desktop, phone sheet, who sees it, reopened review). Mutation-checked: 30 (12 on
    the server, 18 on the web), all killed after four survived and each named a missing test: a file of another company uploaded by the
    same person (the uploader check alone covered the company check), Escape while busy (the disabled button hid the missing guard in
    `close`), several files chosen at once (a second pick gives only one file), and the busy flag not reset after a success, which would
    have left the dialog stuck for the next purchase. Not verified in a browser or on the real REQ-2026-0147; after a deploy the organizer
    attaches the photo of line 5 from the review. Needs the gateway restarted (#19). Related to #21, #115, #116, #129, #48, #131.
    **Same day, reuse of a photo the requisition already has.** In the real case one bill covers several items, so the purchase without a
    photo should point at the bill another purchase already carries, not at a new upload ("make that item one of the existing"). The
    mutation takes EXACTLY ONE of `fileId` (a new upload) and `reuseAttachmentId` (an attachment of another purchase); the reuse branch
    accepts only an attachment of entity type `po_line_purchase`, on a purchase of THIS requisition and not the target itself, whose file is
    this company's and still `attached`, then adds a second `document_attachments` row on the same file (`attachPurchaseReceiptGW`, one way
    to link); removing one purchase's photo leaves the other's (`removeAttachment` only reverts the file status when no attachment is left,
    #21). The log note says which purchase the photo came from. The dialog (`AttachReceiptModal`) offers "Upload a photo" or "Use a photo
    already here" (the second only when the requisition has other purchases), and reads the other purchases' photos through
    `hooks/useRequisitionReceiptPhotos.ts`. Traps. (a) The reading lives in a child component (`ExistingPhotos`) that is mounted only in the
    reuse choice: the dialog is always mounted by the panel, so a hook that needs the Apollo client in the dialog itself crashed every older
    test that mocks `@apollo/client` without `useApolloClient` (73 of 77 panel tests, "Invariant Violation"), and a closed dialog should read
    nothing anyway. (b) A mocked `useApolloClient` that returns a new object per call hangs vitest (#60.3): hoist one stable client. (c) A
    heredoc-built edit script turned the template string `${r.lineName} · ${r.vendor_name}` into ` · ` (the shell expanded the variables);
    the panel test that checks the captions caught it: after any scripted edit that contains `${`, read the line back (#69). Mutation-checked:
    20 more (7 server, 13 web), four survived first and each named a missing test: a photo whose file is no longer `attached`, the "Loading the
    photos" text, the choice chip not locked while an upload is being sent, and the entity type the photos are read with. Tests now: gateway
    `requisition-review-attach-receipt.test.ts` 32, `AttachReceiptModal.test.tsx` 27, `OrganizerReviewAttachReceipt.test.tsx` 11.

141. **Changing a receipt that is already there: one shared code path, a mark that must end with the round, and a rule that had said "never".**
    #140 let the organizer attach a receipt to a purchase that had none, and said on purpose that a receipt already on a purchase "is never
    replaced from the review". The user then asked for the opposite ("add the ability to change a receipt for those items where they have
    receipts") and decided the two open questions: the old photo is REPLACED (detached from this purchase), and the change COUNTS as a change a
    PO Admin has to approve. When a decision recorded here is reversed, change the sentence in `docs/claude/domain.md` and #140 with it.
    Design (migration 338: `po_line_purchases.review_receipt_changed_at / _by / review_receipt_was`). `replaceReviewPurchaseReceipt` takes
    the same two arguments as attach (exactly one of `fileId` and `reuseAttachmentId`) and shares ONE function with it
    (`changeReviewReceiptGW(args, ctx, 'attach' | 'replace')`: who, the stage, the held PO of a reopened review, the file checks), so the two
    cannot drift; only the middle differs. Replace requires a receipt to exist (attach says "Use Change receipt" when one does), refuses the
    same file again, attaches the new photo FIRST (`attachPurchaseReceiptGW` moves `receipt_attachment_id`), then detaches the old attachment
    with `removeAttachment` (so a bill another purchase also carries stays on that purchase and on its file; the file is released only when
    nothing else uses it, #21), leaves any extra photo of the purchase alone, writes the marks, and logs `review_receipt_replaced` with
    `old.jpg → new.jpg`. `review_receipt_was` keeps the file the purchase had when the REVIEW BEGAN (`COALESCE`), so a second change does not
    overwrite it, and the purchase counts once however many times it changed.
    It counts toward approval like every other change: `ReviewCounts.receiptChanged` feeds `reviewNeedsApproval` and the reason text
    ("1 receipt was replaced"), the review object returns `receipt_changed_count`, the line shows the "Changed" chip and the details say
    "Receipt: was <file>". Traps. (a) *The marks must end with the review.* The existing clear of the `review_original_*` marks lives only in
    `reapplyHeldPurchaseOrdersGW` (a reopened review), so on an ordinary approval they stay on the purchases, and a receipt mark left like that
    would force an approval and show "Changed" in a later reopened review long after. The receipt marks are cleared in
    `forkChildPurchaseOrders` when no PO is held, and in the reapply after it has counted. Not changed: the same persistence of the
    `review_original_*` marks after an ordinary approval (found, not fixed; check what a reopened review shows for a purchase edited in round 1).
    (b) *An equivalent mutation:* the clear that `returnPOToOrganizer` does at the start of a round cannot be reached by a receipt mark any more
    (the fork cleared it), so removing the receipt columns from it changes nothing observable and was left. (c) A test helper that makes a file
    uploaded by `organizer` fails an administrator's call with "file not found" (the uploader must be the caller): pass `owner`. (d) A heredoc
    with `$` and backticks in test code is fine when quoted, but a shell line that also contained `$o=/dev/null;` broke the parse and appended
    nothing: write long test blocks with the file tool and append the file.
    Refused, all with nothing changed: a purchase with no receipt, attach on one that has one, neither or both arguments, a buyer, a PO
    Admin and a stranger (organizer or admin only), another company, not in Organizer Review (waiting for approval, after the purchase orders
    exist), a file the caller did not upload / already used / never confirmed, a photo that is not one of this requisition's receipts, and
    the same bill again. In a reopened review only the returned order's purchases. Web: "Change receipt" beside the purchase (a full-width row
    in the phone sheet), the same dialog in its `replacing` form (`AttachReceiptModal`: its own title, text, button and toast, the replace
    mutation; the upload or the existing-photo choice). Needs migration 338 on dev AND test (#11) and the gateway restarted. Mutation-checked:
    26 (15 server, 11 web), all killed. Tests: `requisition-review-attach-receipt.test.ts` 53 (21 new), `AttachReceiptModal.test.tsx` and
    `OrganizerReviewAttachReceipt.test.tsx` (10 and 10 more). Not verified in a browser. Related to #21, #115, #129, #140.

142. **A dashboard total that sums every status counts what was refused and what was never filed.** The expense claims dashboard
    (`GET /finance/expense-claims/dashboard`, `ExpenseClaimDashboard.tsx`) rolled up `SUM(total_amount)` per employee with no status
    condition (its own comment said "every claim, every status"), and the page's "Total Claimed" card and "Total Claims" count were
    computed in the browser from the full list, so a rejected claim (and a draft) was added to every figure. The advance dashboard did
    not have the fault: its queries and `/summary` already select `status IN ('approved','partially_settled')`, so a rejected advance
    cannot reach them; it was reported with the expense one, so check which screen before assuming both. Fix: the rollups (per employee,
    and a new `totals` per currency that feeds the card and the claim count) share ONE SQL fragment, `DASHBOARD_UNCOUNTED_STATUSES_SQL`
    (`status NOT IN ('draft','rejected')`), and the page reads them instead of summing the list in the browser; the "All Claims" list
    still carries every claim with its status badge so a rejected one can be found. It is a deny-list of two statuses, so a status added
    later counts by default, which shows up as a figure that is too high, not as an amount that silently vanishes (the opposite default
    from #33). How to spot it: a total whose rows include a status badge you would not call "claimed"; a figure computed in the browser
    from a list that the server also rolls up (two places to keep in step); `SUM(...)` with no status filter over a table with a
    workflow status. Tests: `services/finance/tests/expense-claims-dashboard-totals.test.ts` (real Postgres through the route, 5,
    claims in a currency of their own so the shared test company cannot move the numbers; both halves of the fix mutation-checked: drafts
    counted again fails 3, the totals query unfiltered fails 2). Not verified in a browser. Related to #33, #89 (a total across a
    dimension it should not span), #24.

143. **A gate decided by an assignment, not by a permission: every part of "is this the assignee?" needs its own test, and the page
    they use cannot live under a permission-gated parent.** "Assign to department" (migration 339): at Pending approval a PO Admin or an
    administrator (requisitions), or an expense approver (`finance.expenses.approve`, claims), hands the document to ONE employee, who
    approves it first or rejects it outright; the approver's own Approve waits until then. Decisions (the user's): the picker lists every
    employee with a login, searchable; the employee's reject is the ordinary reject (so a requisition rejection still needs a flagged line
    with a reason, an expense one a reason); the approver may withdraw or reassign only while it is pending. Same shape on both documents:
    `dept_review_employee_id / _status ('pending' | 'approved') / _assigned_by / _assigned_at / _decided_at / _note`, a CHECK that the pair
    is both set or both NULL, no new status. It is NOT `requisitions.assigned_approver_id` (migration 263): that column lets the person
    approve outright, has no setter, and is a different authority.
    (a) *The assignee holds no permission, so the assignment IS the permission.* Most employees hold no `finance.expenses.*` key (#57), and
    `/finance` needs `finance.accounts.view` (the router gate), so the assignee could neither call `GET /:id` and `POST /:id/reject` nor
    open the claim page. `requirePermissionOrDepartmentReviewer` (finance) lets the call through when the caller is the assignee of THAT
    claim; their page is `/expense-review/:id`, outside `/finance` like `/my-advances` (#85's lesson), and their notice carries that link
    in `data.link`. The gate is four conditions (this claim, this company, this user, review pending AND claim submitted); a mutation run
    found that my first tests killed only two of them: a claim moved past Submitted with a review still pending, and the same person
    signed into another company, each needed a test of its own (a gate built from several conditions needs one test per condition).
    (b) *"Not found" in a regex is not a company-scope test.* The first "another company's administrator cannot assign it" test passed with
    the requisition's company filter deleted, because the employee lookup failed next with "Employee not found", which `/not found/i`
    also matches. A refusal test must make everything else valid (here: an employee of THEIR OWN company) and name the exact message
    (`/requisition not found/i`). Mutation 'G4' found it.
    (c) *A clear that lives only on the way out is not a guard against a stale value on the way in.* `reqTransition` clears the review when
    the requisition enters or leaves `pending_approval` except into `approved` (which keeps it as the record); the claim side clears in
    reject, fail-audit, revise and submit. Each was only exercised through the clear on the OTHER side until a stale review was planted
    by SQL on a draft / rejected row and the claim or requisition was submitted. Plant the stale row; do not trust a round trip (#123).
    (d) *The final approve's block must be inside the statement that approves.* The claim route puts `AND NOT (dept_review_employee_id IS
    NOT NULL AND dept_review_status='pending')` in the UPDATE's own WHERE (a separate earlier SELECT can be overtaken by an assignment that
    lands at the same moment) and reads the reason in a second query only to word the 409; the requisition path locks the row first
    (`FOR UPDATE`) at the start of the approval transaction. The pending check applies to EVERY caller, administrators included.
    (e) *A field resolver on the type, not a field in one query.* `Requisition.department_review` is resolved from the row's own columns
    (names looked up inside the caller's company) so every builder that returns a requisition, including every mutation reply, carries it;
    a mutation that returned `department_review: null` would blank what the detail query loaded (#34). The three caller flags are decided
    in `requisition(id)` by the same functions the mutations use (#24). All nullable (#38).
    (f) *The picker must not run its query while closed.* A modal that calls `useQuery` while mounted-but-closed crashed every existing
    test of every page that mounts it without an Apollo provider (the whole `ExpenseClaimDetail.test.tsx`); `AssignToDepartmentModal`
    returns null until it is open, so it asks for the employees only when somebody presses Assign (the #85 lesson, again).
    (g) *Two services, one set of sentences.* Finance cannot import the gateway's file, so `departmentReview.ts` exists twice and a test
    in each service reads both and fails if a sentence differs; the structural parts are covered by each service's own tests.
    (h) *Found.* Every `REQ_*` notification fell through to `/dashboard` in `NotificationsDrawer` (it had no case for them). Fixed
    afterwards, on the user's word: one rule before the switch sends any `REQ_*` notice to `/procurement/requisitions/<requisitionId>`
    (My Queue when no id), an explicit `data.link` still wins; the fix was made without running tests, so run
    `NotificationsDrawerDepartmentReview.test.tsx` (it covers two of the types) and add a case for an older type such as
    `REQ_INVENTORY_CHECK_REQUIRED` when the tests are run together. Not changed: `employees(is_active: false)` maps to status `'inactive'`, which the CHECK
    (`active`, `on_leave`, `terminated`) never allows, so it returns nothing; the assignee needs `procurement.po.view` to reach My Queue
    (`/procurement` is gated) though the notification link and `/expense-review/:id` need nothing; the assignee's claim page draws the
    claim's receipts read only (`EntityAttachments readOnly`: the GraphQL attachment query is scoped to the claim's company and asks for
    no finance permission, so this works without `finance.expenses.view`; I first wrote here that they could not see receipts, which was
    only true of my page until I added the panel: check what a query really gates before documenting a limit); both approve calls accept
    an optional note, kept on the row and shown to the approver, but no screen asks for one yet; the requisition queue row for an assignee reads "Department review pending" like the approvers' rows (the queue does not know
    which role a row is for).
    Tests: `services/gateway/tests/requisition-department-review.test.ts` (62: the rules, every refusal leaving nothing written, the
    real schema through ApolloServer, the queue, the stale row), `services/finance/tests/expense-claim-department-review.test.ts` (51, real
    Postgres through the routes; the assignee is a plain user with no permission), web `RequisitionDetailDepartmentReview.test.tsx` (27),
    `ExpenseClaimDetailDepartmentReview.test.tsx` (22), `ExpenseClaimReviewPage.test.tsx` (16), `DepartmentReview.test.tsx` (25),
    `NotificationsDrawerDepartmentReview.test.tsx` (6) and the new blocks in `MyQueuePageFinance.test.tsx` and `MyQueuePageReview.test.tsx`
    (one older test there changed on purpose: "a person with no finance permission is shown nothing from Finance and the service is not
    asked" now allows the one question every signed-in person is asked, the claims assigned to them). Mutation-checked: 20 gateway, 22
    finance and 36 web mutations, all killed in the end (G4, G9, F3, F4, F12, F15 and W23 each survived first and named a missing test).
    Full suites after the last change: web 268 files / 4,360 tests, gateway 120 / 1,766, finance 20 / 301, worker 4 / 41, all three
    `tsc` clean. Lint: the new files are clean; on the legacy files only prettier wrapping is left on the changed lines (those files carry
    hundreds of older findings, #37). Needs migration 339 on dev AND test (done locally), the gateway, finance and worker restarted
    (the worker needs the new cases or the notices are only logged, #60). Not verified in a browser or in Arabic on a real page.
    Related to #24, #34, #38, #57, #60, #85, #123.

144. **The organizer review moved BEFORE the approval, and one status now means three things.** The user (2026-12-01): bring the
    organizer review ahead of the first approval so there is no second Re-approval stage; Finance's audit can still send a purchase
    order back to the organizer review. New order: Draft, Inventory check, Store pricing, Market pricing, Price verification,
    **Organizer review**, Pending approval, Approved, Items Bought, Sourcing. Decisions (the user's, asked with options): the organizer
    CONFIRMS or SENDS BACK (to market pricing, inventory check or draft, with flagged lines and a reason; direct supply only to draft);
    every road into approval passes it (Direct Supply, the all-from-stock shortcut, the full pricing route); a Finance return is
    approved at the ONE approval (Pending approval); requisitions already in the review after buying are left to finish on the old
    screens; Finish Buying forks the child POs straight to Sourcing again (no review behind it). Consequence the user accepted by
    choosing it: nobody re-checks the buyers' purchases after buying except the tolerance sign-off at Items Bought and Finance's audit
    (the old "a PO Admin must approve the organizer's own purchases" rule is gone with the review).
    (a) *One status, three meanings.* `organizer_review` is now (1) the check before approval (never approved, nothing bought),
    (2) a Finance return (a purchase order is held in `returned_to_organizer`), (3) a review left over from before the change (approved,
    purchases exist, no held PO). The discriminator is `requisitionWasApprovedGW` (an `approve` row in `requisition_approval_log` OR
    any purchase order of the requisition: the second half exists so a migrated requisition with no approve row can never be mistaken
    for mode 1). Modes 2 and 3 keep every purchase mutation (`editReviewPurchase`, `confirmReview`, ...): they go through
    `loadRequisitionInReviewGW`, which now REFUSES mode 1 (otherwise `confirmReview` could fork child POs before the approval).
    Mode 1 has its own two mutations, `confirmOrganizerCheck` / `sendBackOrganizerCheck`, loaded by `loadRequisitionForOrganizerCheckGW`
    (the reverse refusal: an approved requisition is refused). `requisition(id)` sends `organizer_check { caller_can_act }` only in mode
    1 and the purchases `review` object only in modes 2 and 3.
    (b) *The approval step has two jobs.* At `pending_approval` a requisition with a held purchase order is the approval of the
    organizer's changes (`approveReview` / `rejectReview`, loaded as `'approval'`, which accepts `review_approval` OR `pending_approval`
    with a held PO); every ordinary approval mutation (`approveRequisition`, `rejectRequisitionApproval`, the two send-backs and
    `assignRequisitionToDepartment`) now refuses while a PO is held (`assertNotReturnedPOApprovalGW`), because running the ordinary
    approval again would issue stock and snapshot prices a second time. The page hides the ordinary approval bar and the department
    notice while the review panel is active (`OrganizerReviewPanel` treats `pending_approval` as its approval step; the server sends
    the review there only when a PO is held). `callerCanAssignDepartment` is false in that state, and My Queue keeps the department
    head, the assigned approver and a department reviewer away from it (their gates are for the ordinary approval).
    (c) *State machine.* New edges: `price_verification` / `draft` (direct supply) / `inventory_check` (shortcut) to `organizer_review`
    keep their old action names (`submit_for_approval`, `submit_direct_supply`, `confirm_inventory_check`: the log and the performance
    tab read them); `organizer_review` to `pending_approval` (`confirm_organizer_check`, and `submit_review_to_approval` for a Finance
    return), to `draft` / `market_pricing` / `inventory_check` (the existing `reject*` action names, so the log colours them),
    `pending_approval` to `sourcing` (`approve_review`) and back to `organizer_review` (`reject_review`), `items_bought` to `sourcing`
    (`finish_buying`; the old edge to `organizer_review` is gone). The status also moved in the lists: sequence 5, in the Approve phase
    of the progress bar. `packages/workflow` must be rebuilt (#9). `forkChildPurchaseOrders` takes `items_bought` as a starting status
    and skips the purchases-review blocks (quantity settling, approved-totals refresh, stock cover) when it does.
    (d) *Left as it was.* A flag raised by the organizer carries `flagged_from_status = 'organizer_review'` and he (or an admin) may
    resolve it; an admin-only rule still applies to edit requests at `organizer_review` (it is not in the auto-apply list, so he
    cannot edit lines himself in the check: he sends it back); the legacy `review_approval` status, its store keeper sign-off and
    the stock actions in the review stay for reviews that were open when this shipped; Finance returns still exclude stock; emergency
    requisitions do not exist as a requisition path. Rejections by the organizer are not counted in the performance tab's "sent back"
    figures (its credited-step map has no entry for `organizer_review`).
    (e) *Finish Buying still returns to the review when unapproved changes remain.* A review left over from before the change that is
    sent back to the buyers keeps what the organizer changed (an edited purchase, an added or removed item, stock taken, a replaced
    receipt). Forking straight to Sourcing when the buyers finish again would skip the PO Admin's approval of exactly those changes, so
    `finishBuyingRequisitionCore` returns to `organizer_review` (edge `items_bought` -> `organizer_review`, action `finish_buying`) when
    `reviewCountsGW` finds any such mark, and forks straight to Sourcing otherwise. A requisition that went through the new flow never has
    those marks (the purchases review is unreachable for it), so it always forks.
    (f) *A requisition held for a Finance return is at `pending_approval`, so the ordinary approval and its send-backs refuse it*
    (`assertNotReturnedPOApprovalGW`), and a second PO cannot be sent back while that approval waits (the send-back check accepts both
    `review_approval` and `pending_approval` with a held PO).
    (g) *What the tests taught.* The flow change broke about 210 existing gateway tests, none a bug: fixtures that expected the review after
    buying, or that approved or rejected a requisition that now waits at `organizer_review`. Two helpers in `tests/review-helpers.ts` carry it:
    `confirmCheck(reqId, ctx)` (the organizer's confirmation, a no-op when the requisition is not in the check) and `toLegacyReview(reqId, lines)`
    (rebuilds the review-after-buying state from a requisition that has just finished buying, for the tests of the mechanisms the Finance
    return and the leftover reviews still use). A rule that moves a step is a fixture change in every suite that walks through it: grep every
    caller of the actions on both sides of the moved step before running the suite (#112).
    (h) *Verification.* Gateway 120 files / 1,781 tests, finance 301, worker 41, web 270 files / 4,396, all four `tsc` clean. New tests: gateway
    `requisition-organizer-review.test.ts` (the check: buttons per person, confirm and send back with flags and reasons, the refusals in both
    directions between the check and the purchases review, the answer to an open flag, Finish Buying forking to Sourcing) and one in
    `po-return-to-organizer-review.test.ts` (the one approval for a held PO); web `RequisitionDetailOrganizerCheck.test.tsx`,
    `RequisitionsPageExpenseTotal.test.tsx` (the system admin's Amount column and per-currency total), and the Discount % blocks in
    `ItemsBoughtPage.test.tsx` and `lib/__tests__/purchaseDiscount.test.ts`. Mutation-checked: 10 gateway mutations (one survived first, the
    confirm-time answer to an open flag, because the resubmit step already answers it: it needed a planted flag), 11 on the check bar, 12 on
    Discount %, 10 on the expense total (one survived first, the currency order, because with two currencies "reversed" equals "sorted": it
    needed a third currency in the middle). Not verified: any of it in a browser, in Arabic on a real page, or on a phone; the release of stock
    reservations when the organizer sends a stock requisition back past the inventory check has no test. Needs `packages/workflow` rebuilt,
    gateway and web restarted, no migration.
    Related to #115, #122, #129, #143.

145. **A rule written for "the requisition line" meets the fork's two shapes: after the purchase orders exist the line can BE its PO line.**
    Finance returned NF-PO-2026-0184 with "use it from factory" on one line (NF-REQ-2026-0174), and the organizer's menu in the reopened
    review offered only Remove item: #129 had left stock out of a reopened review on purpose, assuming a returned PO only needs price,
    quantity, currency, add or remove. The user asked for "Use stock instead" there, all of an item or part (decided: whole or part; the
    store keeper signs off as for any stock taken in a review). My first rules said "the PO line leaves the order", and the first test run
    showed that was too simple: `forkChildPurchaseOrders` has TWO shapes. When nothing else covers the line (`mutateOriginal`: no stock,
    not marked short) the requisition line ITSELF becomes the first PO line (`po_id` set, `purchase_id` set), and further purchases are
    lines made from it (`origin_line_id`); when the line was part stock or short it stays on the requisition with only the not-bought
    quantity as `qty_ordered`, and every purchase is a made line. So "the item", "its PO line" and "what the review shows" are one row in
    the first shape and two kinds of row in the second, and every receipt, invoice, stock move and comment hangs off the PO line's id.
    Fix (`replaceReviewPurchasesWithStock` and `undoReviewStockInstead`, `reapplyHeldPurchaseOrdersGW`; no migration):
    (a) *Nothing leaves the order until approval.* The purchase and its receipt go at once and the stock is reserved, as in the first review,
    but the PO line stays on the locked order: deleting it now would delete its comments (`po_line_comments` cascade) and could not be put
    back exactly. The lines that must go are written into the undo entry (`po_line_drops`, with `po_line_links` so Undo can relink them,
    because deleting a purchase clears `po_lines.purchase_id` through ON DELETE SET NULL), and the entry carries `reopened: true`.
    (b) *Three end states at approval,* one function, all before the purchases are re-applied: a line made from the item whose purchase was
    removed is deleted; the item itself with its purchase gone is detached (`po_id` NULL), staying as a stock line; the item itself with
    part from stock and a purchase kept is SPLIT, the way the fork shapes a part-stock item (the purchase gets a new line made from the
    item, the item stays on the requisition as the stock part). A split moves the PO line's identity, so nothing may be received or
    invoiced against it (the same list Remove item uses, `lineRemovalBlocks`); a made line that only gets a lower quantity needs only the
    received check. Each order must keep at least one line, counting what other uses of stock already plan to take away
    (`pendingStockLeaversGW`); the checks run when stock is chosen AND again at approval.
    (c) *"Ordered" differs by shape,* so a reopened review can cover only what was BOUGHT: a kept requisition line's `qty_ordered` is the
    remainder, and what comes back from the purchases is added to it (and `qty_from_stock`), and Undo restores `qty_ordered` too. A part of
    an item bought in several purchases is refused (which purchase gives it up is the organizer's call; take all of it, or Change them).
    (d) *The Store Out and the reservation work as in the first review:* reserved at once (the usual shelf rules), the draft Store Out made
    only when the review is approved (`coverRequisitionStockLines`, idempotent: it tops up an item that already had a Store Out for its
    earlier stock part, so the "already has a Store Out" refusal is skipped in a reopened review and Undo only refuses when a Store Out
    covers the quantity this use of stock added).
    (e) *A new round starts clean.* A mark that outlives its review resurrects things: the first review's `review_stock_undo` entries refer
    to purchases deleted before the orders existed, and Undo in a reopened review would have put one back as an order line. They (and
    `review_stock_qty`, which would force a store keeper sign-off for nothing) are cleared when Finance sends the first order back, and a
    reopened review refuses an entry that is not marked `reopened`.
    How to spot the class: a feature that acts on "the line" after the fork; read what the fork did to that row (`git grep mutateOriginal`),
    then ask which tables point at its id. Tooling traps met: `pnpm exec` in a worktree with junctioned `node_modules` tries to reinstall
    (aborted only by the no-TTY guard; call the binaries with node); a Python script that inserted text with `\n` into a CRLF file left mixed
    endings that no later exact-match script could find (normalise, or use the Edit tool, which tolerates both); `RETURNING` after an UPDATE
    that clears `po_id` returns the NEW (empty) value, so read the order first; a mutation script written through a heredoc lost its
    backslashes again (#69). Mutation-checked: 12 gateway mutations (drops not deleted, no detach, no split, no Store Out at approval,
    received goods allowed, emptying an order allowed, stale marks kept, no relink on Undo, an old entry accepted, a purchase of an order
    not sent back accepted, a part of a multi-purchase item accepted, the kept line's ordered quantity not raised), two survived first and
    each named a missing test (the split's end state, the two-purchase refusal); 1 web mutation. Not done: part of an item that already
    has goods received (reverse the receipt first), Take from stock and Put back in a reopened review, a new vendor. Not verified in a
    browser or on production (NF-REQ-2026-0174 can use it after the deploy). Tests: `services/gateway/tests/requisition-reopened-use-stock.test.ts`
    (18, real Postgres through the real mutations: whole, part, approval with the store keeper, both shapes, two purchases, Undo, every
    refusal, a new round, the real schema), `OrganizerReviewReopened.test.tsx` (menu rules). Related to #117, #118, #120, #123, #129, #131, #45.

146. **A "city" on an expense claim is the company's branch, and "hand it to someone else" has to take it off the hander's list.**
    Three requests in one session (2026-12-02), one trap each.
    (a) *City on a new expense (migration 340).* The user asked for a City dropdown in Requisition Details (Purpose: Expense),
    "from the company branch". An expense claim had nowhere to keep it: `expense_claims` had no branch column and the form
    deliberately skips the Branch box for money requests, so adding only the box would have thrown the choice away. Design: a
    nullable `expense_claims.branch_id` (FK `company_branches`, `ON DELETE SET NULL`), an optional `branch_id` on
    `POST /finance/expense-claims/request-self` and on `/:id/revise`, one check for both (`claimBranchProblem`,
    `services/finance/src/lib/claimBranch.ts`: the caller's company, active; the id comes from the browser, #114). On revise only a
    CHOICE is judged, so a claim whose branch was switched off since can still be saved with the city it holds; the field left out
    keeps the stored city and `null` clears it. The form's request is judged before a claim number is taken (nothing is burned by a
    refusal). The reads (`/mine`, `/:id`, `/awaiting-my-review`) return `branch_name` and `branch_city` through a join that
    repeats the company filter. The editor for a rejected claim gets its list from `GET /finance/expense-claims/cities/mine` (login
    only, like `categories/mine`, because the people who file claims hold no `finance.expenses.*` key) and sends `branch_id` only
    when the person changed it (the #58 pattern), so saving a line edit never rewrites the city. The label is the branch name, with the
    city after it only when they differ (`lib/cityOption.ts`). Optional everywhere; Advance requests were left alone (not asked).
    Traps: `Select` with an `options` prop is the searchable portal select, not a native `<select>` (open it by clicking what it
    shows, choose on mouse down; #70), and a key in a `request-self` body that is `undefined` is still "in" the object, so assert
    `toBeUndefined()` and not `'branch_id' in body`.
    (b) *Handing a document to someone must take it off the hander's list (migration 339 follow-up).* My Queue used to keep a
    requisition or claim that was assigned to a department reviewer on every approver's list, worded "Department review pending", so the
    admin who had just handed it over still saw it and could not do anything with it (their own Approve is blocked meanwhile). The
    queue now follows the rule "while the review is pending only the assignee sees it": `myRequisitionApprovalQueue` (resolvers.ts) has
    the assignee branch first, then `NOT (review pending)` around the department-head, assigned-approver and PO Admin branches, and the
    system-admin clause leaves out a pending review; the web drops a submitted claim with `dept_review_status = 'pending'` from the
    approvers' list. It returns when the employee approves (the review is then `approved`) or the assignment is withdrawn. The old
    "Waiting for department review" wording and its locale key were removed with the rows that used it, and the assignee's row reads
    "Review requisition (assigned to you)" like the claim's. A requisition at pending approval is the "PO" the user meant (a
    purchase order has no department review). Same family as #24 (a queue that has to mirror the gate).
    (c) *My Queue gets the Requisitions list's filters.* Status, Purpose, Organizer and Project dropdowns, a More Filters panel
    (Priority) and a chip for every applied filter, next to the existing Type and Action boxes (kept: they are what the older tests and
    saved filters use). Every dropdown offers only what is in the queue now. The queue mixes five kinds, so an item that has no value
    for a filter drops out while it is set: a purchase order has no purpose (it follows its requisition; none is guessed, because the
    GraphQL `PurchaseOrder` has no `purpose`), an advance settlement has no purpose or project, and an expense or advance has no
    project NAME in the REST lists (only `project_id`), so such a project is selectable only when a requisition or order of the same
    project is also in the queue. The choice is remembered with the other queue filters (`my-queue-filters`, validated: wrong types
    and an unknown priority are dropped). A new chip row broke older tests that looked up the tile by `/needs my approval/i`: the chip's
    remove button matches too, so they use `/^needs my approval/i`.
    Tests: `services/finance/tests/expense-claim-city.test.ts` (19, real Postgres through the routes: stored, optional, another
    company's / unknown / inactive / malformed refused with nothing written and no number burned, the reads, revise keep / change /
    clear / refuse / unchanged-inactive, the list, `ON DELETE SET NULL`; 11 mutations killed), web `RequisitionFormCity`,
    `cityOption`, `ExpenseClaimEditorCity`, `MyExpenseClaimModalCity`, the city blocks in `expenseClaimHtml`,
    `ExpenseClaimDetail` and `ExpenseClaimReviewPage` (13 mutations killed after one test was added for a non-list answer);
    gateway `requisition-department-review.test.ts` (the queue block rewritten: 3 mutations killed); web `MyQueuePageFinance`
    (claims) and `MyQueuePageListFilters` (17; 14 mutations killed after one test was added so a purchase order is not guessed
    to be "stock"). Not verified in a browser or in Arabic on the real pages. Needs migration 340 on dev AND test, then gateway and
    finance restarted. Related to #24, #114, #143, #145.

147. **Every change the organizer makes in the review needs a reason, and the approver reads it next to the change.** The user (2026-12-02):
    "in organizer review when they make a change I also want them to write a reason and approver can see that reason". Asked whether it
    should be once at submit, on every change, or both, the answer was "on every change". Design: one reason per change, in a new table
    (migration 341, `requisition_review_change_reasons`: requisition, kind, target id, reason, who, when, `closed_at`), not a column on each
    thing the change touches. Four kinds: `purchase_edit` and `receipt` point at the purchase, `line_added` and `stock` at the line. The
    changes that carry one: `editReviewPurchase` (quantity, price, currency, discount), `replaceReviewPurchaseReceipt`, `addReviewLine`,
    `takeReviewLineFromStock` and `replaceReviewPurchasesWithStock`. Not asked for, on purpose: attaching a receipt to a purchase that has
    none (it is not counted as a change), putting stock back and undoing a use of stock (they reverse a change), and removing an item (it has
    its own reason, migration 330, shown with the removed items). A table because a purchase edited twice has two reasons, because a column
    would have to be cleared at every one of the places the review's marks end, and because a reader of the table is one query.
    Rules kept. (1) The server is the authority: `reviewChangeReason` (`lib/requisitionReview.ts`) trims, refuses empty (`Write the reason
    for this change`) and over 500 characters, and runs BEFORE anything is read or written, so a refusal leaves no purchase edited, no line
    added, no stock reserved and no file moved (each is tested). The argument is `reason: String` and NULLABLE in the schema on purpose: an
    older browser tab gets that sentence, not a validation error. (2) The reason row is written in the change's own transaction, after the
    change is known to be real: an edit that changes nothing ("nothing to change") leaves no reason behind. (3) The log row of the change
    ends with `Reason: ...`, so the Log tab tells it too. (4) A reason is OPEN until the purchase orders exist: it survives a rejection and a
    send-back (the changes it explains do too, #116), and is closed in the two places the review ends (`reapplyHeldPurchaseOrdersGW` for a
    reopened review, the fork for an ordinary one), next to where `requisition_review_removed_lines` is closed. Closed ones are never shown.
    (5) The approver gets `review.change_reasons` (nullable list, #38), oldest first, from `requisition(id)`; the page joins them by id
    (`lib/reviewReasons.ts`): under each purchase in the Bought cell and the phone sheet ("Reason: ...", without opening anything) and, when a
    line is opened, a "Why it was changed" block that names what each reason was for (Change, Receipt, Added item, From stock) and who wrote
    it. Web: one shared box, `ReviewReasonField`, in the add-item, stock (both modes) and change-receipt dialogs, and an input in the Change
    form's row; each refuses an empty reason with a toast before it uploads or sends anything. A Change form with nothing changed still closes
    without asking for a reason (there is no change to explain).
    Traps met. (a) *Required arguments break every caller:* about 50 gateway test call sites and several web tests called these mutations
    without a reason; a regex put `reason` into the literal call sites and the rest (a helper's default input, GraphQL strings in schema tests,
    log texts that now end in "Reason: ...") were found by running the files, not by guessing. A rule that adds a required input is a fixture
    change in every suite that calls it (#112). (b) *A test helper that finds a box by walking up to the nearest `input` finds the wrong one
    for a textarea* (it found the file input): the reason box is a `Textarea`, so tests find it by its placeholder. (c) A set-up step that
    itself makes a change (lowering a purchase before taking stock) now writes a reason, so a test that counts reasons must filter by kind.
    (d) A file I had appended to with a shell heredoc became the only file in the change with mixed line endings (13 LF lines in 178 CRLF);
    the mutation script's pattern, written with the file's own ending, matched 0 times: check `git diff` for a file you appended to, and
    normalise it. (e) A key stored as a nested object and read through a template string (`reasonKind.${kind}`) is invisible to the test that
    fails for a locale key nobody uses; keep it flat and name each key in a map (`REASON_KIND_KEYS`).
    Not done: a reason when the organizer confirms with no change (nothing to explain); the pre-approval organizer check (#144) has no edits,
    only a send-back with its own reason; a reason is not asked when an administrator files an edit request (a separate path with its own
    notes). Not verified in a browser or in Arabic on the real page.
    Tests: gateway `requisition-review-add-remove.test.ts` (a "why each change was made" block, 12 tests, and one in each stock block),
    `requisition-review-attach-receipt.test.ts` (replacement refused without a reason and kept with one, attaching needs none, 5 tests),
    web `OrganizerReviewReasons.test.tsx` (17: the form, the approver's reads on desktop and phone, Arabic), `AddReviewItemModal`,
    `TakeFromStockModal`, `AttachReceiptModal` and `OrganizerReviewPanel` (the reason on every save and in every sent payload). 27
    mutations (13 server, 14 web), all killed after one phone test was added; left untested on purpose: the company filter of the reasons
    query (the requisition itself is already company-checked) and the closed-reason filter on the read (the review is null once the purchase
    orders exist). Needs migration 341 on dev AND test, then gateway restarted. Related to #36, #112, #115, #116, #117, #118, #141, #144.

148. **A required input added to a create form and its mutation: three tests broke for different reasons, and a native `required` on a
    field the walkthrough cannot fill silently kills the submit.** The request: a "purpose" box on the New Requisition form, typed by the
    creator ("what is the reason for this PO"), required for General Stock and Project Supply, and shown in the requisition's All details
    together with where a project requisition is delivered (jobsite or inventory). Decisions: the column is `requisitions.reason`
    (migration 342, nullable TEXT, so every older requisition and every other purpose simply has none), NOT `purpose`, which already
    means the KIND of requisition (stock, project, direct_supply, ...): two words for two things, so a reader of the code never has to
    guess which one a field is. The server is the authority (`lib/requisitionReason.ts`: trimmed, empty refused with "Write the purpose of
    this requisition" for stock, project and the default no-purpose case, at most 1000 characters, stored trimmed) and runs right after the
    lines check, before any number or row is taken; the GraphQL argument is NULLABLE (#38, #112) so an older browser tab gets that sentence
    and not a validation error. The form's "what is still missing" list (#97b) carries the item, so the checklist card, the phone bar and
    the refusal toast agree; it sits after the destination and before the branch and the lines, and is not asked in the walkthrough (tour)
    mode, which has no real choice to make.
    (a) *Native `required` is a second, silent gate.* The first version gave the Textarea `required`, and the tour-mode test ("bypasses
    Project Supply validation and submits when tour mode is active") stopped calling the mutation: the browser (and jsdom) refuse
    `requestSubmit()` on a form with an empty required field BEFORE the handler runs, and in tour mode the reason is deliberately never
    typed. The asterisk is in the label text instead, and the real refusal is the checklist's own toast. Same family as #85(3) (the
    `min="0"` that stopped a submit). When a form has its own validation list, do not add the HTML attribute as well.
    (b) *Adding a required input is a fixture change in every caller (#112).* 79 gateway test calls to `createRequisition` got a reason
    (a regex inserted it into the literal `{ input: { ... } }` calls; one shared `input` object that two calls spread was found by
    the full run, not by the regex), and 16 web form tests needed the reason typed (placeholder "Why is this needed?"); the checklist
    test's expected lists changed order and length for stock and project supply (reason is the second item for stock, third for project).
    (c) *Detail page.* All details shows "Purpose of this request" only when the requisition has one (full width, line breaks kept, long
    words wrapped) and "Delivery" ("Straight to the jobsite" / "Into inventory (Store In)") whenever `delivery_destination` is set; both
    stay behind the toggle. Keys are in `req.form` and `req.detail` (checked to resolve in those exact groups in both languages, #26).
    Not done: the reason is not shown on the requisition list, the purchase order page or the printout, it cannot be edited after creation
    (no edit-request field for it), and no screen asks for it on Manufacturing, Direct Supply, Expense or Advance. Not verified in a browser
    or in Arabic on the real page.
    Tests: `services/gateway/tests/g1-requisition-creation-defaults.test.ts` (real Postgres through the real resolvers: missing, blank and
    left-out refused for stock and project with nothing written, 1001 refused and 1000 accepted, stored trimmed and returned by the query,
    not asked for direct supply; 5 mutations killed), web `RequisitionFormChecklist.test.tsx` (the item and its order per purpose, spaces
    only still to do, only stock and project ask), `RequisitionForm.test.tsx` and `RequisitionFormDirectSupply.test.tsx` (the trimmed
    reason is sent), and the "purpose of the request and delivery" block in `RequisitionDetail.test.tsx` (6, English and Arabic); 5 web
    mutations killed (one first read "no tests", a compile error from a `false &&` that the type checker refuses: not a kill, retried with
    a type-safe change). Tooling trap: applying several mutations to one file in a batch and then restoring each from its own backup left
    the file in a half-mutated state (each backup holds the previous mutation); apply, test and restore one mutation at a time, and diff
    the file against the original afterwards. Needs migration 342 on dev AND test (#11) and the gateway restarted. Related to #97, #112, #38, #26.

149. **A field that exists on the record but not on the screen that fixes it ("in case they forgot"), and a reference the route never
    checked.** The request: a Project box on the edit screens of an expense and an advance, for someone who forgot to attach one. Read
    first: `expense_claims.project_id` has existed since migration 281 and the New Requisition form sends it, but the claim EDITOR (the
    screen a person uses to fix a rejected or draft claim, `ExpenseClaimEditor`) had no Project box and the revise route
    (`POST /:id/revise`) did not accept the field, so a forgotten project could never be added once the claim existed. The advance side
    already had it: `MyAdvanceModal` (the editor of a rejected advance request) carries "Project (optional)" and its revise route takes
    `project_id`, so nothing was built there (the user first said "edit invoice", then "sorry, advance"; checked before building, the
    box was already there; say so rather than adding a second one). A project invoice is always tied to its project, so no invoice screen
    needed it.
    Built for the expense claim: the revise route takes `project_id` (left out keeps the stored one, null clears it, an id sets it) and the
    editor has a Project select that offers the same list as the requisition form (`PROJECTS_QUERY`, `includeAll`, so it follows the
    person's project access), shows "No project" for none, keeps naming the claim's own project when the list does not hold it, and sends
    `project_id` ONLY when changed (the #58 pattern: saving a line edit never rewrites it).
    (a) *The reference was never judged.* `request-self` stored whatever project id arrived, with no company check (a foreign key does not
    care which company owns the row): the same class as #114 / #85b. A new `claimProjectProblem` (`lib/claimProject.ts`) refuses a project
    of another company or an unknown id ("Project not found", 422) on BOTH the create and the revise, before a claim number is taken; on
    revise only a CHOICE is judged (the project the claim already holds, sent back unchanged, passes). Nothing else on the claim changes on
    a refusal (tested).
    (b) *A Select with a `placeholder` prepends its own empty row (#101).* I gave the box both an explicit "No project" option and a
    `placeholder`, and the test found two "No project" options; the explicit option alone is enough.
    (c) *Adding Apollo to a component that was REST-only is a fixture change in every test that mounts it (#85d).* Four test files that
    render the editor (the editor, its city test, the employee's popup, the claim page) had no Apollo provider and 23 tests failed until each
    got a hoisted, stable `useQuery` mock; the editor is mounted only while someone is editing, so the project list is fetched only then.
    Not done: nothing re-checks the project at approval or posting beyond what already happened; the line-level project on an expense claim
    is untouched; an advance can no longer be given a project once it has left the request stage (that was already so). Not verified in a
    browser or in Arabic on the real page.
    Tests: `services/finance/tests/expense-claim-project.test.ts` (real Postgres through the routes, 13: saved, optional, another company's
    and unknown id refused with no claim left, revise keeps / sets / changes / clears, foreign and unknown refused with nothing else changed,
    unchanged id passes, reads show the project; 5 mutations killed), `apps/web/src/components/finance/__tests__/ExpenseClaimEditorProject.test.tsx`
    (8: the box, the query, sent only when changed, set / change / clear, a project the list lacks, Arabic; 4 mutations killed). Related to
    #57, #58, #85, #101, #114, #146.

150. **A "reverse it" message that points at a screen which has nothing to reverse: a jobsite delivery has no receipt.** In the
    organizer review of a purchase order Finance had sent back (NF-PO), lowering "HDMI cable for the TV" from 3 to 2 was refused
    with "already has 3 received, so its quantity cannot go below that. Reverse the receipt first, or keep at least 3". The PO's
    Receipts tab said "No receipts yet.", with two delivery photos under it. Cause: the PO is a project PO delivered to the
    JOBSITE, and `recordDirectDelivery` creates no `po_receipts` row: it adds to `po_lines.qty_received` and books a project cost
    row (`po_direct_delivery`, additive per line, in the line's currency). `reverseReceipt` works on a receipt, so for this kind of
    delivery the message advised something the app could not do, and the only way back was a SQL fix. The same blind spot as #45
    (advice in an error message must be walked through the real screens): grep every refusal that says "reverse/cancel/undo X first"
    and open the screen where that is done, for each kind of document that can reach it (here: Store In vs jobsite).
    Built: `undoDirectDelivery(poId, input: { lines: [{ po_line_id, qty }], reason })` (gateway, `lib/undoDirectDelivery.ts`) and an
    **Undo delivery** card at the top of the PO's Receipts tab (`UndoDeliveryCard`, `lib/undoDelivery.ts`).
    Rules (all enforced on the server, mirrored on the page for what is drawn): the reason is required (trimmed, 500 characters) and
    is judged FIRST, before anything is read; the same people as `reverseReceipt` (`system_admin`, `company_admin`, or the
    `procurement.po.reverse_receipt` key: no new permission was added); only a project PO delivered to the jobsite (the purpose is
    checked on its own, not only the project link, a test proves it); only in `approved`, `bought`, `goods_received`,
    `finance_review`, `finance_audit` and `returned_to_organizer` (the held order of a review Finance sent back is exactly the case
    that needs it), never from `payment_pending` on, where Finance has accepted the order and PO Returns is the road; any quantity
    above zero up to what was received; a line that ALSO has a draft or confirmed receipt is refused and pointed at that receipt's
    Store In page (a reversed or cancelled receipt does not count); a line on an AP invoice or covered by a vendor return is refused
    (same two guards as `reverseReceipt`); all lines or none (one transaction, row locks on the PO and the lines).
    Effects: the line's received quantity goes down; its project cost row is removed when nothing is left, otherwise it is scaled to
    the remaining quantity (amount x remaining / received), which keeps the average price of deliveries made at different prices
    (2 at 10 plus 1 at 15, then 1 back, leaves 23.33, not 25 or 20); a custom item still waiting in the store keeper's catalog queue
    from this delivery leaves it (or shrinks), one already catalogued is left alone; the PO status is NOT changed (like
    `reverseReceipt`), so a PO at Goods received with nothing delivered simply shows the "record the delivery" bar again, and one held
    for the review goes on to its approval; a Log row (`delivery_undone`, naming each item, the quantities and the reason) and an
    `audit_log` row are written in the same transaction. Delivery photos are left where they are (the person removes them).
    The review's message now says "Reverse the receipt (or undo the jobsite delivery) on the purchase order first".
    Traps met. (1) *A passing test can be vacuous.* `Card` forwards `data-tour` (#97a) but not `data-testid`, so my first
    "the card is not drawn" tests passed for the wrong reason (nothing carried the id, so the element was never found, drawn or not).
    The tests asking "is it there" failed first and showed it; every "is not there" test is only a test if its twin "is there" passes
    with the same selector. The id is now on a wrapper `div`. (2) A mutation that survived named a missing case: the purpose check
    was masked by the missing project link (a stock PO has neither), so a test needs a stock-purpose PO that DOES carry a project and a
    jobsite destination. (3) Batch-applying mutations to one file and restoring each from its own backup leaves a half-mutated
    file (#148); a loop that the harness moved to the background kept running, and the file was only safe to touch after it ended.
    Wait for the whole loop, then diff the sources.
    Not done: there is no undo for goods delivered into INVENTORY by a confirmed receipt from here (that is `reverseReceipt` on
    the Store In page, unchanged); a vendor return already covering the line must be reconciled first; no notification is sent;
    nothing was looked at in a browser or in Arabic on the real page.
    Tests: `services/gateway/tests/undo-direct-delivery.test.ts` (real Postgres through the real mutations and the real schema, 38:
    the rules alone, whole and partial undo, the weighted average, currency, several items, the custom-item queue, every refusal
    leaving nothing changed, all allowed statuses, who may, another company, an older tab with no reason; 20 mutations killed, one
    survived first), `apps/web/src/lib/__tests__/undoDelivery.test.ts` (statuses pinned to the server file, which lines offer the
    button, when the card is drawn), `components/procurement/__tests__/UndoDeliveryCard.test.tsx` (the card, the dialog, what it
    refuses, what it sends, what happens on success and on a refusal, Arabic) and the "undo a jobsite delivery" block in
    `pages/procurement/__tests__/poGoodsReceivedPage.test.tsx` (the page wiring: permission, purpose, destination, status, a line
    on a confirmed receipt, the edit lock, the call and the reload). Related to #45, #65, #105, #112, #148.

151. **A vendor's lump sum does not fit a four-decimal unit price, and money recomputed as quantity x price drifts from the
    total that was actually paid.** A Finance-flagged purchase in the organizer review (30 pieces, 67,000 IQD in all) could only
    be typed as a unit price: 67,000 / 30 = 2,233.3333..., and 30 x 2,233.3333 = 66,999.999, so the exact figure could never be
    entered. Evidence: `po_line_purchases.actual_unit_price` and `discounted_unit_price` are `NUMERIC(20,4)`, and every total was
    computed as quantity x price (`qty_ordered * unit_price` in the resolvers, the jobsite cost, the committed figure, the return
    item's generated `line_total`). Fix (option B, the user's choice after a recommendation): migration 343,
    `po_line_purchases.line_total` (nullable; NULL = the buyer typed a unit price, so every older purchase is unchanged). A typed
    total IS the exact money of the purchase and the unit price becomes a derived, rounded reference; a total and a unit price, or a
    total and a price after discount, are refused together (the total already is what was paid), and the server owns the rule in one
    place (`services/gateway/src/lib/purchaseTotal.ts`: `planPurchasePrice`, `purchaseMoney`, `purchaseMoneySql`), mirrored for the
    page in `apps/web/src/lib/purchaseTotal.ts` (the page keeps no second copy of the arithmetic). Inputs: Items Bought's entry card,
    the review's Change form and Add an item each have a "total for the whole quantity" box (`lineTotal` on `recordLinePurchase`,
    `editReviewPurchase`, `addReviewLine`; `actualUnitPrice` became nullable on the two inputs so an older tab still works).
    What reads the exact total now (found by grepping `unit_price`, `actual_unit_price` and `po_line_purchases`, not by the screen
    reported): the fork (the child PO line's `total_price`, so the PO total, the AP invoice, the advance settlement and the completion
    journal, which already read `total_price`, are exact); the reapply of a returned order; the review's "was / now" totals and the
    snapshots of removed lines and replaced purchases; the jobsite delivery cost and its re-price; what a vendor return takes off;
    and what Cost Control counts as committed.
    Design points worth keeping.
    (a) *No second copy on the PO line.* The PO line already holds `total_price` apart from `unit_price`, so no new column is needed
    there. The readers that used `qty x unit_price` need to know the line was bought for a typed total: `typedTotalSql` says so when
    `total_price` is NOT the rounded product yet is within what a rounded four-decimal price can explain (`qty x 0.00005`), and has no
    stock part. Any other line (a plain price, or a total that drifted for another reason, such as an old edit) keeps the old
    per-unit arithmetic, so no existing number changes. `lineAmountSql(qty)` then takes that quantity's SHARE of the total, so a full
    delivery or return is exactly the total and a part is its proportion.
    (b) *A generated column had to become a plain one.* `po_return_items.line_total` was `GENERATED ALWAYS AS (quantity_returned x
    assessed_unit_price)`, which could never hold a share of a typed total. Migration 343 drops the expression (existing values stay),
    a BEFORE INSERT trigger gives any row inserted without a value the old product (so scripts and older code cannot leave a NULL),
    and `createPOReturn` writes the share. A damage return stays quantity x the assessed price (someone assessed that price).
    (c) *What a change means in the review.* A total typed makes the total the money; a typed price or discount puts the purchase
    back to quantity x price; a quantity alone keeps the UNIT PRICE, so a typed total scales with it (the Change form shows the
    scaled total, so what is shown is what the server keeps). Correcting a total by a rounding amount only (the unit price is the
    same) is deliberately NOT a change that needs a PO Admin: the approval counts compare price and quantity, and a thousandth is not
    worth an approval; the money is still applied (`moneyChanged` in the reapply, the strict `0.00005` compare in "nothing to
    change").
    (d) *Stock stays per unit, on purpose.* Inventory keeps one unit cost to four decimals (Store In's `qty x unit_price` is the value
    of what was received), so the shelf can differ from the purchase by less than half a ten-thousandth per unit (0.001 on the 30
    pieces). The domain rule says so; do not "fix" it by storing a total on stock.
    Traps met. (1) *A passing first run proves nothing.* All 14 cost tests and 25 flow tests passed on the first run; the mutation
    check (22 gateway, 23 web) is what showed the tests mean something. 2 web mutations survived and each named a missing test: a
    discount typed before the total that came back when the total was cleared, and the recorded-purchase line not showing the total.
    (2) A requisition's reapply test expected a PO Admin for a 0.001 correction; the rule above says it is a plain confirm. (3) A
    shell command whose heredoc held test code failed to parse and ran nothing (#69 again, three times this session): write test files
    with the file tool. (4) `eslint --fix` on a legacy file is not allowed (#37): findings on my own lines were listed with
    `git diff -U0` ranges and fixed with ESLint's own fix ranges only (14 on first run, 0 after).
    Taking part of a typed-total purchase from stock (`Use stock instead`) scales `line_total` with the quantity and Undo puts it back;
    that was first written untested and now has a test in `requisition-review-add-remove.test.ts` (both mutations killed). Not covered
    by an automated test, said plainly: the backfill scripts
    (`backfill-direct-delivery-cost.ts` still re-prices with quantity x unit price) were NOT changed; a typed total is not offered on
    the "Apply to all items" card (it makes no sense across different items); nothing was looked at in a browser, in Arabic on a real
    page or on a phone. Needs migration 343 on dev AND test (#11), the gateway restarted, and `packages/db` is not involved.
    Tests: `services/gateway/tests/purchase-line-total.test.ts` (27, real Postgres through the real mutations and the real schema:
    the rule alone, record, the fork, the reopened review's edit, scale, price, typing over a rounded price, added item, review
    totals) and `purchase-line-total-cost.test.ts` (14: the SQL rule, jobsite delivery whole and in parts, re-price, returns whole and
    part, damage return, trigger default, committed); web `lib/__tests__/purchaseTotal.test.ts` (8), the "line total" blocks in
    `ItemsBoughtPage.test.tsx` (13), `OrganizerReviewPanel.test.tsx` (13) and `AddReviewItemModal.test.tsx` (6). Related to #6 (money
    recomputed in several places), #56 (a copy that does not follow its source), #124 (the discount it sits beside) and #36.

152. **A reference column that reads the live product while the document it sits on is already approved.** The "Inventory cost"
    column of a requisition (and of its child purchase orders) was `NULLIF(p.standard_cost, 0)` read straight from the product, so
    buying and receiving the item, which updates the product's Cost, changed the figure on a requisition that had been approved on
    the old one. What did NOT move, and so was left alone: the line's own store price (copied at the inventory check) and the Store
    Out line's cost (copied from it when the draft is made; confirming reads that stored cost). Fix (migration 344, the user's
    choice: freeze at approval, rebuild what can be rebuilt): `po_lines.approved_inventory_cost`,
    `approved_inventory_cost_currency` and `inventory_cost_frozen_at`. `approveRequisition` freezes every catalog line in the same
    transaction as `approved_unit_price`; before approval the column still follows the product (it is a reference while the
    requisition is worked on). One SQL fragment (`services/gateway/src/lib/inventoryCostFreeze.ts`, `inventoryCostSelectSql`) is
    used by BOTH line builders (the PO lines query and the requisition lines query: a field added to one builder only reads empty
    on the other page, #43), and the three statements that make a line from an approved one copy the frozen columns: the fork's
    extra purchase lines, the split on a returned order, and an item the organizer adds in a review (frozen when added, by a
    per-line statement: the requisition-wide one would also freeze older unrebuilt lines at today's Cost).
    Design points worth keeping.
    (a) *A separate marker, not a NULL cost.* "No cost was recorded at approval" is a real frozen answer, so `inventory_cost_frozen_at`
    says whether a line was frozen; the cost column alone could not tell "frozen, empty" from "never frozen". A cost of 0 is stored as
    NULL (a deliberate reset), exactly as the live read does.
    (b) *The freeze never overwrites.* Both freeze statements carry `inventory_cost_frozen_at IS NULL`, so a second path, a re-run or a
    later review can never replace what approval wrote first.
    (c) *The backfill says what it can know.* `scripts/backfill-approved-inventory-cost.ts` (compiled by the gateway build, run on the VPS
    like the other backfills: dry run by default, `--apply --actor-email` writes in one transaction, one audit row per line, then a
    re-read of the COMMITTED data) rebuilds the Cost at the requisition's first `approve` row from `product_cost_history`: `history`
    (the last logged change at or before the approval), `unchanged` (nothing logged for the product before or after, and the approval
    is later than the history begins, so the live Cost is the Cost at approval). It does NOT guess: `review` (the first logged change
    came after the approval; the Cost before it is that change's `old_cost`, but its currency is not recorded, and #96 shows currency
    flips with a magnitude jump) is listed for a person, and `unknown` (approved before the history began, 20 Sept 2026) is left live.
    `inventory_cost_frozen_at` is set to the approval time, so the line says when its figure was true. A line with no catalog product,
    a requisition never approved and one that only has a Finance re-approval (`approve_review`) are not candidates.
    How to spot the class: a screen on an approved document whose "reference" number moves while the document does not; ask what the
    number is joined to (`LEFT JOIN products p ... p.standard_cost`) and when it should have stopped following it.
    Traps met. (1) *A test fixture that gives the line its product AFTER approval* (the reopened-review fixture does) freezes nothing,
    so a "the copy carries the frozen figure" test failed even unmutated, and the mutation that removes the copy then looked KILLED for
    the wrong reason; the test now writes the frozen state onto the item itself and asserts the copy. Always run the unmutated test
    before trusting a kill. (2) A phantom column in my own test query (`po_lines.created_at` does not exist: #1) broke five tests at
    once. (3) A mutation run edits the files it tests: the commit was held until it finished and every mutated file was compared with
    its backup (identical).
    Not done: the web needs no change (the GraphQL fields are the same); the older whole-flow PO approval path was not changed (no live
    PO uses it); the "cost unchanged for N days" warning still reads the live Cost on purpose (#111); the lines in the `review` and
    `unknown` groups keep following the live Cost until a person decides. Needs migration 344 on dev AND test (#11) and the gateway
    restarted. Tests: `services/gateway/tests/inventory-cost-frozen-at-approval.test.ts` (9, real Postgres through the real approval, fork
    and schema), `backfill-approved-inventory-cost.test.ts` (13: every rule, a dry run writing nothing, company scope, audit, a second
    run), a case in `requisition-reopened-use-stock.test.ts` (the split) and the older `po-lines-inventory-cost.test.ts` unchanged and
    green; 19 mutations, all killed (one, the split copy, only after its test was fixed). Related to #43 (two builders, one field), #56
    (a copy that does not follow its source), #96 (currency flips) and #111 (the live Cost's age).

153. **A free-text field typed into a `VARCHAR(n)` column with no limit on the screen or in the resolver shows the raw
    database error, and a `<Trans>` key with no text prints its dotted name beside it.** The last step of the Invoice
    Builder (Ratawi Field Road Traffic Signs, 45,100 USD) answered "value too long for type character varying(500)" and, under
    "Ready to create invoice", printed `fin.invBuilder.invoiceFor`. Cause 1: `project_invoice_lines.description` was
    `VARCHAR(500) NOT NULL` since migration 021; a pasted specification is longer, `createProjectInvoice` and
    `updateProjectInvoice` wrote `l.description` unchecked, and the description box has no `maxLength`. The transaction rolled
    back, so nothing was saved and no invoice number was used. Cause 2: the `<Trans i18nKey="fin.invBuilder.invoiceFor">` in
    `InvoiceBuilder.tsx` had no text in `en.json` or `ar.json` (#51 again; a build never notices).
    Fix (migration 345): the column is `TEXT` (a widening, every value kept), with NO database CHECK on purpose: a limit the
    database enforces shows the same raw error the next time it has to change. The rule people can act on is one function,
    `assertInvoiceLineDescription` (`services/gateway/src/lib/invoiceLineDescription.ts`): at most 2,000 characters, counted as a
    person sees them (code points, so an emoji or an Arabic letter is one), checked for every line of a create and of an edit
    BEFORE a document number is taken, with a message that names the line and both numbers ("Line 2: the description is 2,001
    characters, the limit is 2,000. Please shorten it."). The missing label was added to both languages with the project name in
    the highlighted `<0>` part. The other paths that insert lines (the projects service's REST create from sources, the workflow
    import) take descriptions from existing records and were not given the limit; they no longer hit 500 either.
    How to spot the class: a message that quotes `character varying(n)`; for every user-typed text field, find its column with
    `information_schema.columns` (`character_maximum_length`) and ask where the screen or the server says what the limit is.
    Other `VARCHAR(500)` columns that a person can type into were NOT checked (line descriptions in migration 007, handover and
    punch descriptions, notification titles): grep them before the next report.
    Tests: `services/gateway/tests/invoice-line-description.test.ts` (real Postgres through the real ApolloServer, 9: the rule alone,
    the column is TEXT, a 1,000+ character description stored whole and read back, exactly 2,000 accepted, 2,001 refused naming the
    line with nothing written and no invoice number burned, the same on edit, an edit refusal changing nothing),
    `apps/web/src/i18n/__tests__/invoiceBuilderKeys.test.tsx` (the label in en and ar). 6 mutations (the boundary, counting UTF-16
    units, no check on create, no check on edit, the check after the number is taken, the message without the line), all killed.
    Needs migration 345 on dev AND test (#11) and the gateway restarted. Not verified in a browser. Related to #51, #26, #28.

154. **Two vendor records with one name split one supplier's purchases into several purchase orders.** AW-REQ-2026-0132 (Al Watanyia)
    became three POs (AW-PO-2026-0125 to 0127), all USD, all "asnkar". The split code is not at fault: `forkChildPurchaseOrders`
    makes one child PO per distinct `vendor_id`, and the purchases pointed at three DIFFERENT vendor records, all named "asnkar",
    created on 2 Dec at 08:32:27, 08:35:27 and 08:35:40 (about a minute before each purchase was recorded). The likely path is
    "+ New vendor" used on each line instead of picking the vendor just made. `createVendor` never checked for an existing name and
    `vendors` has no unique index on it (only the Cash Purchase vendor has one, migration 268). On production (read-only, 2026-12-05)
    this had split exactly two requisitions (AW-REQ-2026-0132 into three, AW-REQ-2026-0159 into two) and 8 active vendor names
    existed more than once (Al Watanyia 2 names / 5 records, Factory 1 / 2, Yakam 2 / 4).
    Fix (step 1 only, by the user's choice): creating or renaming a vendor refuses a name an ACTIVE vendor of the same company
    already has (`services/gateway/src/lib/vendorName.ts`, `assertVendorNameFree`), compared ignoring capital letters and extra
    spaces, Arabic included, with a message that names the existing vendor. Rules that were decisions: a deactivated vendor does not
    count (a supplier may be set up again); another company's vendor does not count; Cash Purchase counts like any other; a vendor
    that ALREADY shares its name with another can still be edited as long as its own name is unchanged (the vendor form always sends
    the name, so a plain rule would lock the existing duplicates out of every edit while they wait to be merged). The Items Bought
    "+ New vendor" box checks the loaded vendor list first (`apps/web/src/lib/vendorName.ts`, a mirror of the rule) and, instead of
    creating, says "A vendor named X already exists" with a "Use X" button that picks it for the line (or for all lines); the server
    stays the authority, and the vendor form shows its message. There is no admin override: another supplier with the same trading
    name needs a different name.
    NOT done, waiting on the user: the three existing POs stay as they are (they are at Finance review under their own numbers);
    the 8 duplicate vendor groups are not merged (a data change on money documents: repoint purchases and POs per group after a
    backup and the user's confirmation); the fork still groups by vendor record, deliberately, so a duplicate stays visible.
    How to spot the class: a purchase order split whose vendor, currency and project are all the same on screen; compare
    `purchase_orders.vendor_id` and the vendors' names (`SELECT lower(btrim(name)), count(*) FROM vendors WHERE is_active GROUP BY 1
    HAVING count(*) > 1`). A "one per X" grouping is only as good as the uniqueness of X.
    Tests: `services/gateway/tests/vendor-name-unique.test.ts` (real Postgres through the real ApolloServer, 13: refusal and message,
    capitals, spaces and tabs, Arabic, different and contained names, another company, a deactivated vendor, Cash Purchase, rename
    refused with nothing changed, rename to a free name, own name unchanged in other capitals, an existing duplicate still editable,
    another company's vendors invisible), five more in `ItemsBoughtPage.test.tsx` (notice, Create held back, Use picks it and creates
    nothing, a free name still creates, a deactivated vendor, the notice clears). 16 mutations (9 server, 7 web), all killed.
    **A mistake worth keeping: a mutation script destroyed four source files.** The script backed up each file with
    `"$scratch\$k154.bak"`, which PowerShell reads as the variable `$k154` (empty), so all four backups went to ONE file called
    `.bak`, and the first "restore" overwrote the gateway `resolvers.ts` (2 MB), `ItemsBoughtPage.tsx` and both `vendorName.ts` files
    with the same 2.5 KB gateway library. Only the script's own "RESTORED IDENTICAL: False" line and a run of "pattern matched 0
    times" gave it away, and I caught it only because I read the log instead of the summary. Nothing was committed. Recovered from a
    byte-exact backup of the resolvers made earlier the same day (then re-applied the three vendor edits and checked `git diff`
    showed only my lines), from git HEAD for the page (it had no other uncommitted work), and by rewriting the small file. Rules:
    in PowerShell write `"${k}-154.bak"`, never `"$k154.bak"`; the script now aborts unless each backup is byte-identical to its
    original BEFORE the first mutation and the four files are all different; read the whole log, not the "DONE" line; and take a
    `git stash`-free safety copy (`git diff > file`) of files you are about to mutate when they hold work that exists nowhere else.
    Needs the gateway restarted and a hard refresh (#19). Not verified in a browser. Related to #12, #23 (one thing, several records),
    #101 (a pick list), #153.

155. **A timestamp printed by slicing its stored text shows UTC: three hours behind Baghdad, and the wrong day after 9 PM.**
    The Approval Log of NF-REQ-2026-0232 read "Submitted for inventory check 2026-12-03 13:37" and "Verified the prices and sent
    for approval 2026-12-04 23:00". The stored values are `13:37:23+00` and `23:00:08+00`, and the people who made them were
    at 4:37 PM on 3 December and 2:00 AM on **5** December in Baghdad. Nothing is wrong with the clocks (checked read-only: this PC
    UTC+3, the VPS and Postgres UTC and NTP-synced, no service with a `TZ` override); every moment is stored in UTC, which is right.
    `ActivityTimeline.tsx` (the Log tab of a requisition and of a purchase order) printed `created_at.slice(0, 16)`, and
    `packages/db/src/client.ts` returns TIMESTAMPTZ as plain text ("2026-12-03 13:37:23.011172+00"), so what it printed was the UTC
    wall clock. How to spot it: a time that is exactly 3 hours behind the person's watch; a date that is "yesterday" for anything done
    between midnight and 3 AM; grep `slice(0, 16)`, `slice(0, 19)` and `.replace('T', ' ')` in `apps/web/src`.
    Decisions (the user's): every time is shown in **Baghdad time** whatever the device's zone, in **12 hours with AM / PM**
    ("2026-12-03 4:37 PM"; Arabic uses ص and م, digits stay Latin like every other date in the app).
    Fix, first step only: `apps/web/src/lib/dateTime.ts` (`parseDbTimestamp`, `formatDateTime`, `dateTimeAttr`, `COMPANY_TIME_ZONE`),
    used by the Approval Log. Rules worth keeping: (a) the text is read BY HAND, never with `new Date(text)`: browsers disagree about
    an offset with no minutes ("+00") and about a space instead of "T", and Safari and Firefox can answer Invalid Date for what Postgres
    sends; (b) text with no zone at all is taken as UTC, because the database session is UTC; (c) a date with no time (a DATE column)
    is returned as it is, it has no zone to convert; (d) text that is not a date is shown untouched, never hidden or blanked; (e) the
    zone is a fixed company setting, `Asia/Baghdad` (UTC+3, no daylight saving), not the device's, so a phone set to another zone
    agrees with the office; (f) `<time dateTime>` now carries the real moment in UTC, not the stored text.
    STILL OPEN, not changed: about 130 other displays in 69 files use the browser's own zone (`toLocaleString`, `toLocaleDateString`,
    `toLocaleTimeString`, `formatDate`): right on a PC set to Baghdad, wrong on a device in another zone, and unchecked in Safari and
    Firefox for the "+00" text; the printed documents (`invoiceHtml`, `poHtml`, `requisitionHtml`, `storeInHtml`, `storeOutHtml`,
    `voucherHtml`, `advanceHtml`, `expenseClaimHtml`); anything built on the server (emails, worker PDFs, notifications), which runs in
    UTC; the mobile app; and "today" decided in UTC (default dates on forms, counts "created today"), which is a day behind between
    midnight and 3 AM. Also NOT changed on purpose: `ProjectDetail.tsx` has two `slice(0, 16)` on an HSE permit's `validFrom` and
    `validTo`; those are the values of a datetime-local edit box, not a display, and changing what the box shows without changing what
    it saves would corrupt the round trip. Look at how the server stores them before touching them.
    Traps met. (1) `process.env.TZ = 'America/Los_Angeles'` inside a test file is honoured by Node on Linux and macOS but NOT on Windows
    (`getHours()` stayed at the PC's UTC+3), so a "the device zone does not matter" test cannot be proved on this PC: the guard runs
    only where the zone really changed (CI), and a second test pins the formatter's construction (`Intl.DateTimeFormat` called with
    `timeZone: 'Asia/Baghdad'` and `hour12: true`) which holds everywhere. A formatter that dropped its zone would pass every value
    test on a PC set to Baghdad. (2) Two existing tests pinned the old output (`2026-01-16 09:30`): they now say `12:30 PM`, on purpose.
    Tests: `lib/__tests__/dateTime.test.ts` (24; the real four entries of the log above, the day change after 9 PM, midnight and noon,
    no daylight saving, offsets with and without a colon, no zone, long fractions, impossible days, Arabic, a Date, never hiding
    unreadable text), `components/procurement/__tests__/ActivityTimeline.test.tsx` (the real log rows, the attribute, Arabic) and the
    log assertion in `RequisitionDetail.test.tsx`. 13 mutations (the zone option, 24 hours, AM and PM swapped, the Arabic marker, offset sign and minutes, the fraction, a day that does not exist, hiding unreadable text, the attribute, no-zone read as local, the timeline going back to the raw text, its attribute), all killed. Needs a hard refresh. Not verified in a browser or on a phone. Related to #25
    (RTL and i18n conventions), #73 (a mock that hides the layer the bug lives in), #14.

156. **A conversation per requisition and per PO: an append-only table fights its own foreign key, "who may open it" must be the page's gate, and two feeds merge only on a fixed-width key.**
    The request: one chat per document that replaces the scattered notes, so a rejected document's owner can answer, and Finance and the PO approver can ask. Phase 1 (migration 346; phases 2 to 4 in `CONVERSATION_PLAN.md`): the Log tab became **Conversation** on both pages (tab keys `log` / `approval_log` unchanged, only the label), one merged feed of the document's approval-log rows (as steps; a rejection as a card with its reason and, under the newest only, the lines flagged now) and typed messages (bubbles), a composer with an optional "About line", an unread badge on the tab, and `documentConversation`, `documentConversationSummary`, `postDocumentMessage`, `markConversationRead` in the gateway. Nothing is stored twice: events stay in `requisition_approval_log` / `po_approval_log`; messages are `document_messages` (append-only, `company_id` on every row, `doc_id` polymorphic with no FK because one column points at two tables); the read mark is `document_message_reads` (one row per person and document).
    (a) *An immutability trigger blocks the foreign key's own cleanup.* The table is append-only (a trigger refuses any UPDATE), and `po_line_id` is `ON DELETE SET NULL` so a message outlives its line (the label is a snapshot, `line_label`). Postgres performs SET NULL as an UPDATE, which the trigger refused, so deleting a line a message pointed at failed with "cannot be changed after it is sent". Found by a test that deleted a line, not by reading. The trigger now allows exactly one change, `po_line_id` going from a value to NULL with every other column equal (`ROW(...) IS NOT DISTINCT FROM ROW(...)`), and a test checks that the same statement changing the body is still refused. How to spot it: any "no updates" trigger on a table that also has an `ON DELETE SET NULL` / `CASCADE` column; delete the referenced row in a test.
    (b) *"Who may open it" is the document's own gate, never a new one.* A PO conversation follows `canViewPurchaseOrderGW` (what `purchaseOrder(id)` uses). A requisition's gate is only "is it the caller's company's" (that is all `requisition(id)` checks), so the requisition conversation is exactly that wide; a stricter one would show a person a page they can open and a tab that is empty or refused. The plan assumed the requisition had a role gate like the PO; reading `requisition(id)` first found it does not. A malformed or another company's id is "missing" (null / "Document not found"), indistinguishable from outside, and never a database error. The text of a message is judged before anything is read or written, so a refusal leaves no row (the statement order is not observable from outside; do not write a test for it, the mutation that swaps the two is equivalent).
    (c) *Two feeds merge on a fixed-width UTC key, with a stable tie-break.* `created_at` comes back as text with a varying number of fraction digits, so text order is not time order. Both queries select `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')` as `sort_key`, and ties (rows of one transaction share a clock) sort events before messages, then by id, so the order is the same on every load. A PO free note (`po_approval_log.action = 'note'`, from `addPOLogNote`) is something a person wrote, so it is shown as a message (and counts as unread for others), not as a step. The feed returns the newest 500 and says so (`truncated`, `total`); unread is counted over ALL entries, so a long conversation cannot hide what is new.
    (d) *Unread is per person, per company, and a person's own words never count.* The read mark has the user, the document and the company in its lookup; a test with a mark filed under another company and another person's mark found both filters were untested (the first mutation run left four survivors on exactly these). System events never count as unread (a status change is on the page already). The badge asks a cheap summary (`documentConversationSummary`, same function as the feed, so the two cannot disagree) every 60 s, the open feed every 20 s; opening the tab marks it read once per batch of new messages (a guard on `docId:unread`, because the mutation's function can change identity every render and the effect would loop), and a failing read is swallowed on purpose (background bookkeeping, nothing for the person to do).
    (e) *Rejection cards show the log reason plus the lines flagged NOW, not the flags as they were.* A line holds one flag at a time (`flag_reason` is overwritten when the next approver flags it), so an older rejection cannot show its own flags. The newest rejection card lists what is flagged today (audit flag first, else the approver's flag, open until the filer answered it, gone when resolved: `flaggedLinesOf`). Keeping every round's flags needs a snapshot at rejection time: phase 2, migration 347.
    (f) *The composer is outside the PO's edit lock.* The PO page puts its edit forms inside a `<fieldset disabled={lock.lockedByOther}>`; the Conversation block is not inside it, so someone else editing the PO does not stop a message (a test pins it). The old Log tab's note box (`addPOLogNote` mutation, state and import) was removed from the page; the server mutation stays for older tabs. Line comments (`po_line_comments`) are untouched until phase 4.
    Traps met. (1) The first run of the gateway tests in the worktree failed with "Cannot read properties of undefined (reading 'requireAssertions')": the wrong vitest copy; call the gateway's own (`services/gateway/node_modules/vitest/vitest.mjs`) through a runner that reads the main checkout's `.env` without printing it. (2) A test insert into `po_lines` needs `total_price` (NOT NULL) and a unique `(po_id, line_number)`. (3) Requisition-log fixtures: `requisition_approval_log` columns are in a different order from `po_approval_log`; a VALUES list written from memory put an action into a uuid column. (4) 13 older page tests asserted the old Log tab (the empty message, the note box, the raw approval-log rows); they were rewritten for the Conversation tab, not patched, and the older suites that only mock Apollo needed the two new operations (`DocumentConversation`, `DocumentConversationSummary`) answered by name. (5) The shared `Input` has no accessible-name prop and the composer is a label-wrapped `Textarea`, so tests find it by its placeholder. (6) ESLint's type-aware rules refuse an untyped `vi.fn()` (`no-unsafe-member-access` on `mock.calls[0][1]`): type it (`vi.fn<unknown[], unknown>()` in vitest 1.6) and cast `calls[0] as unknown[] | undefined`. (7) The passing first run proved little: the mutation check (28 gateway, 29 web) left 5 gateway and 3 web survivors, each naming a missing test (a log event marked "mine", a read mark or a message of another company or another person, the older rejection card with no reason, the read effect running again when the function changes, an unhandled read failure); one gateway survivor (text judged before or after the access check) and one web one (`!posting` in `canSend`, because the button's own `loading` already disables it) are equivalent and were left. A runner that classifies a kill by an assertion keyword misses jest-dom's wording ("Received element is not disabled"): read a "not a result" with exactly one failing test as a kill, after checking the baseline is clean.
    Not done in phase 1, by plan: questions with ask / answer / close, notifications (needs worker cases, #60), My Queue row, attachments, the flag history, detaching the conversation into its own window, folding `po_line_comments` in. Needs migration 346 on dev AND test (#11) and the gateway restarted. Not verified in a browser, in Arabic on the real page or on a phone.
    Tests: `services/gateway/tests/document-conversation.test.ts` (real Postgres through the real resolvers and the real schema, 39; 28 mutations killed after the additions), web `components/procurement/__tests__/ConversationTab.test.tsx` (50), `lib/__tests__/conversation.test.ts`, `hooks/__tests__/useConversationUnread.test.tsx`, and the Conversation blocks of `RequisitionDetail.test.tsx` and `poGoodsReceivedPage.test.tsx`. Related to #24 (a gate and the list that mirrors it), #38 (nullable GraphQL fields), #36 (history kept as rows), #155 (times in Baghdad time).

162. **Questions in the conversation (phase 2a, migration 347): a state that cannot be UPDATEd lives in the rows that settle it, "who may be asked" is one function for the picker and the server, and a notice only for someone who can open the link.**
    Built on #156. A person asks ONE other person a question; only that person answers; an administrator can close it with a reason. The Conversation tab got a Message / Question switch in the composer (a person picker, an Ask button), a question card (who is asked, Open / Answered / Closed, Answer and Close question for the people who may), an "Open questions" filter, a line at the top ("Open questions: 3", "Waiting for you: 1") and the tab badge. In-app notices tell the person asked, the asker when it is answered, and both when it is closed. Phase 2b (attachments, the flag history at each rejection) is NOT built.
    (a) *Append-only means the status is derived, not stored.* `document_messages` refuses every UPDATE (#156a), so a question cannot be marked "answered". The answer and the closure are rows of their own with `reply_to_id` pointing at the question, and a unique index (`WHERE kind IN ('answer','closure')`) lets at most one of them exist per question. A question is open while nothing points at it. `mergeConversation` computes `question_status`, `can_answer` (open and the viewer is the person asked: an administrator is NOT) and `can_close` (open and the viewer is an administrator) in one place, and the page draws exactly those flags. The database also keeps the shape (`document_messages_shape_check`: a question names who is asked, an answer or closure names its question, a plain message names neither) and the immutability trigger now compares the two new columns too, or a foreign key's SET NULL could have changed them unnoticed. How to spot it: a status column you want to flip on an append-only table; an "answered" flag that disagrees with the rows.
    (b) *Two people settling at once.* The "already settled" checks in the answer and close mutations are a courtesy; the unique index is the guard. A race test fires an answer and a closure together and expects exactly one row and the same sentence for the loser (the insert catches Postgres error 23505). Without the catch the loser gets a raw database error.
    (c) *"Who can be asked" is one function.* `conversationParticipantsGW` builds the list (the organizer, a PO's creator, PO Admins, administrators, anyone in the log or the messages) and keeps only people who can open THE DOCUMENT (`userCanOpenDocumentGW`: an active role in the company, plus `canViewPurchaseOrderGW` for a PO with the person's strongest role). The picker query and `askQuestion` both use it, and a test asks every listed person successfully. This is #24 applied before it could drift: the list on the screen is exactly what the server accepts. A requisition has no creator column, so only a PO lists one. A person who took part but has no role in the company, or cannot open the PO now, is not offered and not accepted.
    (d) *A notice is for someone who can open the link.* `notifyConversationGW` skips the author and anyone who cannot open the document (a past speaker who lost access would get a link that says "not authorized"), and sends each person once. The eight types (`REQ_|PO_` x `CONVERSATION_MESSAGE`, `QUESTION_ASKED`, `QUESTION_ANSWERED`, `QUESTION_CLOSED`) come from one function whose results are string literals, and the worker has a case for each (in-app only, same payload keys as its neighbours: `requisitionId` for REQ_, `poId` for PO_, #60). The existing guard test only finds `type: 'REQ_...'` literals, so a second guard in `req-notification-handlers.test.ts` finds these eight by name and fails for a missing worker case. A plain message tells the organizer, a PO's creator and the last three other people who spoke (`messageRecipients`, pure). The notice is awaited inside the mutation (not fire-and-forget) so a test reads it deterministically (#35), and any failure is caught and logged: the message is already saved.
    (e) *The tab badge is not "unread".* A question put to you is one of your unread messages until you open the tab, then it is read but still waiting on you. `attention = max(unread, myOpenQuestions)` (adding would count the unread question twice), so the badge stays while a question waits for you and shows new messages from others. The "header chip" the plan mentions was NOT built as a separate chip: the counts are on the tab badge and at the top of the tab.
    (f) *Codegen cannot read an interpolation inside a selection set.* `src/graphql/**` is scanned by graphql-codegen. The first draft built every operation from a string of shared fields (`${ENTRY_FIELDS}` inside `{ ... }`), which codegen cannot resolve (#108c). The shared fields are a real fragment (`ConversationEntryFields`) interpolated at the END of each operation, which it can.
    Traps met. (1) Shell escaping again (#69, four times): a regex lost its backslash through `node -e` / a heredoc and a test passed or failed for the wrong reason (a worker guard regex `cases+` matched nothing); write patch scripts with the file tool, or use the edit tool for a one-line change, and read the regex back. (2) A test that asked a person to be told about a closed question on a PO failed because the person could not open that PO: correct behaviour, wrong fixture; use a requisition (any company user can open it) when the point is who is told. (3) The shared `Select` with `options` is the searchable portal select: open it with a click on what it shows, choose on mouse down. (4) The "unused key" test collected keys only from `t('convo.x')` calls and so reported the five person labels, which live in a lookup table; it now collects every quoted `'convo.x'`. (5) A mutation runner that classifies a kill by assertion keywords reads jest-dom's "Received element is not disabled" as "not a result": a run with exactly one failing test and no crash is a kill once the baseline is clean.
    Mutation-checked: 39 gateway and 28 web mutations. On the first run 31 of 39 gateway (29 plus 2 that failed a test without an assertion keyword) and 26 of 28 web were killed; the survivors named missing tests (a person with no role in the company, a question whose asked person lost access to the document, an administrator closing their own question, the kind tag colour) and each got one; two more tests (a question sent while one is in flight, the Arabic person labels) were added before the run for mutations I expected to survive, and killed them. Left as equivalent: the "already settled" pre-checks (the unique index gives the same sentence), the question lookup's company filter (the document gate right after it gives the same refusal), the requisition company filter inside `userCanOpenDocumentGW` (the caller's own access check comes first), the notice de-duplication (recipients are already distinct) and clearing the answer text on Cancel (opening the box clears it).
    Not done: attachments (the CHECK `document_attachments_entity_type_check` must be widened first, #20), the flag history at each rejection, a My Queue row for a question waiting on you, an email for a question, detaching the conversation, folding line comments in (phases 2b to 4). Needs migration 347 on dev AND test (#11), `packages/db` is not involved, and the gateway and worker restarted. Not verified in a browser, in Arabic on the real page or on a phone.
    Tests: `services/gateway/tests/document-conversation-questions.test.ts` (real Postgres through the real resolvers and schema, 57), the phase 1 file (39, summary assertions loosened to `toMatchObject`), `services/worker/tests/req-notification-handlers.test.ts` (+9), web `ConversationTabQuestions.test.tsx` (36), `ConversationTab.test.tsx` (50), `useConversationUnread.test.tsx`. Related to #24, #35, #60, #108c, #156. (Numbered #162, not #157: #157 to #161 were taken on the dev branch by other work while this was built. Migration 348 is taken there too, so phase 2b starts at 349.)

163. **Files on a conversation message (phase 2b, migration 349): the generic attachment routes check nothing, so a new entity type needs them closed, and the message and its files are one transaction.**
    Built on #156 and #162. A message, a question and an answer can carry up to 5 files of up to 10 MB each (any type the upload check already allows). The composer has an **Attach files** button and a chip per chosen file with a remove button; the files are uploaded first, one by one, and the message is sent with their ids; each file on a message is a button that fetches a short-lived link and opens it. The answer box has its own picker, a closing reason has none.
    (a) *The generic paths are open, so this type must be refused by them (#48, #82).* The REST `POST /files/attach`, `GET /files/attachments` and `DELETE /files/attachments/:id` check only the company, and `verifyAttachmentEntityOwnershipGW` answers `true` for any type it does not know. For `document_message` that would let any company user add a file to someone else's message, list a conversation's files without the document's access rule, or delete a file from a message that "cannot be changed after it is sent". Now the ownership function answers `false` (so `entityAttachments`, `attachFile` and `detachFile` refuse), and the three REST routes refuse the type (403 on attach and delete, an empty list on read). The only way a file gets onto a message is the conversation resolvers, and the only way to read it is the feed, which already applies the document's own gate. A source-level reason is not enough: `conversation-files-rest.test.ts` drives the three routes through supertest against real Postgres (the login replaced by headers naming a real user and company). How to spot it: when adding an entity type to `document_attachments_entity_type_check`, ask which of the open routes could now reach it.
    (b) *The CHECK constraint again (#20).* Migration 349 widens `document_attachments_entity_type_check` with `'document_message'`, carrying forward migration 321's list, and a test reads the live constraint and asserts the new value and a spread of the old ones are present.
    (c) *A message and its files are one transaction, and a file's status is the guard.* The files are checked BEFORE anything is written (this company's, status `uploaded` = confirmed and unused, uploaded by the caller, category `attachment`, within the size limit; a refusal names the file), then the message, its attachments and `UPDATE files SET status='attached' WHERE id=$1 AND status='uploaded'` run in one `withTransaction`. The UPDATE names the status it expects, so a file taken by something else between the check and the write fails the whole message instead of being shared; a test hijacks the pool query to take the file in that gap and expects no message and no attachment. The text and the access are judged before the files, so a refused message touches no file. An answer that loses the race with a closure rolls its files back too (the unique index raises 23505 inside the transaction, so the attachments never commit). The returned entry is built from the rows written, never re-read through the shared pool (#27).
    (d) *Upload before send, and what a failure keeps.* The web uploads each file in order (stopping at the first failure), then calls the mutation with `fileIds`; with no files it calls the mutation at once and sends no `fileIds` key (so every older assertion on the variables still holds). A failed upload sends nothing, shows the server's sentence and keeps the text and the files; a refused message keeps both too; success clears both. The button is busy while uploading, so a second click uploads nothing. The picker refuses a file over the limit by name and a pick that would pass five, adding NOTHING from that pick.
    (e) *The feed's file query is one query for all messages, company scoped on the FILE and skipping deleted files.* Two mutations survived until a test attached another company's file and a deleted file straight into the table; the page then shows only what this company may see.
    Traps met. (1) Shell escaping again (#69, five times): regex backslashes and `\n` inside patch scripts and mutation lists were lost; a test regex `(\d+)` became `(d+)` and returned NaN, and a mutation pattern with a real newline in single quotes did not parse. The edit tool for one-line changes, and template literals in script files. (2) The mutation list had patterns that a prettier pass had since re-wrapped; a pattern that matches 0 times is "not a result", rewrite it from the live text. (3) A runner that classifies a kill by assertion keywords misses vitest's "promise resolved instead of rejecting" and jest-dom's "toBeDisabled" wording; with a clean baseline, one or a few failing tests at the mutated spot are kills, but read one sample message first. (4) The answer box opens inside the feed, ABOVE the composer, so the composer's file input is the LAST on the page and the answer's is the first; a test helper that took "the last input" sent files to the wrong box. (5) `@typescript-eslint/non-nullable-type-assertion-style` and `no-non-null-assertion` fight each other on `.at(-1)`; index the array instead.
    Mutation-checked: 27 gateway and 31 web mutations. Survivors that named missing tests got them (a file of another company or a deleted file attached to a message; files left after a question was saved; the answer's button while its files upload). Equivalent and left: the answer button's own "not uploading" check (its `loading` state already disables it), a missing `return` after the picker's refusal (it then passes the unchanged list on).
    Not done: attachments on a closing reason; a preview of images in the feed (a file opens in a new tab); removing a file after sending (by design); the flag history at each rejection and a My Queue row for a question (still planned for 2b). Needs migration 349 on dev AND test (#11, applied locally), the gateway restarted and a hard refresh. Not verified in a browser, in Arabic on the real page or on a phone.
    Tests: `services/gateway/tests/document-conversation-attachments.test.ts` (real Postgres through the real resolvers and schema, 26), `conversation-files-rest.test.ts` (4), web `ConversationTabFiles.test.tsx` (25), `lib/__tests__/conversation.test.ts`. Related to #20, #27, #48, #82, #156, #162.

164. **A field that keeps only the newest value cannot answer "what did the first rejection say": snapshot at the one choke point, match by the transaction clock (phase 2b-ii, migration 350), and a question as a My Queue row.**
    Built on #156, #162 and #163. Two things. (1) Every line an approver flags at a rejection is kept with that rejection, and each rejection card in the Conversation tab lists ITS OWN flags with where each stands on the line today. (2) A question put to you is a My Queue row ("Q" tag, type Question, action "Answer question") that opens the document on its Conversation tab.
    (a) *The cause.* `po_lines` holds ONE flag per line (`flag_reason` is overwritten when the next approver flags the line), so after a second rejection the first could no longer say what it had flagged. The phase 1 card showed what is flagged NOW under the newest rejection and nothing for older ones. 13 mutations write flags, but all go through one function, `applyLineFlags`, so the history is written there (a `document_flag_history` row per flagged line: label copy, reason, who, from which stage, the order the approver listed the lines in), not in 13 places. How to spot it: a "current value" column that the UI also uses as history; ask what happens to the old value when it is overwritten.
    (b) *Matching a history row to its log row without an id.* The flags and the rejection's log row are written in the same transaction, so they share `NOW()`. The history's `flagged_at` is read back from the line itself (`INSERT ... SELECT pl.flagged_at`), and the feed attaches flags to the events whose fixed-width UTC sort key equals it (the same `sort_key` the merge uses, #156c). No second id to keep in step; the price is that the match is by time, so tests insert a foreign row at exactly the same instant and expect it NOT to show (another document, another document type with the same id, another company). Without those three tests the three scoping filters were all unobservable: mutations on each survived.
    (c) *Rows of one transaction share a clock, so say the order.* A first run returned the flags of one rejection in random order (`ORDER BY flagged_at, id` with a uuid id). A `position` column holds the index in the approver's list. Same trap as #35.
    (d) *Where a flag stands today* is computed on read by joining the line: still this flag and not addressed = open; addressed = answered; resolved; a later flag replaced it, or the line is gone = older (no tag). A removed line keeps its label and reason because the label is a copy and the line id goes to NULL (`ON DELETE SET NULL`), as for messages (#156a). The mutation "removed line is not older" is equivalent: NULL compares as distinct, so the join already says older.
    (e) *Old data stays old.* Rejections made before the migration have no rows, and nothing can rebuild them (the flags were overwritten). Their card falls back to what is flagged now, for the NEWEST such rejection only, as in phase 1; a rejection that has its own flags never shows the current ones (a test pins both). Finance-audit rejections do not go through `applyLineFlags`, so they have no history and use the same fallback: not covered by the snapshot, said plainly.
    (f) *No foreign keys on the people.* The first version of the table had `flagged_by REFERENCES users`. The next full run of an OLD suite (`line-review-flags`) failed in its cleanup: it deletes its users, which a history row now pointed at. Every rejection in every test now writes a row, so a history table that blocks deleting users breaks unrelated suites. `flagged_by` is a plain uuid (a history outlives its people), and the table keeps only the foreign keys that point at things that are never deleted in tests (`companies`, `po_lines` with SET NULL). How to spot it: a new table written by an old code path.
    (g) *My Queue.* `myOpenQuestions` returns the open questions put to the caller in their company, then drops each one the caller can no longer open (the conversation's own gate, `conversationAccessGW`, so a row never opens to "not authorized"). The page adds one row per question (kind `question`, `needsApproval: false`: a request for an answer is not a sign-off, so the approval tile and its filter leave it out), waiting since it was asked, oldest first, with the line label in front of the question when it is about a line. The row opens `/procurement/(requisitions|purchase-orders)/<id>?tab=conversation`, so both detail pages now read `?tab=conversation` once for their first tab (any other value keeps the lines tab). Two gateway mutations survived and are redundant guards, not gaps: the company filter on the question (the join onto the document is company-scoped too, so a foreign row has no number and is skipped) and the question-kind filter (only a question can name an asked person: the table's shape CHECK).
    Traps met. (1) `within(list).getAllByRole('listitem')` counts the flag rows nested in a card as well; use the feed's own children. (2) A test title with an apostrophe written through the shell broke the file ("this document's"): use the edit tool. (3) `@typescript-eslint/no-non-null-assertion` on every `arr[0]!` in a new test: a `must()` that throws. (4) A one-failing-test result without an assertion keyword is a kill once the baseline is clean: read one sample message (vitest says "promise resolved instead of rejecting").
    Mutation-checked: 15 gateway flag mutations and 8 web, 7 gateway queue mutations and 10 web; every survivor is equivalent or redundant as written above, the real ones got tests. Not done: a flag history for Finance's audit flags and for "Return to Organizer" (they use the audit columns), reconstructing flags of rejections made before 350, emailing a question, an unread dot for a question in the sidebar. Needs migration 350 on dev AND test (#11, applied locally), the gateway restarted and a hard refresh. Not verified in a browser, in Arabic on the real pages or on a phone.
    Tests: gateway `document-conversation-flags.test.ts` (15, real Postgres through the real rejection mutations), the "questions put to me" block of `document-conversation-questions.test.ts` (8), web `ConversationTabFlags.test.tsx` (11), `MyQueuePageQuestions.test.tsx` (9) and a deep-link test in each of the two page test files. Related to #35, #156, #162, #163, #24.

165. **The conversation in a window of its own (phase 3): a window nobody is looking at must not read what arrives in it, and a portal that renders its own parent recurses.**
    Built on #156 to #164 and on the receipts window (#103). The Conversation tab has an **Open in a window** button. It tries a floating Document Picture-in-Picture window first (no address bar, stays on top, can go to a second screen) and falls back to a pop-up at `/viewer/requisitions/:id/conversation` or `/viewer/purchase-orders/:id/conversation` (a tab on a phone); a blocked pop-up is said in a toast. The window shows the same tab, with the same messages, questions, files and flags, and polls like the page does (20 s for the feed). It names itself "(2) PO-2026-0007 · Conversation": the count is what is unread there, the number comes from a new `DocumentConversation.doc_number`. Its position and size are remembered (own key `fnc_conversation_window`, not the receipts window's).
    (a) *Reading is a look, not a render.* The tab marks the conversation read as soon as it draws unread messages. In a window left on a second screen that would mark everything read while nobody looks, and the badge would never count. A detached tab marks read only while its window is focused and visible (`useWindowActive`: focus, blur and visibilitychange of THAT window); the page's own tab is always active, as before. So a message that arrives in an unattended window stays unread, the title says how many, and it is marked read the moment the window is clicked. How to spot it: any "mark as seen" effect that depends on data only; ask who is looking.
    (b) *The floating window is a portal of the page's own tab* (the receipts viewer's trick): the tab draws a second copy of itself into `pip.win.document.body`, so language, theme and the data connection are the page's, with every prop the page gave (lines, flagged lines, notes), and it closes with the page (a picture-in-picture window cannot outlive its page). The copy is drawn with `inWindow`, which hides the button AND the portal: without the second guard a copy would see the same window and draw another copy of itself without end. A mocked test that shares one window between both copies crashed the worker with out-of-memory instead of failing, which is how the guard was found; the two mutations that remove it can only be detected as a crash. Keep the guard on the portal, not just on the button.
    (c) *The pop-up page loads only the conversation, not the document.* It has no line picker ("About") and no list of lines flagged now (both need the requisition or purchase order loaded), no document notes; what each rejection flagged is in the feed (#164). It is a deliberate trade for a window that opens at once; the portal copy keeps everything. Said in the page's file header and the domain note.
    (d) *Reuse, not copy.* The geometry and placement helpers of the receipts window are exported and reused (`popupFeatures`, `windowGeometry`, `validGeometry`, which was the one thing that had to be exported), and the floating-window hook (`usePhotoPip`) is used as it is; only the key of the remembered position and the route are new.
    (e) *Routes.* Both are outside the app shell, behind login and `procurement.po.view`, like the photo windows; the server's own gate for the conversation still decides what is shown (a person who cannot open the document gets "not available to you", not an empty window).
    Traps met. (1) A window test needs a real `Document` for `document.title`: `document.implementation.createHTMLDocument`; jsdom's `hasFocus()` is false unless defined. (2) The mutation runner reads vitest's "Tests 5 passed (15)" as zero failures: a worker crash (out of memory) must be read from the output, not the count. (3) A `getByRole('button')` found a `title` on the wrapping span, not the button: the first version of "no button in the window" asserted `button[title]`, which matches nothing and passes for the wrong reason. (4) The systemActor strings of requisitions and purchase orders are identical in English, so a mutation that swaps them is equivalent.
    Mutation-checked: 37 web mutations (the button and its fallbacks, the read gate, the title, the portal, the opener, the focus hook, the page's wording and geometry); survivors were equivalent (the title effect in the page: no window, so nothing to name; the actor wording) or killed only by a crash (the portal guards). The gateway part is one field (`doc_number`), tested for both document types and through the schema. Not done: a line picker in the pop-up, the unread count on the browser tab of the PAGE while it is in the background, a sound or desktop notification, remembering that a window was open when the page is reloaded. Not verified in a browser (the floating window needs Chrome or Edge 116 and a real click; nothing here has seen it open), in Arabic on the real page, or on a phone.
    Tests: web `ConversationTabWindow.test.tsx` (15), `lib/__tests__/conversationWindow.test.ts` (12), `hooks/__tests__/useWindowActive.test.ts` (5), `pages/procurement/__tests__/ConversationWindowPage.test.tsx` (7, including the two routes), gateway `document-conversation.test.ts` (+3). Related to #103, #156, #162, #163, #164.

166. **Folding an old per-line comment system into the conversation (phase 4, migration 351): keep the words, drop the machinery, and say what the numbers will do.** The PO and requisition pages each had a "line comments" dialog (`po_line_comments`: text, a flag info / warning / dispute, a Resolve button, a flag dot on the note button). The conversation (#156) can already carry a message about one line (`document_messages.po_line_id`), so a second place to write about a line only split what people said. Decisions (the user's): flags are dropped and the text is kept (the 334 old comments become plain messages); the note button opens the Conversation with that line already chosen in "About"; line comments are open to whoever can open the document.
    What was done. (a) *Migration 351 copies, it does not move.* Each comment becomes a message of its document (a purchase order when `po_id` is set, else a requisition), with the original time (`created_at` is kept, so the feed order is the truth), the label `Line N · name`, and its flag written as a word in front (`[Warning] `, `[Dispute] `, `[Info] `) because the colour is gone and the meaning should not be. The original row is left in place and `imported_comment_id` (unique) makes the copy idempotent, so running the file twice adds nothing; the test runs the migration file's own SQL over known comments, as the earlier ones do. The automatic "item added" notes and blank ones are not copied. (b) *Authors.* `document_messages.author_id` became nullable and gained `author_name` (a CHECK needs one of the two): a comment's author was only ever a typed name (`created_by_name`), matched to a user only when exactly one active user has that display name, otherwise the message keeps the name and no user (a wrong guess would put words in a real person's mouth). The feed reads `COALESCE(person name, author_name)`; the notice speakers skip a null author. The immutability trigger compares the two new columns too. (c) *Imported messages are never unread.* Hundreds of old comments must not light every document's badge: `countUnread` skips `imported`, which is server-only. (d) *Reads and writes.* `poLineComments` now answers from messages and questions that name a line of the document (PO or requisition, same access rule as the conversation), in the old shape with `flag: null` and `resolved: false` so a browser tab that still asks keeps working; `addPOLineComment` and `resolvePOLineComment` are gone from the schema. (e) *Page.* The note button is a count (`LineNoteButton { count, onClick }`) that sets `lineRequest { lineId, n }` and switches to the Conversation tab; `ConversationTab` sets "About", focuses the box (a new `n` re-applies it, a line the document does not have is ignored) and, after a post or a question, also refetches `POLineComments` so the count on the page behind updates. The old modal file and its tests were deleted, and the codegen output (`schema.graphql`, `generated.ts`, `schema-types.ts`) regenerated.
    Consequences worth knowing. The count on a PO line no longer includes notes written about the same line while it was still on the requisition (those stay in the requisition's conversation); the old stale-tab calls to the two removed mutations fail until a refresh; some locale keys of the old dialog (`po.detail.info/warning/dispute/comments/itemDescriptionLabel`, `req.detail.noteFlagOpen`) are now unused and were left; a migrated message from an unmatched or ambiguous author shows only the name that was typed. How to spot the class: two write paths for "a note about X" with different permissions; before removing one, copy its data into the other through an idempotent migration tested by running the real file, and check every count and badge that read the old table.
    Traps met. (1) A fixture that attaches a requisition line to a PO that already has line 1 hits `po_lines_po_id_line_number_key`; make the PO with no lines. (2) A cut of `graphql/procurement.ts` left a fragment of the deleted mutation that broke codegen with "Missing semicolon": run codegen right after removing GraphQL documents. (3) The shell again ate backslashes in patch scripts and test titles (#69): the file tool or the Edit tool only.
    Mutation-checked: 11 web mutations (the line-exists guard, setting the line, the focus, the effect's key, the refetch of the counts, the count label, the click, the PO and requisition wiring) all killed against a 403-test baseline; the backend rules (placement, labels, flags as words, left-out notes, author matching, never unread, idempotence, trigger and CHECK, the new `poLineComments`, the removed mutations) are pinned by `services/gateway/tests/line-notes-in-conversation.test.ts` (30, real Postgres). Not verified in a browser, in Arabic on the real pages or on a phone, and production was only counted, never changed. Tests: web `ConversationTab.test.tsx` (the `lineRequest` block), `LineNoteButton.test.tsx`, the line-note blocks of `RequisitionDetail.test.tsx`, the notes-button test in `poGoodsReceivedPage.test.tsx`. Needs migrations 346, 347, 349, 350 and 351 on dev AND test, and the gateway restarted. Related to #156, #162, #164, #165, #36 and #26.
157. **A note left at an approval, kept for good: one append-only table, saved in the approval's own transaction, and a
    mutation runner that read every failing run as a pass.** The request: "when an approver approves something he can leave a
    note and it is shown with it and does not get removed". Asked how long it must live, the user chose a permanent list of
    notes (not one field that the next approval overwrites), and, after "every document with an approve button", narrowed it to
    expense claims, advances and requisitions. Migration 348, `approval_notes (company_id, entity_type, entity_id, step, note,
    created_by, created_at)`: one generic table, so another document type is one registry entry (`APPROVAL_NOTE_STEPS`) plus
    one screen hook-up. Append-only on purpose (no edit or delete path), so a rejection and a resubmission never remove an
    earlier note and a second approval adds a second one. The note is optional, at most 1,000 characters counted as a person
    sees them (code points); the database keeps only "not blank" and the length as CHECKs, NOT the entity type or step (an
    allow-list in code, a CHECK would need a migration per document type).
    Rules worth keeping.
    (a) *The note is written in the approval's transaction.* Claim Approve and Pass Audit, advance Approve (REST, `withTransaction`)
    and `approveRequisition`, `confirmOrganizerCheck`, `approveReview` (GraphQL; the last inside `forkChildPurchaseOrders`'s
    `beforeFork`) insert it next to the status change, and only when the approval really happened (`row &&`), so a refused
    approval (409, department review pending) leaves no note. A note that is too long is refused BEFORE anything changes (REST 422
    `NOTE_TOO_LONG`, GraphQL error with the count and the limit); a blank or non-text note means "no note" and never blocks an
    approval. The GraphQL argument is nullable (`note: String`) so an older tab keeps working (#38, #112).
    (b) *Reads carry the notes everywhere the document is read.* Finance builds them in SQL (`approvalNotesSelectSql`, json_agg
    in time order, company AND entity type filtered) in claim GET `/:id`, `/mine`, `/awaiting-my-review` and advance GET `/:id`,
    `/mine`; the gateway adds `Requisition.approval_notes` as a FIELD RESOLVER (#34), in the same `Object.assign` block as
    `department_review`: a second `Requisition:` key in another block would silently overwrite the first. The employee's own popups
    and the page of an employee a claim was handed to (#143) show the card read only, so the person who filed it reads what was
    said. The card is not printed.
    (c) *One shared lib in two services.* Finance cannot import the gateway's file, so `approvalNotes.ts` exists twice and a test
    in the finance suite reads both and fails when the shared parts differ; the web limit is pinned to both by `approvalNote.test.ts`.
    (d) *Approve now takes one more click.* A small dialog (`ApproveWithNoteDialog`; the advance page's own approve dialog got the
    note box inside it) asks for the optional note. Six older web tests that clicked Approve and expected the call at once now click
    the button, check nothing was sent, confirm in the dialog (scoped with `within(getByRole('dialog'))`) and then assert the call.
    A rule that adds a step to an existing action is a fixture change in every suite that performs it (#112).
    (e) *THE MUTATION RUNNER READ EVERY FAILING RUN AS A PASS (the lesson).* The first run reported all seven claim-route mutations
    as SURVIVED, including "accepts a too-long note", although the same mutation by hand fails a test at once (500 where 422 was
    expected). Cause: PowerShell 5.1 turns a native command's stderr into error records when it is captured with `2>&1`, and
    vitest prints failures on stderr, so the summary line the classifier searched for was not in the captured text; green runs (all
    stdout) parsed fine, which is why the unmutated baselines passed and the check looked sound. Fix: run through `cmd /c "node ...
    > file 2>&1"` and read the file, strip ANSI with `[regex]::Replace`. Rules: a runner must be checked against ONE mutation known
    to fail before its survivors are believed (an all-SURVIVED start is the tell, #17); a kill needs `Tests  N failed`, a run with no
    test count is "not a result"; and stopping a runner by `TaskStop` can leave a mutation in the working tree: the run was stopped
    in the middle of an advance-route mutation and `employee-advances.ts` was left with the wrong entity type until it was found by
    `grep` and restored byte for byte from the runner's own backup (compared with `cmp`). After ANY interrupted runner, diff every
    target against its backup before doing anything else.
    (f) *Same traps as before, met again.* A shell heredoc or `node -e` ate backslashes and `\v` (a `\vitest` in a JS replacement
    string became a vertical tab) while patching the runner (#69): write scripts with the file tool, and use forward slashes in paths
    handed to node. Web tests must be started from PowerShell in this worktree (Git Bash gives duplicate-React failures on every
    test); finance and gateway use their own `node_modules/vitest/vitest.mjs` (2.1.9).
    Not covered, on purpose: advance settlement and cash-return approvals, an over-tolerance purchase's approval, and every other
    document with an Approve button (vouchers, vendor invoices, project invoices, variation orders, leave). Each is one registry
    entry and one hook-up when asked. Notes cannot be edited or deleted from the app (an administrator would use SQL). Not verified
    in a browser or in Arabic on the real pages. Needs migration 348 on dev AND test (#11), then gateway and finance restarted.
    Tests: `services/finance/tests/approval-notes.test.ts` (28, real Postgres through the routes), the "approval notes on a
    requisition" block in `services/gateway/tests/requisition-organizer-review.test.ts` (14, through the real schema), and on the web
    `approvalNote.test.ts`, `ApprovalNotesCard`, `ApproveWithNoteDialog`, `ExpenseClaimDetailApprovalNotes`,
    `ExpenseClaimReviewPageNotes`, `EmployeeAdvanceDetailApprovalNotes`, `RequisitionDetailApprovalNotes`, `ApprovalNotesInPopups`
    and the "approving with a note" block of `OrganizerReviewPanel.test.tsx`. Related to #34, #38, #57, #85, #112, #143.

158. **A line that was split at the fork keeps one row on the requisition for two different things, and a "was" value is stored
    whether or not it differs.** The organizer review of NY-REQ-2026-0042 (HDMI cable for the TV) showed Qty 2 beside a purchase of
    3 @ 7,000 = 21,000, and "Qty: was 3" under it although the quantity was still 3. Nothing was wrong in the data. History: ordered 6,
    an admin edit made it 5, bought 5; in the first review the organizer lowered the purchase to 3 and the 2 not bought were accepted
    as short. When the purchase orders were made the line SPLIT (the fork's second shape, #145): the order line holds the 3 (received
    3), and the original requisition line stays behind as the short part (ordered 2, `short_marked_at` set, total 0, on no order), with
    the purchase record still pointing at it (`po_line_purchases.po_line_id` is the requisition line). Finance then returned the order,
    the review reopened, and its table draws the requisition line: the Qty column printed the row's own ordered quantity (2) while the
    Bought cell, built from the purchases, said 3. Second symptom, same row: the server stores `review_original_qty` AND
    `review_original_price` together at the first edit of a purchase (the 2 Dec price fix 6,999 to 7,000 also stored "qty was 3"), and
    the details printed a "was" for every stored value without comparing it with the current one.
    How to spot it: a review row whose Qty disagrees with the purchase beside it; a requisition line with `short_marked_at` AND a
    purchase hanging off it; a "was X" equal to the current value. Query: `po_lines` of the requisition with `short_marked_at IS NOT NULL`
    joined to `po_line_purchases`.
    Fix (display only, no data or schema change): `reviewLineBoughtQty` (`OrganizerReviewPanel.tsx`) returns the quantity bought
    for a line that is short-marked and has purchases, and the requisition page's Qty column uses it only while a review is active; a
    line not marked short keeps its ordered quantity, so the first review still reads "ordered 5, bought 3", and a short line with no
    purchase keeps its own. `purchaseQtyDiffers` and `purchasePriceDiffers` decide whether the details print "Qty: was" and
    "Unit price: was" (the price compares the price that counts, with a tolerance of 0.00005 and the currency; a currency change counts
    on its own). The "Changed" chip still follows the stored marks (the server clears them when everything is back to the start), so it
    was right all along. Not changed, noticed: the order line on the returned order still held the old price and total (6,999 and 27,000)
    until the review is approved and the reapply recomputes it; why that total was 27,000 was not traced.
    Traps met: PowerShell variable names are case-insensitive, so `$BK` (the backup folder) and `$bk` (the hashtable of backups) were
    ONE variable and the mutation runner aborted at its backup step (before any mutation, which is the only reason it was harmless);
    name them differently. All 17 new tests passed on the first run, so the 12-mutation check came before any claim (all killed). Not
    verified in a browser. Tests: the "quantity of a split, short line and the 'was' lines" block in `OrganizerReviewLines.test.tsx`
    and the "Qty column of a split, short line" block in `RequisitionDetailReview.test.tsx`. Related to #41 (a number shown two ways
    on one page), #115 to #121 (the review), #129, #145 (the fork's two shapes).

159. **Widening a column's limit is a layout change for everything that prints it: the invoice paginator kept "at least one row per
    page, however tall", and a long description broke the printed letterhead invoice.** AW-INV-2026-0011 (Al Watanyia, a line with a
    903-character description) printed 4 sheets for 3 pages: sheet 2 had no title block and no "Page N of M", its table ran up
    over the letterhead's header, and page 1 was left with a gap. Cause chain: #153 turned `project_invoice_lines.description` from
    `VARCHAR(500)` into `TEXT` with a 2,000-character rule, so a 903-character description could be saved for the first time (before,
    it was refused), and the printed table has never had to hold a row that tall. The description column is only about 130 px wide, so
    903 characters wrap to about 50 lines (about 180 mm), taller than the room on ANY page (138 mm on a continuation page).
    `paginate()` placed the first row of a page however tall ("a page keeps at least one row, so this always terminates"), the row
    carried `break-inside: avoid`, and Chrome could not fit it, so it pushed the whole row onto a fresh sheet that is a fragment of the
    same page box (no top padding, no marker): exactly the symptom of #63. Not a data problem: the stored text really ended "...installation
    is e" (cut before it was saved, likely when it was pasted; the client's completion certificate says "...excluded from our offer").
    How to spot it: a printed invoice with more sheets than the markers say; a sheet whose first thing is the table head; a long
    description; `SELECT max(char_length(description)) FROM project_invoice_lines`. Whenever a limit on a printed field is raised,
    print the new worst case (here 2,000 characters) before shipping the limit (#153 did not).
    Fix (print layout only, `invoiceHtml.ts`, the script inside the generated page): a row that is alone on its page and still too tall
    has its description cut at a word boundary (binary search on the number of words that fit, measured with the same print geometry),
    what fits stays on the page, and the rest comes back as a row of its own for the next page, repeated as often as needed. The first
    piece keeps the number, quantity and prices; the pieces after it carry only text (their other cells are empty). A row that still fits
    anywhere is moved whole as before, so ordinary invoices print exactly as they did (18 plain shapes: identical text on every sheet,
    old code against new, in real Chrome). A row with other rows before it on its page moves to the next page first and is cut there only
    if it is still too tall. When words can be cut but not even one fits under page 1's header block (a very tall Deliver To), the row
    starts on page 2 and page 1's table (head only) is hidden; a row that is one unbreakable word taller than a page is left whole, as before.
    Verified in real Chrome (a stand-in letterhead with the footer rising 25 and 41 mm, wire transfer with intermediary bank details): 79
    PDFs, descriptions of 300, 600, 903, 1,500 and 2,000 characters as the first, only, middle or last row, plus two long rows and an
    uncuttable word. For each: sheets equal the page markers, markers 1..M in order, a title block on every sheet, nothing but the title
    in the top 55 mm, nothing in the stamp band, the cut description complete, once and in order (checked word by word). 78 of 79
    clean; the one that is not (a 24-line delivery address) puts the ADDRESS block itself into the stamp band: the header boxes are not
    paginated and that is older than this change, not fixed.
    Traps met. (a) The script is inside a TS template literal: no backslash, backtick or dollar-brace in it, so the word split is
    `split(' ')`, not a regex. (b) The stand-in layout of the pagination test measured a row by an `h=NNN` marker in its text, which a
    cut destroys; it now also gives a row with 20 or more words a height by word count, and a test can give a block a fixed height
    (`data-test-h`) to stand for the header boxes. (c) My own new `describe` sat outside the one with the `beforeEach` that installs
    the stand-in layout, so every height was 0 and the tests failed for the wrong reason: copy the setup when adding a block next to
    an existing one. (d) A first version moved an unbreakable tall row to page 2 as well, leaving page 1 empty; the fallback is limited
    to rows whose words could have been cut. (e) PowerShell variable names are case-insensitive (#158); a Python or PowerShell check that
    reads `FNC` in the stamp band is the stamp image's own text (#53).
    Mutation-checked: 13 mutations on the script, 10 killed, 3 survive and are equivalent in practice (`hi = words.length`: the whole
    text can never fit, so it is never chosen; not opening a page for the rest: the next loop pass opens one; "cut only when 2 words
    fit": any 1 to 19 words are one height in the stand-in, so 1 word never is the answer). Not verified: the real company letterheads
    (a stand-in was used), a physical print. Tests: the "row too tall for any page is split across pages" block in
    `invoiceHtmlPagination.test.ts` (12, one older test rewritten for an unbreakable word). Related to #53, #63, #153.

160. **Clearing a reference when a record is moved can silently take away the right to act on it, because positions are scoped by
    that reference, and a screen that is hidden for lack of the right says nothing.** NF-REQ-2026-0186 (moved from Yakam to Factory in
    #114) showed no way to record a purchase on line 22, Emergency Light Levant ("the dropdown is not working"). The page draws a
    line's entry area only when the viewer is an administrator or holds the Buyer position for THAT requisition
    (`userHasPositionForRequisitionGW`: a position matches by project, department, branch, or, with no scope at all, company-wide).
    Sinan Toza, the procurement officer on the line, holds Buyer only for one branch (Erbil Office). The move had cleared the
    requisition's branch (the old one was Yakam's), so his position no longer matched, and nothing on the row said why. It was the only
    one of 273 Factory requisitions with no branch; the other 272 are all Erbil Office, Factory's only branch.
    How to spot it: "I cannot do X on one document and can on its neighbours"; compare the document's scope columns (`branch_id`,
    `project_id`, the organizer's department) with the viewer's `po_position_assignments`; a document with a NULL scope column that its
    siblings all have. Query: `SELECT branch_id IS NULL, count(*) FROM requisitions WHERE company_id = ... GROUP BY 1`.
    Fix (data, one row, production 2026-12-06): `branch_id` set to Erbil Office after a `pg_dump`, a rehearsal that rolled back, one
    guarded transaction (aborts unless the requisition is still at Items Bought with no branch and Factory has exactly one active branch,
    Erbil Office) and one `audit_log` row (`restore_requisition_branch`, old and new value), re-read on a second connection. No code change.
    Lessons. (a) When a data move clears a column, list what READS that column before choosing "clear": here a scoped permission. The
    move had been done at the user's choice ("branch cleared") and I did not say what that would do to the people who buy for this branch.
    (b) A permission that hides a control with no explanation looks like a broken control; the Items Bought page does say "only a buyer
    position holder..." at the top, but a person looking at a row does not read the top. Not changed: a per-row note where the entry area
    would be. Related to #24 (a queue and the gate it mirrors), #114 (the move) and #130.

161. **Mixed Arabic and English in one text box: the box takes the page's direction, so English typed after Arabic lands on the
    wrong side. One CSS rule fixes every box, and `dir="auto"` was the wrong tool.** In an English page, typing Arabic and then
    switching to English put the English to the RIGHT of the Arabic (the box is left to right, the Arabic run is laid out right to
    left inside it, and what follows in reading order goes after it, on its right). People writing Arabic expect the English to
    continue to the LEFT of it. Nothing in the shared `Input`, `Textarea` or the searchable select's search box set a direction.
    Fix (CSS only, `theme/themes.css`, one rule): `unicode-bidi: plaintext` on `input` with no type, `type="text"`, `type="search"`,
    and `textarea`, none of them with their own `dir`. Each box then takes its direction from its own first strong letter: Arabic
    first makes it right to left and right aligned (English typed next continues to the left of the Arabic), English first stays left
    to right, and a box with no letters yet falls back to the page's direction. Because it is a stylesheet rule it covers every text
    box in the app, the raw ones that are not the shared `Input` included, and no component changed.
    Why not `dir="auto"` (checked side by side in real Chrome, both a left to right and a right to left page): it does the same for
    Arabic-first text, but an EMPTY box with `dir="auto"` is left to right even in an Arabic page, so its placeholder jumped to the
    left; `unicode-bidi: plaintext` keeps the placeholder where the page puts it. It would also have needed a JavaScript value check in
    each component, and a prefix or suffix drawn with `inset-inline-*` would have followed the box's flipped direction. Not covered on
    purpose: number, date, time, email, tel, URL and password boxes (left to right whatever they hold), checkboxes and the like, and a
    box that sets its own `dir` (a code field can force `ltr`).
    How to spot it: Arabic text followed by English or digits that sit on the wrong side; any new input type or component that draws
    its own box (a `contentEditable`, a custom editor) is not covered by this rule and needs `unicode-bidi: plaintext` of its own.
    Verified in real Chrome with the real stylesheet (an English and an Arabic page): the boxes that should match do, and number, email
    and own-`dir` boxes do not; Arabic first gives "X2" on the left of the Arabic in both pages, English first stays left to right,
    empty placeholders sit per the page direction. Not verified: Safari and Firefox (both support the property), and a physical phone.
    Traps met: the test pulls the rule's selector out of the real CSS and asks which elements it matches (jsdom does not apply
    stylesheets), and my first parser found the property name inside the explanatory comment above the rule: find the rule by its
    selector. A literal `new URL('../x', import.meta.url)` in a Vitest file is rewritten and refused (#88): read the file through a
    helper. Mutation-checked: 9 mutations (property, each selector, the `dir` exclusion, number boxes, every input, a forced direction),
    all killed. Tests: `theme/__tests__/textDirection.test.tsx` (9). Related to #25 (RTL and i18n conventions), #80 (put `dir` on the
    inline text, not on the block).

167. **A log note that carries only counters cannot answer "what changed to what", and the facts have to be captured where the old value still exists.** The Log and Conversation of a purchase order that Finance had sent back and the organizer's review then fixed showed one line: "Resubmit to finance. Review approved again: 2 line(s) changed, 0 added". Cause (`reapplyHeldPurchaseOrdersGW`, `resolvers.ts`): the function that applies the review's changes to the held PO kept two counters, `changed` and `added`, and wrote them. The old values are only available inside that function, at the moment before the `UPDATE po_lines` overwrites them (`cur` against the purchase), so a reader could never rebuild them afterwards; the reasons the organizer gave were in `requisition_review_change_reasons` and were not joined in either.
    Fix (no migration; the note is text in `po_approval_log.notes`): the function now collects a sentence per change while it runs and the note is the head line (unchanged, so nothing that read it breaks) plus one bullet per change: a changed line as `"Item": quantity 5 → 7 pc; price 40 → 45 USD; total 200 → 280 USD`, only the parts that really changed (a difference under half a ten-thousandth is not one), both currencies named on every figure when the currency itself changed, "price after discount (the vendor quoted 42.5)" when a discount counts; an added item as `Added "Gasket": 2 pc at 10 USD = 20 USD`; an item moved to stock; a replaced receipt as `was a.jpg, now b.jpg`; a removed item with its quantity, what had been bought from whom and why; every bullet ends with `Reason: ...` from the reasons table (kind `purchase_edit`, `receipt`, `line_added`, `stock`; several reasons joined). The wording is pure functions in `services/gateway/src/lib/reviewApplySummary.ts` (`describe*`, `composeApplyNote`, `fmtNum`), the facts are collected in the resolver. Each order gets only its own changes: a removed item is listed under the order of the vendor it was bought from (matched by the vendor name kept in the removed-line snapshot; with one held order it is that one), and a note is cut at about 3,000 characters with "...and N more changes", never in the middle of a bullet. The Conversation draws an event's note with `white-space: pre-wrap`, so the bullets show as lines.
    Traps. (a) For stock moves the line is deleted or detached in the same function, so its name and the reason lookup must be read BEFORE: the DELETE now `RETURNING`s the description and the line it was made from, and the reason is looked up under both ids (the reason is stored against the requisition line the organizer pressed, which for a line made from an item is its origin). (b) A removal's "which order" is a guess from a vendor name; the fallback to the only held order keeps the common case right, two orders with the same vendor name would list it on both. (c) The first run of the new tests failed for two set-up reasons, not code: the fixture's lines are already received (a quantity cannot go below that, so the test raises it) and a receipt file must be uploaded by the person replacing it. (d) Escapes in shell and Python heredocs broke the test text again (#69): a `\n` became a real line break inside a regex literal, found because esbuild refused to parse the file; use the Edit tool for lines that hold backslashes.
    Mutation-checked: 19 mutations (each detail, each reason, the old total, the old quantity, the unit, the receipt condition and its old name, the added item's name and reason, the owner of a removal, the closed-removals filter, both stock paths, the note itself, the difference threshold, the discount text, the cut), all killed; four survived at first and each named a missing test (the old receipt file name was only matched by a pattern that also matches the fallback, a second round re-listing an old removal, the reason of a stock move from the made-line path, and its name on the detach path). Not done: the ordinary first review (before the purchase orders exist) writes no such note because there is nothing applied yet, its edits already log "was / now" line by line as they are made; old notes already in the log keep their counters (nothing is rewritten). Not verified in a browser. Tests: `services/gateway/tests/review-apply-summary.test.ts` (the wording, pure), `po-return-to-organizer-review.test.ts` ("the note on the order says what changed...", 8 tests through the real return, edit and approve) and two assertions in `requisition-reopened-use-stock.test.ts`. Needs the gateway restarted. Related to #36 (a history that keeps only counts or ids), #129, #147.

168. **A Docker-published port bypasses the host firewall, so "UFW is active, deny incoming" proves nothing about a container.** An
    external DAST scan of production (report DAST-20261206-NPB, 6 Dec 2026) found PostgreSQL on 5432 open to the internet, in cleartext. UFW
    was active with default-deny and allowed only 22, 80 and 443, yet 5432 answered: the container was started from `docker-compose.yml`
    with `ports: '5432:5432'`, which publishes on `0.0.0.0`, and Docker inserts its own iptables rules ahead of UFW's. The app on the host
    connects through `localhost:5432`, so a loopback binding (`'127.0.0.1:5432:5432'`) breaks nothing. It had been exposed since the
    container was created (10 Aug 2026): the container log held 56,755 failed logins, a burst of about 40,000 on 27 Sep to 1 Oct, mostly
    against `postgres`, `admin`, `root`, `mysql`; none against `fnc_app`, no successful foreign login found (connection logging was off, so
    that cannot be proved), no extra roles, databases, untrusted languages, event triggers or `COPY PROGRAM` in the log. `fnc_app` is a
    superuser, so a guessed password would have meant command execution on the host. How to spot it: `ss -ltn` showing `0.0.0.0:<port>` for a
    database or cache; `docker ps` showing `0.0.0.0:`; and test from OUTSIDE (`Test-NetConnection host -Port 5432`), never trust `ufw status`.
    Fixed on the VPS without a code deploy: `docker-compose.override.yml` (untracked there, so `git reset` in the deploy does not remove it)
    got `ports: !override` with the loopback binding (Compose 2.24+; a plain `ports:` in an override APPENDS to the base list), then
    `docker compose up -d --no-deps postgres` (a few seconds of database downtime, volume kept). The repo compose files now bind to loopback
    as well. Same change set, all verified from outside or in a second session:
    (a) the `fnc_app` password was rotated (it had been exposed to guessing for four months, and was also in `/root/.bash_history`, two stale
    `.env` / override backups and the pm2 dump). Trap: inside the Postgres container `pg_hba.conf` has `trust` for 127.0.0.1, so a password
    check against `-h 127.0.0.1` passes with ANY password; verify against the container's own non-loopback address (`hostname -i`), where
    `scram-sha-256` applies. A script written on Windows has CRLF endings and dies on `set -o pipefail` ("invalid option name"): strip `\r`
    before copying it to Linux (it aborted before changing anything, which the script's backups proved).
    (b) nginx: `server_tokens off` and, on the SPA `location /` only, HSTS (no `includeSubDomains`), X-Frame-Options SAMEORIGIN, nosniff,
    Referrer-Policy and a CSP of `frame-ancestors 'self'` ONLY. The scan's suggested `default-src 'self'` would break the app: React inline
    styles, the invoice and document iframes (`srcDoc`) that run their own scripts, blob and data images, the pdf.js worker and uploads to B2.
    Headers are not added on `/api/v1/`, where helmet already sends them (adding them would duplicate them). A real CSP needs a
    `Content-Security-Policy-Report-Only` period first. The nginx config lives only on the VPS (backups: `/root/fnc-erp.nginx.bak-*`).
    (c) SSH: `PasswordAuthentication no`, `PermitRootLogin prohibit-password`, `MaxAuthTries 3` in `/etc/ssh/sshd_config.d/00-hardening.conf`
    (sshd is first-match-wins and `50-cloud-init.conf` sets `PasswordAuthentication yes`, so the file must sort BEFORE it), and fail2ban for
    `sshd` (8 bans within seconds of starting; about 6,270 failed SSH logins a day). Not an IP allowlist: the deploy key is used from GitHub
    Actions runners, whose addresses rotate. Only two keys are authorized (the developer's PC and `github-actions-deploy`). Test the new
    config in a SECOND session before closing the first.
    (d) `credentials: true` removed from the gateway CORS options (`services/gateway/src/app.ts`): the web app and mobile use a bearer token,
    nothing reads or sets a cookie (grepped), so the header only advertised a capability that does not exist.
    Not done: connection logging on Postgres (`log_connections`) so a future review can see successful foreign logins; the stale
    `/opt/fnc-erp/.env.bak-20260811` (still holds the other secrets, JWT and encryption keys, though the DB password in it is dead), the old
    password line in `/root/.bash_history` and `dump.pm2.bak`; making `fnc_app` a non-superuser (migrations may rely on it); a
    report-only CSP. The scan was unauthenticated and external only: IDOR and authorization logic remain untested. Related to #8, #39.

169. **Internal services that listen on every interface are protected only by the host firewall.** `app.listen(port)` binds `0.0.0.0` / `::`,
    so on the VPS the gateway (`*:3000`) and the eight cluster-mode services (`*:3001` to `*:3011`, held by the pm2 "God" daemon) were reachable
    from the internet except for UFW (found during the DAST follow-up, #168; the external scan confirmed only 22/80/443/5432 answered, so nothing was
    exposed, the firewall was the ONLY control). Same family as #168: one misconfigured firewall rule, or one container publishing a port (Docker
    bypasses UFW), would have exposed every internal API. Fix: `env.BIND_HOST` (`packages/config/src/env.ts`, default `0.0.0.0` so local dev and LAN
    testing from a phone keep working) passed to `app.listen(port, env.BIND_HOST, ...)` in the nine HTTP services, and `ecosystem.config.cjs` sets
    `BIND_HOST: '127.0.0.1'` for every app in production plus `127.0.0.1` in the pm2 health-check URLs. nginx already proxies to 127.0.0.1:3000, and
    the gateway reaches the services through `*_SERVICE_URL`. Two things were MEASURED on the VPS with a throwaway two-instance cluster app on a spare
    port (not guessed; deleted afterwards): (a) on the VPS `localhost` resolves to `::1` first and every `*_SERVICE_URL` in `/opt/fnc-erp/.env` is
    `http://localhost:300x`, but both `http.get` and `fetch` (Node 22) reached a service bound only to 127.0.0.1 through the name `localhost`
    (happy-eyeballs fallback), so the `.env` URLs did NOT need changing; (b) a graceful `pm2 reload` that switches a cluster app from `*` to
    `127.0.0.1` succeeds and ends up serving on loopback, but the new workers crash-loop with `EADDRINUSE` (13 and 7 restarts in the test) until the
    pm2 daemon drops the old wildcard socket, because Linux refuses a specific-address bind while a wildcard socket on the port is listening. In
    cluster mode the God daemon creates the listening socket, so the host argument of `listen` decides the bind address, and a change of that
    address is noisy under `pm2 reload`: do it in a quiet hour, expect restart counters to jump, and check that nothing ended `errored` (the
    services have `max_restarts: 10`). The gateway is fork mode (one process holds its own socket), so it simply restarts. Also seen, not changed: pm2 still runs `procurement`, `manufacturing` and `interco` (apps from the removed REST
    services, absent from the current ecosystem file, nothing listening on 3003, 3007, 3008) and the God daemon holds an unexplained internal port
    (`*:37961`). How to spot it: `ss -ltn` showing `*:<port>` or `0.0.0.0:<port>` for anything that is not nginx or sshd.

170. **A message that tells the person to "reverse the receipt first" while the screen that does it refuses the order, and a reversal that leaves the order with nothing to audit.**
    NF-PO-2026-0226 (Nishtimani Factory, 17 kitchen items, 241,300 IQD, received into the store on 5 Dec as NF-SI-2026-000180) was sent back by Finance and the organizer's review needed to lower a quantity. The review refused ("already has N received ... Reverse the receipt first"), the Store In page's Reverse Receipt then refused too: "Cannot reverse a receipt on a PO with status 'returned_to_organizer'". Nothing in the app could make the change, so the order sat locked. `reverseReceipt` only accepts the statuses of the admin correction (`ADMIN_CORRECTION_PO_STATUSES`: approved, ready_to_issue, items_bought, goods_received, finance_audit), and #129 added `returned_to_organizer` for the review without anyone walking the advice in the review's message to the screen that gives effect to it. #150 fixed the same dead end for a JOBSITE delivery (`undoDirectDelivery` allows the held status); a Store In receipt was left. Same class as #45 and #150: grep every refusal that says "reverse / cancel / undo X first" and open the screen that does X for each kind of document that can reach it.
    Read-only production check before building (2026-12-09): the order was `returned_to_organizer`, one confirmed receipt, 17 lines fully received, 0 vendor return items, 0 invoice lines, 17 live and 0 superseded stock moves, so none of the guards the reversal keeps would have blocked it.
    Fix, two parts (no migration). (1) `receiptReversalAllowedForPo` (`lib/poReturnReview.ts`): the held status is allowed in addition to the admin correction's list, and nothing else. It is NOT added to `ADMIN_CORRECTION_PO_STATUSES`, because that list also gates `adminCorrectPO` and would have opened the admin correction on a locked order. Every other guard of `reverseReceipt` stays (permission, reason, confirmed receipt, vendor invoice, vendor return, stock that already moved on, manufacturing order, product cost), and the PO status is left alone. (2) The part that would have turned the first fix into a second dead end: after a reversal the review lowers the quantity and is approved, and `reapplyHeldPurchaseOrdersGW` sent the order back to Finance review only checking whether a quantity was RAISED. A lowered quantity with the receipt reversed is not raised, so the order would have returned to Finance review with nothing received, and Pass Audit needs every line fully received, so it would have stuck there. `lineStillNeedsReceipt` (received plus stock cover short of what the line orders, AND a reversed receipt line exists for it) now sends the order to Goods received for a new receipt, whether or not the review touched the line; the Log note says "A receipt was reversed: record a new receipt for what arrived". A line that is short with a confirmed receipt only (an accepted shortfall) and a line whose reversed receipt was recorded again in full still return to Finance review. Lesson: when a fix lets a person take an action the flow forbade, follow the flow to its next gate and ask whether it still opens.
    Reversing a Store In receipt is irreversible in the app: the stock goes back out and a new receipt has to be recorded. The reason is mandatory and recorded on the receipt and in the stock moves.
    Traps met. (1) The first mutation run was "not a result": `bash` is not on PowerShell's path, so no test ran and every line printed blank; call Git Bash by its full path and run an unmutated baseline through the same invocation first. (2) A mutation (the reversed-receipt filter dropped) SURVIVED because no test had a short line with a CONFIRMED receipt; a test needs the near-miss, not only the case. (3) The Edit tool and `sed -i` both left the files' line endings alone, but `git diff` warns "LF will be replaced by CRLF"; check `git diff --stat` shows only my lines. (4) The gateway's `tsc` reports one unrelated error in this worktree (`BIND_HOST` missing from the config types): `packages/config/dist` is older than its source; rebuild the package before reading it as a real error (#9). (5) Gateway tests are outside its tsconfig, so ESLint cannot parse them there; lint only `src`.
    Not done: the Store In page still shows no hint on WHY a reversal is refused for the other statuses (the sentence names the status); the review's message could link to the receipt. Needs the gateway restarted (#19). Not verified in a browser. Tests: `services/gateway/tests/reverse-receipt.test.ts` ("a purchase order held for a Finance return", real Postgres and the real receive / confirm / reverse path: reversed while held with the status left alone and the stock back, four other statuses still refused, stock that moved on still refused, reason and permission still needed), `po-return-to-organizer-review.test.ts` (the two rules alone and four routing cases through the real send-back, edit and approve: lowered quantity after a reversal, an untouched line, a confirmed-receipt shortfall, a reversal recorded again). 9 mutations, all killed (one first survived). Related to #45, #129, #150.

171. **A receipt line recorded too high and then used up cannot be reversed or lowered by the app, and the fix is one correction of four records, not an edit.**
    NF-REQ-2026-0194 / NF-PO-2026-0226 (Nishtimani Factory): Finance flagged celery (كرفس, KIT-097) because the vendor receipt shows 10 and the order says 20 ("adjust the count to the receipt and the price"). The warehouse had confirmed Store In NF-SI-2026-000180 with 20 and the next day Store Out NF-SO-2026-00429 (linked to the PO, no project, all 17 items at exactly their received quantities, 241,300 IQD) issued all 20, so nothing was left on the shelf. The organizer review refuses a quantity below what was received (#129), Reverse Receipt refuses because the stock "has already moved on" (the correct guard, after #170 let it run on a held order), and no screen corrects a quantity on an issued Store Out, so the order was stuck. Read-only production check before building: no journal entries, journal lines, project cost, vendor invoices, vendor returns or inter-company bills mention any of the three documents (confirming a Store Out writes only the stock move, plus project cost when it has a project: `issueMaterialIssue`); the product cost is 250 IQD with no cost history. A first plan only looked at the receipt and the order ("nothing blocks it") and missed that the stock was gone: when checking whether a reversal can work, read the BALANCE and the moves after the receipt, not only the invoices and returns.
    Fix: `services/gateway/src/scripts/correct-received-quantity.ts`, compiled with the gateway and run on the VPS from `services/gateway` after sourcing `/opt/fnc-erp/.env`. It lowers ONE item of a receipt together on the four records that must agree: the receipt line, the order line's received quantity, the Store Out line (quantity and cost = quantity x unit cost) and the two stock moves, which are corrected the way the admin correction does it (old row stamped superseded, a reversal row already superseded, a corrected row); the ledger is never edited in place. The order of the stock steps keeps the shelf at zero or more: reverse the issue (the units come back), post the corrected receipt, reverse the old receipt, post the corrected issue. Doing the receipt reversal first would have been refused by the negative-balance trigger (migration 254). The shelf's `last_move_at` is put back after (a correction is not a physical movement; transfer pricing ranks lots by it), the order's ORDERED quantity is not touched (the organizer lowers it in the review afterwards), and three `audit_log` rows (action `correct_received_quantity`, old and new value, the reason) are written in plain SQL inside the transaction (`logAudit` swallows its own errors, #48).
    Three modes: default prints the plan and writes nothing; `--rehearse` does every write, prints before and after, ROLLS BACK and re-reads the database to prove it is unchanged; `--apply` commits and re-reads the COMMITTED data on a second connection. Both need `--actor-email`. It refuses, writing nothing, unless the case is exactly the simple one: a confirmed receipt, an issued Store Out of that order with no project, one live move each, the same quantity on all four records, a real shelf with the usual virtual ends, no lot, no equipment, no vendor invoice, return, second receipt or project cost on the line. Take a `pg_dump` first (scripts/backup-db.sh is broken on the VPS, use the manual dump).
    How to spot the class: a goods-received quantity that disagrees with the vendor's document while the stock is already consumed; Reverse Receipt answering "only 0 unit(s) ... remain"; a review that refuses to lower a quantity below "received". Before correcting, read where the units went (`stock_moves` after the receipt, `project_material_issue_lines`) and whether any journal, project cost or invoice mentions the documents.
    Traps met. (1) The first mutation run was not a result for a different reason than #170: this one worked, and two guards survived (the "row changed while the correction ran" checks); they are equivalent because the rows are already locked `FOR UPDATE` when they are read, so read-then-write cannot be overtaken inside the transaction. (2) A mutation of the receipt/issue move locations needed tests that fabricate the odd ledger by UPDATE, and the one lot guard on the MOVES had no test until a mutation named it. (3) The currency-sum guard test scans scripts too: the two display sums need a `-- currency-safe:` marker INSIDE the SQL literal, a JS comment above it does not count. (4) `.sort()` on numbers sorts as text ([10, 5] came before [5, 10]); give it a comparer.
    Tests: `services/gateway/tests/correct-received-quantity.test.ts` (real Postgres, the receipt, its confirmation and the Store Out made by the real mutations, 18: dry run, rehearsal leaving everything unchanged, apply with 7 units already on the shelf, ledger history kept, other item and balances untouched, last_move_at kept, audit rows, a second correction, every refusal, the check that compares the result); 29 of 31 mutations killed, the other two equivalent. Run on production on 2026-12-09 for celery (KIT-097, NF-PO-2026-0226): `--rehearse` first (everything written, checked, rolled back, re-read unchanged), then a manual `pg_dump` (`manual_pre_correct_received_qty_202612091042.sql.gz`, 13.4 MB, gzip-checked) and `--apply`, verified on a second connection: the receipt line, the order line's received quantity and the Store Out line went from 20 to 10, the Store Out line cost from 5,000 to 2,500 and both totals from 241,300 to 238,800 IQD, the shelf stayed at 0, three audit rows were written. The ordered quantity stays 20 until the organizer lowers the purchase in the review. One trap: from PowerShell a quoted argument with a space (`--company "Nishtimani Factory"`) loses its quotes through `ssh`, so the script saw only "Nishtimani"; put the command in a file, `scp` it and run it there, and do not pipe it (a pipe from PowerShell prepends a byte-order mark).

172. **An instruction that names a control the screen does not have, and a review action whose smallest unit is the whole item.** NF-REQ-2026-0213 (Nishtimani Factory, 0.98 TON of one item bought twice from the same vendor: 0.977 @ 1,300 USD and 0.003 @ 1,270 USD): Finance sent NF-PO-2026-0202 back with "remove this" on the 0.003 line. I told the organizer to use the line's menu on "the 0.003 line"; the review table has ONE ROW PER REQUISITION LINE, so Remove item takes the item with both purchases, and the other tools do not reach a single purchase either (Change cannot go to zero, Send back to Items Bought is not offered in a reopened review). The user said so ("if I remove it the whole line goes"). Before giving a person steps in a screen, check that each control the steps name exists on that row, not on a row I imagined from the data. Behind it were two real facts, both read from production first (read-only): the 0.003 had been received on a confirmed Store In that also held the other purchase, and Reverse Receipt (#170) reverses the WHOLE receipt, so the user reversed it and the 0.977 then had nothing received (a new receipt for it is needed, and the order goes back to Goods received at approval, #170); both lines were custom items, so no stock moved and the reversal was clean.
    Fix (`removeReviewPurchase`, `removeReviewPurchaseReopenedGW` in `resolvers.ts`; no migration): one purchase of an item that has several can be taken out in a review reopened for a purchase order Finance sent back. The organizer or an admin, in `organizer_review`, a reason (`reviewChangeReason`: required, 500 characters), a PO Admin approves it with the other changes. The purchase, its receipt link and the PO line it became go; the item and its other purchases stay. Refused, with a sentence and nothing written: the purchase of an order that was not sent back (`assertPurchaseInHeldPOGW`); a purchase that is the item's ONLY one (use Remove item); the item's FIRST purchase, because the fork made that purchase's line the item itself (`po_lines.id = po_line_purchases.po_line_id`) and removing it would pull the item out from under the others (remove the others, or the whole item); an item added in this review; an item that stock replaced purchases on (its Undo entries in `review_stock_undo` point at those purchases); and whatever `reopenedDropBlockReasonGW` names (a confirmed receipt, an invoice, a return, an order left with no line, counting what stock already plans to take). A REVERSED or cancelled receipt does not block: its history is detached (`detachDeadLineHistory`), as for Remove item. The jobsite cost booked for that line is dropped. What the purchase was is kept in `requisition_review_removed_lines` like a removed item, with `part: true` on the purchase snapshot so the approver reads "One purchase of X (3 pc); the item stays" and the note Finance gets says "Removed one purchase of "X": 3 pc at 41 USD from V. The item stays. Reason: ...". It counts as a removal for the approval (`removed_count`), the buyer is told (`REQ_REVIEW_LINE_REMOVED`, not the person who removed it), the log row is `review_purchase_removed`, and the order's total is recalculated when the review is approved (the same reapply as every other change).
    The button: `POLinePurchase.review_can_remove` is decided on the server in the lines query (several purchases on the item, this one is not its first, the item was not added in the review, no stock-instead entries) and the page adds who may edit and that the purchase's order was sent back (`canRemovePurchase`); "Remove purchase" sits on each purchase in the Lines table and in the phone sheet, and opens a dialog that names the item and the purchase and asks why. The server stays the authority for the rest (receipts, invoices, the order keeping a line), so a refusal shows its sentence and keeps the dialog and the reason. Not offered in an ordinary review (before the purchase orders exist, send the requisition back to Items Bought with that purchase removed).
    Traps met. (a) The existing fixtures buy each item once, so none could show a purchase on its own; the new file builds an item bought twice from one vendor through the real flow, and a second variant with the second purchase from a vendor that has no other item (to test the "order left with no items" refusal). (b) A reason typed in the dialog survived Cancel (found by the web test, the same pattern Remove item avoids by clearing at open): the setter that opens or closes the dialog now clears the reason. (c) My test helper's default argument was missing, so four tests sent `undefined` as the purchase id and failed with "Purchase entry not found", which looked like a bug in the code and was not. (d) The mutation runner needs the target file's real line endings (CRLF for these two files): the patterns are written with `\n` and the tool converts them, and reports how many times a pattern matched (anything but once is "not a result").
    Not done: removing the item's FIRST purchase on its own (the item and its other purchases would need to swap identities on the order; today remove the other purchases or the whole item), an ordinary-review version, and nothing was looked at in a browser, in Arabic on the real page or on a phone. For NF-REQ-2026-0213 the user presses Remove purchase on the 0.003 in the app after the deploy (read from production: the 0.003 is the item's SECOND purchase, its line is a line made from the item, and its receipt is already reversed, so none of the refusals applies; the order is still held in the review).
    Tests: `services/gateway/tests/review-remove-purchase.test.ts` (real Postgres through the real mutations and schema, 29: the flag, the removal and what stays, the approver's record, the log, approval and the recalculated total, the note, a reversed receipt, jobsite cost, the buyer notice, every refusal, who may, a legacy review, an order other stock changes would empty, a race on the requisition's row) and web `OrganizerReviewRemovePurchase.test.tsx` (18: when the button is offered, the dialog, what is sent, success and refusal, what the approver reads, Arabic, the phone sheet). Mutation-checked: 22 on the gateway and 15 on the web. The first run left 6 gateway survivors and 2 flawed patterns (one matched three places, one changed nothing observable); each survivor named a missing test (an item that stays on the requisition with one purchase, so only the purchase count can tell it is the only one; an order that other stock changes already empty; a review open with no order sent back; the remover not being told about their own purchase; a race where the status changes while the call waits for the requisition's row) and each got one, after which all were killed. One survives on purpose: the flag's "item was not added in the review" term, because an added item always has exactly one purchase and the count term already excludes it (the server refuses it as well when the button is pressed). Related to #45 (what hangs off a line), #116 and #129 (the review and its reopening), #131 (Finance's flags), #170.

173. **A dashboard that counts only the open ones loses everyone who has finished, one that shows a single currency or company hides the rest, and the first cross-company read needs its own gate.** The Employee Advances dashboard (`GET /finance/advances/dashboard`, `EmployeeAdvanceDashboard.tsx`) answered "how much does each employee hold" and nothing else. The user wanted, per employee, how much they were given and how much they have settled, and, as a system administrator, the other companies' outstanding and settled figures without switching company. Three limits, all in the query: (1) both queries filtered `status IN ('approved','partially_settled')`, so an employee whose advances were all settled vanished and "settled" was never the settled history; (2) one currency at a time (a tab, `currency_code=$2`); (3) `company_id` came only from the session. Same family as #142 (a total over the wrong set of statuses) and #92 (a figure that depends on which statuses a list names). Fix, no migration: "issued" is `approved`, `partially_settled` and `settled` (rejected, pending approval, awaiting cash issue and cancelled never reached the employee); the employee table has one row per employee AND currency with the advance count, how many are still open, issued, settled, returned and outstanding, and a `totals` list per currency feeds the cards (one line per currency, never added across); the open-advances list stays open only. An older browser tab that still sends `currency_code` gets that one currency. The new read across companies is `GET /finance/advances/dashboard/companies` plus an optional `company_id` on `/dashboard`, both for a system administrator only, and limited to the companies where the caller holds an ACTIVE `system_admin` row in `user_company_roles` (not "every company"): a company the caller has no such role in, one whose role is switched off, an unknown id and a malformed id (judged before the database sees it) all answer 404 with nothing about the data; anyone who is not a system administrator gets 403 even for a company admin. This is the first place the finance service reads past the session's company, so it has one function (`resolveDashboardCompany`) and tests for each condition. Web: a Companies table above the cards (one row per company and currency, a click shows that company's employees and open advances, the chosen company is tagged "Showing"); another company's open advances are NOT links, because the advance page reads the session's company; every refusal is a toast with the server's sentence (the axios client shows nothing, #85d). Traps. (a) The mutation run found that the first tests killed all 21 server mutations only because the fixtures were THREE fixture companies, one the administrator has no role in, and a second administrator whose role in company B is inactive: with only the shared test companies the unscoped query returns the same rows. Build the company the caller must NOT see, and the role that is switched off. (b) A guard that is redundant with another (`showCompanies` also checking the role, when the request is never made for a non-admin) is an equivalent mutant: put the test on the request not being made, and delete the dead guard. (c) `viewingOther` is computed from the session company, so choosing the session company's own row sends no company id; "own row sends its id" is an equivalent mutation. (d) Not done: advances pending approval or awaiting cash issue are on the list page, not here; no per-company drill-down page for advances; the Companies table has no export. Not verified in a browser, in Arabic on the real page, or on a phone. Tests: `services/finance/tests/advance-dashboard-companies.test.ts` (real Postgres through the routes, 23; 21 mutations killed) and `apps/web/src/pages/finance/advances/__tests__/EmployeeAdvanceDashboard.test.tsx` (24; 20 killed, 1 equivalent). Related to #85, #92, #142 and #114 (a company id from the client). **Follow-up, same day it shipped:** the user opened it on production and said it showed only the system administrators. It was not about roles: the people missing (three employees at Nishtimani Yakam) had only advances in Pending Approval or Awaiting Cash Issue, and the first version counted only advances whose cash had been paid out, so an employee whose requests were all waiting still vanished (the same fault as the settled ones, one status further back). I had decided "issued only" in the proposal and the user agreed to the settled part, not to this; read the user's own earlier screenshot of the list page before choosing which statuses a "per employee" table counts. Fix: `pending_approval` and `pending_issue` are "waiting" and shown as their own column and card, **Not Paid Out Yet**, per employee and currency and per company, and NEVER part of issued, settled or outstanding (no cash has left, so every SUM over money paid out carries `FILTER (WHERE status IN issued)`); an employee or company currency whose advances are all waiting still gets its row; an employee with only rejected, cancelled or draft advances does not. The first version's mutation run did not catch this because every fixture employee had an issued advance: build the employee whose advances are ALL in the status you left out. 17 server mutations killed (one equivalent: a status added to the waiting list that the outer filter already excludes) and 9 page ones. Tests: the same two files, 25 and 29 tests. **Redo, 2026-12-12 (the user did not like the Companies table and asked to tick several companies at once):** after three layouts were mocked up as a clickable design canvas (Layout A: company chips, one card per currency, one employee table) the user chose A. `GET /finance/advances/dashboard` now takes `company_ids` (comma-separated; `company_id` is still read for an older tab) and returns `companies`, rows with `company_id` / `company_name`, and `totals` summed per currency over ALL the companies asked for (the same currency adds up across companies, two currencies never do). One function, `resolveDashboardCompanies`, decides who may see which: the session company needs no role, every other company needs an ACTIVE `system_admin` row, and ONE refused company refuses the WHOLE request (404, nothing returned for the others), a non-system-admin gets 403 for anything but their own company, a malformed id is judged before the database sees it, more than 20 companies is a 400, repeated ids and capital letters are harmless. The session company is NOT added unless it is named (a system admin may look at another company alone). The page: chips (shown only to a system admin who can see more than one company, at least one stays ticked, Select all and Only my company), one card per currency (outstanding, open advances and employees holding them, issued, settled, returned, not paid out yet), an employee table and an open-advances table that gain a Company column once more than one company is ticked, and rows of another company that are not links. The per-company rows of `/dashboard/companies` are no longer drawn (the chips use only `accessibleCompanies`); the endpoint is kept. Traps: (a) `Card` forwards `data-tour` but not `data-testid` (the #97a family again): the test id is on a wrapper div; (b) the mutation run found two tests that could not tell "open advances" from "all issued advances" or "open" from "employees" because every fixture row had the two numbers equal: give the fixture rows numbers that all differ (3 issued, 2 open, 2 employees) before trusting a count; (c) the first server test checked that a refusal leaked no company name by looking for the word "Company", which the refusal sentence itself contains: look for the fixture prefix. 16 server mutations and 21 page mutations killed (one equivalent: repeated ids, which `ANY()` already ignores). Tests: `advance-dashboard-companies.test.ts` (38) and `EmployeeAdvanceDashboard.test.tsx` (30). Not verified in a browser, in Arabic on the real page, or on a phone.
174. **An "override" given the account of a different line, a rail that had never run in production, and a module removed ahead of its replacement (slice 1 of the Factory job work).** Three things in one change.
    (a) *Inter-company posting booked nothing to a receivable or a payable.* `postIntercoTransaction` resolved each side's receivable / payable account with `resolvePostingAccount(company, 'interco_receivable', { lineOverrideAccountId: tx.from_account_id })`. An override is returned as it is, so the "receivable" WAS the revenue account the company had chosen, and the journal was Dr Revenue 1,000 / Cr Revenue 1,000 on the factory side and Dr Expense / Cr Expense on the other (proved on a throwaway pair of companies before any change). The existing test (`interco-billing-bridge.test.ts`) created a receivable account and never used it: it asserted only the FX rate on the lines, so a journal that netted to zero on one account passed. Nothing ever noticed because the rail had never run: on production 43 inter-company transactions existed, all `goods_transfer`, all pending, none posted, and no company had `interco_receivable`, `interco_payable` or `expense_default` configured. How to spot it: for every posted journal `count(DISTINCT account_id)` per entry; a resolver call whose override is an account that also appears on another line of the same journal; a test that inserts a row it never asserts on. Fix: the receivable and payable come only from the company's posting accounts (a missing one stops the post with `POSTING_ACCOUNT_NOT_CONFIGURED: interco_receivable` / `interco_payable`, and nothing is booked); the revenue and expense accounts stay the per-transaction choices. **Behaviour change to know:** posting is refused until Finance sets `interco_receivable` on the lending company and `interco_payable` on the receiving one (Settings, Posting Accounts). Also fixed on the same path (#48 class, found by reading): create, cancel and post checked only that the caller was logged in, so any user could cancel any company's pending transaction by id, file one between two other companies or point a side at another company's account. Now `interco.transactions.edit` (create, set account, cancel) and `interco.transactions.approve` (approve, post) are checked on the server (admins pass, as everywhere), the caller's own company must be a party (a system admin may file one anywhere; post, cancel and approve answer "not found" to a third company), posting needs BOTH companies' approval (migration 053 said so; the code and the page accepted one), and the accounts given at creation must belong to their own company. The page's Post button follows the same rule (`IntercoTransactionDetail`, "Awaiting approval from both companies"). Posted journals are still drafts that Finance posts (#23). Nothing yet links an inter-company transaction to a project, so the project cost tag on the receiving side is empty; the factory job invoice (slice 4) will supply it. Tests: `services/gateway/tests/interco-posting-rules.test.ts` (17, real Postgres through the real resolvers: four different accounts and balanced journals, both missing-account refusals booking nothing, each approval order, a third company refused on post / approve / cancel, each permission, every creation refusal), `interco-billing-bridge.test.ts` (its posting test now gives both sides posting accounts), `apps/web/src/pages/interco/__tests__/IntercoTransactionDetail.test.tsx`. 14 mutations (each safeguard undone in turn), all killed.
    (b) *The Manufacturing module was removed.* Business decision (2026-12-12): manufacturing becomes a Factory job requested from Al Watanyia or Nishtimani Yakam, run through the requisition pipeline and billed to the requesting company's project; the Manufacturing Order, BOM, Work Center and Manufacturing Request screens go. What was checked first: production held 0 BOMs, 0 MOs, 0 requests, 0 invoice lines from an MO, 0 requisitions or POs with purpose `manufacturing`, 0 user permission rows for `manufacturing.*` and 4 work centers, so nothing was lost. What was removed: the gateway resolvers and schema (BOM, MO, MR, work center, `moMissingComponents`, `linkedMoId` / `linked_mo_id` on the PO and requisition inputs and types, the MO consumption on receipts, reverse receipt and Store Out), MO billing in `packages/billing` and the projects service, `/projects/:id/manufacturing-orders`, the reporting query, the worker's `createMOJournal` (dead: nothing enqueued it) and the MO notification case labels, the manufacturing permission module (both registries; `seed-permissions` never deletes rows, and the "Operations Manager" template is now Rental plus Reporting), the `manufacturing` user module, the seed, every web page, graphql document, the BOM editor, the help topic and tour, the notifications of those types, the Manufacturing Requests section of the project's Procurement tab, the Manufactured filter and BOM badge of the Products page, the `manufacturing` requisition purpose and the Manufacturing Order picker of both PO forms, and their locale keys and tests. A new `manufacturing` requisition is refused ("retired"). What was kept on purpose: every table and column (`boms`, `bom_lines`, `manufacturing_orders`, `mo_consumptions`, `manufacturing_requests`, `work_centers`, `linked_mo_id` ...: migrations are forward-only and a code-only rollback must still find them; drop them in a later migration), the `manufacturing` project TYPE, the `mo_consumption` / `mo_output` stock move source types and `mo_completion` / `manufacturing_order` journal source labels (history on dev), the `enum.*` labels read by value, and the old migrations. Before removal the module was probed on the test database; the verified defects are recorded so the reason survives: no manufacturing permission was ever checked on the server (a user with only the HR module created a BOM and an MO and confirmed it), `completeMO` accepted another company's `source_location_id` and decremented that company's stock, no status guard anywhere (a second completion doubled the stock moves, cancel after complete left them, confirm and start reopened a cancelled MO), a company with no active warehouse completed an MO with the finished goods silently never created, the same component on two BOM lines was consumed once, the web tested status `done` where the server writes `completed` (the Cost Analysis tab never opened), labour and work centers fed nothing, finished goods were never dispatched and never updated the product Cost. None of these exists any more because the code does not; the Factory job must not recreate them (status guards on every step, company checks on every reference, permissions on the server).
    (c) *Method traps met.* A repo-wide `grep -r` over this OneDrive checkout ran past the 120 s limit: use the Grep tool (ripgrep) for repo-wide searches. Range deletions by line number are safe only when each one checks the text of its first line AND when the block's last line is checked too, not just a brace: one deletion left a stray `}` because the block was 8 lines and the script removed 7 while its check ("the line I stopped at starts with `}`") passed on the block's own closing line; only `tsc` caught it. Apply such cuts bottom-up in ONE script that writes the file only at the end, so a failed anchor changes nothing (two did, harmlessly). `pnpm codegen` fails on this machine because the `graphql-codegen` bin link is missing: run `node node_modules/@graphql-codegen/cli/esm/bin.js --config codegen.ts` in `apps/web` (after `scripts/extract-schema.cjs`). Related to #29, #33 (a status list that drifted), #48 (a key with no server check), #114 (a reference never checked against the company), #12 (check the callers before deleting).

175. **A gate that trusts "my position in MY company" on a requisition that belongs to ANOTHER company, and a notifier that never looked at companies (factory job slice 2, migration 352).** The Factory job purpose (`factory_job`, `requisitions.fulfilling_company_id`) is the first requisition that two companies work on: the requester files and approves it, the FACTORY does its inventory check and pricing. Making that work meant finding every place that assumed "the requisition's company is the caller's company". What turned up:
    (a) *The stage mutations never checked the requisition's company.* `confirmRequisitionInventoryCheck`, `submitRequisitionStorePricing`, `submitRequisitionMarketPricing`, `verifyRequisitionPrices` and the three `rejectRequisitionVerificationTo*` took a requisition id and asked only "does the caller hold the position (or an admin role) in the caller's own company", and `userHasPositionForRequisitionGW` matches a company-wide holder against ANY requisition. My first test of "a factory keeper cannot touch an ordinary requisition of another company" failed by SUCCEEDING: the factory keeper confirmed the other company's inventory check. `approveRequisition` had the same hole (any admin or PO Admin could approve any requisition by id; `reqTransition` also looks the row up by id only). Fixed: one call at the top of each of those mutations, `factoryStageAuthGW` (resolvers.ts), which refuses a requisition that is not the caller's company's and is not a factory job, and `approveRequisition` checks the company. How to spot it: for every mutation that takes a document id, find where the document's company is compared with the caller's; a gate built only from the CALLER (roles, positions) proves nothing about the document. Test it with a caller of another company who holds the right position.
    (b) *The factory pattern.* `factoryStageAuthGW(auth, reqId, position)` returns null for an ordinary requisition (the mutation then runs its own gate unchanged) and, for a factory job in one of the four factory stages, either throws or returns a GWAuth inside the REQUISITION's company with an administrator role and the caller's real userId. The caller is let through only when their session is in the fulfilling company AND they are an administrator there or hold the position company-wide (a position scoped to a project, department or branch does not count: a factory job has no factory project to scope by). The mutation's own company-scoped queries and its `isAdmin` check then work on the requester's rows with no further change, and the log and audit rows still name the real person. The synthetic role is `company_admin`, not `system_admin`, because inventory check lets a system admin pick stock from any company's locations. The requester's own people, administrators included, are refused at those stages: it is the factory's step. The requester's organizer cannot take lines of a factory job at market pricing (`setRequisitionLineOwner`), and approval stops at `approved` (no stock issued, no buying started on the requester's side).
    (c) *Reading.* `requisition(id)` lets the fulfilling company's people open the requester's requisition (reads scoped to the requester's company, flags worked out in the factory's), withholding what is the requester's (the review, the organizer check, approve and assign, the department review, buying); the requester's company is shown no stage panel while the factory works the job. My Queue lists a factory job on the factory's lists only, in the four stages, and on none of the requester's; the factory's people are told when it is submitted to the inventory check (an ordinary requisition relies on the queue).
    (d) *`notifyPositionHoldersForRequisitionGW` had no company filter.* It matched every active position holder of that position anywhere whose scope was company-wide, so a company-wide store keeper of ANY company was told about every requisition. It now takes the requisition's company, or for a factory job in a factory stage the FACTORY's company-wide holders only.
    (e) *Conversation across companies (2b).* A message, a question, its answer and the read marks of a requisition live in the requisition's company (`document_messages.company_id`). For a factory person every conversation resolver first calls `conversationScopeGW`, which returns the caller with companyId switched to the requester's and `homeCompanyId` set to their own, so the existing company-scoped queries work unchanged; only the file checks use the caller's own company (a factory user attaches the factory's files), and the feed reads the files of the document's company and the factory's. A question is loaded by id and then scoped from the document, not by the caller's company. Who may be asked on a factory job now includes the factory's administrators and company-wide holders of the four positions, shown as "Factory". The worker files a REQ_ notice under the company the recipient signs in to (the factory's when they have no role in the requester's), or it would never appear in their bell. Not done: a user with a role in BOTH companies gets such notices under the requester's company only.
    (f) *Test traps.* The test database has two central-warehouse companies (the real group's Nishtimani Factory and a fixture), so "the factory" is ambiguous: the test switches the other off and restores it. A passing "refuses X" test must make everything else valid (here: a factory user who holds the right position), or it passes for the wrong reason (#143b).
    Open: slices 3 to 5 (the factory's own job page and approval, buying in its own books, the job invoice, the interco transaction) and the New Requisition purpose card, which stays hidden until the job can be finished end to end. Tests: `services/gateway/tests/factory-job-requisition.test.ts`. Related to #24, #48, #114, #143, #174.

176. **A job that two companies share needs its own record, a status that means one thing, and a return path that cannot be mistaken for another (factory job slice 3, migration 353).** After the requester approves a factory job the FACTORY decides it. Decisions (the user's): the factory's administrators and a new `factory_job_manager` position (held company-wide in the factory) approve; what must be bought becomes the factory's OWN General Stock requisition; reserved stock leaves the shelves when the factory marks the job done; the factory can refuse a job before accepting it and it goes back to the requester's organizer review with the reason. What it turned up:
    (a) *The requisition keeps its meaning, the job table carries the factory's state.* `factory_jobs` (pending_approval, approved, done, returned) is created inside `approveRequisition`; the requisition itself rests at `approved` while the factory works and goes to `completed` when the job is done (new edges `complete_factory_job` approved to completed and `factory_return` approved to organizer_review in `packages/workflow`). Moving it to `sourcing` would have invited the completion evaluator, which completes a requisition in `sourcing` once its lines are issued or bought. A returned job stays as history and a new approval makes a new row (partial unique index on live jobs).
    (b) *"Was it approved?" had to stop counting an approval the factory returned.* A returned requisition lands in `organizer_review` AFTER an `approve` log row, which is exactly how the older "purchases review" (Finance return, leftover reviews) looks, so `requisitionWasApprovedGW` and the queue's `in_organizer_check` SQL would have put it in the wrong mode (no Confirm button, the purchases panel instead). Both now ignore an `approve` row followed by a `factory_return` row. How to spot it: a status that a new path re-enters; ask every "has it been X" query whether the new path undoes X.
    (c) *Money in SQL, nothing guessed.* The factory's buying requisition prices each line at what the factory priced the job at (verified, else market, else the line's own), `ROUND(qty x price, 4)` in SQL, in the line's own currency; a product of the REQUESTER's catalog is not the factory's, so that line is bought as a described item (`CASE WHEN p.company_id = factory`). Stock is consumed at the shelf's own cost and currency, one move per line, in the shelf's own company (a location of another company is moved in that company's books), with the quantity, cost and move id kept in `factory_job_stock_use` for the invoice (slice 4).
    (d) *Done is gated by what it depends on, and atomic.* Done refuses while the factory's buying requisition has not reached Sourcing (its purchase orders exist), checks on-hand and reservation per line under row locks (a reservation mismatch refuses, writing nothing), and takes the stock, completes the requisition and flips the job in one transaction.
    (e) *Tests that call resolvers directly never run field resolvers.* `FactoryJob.lines` and `stock_use` are type field resolvers, so two assertions on them failed until the test went through `ApolloServer.executeOperation` (#38). A new position needs its CHECK widened (migration 204's list) before anyone can hold it.
    Mutation-checked: 15 backend mutations (the manager gate and its company-wide rule, visibility, each status guard, the product rule, the to-buy quantity, the reason, the mirror gate, the reservation check and release, the job row, the returned-approval rule, the notice recipients); one survived (a project-scoped job manager position) and got a test. Web: list, detail, card (`pages/procurement/factory-jobs`, `components/procurement/FactoryJobCard.tsx`), the page keeps no copy of who may decide (`caller_can_manage`). Not done: the job invoice, markup, acceptance and the inter-company transaction (slice 4); the pipeline map (slice 5); the New Requisition purpose card (hidden until slice 4); a factory job in My Queue (the factory is told by notice and the Factory Jobs page); the factory's buying requisition starts as a draft for its organizer to submit. Related to #24, #38, #144, #174, #175.

177. **An invoice between two companies of one group: what is exact, who sees a draft, and a project tag that must not be silently dropped (factory job slice 4, migration 354).** When the factory marks a job done it drafts an invoice to the requester; factory finance sets ONE markup percent on the whole invoice and issues it; the requester's finance accepts it or rejects it with a reason. What it turned up:
    (a) *Cost lines are kept as rows, money in SQL.* `factory_job_invoice_lines` holds the stock taken (qty x the shelf's cost, from `factory_job_stock_use`) and each purchase the factory made (the price that counts, or the typed total, through `effectivePriceSql` / `purchaseMoneySql`, so a discount or a total typed for the whole quantity is billed exactly as paid, #124 and #151). Each line keeps its own currency. The markup and the totals are computed per currency in SQL on read and at acceptance (`ROUND(cost x pct / 100, 4)`), never stored and never worked out on the page; nothing is converted. A percentage is a string end to end (`^\d{1,3}(\.\d{1,4})?$`, 0 to 100) so no float touches it.
    (b) *A draft is the factory's working copy.* The requester does not see an invoice (nor the nested `FactoryJob.invoice`) until it is issued; both read it through ONE function, `factoryInvoiceAccessGW`, which also decides `caller_can_edit` and `caller_can_decide` for the page. A rejection returns the invoice to draft with the reason kept for the factory; issuing again clears it. The decision keys are existing ones, chosen as defaults and worth confirming: `finance.ar.edit` (factory finance: set the markup, issue) and `finance.ap.approve` (the requester's finance: accept, reject); admins pass.
    (c) *Accepting makes the inter-company transactions, nothing is booked.* One `service_charge` transaction per currency whose total is above zero, from the factory to the requester, the factory's approval stamped from the issue (who and when) and the requester's from the acceptance, `project_id` and `factory_job_invoice_id` on it (new columns), accounts left for each company's finance to choose and posting still needing both posting accounts (#174). Posting now tags the receiving expense line with the project's analytic account when the transaction names a project, which is what lets `sync_project_costs` put the cost on the project once Finance posts the journal; a project with no analytic account REFUSES the post (nothing booked) rather than booking untagged cost that would never reach the project.
    (d) *Fixtures and cleanup.* A new table pointing at `journal_entries` through `interco_transactions` has to be unpointed before the journal is deleted (`from_journal_entry_id` / `to_journal_entry_id` to NULL first). The slice 2 fixtures broke the stale-stock-cost tests until their cleanup removed the factory jobs a requester approval now creates: a requisition test that approves anything must delete `factory_jobs` before its requisitions, or the leftover store keepers it created (company-wide positions of a shared fixture company) become extra recipients in unrelated suites.
    Mutation-checked: 20 backend mutations (every permission and status guard, the markup bound and draft-only rule, the markup in the accepted amount, the project and both approvals on the transaction, the project tag and its refusal, the price that counts, stock billed, the notice to the organizer), all killed; one printed "no test count" on the first run and was killed on a rerun alone (#17). Web: `FactoryJobInvoiceCard` (13 tests) on the job page; the page follows `caller_can_*` and keeps no money arithmetic. Not done: the pipeline map artifact (slice 5); the New Requisition purpose card (still hidden: the pipeline now runs end to end and awaits the user's go); the factory's buying requisition starts as a draft its organizer must submit; a job invoice has no print or PDF; the requester's expense and payable accounts are chosen on the inter-company transaction page. Related to #124, #151, #174 to #176.

178. **The last UI step of a cross-company feature is the one that decides who may see it, and a mock that ignores `skip` hides a query the form forgot to run (Factory Job purpose card).** The Factory job pipeline (#174 to #177) ran end to end in tests while its entry point, the purpose card on New Requisition, was held back. Built now: a fifth card after Direct Supply, shown to every company except the factory itself. The factory is told apart by a new nullable `CompanyRef.is_central_warehouse` on `myCompanies` (both SELECTs of `getCallerCompaniesGW`); while the company list has not loaded the card is shown and the server stays the authority (it refuses a factory asking itself, `factoryJobCreateProblem`). The form asks for a project (a checklist item and the project query, like Project Supply), a written purpose (`asksReason`, the server requires it too), shows "Made by: The factory" as a fixed disabled answer instead of a delivery destination, sends no destination and no line currency (the factory prices it), and reads `req.purpose.factory_job`, `enum.factory_job` and the `req.form.factory*` keys in both languages. Traps: (a) the locale files are CRLF, so a script that anchors on `\n` found nothing until it normalised line endings first (`grep -c $'\r'` lies, #74); (b) my first test mock ignored `skip`, so the mutation "the project query is skipped for a factory job" survived; a mocked `useQuery` that does not honour `skip` cannot see a skipped query, so make it return nothing when `options.skip` is true; (c) three older tests pinned the exact list of purposes and each needed `factory_job` added on purpose. Mutation-checked: 9 on the form (hide for the factory, the reason, the project requirement, the project id sent, the query skip, the company-list default, the submit hint, the fixed made-by box, a destination sent), all killed after (b). Tests: `RequisitionFormFactoryJob.test.tsx` (13), a case in `factory-job-requisition.test.ts` for the new field. Not verified in a browser or in Arabic on the real page. Related to #97, #174 to #177.

179. **Moving a cross-company step from one company's people to the other's: undo every place that knew the old owner, and make the "other side" see the document only when it has a record of it.** The user, walking the Factory job through dev as one administrator, found the flow jumped between companies five times ("this back and forth will be confusing, either all on requester company or all on factory") and chose: the REQUESTER runs the front half. The factory's inventory check and pricing steps (#175) went back to the requester's own people with the ordinary gate of each step, so a job now changes hands twice (the requester approves; the factory takes it over; the requester accepts the invoice). What had to change, because each of these places knew "the factory works these four stages": (a) `factoryStageAuthGW`, which let only the fulfilling company's administrators and company-wide position holders through and refused the requester, is now `assertOwnRequisitionGW`: only the company check, which every stage mutation keeps (it closes the hole where a position holder of another company could work any requisition by id); (b) `requisition(id)` gave the factory a view of the requester's requisition from the moment it was created, and `myRequisitionApprovalQueue`, `notifyPositionHoldersForRequisitionGW` and `submitRequisitionToInventoryCheck` routed work and notices to the factory's keepers; the queue and the notifier are the requester's again, the special notice is gone, and the factory reads the requisition, its conversation, its participants list and its question gate only once a `factory_jobs` row exists for it (`factoryJobExistsGW`, one function, checked in four places); (c) the callerHas...Position flags are withheld from the factory (`!viewerIsFulfiller`) instead of from the requester, and the factory's "can be asked" list is administrators plus Factory Job Managers only (a factory store keeper holds no part in a job); (d) the library lost `FACTORY_JOB_STAGES` / `isFactoryStage`, which nothing used any more (remove dead code, do not leave it). A `waiting on the factory` card I had just added to the requisition page for the old design (it hid the step from the requester) was removed with its locale keys, test and two GraphQL fields, since the requester now sees and does the step. How to spot the class: a rule written as "stage X belongs to company B" lives in the server gate, the read query, the worklist query, the notifier and the screen's flags at once (#24); grep every stage name and `fulfilling_company_id` before moving it. Traps: (1) every test that walked the pre-approval steps with factory users (about 40 in two files) had to switch to requester users, and every "the factory is refused" assertion changed its message from "worked by the factory" to "Requisition not found" because the refusal is now the ordinary company check; (2) two redundant guards (the factory-job-exists check in the question gate and in the participants list) each mask the other, so only removing both fails a test; say so rather than counting either as a gap; (3) a mutation script that applies several mutations by index must re-read the original for each run, and the original backup must be taken BEFORE the first mutation. Mutation-checked: 9 on the server (company check, three conversation gates, the read gate, the queue, the manager list, two flag withholdings), all killed, the two redundant ones together. Not verified in a browser. Related to #24, #175 to #178.

180. **Removing steps that two companies were both doing, and the stock that used to leave on a reservation now leaves on the other company's own documents.** The user, after walking the Factory job in dev, saw that the factory's auto-created buying requisition started the inventory check and pricing all over again on lines the requester's team had already checked and priced, and said the requester's side should be Draft then Approval, with no price, approved by the owner himself. Decisions (the user's): no inventory check or pricing on the requester's side, no organizer review, no price on the request, the OWNER approves (not the PO Admin; an administrator still may). What it changed, and why each piece was in more places than the screen showed. (a) *State machine*: a new edge draft to pending_approval (`submit_factory_job`) and the factory's return goes approved to DRAFT (was organizer_review); with that the special cases that kept a returned job out of the organizer check (`requisitionWasApprovedGW`, the queue's `in_organizer_check`) are gone, since a returned job never reaches that status. (b) *Approval gate*: `approveRequisition`, `rejectRequisitionApproval`, the page's `callerCanApprove`, the department assignment and My Queue each encoded "dept head, assigned approver, PO Admin or admin" and each needed the factory-job branch (owner or admin); the two send-back-to-an-earlier-step mutations and `submitRequisitionToInventoryCheck` refuse a factory job with a message that says what to do instead (the existing direct supply refusal, generalised). (c) *The factory's requisition gets EVERY line, unpriced*, because the requester no longer decides what stock covers: the factory's own inventory check does, and its approval makes its own draft Store Outs, which its store keeper confirms (the ordinary flow, no project, so no project cost). (d) *Done and the invoice*: completion used to take reserved stock off the shelf itself (one stock move per line, reservation released); that code is gone. The stock used is now read from the CONFIRMED Store Out lines of the factory's requisition (their quantity, unit cost and the product's cost currency, `stockCostCurrencySql`), a stock line whose Store Out is not confirmed refuses the job ("Confirm the Store Out for ... before marking the job done"), equipment lines (`is_returnable`) are not billed as consumed, and nothing is moved by completing. `factory_job_stock_use.stock_move_id` is null for these rows: a requisition-made Store Out line does not carry its move (the stock left at approval). (e) The job's own page lost its From stock, To buy and Shelf columns and the GraphQL type its five fields (nothing sets them any more). The playbook #179 design (the requester's team doing the check and the pricing) lasted one session. Traps: (1) a Store Out of the factory's requisition prices a stock line at the line's own price chain (verified, market, then store price), so the test priced only the lines to buy; pricing the stock-covered line too made it bill 100 instead of 10; (2) cleanup of a test that makes Store Outs must delete the stock moves that point at the lines BEFORE the lines (`stock_moves.po_line_id` has no delete action), or the next run dies in `beforeAll`; (3) a mutation that fails the whole suite prints no "Tests" line, so a blank result is a kill only after a rerun alone shows the failures. Not done: the old dev rows (REQ-2026-0061 and FJ-2026-0001) do not fit the new flow and should be deleted and recreated; nothing about the flow was looked at in a browser. Mutation-checked: 11 server and 8 web mutations, all killed. Tests: `services/gateway/tests/factory-job-requisition.test.ts` (34) and `factory-job-lifecycle.test.ts` (31), web `RequisitionDetailFactoryJob.test.tsx` (11) and the added form test. Related to #24, #94, #143, #144, #175 to #179.


181. **A figure the page shows only after a save looks like a figure that is missing, and a second way to enter a money value must come back through the one function that reads it.** The factory job invoice's totals table already had a "Total" (cost plus markup) column, but it read 0 markup until the markup was SAVED, so a person who had typed 5 and not yet pressed Save saw no total after markup and asked where it was. Fix: the last column is headed "Total after markup", shows the effective percentage beside each markup, and while something typed is not yet saved the table previews it, flagged "Preview, not saved yet" (display only: the page multiplies or subtracts and rounds to four decimals, and the server's figures replace it on save; accept still bills the server's). The user also asked for a fixed value, not only a percentage, "greater than or equal to the total". Read as: type the FINAL TOTAL to bill for each currency; it may equal the cost (no markup) but never be below it, the markup is the difference. It is one figure PER CURRENCY because nothing is converted (a single amount cannot span IQD and USD). Migration 355: `factory_job_invoices.markup_mode` ('percent' default, 'total') and `factory_job_invoice_set_totals (invoice_id, currency_code, total_amount)`; `setFactoryJobInvoiceTotals` needs a total for EVERY currency of the invoice (none missing, none unknown, none twice, each >= its cost compared in SQL, at most four decimals), replaces any percentage (`markup_pct` becomes NULL) in one transaction on the locked draft row, and `setFactoryJobInvoiceMarkup` clears the totals and switches back, so the two never coexist. Rules kept: (1) ONE function, `factoryInvoiceTotalsGW(invoiceId, markup, mode, run)`, makes the per-currency cost, markup, total and effective percentage for the page AND for accepting the invoice (it takes the transaction's own client), so the amount accepted is the amount shown; my first thought was a second SQL in accept. (2) "Is the markup decided?" is one function too (`factoryInvoiceMarkupSetGW`, exposed as `markup_set`): a percentage counts (0 included), or in total mode every currency has a total. Issue and the page's Issue button both read it, so a total-mode invoice, which has no percentage, can be issued; before this the page tested `markup_pct === null`. (3) A currency that has no typed total (a line added later) reads at its cost and the invoice is not ready. How to spot the class: a button or total that is enabled or filled by "field X is not null" when there is now a second way to fill the field; grep every reader of the old field. Traps met: a number input in jsdom clears a padded value (' 1500 ' becomes ''), so a trim cannot be tested through it (the server and the page both trim); the page's preview is the only arithmetic JavaScript does on this invoice, and it is labelled. Not verified in a browser or in Arabic on the real page. Tests: `services/gateway/tests/factory-job-lifecycle.test.ts` (6 more: typed totals, every refusal leaving nothing written, who and when, switching both ways, issue and accept bill exactly the typed totals, a currency with no total) and web `FactoryJobInvoice.test.tsx` (6 more: header, previews, the box per currency and the below-cost refusal, what is sent, starting mode and held Issue, the requester's text). Related to #6, #177, #180.

182. **The Daily Report replaced by the site engineer's report, and the things a redesign of a form with a lock, photos and a phone had to get right.**
    The user handed over a design file (`ERP Daily Site Report - Window Proposal.html`, a bundled artifact: the page is a manifest of gzip+base64 assets plus a
    template, unpacked with a short script, not readable as text) and asked for the Execution > Daily Reports section to be made like it. The app had a
    different thing: a 14-section EPC progress report (HSE statistics, engineering, procurement, QC, NCR, look-ahead) stored as JSON, edited in a modal, with no
    draft or submitted state and photos only per report. Read-only on production first: 0 reports, 0 machinery rows, 0 attachments, so nothing had to be migrated.
    Decisions (the user's, asked with the numbers): replace the old form, a large window over the project page, locked after submit with an administrator able to
    reopen, and drop the machinery purchase order link (a rented-machinery PO logged on a report with a live photo, and the alert on the PO page).
    Built (migration 356, no data change): `project_daily_reports` gains `status` (draft | submitted, CHECK; a submitted row carries `submitted_at`), who submitted,
    site, shift, supervisor, client representative and eight JSON sections (activities, company workers, daily-paid workers, equipment, stoppages, problems, activities
    not completed, tomorrow's plan). Reports that existed before are marked submitted (the old template had no draft step). The old columns stay, unused.
    Rules, all in `services/gateway/src/lib/dailySiteReport.ts` (pure, one definition for the resolvers and the tests):
    (a) *The server judges every row, the page keeps no rule of its own.* `normaliseDailyReport` drops rows nobody filled in, trims, keeps two decimals and refuses a
    value out of range or not a number naming the row and the field, a date or a time that is not real, a stoppage with no reason from the list (reasons are stored as
    keys, never the translated words), an end time not after the start, a section over 100 rows. With both times given the hours are WORKED OUT from them and a typed
    figure beside them is ignored (the times are the truth). A report is judged BEFORE its number is taken, so a refusal burns none.
    (b) *Omitted means unchanged.* My first version treated a section left out of an update as an empty list. A test that saved only the site name wiped the activities
    and, with them, their photos. Now an input that does not name a field leaves it alone (and leaves the photos of its activities alone); a field that is sent, even
    empty, replaces it; an explicit null clears a header field. Same family as #34 (a save path that has to say what it leaves alone) and the old `dailyReportParams`,
    which wrote every column every time.
    (c) *Photos are attachments tagged with their activity, not a column.* `document_attachments` (entity type `daily_report`, already allowed, so no CHECK change, #20)
    with label `activity:<activity id>`. The activity id is made by the form and kept by the server; a photo can only hang on an activity that is already SAVED on the
    report (so the form saves first, then uploads, then attaches). The file is judged before anything is written (#163): this company's, a picture, at most 15 MB,
    confirmed and unused (`status='uploaded'`), uploaded by the caller, category attachment; the UPDATE that marks it used names the status it expects, so a file taken
    between the check and the write fails instead of being shared. At most ten photos per activity. A removed activity takes its photos with it and frees their files;
    deleting a report does the same (the old delete left its attachments behind). The list query returns photo names and sizes only and no download links (one query for
    every photo of every report of the project, not a signed link per photo); a link is asked for when a photo is opened (`fileDownloadUrl`, company scoped).
    (d) *Submit is the server's rule.* `submitDailyReport` needs at least one activity, a description on each and a photo on each, runs under the row lock, and answers
    with the list of what is missing; the page's Submit is disabled by the same rule (`submissionCheck` in `apps/web/src/lib/dailySiteReport.ts`) but a call to the API
    cannot skip it. A submitted report cannot be saved, photographed or have a photo taken off. `reopenDailyReport` is for `system_admin` and `company_admin` only,
    writes an `audit_log` row and the project activity log; deleting a submitted report is for the same two roles. `ProjectDailyReport.callerCanReopen` is decided on the
    server so the page keeps no copy of who may (#24). Nothing about who may view or edit the Execution tab changed (`projects.execution.view` / `.edit`).
    (e) *"Today" is Baghdad's today* (`baghdadToday`, both sides), not the server's or the device's clock: between midnight and 3 AM the UTC date is still yesterday (#155).
    (f) *A table that scrolls sideways hides the one control the section is for.* On a phone the activities table put the Attach photo button in the last column, behind a
    horizontal scroll, found in a screenshot and by no test. Every section is now one card per row on a phone (`RowsSection`, `useBreakpoint`), the table elsewhere. Same
    class as #40 and #88. Real-browser checks (login-free harness: the real components bundled with esbuild, headless Chrome): desktop, dark theme, Arabic (the whole
    window mirrors), phone, a locked report, the list. NOT checked on a physical phone, in Safari or Firefox, or in the running app with real data.
    (g) *A new project activity event type is a test failure somewhere you did not touch.* `projectHistory.test.ts` (the History tab's map of every event the backend
    writes) failed until `daily_report_submitted` and `daily_report_reopened` were mapped and the events no longer written (`daily_report_file`, the machinery ones) were
    removed. The full web suite found it; the daily report tests did not.
    (h) *Tooling traps.* The design file's markup is a runtime bundle: unpack its manifest and template instead of reading the HTML. `eslint --fix` on NEW files only
    (#37), and its `non-nullable-type-assertion-style` / `no-unnecessary-type-assertion` fixes strip casts that tsc then needs (use `getByLabelText<HTMLSelectElement>`);
    `grep -c \$'\r'` lied about line endings again, the locale and doc files are CRLF (#74): edit them through a script that normalises, never a stream edit.
    Dropped with the machinery link: `addDailyReportMachinery`, `attachDailyReportMachineryPhoto`, `deleteDailyReportMachinery`, `uploadDailyReportFile` (replaced by
    `addDailyReportPhoto`), `PurchaseOrder.machineryPhotoAlert` and its notice and locale key, the page's purchase order query that only fed the machinery picker, the old
    form (about 1,000 lines of `ProjectDetail.tsx`). The table `project_daily_report_machinery` and the Attachments tab's source for it are left (forward-only; none on
    production). Per-photo notifications to the project team (`notifyProjectFileUploadGW`) are gone: mandatory photos on a draft would notify on every one; nothing notifies on
    submit yet.
    Not done: a printable / PDF version of the report, a daily-report summary on the project Overview, shift hours as data, a second photo source (camera capture), notifying
    the project team on submit, one report per project per day (nothing stops two).
    Tests: `services/gateway/tests/daily-site-report.test.ts` (real Postgres through the real resolvers and one pass through the real schema: the rules alone, start, save,
    omitted-means-unchanged, photos and every refusal, submit, lock, reopen, delete, company scope), web `DailyReportWindow.test.tsx` (what is sent and in what order, the check,
    locked and view-only, sections, closing, Arabic), `DailyReportRowsPhone.test.tsx`, `DailyReportList.test.tsx`, `lib/__tests__/dailySiteReport.test.ts` (the form, totals, the
    check, and pins of the reasons, ownerships, photo limits and photo tag to the server file, and every translation key used and unused in both languages) and the
    daily report block of `ExecutionTab.test.tsx`. Related to #20, #24, #34, #40, #88, #155, #163.

183. **A sidebar each person arranges: a preference is never an access rule, and a click must survive a slow answer.**
    The user asked to give every person control of the sidebar "based on the permission they have", and for a system administrator to pick the few pages
    they need instead of scrolling through about sixty entries (Finance alone is 5 groups and 17 pages, Inventory 14 entries). Before building, the code showed
    there was nothing to extend: the nav is one fixed list in `Sidebar.tsx`, visibility is the permission check (`isItemVisible`, a system or company admin
    passes everything), and the only memory is the collapse toggle in `localStorage`. Decisions (the user's, asked): stored per person in the database so it
    follows them to every device; pin, reorder sections and hide; and an administrator who has pinned pages starts on **Pinned only** with an **All pages** button.
    Built (migration 357, `user_sidebar_preferences`, one row per USER, not per company):
    (a) *A preference only.* The gateway (`mySidebarPreferences`, `setMySidebarPreferences`, `resetMySidebarPreferences`, `lib/sidebarPreferences.ts`) needs a login
    and touches only the caller's own row; it checks shape and size (page paths, section names, at most 200 entries, two views) and nothing about permissions. The page
    hands `arrangeSidebar` (`lib/sidebarPrefs.ts`) only the pages the permission checks ALREADY allow, so a pin can reorder and hide but never add a page; a pinned path the
    person lost the permission for (or that was renamed, or exists only in another company) is dropped silently, no dead link. A test renders the real sidebar as a user
    with no permissions and a full pin list and finds nothing. The Ctrl K search reads `NAV_SECTIONS` directly and is untouched, so a hidden page stays reachable; a test pins
    that the palette does not import the preferences. Per user, because the entries are paths that mean the same in every company and the sidebar filters them by the active
    company's permissions anyway.
    (b) *Omitted means unchanged* (the rule of #182): a save that names only `pinned` leaves the hidden pages, the order and the view alone; an empty list replaces; `view: null`
    goes back to the role default. The Pinned view of an administrator is a default, not a stored fact: `effectiveView` is "all" with nothing pinned (nothing to show alone), the
    explicit choice when there is one, and otherwise "pinned" for `isSystemLevel` (system admin AND company admin: both see every page, so both get it; the user said "system
    admin", this is wider on purpose).
    (c) *Rules the arrangement keeps.* Only a page can be pinned (a group is not pinnable; its pages are); pinning a hidden page brings it back; a pinned page stays in the block
    even if hidden elsewhere (pinning is the clearer wish); a group whose pages are all hidden disappears; a section left empty disappears; hidden entries are page paths or
    `section:<name>`. While arranging, everything is shown (hidden things dimmed, groups open) so there is something to pin from and hidden things can be shown again.
    (d) *The save.* `hooks/useSidebarPrefs.ts` applies a click at once, sends only what changed, keeps a per-person copy in the browser so the first paint is already the person's
    own, and puts the old arrangement back with a message when the save fails. Two traps: a slow answer to an older click must not overwrite a newer one (a sequence counter:
    only the newest save applies its answer, and only the newest failure rolls back), and the mutation's answer is written into the cached query, or a remount would start from
    the older copy. Up and down buttons move sections (drag and drop was not built: no library in the app for it and the buttons are keyboard and phone friendly).
    (e) *Found in screenshots, not by tests.* The pin and hide buttons beside every row cut the page names short ("Chart of Ac…") in the 220 px sidebar: it is 300 px wide while
    arranging (92 vw, up to 340 px, on a phone). A group's eye button was drawn beside the whole open group and floated half way down it: the controls wrap the group ROW only,
    the pages below carry their own. Real-browser checks (login-free harness of the real component): default, Pinned view, All pages, arranging, dark theme, Arabic (mirrored),
    icon rail, phone drawer arranging. NOT checked on a physical phone, in Safari or Firefox, or in the running app against the real gateway.
    (f) *Tooling traps.* A component that starts calling Apollo breaks every test that renders it without a provider: `SidebarLook.test.tsx` (which mocked its other hook but had no
    Apollo) failed all 47 tests until it mocked the new hook; grep who renders a component before giving it a data hook. `eslint --fix` on new files strips casts again (#182h);
    use a `must()`-style helper that throws. `react-hooks/exhaustive-deps` is not a configured rule here, so a disable comment for it is itself an error.
    Not done: drag and drop, an arrangement per company, arranging the Admin / Settings / Help rows at the bottom, the phone bottom bar, a shared default arrangement set by an
    administrator for others. Tests: `services/gateway/tests/sidebar-preferences.test.ts` (20, real Postgres and the real schema; 16 mutations killed), web
    `lib/__tests__/sidebarPrefs.test.ts` (rules and clicks), `components/shell/__tests__/SidebarArrange.test.tsx` (the real sidebar: pinned block, permissions, views, hidden pages,
    order, arranging, rail, phone, Arabic), `hooks/__tests__/useSidebarPrefs.test.tsx` (save, rollback, ordering, first paint); 21 web mutations, 20 killed first time and the last,
    an arranging mode left on after collapsing to the rail, got its test (one survivor was a redundant guard and was removed). Related to #24 (a gate and what mirrors it), #75, #106
    (the sidebar), #182.

184. **A fixed overlay that nothing reserves room for hides whatever sits under it, and the first thing under it was a brand-new
    control.** While an administrator impersonated a user, the "Viewing as ..." banner (`ImpersonationBanner`, `position: fixed`,
    40px, z-index 100002) covered the top 40px of every layout, so the sidebar header (collapse arrow, the new Customize button)
    and the top bar's search, bell, language and avatar menu were unreachable; the report was "during impersonation I cannot apply
    this new feature". The banner predates the sidebar work and nobody noticed because the strip it covered held controls people
    rarely needed; the new button simply landed in it. How to spot it: a control that is "missing" only in a special mode
    (impersonation, the tour banner, a maintenance bar); look for `position: fixed` + `top: 0` elements in the shell and ask what the
    layout does to leave room. Fix: `IMPERSONATION_BANNER_HEIGHT` is one constant used by the banner and by `AppShell`, which pads each
    of the three layout roots (desktop, tablet, phone) by that much while impersonating (same condition as the banner: an
    impersonation AND a signed-in user) and publishes `--banner-h` for the phone drawer, which is fixed and so ignores padding
    (`top: var(--banner-h, 0px)`, `height: calc(100dvh - var(--banner-h, 0px))`). Nothing changes when not impersonating.
    Not done: the TourModeBanner was not checked for the same overlap; modals still draw under the banner's 40px strip.
    Tests: `components/shell/__tests__/AppShellImpersonation.test.tsx` (8) and a drawer case in `SidebarLook.test.tsx`; 7 mutations,
    all killed. Not verified in a browser. Related to #106, #183.

185. **A tab that reads a route nobody built, behind a `.catch` that turns the failure into an empty list.** The Activity tab of a
    project invoice was always empty. `ActivityLog` (`components/ui/ActivityLog.tsx`) called `GET /admin/audit?table_name&record_id`, which
    no service or gateway route has (the standalone Audit Log page reads the GraphQL `auditLog` query instead), and ended in
    `.catch(() => setEvents([]))`, so the 404 looked exactly like "this invoice has no history". The history existed all along: every
    invoice action in `services/projects/src/routes/invoices.ts` writes an `audit_log` row (`table_name='project_invoices'`,
    `record_id` = the invoice id). The same component serves the Employee activity tab (`employee`) and the rental maintenance record
    (`asset_maintenance_records`), so they were empty for the same reason; nothing writes those tables' history under those names that
    anyone checked, so they stay empty (the server answers an empty list for any table not on its list).
    Fix: the component reads the gateway's `auditTrail(tableName, recordId)` query, and `auditTrail` now has a table-to-permission map
    instead of one hard-coded table: `journal_entries` (`finance.journals.view`, unchanged) and `project_invoices`
    (`projects.invoices.view`, the key that opens the invoice page; admins pass as everywhere). A name that is not an own key of the map
    (`constructor`, `__proto__` included) is an empty list for everyone, a malformed record id is an empty list and not a database
    error (it comes from the page), and rows are still scoped to the caller's company. A failed request now shows a red message
    (`ui.timeline.loadFailed`) and never the empty-state text. To let another record type show its history: one entry in
    `AUDIT_TRAIL_TABLES` with the permission that opens THAT record's page, and a check that its writers really use that `table_name`.
    How to spot the class: a list that is "just empty" for everyone; grep `apps/web/src` for `.catch(() => set...([]))` and for every
    `api.get('/...')` URL, then grep the services for that path (#29 is the same family: callers of a route that is gone). Not done: the
    invoice LINE and header-flag history (their rows have the line or flag id as `record_id`, so they do not appear under the invoice),
    the Timeline prints the stored UTC text for the time (#155), the Employee and Maintenance tabs have no history source.
    Tests: `services/gateway/tests/invoice-activity-trail.test.ts` (real Postgres through the real ApolloServer, 8: the list newest first
    with values and person, an administrator, a user without the key and one with only the journals key refused, another company's rows
    and another invoice's rows never shown, a malformed id, every unlisted name closed for an administrator and a plain viewer, journals
    still behind their own key), web `ActivityLog.test.tsx` (6) and the Activity block of `InvoiceDetail.test.tsx` (asks for THIS invoice,
    nothing before the tab is opened). 13 mutations (table off the list, the wrong key, the journals key, no permission check, inherited
    names, no id guard, no company filter, the wrong table asked, the error hidden, values not read, rejection colour, the person dropped,
    the query never skipped), all killed after three weak tests were tightened (inherited names needed a plain viewer, not only an admin;
    the colour test could not see the dot; the empty-id test needed to wait for a request to fail). Needs the gateway restarted. Not
    verified in a browser. Related to #29, #34 (a list that looks empty while the data is fine), #48, #155.

186. **A "needs a file" step is a dependency on the storage provider, and an SDK with no timeout turns the provider's outage into a hanging screen.**
    2026-12-16, 06:11 UTC onward: IDrive e2 Chicago (`s3.us-midwest-1.idrivee2.com`, the production bucket `fncerp`) was in maintenance. The ERP itself was healthy (all services online, gateway answering in 4 ms, no failed outbox events), but every step that needs a file stalled: receipt photos at Items Bought, Store In and the jobsite delivery form, expense claim receipts, the mandatory daily-report photos, invoice print attachments, conversation files. A lot of the ERP requires a file before the next step can happen, so "the majority of the ERP is offline" was true in practice, not in the process list. The provider answered on neither the VPS nor the developer's PC (`curl` timed out connecting, `Test-NetConnection` failed on 443); the gateway log held `connect ETIMEDOUT 162.43.149.67:443`; three `files` rows created at 06:00 were stuck `pending`. How to spot it: `curl -sS --max-time 10 https://<provider endpoint>` from the server; `SELECT status, count(*) FROM files WHERE created_at > now() - interval '1 hour' GROUP BY 1` showing a pile of `pending`; grep the gateway log for the provider's IP. The provider's own console said "No buckets found" during the maintenance: that is the console hiding the list, not the bucket gone, so do NOT create a new bucket or change the keys.
    What made it worse: `getB2Client` (`packages/storage/src/client.ts`) set no connect or request timeout, so the proxy upload route (`POST /files/:id/content`, which buffers the file in the gateway and then calls `uploadBuffer`) waited for the operating system to give up on the connection, minutes, with nothing the person could do. Fix (no migration, no permission change): (1) the client gives up on a silent connection after 5 seconds, two tries (about 10 seconds in all; `STORAGE_CONNECT_TIMEOUT_MS`), with a long idle request timeout so a slow 50 MB upload is not cut; (2) `uploadBuffer` keeps the file in a SPOOL on the server's own disk (`storage-spool/` at the repository root, `FILE_SPOOL_DIR` to move it, git-ignored so `git reset --hard` in the deploy leaves it) when the failure is a connectivity one (a network code, the SDK's `TimeoutError`, or a 5xx), and succeeds, so the person keeps working; a 4xx (bad key, missing bucket, signature) is still an error and is never spooled; (3) after one failure the process remembers for 60 seconds (`outage.ts`), so the next uploads go straight to the spool and reads of bucket-only files fail at once with "File storage is temporarily unavailable. Please try again in a few minutes." (`StorageUnavailableError`, answered as 503 `STORAGE_UNAVAILABLE`), instead of each waiting 10 seconds; (4) a spooled file is opened through a signed, expiring gateway link (`/api/v1/files/spool?...`, HMAC over key, name, disposition and expiry, key derived from `ENCRYPTION_KEY`; mounted before the login middleware because a browser tab or an `<img>` sends no Authorization header; issued only by `generateDownloadUrl`, i.e. after the caller's own company and permission checks), shown inline only for PDFs and pictures; (5) the worker (`file-spool-sync`, every minute, with nothing waiting it only reads a directory) probes the bucket once and, when it answers, copies each file, asks the bucket for its size and deletes the local copy only if the size matches (`flushSpool`); a failed copy stays on disk for the next run; the job-run history gets one `failed` entry when an outage starts and one run when files are copied back, not one a minute.
    Traps met. (a) *The real SDK error has no `code`.* Against an address that never answers, SDK 3.1058 fails after 10.1 s (two 5-second attempts) with `name: 'TimeoutError'` and `code: undefined`; a classifier that looked only at `error.code` (ETIMEDOUT...) would have missed exactly the case it exists for. Found by calling the real SDK, not by the mocked tests; the classifier also checks `name`, 5xx statuses, `cause` and the members of an `AggregateError`. A mocked S3 client proves your branches, not the SDK's error shape: run one real call against a black-hole address (`https://10.255.255.1`) once. (b) *Dev mode hid it from a direct test.* `isDevMode()` is true when `B2_KEY_ID` is `dev-placeholder` or empty, and local uploads then go to `services/gateway/dev-uploads` on disk, so local dev was never affected; a script that builds its own S3 client with those keys is rejected as "Malformed Access Key Id" and looks like a broken setup. I first reported local uploads as failing: they were not. (c) *A flaky-looking first mutation run was the parser.* The mutation runner matched the first line containing "Tests" and picked up a stack-trace line (`startTests (file:///...)`), so six gateway mutations read as SURVIVED while they were killed; strip ANSI codes and anchor the pattern at the start of the summary line (`/^\s*Tests\s+\d/m`), and read a baseline line before trusting any verdict. (d) *A mock that delegates to itself.* The first gateway test wrapped `downloadBuffer` in `vi.fn()` and, after `mockReset()`, re-installed the imported (already mocked) function as its own implementation: the first test passed and the next five got 404. Capture the real function inside the `vi.mock` factory and store it on the `vi.hoisted` object. (e) *A worktree with junctioned `node_modules` runs the MAIN checkout's built `dist` of every workspace package* (the links inside are absolute junctions into main), so a gateway test in the worktree silently tests old storage code: give the run a vitest config with `resolve.alias` for the changed package (the config must sit inside the service folder to resolve `vitest/config`), build the package's `dist` in the worktree and point a temporary `tsconfig` `paths` entry at it for `tsc` and for ESLint's `--parser-options project:`; delete both before committing. (f) *A success that clears the "down" memory is not a free safety.* Marking the provider "up" after a successful upload can only happen once the cooldown has already expired, and with overlapping requests it could erase another request's fresh failure; the mutation that removed it survived, so the call was deleted instead. Only the sync job (which has just proved the bucket answers) clears it.
    The real outage was reproduced and checked end to end on the developer PC (the provider was down for it as well): the first upload returned OK after 10.4 s with the file on disk, the second after 0.0 s, both read back byte for byte, the signed link verified, the sync-back left both files on disk while the provider was still down, and a read of a bucket-only file answered the plain message. 53 mutations on the new code were killed (outage classification, the spool's path guard and atomic write, the link signature, expiry and each signed part, upload / read / delete fallbacks, the copy-back size check, the worker's reporting, the gateway's headers and status codes); one equivalent mutation is left on purpose (the link's disposition check is redundant with the signature). Not verified in a browser, on production, or with the real provider coming back (the copy-back to a live bucket was tested against a fake one: size check, refusal, mid-run outage, limit, content type).
    Not covered, on purpose or not yet: files that are ALREADY in the bucket cannot be opened or deleted while the provider is down (no mirror exists); the journal page's attachment panel (`FileAttachments.tsx`) PUTs straight from the browser to a presigned URL and never reaches the spool, and it already sends `size` where the server expects `sizeBytes` and ignores a failed PUT (looks half-broken, not changed); the signed link is relative, so the mobile app (which would resolve it against nothing) and a Document Picture-in-Picture window were not checked; the spool is not in the database backup (`scripts/backup-db.sh` covers the database only), so a file waits on one disk until it is copied back; the 10-second first-upload wait could be cut by probing the provider in the background. Needs `packages/storage` rebuilt and the gateway and worker restarted (#9, #19). Related to #9, #48, #50, #82, #103.

187. **A hook inside a function that runs once per row crashes the page the moment the row count changes, and a month computed through UTC is a day off in Baghdad.**
    "Why is the Journal Entries page not working" (2026-12-16). Three separate faults on `JournalsPage.tsx` and its query, one symptom family.
    (a) *`statusDisplay` called `useTranslation()`* and the table calls `statusDisplay(e)` once per row (list and grid). React needs the same number of hook calls on every render, so the page threw "Rendered more hooks than during the previous render" when rows arrived after the first (empty) paint, when a filter changed the row count (more rows) and "Rendered fewer hooks than expected" when it went to none. Reproduced before touching anything: a scratch copy of the app, the real page, Apollo mocked: loading then 2 rows throws; 2 then 3 throws; 2 then 0 throws; rows present on the very first paint renders. It hid because December had no journal entries, so the default view loaded empty (0 rows, 0 hook calls both times); it crashed as soon as someone filtered to a month that had entries. Written 2026-10-11 by the Arabic i18n codemod, which turned every `'text'` into `t('key')` and added the hook line wherever `t` was needed, including a plain function. Fix: the function uses `i18n.t(...)` (already imported; it reads the current language on each render). How to spot it: a function whose name is not `useX` and not a component (lowercase, called from a `.map`, a column `render`, or a condition) that contains `useTranslation()`. A repo scan found one more of the same shape that is only conditional, not per row: `LotTraceability.tsx` `expiryBadge` is called inside `{lot && ...}`, so the hook count changes when the lot finishes loading (not verified in a browser, not changed). `getPhaseButtons` in `ProjectStatusBar.tsx` calls the hook once, unconditionally, at the top of the component body: valid, but it breaks if an early return is ever put above it.
    (b) *`monthBounds` built the dates with `toISOString().slice(0, 10)`.* That converts local midnight to UTC first, so in any zone ahead of UTC (Baghdad is UTC+3) 2026-12-01 became "2026-11-30": the default "this month" was Nov 30 to Dec 30, "last month" Oct 31 to Nov 29, and an entry dated the 31st or the 1st landed in the wrong list and the wrong KPI card. A date with no time has no zone, so it is now built from the local year, month and day (`lib/monthBounds.ts`, `monthBounds(offset, now)`, `localIsoDate`). Same family as #155. NOT fixed: `toISOString().slice(0, 10)` appears 85 times in 42 files of `apps/web/src` (26 in `ProjectDetail.tsx`); most are "today" defaults, where it is wrong between midnight and 3 AM Baghdad time, and a few are month or range bounds that carry the same one-day error. Grep it before trusting any date range built that way.
    (c) *The list query never selected `created_by_email`.* The GraphQL field is nullable, so there was no error: the page's search over "employee" matched nothing and the side panel's creator fell back to a dash until the detail query came back. The detail query (`journalEntry`) had the join; the list (`journalEntries`) had `SELECT je.*` only. A field the page asks for but the resolver does not return is a silent `null`. Now `LEFT JOIN users` and `COALESCE(first || ' ' || last, email)`, same expression as the detail query. How to spot it: for every field in a list query document, find where the resolver sets it (grep the column alias); a nullable field with no source is invisible to every type check.
    (d) The list was ordered by `entry_date` alone with `LIMIT 100`, so entries of one day came back in no fixed order and which ones fell inside the limit could differ between two loads. Now `entry_date DESC, created_at DESC, id`. The limit itself and the default "this month" view were NOT changed (waiting on the user): on 2026-12-16 production held 40 entries in total, the busiest company-month had 10, none dated December, and 3 drafts from November (Al Watanyia 1, Nishtimani Factory 2) sit outside the default view, so the page opens empty. The KPI cards read the same 100-row query, so a month with more than 100 entries would give wrong totals; add paging or a SQL total before that happens.
    Traps met. (1) Every new test passed on the first run, so the mutation check came before any claim: 6 on the gateway query (creator null, creator email only, order by date only, oldest first, no id tie-break, id reversed) and 11 on the web (hook back in, toISOString, the last day one early, month and day not padded, "Reversed" label, search ignoring the creator, panel ignoring the list's creator, last-month card on this month, table starting on last month, draft shown as Posted); all killed. One survived first (the panel's creator): the name shows in TWO places, the opened row's details and the side panel, so the assertion accepted either; it now requires both. (2) The month tests prove the date bug only on a machine ahead of UTC: this PC (UTC+3) fails the old code with 8 failures, a UTC CI runner passes it, so CI cannot catch a regression of (b). `process.env.TZ` is not honoured on Windows (#155). (3) The first mutation runner died on a `cp1252` decode of vitest's output (a `UnicodeDecodeError` in a reader thread, so `stdout` was `None`): run subprocesses with `encoding="utf-8", errors="replace"`; the source was restored (compared byte for byte) before anything else. (4) `tsc` in a worktree whose `node_modules` is a junction into another checkout reads that checkout's built `dist`: the gateway reported three "no exported member" errors for `@fnc-erp/storage`, which are the main checkout's stale build, not this change (#9). (5) The mock of `useQuery` must be built once and read from a mutable variable, or a re-render looks like new data (#60.3).
    Not verified in a browser or in Arabic on the real page. Needs the gateway restarted for (c) and (d), and a hard refresh for (a) and (b). Tests: `services/gateway/tests/journal-entries-list.test.ts` (9, real Postgres through the real resolver), `apps/web/src/pages/finance/journals/__tests__/JournalsPage.test.tsx` (11) and `apps/web/src/lib/__tests__/monthBounds.test.ts` (8). Related to #25, #155, #26.
188. **Moving fields off a form that both creates and edits: the other half of the move is where the value is edited afterwards, and "omitted" has to mean "unchanged".**
    The request: on the New RFQ form make Project Location a dropdown of the governorates of Iraq, and take the Financials card (Bid Price, Internal Cost Estimate, withholding tax) and the Execution Dates card off it, giving them a place in the project life cycle. New RFQ and Edit Project are the SAME component (`ProjectForm`, `isEdit = !!id`), so removing a card from it also removed the only place anyone could edit those values on an existing project. Before building, production was read (read-only, 210 projects): 1 has a Bid Price, 0 an internal estimate, 0 withholding tax, 3 a planned start date, 2 an end date; 57 are already in Execution. Nobody fills these at RFQ time, so nothing stored was at risk, and the clickable mockup (an Artifact, the playbook #128 lesson) settled the placement before any code.
    Where they went (the user's choices: "show me" a mockup, Direct Supply keeps both cards, Halabja included): Bid Price, Internal Cost Estimate and WHT are a **Bid pricing** panel at the top of the Bidding tab (`BidPricingPanel`, mounted by `ProjectDetail` above `BiddingTab`, which is untouched); the planned dates are asked, optionally, in the **Mark as Awarded** step (`ProjectStatusBar`, `requiresTimeline: 'award'`) and corrected afterwards with **Edit dates** under the Start / Completion rows of the Overview (`PlannedDatesEditor`). A **Direct Supply** project is created straight into Execution with no Bidding stage and no award step, so for that type, and only that type, the form keeps both cards.
    (a) *"Omitted means unchanged" is the safe way to move a field (#182b), and the form must stop sending the moved fields.* `ProjectForm` used to send the whole input every time, WHT included ("sent whole every time"). Once the card is hidden the state still holds the values loaded from the project, so sending them would round-trip a stale copy over what the new panel just saved. For every type except Direct Supply the request now leaves out `projectValue`, `rfqEstimatedCost`, `whtApplies/Scenario/Rate` and both planned dates (the server's `updateProject` keeps a column it is not given). The currency selector stays on the form: it labels the Bid Price as well as the project (#72a), so the panel is labelled from the project's own `projectValueCurrency`. The tax-rate validation is skipped for a type that has no tax box, or a stored rate the form would refuse (150%) could block saving an unrelated field.
    (b) *`updateProject` cannot clear a value (COALESCE) and never wrote `rfq_estimated_cost` at all.* Found while reading it: the Internal Cost Estimate box on the edit form has been saved by `createRFQ` only; an edit silently ignored it. NOT fixed here (the Direct Supply form still shows the box, so an edit of its estimate is still ignored; the panel on the Bidding tab works on any project). Two new mutations therefore use an explicit "was the key given" test (`'projectValue' in input`): `setProjectBidPricing` (omitted = unchanged, null = clear, whtApplies false = off and clears the scenario and rate through the existing `resolveProjectWht`) and `setProjectPlannedDates` (same rule). The web sends only the fields that changed (`planBidPricingSave`, `PlannedDatesEditor`: the #58 pattern), so saving one figure never rewrites the others.
    (c) *Pricing material is protected where it is read, not only where it is shown.* `Project.rfqEstimatedCost` is now a field resolver that returns null to a plain technical member of the project (`canSeeProjectCommercialFilesGW`: the same rule as the Commercial bid package and Cost Analysis, #73), so the figure does not leave the server for them, and `setProjectBidPricing` refuses them with their own `projects.bidding.edit` too; the page hides the whole panel from them (`isAdmin || projectRole !== 'technical'`). Anyone with company-wide `projects.edit`, the project manager and administrators keep it. The Bid Price itself stays visible on the Overview as before. Gate summary: Bid pricing needs `projects.bidding.edit` plus that rule (the page's panel follows `canEdit.bidding`); the planned dates need an administrator, `projects.edit`, or being the project's manager (`callerCanEditProjectDatesGW`; before, only `projects.edit` could change them), and a person holding `projects.bidding.approve` may award with dates without `projects.edit` because the dates travel inside `approveRFQ`.
    (d) *The dates travel WITH the award, in one call.* `approveRFQ(id, notes, plannedStartDate, plannedEndDate)`: the first version of the idea was to call `updateProject` for the dates and then the award (the bid-submission step does exactly that), which would have refused an approver who does not hold `projects.edit` and could award a project whose date call had failed. Now the dates are judged (real day, end not before start, also against the date already stored) BEFORE anything is written, an empty or omitted date never wipes one set earlier (`COALESCE`), and a refused date awards nothing. The older non-RFQ project (`approve`) has no dates step; its dates are on the Overview. Skip awards without dates; Confirm with both boxes empty is the same.
    (e) *Project Location is still free text in the database.* `projects.project_location` is `VARCHAR(255)`, read by search (`ILIKE`), the invoice header (default Deliver To, `lib/invoiceHeader.ts`) and both importers, so the dropdown stores the ENGLISH governorate name (the Arabic screen shows Arabic names, `lib/iraqGovernorates.ts`, 18 governorates plus Halabja). On production 207 of 210 projects have a location and 67 distinct values: 60 are sites, incoterms or other places (Hamrin, Tawke, "DDP Basra", "EXW", "Iraq, Kurdistan", Jordan), so a strict list would have blanked them. An old value that is not a governorate is kept as its own first option, "<value> (current value)", and saving without touching the box leaves it as it was. A value that IS a governorate in other capitals or another spelling ("basra", "Basrah", "Hawler", the Arabic name) is turned into the governorate when the project is opened (`canonicalGovernorate`); a site or a city is never guessed into a governorate. NOT done: changing the existing 207 rows (a data decision, would need a backup and the owner's mapping), and the New RFQ import paths still write free text.
    Traps met. (1) *My own hunk-lint fixer corrupted a GraphQL document through a byte-order mark.* ESLint's fix ranges are offsets into the text WITHOUT the BOM, and my script read `graphql/projects.ts` (which starts with a BOM) as UTF-8 with the BOM character kept, so every fix landed one character off: `mutation ApproveRFQ(` lost its `(` and gained a `g`. `tsc` could not see it (it is inside a template string); what showed it was four test suites that failed to LOAD ("Syntax Error: Expected "{", found "$"", `Tests no tests`) while the summary line still read "38 passed". Rules: strip a BOM before applying fix ranges (and put it back), parse every `gql` document of a file you auto-fixed (a ten-line `graphql.parse` loop found 1 bad of 331), and read the "Test Files" line, not only "Tests". The `Failed Suites` header is the tell. (2) A runner that loaded the whole root `.env` into the shell for the gateway tests made the WEB suites fail to load too (same four suites, no assertion output): set the gateway's environment only around gateway runs and remove it again. (3) Wrapping a 120-line JSX block in `{isDirectSupply && (` leaves prettier findings on every line unless re-indented; a 12-line script indented exactly those two blocks (the file already carried ~20 older findings, so no `--fix`, #37). (4) The shared `Input` does not tie its label to the box (#107/#60): tests find a box under its label's text. (5) A test fixture meant to be "an invalid stored rate" (`whtRate: 0.123456`) was valid, because `whtPercentText` rounds to two decimals; the mutation that removed the guard survived until the fixture was 1.5 (150%). A fixture for a refusal must be checked to be refused. (6) `ConvertFrom-Json` piped into `Measure-Object` counts a JSON array as one object in PowerShell 5.1: harmless, but do not trust that count. (7) A guard that the screen already makes unreachable (a Confirm button that is disabled while the dates are in the wrong order, and a function that re-checked it) is dead code, not safety: it was removed and its test left on the button.
    Not done: nothing re-labels the 207 stored locations; the New RFQ form still has no "Bid pricing" hint (a new RFQ has no price until the Bidding stage, by design); the Internal Cost Estimate edit on the Direct Supply form is still ignored (b); the status-bar's other two timeline panels still call `updateProject` (and so need `projects.edit`); not looked at in a browser, in Arabic on the real pages or on a phone. Needs the gateway restarted (new mutations and field resolver) and a hard refresh; no migration. Tests: `services/gateway/tests/project-bid-pricing.test.ts` (real Postgres through the real ApolloServer, 34: the rules, the pricing mutation incl. clear / omitted / WHT / who may / other company, the hidden estimate per role, the dates mutation incl. order / who may / other company / activity log, the award with dates incl. nothing written on a refusal), web `ProjectForm.test.tsx` (30: the older WHT tests now run as Direct Supply, plus no cards for a normal type, both for Direct Supply, no pricing keys sent, the governorate dropdown in English and Arabic, legacy values), `BidPricingPanel.test.tsx` (20), `PlannedDatesEditor.test.tsx` (11), `ProjectStatusBarAward.test.tsx` (11), `lib/__tests__/iraqGovernorates.test.ts` (12) and `projectBidPricing.test.ts` (18, the server limit is pinned to the server file) and `projectDetailBidPricingWiring.test.ts` (8: the panel is hidden from technical members and follows the Bidding edit right; the editor follows admin or manager). Full web suite after the last change: 328 files, 5,331 tests; related gateway files (17 files, 293 tests) and `tsc` clean. Mutation-checked: 49 mutations (31 web, 18 gateway), all killed in the end; three survived first and each named a missing test (clearing only the END date sent an empty string instead of null: the test cleared the start; and the company filter on the first read of `setProjectBidPricing` and of `setProjectPlannedDates`, both hidden by the company filter of the final UPDATE, which gives the same "Project not found": the tests now plant another company's tax setting and start date and expect the answer not to depend on them, because a read that ignores the company would otherwise leak how that project's data looks through the error text). One more first-run lesson: a guard behind a disabled button is unreachable, so its mutation could never be killed; it was removed rather than tested. Related to #58 (send only what changed), #72 (WHT and the Currency selector), #73 (pricing material hidden from technical members), #182b (omitted means unchanged), #37.

189. **A free-text field that every project retypes becomes a shared record, without rewriting history, and a list shared across tenants needs its own privacy decisions.**
    The request: "something similar to vendors but for clients: users select the client and the available information fills in". Read first (read-only, production, 209 projects): there was no client table; a project held `client_name` and one free-text `client_contact`; about 80 spellings stood for fewer than 40 real clients ("Total Energies", "Total energies", "TotalEnergies", "total energies": 67 projects; "Control Risk", "Contol Risk", "Control Risks/Stivan"...) and a client has MANY contact people (Total Energies alone: 24), so the contact is a record of its own. The user's answers to the design questions: ONE list shared by all three companies, permissions `projects.clients.view` / `.edit` (edit for whoever can create projects), existing projects left as they are, mockup first (an Artifact, #128). Built: migration 358 (`clients`, `client_contacts`, `projects.client_id` / `client_contact_id`), a Clients list and form under Projects with the contacts, a client picker on the New RFQ / Edit Project form, and a fuller Bill To on a NEW invoice.
    (a) *A shared list is a deliberate break of the company_id rule, so decide what stays private.* `clients` has no `company_id`. What a company can still only see of its own is its PROJECTS: a client's `projectCount` is the caller's company's (`CLIENT_SELECT` joins `projects` on the caller's company), and the "Used by" column of the mockup was NOT built (it would tell one company which others work for a client). `created_by_company_id` records who set a client up. A client's contacts (emails, phones) are visible to everyone who can open the list; that is what "shared" means, so say it when granting `projects.clients.view`.
    (b) *Nothing a person typed is rewritten.* The project keeps BOTH the link and the text. When a client is chosen the SERVER fills `client_name` and `client_contact` from the client and the contact (never from what the browser sent, `lib/projectClient.ts`), so project search, the contract screens and old invoices keep reading the saved text, and renaming a client later changes no old project or printed invoice. Existing projects stay unlinked until someone picks a client. The form sends only the two ids, and only when they changed (omitted = unchanged, an explicit null unlinks and keeps the saved text, #58, #182b). An older form (or a user without the Clients right) that types the name over a LINKED project drops the link when the typed name is no longer the client's (a typed contact that differs drops only the contact); the typed text is never touched.
    (c) *"Pick from the list" must degrade for someone who cannot open the list.* The picker needs `projects.clients.view`; without it the form shows the two text boxes exactly as before, so nobody who could create a project lost the ability. Linking through the API needs the same right (checked in `createRFQ` and `updateProject`, though those only ask `projects.bidding.edit` / `projects.edit`), judged before a project number is taken. A client or contact that is deactivated cannot be newly picked, but a project already linked to it keeps saving (only a CHANGED choice is judged, #85).
    (d) *One name, three guards.* The same normalisation (capitals and runs of spaces ignored, active clients only) is used by the server check (`assertClientNameFree`), by the partial UNIQUE index `clients_active_name_key` (what holds when two people save at once: five parallel creates leave one row, the others are told who has the name) and by the form while the name is typed (`findDuplicateClient`, "Open X" instead of a second record). The app check and the index make each other redundant for the message (the race handler maps the 23505 error to the same sentence), so some mutations of the app check are only killed through the index, not by a test of the message. Vendors had the same hole until #154; they still have no permission check on their mutations (#48, found, not changed).
    (e) *Bill To, and why only a NEW invoice changes.* `INVOICE_HEADER_DEFAULTS_SQL` (the create form's prefill and what `createProjectInvoice` stores) now joins the project's client and contact: the legal name (else the name), address, city, `Tax ID: ...` and `Attention: <contact>`. The read-time fallback (`INVOICE_HEADER_PROJECT_COLUMNS`, used by the three builders of an existing invoice) is NOT joined, so an invoice that never stored a Bill To does not change when a client's address is edited or a project is linked later (#55). An unlinked project prints what it always did (tested pure and through the real SQL).
    (f) *The migration grants the new keys, and why in the same file.* `user_permissions.permission_key` is a foreign key to `permissions`, which the deploy fills with `seed:permissions` AFTER `migrate`, so the migration inserts the two keys itself (the 225 pattern), then grants Manage Clients to everyone holding `projects.bidding.edit` and View Clients to everyone holding bidding view or edit, plus the module-admin sweep. Production, read-only before the build: 26 user-company grants (11 people) get Manage Clients, 57 (24 people) get View Clients, 6 project module admins; nobody's existing grant is lowered (`ON CONFLICT DO NOTHING`). Both registries (`packages/permissions` and the web copy) and both locale files carry the keys; rebuild `packages/permissions` (#9).
    Traps met. (1) *The documents start with a shared fragment.* `CLIENTS_QUERY` etc. are `gql` with `${CLIENT_FIELDS}` first, so `doc.definitions[0]` is the FRAGMENT: a test mock that routes by `definitions[0].name` sent every query to the wrong branch and the whole page looked empty (13 of 16 tests failed for one cause). Find the `OperationDefinition`. (2) A mock that ignores `skip` loads a client into the "new client" page. (3) The first mutation run left one survivor: a length test that used Arabic letters, which are one code unit each, so `v.length` and `Array.from(v).length` agree; an emoji (two code units) tells them apart. (4) `eslint --fix` re-wrapped the router lines my wiring pin matched as one line: pins now squash whitespace and trailing commas. (5) The shared `Select`/`SearchableSelect` dropdown of the form is found through its label's parent (`[aria-haspopup="listbox"]`), a dialog's name box through `getAllByText(label).at(-1)`. (6) `permissionRegistry.ts` is one line per key (237 old prettier findings): new keys follow the house style, not the formatter.
    Not done: linking existing projects (the user's choice; a cleanup list "these 80 names look like these 35 clients" can be produced from `projects.client_name` when wanted, and applied only after a backup and the user's mapping); deleting a client or a contact (switch them off instead); `createProject` (the older non-RFQ create) takes no client link; the contract screens, the rental contracts and the reports still read the saved text; no import. Not verified in a browser or in Arabic on the real pages. Needs migration 358 on dev AND test (applied locally), `packages/permissions` rebuilt, and the gateway restarted. Tests: `services/gateway/tests/clients.test.ts` (real Postgres through the real ApolloServer, 43: what a client may hold, the name guard incl. the five-way race and the index, permissions per key, the shared list read and edited from another company, search and counts per company, contacts, linking on create and on update incl. every refusal, the typed-name rules, Bill To pure and through the real SQL), web `lib/__tests__/clients.test.ts` (13), `ClientPicker.test.tsx` (27), `ClientsPage.test.tsx` (11), `ClientForm.test.tsx` (16), `ProjectFormClient.test.tsx` (13), `clientsWiring.test.ts` (3: routes before `:id`, permissions, sidebar). Mutation-checked: 48 (26 gateway, 22 web), all killed in the end, one survived first (the emoji length case). Full web suite after the last change: 334 files, 5,415 tests (one pin needed a whitespace-insensitive match, above); related gateway files 22 files, 401 tests; `tsc` clean. Related to #48, #55, #58, #85, #154, #182b, #188.
190. **A fact about a file that has no home on the attachment row: add a nullable column with a CHECK, ask at the moment the file is chosen, and refuse it where it means nothing.** The request: when a file is uploaded under Bidding > Clarifications Bid, say whether FNC or the client sent it. `document_attachments` had `label` (the title) and `description` and nothing for this; overloading either would have made the sender free text a page then parses. Migration 359 adds `document_attachments.sent_by VARCHAR(10)`, nullable, with `CHECK (sent_by IS NULL OR sent_by IN ('fnc','client'))` (named `document_attachments_sent_by_check`). The CHECK is on the table, not only in the resolver, because attachments are written by several paths and the column is cheap to guard.
    Rules kept. (1) One function, `parseBidFileSender(bidType, value)` (`services/gateway/src/lib/bidPackages.ts`): Clarifications REQUIRES it (`Choose who sent this file: FNC or the client`), a value other than fnc / client is refused naming both, and the other three areas REFUSE a value (`Only Clarifications files say who sent them`) instead of storing something nobody reads. It runs right after the area is parsed, before any file is looked at or row written, so a refusal leaves nothing. The GraphQL argument `sentBy: String` is nullable (#38, #112) so an older browser tab gets the sentence, not a validation error. (2) Files uploaded before the column stay NULL and show no tag; nothing is guessed. (3) The project activity log line gains ` (sent by FNC|the client)`. (4) The page asks AFTER the file is chosen, in a small dialog that names the file and has two buttons (Sent by FNC, Sent by the client), because the file reaches the tab by three routes (drop, the drop zone's Browse, the header's Upload button) and one dialog covers all of them; a dialog also cannot be skipped or left on last time's answer the way a pre-selected control can. Dismissing it (Escape, the cross) uploads nothing, and the next file asks again. (5) Only Clarifications is asked, and the page calls the upload callback with the old three arguments for every other area, so nothing there changed. (6) A tag under the file name says who sent it, drawn only for the Clarifications area (a stray value on another area is never shown).
    Not done: changing the sender after the upload (delete and upload again), a filter by sender, the sender on the project Attachments tab (its registry does not read the column), the sender in the notification. How to spot the class: a new "which kind / who / which side" fact about a stored file: ask where each path that writes the file row would get it, make the column nullable with a CHECK, make ONE function decide where it is required or forbidden, and test the refusal for every area, not only the one asked for.
    Traps met. (a) The dialog broke the older tests that dropped a file on Clarifications and expected the upload at once (the "attached as clarifications" case and the failed-upload case): the first moved to the new block with the sender, the second now drops on Cost Analysis. A rule that adds a step to an existing action is a fixture change in every test that performs it (#112, #157d). (b) The drop helper found the zone through the translated word "browse", so the Arabic test could not find it; it uses the zone's test id. (c) A first test "the tag is not drawn on other areas" failed: the tag was drawn for any file with a value. The server cannot store one there, but a page that trusts only the data is one bad row from a wrong label, so the page now checks the area as well. (d) The sender is passed to the callback only when set (`if (sentBy)`): passing `undefined` as a fourth argument would have changed every older assertion on the call. (e) `tsc` after codegen: the schema, generated and schema-types files are regenerated (`scripts/extract-schema.cjs`, then codegen through `node node_modules/@graphql-codegen/cli/esm/bin.js`).
    Tests: `services/gateway/tests/bid-package-files.test.ts` (7 more, real Postgres through the real resolvers: stored and listed, required, only fnc / client, the other areas refuse, old files NULL, the database CHECK refuses with 23514, the activity text), web `BiddingTab.test.tsx` (10 more: the dialog names the file and uploads nothing, FNC, client, the Browse and header-button route, dismiss and ask again, no dialog on the other three areas with a 3-argument call, tags and no tag on old files, no tag on other areas, Arabic). Mutation-checked: 9 (the dialog skipped, the sender never passed, the FNC button sending client, the tag text swapped, the tag on all areas, dismiss uploading; on the server the three branches of `parseBidFileSender`), all killed. Needs migration 359 on dev AND test (#11), the gateway restarted and a hard refresh. Not verified in a browser or in Arabic on the real page. Related to #20, #73, #139, #163.
191. **Moving a project out of Client Enquiry on the team's say-so: ask, do not guess; a required input travels with the move; and the old "optional" dialog is the second path to keep in step.** The request: when the team is assigned the system should start Scope Review by itself. Read first: the move was only the manual **Start Scope Review** button (`submitToTeam`, `projects.bidding.edit`), and none of the three ways of adding a team member (`addProjectTeamMember`, `addProjectMember`, the projects service's `POST /:id/members`) touches the project's status. A silent move on the first member added was rejected by the user in favour of a question: **"is the team assignment done and ready?"** Yes starts the stage, Not yet waits. The manual button stays as the fallback, and the tender schedule it used to ask for (site visit day and time, question deadline day and time; optional, with a Skip) became REQUIRED for both days.
    What was built (no migration). (1) `TeamReadyPrompt` (`components/projects/`), drawn at the top of the Team tab only while the project is `pending` in the `enquiry` phase, someone is on the team and the viewer holds the Bidding edit capability (`canEdit.bidding`, the right the button needs). Yes opens the schedule (both days marked `*`, prefilled from the project) and its Start button stays disabled until both days are set; Not yet hides it and remembers the team's size for the browser tab (`sessionStorage`, per project), so it comes back only when ANOTHER member is added (`shouldAskTeamReady`, `lib/tenderSchedule.ts`). (2) `submitToTeam` takes the four schedule values as optional arguments and writes them in the same UPDATE as the status change (through `projectTransition`'s extras), under its own permission. The old button saved the dates first through Edit Project (`projects.edit`), so a person who may start scope review but not edit the project could not even fill the dialog in; and a refused move could leave half of it saved. (3) One server rule, `planTenderSchedule` (`services/gateway/src/lib/tenderSchedule.ts`): a given day wins over the stored one, a missing one falls back to the stored day (the New RFQ form can already hold them), and if either day is missing everywhere the call is refused naming it ("Set the site visit date before starting scope review"); a given day is parsed (real date only) and a time must be HH:MM; a time left out stays as it was and an empty one clears it. It runs BEFORE anything is written, so a refusal leaves the project, its history and its dates untouched. (4) The button's own dialog uses the same pieces: both days required, Confirm held back with a visible reason, Skip removed, one `submitToTeam` call. The tender-bid dialog (submission deadline, key `bid`) is untouched and still has its Skip.
    Decisions and what to know. (a) The permission did NOT broaden: adding a member (`projects.edit`) still does not move the project; only the person who answers Yes needs `projects.bidding.edit`, exactly as for the button. A user with only `projects.edit` sees no question. (b) "Team is ready" is a human answer, not a rule: the question appears after the FIRST member is added (any type), so a commercial-only team can be answered Yes; nothing checks the team's makeup. (c) Not yet is per browser tab, not stored on the project: another person, or a new tab, is asked again when the team page is opened. (d) Projects already in Client Enquiry with a team are asked the next time someone opens their Team tab; nothing was swept. (e) Going back from Scope Review to Client Enquiry still needs an administrator's Admin Override. (f) The Team tab of the user's separate uncommitted "project tabs" rewrite (`TeamTab.tsx`, main checkout only) has to mount `TeamReadyPrompt` the same way when the two meet; the prompt is one self-contained component with its own props, so it is one line there.
    How to spot the class: a phase gate with an optional step in front of it ("Skip") that the business treats as required; a dialog that writes through one mutation (needs permission A) and then transitions through another (needs permission B); an automatic transition requested by a user: ask which event means "done" instead of picking the first one.
    Traps met. (a) My first idea, auto-moving on the first member, would have used the add-member routes' permission to perform the move, broadening it (the user's answer to the question removed the need). (b) The prompt's start guard (`missing.length > 0 || saving`), the status bar's own start guard and `teamCount > 0` are redundant with the disabled Start button and with `teamCount > dismissedAtCount`: three mutations survive on purpose, they are defence in depth. (c) A mutation that left the schedule form open after Not yet survived until a test brought the prompt back (team grew) and asked for the plain question, not the open form. (d) The other-company check in `submitToTeam` was masked by `projectTransition`'s own company check when dates were supplied; only a call with NO dates (where the stored days of another company's project would otherwise be read) tells them apart, so the test calls it bare. (e) Shared `Input` labels are not tied to the box in these tests; the box is found inside the label's own block.
    Tests: `services/gateway/tests/project-submit-to-team.test.ts` (18, real Postgres through the real ApolloServer: the rule alone, the move with the schedule in one call, the log, stored days enough, a given day replaces a stored one, times left alone or cleared, every refusal leaving nothing written, who may (a Bidding viewer, a `projects.edit`-only user and a stranger are refused), another company's project, a second run, a project on hold or cancelled), web `lib/__tests__/tenderSchedule.test.ts`, `components/projects/__tests__/TeamReadyPrompt.test.tsx` (the question, Yes, Not yet, English and Arabic), `ProjectStatusBarStartScope.test.tsx` and `pages/projects/detail/__tests__/projectDetailTeamReadyWiring.test.ts`. Mutation-checked: 12 gateway and 27 web mutations; all killed except the three redundant guards above. Needs the gateway restarted (the mutation gained arguments) and a hard refresh. Not verified in a browser or in Arabic on the real page. Related to #71 (a phase that is a move with side effects), #85 (when one step splits between two people ask for each input of who knows it), #188 (dates travelling with a transition) and #135 (a tab shown in a window: the prompt is inside the Team tab block, so it shows there too).
192. **A title the person has to type that is nearly always the file's own name: start the box from the file, track whether the person has touched it, and never freeze the derived value into state.** The request: in the project module, a document's title should take the file's name. Surveyed every upload in the project module first: Bidding (both file lists and deliverables), Handover certificate files, Execution attachments (`ExecUploadButton`) and the Attachments tab already name a file by its own file name; only two forms made people type a title, **Client Documents** (Upload Client Document, several files at once, title required) and **Preliminary Engineering** (Add Document, one file, title required). Daily Report photos, the invoice attachment and the Planning import carry no title.
    What was built (front end only, no migration). `lib/titleFromFilename.ts`: the name without its LAST extension ("BOQ.v2.final.xlsx" gives "BOQ.v2.final"), trimmed, a name with no extension kept, a name that is only an extension (".gitignore") kept whole so the title is never empty. Both forms keep a `titleTouched` flag next to the form: while it is false the box SHOWS the file's name (`effectiveTitle`, derived on every render, not copied into the form state) and the document is saved under it; the first keystroke sets the flag and from then on the typed text rules, even when it is cleared to type something else. So choosing a different file in Engineering changes the title while it is still the file's name, and never overwrites a typed one. Client Documents with several files: with no typed title every document keeps its OWN file name (the box is empty, not marked required, and says "Each file keeps its own name. Type a title to put in front of every name."); a typed title goes in front of every name as before ("Tender set — Drawing A"). One file: the title is the file's name or what was typed. Opening the form again resets the flag, so an abandoned typed title never leaks into the next document. The upload button follows the same rule as the check (`titleOk`), and a file is still required.
    How to spot the class: a required text box beside a file picker that people fill with the file's name; copying the derived value into state on file selection (`setForm({title: filename})`) loses the difference between "the system filled it" and "the person typed it", so a later file change either overwrites typing or stops following the file. Derive it, and keep one boolean.
    Traps met. (a) The first test run passed 9 of 15 and the six that failed were all "the mutation was not called": my mock keyed mutations by the FIRST definition in the document, which for `UPLOAD_CLIENT_DOCUMENT` is the fragment `ClientDocumentFields` (the #188 trap again): look up the `OperationDefinition`. (b) Two mutations survived the first tests, forgetting to reset the flag when the form is reopened; the tests that "start empty again" never typed anything first. A reset test needs the state to be dirty before the reset. (c) `ClientDocumentsTab` and `EngineeringTab` are now exported for tests (the page has no harness; same as `AttachmentsTab`). (d) `pickFile` builds an `<input type=file>` with `document.createElement` and clicks it; the test spies on `createElement`, takes that input, defines `files` and calls its `onchange`.
    Not done: the revision upload forms have no title box (a revision keeps the document's title); the Edit Document dialogs keep the stored title (nothing to derive); a ZIP or other file's name is used as it is, the app never renames or tidies it ("Site_plan_v3" stays "Site_plan_v3"). Not verified in a browser or in Arabic. Tests: `lib/__tests__/titleFromFilename.test.ts` (7), `pages/projects/detail/__tests__/DocumentTitleFromFile.test.tsx` (17: both forms, English; the rule, saving under the filled title, typing wins, clearing, several files with and without a typed title, a file that is only an extension, the button, resetting); 15 mutations, all killed after the two reset tests were added. Related to #135 (a component exported for tests), #182, #191.
193. **A contract that could be signed but not filed: the commercial team saw the Contract Management tab and had nowhere to attach the contract, and the generic attach paths already answered "yes" for a contract id.** The request: the commercial team can see Contract Management and should be able to attach the contract, "which currently we don't have". Read first: `document_attachments` has allowed the entity type `project_contract` since migration 025 and the project's Attachments tab even has a "Contracts" source for it (`projectFiles.ts`, key `contract_documents`), but nothing on any screen could create such a file, so that source was always empty; `project_contracts.contract_doc_path` is an old unused column. The decisions (the user's, asked): SEVERAL files per contract (the signed contract, amendments, letters), removal for everyone who can attach, a completed or cancelled contract is locked, and the commercial team do hold the global Manage Contracts grant.
What was built (no migration). A **Contract Documents** section on the contract's own tabs (after Revisions) holding `ContractFilesCard`: a drop area / picker (several files at once, any type, up to 50 MB each, each titled by its file name, #192), a list (title, file name, size, who and when in Baghdad time, Download) and Remove behind a confirmation. Server: three dedicated operations, `contractFiles`, `attachContractFile` and `removeContractFile` (`lib/contractFiles.ts` for the rules, resolvers next to the invoice print attachment). Read needs `projects.contracts.view`, attach and remove need `projects.contracts.edit`; the contract must be in the caller's company; **a technical-only team member gets "Contract not found"** even holding the same global grants (`canSeeProjectCommercialFilesGW`, the rule the Attachments tab already uses for contract documents); a malformed id is "not found", never a database error; attach locks the contract row, refuses a contract that is not draft or active ("This contract is completed: its files can no longer be changed"), caps a contract at 100 files and judges the FILE before anything is written (this company's, `uploaded` = confirmed and unused, uploaded by the caller, category attachment, at most 50 MB, a title of at most 200 characters counted as a person sees them); remove finds the file through the contract join in the caller's company and entity type, applies the same lock and writes an `audit_log` row; both write a project activity line (`contract_file_added`, `contract_file_removed`) after the commit; the new file is read back after the commit (#27). The open statuses are an allow-list (#33): `draft` and `active`, and a status added to the CHECK later is closed by default; a test reads the constraint and fails until it is classified.
The hole it also closed. The generic paths checked only the company: `verifyAttachmentEntityOwnershipGW` answered `true` for any unknown type, so for a contract id `attachFile`, `entityAttachments` and `detachFile`, and the REST `POST /files/attach`, `GET /files/attachments` and `DELETE /files/attachments/:id`, let anybody in the company add a file to a contract, LIST the files on it (`entityAttachments` returned them to a user with no contracts grant at all) and delete one. Same family as #82 (invoice) and #162 (messages). Now the ownership check answers false for `project_contract` and the three REST routes refuse the type (list returns `[]`, attach and delete answer 403 naming the tab). Nothing in the app used those paths for contracts.
The page. The Contract Management tab's `isAdmin` is the page-wide `can('projects.edit')`, which a commercial member does not hold, so the tab takes a separate `canEditFiles` from the PROJECT role (`canEdit.contracts`, the capability resolver: commercial and the project manager have `edit`, a technical member `none`). The two can still disagree: the page shows the Attach area from the project role while the server needs the GLOBAL `projects.contracts.edit`; a commercial member without that grant sees the button and is refused with "Requires 'edit' access to 'projects.contracts.edit'" (shown as the message of the toast). The user said the commercial team hold it; if one does not, give them the grant in Settings > Users. The section has no count in its tab (the files are read only when it is open).
Not done: the standalone contract page (`pages/projects/contracts/ContractDetail.tsx`) has no files section; there is no category or type on a file (contract, amendment, letter: it is the title); a file cannot be renamed after it is attached (remove and attach again); a completed contract's files can still be downloaded but not changed (an administrator would use SQL). Merge note: the History tab of the separate uncommitted project-tabs work maps every activity event name (`projectHistory.test.ts` fails for an unmapped one): add `contract_file_added` and `contract_file_removed` there when the two meet. Needs the gateway restarted and a hard refresh; no migration.
Traps met. (a) `UPLOAD_CLIENT_DOCUMENT`-style documents start with a fragment, and a mock that keys mutations by `definitions[0]` keys the FRAGMENT: use the `OperationDefinition` (also #188, #192). (b) `entityAttachments` answers an empty list, not an error, for an entity it refuses, so the test asserts the empty list WHILE a file is on the contract (without the fix it returned the file to a user with no grants). (c) `document_attachments` has a unique key on (file, entity type, entity id): a cap test cannot attach the same file 100 times, it needs 100 files. (d) Mutation-checked: 24 on the gateway and 21 on the web, all killed except one equivalent (the entity-type filter in remove: its join to `project_contracts` already scopes the id) and, after two tests were added, none left; the first run left four survivors that each named a weak assertion (the activity event name, the Download link vs an anchor with no address, Escape on the question while idle, the card not being renewed per contract).
Tests: `services/gateway/tests/contract-files.test.ts` (29, real Postgres through the real ApolloServer: the rules alone, attach and list, several files and their order, every refusal leaving the file unused and nothing written, who may, the commercial rule, another company's contract and file, a closed contract, the 100 cap, remove and its refusals, the generic paths), `contract-files-rest.test.ts` (4, the three REST routes through supertest), web `components/projects/__tests__/ContractFilesCard.test.tsx` (26), `lib/__tests__/contractFiles.test.ts` (pins the open statuses and the size limit to the server file), `pages/projects/detail/__tests__/ContractManagementTabFiles.test.tsx` (7) and `projectDetailContractFilesWiring.test.ts`. Related to #20, #33, #48, #82, #162, #163, #192.
194. **A history line that lists what was SENT is not a history of what CHANGED.** "History tab in projects is not updating if an edit is made to the RFQ, it is not tracking which field was updated." The log did exist: `updateProject` wrote one `field_update` line, `Updated: <names>`, but the names were those of every non-empty field in the request, and the RFQ edit form sends ALL of its fields on every save (`ProjectForm.tsx`), so changing the location read "Updated: name, project type, client name, location, receiving date, submission date, ..." with no values at all; the project manager, cost center, currencies and client contact person had no label and were never named; the Bid pricing panel and the planned-dates editor logged names only. Nothing had been fixed before: the History tab was only ever pointed at the right table.
Fix (no migration, logging only): `lib/projectChangeLog.ts` compares the row BEFORE the save with the row AFTER it and writes one `field_update` line per field whose value really differs, `Updated location: Erbil → Duhok` (the user chose one line per field over one line per save). Old and new values are shown the way people read them: dates as the day, times without seconds, money with the row's own currency (`45,100 USD`), the tax as yes / no, its scenario in words and its rate as a percent, a manager, client, client contact and cost center by NAME (looked up only for the ids that differ), a cleared value as `(empty)`, long text cut at 80 characters. Null, empty and spaces are the same value; money, dates, times and bools are compared by what they are, not by how the driver prints them (`'100.00'` against `'100.0000'`, a `Date` against `'2026-12-01'`, `'t'` against `true`), or every save would invent changes. A save that changes nothing writes nothing. The form's one Currency box sets the bid price currency and the budget currency together and is logged once. The same helper serves `updateProject`, `setProjectBidPricing` (limited to its five columns) and `setProjectPlannedDates` (its two), so the three cannot drift. The **Internal Cost Estimate** is commercial and hidden from technical-only members while the History tab is open to everyone who can see the project (the user's decision): its line says `Updated internal cost estimate` and never a figure, old or new. A failing log write never fails the edit.
Not done: entries written before this cannot be rebuilt (the old values were never stored); other places that edit a project row (the award step's planned dates, Direct Supply creation, the lifecycle buttons) still log what they logged. The History tab itself needed no change (it already shows `field_update` lines; its filter and wording are the separate project-tabs work). Edit by the project form of a client picked from the shared list logs the client name text change AND the client link (two lines, both true).
How to spot the class: a log or audit line built from the KEYS of the request instead of a comparison with the stored row; a form that sends every field on every save; an activity text with names and no values. Traps met: (a) three older assertions pinned the old text (`Updated bid pricing: bid price, internal cost estimate`, `Updated: start date, end date`) and one of them relied on a save that changed nothing being logged: rewritten, not patched; (b) a column that holds a default (`wht_rate` 0, `budget_amount` 0) is not empty, so the first set reads `0% → 3%` and `0 IQD → 250,000 IQD`, not `(empty)`; (c) my test project used a project type the CHECK does not allow (`standard`): every test failed in `beforeEach`, which is why the first run said 25 of 25 failed; read the first error, not the count.
Tests: `services/gateway/tests/project-change-log.test.ts` (28, real Postgres through the real ApolloServer: the comparison alone, a whole-form save with one field changed logging one line, nothing changed logging nothing, several fields in the form's order, names for manager, cost center, client and contact, currency once, budget with currency, a partial save, a refused save, the three edit paths); `project-bid-pricing.test.ts` (three assertions updated). 18 mutations, all killed after four tests were added (rate rounding, dates / bools held in another form, the client name lookup). Needs the gateway restarted. Related to #36 (a history that keeps only counts), #134 and #182 (the History tab).

195. **A setting that lived on the wrong record: retention moved from the contract to each invoice, and two code paths that
    totalled the same invoice differently.** The user: "remove retention from contract management and add it to invoice".
    Before building, production (read-only, 2026-12-21) said the contract's retention had never done anything for an invoice made
    in the web: `createProjectInvoice` always saved `retention_amount` 0 whatever the contract held, 34 invoices existed and none
    had a retention, a withholding tax or a discount, 17 draft contracts showed 10% (the form's default, never used) and 18 showed 0,
    and every company already had the `retention_receivable` posting account (the worker posts Dr receivable net, Dr retention
    receivable, Cr revenue gross when `retention_amount` is above 0). So nothing had to be migrated.
    Decisions (the user's, asked with these numbers): a new invoice starts at **0%**; retention reduces the amount payable now
    (net = amount after discount - retention); the withholding tax stays on the amount after the discount and BEFORE retention; the
    17 draft contracts' hidden 10% is left alone.
    Design (migration 360): `project_invoices.retention_pct NUMERIC(5,4) NOT NULL DEFAULT 0`, CHECK 0 to 1, a FRACTION (0.1 = 10%), a
    percent may have at most two decimals. One function, `computeInvoiceTotals` (`services/gateway/src/lib/invoiceTotals.ts`), works
    out discount, retention, net and WHT for BOTH creating and editing, and `parseRetentionPct` judges the figure before a document
    number is taken. The contract keeps its column (forward-only) but nothing reads or writes it for billing: create writes 0, update
    and revise leave it, the web stops asking for it, and an old browser tab that still sends `retentionPct` is tolerated and ignored.
    The wizard has a Retention % box (default 0) and shows the amount held back before Net Payable; the invoice page's Edit has the
    same box and sends it only when it changed; the totals card names the percentage with up to two decimals. The PRINTED invoice and the QR page show no retention and no WHT row at all (visible in the system only, the user's rule), and their total is net payable plus retention (`printedInvoiceTotal`): hiding the row alone would have printed a total below the lines with nothing to explain it.
    Things this turned up:
    (a) *Two paths, two answers (#23).* Creating saved net = gross - discount; editing recalculated net = gross - retention - WHT, ignored
    the discount and never refreshed `wht_amount`. No production invoice had a discount, tax or retention, so none had diverged; the
    shared function ends it. The update's returned object also lacked `discountPct` / `discountAmount` (non-null GraphQL fields), which
    a test found.
    (b) *A duplicate column name in a SELECT lets the wrong table win.* The invoice readers selected `pi.*` and also `pc.retention_pct`;
    `pg` keeps the LAST column of a name, so the CONTRACT's value would have overridden the invoice's. Removed from the `projectInvoice`
    query, the `updateProjectInvoice` re-fetch, the public `/verify/invoice/:token` route and the worker's invoice PDF job
    (`fetchInvoiceData`). When a column moves to another table, grep every `pc.<column>` next to a `pi.*`.
    (c) *The REST invoice-from-sources route* (projects service) took the retention from the contract; it now takes `retention_pct` from
    the request (a fraction 0 to 1, default 0, anything else 409 `INVALID_RETENTION`) and stores it.
    (d) *Float noise in the percent.* `0.07 / 100` is 0.0007000000000000001; the web turns the typed percent into a fraction with
    `Math.round(v * 100) / 10000` (`lib/invoiceRetention.ts`), and the server compares on the same grid.
    Not done: releasing retention (the Retention module in Finance) is untouched; the 17 draft contracts keep their hidden 10% (it does
    nothing); no per-contract default retention that prefills invoices (not asked: default is 0). Needs migration 360 on dev AND test
    (#11), gateway, projects and worker restarted, and a hard refresh. Not verified in a browser or in Arabic on the real pages.
    Tests: `services/gateway/tests/invoice-retention.test.ts` (22, real Postgres through the real ApolloServer and the public route:
    the rule alone, create, update, the contract ignoring retention, a revision snapshot keeping the stored value; 12 of 12 mutations
    killed after one test was added), `services/projects/tests/invoicing.test.ts` (3 REST mutations killed), web
    `InvoiceBuilderRetention.test.tsx` (9), `InvoiceDetailRetention.test.tsx` (7), `invoiceRetention.test.ts`, the printed percent in
    `invoiceHtml.test.ts`, `ContractManagementTab.test.tsx` (no retention on the card or its forms) and
    `contractDetailRetentionWiring.test.ts` (19 web mutations, 17 killed at first and the 2 survivors each got a test: the wizard's reset
    and float drift). Related to #6 (a total with several writers), #23, #30, #55.

196. **Billing the retention later: a held amount needs its own invoice, and billing it must not book the revenue twice.** The user:
    "the invoice retention to be issued after project closes, due date of retention". After #195 retention was only a number on each
    invoice; nothing ever billed it. Decisions (the user's, with options): the retention is billed on a **retention invoice**; its due
    date is **per contract, a number of days after the project closes**, counted automatically; Finance may issue it **any time** (the
    date is a reminder, not a gate); the original invoices keep printing without retention.
    Design (migration 361): `project_contracts.retention_due_days` (0 to 3650, NULL none); `project_invoices.is_retention_invoice`;
    `project_invoices.retention_billed_invoice_id` on a SOURCE invoice (the retention invoice that billed it; ON DELETE SET NULL). The
    due date is worked out on every read in SQL, in Baghdad's calendar: the day the project closed (`projects.completed_at`, only while
    the project is `completed`) plus the days; never stored, so a contract whose days change moves its date. Held = the retention of
    an ISSUED invoice (issued, partial, paid), not itself a retention invoice, not yet billed. `createRetentionInvoices(contractId)`
    (`projects.invoices.edit`) locks the contract row and the held invoices, makes ONE DRAFT invoice per currency (a line per source
    invoice: number, date, amount; fixed lump sum; no discount or retention; the withholding tax copied only when every source agrees;
    the bank account and payment type of the latest source; due after the company's payment terms), marks the sources in the same
    transaction (and refuses if it cannot mark every one), and writes a plain-SQL audit row (#48). Voiding the retention invoice (GraphQL)
    or cancelling it (REST) frees what it billed in the same statement. `contractRetention` (`projects.invoices.view`) feeds a
    Retention section on the contract tab (held per currency, due date with Due / Not due yet, billed list, the button behind a
    confirmation). The invoice page shows "Retention due <date>" on a source invoice, "Retention billed on <number>" once billed, and
    "Retention invoice" on the bill itself. Never printed.
    Things worth keeping:
    (a) *A retention invoice must NOT book revenue again (found by reading the worker, not by a test).* The invoice that held the
    retention posts Dr AR (net), Dr Retention Receivable (retention), Cr Revenue (gross). A retention invoice posted like any other
    (Dr AR, Cr Revenue) would count the revenue twice and leave Retention Receivable open for ever. `createInvoiceJournal` now reads
    `is_retention_invoice` and, for a retention invoice, posts Dr AR / Cr Retention Receivable with no revenue line and no project tag
    (the revenue was booked, and tagged, when the retention was held); it needs the `retention_receivable` posting account and refuses
    without it. This went beyond what I proposed ("I will not touch the posting", item 7) because leaving it would have been wrong
    accounting; the journals are drafts Finance posts. Across the two invoices Retention Receivable nets to zero and revenue is once.
    (b) *Found, NOT changed: an invoice with a DISCOUNT posts an unbalanced journal.* The worker credits Revenue with `gross_total` and
    debits AR `net_payable` plus retention; with a discount those differ by the discount (no production invoice has one yet).
    Decide what a discount posts as (a contra-revenue line, or credit revenue net) before the first discounted invoice is issued.
    (c) *A schema edit anchored on neighbouring text can land in the wrong type.* My first schema patch anchored on `uom: String
    unitCost: Float }` and put the five new invoice fields into `InvoiceLineEditInput`; the schema still built, and the test that
    queried them failed with "Cannot query field". Anchor on the type's own last field and read the result.
    (d) *Two guards that each cover the other are not tested alone.* The contract lock and the invoice row lock both stop a double
    billing, so removing either one survives; removing both fails the race test. The "marked every source" check behind them is a third
    redundant guard. Say so, test the combination.
    (e) *The state of the project is not a gate here.* Because the user chose "any time", the button does not look at the project's
    status or the due date. A draft retention invoice made before the project closes is an unpaid invoice and blocks Close Project
    until it is paid or voided (the closeout rule counts every invoice that is not paid, cancelled or void).
    Not done: the contract's old hidden retention % on 17 draft contracts is untouched; the retention invoice has no discount or
    retention of its own and its withholding tax can only be changed by creating it right (the edit screen does not change WHT); one
    button bills everything held, there is no pick-and-choose per invoice; nothing reminds anyone when the date passes (it is shown on
    the Retention section only); not looked at in a browser, in Arabic on the real page or on a phone.
    Tests: `services/gateway/tests/retention-invoice.test.ts` (37, real Postgres through the real schema: the rules, the days on the
    contract, what is held per status and currency, the due date incl. Baghdad's calendar, billing once and per currency, the race, void
    freeing, WHT / bank copy, audit, who may, another company), `services/worker/tests/retention-invoice-journal.test.ts` (5),
    web `ContractRetentionCard.test.tsx` (17), `ContractManagementTabRetention.test.tsx`, `projectDetailRetentionWiring.test.ts`,
    `InvoiceDetailRetention.test.tsx`, `retentionDays.test.ts`. Mutation-checked: 26 gateway (24 killed; 3 are the redundant locks and
    the mark check, killed together), 20 web (the survivors were a missing "cannot be dismissed while creating" test and a retention
    invoice fixture with no retention amount, both fixed), 3 worker, all killed. Needs migration 361 on dev AND test (#11), then
    gateway, projects, worker restarted. Related to #6, #23, #84, #195.

197. **Skipping a review is an action of its own, for the people who approve, with a reason.** The user: "in Preliminary Engineering add
    a bypass to the review and approve on documents"; asked who may use it, "anyone who can approve". An engineering document walks an
    internal track, draft, under check, under approval, ready to issue, and then goes to the client (`performDocWorkflowAction`,
    `projects.engineering.edit` for the early steps and `projects.engineering.approve` for Approve for Issue, Issue and the client's
    response). Reading it first showed the track was already half skippable: Send for Approval is valid from `draft`, so the internal check was
    already optional, and only the approval step could not be jumped. Design, no migration: one more action, `bypass_to_ready`, valid
    from draft, preliminary, under_check and under_approval to `ready_to_issue`, gated by the APPROVE key exactly like
    `approve_for_issue` (an editor is refused; an administrator and an approver pass). Three rules: (a) *a reason is required*, trimmed,
    at most 500 characters, judged before anything is read or written, and stored on the document's activity row as "Review
    bypassed: <reason>" with who did it and the from and to status; the web box is marked required, limited to 500 and holds Confirm back
    (the server refuses without it as well); (b) *it only skips what comes BEFORE the approval*: from ready_to_issue, an issued state
    (IFA, IFR, IFC, IFI), AFC, as_built or cancelled it is refused, so it cannot rewrite a document that has already gone out; (c) *the
    author is told, and told it was skipped*: the existing "approved for issue" notice with the reason in its text, and the checker's and
    approver's reminders are resolved like a normal approval. The button is "Approve now (skip review)" on the three early statuses,
    shown only to someone holding the approve right; the ordinary Approve for Issue and Send for Approval are unchanged. Traps: the
    web mutation's operation name is `PerformDocWorkflowAction`, not the constant's name (a mock keyed on the wrong name sees 0 calls);
    the required-reason rule is on `args.notes`, which the notifier also reads, so it is rewritten to carry the "Review bypassed:" prefix
    after the check. Mutation-checked: 9 server (7 first, one pattern did not match and was covered by the author notice test) and 6 web
    mutations, all killed after a max-length test was added. Tests: `services/gateway/tests/eng-doc-bypass-review.test.ts` (12, real
    Postgres through the real schema), `apps/web/.../EngineeringBypassReview.test.tsx` (8, renders the real tab). Not verified in a
    browser or in Arabic on the real page. Related to #112 and #115 (a rule on who may skip or change an approval step) and #24.
198. **A port that nginx owned only by luck, and a monitor that hid its own alarm behind a name.** 2026-12-15, 06:11 UTC: the
    ERP site was down for about five minutes ("erp is showing offline but Sentinel is working fine"). Two separate faults.
    (a) *nginx could not bind 443 because `tailscale serve` held it.* Ubuntu's unattended upgrade (nginx 1.28.3-2ubuntu1.14 to
    .16 at 06:11:32) stopped and started nginx, and the start failed with `bind() to 0.0.0.0:443 failed (98: Address already in
    use)`, five times, then `Failed`; nothing restarts a failed nginx by itself, so the site stayed down. The holder was
    `tailscaled` (`ss -ltnp` showed `100.111.240.63%tailscale0:443`): on 2026-12-08 the Sentinel console was published with
    `tailscale serve` on https:443, and a listener on the same port conflicts with nginx's wildcard `0.0.0.0:443` whenever nginx
    has to bind AFTER it (the same Linux rule as #169: a wildcard bind fails while a specific-address listener exists). nginx had
    survived earlier restarts (9 Dec) because it won the race for the port; the upgrade restart lost it. Fix: `tailscale serve
    --https=443 off`, then `systemctl start nginx` (the https name `fnc-vps.tail78a701.ts.net` of Sentinel stops working; the
    plain TCP forward on 100.111.240.63:8080 stays). Lesson: a second program that publishes a port on this host must not use
    80 or 443 (use 8443 or another), and "it ran for days" proves nothing about a port it may not be able to take back. How to
    spot it: `systemctl is-active nginx` says `failed`, `ss -ltnp | grep :443` lists something that is not nginx, `journalctl -u
    nginx` shows `Address already in use`; after any package upgrade that touches nginx, check the site answers.
    (b) *Sentinel saw the outage and said nothing.* Its probe history held four failed HTTP and four failed TLS checks for `erp`
    (06:12 to 06:15), and no alert, because the same name `erp` was used for the HTTP, TLS and DNS probes and `probe_state` has
    `name` as its only primary key: each round the three probes upsert the SAME row, the DNS probe (always up) writes last and
    sets `consecutive_failures = 0`, so the row read "ok" while the history said "down". A name is not unique per kind in
    `PROBES_*`; the config (`erp=...` three times) looked natural and the schema allowed it. Fix to make (not yet made when this
    was written): different names per kind in `/etc/fnc-sentinel/sentinel.env`, and refuse a name repeated across kinds when the
    config is loaded (or key the state by name AND kind). How to spot it: a probe whose latest state is ok while its
    `probe_results` rows for the same name show `ok = false` in another kind. Related to #169, #168.
199. **A history tab is only as full as what its writers recorded, and the earlier fix (#185) made it load without asking what it showed.** The
    user, with a screenshot of an invoice's Activity tab: "not showing the full details, I thought we fixed this". #185 had fixed a tab
    that read a route nobody built (always empty); after it the tab loaded, and showed two entries, each reading "Update" and
    "status: approved". Read-only checks on production (22 Dec 2026) said why, and it was four separate things:
    (a) *Most actions never wrote a history row.* `audit_log` held, for invoices: 36 bare status moves (`{status}` only), 35 print-attachment
    rows, 22 rejections, 1 data fix, and 0 `CREATE` rows for the 35 invoices (the only writer, the REST create, is not what the web uses).
    The gateway mutations that create, EDIT, pay, VOID, set the bank account or set the payment type, and the REST submit-for-review,
    wrote nothing, so none of it could ever show. (b) *What was written was thin:* approve / issue / cancel store only the new status.
    (c) *The page printed the database's words:* the action name ("Update") and the first three stored keys. (d) *Payments live in their
    own table* (`project_invoice_payments`, with who and when) and the tab read only `table_name = 'project_invoices'`, so two real
    payments were invisible. How to spot it: for a tab that lists "history", list every mutation that changes the record and ask which
    of them writes a row; count `audit_log` rows per action and per stored key for the table; compare the number of records with a
    `CREATE` row against the number of records.
    Fix (migration-free): one gateway query, `invoiceActivity(invoiceId)` (`lib/invoiceActivity.ts`), builds the history from four
    sources and sends KINDS plus plain data, never sentences; the page words them in the viewer's language
    (`components/projects/InvoiceActivity.tsx`, `proj.invActivity.*` in both locale files, Baghdad time through `formatDateTime`, #155):
    1. the invoice's own columns ("created" and who: so every old invoice has it; the audit `CREATE` row of a retention invoice only adds
       the invoices it billed and is NOT a second entry);
    2. its payments table (every payment ever recorded, with who, date, method, reference, notes);
    3. the audit rows filed for it (status moves, rejections with their reason and counts, void with its reason, print attachment, and the new
       actions below);
    4. rows about OTHER records that belong to it: a fixed flag on a line (`project_invoice_lines`, keyed by the line id) and on a header
       field (`project_invoice_header_flags` has NO id of its own: its audit row is filed under the INVOICE id with the field name in the
       values; my first version joined on a column that does not exist and was caught by reading the migration), and the retention invoice
       that billed this invoice (found by `new_values -> 'source_invoices' @> to_jsonb(<this id>)`).
    A fact that exists in two places is shown once: "issued" and "rejected" come from the audit row and fall back to the invoice's columns
    only when the audit has none (invoices handled before those rows were written); a row the tab cannot word is kept as `other` under
    its action name, never dropped (a history that hides what it cannot word is how this tab was empty).
    Going forward the writers record what happened, in the same transaction as the change with plain SQL (`logAudit` swallows its errors
    and a failed statement would turn COMMIT into a silent ROLLBACK, #48): `updateProjectInvoice` writes `INVOICE_EDITED` with a
    before / after SUMMARY (`lib/invoiceChangeSummary.ts`: header fields that changed with both values, totals that moved, lines added /
    removed / changed matched by id, lists capped at 20 with an overflow count, descriptions cut at 80 characters; the invoice row is read
    `FOR UPDATE` at the start so two edits at once each compare with what the other left); a save that changes nothing writes nothing (a
    rounding speck under 0.00005 is not a change). `voidProjectInvoice` writes the old status and the reason; `setInvoiceBankAccount`
    (`INVOICE_BANK_ACCOUNT`, the account's NAME kept in the row so the history survives a rename) and `setInvoicePaymentType` write only when
    the value really changes; the REST `submit-for-review` writes `{draft} -> {review}` inside its transaction. The action names are one
    constant (`INVOICE_AUDIT_ACTIONS`) used by the writers and the reader, and a web test reads the gateway's kind list and fails when a
    kind is added there and not worded here (#30). Payments are NOT audited a second time (the table is the record, so a second row would
    show every payment twice).
    NOT recoverable: edits, bank-account and payment-type changes made BEFORE this change left no trace, and cannot be rebuilt; they start
    showing from now. Not done: the REST approve / issue / cancel rows still store only the status (the invoice's `issued_by` / `issued_at`
    columns cover issuing for old rows); the Employee and rental-maintenance Activity tabs still read `auditTrail` for tables nothing writes
    for (empty, by the #185 design); the shared `Timeline` component still prints the device's local time (#155).
    Traps met. (1) A mutation run found three survivors that named missing tests: another company's audit rows about the invoice's lines
    and header fields (the first tests only planted another company's rows for the invoice itself), and the tie-break for entries made at
    the same instant (two rows with one `created_at` are the normal case for one transaction, and the order must not depend on the
    database). One survivor is equivalent and left: the company join on the payments query, because a payment is read by its invoice id
    and that invoice was already confirmed to be the caller's. (2) PowerShell's `>` writes UTF-16: a patch file made with it made
    `git apply` reject nearly every hunk (use `git diff --output=file`), and `[string].Split(string)` in Windows PowerShell 5.1 splits on
    CHARACTERS, so an occurrence counter built on it returned nonsense. (3) `graphql/projects.ts` starts with a byte-order mark, so
    `grep "^import"` finds nothing in it. (4) jsdom reads a hex colour back as `rgb(...)`: compare through the same normalisation.
    Tests: `services/gateway/tests/invoice-activity.test.ts` (36, real Postgres through the real ApolloServer: the rules alone, every
    mutation's history row and the no-row cases, nothing shown twice, other companies, ordering, access), `services/projects/tests/
    invoice-submit-history.test.ts` (3), web `InvoiceActivity.test.tsx` (24, English and Arabic), `lib/__tests__/invoiceActivity.test.ts`
    and the rewritten Activity case in `InvoiceDetail.test.tsx`. Mutation-checked: 42 on the gateway and projects code (41 killed, three of
    them only after tests were added for what they showed missing, and one equivalent) and 27 on the web component, rules and page wiring, all
    killed (three first read "not a result": a pattern with non-ASCII arrows, which Windows PowerShell 5.1 reads in the wrong encoding when the
    list is a JSON file without a byte-order mark, and a wrongly indented one; they were redone with correct patterns, never counted as kills). Needs the gateway
    and the projects service restarted, and a hard refresh. Not verified in a browser or in Arabic on a real invoice. Related to #185 (the
    first fix of this tab), #48 (an audit row inside the transaction), #155 (Baghdad time), #195 and #196 (retention).

200. **A creator filled in with "the first row of users": the journal showed a stranger.** NY-INV-2026-0013 (Nishtimani Yakam) was
    made by Bashar Kiryo on 13 Dec and issued by him on 20 Dec, but Journal Entries showed "Created By: Haya Mazin" for its journal
    and for its payment journal (PAY-a27fdbe8); two older invoices' journals (NY-INV-2026-0011 and 0012, 11 Nov) showed Sadeer
    Babaka although Diana issued them. None of them had done anything. The journals of an invoice, a payment, a vendor bill, a vendor
    payment, a rental invoice and a payroll run are made by the WORKER from an outbox event, which has no signed-in user, and
    `journal_entries.created_by` is NOT NULL, so seven places in `services/worker` took `SELECT id FROM users LIMIT 1`: whichever row
    the database returned first, in any company. It is not even stable (Postgres returns rows in physical order, and a login that
    updates a user's row moves it), which is why the same company showed Sadeer in November and Haya in December. Nothing errored and
    no amount was wrong, so nothing noticed until someone read the Created By line next to a different invoice creator. Found while
    answering "why is it showing another person" on the page fixed in #187. How to spot it: a column that records "who" and is filled by
    a background job; grep the worker for `FROM users` with no `WHERE`, `LIMIT 1` or a hard-coded email; compare a journal's creator with
    the creator of its source document (`journal_entries.source_id`), and look for the SAME name across unrelated documents.
    Fix (migration 362, `packages/db/src/journalCreator.ts`): the creator is the person whose action caused the journal, read by
    the worker from the source row so no event format had to change at the moment of deploy: project invoice, `issued_by` then
    `created_by`; vendor bill, `approved_by` then `created_by`; vendor payment, the payment's `created_by`; payroll run, `approved_by`,
    `processed_by`, `created_by`; invoice payment, the payment's `created_by` (the projects service now sends `payment_id`, and an event
    queued before that is matched by invoice, amount and date, newest first); rental invoice, `actor_id` sent by the rental route. A job with
    nobody behind it (the monthly depreciation run, the scheduled rental billing) names the built-in **System** user
    (`SYSTEM_USER_ID`, id `...f001`, "Automatic System", inactive, no password anyone can match, no role in any company, hidden from the
    admin user list and its total). One function, `resolveJournalCreator(candidates)`, returns the first candidate that is a real user, in
    order, and System when none is, so a deleted user can never make the foreign key refuse a journal. Rules kept: (a) the worker reads
    the actor from the database, not only from the event, so an event queued before the deploy is still attributed correctly; (b) a new
    background producer must call the helper, never pick a user itself (a test fails for any `FROM users LIMIT 1` in `src/jobs`); (c) a
    scheduled job is "System", never "the owner of the thing it touched" (an asset's creator did not depreciate it).
    Production data (2026-12-22, after a manual `pg_dump`, a rehearsal that rolled back, one guarded transaction and a fresh-connection
    check): the four affected journals (three invoice journals and one payment journal, the only ones the worker had made) now show the person
    who issued the invoice or recorded the payment, only `created_by` changed (amounts, accounts, status and `posted_by` untouched), one
    `audit_log` row each (`correct_journal_creator`, old and new id). The other worker-made types (vendor bill, vendor payment, rental,
    payroll, depreciation) had no journals on production, so nothing else needed correcting. Not done, on purpose: `posted_by` and the
    audit trail's "who" of the original UPDATEs were never wrong; the Journal Entries page still shows `created_by` as it always did.
    Also worth knowing: this worktree resolves `@fnc-erp/db` to the main checkout's built copy, so a new export is invisible to its tests
    until aliased to the source (a temporary vitest config / tsconfig `paths`, deleted before the commit). A test of "who" needs two users
    (a maker and a finisher) and a guard against the pick "happening to be right": with one user in the database the old query also passes.
    Tests: `services/worker/tests/journal-creator.test.ts` (18, real Postgres: the helper and the migration, and each producer's creator
    with its fallback, including an event with no payment id and a scheduled job) and `services/gateway/tests/users-list-system-user.test.ts`
    (3); mutation-checked, every safeguard undone in turn (each source column and its order, the payment-id and fallback matching, the
    helper's existence check, order and empty case, the depreciation line). Needs migration 362 on dev AND test, the worker, projects,
    rental and gateway restarted (#9, #19). Related to #14 (a test that cannot see the bug unless the data has two people), #48 and #187.

201. **A quote written into the product's own Cost makes every reader of that Cost believe the stock is worth the quote.**
    "The store price changes to the market price while the PO is not approved or bought yet", for stock-covered lines. Both
    market-pricing mutations (`submitRequisitionMarketPricing`, and the whole-flow `submitPOMarketPricing`) called
    `recordProductCostChange` for every priced line, so the vendor's QUOTE became `products.standard_cost` the moment market
    pricing was submitted, before anything was approved, ordered or received. Two readers copy that Cost as if it were what the
    stock costs: the inventory check (`confirmRequisitionInventoryCheck` copies it into `po_lines.store_price`) and the
    "Inventory cost" column (live until approval, frozen only at approval, #152). NF-REQ-2026-0292 line 4: product Cost 1.00 USD,
    quoted 1.50, the approver sent it back to the inventory check, the keeper covered all 6 units from stock, and the second
    confirm copied 1.50 as the store price, so store, market and verified price all read 1.50 while the shelf was valued at 1.00.
    The design came from `ae60b613` ("cache the market price so the next store pricing can auto-fill") and `5b2a6ac1` (one Cost per
    product): a quote is the wrong thing to cache as a cost. It had been "fixed" before in pieces (the tolerance gate `e518861d`
    parks a LARGE jump, #152 freezes the column after approval) but the write itself was never removed, so any quote inside the
    tolerance, and every quote before approval, still moved the Cost.
    Production, read-only, 2026-12-23: market pricing had changed 105 products' Cost 159 times in the last 30 days; 137 products
    (Factory 131, Al Watanyia 4, Yakam 2) have a CURRENT Cost whose latest history row is a market-pricing quote, 120 of them hold stock,
    and 14 open requisition stock lines carry a store price copied from such a Cost. Of the 137, 93 have no real cost event logged at all
    (the Cost is only ever a quote), 36 differ from the last real cost event (receipt, adjustment, correction, manual edit).
    Fix: market pricing keeps the quote on the LINE (`market_price`, `unit_price`, `total_price`, `currency_code`) and no longer
    touches `products.standard_cost`, `cost_currency` or `product_cost_history` (both the requisition and the PO path). The product
    Cost now changes only on a real event: a Store In receipt, a stock adjustment, a cost correction, a catalog link or a manual
    edit. Consequence to know: the next requisition's store price comes from the last real cost, not the last quote; a product
    that was never received or adjusted has no cost (store price 0 until one is set). The old rows stay in the history and keep their
    labels in Cost History and Cost Approvals.
    NOT done: the 137 products whose Cost is a quote are not changed by this fix. Which of them to restore (to the last real event,
    or leave) is a data decision, since 93 have nothing to restore to. How to spot the class: a "cache the last X so the next form can
    pre-fill it" that writes into a column other screens treat as a fact; grep every `recordProductCostChange(` sourceType and ask
    "has this actually been paid or received?". Related to #43, #56, #67, #96, #111, #152.
    Tests: `services/gateway/tests/requisition-pricing.test.ts` (the NF-REQ-2026-0292 sequence end to end: Cost 1.00 USD, quote 1.50,
    back to inventory check, covered from stock, store price stays 1.00 USD; and no history row), `price-verification-organizer.test.ts`
    (the PO path). Mutation-checked: the old write put back into each path fails exactly the tests above, files restored byte-identical.

202. **Making a field required removed the way out, and the person who needed it had no dates to give: Skip is back.**
    Playbook #191 (commit `99f0994f`, 21 Dec 2026) made the tender schedule (site visit date and question deadline date)
    REQUIRED to start Scope Review, took the **Skip** button out of the Start Scope Review dialog and made the server refuse the
    move naming a missing day. On 24 Dec a user opened NY-RFQ-2026-0100 (Client Enquiry), pressed Start Scope Review, found two
    empty date boxes, read "The site visit date and the question deadline date are required" as an error and asked "we used to
    have a skip option, did we remove it?". They did not have the dates yet and wanted the project to move. The user's decision
    (2026-12-24): bring Skip back. Both days, and both times, are OPTIONAL again, on BOTH ways in.
    What changed (no migration). Server: `planTenderSchedule` no longer throws for a missing day; its plan holds only the days
    that are given or already stored, so a missing day is simply not written (the other date and the times behave as before: a time
    left out stays, an empty one clears it, a given day or time is still validated and a bad one still refuses the move before
    anything is written). Web: the Start Scope Review dialog (`ProjectStatusBar`) lost its `*` marks, the `required` attributes and
    the red reminder, Confirm is always ready, and **Skip** sits between Confirm and Cancel (the same button the award dialog has);
    the Team tab's "is the team ready?" prompt (`TeamReadyPrompt`) got the same: no required marks, Start always ready, a Skip.
    Skip starts Scope Review with the project id alone and discards anything typed in the boxes; Confirm sends only what was typed
    (`tenderScheduleVariables` leaves an empty box out). `tenderScheduleMissing`, its type and the `scheduleRequired` text (en, ar)
    were removed with their last users.
    How to spot the class: a gate that was made mandatory to get data, with no answer for "I do not have it yet"; a validation
    message the person reads as a fault (a plain sentence under empty boxes looks like an error); two screens (here the button's
    dialog and the Team tab prompt) and the server all carrying the same rule, so a reversal has to touch all of them. The user
    did not know the dialog was a required step: when a step blocks, say what to do and what Skip would mean.
    Not changed: the tender-bid dialog's own Skip and the award dialog's Skip never went away. Nothing downstream was found that
    needs the two dates (the columns were nullable all along); a project started without them simply shows no site visit or
    question deadline until someone edits the project.
    Tests: `services/gateway/tests/project-submit-to-team.test.ts` (real Postgres through the real schema: the rule alone, Skip
    with no days anywhere, one day only, every other case unchanged), web `ProjectStatusBarStartScope.test.tsx`,
    `TeamReadyPrompt.test.tsx`, `lib/__tests__/tenderSchedule.test.ts`. Mutation-checked: 7 (each Skip still sending the typed
    schedule, the Team-tab Skip, the empty day sent, the trim, each day required again on the server), all killed. Not verified in
    a browser or in Arabic on the real page. Related to #191, #190, #139.

203. **The last nine project tabs moved into the shared frame in one pass: what the pass changed for every tab, and the traps that only showed when the whole suite ran.**
    Tabs 8 to 16 of the Projects page redesign (after Overview #132, Procurement #133, Execution #134, Contract Management #136, Cost Control #137, Variation Orders #138, Bidding #139): Client Documents, Preliminary Engineering, Planning & Detailed Engineering (#204), Handover, Risk Register, Meetings (#205), Attachments, Team, History (#206). The user saw one clickable mockup of all nine (scratchpad `projects-remaining-tabs-mockup.html`, sample data) and said "build all nine tabs, keep the open gates as they are". Front end only: no backend, migration, GraphQL or permission change. Built by three agents one after the other in the same checkout (the tabs were split by who owns which part of `ProjectDetail.tsx`), `ProjectDetail.tsx` went from 35,296 to 30,634 lines because each tab body moved into a component exported for render tests, about 58 new files (libs with the rules, components in `components/projects/`, tests), 280 locale lines in each language.
    Rules applied to all nine, as in #133 to #139: header with the title, ONE main action behind the gate the tab already had, and four figures; sections as tabs with counts; compact rows that open on a click with ONE main button and a menu for the rest; chips and search remembered per project (`useStatusFilter`); every final or destructive step asks in the shared dialog (no `window.confirm` / `window.prompt`); status pills from theme tokens (no hex); a card per row on a phone.
    Decisions the user did not answer, taken as defaults and worth confirming: (1) open gates stay open exactly as they were (Punch List raise / edit / sign-off / delete, Meeting Issue, Risk Review, Preliminary Engineering Issue Revision, Client Documents Upload and + Revision): none added, none removed. (2) The Team Permissions dialog keeps EXACTLY its 12 rows and keys (adding Contracts / Handover / Risk rows would widen what an administrator can grant). (3) Handover photos stay "paste an image URL". (4) Planning has no Calendar tab. Decisions the user answered afterwards: a closed meeting's open actions can still be closed; the Risk Level comes from the server; Resource Delete stays administrators-only.
    How the work went wrong and was put right.
    (a) *A usage limit stopped all three agents at once, in the middle of editing the same 30,000-line file.* Their work was saved in the working tree but each was half-way through wiring its tab in, so nothing was known to compile. They were resumed ONE AT A TIME (the user's rule: when one finishes, start the next) with the instruction to re-read the file first and check it was not half-edited; none was. After the last one: `tsc --noEmit -p apps/web` clean, both locale files parse, and the diff size was explained by the tab bodies moving out (read the line counts, not only the stat).
    (b) *Tests were held back until all nine were built, then 20 of 5,792 failed, all in the new test files.* 3 were real component bugs and 17 were tests written against wording the agent had guessed. Three component bugs: (i) a button inside a clickable row (the Planning activity name) also fired the row's own click, so the activity opened twice (spy called 2 times): an inner button inside a row that has its own click handler must stop propagation; (ii) the shared `Input` and `Textarea` never tie their label to the box (a known trap in earlier entries), so a dialog's boxes had no accessible name for a screen reader: they now take an opt-in `ariaLabel` (nothing changes when left out) and `TextPromptDialog` passes each field's label; (iii) the Risk residual-level pill used `enumLabel`, which returns the raw lowercase `high` in English, while the rows used `execStatusLabel` and say `High`: two label functions for one status give two spellings on one screen, use the same one (and see #25e for what `enumLabel` is for). Test bugs: the confirm dialog has two buttons named Close (the corner cross and the footer button), so click the last one; `ProjectSectionTabs` renders the count apart from the label (`Action Tracker(3)`); a due date reads `Due: 2026-06-20`; a search for `MEC-002` when the reference is `NY-MEC-DAT-002`. Final run: 349 files, 5,793 passed, 1 skipped, exit 0, `tsc` clean. Run the web suite from PowerShell with `cmd /c "node node_modules\vitest\vitest.mjs run > file 2>&1"` and read the file with the colour codes stripped; Git Bash gives duplicate-React failures.
    (c) *A key scan that treats every quoted `proj.detail.*` string as a leaf key.* `restTabsKeys.test.ts` failed for `docCatOpts` and `statusOpts`, which are label GROUPS read as `tl('proj.detail.docCatOpts', value, fallback)` (the helper builds `<group>.<value>` at run time). Not a missing key. The scan now takes the first argument of `tl(` as a group, asserts that the set of groups is exactly those two and that each is a non-empty object in en and ar, and still fails for a missing leaf key. Do not loosen a scan to make it pass: say why each exception is one.
    (d) *A shared file deleted by mistake and recreated.* One agent removed `components/projects/TabTotalsHeader.tsx` as unused by its tabs while another tab in `ProjectDetail.tsx` still imports it (3 uses). Caught by the agent itself and recreated identically. Before deleting a component you think only your tab used, grep its callers across the whole file.
    (e) *Not done, said plainly.* No mutation checks on any of the nine tabs (the earlier tabs had them); no browser, Arabic, dark-theme or phone check; the hand-rolled forms and modals inside the tabs (Risk, Handover, Punch, Meeting, Preliminary Engineering, Planning, Add Document) still carry some hex colours and their old look; many old locale keys are now unused and were left. Related to #40, #88, #98, #132 to #139.

    (f) *Two checkouts built the same tabs, and landing the second one meant comparing, not merging.* Dev already held the first seven of these tabs (`8b3ed390`, 22 Dec: Client Documents, Preliminary Engineering, Handover, Risk Register, Attachments, Team, History, built from the same design, with the same file names), so a branch with all nine conflicted on 36 files (add/add on the new components and libs, plus `ProjectDetail.tsx`, both locale files and both docs files). Taking either side wholesale would have thrown work away (mine: the later dev features that touch these tabs; dev: the Planning and Meetings frame). How the two were compared: put each side's version of the shared files through the SAME prettier config, then diff; 15 of 21 shared files had 0 real differences (the hundreds of changed lines were my lint formatting), and the rest were the behaviour deltas listed here. How the port was done: branch from dev, copy only what dev lacks (the Planning and Meetings components, libs and tests, the Risk server-level change, the `ariaLabel` fix, the 70 translation keys), and in `ProjectDetail.tsx` replace exactly two regions of dev's file (the Planning block from `interface WBSNodeType` to `interface CCCostCode`, and the Meetings block from `interface MeetingActionType` to the end) plus the Risk residual pill, three imports and one prop (`projectCurrency`). Not ported: the Attachments, Team and History tabs' move from `TabTotalsHeader` / `Badge` / `Modal` to `FrameHeader` / `TonePill` / `ConfirmDialog` (same behaviour, different look; dev keeps its own), and the lint-only reformatting. The first branch (`feat/project-tabs-remaining`) stays on origin as a reference and is not to be merged. How to spot it: before a long multi-agent build, `git log origin/dev -- <the files you are about to create>` and look for the same names; a worktree or branch that holds "uncommitted frame work" may already have been merged.
204. **Client Documents, Preliminary Engineering and Planning in the shared frame.**
    Client Documents (`ClientDocumentsTab`, `lib/clientDocuments.ts`, `ClientDocumentList.tsx`): header with Upload Document (open to everyone who can open the tab, as before) and four figures (documents and how many are active, with revisions, archived, last received); six categories plus All as tabs with counts, and search; each row has one visible Preview button and a menu (Edit details, Download, Upload new revision (open), Archive / Restore, Delete); opening a row shows its details and every older revision. Archive and Restore act at once with a toast and Undo; Delete asks in `ConfirmDialog` (it was `window.confirm`).
    Preliminary Engineering (`EngineeringTab`, `lib/engineeringRegister.ts`, `EngineeringRow.tsx`, `TextPromptDialog.tsx`): header with Add Document and four figures (documents, in internal review, waiting for the client, open comments with the internal / client split); sections Register and Review (the Review tab carries the open-comment count); one Discipline select with counts (it was 21 pills), a document-type select, an Internal / With client filter remembered per project, and search. Each row has the pipeline stepper and ONE next-step button; approving for issue and issuing need `canApprove`, every other move needs `isAdmin`; Issue Revision (open), Download, Set status (`isSysAdmin`) and Delete (`isAdmin`) are in the row menu. Adding and closing a client comment use `TextPromptDialog` instead of `window.prompt`. The Review body and the Add Document, Revise and workflow modals keep their old look and some hex colours.
    Planning & Detailed Engineering (`PlanningTab`, `lib/planningSummary.ts`, `PlanningRows.tsx`, `PlanningEvmPanels.tsx`; a new optional prop `projectCurrency`): header with the open section's one action (+ Root Node, + Activity, + Resource, Save Current as Baseline; only for `isEditable`; none on Overview and Import) and four figures (progress as earned value over budget at completion, SPI, CPI, critical activities as "X of Y" with how many started; a dash instead of 0 when there is no schedule data, when SPI has no planned value or CPI no actual cost). Six sections as tabs with counts. Overview groups the earned-value numbers into a Cost panel (9) and a Time panel (3). Run CPM and Level Resources used to be duplicated on Overview and Resources; they are in the Schedule toolbar only. Delete, Apply baseline and Level Resources ask in the shared dialog (baselines used a two-button toast, the activity form's delete used `confirm()`). WBS budgets, resource costs and the EVM figures use the project's currency instead of a hard-coded `$` / USD (the class of #65b and #74: a literal currency next to an amount).
    Found and fixed on the way: an activity row opened the edit form on click even for a view-only user; the row click is now gated on `isEditable`. Found and decided: resources had edit and delete callbacks with no screen (`onUpdateResource`, `onDeleteResource`); they now have Edit for editors and Delete for administrators only (the user confirmed). Dependencies still have no delete control. Not changed: the Gantt view, the Import screens, the Overview Schedule Summary and the Planning modals keep hex colours and their old look.
    Traps. `ConfirmDialog` opened from inside a custom `position: fixed` modal needs the form closed first (two overlays fight for Escape and focus, #98 #100). `Card` still does not forward `data-testid` (#97a). A `const` computed before its definition (`countWbs`) is a temporal-dead-zone error when it feeds the tab list; compute counts after the data they read. Tests: `clientDocuments`, `engineeringRegister`, `planningSummary` lib tests, `EngineeringRow`, `TextPromptDialog`, `PlanningRows` (covers the EVM panels), and the `ClientDocumentsTab`, `EngineeringTab`, `PlanningTab` render tests. Not verified in a browser. Related to #203, #134.

205. **Handover, Risk Register and Meetings in the shared frame: a level rule copied to the client that disagreed with the server, and a lock that stranded work.**
    Handover (`HandoverTab`, `PunchListTab`, `lib/projectHandover.ts`, `HandoverCertificateRows.tsx`, `PunchItemRow.tsx`): header with one main action (New Certificate for administrators on Certificates, Raise Punch Item on Punch List, open) and four figures (certificates, pending acceptance, DLP active, open checklist items); Certificates and Punch List as tabs with counts. A certificate is a row with one main button (Issue on a draft, Accept on issued or pending) and a menu (Edit, Reject, Delete); the checklist, items and files open under it. A punch item is one row with one sign-off button and a menu, with category chips, status chips (remembered), search and CSV export above. Issue, every Delete, Reopen and photo delete now ask first. All Punch List actions and Issue stay open (no gate added).
    Risk Register (`RiskRegisterTab`, `lib/riskRegister.ts`, `RiskHeatMap.tsx`, `RiskScoreBanner.tsx`, `RiskList.tsx`): header with Add Risk (administrators) and four figures (open, high or critical open, mitigated, review overdue); the 1 to 5 by 1 to 5 map FILTERS the list (it was a picture, or not there at all), plus status chips, category and level selects and search. Rows have a menu: Edit and Delete only with `canEdit`, Review and the status moves open to everyone as before. The Change Status select that FIRED ON CHANGE is gone: moving a risk out of open and Delete now ask first. One function gives the score and level for the map, the rows and the form banner.
    (a) *A rule copied to the client disagreed with the server.* The first version recalculated the Level in the browser with the old client's cut-offs (15 / 9 / 4). The server's `riskToGQL` (`services/gateway/src/graphql/resolvers.ts`, about line 9675) works `riskLevel` out on every read from probability times impact and does NOT store it: 17 or more critical, 10 or more high, 5 or more medium, below that low (`residualLevel` the same, or null with no residual score). The two disagreed for scores 4, 9, 15 and 16, so a risk could look high on the map and medium in its row. The user chose that the level comes from the server: saved rows show `riskLevel` (the pill, the Level filter, the High / Critical count), with a per-row fallback to the computed level when the field is missing or not one of low / medium / high / critical (`effectiveRiskLevel`, `effectiveResidualLevel`). The client's own `riskLevel()` now uses the server's 17 / 10 / 5 so the map colours, the live form banner and the fallback agree with the rows. The score, the map cell positions and the counts stay probability times impact. Tile label "Score 9 or more" became "Level high or critical". How to spot it: a threshold or level written in a screen's source next to a field the server already returns; grep for the field name before computing it. The cut-offs now live in two places (server resolver and `lib/riskRegister.ts`): change both together; a test reading the resolver would pin them (not written).
    Meetings (`MeetingsTab`, `lib/projectMeetings.ts`, `MeetingList.tsx`, `MeetingActionRows.tsx`): header with + New Meeting (open, hidden on the Action Tracker) and four figures (meetings with the draft count, open actions, overdue actions (red above zero), next meeting); four tabs Register, Action Tracker, Calendar, Analysis. A row has one main button: Issue on a draft (open), Close meeting on an issued one (administrators); the menu has Edit and Delete (administrators, drafts only). Issue, Close meeting, Close action and both Deletes ask first, and the Close meeting question says how many actions are still open. Status chips with search, remembered per project. The calendar weekday names follow the language and the month buttons are named; rows and Analysis use theme tokens.
    (b) *A lock that strands work.* Making a closed meeting read-only (no Edit, no + Action, no minutes) also removed the Close button from its still-open actions, which then counted in Open for ever and could never be closed. Found by reading the agent's list of findings, decided by the user: the meeting stays read-only but its open actions keep the Close button, with the same gate and the same confirm dialog as any other action; the "Meeting closed" tag was removed. Whenever a document is locked, list every control on its children and ask which must keep working.
    Findings, not changed: `updateRiskStatus` takes no actor, so "who mitigated it" cannot be recorded without a backend change; `enum.transferred` is missing so the Arabic Transferred status shows humanised English; heat-map counts respect the status, category and level filters but not search or the selected cell; hover-to-open from a calendar chip expands the meeting but a remembered status filter can hide it; the calendar's previous and next angle quotes rely on the browser mirroring them in Arabic (#104, not looked at). Hand-rolled forms (Risk create, edit, review; Handover certificate, item, verify, accept, reject; Punch create and sign-off; Meeting and Action forms) keep some hex colours, and so do the meeting-type colours on the calendar. Tests: `projectHandover`, `riskRegister`, `projectMeetings` libs, `FrameHeader`, `HandoverCertificateRows`, `PunchItemRow`, `RiskHeatMap` (also the banner), `RiskList`, `MeetingList`, `MeetingActionRows`, and the `HandoverTab`, `RiskRegisterTab`, `MeetingsTab` render tests. Not verified in a browser. Related to #203, #30 (a list or rule in the page that drifts from the server's), #85d.

206. **Attachments, Team and History in the shared frame.**
    Attachments (`AttachmentsTab` as a thin wrapper, `ProjectAttachmentsTab.tsx`, `lib/projectAttachments.ts`): header with Upload document (open to everyone who can open the tab, as before) and four figures (files, uploaded here, from other tabs, total size; a file with no recorded size is left out of the total and the sub-line says how many); search and one row of source chips with counts (a chip whose last file was removed falls back to All sources); newest first, 50 at a time with Show more; each file has its source pill, which opens that tab. Delete is in a menu, only on files uploaded here (they carry an attachment id) and only with the edit right, and asks in `ConfirmDialog`; the old one-click `title="Remove"` button and the per-category chips are gone. The upload dialog keeps the category choice, the 50 MB check and the three-step upload (#50, #52).
    Team (`TeamTab.tsx`, `lib/projectTeam.ts`): header with Add member (`canEdit.team`) and four figures (members including the project manager, technical, commercial, allocated hours; a "both" member counts in each of technical and commercial). The project manager (from `managerId` / `managerName`) is the first row, read-only, "full access", no menu; a member row that is the manager is folded into his row so nobody appears twice (before, the manager was not listed). One searchable list with type pill, hours and an access summary ("Role defaults" or "Overrides: N"); Access opens the Permissions dialog with EXACTLY the same 12 rows and keys; Remove asks in `ConfirmDialog`. The member list stays in the page; `TeamTab` does the add, permission and remove calls.
    History (`HistoryTab.tsx`, `lib/projectHistory.ts`): read-only, no header action, four figures (events in the last 30 days, phase changes with the latest named, people active in the last 30 days, last event); search and group chips with counts; events grouped by day, newest first, 50 at a time with Show older; falls back to the status history when the activity log is empty. The old timeline was unbounded and labelled 10 of about 70 event types. `projectHistory.test.ts` reads the gateway's `logActivity` calls plus the raw inserts in `files.ts` and the projects service and fails when a written event type is not mapped to a group and a label, or a mapped type is no longer written (73 today); an unknown type shows as "Event" under Everything only. Add a new `logActivity` event type and this test tells you to map it (the same guard as #182g for the daily report events).
    `restTabsKeys.test.ts` checks that every key the three components read resolves in en and ar, that every `hiLabel_*` and `hiGroup_*` has text, that no `at`, `tm` or `hi` key is unused and that en and ar match (the scan treats the first argument of `tl(` as a label group, see #203c). `AttachmentsTab.test.tsx` was rewritten from 5 tests to about 30; the original rules kept (the source button, the commercial category hidden from technical members, the empty state, a viewer who cannot edit gets no removal); removal now goes through the row menu and the shared confirm dialog. Left: old locale keys of the removed Team and History bodies are unused. Not verified in a browser. Related to #52, #203.

207. **A figure derived from two stored settings gets one function, and a lint check that compares two commits sees nothing in uncommitted work.** The Bid pricing panel (#188) showed the Bid Price and the withholding tax (WHT) but not what the client actually pays; the request was an "Amount to be received" section under it once the bid is saved. The answer depends on the WHT scenario, which is easy to get wrong in a screen: with `client_withholds` the client keeps the tax and pays the authority, so the amount is Bid Price minus WHT; with `fnc_pays` the client pays in full and FNC remits later, so nothing is taken off; with no WHT it is the Bid Price. The invoice page already used exactly this split for the cash it expects (`InvoiceDetail`, `client_withholds` only), so the rule was copied from there, not invented, and written once (`amountToReceive`, `lib/projectBidPricing.ts`, pure, no stored column, #72c: store the settings, calculate the figure). It reads the SAVED project, not the typed draft: a figure that moves while someone types would look like a stored answer, so the card says "worked out from the saved figures" while the panel has unsaved changes. A Bid Price of 0 or none draws no card (a made-up 0 would look like a result).
    Traps met. (a) *A card that repeats a figure breaks older tests that find it by text.* The read-only test looked for `45,100 USD` with `getByText` and now found two (the panel's own row and the new card's Bid Price row); the fix is to scope the old assertion to the panel (`within(getByTestId('bid-pricing-panel'))`), not to loosen it. The same happened to `806.52 USD`, which the panel's estimated-WHT box and the card both show. (b) *Float noise needs its own test.* `24,440 - 806.52` and `1,234.57 - 40.7408` come out clean, so removing the final rounding survived the first mutation run; `1.1` less `1%` (`1.0890000000000002` unrounded) killed it. Look for an input where the unrounded result differs before trusting a rounding test. (c) *My lint check was vacuous on uncommitted work.* `scratchpad/lint-hunks2.cjs` diffs two COMMITS, so on uncommitted changes it saw no hunks and printed "0 on changed lines" (the same trap as #122): run ESLint on the files and compare its line numbers with `git diff -U0` of the working tree, or commit first. It found one prettier line in my own new test that the script had missed.
    Verification: `lib/__tests__/projectBidPricing.test.ts` (the three modes with the screenshot's 24,440 at 3.3% giving 23,633.48, a missing scenario, a missing setting, no rate, no price, 0, NaN, rounding and noise) and the "amount to be received" block of `components/projects/__tests__/BidPricingPanel.test.tsx` (each mode in the card, the currency, not drawn without a price, saved figures versus typed, read-only viewers, Arabic); 14 mutations, all killed (one, the final rounding, only after the noise test was added). Not verified in a browser or on a phone. Related to #72, #188, #122.

208. **A status that belongs to the requisition, not to each of its purchase orders, made a second return a trap: the approval had to be withdrawn, not waited for.**
    NF-REQ-2026-0290 had four child purchase orders. Finance returned NF-PO-2026-0328 (price), the organizer fixed it and submitted, and the requisition sat at Pending approval, which is the approval of the changes to 0328 ONLY. While it waited, NF-PO-2026-0329 (a different vendor, still at Finance review) also needed a correction, and `returnPOToOrganizer` refused it ("waiting for a PO Admin's approval of an earlier send-back: wait for that decision"). The only road was to approve 0328, then return 0329, and make the organizer re-edit and an approver re-approve: two full rounds for one correction. A requisition has ONE status though it has several orders, so its status describes the open correction round and cannot say "0328 is waiting, 0329 is fine"; a person looking at 0329 (at Finance review) next to a requisition "waiting for approval" had every reason to think something was broken.
    Fix (no migration): sending a second order back while the requisition is at `pending_approval` (or the legacy `review_approval`) with an order already held no longer refuses. It withdraws the approval: a new edge `reopen_review` from both statuses to `organizer_review` (`packages/workflow`), written to the log with a note naming the order and saying the earlier approval was withdrawn. Everything the approval step had set is cleared by code that already existed for the other branches (the store keeper sign-off in the same mutation, a department review in `reqTransition`), the organizer's changes and their reasons stay (they are marks on the purchases, not on the status), and the organizer gets the usual notice. One resubmission and one approval then apply BOTH orders and return both to Finance review. The requisition row is locked first, so an approver deciding at the same moment either goes first (status `sourcing`: the ordinary first-return path, a later round) or finds the review reopened and is refused as "not in approval". Refusals that stay: an order that is not at Finance review, a requisition in any other status, and `pending_approval` with NO order held (that is the ordinary approval, which a return must not touch).
    How to spot the class: a refusal that tells the person to "wait for X, then do Y again" where Y undoes or repeats X's work; ask whether the earlier step can be taken back instead, and what state it set that the new path must clear. A status held by a parent document for a child's workflow is a second place to look for such traps (see #129, #144).
    One-time production fix, same day, because the requisition was already in that state: after a `pg_dump` and a rehearsal that rolled back, one guarded transaction put NF-REQ-2026-0290 back to `organizer_review` (log row `reopen_review` and an `audit_log` row `reopen_review_for_second_return`, guards: status pending_approval, no stock or department review, exactly 0328 held, 0329 at finance_review), so Finance could return 0329 in the app. Nothing about the data model changed.
    Traps met. (1) The worktree's `node_modules` junctions lead to the main checkout, so `@fnc-erp/workflow` resolved to the main checkout's stale `dist` and the new edge did not exist for the gateway tests; the package was built in the worktree and the tests run with a temporary vitest config aliasing it (untracked, deleted afterwards). A test run that passes or fails for the wrong build says nothing about your source (#9). (2) The number: #203 was free when the work began and taken by the time it was finished (five entries landed on dev); take the next number from `origin/dev` just before writing, and fix the code comments that quote it.
    Not done: a notice to Finance when the approval of their first return is withdrawn; the approver is not notified that the approval they were about to give was withdrawn (they see it leave their queue). Needs `packages/workflow` rebuilt and the gateway restarted. Not verified in a browser. Tests: `services/gateway/tests/po-return-to-organizer-review.test.ts` ("a second PO sent back while the first one waits for approval...", the cleared sign-off, the approver-first path, a PO not at Finance review, no held order); 4 mutations (the refusal back, the status left alone, the edge dropped, the note) all killed. Related to #129, #144, #9.

209. **One receipt for many items: one file, many links, and a screen that counted the links.**
    A buyer reported that "Attach one receipt for all items" seemed to add the same receipt 20 times for a 20-item requisition.
    Read-only production data showed two separate things, one of them a real waste and one a display problem.
    (a) *The same photo uploaded once per item.* NF-REQ-2026-0290 (42 purchases) holds 26 separate stored files of one 3 MB photo, one
    every 10 to 15 seconds, each followed by its own purchase: the buyer attached the photo on each item's own card by hand, so the
    "one receipt for all items" toggle was not in use (the shared mode records 16 purchases in 2 seconds on AW-REQ-2026-0180).
    Other requisitions show the same (AW-REQ-2026-0211: 12 files, 3 distinct photos). The per-item card offered only "upload a file",
    although every purchase of the requisition already carries a stored receipt. Fix (web only): the card lists the requisition's
    distinct receipt files, from the purchases the page already loads (`receipt_file_id`, `receipt_filename`, folded by
    `lib/receiptChoices.ts`), as chips under "Or use a receipt already on this requisition" with how many items carry each; choosing
    one sends the stored file id and uploads nothing (the server already accepts a confirmed file of the company, as the shared mode
    always did). The drop zone steps aside while a choice is made, choosing the chip again undoes it, the choice is per line and
    cleared when the purchase is recorded, it is not offered once the line has a file of its own, and in the one-receipt-for-all mode
    a stale choice is ignored (the shared upload wins).
    (b) *One link per purchase is by design, and the lists counted links.* Every purchase needs its own receipt link
    (`po_line_purchases.receipt_attachment_id` points at its own `document_attachments` row, and the buying gate counts purchases
    that have one), so one bill used for 20 items is ONE file and 20 links. The PO's Attachments panel and the receipts window
    (`PoPhotoViewer`) listed one entry per link, so the same picture appeared 20 times. Both now fold links to the same file, within
    the same group, into one entry that says "Used for N items" (`distinctByFile`). A folded entry has no Remove button in the
    panel (it stands for several purchases; a receipt is managed on the purchase), an entry for a single item keeps it, and delivery
    photos and every other kind of row are never folded. The stored links are untouched, so the gate and the organizer review still
    count purchases.
    How to spot it: a requisition whose `count(DISTINCT file_id)` equals its purchase count while `count(DISTINCT name+size)` is small;
    the opposite shape (1 file, N links) is the correct shared case. Query: group `document_attachments` of type
    `po_line_purchase` by requisition. A list built from a join table shows the link count, not the thing linked: ask which one a
    person means.
    Not done: the 26 duplicate files already stored on NF-REQ-2026-0290 and similar (wasted storage only, left as they are); the
    server still accepts any confirmed file of the company as a purchase receipt (the same trust the shared mode always had); the
    review's own receipts dialog and Finance's per-purchase views were not changed. Tests: `lib/__tests__/receiptChoices.test.ts`,
    `ItemsBoughtPage.test.tsx` ("reusing a receipt this requisition already holds", 10), `EntityAttachmentsFold.test.tsx` (5) and
    the "one bill used for several items" block of `PoPhotoViewerPage.test.tsx` (3); 18 mutations, all killed (one survived first,
    a stale choice sent in the shared mode, and got its own test). Not verified in a browser or in Arabic on the real pages.
    Related to #21 and #140 (receipt links), #80 (the shared-receipt card) and #23 (one thing, several readers).

212. **A description was turned into a shopping list: the factory job's lines became a factory requisition on Accept.** The requester of a
    factory job writes WHAT is to be made ("Portacabin 12 x 3 m ... steel omega sections ...", quantity 1 pc); that line is a description of
    the deliverable, not something to buy. `approveFactoryJob` copied every line into one General Stock requisition of the factory
    (`factory_jobs.mirror_requisition_id`), so the factory was handed a requisition to buy "1 pc Portacabin" and its done check and invoice read
    that one requisition. Ask of any "copy these rows into the next document" step: are they instructions to carry out, or just a statement
    of the request? Production had one job (FJ-2026-0001, still waiting for approval), nothing mirrored and no invoice, so no data was converted.
    Fix (migration 365): accepting makes nothing. A requisition can carry `requisitions.factory_job_id` (CHECK: General Stock only), raised
    through `createRequisition({ factory_job_id })`: the job must be the caller's own (the factory's) and accepted, another company's, a bad id
    and an unknown id all read "Factory job not found", and the job row is taken `FOR SHARE` inside the transaction so a job marked done at
    the same moment (which takes `FOR UPDATE`) either counts the new requisition or refuses it, never leaves it unbilled (a test holds the lock
    from a second connection to prove it). The job page lists them (`FactoryJob.requisitions`, empty for the requester) and opens the New
    Requisition form with the job fixed and General Stock the only purpose; a requisition shows a link back (`Requisition.factory_job`, a field
    resolver so every reader has it). `completeFactoryJob` and the invoice read every requisition tied to the job: at least one, each one not
    cancelled or deleted at Sourcing or Completed, every stock line of any of them issued; stock comes from each one's confirmed Store Outs and
    purchases from all of them. The rules are two small pure functions in `lib/factoryJob.ts` (`factoryJobLinkProblem`,
    `factoryJobDoneProblem`). `mirror_requisition_id` stays on the table, always null from now on (migrations are forward-only).
    Decisions (the user's, 2026-12-30): General Stock only; a job cannot be marked done with no requisition (the invoice would be empty).
    Not done: linking an existing requisition to a job afterwards (only at creation; to move one, cancel it and raise a new one); no
    notice is sent to the requester when the factory raises a requisition; the requester cannot see the factory's requisitions or what the job
    costs until the invoice is issued. Needs migration 365 on dev AND test (#11) and the gateway restarted. Not verified in a browser.
    Tests: `factory-job-lifecycle.test.ts` (real Postgres through the real mutations and schema; the accept tests were rewritten, the others raise
    their requisition through `raise()`; new block "raising requisitions for a job": refusals by status, purpose and company, the lock race,
    billing several requisitions and ignoring a cancelled one, done refused with none, with an unfinished one, with an unconfirmed Store Out on
    the second one), web `FactoryJobs.test.tsx`, `RequisitionFormForFactoryJob.test.tsx` and `RequisitionDetailFactoryJob.test.tsx`; 14 backend
    mutations, all killed after one survived (the stock of a SECOND requisition was never billed in the first test). Related to #176, #177, #180, #38.

210. **A state with no way out: a submitted vendor return could only go forward.** RTN-NF-PO-2026-0323 (Nishtimani Factory, 2 units at
    3 USD) was raised and submitted on 24 Dec by mistake and could not be taken back: `deletePOReturn` accepts drafts only
    (`status='draft'`), and the page offered one button on a submitted return, Approve Return. The status is a Postgres ENUM
    (`po_return_status`: draft, submitted, approved, credited), so there was also nowhere to record "withdrawn" or "refused". How to spot
    the class: for every workflow status, list the ways OUT of it; a status whose only exit is "the next step" traps a document raised
    by mistake. Query the enum (`SELECT unnest(enum_range(NULL::po_return_status))`) and grep the mutations that read each value.
    One-time production fix (the user's call): after a `pg_dump`, a rehearsal that rolled back and a guarded transaction (aborts unless the
    return is still submitted, has exactly one item and no cost rows, and is the PO's only return), the return and its item were deleted
    with an audit row (`po_return.cancelled_by_admin_sql`, holding the old values). Nothing had been booked: approving is what offsets
    project cost and what the PO pays (#65), so a SUBMITTED return touches nothing.
    The feature (migration 363): two new end states kept as history instead of deleting the row. **Cancel** (`cancelPOReturn`, needs
    `procurement.po.edit`, the key that raises and submits a return) is the person who raised it withdrawing it; the reason is optional.
    **Reject** (`rejectPOReturn`, needs `procurement.po.approve`, the key that approves) is the approver refusing it; the reason is
    required. Both are for a SUBMITTED return only, share one function (`closePOReturnGW`: same lock order PO then return, same status
    guard, same audit with the old status and the reason, so they cannot drift), store who, when and why (`cancelled_by/at`,
    `cancellation_reason`, `rejected_by/at`, `rejection_reason`), at most 500 characters, and are refused with a sentence for a draft (it is
    deleted, not cancelled), for an approved or credited return (its value already came off the project and the order, #65: reversing
    that is a separate job) and for one already cancelled or rejected. The page has Cancel Return and Reject buttons in the same two
    permission gates as the server, each opening a dialog with a reason box (a refusal from the server keeps the dialog and the text),
    and a closed return shows who, when and why plus a line saying it took nothing off the project or the order.
    The part that is easy to miss: **every reader of po_returns that said "not a draft" now has to mean "still alive"**.
    `assertPOReturnQtyWithinReceivedGW` counted received units held back by `r.status <> 'draft'`, so a cancelled or rejected return
    would have kept its units reserved for ever and blocked a later return; it is now an allow-list (submitted, approved, credited), the
    same rule as #33. `reverseReceipt` and `undoDirectDelivery` refuse an item "already covered by a vendor return" with no status
    filter at all, so a cancelled return would have blocked both; they now ignore cancelled and rejected ones. Readers that already
    filtered `IN ('approved','credited')` (the PO's returned totals, the cost offset, the returnable material quantity) needed nothing.
    Tests: `services/gateway/tests/po-return-cancel-reject.test.ts` (real Postgres through the real resolvers and schema, 15: both
    actions, reasons, audit, who may by key, another company, every status that refuses, the units freed again, nothing booked),
    one test each in `reverse-receipt.test.ts` and `undo-direct-delivery.test.ts`, and web `POReturnDetail.test.tsx` (21: the buttons per
    permission and status, both dialogs, what is sent, a server refusal, the closed note). 22 mutations (11 backend, 11 web), all killed
    but one: the page's own "reject needs a reason" check in `doClose` is redundant with the confirm button being disabled until a
    reason is typed (the server also refuses), so it cannot be reached from the screen.
    Traps met. (1) *A scoped lint fixer corrupted a file with a byte-order mark.* ESLint's fix ranges are offsets into the text WITHOUT the
    BOM, and the fixer read the file WITH it, so every replacement landed one character off and the whole file diffed (7,184 lines): the
    typecheck caught it at once. `PurchaseOrderDetail.tsx` starts with `EF BB BF`; restore such a file byte for byte
    (`cmd /c "git show HEAD:path > file"`) and redo the small edit with the Edit tool, and check `git diff --stat` after any fixer:
    it must show only your lines. (2) The fixer also stripped a cast a test needed (`.value` on an element), found by `tsc`: read the
    types after a fix, not only the lint result. (3) An enum value added in a migration cannot be used by the same migration; the file only
    adds it. Not done: nobody is notified when a return is rejected or cancelled; the return page is English-only like the rest of that
    page; an approved return still cannot be undone. Needs migration 363 on dev AND test (#11) and the gateway restarted. Not verified in a
    browser. Related to #33 (a status filter that must be an allow-list), #65 (what approval books), #129 (a "wait for X, then redo Y" exit).
211. **The same raw database error again, one table over: a pasted specification into `po_lines.description VARCHAR(500)`.** Users filing a
    Factory Job (and any requisition) got a toast "value too long for type character varying(500)" at Create. A factory job's line is a
    pasted specification ("Portacabin 12 x 3 m - Drivers Rest Area - Steel omega sections for base, columns, and roof ..."); the form's
    description box is a single-line input with no limit and the server checked nothing. Same class as #153 (an invoice line description in
    `VARCHAR(500)`): for every free-text box people paste into, find its column (`information_schema.columns`, `character_maximum_length`)
    and ask where the screen or the server states the limit. Production on the day: the longest line was 472 characters (Al Watanyia), so it
    was about to happen to everyone, not only factory jobs; no view depended on the column (checked with `pg_depend`, which is what blocks
    `ALTER COLUMN TYPE`). Other `VARCHAR(500)` columns that a person types into (handover and punch descriptions, notification titles,
    migration 007's line descriptions) were still NOT checked after #153; this closed only `po_lines.description`.
    Fix: migration 364 makes the column TEXT (values kept, no CHECK on purpose: a limit the database enforces shows the same raw error the next
    time it has to change); `services/gateway/src/lib/poLineDescription.ts` is the one rule, at most 2,000 characters counted as a person sees
    them (code points), refused with "Line 2: the description is 2,350 characters, the limit is 2,000. Please shorten it." at every way a line
    is created or typed: `createRequisition` and `createPurchaseOrder` (before any number is taken), `addReviewLine` ("The new item"), and an
    edit request (checked when it is FILED, so nothing is queued for an approver to find later, and again inside `applyPOEditChanges` /
    `applyRequisitionEditChanges` for a request filed before the rule). Lines made by copying an existing line (the fork, a split, the factory
    mirror requisition) cannot exceed a length that already fit. The boxes (requisition and PO forms, the review's Add item, the edit-request
    forms of both detail pages, the admin correction) stop at the limit (`maxLength`) and the first three show a counter ("1,700 / 2,000
    characters", red at the limit) from 80 %; the web constant is pinned to the gateway file by a test.
    **The print check the user asked for found a second, real defect (not caused by length): a description with no spaces (a part number, a
    link) widened the table past the sheet and pushed Qty / UOM / Unit price / Total off the right edge of the PO and requisition printouts.**
    The description cell now breaks anywhere (`overflow-wrap: anywhere`; `break-word` is not enough, it does not shrink the column's minimum
    width) in `poHtml.ts`, `requisitionHtml.ts` and the worker's `packages/pdf` PO template. How it was checked (layout is invisible to
    unit tests): the real builders rendered to PDF in headless Chrome with 2,000 characters of English prose, Arabic, an unbroken 163-character
    token, eight 1,500-character lines (5 pages) and a mix, then PyMuPDF for the page count, the right-most text position (56 pt margin on every
    page after the fix, 39 to 42 pt before it) and that every marker word is in the text. A 2,000-character description fits on one page. Known
    and left: when page 1 is filled exactly, the footer alone lands on a nearly blank page 2 (any long table does this); descriptions print in
    bold like short ones; the Store In and Store Out printouts print the product name, not the line description; `poHtml.ts` and
    `requisitionHtml.ts` still interpolate the description unescaped (#54, still open).
    Not covered by an automated test: the two guards inside the apply functions (the submit check answers first, and a request filed before the
    rule cannot be made without a database edit), and the admin-correction box's server side (it takes its own path and has only the `maxLength`).
    Tests: `services/gateway/tests/po-line-description.test.ts` (real Postgres through the real resolvers, 15: the rule alone incl. emoji and
    Arabic, the column is TEXT, a 1,500-character line stored whole, exactly 2,000 accepted, 2,001 refused naming the line with nothing written
    and no number taken, every purpose, a purchase order, an edit request added or changed, a post-approval request refused when filed, the
    review's Add item), web `poLineDescription.test.ts`, `DescriptionCounter.test.tsx`, `RequisitionFormDescriptionLimit.test.tsx`,
    `PurchaseOrderFormDescriptionLimit.test.tsx`, a block in `AddReviewItemModal.test.tsx` and `printLongDescription.test.ts`; 22 mutations,
    all killed after four survivors were tightened (the filing check hidden by the apply check, a threshold derived from the constant it tests,
    the detail pages with no harness). Needs migration 364 on dev AND test (#11) and the gateway restarted. Related to #153, #54, #53.

213. **A required field that the redesign made meaningless is still required: the factory job's lines.** After #212 the factory raises its
    own requisitions for an accepted job, and the job's own lines were "only the description of what is to be made" (the comment on
    `factoryJobSubmitProblem` said so), yet three things still demanded one: `createRequisition` ("A requisition needs at least one
    line"), `factoryJobSubmitProblem` (the same sentence at submit) and the form's checklist item, so a person asking for a job had to
    type a fake "Custom item, 1 pc" line, which read like a shopping list again (the user's screenshot of the Lines card on a factory job).
    Nothing downstream read them: the invoice and the Done check use the linked requisitions (#212), the job page only listed them, and
    approval snapshots nothing from an empty set. How to spot it: after changing what a thing IS, grep for every refusal and every
    required input that was written for the old meaning (here `at least one line`, `checkLines`), and ask who reads the value.
    Fix: a factory job carries no lines. Server: `createRequisition` lets a factory job through with none (every other purpose still
    needs one; an omitted `lines` is read as empty) and `factoryJobSubmitProblem` no longer asks for one, but a line a job does carry
    (an older job) still needs a quantity above zero. Web: the form hides the Lines card, drops the lines checklist item and the line
    and quantity tiles, and sends `lines: []` even if lines were typed under another purpose first (the state is kept when the purpose
    is switched, so the payload, not the card, must decide); the requisition page has no Lines tab for a factory job with no lines and
    opens on the Conversation (`shownTab`, derived, because the initial tab state is set before the requisition has loaded); the job
    page lists "What was asked for" only when the job has lines, and the purpose text above it stays the description. Older jobs that
    have lines look exactly as before. Nothing else changes: no migration, no permission, the purpose is still required and is now the
    only description. Not done: the printout of such a requisition still draws an empty table; the factory's own General Stock
    requisitions are unaffected.
    Tests: `services/gateway/tests/factory-job-requisition.test.ts` (a "no lines" block, real Postgres: created, submitted and approved on
    a project and a purpose alone, lines left out, still needs project and purpose, other purposes still refused), web
    `RequisitionFormFactoryJob.test.tsx` (no card, no checklist item, no tiles, `lines: []`, lines typed under another purpose are not
    sent), `RequisitionDetailFactoryJob.test.tsx` (tab hidden only for a lineless factory job) and `FactoryJobs.test.tsx`. 12 mutations
    (each rule undone in turn), all killed; the first runner printed nothing for the gateway ones (shell quoting), so they were rerun
    from Git Bash and the sources compared byte for byte afterwards. Related to #212, #178, #179, #180, #24.

214. **A port that nginx owned only by luck, and a monitor that hid its own alarm behind a name.** 2026-12-15, 06:11 UTC: the
    ERP site was down for about five minutes ("erp is showing offline but Sentinel is working fine"). Two separate faults.
    (a) *nginx could not bind 443 because `tailscale serve` held it.* Ubuntu's unattended upgrade (nginx 1.28.3-2ubuntu1.14 to
    .16 at 06:11:32) stopped and started nginx, and the start failed with `bind() to 0.0.0.0:443 failed (98: Address already in
    use)`, five times, then `Failed`; nothing restarts a failed nginx by itself, so the site stayed down. The holder was
    `tailscaled` (`ss -ltnp` showed `100.111.240.63%tailscale0:443`): on 2026-12-08 the Sentinel console was published with
    `tailscale serve` on https:443, and a listener on the same port conflicts with nginx's wildcard `0.0.0.0:443` whenever nginx
    has to bind AFTER it (the same Linux rule as #169: a wildcard bind fails while a specific-address listener exists). nginx had
    survived earlier restarts (9 Dec) because it won the race for the port; the upgrade restart lost it. Fix: `tailscale serve
    --https=443 off`, then `systemctl start nginx` (the https name `fnc-vps.tail78a701.ts.net` of Sentinel stops working; the
    plain TCP forward on 100.111.240.63:8080 stays). Lesson: a second program that publishes a port on this host must not use
    80 or 443 (use 8443 or another), and "it ran for days" proves nothing about a port it may not be able to take back. How to
    spot it: `systemctl is-active nginx` says `failed`, `ss -ltnp | grep :443` lists something that is not nginx, `journalctl -u
    nginx` shows `Address already in use`; after any package upgrade that touches nginx, check the site answers.
    (b) *Sentinel saw the outage and said nothing.* Its probe history held four failed HTTP and four failed TLS checks for `erp`
    (06:12 to 06:15), and no alert, because the same name `erp` was used for the HTTP, TLS and DNS probes and `probe_state` has
    `name` as its only primary key: each round the three probes upsert the SAME row, the DNS probe (always up) writes last and
    sets `consecutive_failures = 0`, so the row read "ok" while the history said "down". A name is not unique per kind in
    `PROBES_*`; the config (`erp=...` three times) looked natural and the schema allowed it. Fix to make (not yet made when this
    was written): different names per kind in `/etc/fnc-sentinel/sentinel.env`, and refuse a name repeated across kinds when the
    config is loaded (or key the state by name AND kind). How to spot it: a probe whose latest state is ok while its
    `probe_results` rows for the same name show `ok = false` in another kind. Related to #169, #168.

215. **A refusal that is only a thrown error and an HTTP 200 leaves no trace, so probing for permission gates cannot be seen from
    outside the gateway.** The GraphQL resolvers refuse a signed-in user with `throw new Error('Requires ...')` (about 60 wordings),
    Apollo answers 200, and nothing logged it: nginx, Sentinel and the audit log all saw an ordinary request. A person trying every
    gate in turn looked exactly like a person using the system. Fix (2026-12-23, `services/gateway/src/lib/permissionProbe.ts`, an
    Apollo plugin registered in `app.ts`): every refusal of a signed-in user is written to `audit_log` (`PERMISSION_DENIED`,
    `table_name` = `query.field` or `mutation.field`, message in `new_values`, address and browser), and a user refused on 15
    DIFFERENT operations, or 300 times in all, within ten minutes is signed out (sessions deleted, the per-request session check
    then refuses the token at once) and locked for 24 hours (`users.locked_until`, the same field the failed-login lock uses, so the
    existing Unlock user button undoes it), with a `PERMISSION_PROBE_LOCKOUT` row. Sentinel reads the rows and warns at 5 different
    operations or 100 refusals, and raises a critical alert for a lockout. Decisions worth keeping.
    (a) *The lockout is done where the refusal is seen, never by Sentinel.* Sentinel reads the ERP through a read-only role; giving it
    write access to sign people out would have turned the monitor into the most valuable thing on the server to attack.
    (b) *Count DIFFERENT operations, not refusals.* A page that polls something its user may not read repeats one operation (20 an hour
    is normal); probing hits many. The high total (300) catches one gate hammered with other people's record ids and is out of reach
    of any polling. The response key is turned back into the real field name first, or a client could alias one field many ways to look
    like many (or avoid looking like it) -- `realFieldName`, tested.
    (c) *Never lock an administrator (system, company or module admin) or the person an administrator is impersonating*: both are
    still recorded and alerted, and the kill switch is `system_config` `security.permission_probe_lockout` = `off`.
    (d) *Classification is a list of wordings, so a test reads the whole gateway source* (`permission-probe.test.ts`): every message that
    sounds access-related must be recognised as a refusal or be on the reviewed list of non-refusals (a bare `Unauthorized` is "not
    signed in", `Cannot delete PO in status ...` is a business rule), and it fails when a new wording appears. The first run of the guard
    flagged my own code comment ("throw new Error('Requires ...')" inside a comment): the scanner reads comments, so do not write error
    examples in comments in the gateway.
    (e) *Not baselined.* There was no history to calibrate on (nothing logged refusals), so the numbers are deliberately high and the
    first week of `PERMISSION_DENIED` rows is the baseline: look at `SELECT user_id, count(*), count(DISTINCT table_name) FROM audit_log
    WHERE action = 'PERMISSION_DENIED' GROUP BY 1` before lowering anything. The gateway counts in memory and is one process; a second
    gateway instance would count half each and a restart forgets the window. A user locked this way sees the login's old wording
    ("temporarily locked due to too many failed login attempts"), which is wrong for this case; changing that sentence is in the auth
    service and was not done. Subscriptions (graphql-ws) use another server and are not covered. Related to #24, #48, #168.
