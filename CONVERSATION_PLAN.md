# Conversation per Requisition and per PO: build plan

Approved 2026-12-05. Branch `feat/document-conversation` (worktree `C:\Users\PC\fnc-wt-conv`, off `origin/dev` de7050c).
Clickable mockup: https://claude.ai/artifact/H3BzhRYqU4oGYiWMXbb1jD

Goal: replace the scattered "notes" with one conversation per requisition and one per purchase order, where a rejected
document can be answered, Finance and PO approvers can ask questions, and the conversation can be detached into its own window.

## Why (hypothesis)

A note today is a one-shot text attached to an event: nobody can reply to it and nothing routes a question to a person.
Notes live in five places:

| Where | Evidence | Limit |
|---|---|---|
| `notes` on every approval-log row (about 40 insert sites) | `requisition_approval_log`, migration 260 | Cannot be answered |
| PO free note | `addPOLogNote` (resolvers.ts) | PO only, written as a log row |
| Line comments | `po_line_comments` (089, 090, 297), `poLineComments`, `addPOLineComment` | Check only login and company |
| `notes` text above the Log tab | RequisitionDetail.tsx, PurchaseOrderDetail.tsx | One static text |
| Line flag reasons | `applyLineFlags` | One flag per line, overwritten when re-flagged |

## Minimal fix

- One table `document_messages` (+ `document_message_reads` for unread counts), migration 346. Append-only.
- The system events are NOT copied: one query merges the existing approval-log rows with the messages.
- The Conversation tab replaces the Log tab on both pages (tab keys `log` / `approval_log` stay, only the label changes).

## Visibility (found while starting phase 1)

- Purchase order: `canViewPurchaseOrderGW` (organizer, buyer, admin, stage-position holders, finance team late stages).
- Requisition: `requisition(id)` checks ONLY the company (`WHERE req.id=$1 AND req.company_id=$2`); the page route needs
  `procurement.po.view`. So the requisition conversation uses the same rule: company scope and login, no stricter than the page.
- Line comments today: company scope only, for both. For requisitions the conversation is therefore not narrower than before;
  for POs it is narrower (it follows `canViewPurchaseOrderGW`).

## Role x action (desired)

| Role | Read | Write | Ask | Answer | Detach |
|---|---|---|---|---|---|
| Anyone who can open the document | yes | yes | yes (phase 2) | only the person asked, or an admin | yes |
| Anyone who cannot open it | no | no | cannot be asked | no | no |

## Phases

1. **Conversation tab, read and write** (this branch): migration 346, `documentConversation` / `postDocumentMessage` /
   `markConversationRead`, `ConversationTab` replacing the Log tab on both pages. No attachments yet (they need the
   `document_attachments_entity_type_check` widened, #20: phase 2 with migration 347).
2. **Questions and notices**: ask / answer / admin close, notice types with worker cases (#60), My Queue row, header chip,
   tab badge, attachments, flag snapshot at rejection.
3. **Detach**: window routes outside the app shell, floating window with pop-up fallback, own polling and unread badge.
4. **Fold in line comments**: backfill as messages with a line reference, line note button opens the conversation.

## Decisions (answered by "approved")

1. Line comments narrowed to "can open the document" (PO only: requisitions already match).
2. A plain message notifies the organizer, the creator and the last few speakers (phase 2).
3. An admin may close a question with a reason (phase 2); answering on someone's behalf: only the person asked.
4. Rejection cards show the log reason plus the lines currently flagged; a full flag history is phase 2.

## Risks to watch

Tests that find the Log tab and `ActivityTimeline`; rows written in one transaction share a clock (tie-break: time, source, id);
duplicate GraphQL fields (#4, #5); notices without a worker case are dropped (#60); email bodies must be escaped (#54);
nullable lists (#38); migration 346 on dev AND test (#11); en and ar keys in the right namespace (#26); Baghdad time (#155).

## Progress

- [x] Plan saved, worktree created.
- [x] Phase 1 built and tested (migration 346 applied to dev and test; gateway 39 tests, web 50 + 18; full gateway suite 129 files / 1,990 tests and full web suite 4,718 green; mutation-checked; playbook #156). Awaiting the user's check in a browser; nothing committed yet.
- [x] Phase 2a built and tested (questions, notices with worker cases, counts, filter; migration 347 applied to dev and test; playbook #162). My Queue row and a header chip were NOT built (the counts are on the tab badge and at the top of the tab). Awaiting the user's check in a browser; nothing committed.
- [x] Phase 2b-i: files on messages built and tested (migration 349 applied to dev and test; playbook #163). Awaiting the user's check in a browser; nothing committed.
- [x] Phase 2b-ii: flag history at each rejection (migration 350) and a My Queue row for a question built and tested (playbook #164). Phase 2 is complete. Awaiting the user's check in a browser; nothing committed.
- [x] Phase 3 built and tested (no migration; playbook #165). The floating window is untested in a real browser. Awaiting the user's check; nothing committed.
- [x] Phase 4 (built 2026-12-07: migration 351, playbook #166; awaiting the user's check)
