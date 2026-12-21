// The retention on a project invoice (playbook #195): a percentage typed by the person (0 to 100, at most two decimals) and
// kept as a fraction (0.1 = 10%). The server judges the same rule (services/gateway/src/lib/invoiceTotals.ts) and works out
// the amounts; this only keeps the box honest and says the figure the way a person reads it.

/** The fraction for a typed percentage, 0 for an empty box, or null when what was typed cannot be used. */
export function parseRetentionText(text: string): number | null {
  const t = text.trim()
  if (t === '') return 0
  const v = Number(t)
  if (!Number.isFinite(v) || v < 0 || v > 100) return null
  if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return null
  return Math.round(v * 100) / 10000
}

/** The box text for a stored fraction: 0.1 gives "10", 0.0333 gives "3.33", none gives "0". */
export function retentionTextFromFraction(fraction: number | null | undefined): string {
  if (!fraction) return '0'
  return String(Number((fraction * 100).toFixed(2)))
}

/** "10%", "3.33%": the percentage as printed, without trailing zeros. */
export function formatRetentionPct(fraction: number | null | undefined): string {
  return `${retentionTextFromFraction(fraction)}%`
}
