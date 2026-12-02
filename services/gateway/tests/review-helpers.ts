// Shared by the tests that drive a requisition through buying. Since migration 329 the purchase orders are not created when
// the last purchase is recorded: the requisition goes to the organizer's review first (playbook #115). A test that wants the
// purchase orders passes the review the way a user would.
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'

type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

interface AnyCtx {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}

const APPROVER_EMAIL = 'review-helper-approver@fnc-erp.local'

/**
 * A system_admin of `companyId` who is nobody's organizer, for the approval a review needs when the organizer recorded a purchase
 * himself (the single-user fixtures: one admin creates, buys and organizes). One shared user, created on first use.
 */
export async function reviewApprover(companyId: string): Promise<AnyCtx> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [APPROVER_EMAIL],
  )
  return { auth: { companyId, userId: r.rows[0]!.id, role: 'system_admin', module: 'all', sessionId: 'review-helper' } }
}

/**
 * Takes a requisition that is in the organizer review through it: the organizer (or an admin acting for him, `actor`) confirms,
 * or, when a PO Admin is required (he recorded a purchase himself, or something was changed), submits it and `approver` approves.
 * `approver` must be a PO Admin or an admin who is NOT the requisition's organizer; by default a shared helper admin. Does
 * nothing for a requisition that is not in the review, so it is safe to call whether or not the last purchase moved it on.
 */
export async function passReview(reqId: string, actor: AnyCtx, approver?: AnyCtx): Promise<void> {
  const status = (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]?.status
  const who = approver ?? (await reviewApprover(actor.auth.companyId))
  if (status === 'organizer_review') {
    try {
      await M.confirmReview(null, { requisitionId: reqId }, actor)
      return
    } catch (e) {
      if (!/PO Admin must approve/.test(e instanceof Error ? e.message : String(e))) throw e
    }
    await M.submitReviewForApproval(null, { requisitionId: reqId }, actor)
    await M.approveReview(null, { requisitionId: reqId }, who)
  } else if (status === 'review_approval') {
    await M.approveReview(null, { requisitionId: reqId }, who)
  }
}

/**
 * The organizer review now sits BEFORE the approval (playbook #144): a requisition that has been priced and submitted waits in
 * organizer_review until its organizer confirms it. A test that is about something later (buying, the fork, completion) only wants
 * the requisition approved, so this confirms it first when it is waiting there, acting as an admin of the caller's company with
 * the caller's own user id. Does nothing for a requisition that is not waiting in the review.
 */
export async function confirmCheck(reqId: string, ctx: AnyCtx): Promise<void> {
  const status = (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]?.status
  if (status !== 'organizer_review') return
  await M.confirmOrganizerCheck(null, { requisitionId: reqId }, { auth: { ...ctx.auth, role: 'system_admin' } })
}

/**
 * Finish Buying now forks the purchase orders straight to Sourcing (playbook #144), so the old "review after buying" can no longer be
 * entered through the flow. It is still live for a review that was open when this shipped, and its mechanisms (change a purchase,
 * add or remove a line, take from stock, receipts) are what a Finance return uses. A test about those wants that state, so this
 * rebuilds it from a requisition that has just finished buying: the child purchase orders are removed and the requisition is put back
 * into organizer_review with the log saying buying finished there. Does nothing for a requisition that is not in Sourcing.
 */
export async function toLegacyReview(reqId: string, lineIds?: string[]): Promise<void> {
  const status = (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]?.status
  if (status !== 'sourcing') return
  const ids = (await pool.query<{ id: string }>(`SELECT id FROM purchase_orders WHERE requisition_id=$1`, [reqId])).rows.map((r) => r.id)
  // The fork moved each requisition line onto its child PO (and added a line for every further purchase of the same line):
  // delete the added ones, put the original ones back on the requisition, then remove the purchase orders.
  await pool.query(`DELETE FROM po_lines WHERE requisition_id=$1 AND origin_line_id IS NOT NULL`, [reqId])
  await pool.query(`UPDATE po_lines SET po_id=NULL, purchase_id=NULL WHERE requisition_id=$1`, [reqId])
  if (ids.length > 0) {
    await pool.query(`DELETE FROM po_approval_log WHERE po_id = ANY($1::uuid[])`, [ids])
    await pool.query(`DELETE FROM purchase_orders WHERE id = ANY($1::uuid[])`, [ids])
  }
  // the child numbering replaced the requisition's own line numbers
  for (const [i, id] of (lineIds ?? []).entries()) await pool.query(`UPDATE po_lines SET line_number=$2 WHERE id=$1`, [id, i + 1])
  await pool.query(`UPDATE requisitions SET status='organizer_review' WHERE id=$1`, [reqId])
  await pool.query(
    `UPDATE requisition_approval_log SET to_status='organizer_review'
      WHERE id = (SELECT id FROM requisition_approval_log WHERE requisition_id=$1 AND action='finish_buying' ORDER BY created_at DESC, id DESC LIMIT 1)`,
    [reqId],
  )
}
