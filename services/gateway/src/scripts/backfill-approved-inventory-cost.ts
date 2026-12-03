// One-off backfill (playbook #152, migration 344): the "Inventory cost" of a requisition line is now frozen at approval. Requisitions
// approved BEFORE that still read the product's live Cost, so buying the item has already moved their figure. This rebuilds what the
// Cost was at the moment of approval, from product_cost_history, wherever the history can say it:
//   history    the product has a logged cost change at or before the approval: the last one is the Cost at approval.
//   unchanged  nothing is logged for the product before OR after the approval, and the approval is later than the history begins
//              (every change since then is logged): the live Cost is what it was at approval.
//   review     the first logged change came AFTER the approval, so the Cost before it is the old value of that change, but the
//              currency it was in is not recorded. Listed for a person, never changed.
//   unknown    the approval is older than the history itself (it starts 20 Sept 2026): nothing can say what the Cost was. Left alone.
// Lines already frozen are never touched, and a line with no catalog product has no Inventory cost. The frozen time written is the
// requisition's approval time, so the line says what it was true at.
//
// Dry run by default: reads, prints, writes nothing. `--apply` writes the `history` and `unchanged` rows in ONE transaction, one audit_log
// row per line (old and new, and which rule), then re-reads the COMMITTED data on a second connection and fails if anything it should have
// fixed is still open or an audit row is missing. Take a database backup first (manual pg_dump).
//
// Run on the server, from the gateway folder, after sourcing the app's .env:
//   node dist/scripts/backfill-approved-inventory-cost.js                      (dry run, every company)
//   node dist/scripts/backfill-approved-inventory-cost.js --company "Nishtimani Yakam" --apply --actor-email you@company.com
/* eslint-disable no-console -- a command-line script: printing is its output */
import { pathToFileURL } from 'node:url'
import { pool, type PoolClient } from '@fnc-erp/db'

export interface BackfillOptions {
  apply: boolean
  actorEmail?: string
  // A company id or its exact name; omitted means every company.
  company?: string
}

export type CostRule = 'history' | 'unchanged' | 'review' | 'unknown'

export interface CostRow {
  line_id: string
  company_id: string
  company: string
  requisition_number: string
  sku: string | null
  approved_at: string
  rule: CostRule
  // what would be frozen (history / unchanged only)
  freeze_cost: string | null
  freeze_currency: string | null
  live_cost: string | null
  live_currency: string | null
  // review only: the Cost before the first change that came after the approval (its currency is not recorded)
  old_cost_before_first_change: string | null
  first_change_at: string | null
}

export interface CostPlan {
  rows: CostRow[]
  historyStarted: string | null
}

export interface BackfillReport {
  applied: boolean
  plan: CostPlan
}

type Exec = Pick<PoolClient, 'query'>

const companyFilter = `($1::text IS NULL OR co.id::text = $1 OR lower(co.name) = lower($1))`

