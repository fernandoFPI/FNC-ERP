// The line total of a purchase (migration 343, playbook #151). The server decides and stores it
// (`services/gateway/src/lib/purchaseTotal.ts`); this file is the page's mirror, so every screen that shows a purchase's money reads it
// the same way. A purchase is entered either as a unit price (money = quantity x price) or as the TOTAL the vendor charged, which does
// not always divide evenly (67,000 for 30 pieces is 2,233.3333...). A typed total is the exact money of the purchase; the unit price is
// then a rounded reference derived from it. Both are in the purchase's own currency, and nothing is converted.

import { purchaseUnitPrice, type PurchasePrices } from './purchaseDiscount'

type NumberLike = number | string | null | undefined

function toNumber(value: NumberLike): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : parseFloat(value)
  return Number.isFinite(n) ? n : null
}

export interface PurchaseMoneyInput extends PurchasePrices {
  qty: NumberLike
  /** What the vendor charged for the whole quantity, when the buyer typed a total instead of a price. */
  line_total?: NumberLike
}

/** Round to the four decimals every price and money value is stored with. */
export function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000
}

/** True when the buyer typed a total for this purchase (so the unit price is only a derived reference). */
export function hasLineTotal(p: { line_total?: NumberLike }): boolean {
  return toNumber(p.line_total) !== null
}

/** What a purchase costs: its typed total when it has one, otherwise quantity x the price that counts. */
export function purchaseMoney(p: PurchaseMoneyInput): number {
  const total = toNumber(p.line_total)
  if (total !== null) return total
  return (toNumber(p.qty) ?? 0) * purchaseUnitPrice(p)
}

/**
 * The text the unit price box shows for a typed total: the total divided by the quantity, to the four decimals a price is stored
 * with ('' while either is missing or not above zero).
 */
export function derivedUnitPriceText(totalText: string, qtyText: string): string {
  const total = toNumber(totalText)
  const qty = toNumber(qtyText)
  if (total === null || qty === null || !(total > 0) || !(qty > 0)) return ''
  return String(round4(total / qty))
}

/** What is wrong with a typed line total, as a key (the page translates it), or null when it is fine. An empty box means no total. */
export function lineTotalProblem(typed: string): 'zero' | null {
  if (typed.trim() === '') return null
  return parseFloat(typed) > 0 ? null : 'zero'
}

/**
 * The text a Line total box starts with while the buyer has not typed a total: quantity x the price that counts, to four decimals
 * ('' when it cannot be worked out). Typing in the box starts total mode.
 */
export function previewTotalText(qty: number, price: number): string {
  const n = qty * price
  return Number.isFinite(n) && n > 0 ? String(round4(n)) : ''
}
