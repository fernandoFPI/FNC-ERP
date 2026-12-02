import type { PoolClient } from '@fnc-erp/db'

// Undoing a delivery that went STRAIGHT to the jobsite (recordDirectDelivery, playbook #150). Such a delivery creates no receipt
// row: it adds to po_lines.qty_received and books project cost, so the receipt reversal (reverseReceipt) cannot reach it and the
// only trace was the line's received quantity. The rules live here so the mutation and its tests read the same thing.

/**
 * The statuses a jobsite delivery may be undone in: while goods are being received or audited, and while the order is held for
 * the organizer's review (the case that needs it: a quantity cannot go below what was received). Not from payment pending on:
 * by then Finance has accepted the order and money may have moved.
 */
export const UNDO_DELIVERY_PO_STATUSES: readonly string[] = [
  'approved',
  'bought',
  'goods_received',
  'finance_review',
  'finance_audit',
  'returned_to_organizer',
]

export const UNDO_DELIVERY_REASON_MAX = 500

/** The reason to store (trimmed), or the sentence that refuses it. Judged before anything is read or written. */
export function undoDeliveryReason(reason: string | null | undefined): {
  value: string
  problem: string | null
} {
  const value = (reason ?? '').trim()
  if (value === '') return { value, problem: 'Write the reason for undoing this delivery' }
  if (value.length > UNDO_DELIVERY_REASON_MAX)
    return {
      value,
      problem: `The reason is too long: at most ${UNDO_DELIVERY_REASON_MAX} characters`,
    }
  return { value, problem: null }
}

/** How much of a line's received quantity an undo takes back: above zero, and not more than was received. */
export function planDeliveryUndo(
  received: number,
  qty: number,
): { problem: string | null; remaining: number } {
  if (!(qty > 0)) return { problem: 'The quantity to undo must be above zero', remaining: received }
  if (qty - received > 0.00005)
    return {
      problem: `Only ${received} ${received === 1 ? 'unit was' : 'units were'} received, so ${qty} cannot be undone`,
      remaining: received,
    }
  const remaining = Math.max(0, Math.round((received - qty) * 10000) / 10000)
  return { problem: null, remaining }
}

/**
 * The project cost of the line follows the quantity that is still delivered: nothing left removes the cost row, otherwise
 * the amount keeps the average price the deliveries were booked at (amount x remaining / received), in the row's own
 * currency. Only the line's direct-delivery cost row is touched.
 */
export async function reduceDirectDeliveryCost(
  exec: Pick<PoolClient, 'query'>,
  poLineId: string,
  received: number,
  remaining: number,
): Promise<void> {
  if (remaining <= 0) {
    await exec.query(
      `DELETE FROM project_cost_actuals WHERE source_type = 'po_direct_delivery' AND source_id = $1`,
      [poLineId],
    )
    return
  }
  await exec.query(
    `UPDATE project_cost_actuals
     SET amount = ROUND(amount * $2::numeric / $3::numeric, 4)
     WHERE source_type = 'po_direct_delivery' AND source_id = $1 AND $3::numeric > 0`,
    [poLineId, remaining, received],
  )
}