export async function planApprovedInventoryCost(
  exec: Exec,
  company: string | undefined,
): Promise<CostPlan> {
  const c = company ?? null
  const started = await exec.query<{ started: string | null }>(
    `SELECT MIN(changed_at)::text AS started FROM product_cost_history`,
  )
  const rows = await exec.query<CostRow>(
    `WITH hist AS (SELECT MIN(changed_at) AS started FROM product_cost_history),
          ap AS (SELECT l.requisition_id, MIN(l.created_at) AS approved_at
                   FROM requisition_approval_log l WHERE l.action = 'approve' GROUP BY l.requisition_id)
     SELECT x.line_id, x.company_id, x.company, x.requisition_number, x.sku, x.approved_at::text AS approved_at,
            x.rule,
            CASE x.rule WHEN 'history' THEN NULLIF(x.before_cost, 0) WHEN 'unchanged' THEN x.live_cost END AS freeze_cost,
            CASE x.rule WHEN 'history' THEN x.before_currency WHEN 'unchanged' THEN x.live_currency END AS freeze_currency,
            x.live_cost, x.live_currency,
            CASE x.rule WHEN 'review' THEN x.after_old_cost END AS old_cost_before_first_change,
            CASE x.rule WHEN 'review' THEN x.after_at::text END AS first_change_at
       FROM (
         SELECT pol.id AS line_id, co.id AS company_id, co.name AS company, r.requisition_number, p.sku,
                ap.approved_at, NULLIF(p.standard_cost, 0) AS live_cost, p.cost_currency AS live_currency,
                b.new_cost AS before_cost, b.currency_code AS before_currency, b.id AS before_id,
                a.old_cost AS after_old_cost, a.changed_at AS after_at, a.id AS after_id,
                CASE
                  WHEN b.id IS NOT NULL THEN 'history'
                  WHEN (SELECT started FROM hist) IS NULL OR ap.approved_at < (SELECT started FROM hist) THEN 'unknown'
                  WHEN a.id IS NOT NULL THEN 'review'
                  ELSE 'unchanged'
                END AS rule
           FROM po_lines pol
           JOIN requisitions r ON r.id = pol.requisition_id
           JOIN companies co ON co.id = r.company_id
           JOIN products p ON p.id = pol.product_id
           JOIN ap ON ap.requisition_id = r.id
           LEFT JOIN LATERAL (SELECT h.id, h.new_cost, h.currency_code FROM product_cost_history h
                               WHERE h.product_id = p.id AND h.changed_at <= ap.approved_at
                               ORDER BY h.changed_at DESC, h.id DESC LIMIT 1) b ON true
           LEFT JOIN LATERAL (SELECT h.id, h.old_cost, h.changed_at FROM product_cost_history h
                               WHERE h.product_id = p.id AND h.changed_at > ap.approved_at
                               ORDER BY h.changed_at ASC, h.id ASC LIMIT 1) a ON true
          WHERE pol.inventory_cost_frozen_at IS NULL AND ${companyFilter}
       ) x
      ORDER BY x.company, x.requisition_number, x.line_id`,
    [c],
  )
  return { rows: rows.rows, historyStarted: started.rows[0]?.started ?? null }
}

const fixable = (r: CostRow): boolean => r.rule === 'history' || r.rule === 'unchanged'

export async function backfillApprovedInventoryCost(
  opts: BackfillOptions,
): Promise<BackfillReport> {
  if (!opts.apply)
    return { applied: false, plan: await planApprovedInventoryCost(pool, opts.company) }
  if (!opts.actorEmail)
    throw new Error('--apply needs --actor-email <the administrator making this change>')
  const actor = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1)`,
    [opts.actorEmail],
  )
  if (!actor.rows[0]) throw new Error(`No user with the email ${opts.actorEmail}`)
  const actorId = actor.rows[0].id

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const plan = await planApprovedInventoryCost(client, opts.company)
    const todo = plan.rows.filter(fixable)

    if (todo.length > 0) {
      const ids = todo.map((r) => r.line_id)
      const costs = todo.map((r) => r.freeze_cost)
      const currencies = todo.map((r) => r.freeze_currency)
      const times = todo.map((r) => r.approved_at)
      // Guarded again in the UPDATE itself (frozen_at still NULL): a line frozen between the plan and now is skipped, not overwritten.
      const updated = await client.query(
        `UPDATE po_lines pol
            SET approved_inventory_cost = v.cost,
                approved_inventory_cost_currency = v.ccy,
                inventory_cost_frozen_at = v.at
           FROM unnest($1::uuid[], $2::numeric[], $3::varchar[], $4::timestamptz[]) AS v(id, cost, ccy, at)
          WHERE pol.id = v.id AND pol.inventory_cost_frozen_at IS NULL`,
        [ids, costs, currencies, times],
      )
      if (updated.rowCount !== todo.length)
        throw new Error(`Expected to freeze ${todo.length} lines, froze ${updated.rowCount}`)

      // Plain SQL, not logAudit: logAudit swallows its own errors, and a failed insert inside the transaction would turn COMMIT into a
      // silent ROLLBACK while this script printed APPLIED (playbook #48).
      await client.query(
        `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values)
         SELECT $1::uuid, v.company_id, 'backfill_approved_inventory_cost', 'po_lines', v.id,
                '{"inventory_cost_frozen_at": null}'::jsonb,
                jsonb_build_object('approved_inventory_cost', v.cost, 'approved_inventory_cost_currency', v.ccy,
                                   'inventory_cost_frozen_at', v.at, 'rule', v.rule)
           FROM unnest($2::uuid[], $3::uuid[], $4::numeric[], $5::varchar[], $6::timestamptz[], $7::text[])
                AS v(id, company_id, cost, ccy, at, rule)`,
        [
          actorId,
          ids,
          todo.map((r) => r.company_id),
          costs,
          currencies,
          times,
          todo.map((r) => r.rule),
        ],
      )
    }
    await client.query('COMMIT')

    // Read the COMMITTED state on a different connection before saying it worked.
    const committed = await planApprovedInventoryCost(pool, opts.company)
    const stillOpen = committed.rows.filter(fixable)
    if (stillOpen.length > 0)
      throw new Error(`${stillOpen.length} lines are still open after COMMIT; check the database`)
    if (todo.length > 0) {
      const audited = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log
          WHERE action = 'backfill_approved_inventory_cost' AND user_id = $1 AND record_id = ANY($2::uuid[])`,
        [actorId, todo.map((r) => r.line_id)],
      )
      if (parseInt(audited.rows[0]?.n ?? '0', 10) < todo.length)
        throw new Error('The audit rows are missing after COMMIT; check the database')
    }
    return { applied: true, plan }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw e
  } finally {
    client.release()
  }
}

