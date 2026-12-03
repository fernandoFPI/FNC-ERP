// The line total of a purchase (migration 343, playbook #151).
//
// A purchase (`po_line_purchases`) is entered either as a unit price (money = quantity x price, as always) or as the total the
// vendor stated (67,000 for 30 pieces). The second is stored in `line_total` and IS the money of the purchase; the unit price
// becomes a derived reference rounded to four decimals, because 67,000 / 30 has no exact four-decimal price and quantity x that
// price would never come back to 67,000.
//
// ONE rule here, one SQL fragment per question, so the readers cannot drift (the same family as purchaseDiscount.ts).
// Nothing is converted: a total is in the purchase's own currency.

import {
  effectivePriceSql,
  effectiveUnitPrice,
  discountedPriceProblem,
} from './purchaseDiscount.js'

type NumberLike = number | string | null | undefined

/** Half a unit in the last (fourth) decimal: the most a rounded price can be off per unit. */
export const PRICE_ROUNDING = 0.00005

function toNumber(value: NumberLike): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : parseFloat(value)
  return Number.isFinite(n) ? n : null
}

/** Round to the four decimals every money and price column here is stored with. */
export function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000
}

/** The unit price a total works out to, rounded to the four decimals a price is stored with (a reference, never the money). */
export function derivedUnitPrice(total: number, qty: number): number {
  return round4(total / qty)
}

/** What a purchase costs: the typed line total when there is one, otherwise quantity x the price that counts. */
export function purchaseMoney(p: {
  qty: NumberLike
  list: NumberLike
  discounted?: NumberLike
  lineTotal?: NumberLike
}): number {
  const total = toNumber(p.lineTotal)
  if (total !== null) return total
  return (toNumber(p.qty) ?? 0) * effectiveUnitPrice(p.list, p.discounted)
}

/** SQL for the money of a purchase row aliased `alias` (default `plp`). */
export function purchaseMoneySql(alias = 'plp'): string {
  return `COALESCE(${alias}.line_total, ${alias}.qty * ${effectivePriceSql(alias)})`
}

/** The same quantity of a purchase with a different quantity, keeping its unit price: a total scales with the quantity. */
export function scaleLineTotal(total: number, oldQty: number, newQty: number): number {
  return round4((total * newQty) / oldQty)
}

/** A sentence for a typed total that cannot be right, or null. */
export function lineTotalProblem(total: NumberLike): string | null {
  const t = toNumber(total)
  if (t === null) return null
  if (!(t > 0)) return 'The line total must be greater than 0'
  return null
}

/** Do two amounts for `qty` units differ by more than the rounding a four-decimal price can cause? */
export function moneyDiffers(a: number, b: number, qty: number): boolean {
  return Math.abs(a - b) > Math.max(qty, 1) * PRICE_ROUNDING + PRICE_ROUNDING
}

export interface PurchasePriceState {
  qty: number
  list: number
  discounted: number | null
  lineTotal: number | null
}

export interface PurchasePriceChange {
  qty?: number | null | undefined
  list?: number | null | undefined
  /** true when the caller passed the discount argument at all (null then removes it) */
  discountGiven: boolean
  discounted?: number | null | undefined
  lineTotal?: number | null | undefined
}

export interface PurchasePricePlan extends PurchasePriceState {
  money: number
}

/**
 * What a purchase looks like after a change to its quantity, price, discount or total.
 *  - a typed total makes the total the money and derives the unit price from it (no discount: the total already is what was paid);
 *  - a typed unit price or discount puts the purchase back to "quantity x price" (the total is dropped);
 *  - a quantity alone keeps the unit price, so a total scales with it.
 * Throws a sentence when the change is contradictory.
 */
export function planPurchasePrice(
  current: PurchasePriceState,
  change: PurchasePriceChange,
): PurchasePricePlan {
  const qty = change.qty ?? current.qty
  const typedTotal = toNumber(change.lineTotal)
  if (typedTotal !== null) {
    const problem = lineTotalProblem(typedTotal)
    if (problem) throw new Error(problem)
    if (change.list != null)
      throw new Error('Give either the unit price or the line total, not both')
    if (change.discountGiven && change.discounted != null)
      throw new Error('Give either the line total or a price after discount, not both')
    const total = round4(typedTotal)
    return {
      qty,
      list: derivedUnitPrice(total, qty),
      discounted: null,
      lineTotal: total,
      money: total,
    }
  }
  let list = current.list
  let discounted = current.discounted
  let lineTotal = current.lineTotal
  if (change.list != null || change.discountGiven) {
    list = change.list ?? current.list
    discounted = change.discountGiven ? (change.discounted ?? null) : current.discounted
    lineTotal = null
  } else if (lineTotal !== null && Math.abs(qty - current.qty) > PRICE_ROUNDING) {
    lineTotal = scaleLineTotal(lineTotal, current.qty, qty)
    list = derivedUnitPrice(lineTotal, qty)
  }
  const problem = discountedPriceProblem(list, discounted)
  if (problem) throw new Error(problem)
  return {
    qty,
    list,
    discounted,
    lineTotal,
    money: purchaseMoney({ qty, list, discounted, lineTotal }),
  }
}

/**
 * SQL condition (needs `alias` = po_lines in scope): this PO line was bought for a TYPED total, i.e. its total is not just
 * quantity x unit price rounded, yet is within what a rounded four-decimal price can explain. Any other line (price mode,
 * or a total that drifted for another reason) keeps the old per-unit arithmetic, so no existing number changes.
 */
export function typedTotalSql(alias = 'pl'): string {
  return `(${alias}.total_price IS NOT NULL AND ${alias}.qty_ordered > 0 AND COALESCE(${alias}.qty_from_stock, 0) = 0
           AND ROUND(${alias}.qty_ordered * ${alias}.unit_price, 4) <> ${alias}.total_price
           AND ABS(${alias}.total_price - ${alias}.qty_ordered * ${alias}.unit_price)
               <= ${alias}.qty_ordered * ${PRICE_ROUNDING} + ${PRICE_ROUNDING})`
}

/**
 * SQL for the money of `qtyExpr` units of a PO line aliased `alias`: that share of the typed total when the line was bought for
 * one, otherwise quantity x unit price (rounded to four decimals), exactly as before. A full delivery or return of a line
 * bought for 67,000 is therefore exactly 67,000.
 */
export function lineAmountSql(qtyExpr: string, alias = 'pl'): string {
  return `(CASE WHEN ${typedTotalSql(alias)}
               THEN ROUND(${qtyExpr} * ${alias}.total_price / ${alias}.qty_ordered, 4)
               ELSE ROUND(${qtyExpr} * ${alias}.unit_price, 4) END)`
}
