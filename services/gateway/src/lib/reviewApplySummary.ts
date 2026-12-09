// The log note written when a reopened review is approved and its changes are applied to the purchase order Finance sent back
// (playbook #129, #167). It used to say only "2 line(s) changed, 0 added", so the people reading the Log or the Conversation could
// not tell WHAT changed. Now every change is listed with what it was and what it is, and the reason the organizer gave. Pure
// functions, no database: the resolver collects the facts and this file words them.

export type Num = number | string | null | undefined

const MAX_NOTE_LENGTH = 3000

/** A number the way a person reads it: thousands separators, at most 4 decimals, no trailing zeros. */
export function fmtNum(n: Num): string {
  if (n === null || n === undefined || n === '') return '0'
  const v = typeof n === 'number' ? n : parseFloat(n)
  if (!Number.isFinite(v)) return String(n)
  return v.toLocaleString('en-US', { maximumFractionDigits: 4 })
}

const differs = (a: number, b: number) => Math.abs(a - b) > 0.00005
const withReasons = (reasons: string[]) =>
  reasons.length > 0 ? ` Reason: ${reasons.join(' / ')}` : ''
const label = (name: string | null | undefined) => `"${name && name.trim() ? name.trim() : 'Item'}"`

export interface ChangedLine {
  name: string | null
  oldQty: number
  newQty: number
  oldPrice: number
  newPrice: number
  oldCurrency: string
  newCurrency: string
  /** What the line's total was; null when it had none. */
  oldTotal: number | null
  newTotal: number
  unit?: string | null
  /** The vendor's quoted price when a price after discount is what counts; null for no discount. */
  quotedPrice?: number | null
  reasons: string[]
}

/** One changed line: only the parts that changed, each as "was → now". Returns null when nothing a person would see changed. */
export function describeChangedLine(c: ChangedLine): string | null {
  const parts: string[] = []
  const unit = c.unit && c.unit.trim() ? ` ${c.unit.trim()}` : ''
  if (differs(c.oldQty, c.newQty)) parts.push(`quantity ${fmtNum(c.oldQty)} → ${fmtNum(c.newQty)}${unit}`)
  const currencyChanged = c.oldCurrency !== c.newCurrency
  if (differs(c.oldPrice, c.newPrice) || currencyChanged) {
    parts.push(
      currencyChanged
        ? `price ${fmtNum(c.oldPrice)} ${c.oldCurrency} → ${fmtNum(c.newPrice)} ${c.newCurrency}`
        : `price ${fmtNum(c.oldPrice)} → ${fmtNum(c.newPrice)} ${c.newCurrency}`,
    )
  }
  const oldTotal = c.oldTotal ?? 0
  if (differs(oldTotal, c.newTotal) || currencyChanged) {
    parts.push(
      currencyChanged
        ? `total ${fmtNum(oldTotal)} ${c.oldCurrency} → ${fmtNum(c.newTotal)} ${c.newCurrency}`
        : `total ${fmtNum(oldTotal)} → ${fmtNum(c.newTotal)} ${c.newCurrency}`,
    )
  }
  if (parts.length === 0) return null
  if (c.quotedPrice !== null && c.quotedPrice !== undefined)
    parts.push(`price after discount (the vendor quoted ${fmtNum(c.quotedPrice)})`)
  return `• ${label(c.name)}: ${parts.join('; ')}.${withReasons(c.reasons)}`
}

export function describeReceiptChange(args: {
  name: string | null
  was: string | null
  now: string | null
  reasons: string[]
}): string {
  const was = args.was && args.was.trim() ? args.was.trim() : 'the old photo'
  const now = args.now && args.now.trim() ? `, now ${args.now.trim()}` : ''
  return `• ${label(args.name)}: receipt replaced (was ${was}${now}).${withReasons(args.reasons)}`
}

export function describeAddedLine(args: {
  name: string | null
  qty: number
  unit?: string | null
  price: number
  currency: string
  total: number
  reasons: string[]
}): string {
  const unit = args.unit && args.unit.trim() ? ` ${args.unit.trim()}` : ''
  return (
    `• Added ${label(args.name)}: ${fmtNum(args.qty)}${unit} at ${fmtNum(args.price)} ${args.currency}` +
    ` = ${fmtNum(args.total)} ${args.currency}.${withReasons(args.reasons)}`
  )
}

export function describeMovedToStock(args: { name: string | null; reasons: string[] }): string {
  return `• ${label(args.name)}: no longer bought, covered from stock instead.${withReasons(args.reasons)}`
}

export interface RemovedPurchase {
  vendor?: string | null
  qty?: number | string | null
  price?: number | string | null
  currency?: string | null
  /** Only this purchase was removed; the item itself is still on the order (playbook #172). */
  part?: boolean | null
}

export function describeRemovedLine(args: {
  name: string | null
  qty: Num
  unit?: string | null
  purchases: RemovedPurchase[]
  reason: string | null
}): string {
  const unit = args.unit && args.unit.trim() ? ` ${args.unit.trim()}` : ''
  // one purchase of an item that stays (playbook #172): say so, the item itself is still on the order
  if (args.purchases.length === 1 && args.purchases[0]?.part === true) {
    const p = args.purchases[0]
    const bits = [
      p.qty !== null && p.qty !== undefined ? `${fmtNum(p.qty)}${unit}` : null,
      p.price !== null && p.price !== undefined
        ? `at ${fmtNum(p.price)}${p.currency ? ` ${p.currency}` : ''}`
        : null,
      p.vendor ? `from ${p.vendor}` : null,
    ].filter((x): x is string => x !== null)
    return `• Removed one purchase of ${label(args.name)}: ${bits.join(' ')}. The item stays.${withReasons(args.reason ? [args.reason] : [])}`
  }
  const bought = args.purchases
    .map((p) => {
      const bits = [
        p.qty !== null && p.qty !== undefined ? fmtNum(p.qty) : null,
        p.price !== null && p.price !== undefined
          ? `at ${fmtNum(p.price)}${p.currency ? ` ${p.currency}` : ''}`
          : null,
        p.vendor ? `from ${p.vendor}` : null,
      ].filter((x): x is string => x !== null)
      return bits.join(' ')
    })
    .filter((s) => s !== '')
  const was = bought.length > 0 ? ` It had been bought: ${bought.join('; ')}.` : ''
  return `• Removed ${label(args.name)} (quantity ${fmtNum(args.qty)}${unit}).${was}${withReasons(args.reason ? [args.reason] : [])}`
}

/** The head line, then every change on its own line. A very long list is cut and says how many were left out. */
export function composeApplyNote(head: string, details: string[]): string {
  if (details.length === 0) return head
  let out = head
  let shown = 0
  for (const d of details) {
    if ((out + '\n' + d).length > MAX_NOTE_LENGTH) break
    out += '\n' + d
    shown++
  }
  const left = details.length - shown
  if (left > 0) out += `\n…and ${left} more change${left === 1 ? '' : 's'}`
  return out
}
