// Why the organizer made each change in the review (migration 341, playbook #147). The server sends one row per change
// (`review.change_reasons`); a purchase's edit and receipt reasons hang on the purchase, an added item's and a stock reason on the line.
export interface ReviewChangeReason {
  id: string
  /** purchase_edit and receipt point at a purchase, line_added and stock at a line. */
  kind: string
  target_id: string
  reason: string
  by_name?: string | null
  at?: string | null
}

/** The reasons that belong to a purchase (its edits and receipt changes), oldest first. */
export function reasonsForPurchase(
  reasons: readonly ReviewChangeReason[] | null | undefined,
  purchaseId: string,
): ReviewChangeReason[] {
  return (reasons ?? []).filter(
    (r) => r.target_id === purchaseId && (r.kind === 'purchase_edit' || r.kind === 'receipt'),
  )
}

/** The reasons that belong to a line itself (it was added, or stock was taken for it), oldest first. */
export function reasonsForLineItself(
  reasons: readonly ReviewChangeReason[] | null | undefined,
  lineId: string,
): ReviewChangeReason[] {
  return (reasons ?? []).filter(
    (r) => r.target_id === lineId && (r.kind === 'line_added' || r.kind === 'stock'),
  )
}

/** Every reason for a line: its own, then its purchases'. */
export function reasonsForLine(
  reasons: readonly ReviewChangeReason[] | null | undefined,
  lineId: string,
  purchaseIds: readonly string[],
): ReviewChangeReason[] {
  return [
    ...reasonsForLineItself(reasons, lineId),
    ...purchaseIds.flatMap((id) => reasonsForPurchase(reasons, id)),
  ]
}
