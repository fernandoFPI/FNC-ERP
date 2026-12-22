// The totals of a project invoice, worked out in ONE place for creating and for editing (playbook #195).
//
// Before, creating an invoice saved net payable = gross - discount, while editing recalculated it as gross - retention -
// withholding tax and ignored the discount, so the same invoice got a different amount payable depending on which path last
// touched it (no production invoice had a discount, a tax or a retention yet, so none had diverged). Now:
//   base      = gross - discount (never below zero)
//   retention = base x the invoice's retention %          (held back until released)
//   net       = base - retention                          (what the client owes now)
//   WHT       = base x the WHT rate                       (shown; collected at payment, as before)
// Rounded to four decimals, the way the withholding tax already was.
const round4 = (n: number): number => Math.round(n * 10000) / 10000

export interface InvoiceTotalsInput {
  gross: number
  discountPct: number
  discountAmount: number
  retentionPct: number
  whtApplies: boolean
  whtRate: number
}

export interface InvoiceTotals {
  discountTotal: number
  basePayable: number
  retentionAmount: number
  netPayable: number
  whtAmount: number
}

export function computeInvoiceTotals(i: InvoiceTotalsInput): InvoiceTotals {
  const discountTotal = round4(i.discountAmount + (i.gross * i.discountPct) / 100)
  const basePayable = round4(Math.max(0, i.gross - discountTotal))
  const retentionAmount = round4(basePayable * i.retentionPct)
  const netPayable = round4(basePayable - retentionAmount)
  const whtAmount = i.whtApplies ? round4(basePayable * i.whtRate) : 0
  return { discountTotal, basePayable, retentionAmount, netPayable, whtAmount }
}

/**
 * The retention a request names, as a fraction. Left out (or null) means "no retention" for a new invoice, so callers that
 * keep the stored value on an edit test for `undefined` themselves. A percent of 0 to 100 with at most two decimals
 * (0.1 to 0.0001 as a fraction would otherwise be silently rounded into a different number than the one typed).
 */
export function parseRetentionPct(value: unknown): number {
  if (value === undefined || value === null) return 0
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('The retention must be a number')
  if (value < 0 || value > 1) throw new Error('The retention must be between 0% and 100%')
  const pct = Math.round(value * 1_000_000) / 10_000 // the percent, to avoid float noise from the fraction
  if (Math.abs(pct * 100 - Math.round(pct * 100)) > 1e-6)
    throw new Error('The retention can have at most two decimals of a percent')
  return Math.round(value * 10000) / 10000
}
