// The retention held on a contract's invoices is billed later, on a retention invoice (migration 361, playbook #196).
//
// WHAT IS "HELD": the retention_amount of an invoice of the contract that has been ISSUED (issued, partial, paid), is not itself
// a retention invoice, and has not been billed yet (retention_billed_invoice_id is NULL). A draft, in review, approved,
// void or cancelled invoice holds nothing: it has not reached the client, or it does not exist any more.
//
// WHEN IT FALLS DUE: the contract's retention_due_days after the day the project closed, worked out in SQL on every read
// (never stored, so a contract whose days change moves its date) in Baghdad's calendar, like every other date shown to people.
// The date is a REMINDER only: Finance may issue the retention invoice at any time (the user's rule).

export const RETENTION_HELD_STATUSES = ['issued', 'partial', 'paid'] as const

/** The statuses of an invoice that still counts as having billed the retention it points at. */
export const RETENTION_INVOICE_LIVE_EXCLUDED = ['void', 'cancelled'] as const

export const MAX_RETENTION_DUE_DAYS = 3650

/**
 * The days after the project closes, from what a person typed or an API sent.
 * undefined: not sent (keep the stored value). null or '': no due date. Otherwise a whole number from 0 to 3650.
 */
export function parseRetentionDueDays(value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value))
    throw new Error('The retention due days must be a whole number')
  if (value < 0 || value > MAX_RETENTION_DUE_DAYS)
    throw new Error(`The retention due days must be between 0 and ${MAX_RETENTION_DUE_DAYS}`)
  return value
}

/**
 * SQL for the due date of the retention, for a query that has the contract as `pc` and the project as `p`:
 * the day the project closed (Baghdad) plus the contract's days, or NULL when the project is not closed or no days are set.
 */
export const RETENTION_DUE_DATE_SQL = `
  CASE WHEN p.status = 'completed' AND p.completed_at IS NOT NULL AND pc.retention_due_days IS NOT NULL
       THEN ((p.completed_at AT TIME ZONE 'Asia/Baghdad')::date + pc.retention_due_days)
  END`

export const RETENTION_CLOSED_ON_SQL = `
  CASE WHEN p.status = 'completed' AND p.completed_at IS NOT NULL
       THEN (p.completed_at AT TIME ZONE 'Asia/Baghdad')::date
  END`

export const RETENTION_TODAY_SQL = `(NOW() AT TIME ZONE 'Asia/Baghdad')::date`

export type SqlRun = (
  sql: string,
  params?: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>

/**
 * The invoices of a contract whose retention is held and not billed yet, oldest first. With `lock`, the rows are locked
 * (FOR UPDATE) so two people pressing the button together bill them once.
 */
/** The conditions that make an invoice's retention "held": $1 company, $2 contract, $3 the statuses that hold it. */
export const RETENTION_HELD_WHERE_SQL = `
  pi.company_id = $1 AND pi.contract_id = $2
  AND NOT pi.is_retention_invoice
  AND pi.retention_billed_invoice_id IS NULL
  AND pi.retention_amount > 0
  AND pi.status = ANY($3::text[])`

export const heldParams = (companyId: string, contractId: string): unknown[] => [
  companyId,
  contractId,
  [...RETENTION_HELD_STATUSES],
]

export async function loadHeldRetentionInvoices(
  run: SqlRun,
  companyId: string,
  contractId: string,
  lock: boolean,
): Promise<Record<string, unknown>[]> {
  const r = await run(
    `SELECT pi.id, pi.invoice_number, pi.invoice_date, pi.currency_code, pi.retention_amount,
            pi.wht_applies, pi.wht_scenario, pi.wht_rate, pi.bank_account_id, pi.payment_type
       FROM project_invoices pi
      WHERE ${RETENTION_HELD_WHERE_SQL}
      ORDER BY pi.invoice_date, pi.invoice_number, pi.id
      ${lock ? 'FOR UPDATE OF pi' : ''}`,
    heldParams(companyId, contractId),
  )
  return r.rows
}

/** Groups rows by currency, in the order the currencies first appear (the rows are already oldest first). */
export function groupByCurrency(
  rows: Record<string, unknown>[],
): { currencyCode: string; rows: Record<string, unknown>[] }[] {
  const out = new Map<string, Record<string, unknown>[]>()
  for (const r of rows) {
    const code = String(r.currency_code ?? 'IQD').trim()
    const list = out.get(code)
    if (list) list.push(r)
    else out.set(code, [r])
  }
  return [...out.entries()].map(([currencyCode, list]) => ({ currencyCode, rows: list }))
}

const dayOf = (v: unknown): string => String(v ?? '').slice(0, 10)

/** The line a source invoice becomes on the retention invoice: which invoice, and when it was made. */
export function retentionLineDescription(row: Record<string, unknown>): string {
  return `Retention held on invoice ${String(row.invoice_number)} (${dayOf(row.invoice_date)})`
}

/**
 * The withholding tax of the retention invoice: copied from the source invoices only when they all agree (the same
 * scenario and rate, all applying); a mixed group starts without one, and Finance decides.
 */
export function agreedWht(rows: Record<string, unknown>[]): {
  applies: boolean
  scenario: string | null
  rate: number
} {
  const none = { applies: false, scenario: null, rate: 0 }
  if (rows.length === 0 || !rows.every((r) => Boolean(r.wht_applies))) return none
  const scenario = String(rows[0]!.wht_scenario ?? '')
  const rate = Number(rows[0]!.wht_rate ?? 0)
  const same = rows.every(
    (r) => String(r.wht_scenario ?? '') === scenario && Number(r.wht_rate ?? 0) === rate,
  )
  return same && scenario ? { applies: true, scenario, rate } : none
}