function printReport(r: BackfillReport): void {
  const p = r.plan
  console.log(`\nProduct cost history begins: ${p.historyStarted ?? 'never (the table is empty)'}`)
  const rules: CostRule[] = ['history', 'unchanged', 'review', 'unknown']
  const label: Record<CostRule, string> = {
    history: 'rebuilt from the cost history (frozen at the Cost at approval)',
    unchanged:
      'product never changed since the history began (frozen at the live Cost, which is the Cost at approval)',
    review:
      'Cost changed after approval and the old currency is not recorded (LISTED, not changed)',
    unknown: 'approved before the history began (cannot be known, left as it is)',
  }
  for (const rule of rules) {
    const rows = p.rows.filter((x) => x.rule === rule)
    console.log(`\n${label[rule]}: ${rows.length}`)
    const byCompany = new Map<string, number>()
    for (const x of rows) byCompany.set(x.company, (byCompany.get(x.company) ?? 0) + 1)
    for (const [k, v] of byCompany) console.log(`   ${k.padEnd(28)} ${String(v).padStart(5)}`)
    const sample = rule === 'review' ? rows.slice(0, 40) : rows.slice(0, 8)
    for (const x of sample) {
      const detail =
        rule === 'review'
          ? `old ${x.old_cost_before_first_change ?? '-'} (currency not recorded), live ${x.live_cost ?? '-'} ${x.live_currency ?? ''}, first change ${x.first_change_at ?? '?'}`
          : rule === 'unknown'
            ? `live ${x.live_cost ?? '-'} ${x.live_currency ?? ''}`
            : `live ${x.live_cost ?? '-'} ${x.live_currency ?? ''} -> frozen ${x.freeze_cost ?? '-'} ${x.freeze_currency ?? ''}`
      console.log(`   ${x.requisition_number.padEnd(16)} ${(x.sku ?? '?').padEnd(14)} ${detail}`)
    }
    if (rows.length > sample.length) console.log(`   ... and ${rows.length - sample.length} more`)
  }
  console.log(
    `\n${r.applied ? 'APPLIED (verified by a second read)' : 'DRY RUN (nothing written)'}` +
      (r.applied
        ? ''
        : '. Re-run with --apply --actor-email <admin email> to freeze the rebuildable lines.'),
  )
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const valueOf = (flag: string): string | undefined => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const actorEmail = valueOf('--actor-email')
  const company = valueOf('--company')
  try {
    const report = await backfillApprovedInventoryCost({
      apply: args.includes('--apply'),
      ...(actorEmail ? { actorEmail } : {}),
      ...(company ? { company } : {}),
    })
    printReport(report)
    process.exitCode = 0
  } catch (e) {
    console.error(`\nFAILED: ${(e as Error).message}`)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
  process.exit()
}

// Runs only when started from the command line, never when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
