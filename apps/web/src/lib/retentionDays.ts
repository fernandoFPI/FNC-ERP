// The days after the project closes that a contract's retention falls due (migration 361, playbook #196). The server judges the
// same rule (services/gateway/src/lib/retentionInvoice.ts, parseRetentionDueDays); this keeps the box honest.

export const MAX_RETENTION_DUE_DAYS = 3650

/** The days for a typed value: null for an empty box (no due date), the whole number, or undefined when it cannot be used. */
export function parseRetentionDaysText(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n <= MAX_RETENTION_DUE_DAYS ? n : undefined
}

/** The box text for the stored days: none gives an empty box. */
export function retentionDaysText(days: number | null | undefined): string {
  return days === null || days === undefined ? '' : String(days)
}
