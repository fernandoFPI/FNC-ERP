// Rules for the two things that moved off the New RFQ form (playbook #188): the Bid pricing panel of the
// Bidding tab (Bid Price, Internal Cost Estimate, withholding tax) and the planned start / end dates (set when
// the project is awarded, editable on the Overview). Pure functions, so the resolvers and the tests share one
// definition of what a valid figure or date is.

/** Both money columns are NUMERIC(20,2). */
const MAX_MONEY = 1e15

/**
 * A money figure from an input, or null to clear it. At most two decimals: the column holds two, and quietly
 * rounding what a person typed is how a price changes without anyone noticing, so a third decimal is refused.
 */
export function parseBidMoney(value: unknown, label: string): number | null {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} must be a number`)
  }
  if (value < 0) throw new Error(`${label} cannot be negative`)
  if (value >= MAX_MONEY) throw new Error(`${label} is too large`)
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
    throw new Error(`${label} can have at most two decimals`)
  }
  return Math.round(value * 100) / 100
}

/** A calendar day as YYYY-MM-DD, or null to clear it. Impossible days (31 Feb) are refused. */
export function parseProjectDay(value: unknown, label: string): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${label} must be a date (YYYY-MM-DD)`)
  }
  const [y, m, d] = value.split('-').map(Number)
  const probe = new Date(Date.UTC(y, m - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new Error(`${label} is not a real date`)
  }
  return value
}

/** The end of the project cannot come before its start (the same day is fine). */
export function assertDayOrder(start: string | null, end: string | null): void {
  if (start && end && end < start) {
    throw new Error('The planned end date cannot be before the planned start date')
  }
}

/**
 * The day columns come back from Postgres as plain text ('2026-12-16', see packages/db client.ts), but be
 * defensive about a Date or a timestamp string so the order check never compares apples with pears.
 */
export function dayText(value: unknown): string | null {
  if (value == null) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  const s = String(value)
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}
