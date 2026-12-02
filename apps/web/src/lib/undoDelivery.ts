// Undoing a delivery that went straight to the jobsite (playbook #150). Such a delivery creates no receipt, so the PO's Receipts tab
// had nothing to reverse. The statuses are a mirror of services/gateway/src/lib/undoDirectDelivery.ts (pinned to it by a test: the
// server stays the authority) and the rule for which lines offer the button.

export const UNDO_DELIVERY_PO_STATUSES: readonly string[] = [
  'approved',
  'bought',
  'goods_received',
  'finance_review',
  'finance_audit',
  'returned_to_organizer',
]

export interface UndoableLine {
  id: string
  description: string
  qty_received: number
  uom: string
}

interface LineLike {
  id: string
  description: string | null
  product_name?: string | null
  qty_received: number | string | null
  uom: string
}

interface ReceiptLike {
  status: string
  lines?: { po_line_id: string }[] | null
}

/**
 * The lines of a jobsite PO that have something delivered straight to the jobsite and can have it taken back: received above
 * zero, and not also on a draft or confirmed receipt (that one is reversed from its own Store In page, and the server refuses it).
 */
export function undoableDeliveryLines(lines: LineLike[], receipts: ReceiptLike[]): UndoableLine[] {
  const onReceipt = new Set<string>()
  for (const r of receipts) {
    if (r.status !== 'draft' && r.status !== 'confirmed') continue
    for (const l of r.lines ?? []) onReceipt.add(l.po_line_id)
  }
  return lines
    .filter((l) => !onReceipt.has(l.id))
    .map((l) => ({
      id: l.id,
      description: l.description ?? l.product_name ?? '',
      qty_received: parseFloat(String(l.qty_received ?? '0')) || 0,
      uom: l.uom,
    }))
    .filter((l) => l.qty_received > 0)
}

/** Whether the card is drawn at all: a project PO delivered to the jobsite, in a status that allows it, for someone who may. */
export function canUndoDelivery(args: {
  purpose?: string | null
  deliveryDestination?: string | null
  status: string
  mayReverse: boolean
}): boolean {
  return (
    args.mayReverse &&
    args.purpose === 'project' &&
    args.deliveryDestination === 'jobsite' &&
    UNDO_DELIVERY_PO_STATUSES.includes(args.status)
  )
}
