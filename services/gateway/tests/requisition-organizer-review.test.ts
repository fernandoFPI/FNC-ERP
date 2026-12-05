// The organizer review step (migration 329, playbook #115): after Items Bought and before any purchase order exists the
// organizer double-checks what was bought. Nothing changed and he did not buy the items himself: he confirms and the purchase
// orders are created. Otherwise a PO Admin (never the organizer) approves first.
//
// Real Postgres, real mutations, and the real schema for the query that runs through ApolloServer; nothing mocked. One user per
// role: the organizer (a plain user), a buyer, a PO Admin (a plain user holding the po_admin position), a stranger, two admins and
// an admin of another company. The flow is driven through direct supply (draft > approval > Items Bought), the shortest way
// to a requisition at Items Bought.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  canActOnReview,
  canApproveReview,
  describeReviewEdit,
  nextReviewOriginals,
  reviewApprovalReason,
  reviewNeedsApproval,
} from '../src/lib/requisitionReview.js'
import { confirmCheck, toLegacyReview } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'org-review-test-'
const CODE_PREFIX = 'ORVTEST-'
const VENDOR_PREFIX = 'ORVTEST-VENDOR-'
const FILE_PREFIX = 'orvtest/'
const EMP_PREFIX = 'ORVTEST-EMP-'

type Who = 'organizer' | 'buyer' | 'poadmin' | 'stranger' | 'admin' | 'admin2' | 'foreignadmin'
const WHO: Who[] = ['organizer', 'buyer', 'poadmin', 'stranger', 'admin', 'admin2', 'foreignadmin']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string
let toleranceBefore: { tolerance_pct: string; tolerance_abs: string; is_provisional: boolean } | null = null

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ADMINS: Who[] = ['admin', 'admin2', 'foreignadmin']
const ctxFor = (who: Who, role?: string, companyId = COMPANY_ID): TestCtx => ({
  auth: {
    companyId,
    userId: userIds[who],
    role: role ?? (ADMINS.includes(who) ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'orv-test',
  },
})
// A plain user cannot create a requisition or record a purchase in this fixture: act as an administrator WITH that user's id.
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')
const foreign = (): TestCtx => ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID)

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut
const Q = resolvers.Query as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>

async function makeReceipt(): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'receipt.jpg','image/jpeg',1024,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userIds.admin, `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return f.rows[0]!.id
}

async function lineIds(reqId: string): Promise<string[]> {
  return (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [reqId])).rows.map(
    (r) => r.id,
  )
}
async function statusOf(reqId: string): Promise<string> {
  return (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]!.status
}
async function purchasesOf(reqId: string) {
  return (
    await pool.query<{
      id: string
      qty: string
      actual_unit_price: string
      over_tolerance: boolean
      tolerance_approved_by: string | null
      review_original_qty: string | null
      review_original_price: string | null
      bought_by: string
    }>(
      `SELECT plp.id, plp.qty, plp.actual_unit_price, plp.over_tolerance, plp.tolerance_approved_by,
              plp.review_original_qty, plp.review_original_price, plp.bought_by
         FROM po_line_purchases plp JOIN po_lines pl ON pl.id = plp.po_line_id
        WHERE pl.requisition_id=$1 ORDER BY pl.line_number`,
      [reqId],
    )
  ).rows
}
async function logActions(reqId: string): Promise<string[]> {
  return (
    await pool.query<{ action: string }>(
      `SELECT action FROM requisition_approval_log WHERE requisition_id=$1 ORDER BY created_at, id`,
      [reqId],
    )
  ).rows.map((r) => r.action)
}
async function childPOs(reqId: string) {
  return (
    await pool.query<{ id: string; status: string; vendor_id: string; total_amount: string | null }>(
      `SELECT id, status, vendor_id, total_amount FROM purchase_orders WHERE requisition_id=$1 ORDER BY created_at`,
      [reqId],
    )
  ).rows
}
async function notices(reqId: string, type: string, expectSome = true) {
  const read = async () =>
    (
      await pool.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM service_outbox WHERE event_type=$1 AND payload->>'requisitionId'=$2`,
        [type, reqId],
      )
    ).rows
  if (!expectSome) return read()
  // one await-ed INSERT per recipient, fire-and-forget: wait until the count stops changing (playbook #35)
  let last = -1
  for (let i = 0; i < 40; i++) {
    const rows = await read()
    if (rows.length > 0 && rows.length === last) return rows
    last = rows.length
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no ${type} notice was written`)
}

interface Bought {
  reqId: string
  lines: string[]
  purchases: string[]
}
// A direct supply requisition with two lines (10 x 12.50 USD each), approved, and BOTH lines bought in full with a receipt:
// line 1 from vendor A, line 2 from vendor B. `by` is who records the purchases. The last purchase takes it to the review.
async function reachReview(by: Who = 'buyer'): Promise<Bought> {
  const created = (await M.createRequisition(
    null,
    {
      input: { reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: [1, 2].map((n) => ({
          description: `Item ${n}`,
          qty: 10,
          unit_price: 12.5,
          uom: 'pc',
          requested_currency_code: 'USD',
        })),
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  await confirmCheck(created.id, ctxFor('admin'))
  await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
  const lines = await lineIds(created.id)
  const purchases: string[] = []
  for (const [i, lineId] of lines.entries()) {
    const p = (await M.recordLinePurchase(
      null,
      {
        input: {
          lineId,
          vendorId: i === 0 ? vendorA : vendorB,
          qty: 10,
          actualUnitPrice: 12.5,
          currencyCode: 'USD',
          receiptFileId: await makeReceipt(),
        },
      },
      asAdmin(by),
    )) as { id: string }
    purchases.push(p.id)
  }
  // the review after buying is only reached through a leftover now (playbook #144): rebuild that state
  await toLegacyReview(created.id, lines)
  return { reqId: created.id, lines, purchases }
}

// The review mutations are called with the user's OWN role: the organizer is a plain user (no admin power), a stranger and a
// buyer have none either, and only 'admin' / 'admin2' are administrators. (asAdmin is only for recording purchases and
// creating requisitions, which a plain user cannot do in this fixture.)
const confirm = (reqId: string, who: Who = 'organizer') => M.confirmReview(null, { requisitionId: reqId }, ctxFor(who))
const submit = (reqId: string, who: Who = 'organizer', notes?: string) =>
  M.submitReviewForApproval(null, { requisitionId: reqId, notes }, ctxFor(who))
const approveR = (reqId: string, who: Who = 'poadmin') => M.approveReview(null, { requisitionId: reqId }, ctxFor(who))
const rejectR = (reqId: string, reason: string, who: Who = 'poadmin') =>
  M.rejectReview(null, { requisitionId: reqId, reason }, ctxFor(who))
const edit = (purchaseId: string, qty?: number, price?: number, who: Who = 'organizer') =>
  M.editReviewPurchase(null, { reason: 'Test reason', purchaseId, qty, actualUnitPrice: price }, ctxFor(who))
const sendBack = (reqId: string, reason: string, purchaseIds?: string[], who: Who = 'organizer') =>
  M.sendBackToBuying(null, { requisitionId: reqId, reason, purchaseIds }, ctxFor(who))

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`
  const params = [COMPANY_ID, `${EMAIL_PREFIX}%`]
  await pool.query(
    `DELETE FROM po_line_purchases WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}) OR po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs})))`,
    params,
  )
  await pool.query(`DELETE FROM document_attachments WHERE file_id IN (SELECT id FROM files WHERE file_key LIKE $1)`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
  await pool.query(
    `DELETE FROM service_outbox WHERE payload->>'requisitionId' IN (SELECT id::text FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2))`,
    params,
  )
  await pool.query(`DELETE FROM po_edit_requests WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM purchase_orders WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`, params)
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM vendors WHERE company_id=$1 AND name LIKE $2`, [COMPANY_ID, `${VENDOR_PREFIX}%`])
  await pool.query(
    `DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE employee_number LIKE $1)`,
    [`${EMP_PREFIX}%`],
  )
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${EMP_PREFIX}%`])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  // the organizer must be reachable by the notifier, the PO Admin holds the position; both active users
  const emp = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Poadmin','Tester',CURRENT_DATE,$3) RETURNING id`,
    [COMPANY_ID, userIds.poadmin, `${EMP_PREFIX}poadmin`],
  )
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, department_id, branch_id, is_active, assigned_by)
     VALUES ($1,$2,'po_admin',NULL,NULL,true,$3)`,
    [COMPANY_ID, emp.rows[0]!.id, userIds.admin],
  )
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Review test project','approved',$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
    )
  ).rows[0]!.id
  const vendor = async (n: string) =>
    (
      await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`, [
        COMPANY_ID,
        `${VENDOR_PREFIX}${n}-${Date.now()}`,
      ])
    ).rows[0]!.id
  vendorA = await vendor('A')
  vendorB = await vendor('B')
  // 5% or 1 USD, whichever is less: an estimate of 12.50 tolerates up to 13.125 and no more.
  const before = await pool.query(
    `SELECT tolerance_pct, tolerance_abs, is_provisional FROM company_price_tolerance WHERE company_id=$1 AND currency_code='USD'`,
    [COMPANY_ID],
  )
  toleranceBefore = before.rows[0] ?? null
  await pool.query(
    `INSERT INTO company_price_tolerance (company_id, currency_code, tolerance_pct, tolerance_abs, is_provisional)
     VALUES ($1,'USD',5,1,true)
     ON CONFLICT (company_id, currency_code) DO UPDATE SET tolerance_pct=5, tolerance_abs=1`,
    [COMPANY_ID],
  )
})

afterAll(async () => {
  await cleanup()
  if (toleranceBefore) {
    await pool.query(
      `UPDATE company_price_tolerance SET tolerance_pct=$2, tolerance_abs=$3, is_provisional=$4 WHERE company_id=$1 AND currency_code='USD'`,
      [COMPANY_ID, toleranceBefore.tolerance_pct, toleranceBefore.tolerance_abs, toleranceBefore.is_provisional],
    )
  } else {
    await pool.query(`DELETE FROM company_price_tolerance WHERE company_id=$1 AND currency_code='USD'`, [COMPANY_ID])
  }
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the rules in lib/requisitionReview.ts', () => {
  it('lets the organizer or an admin act, nobody else', () => {
    expect(canActOnReview({ callerId: 'o', callerIsAdmin: false, organizerId: 'o' })).toBe(true)
    expect(canActOnReview({ callerId: 'a', callerIsAdmin: true, organizerId: 'o' })).toBe(true)
    expect(canActOnReview({ callerId: 's', callerIsAdmin: false, organizerId: 'o' })).toBe(false)
    expect(canActOnReview({ callerId: 's', callerIsAdmin: false, organizerId: null })).toBe(false)
  })

  it('lets a PO Admin or an admin approve, the organizer too when he is one of them, but not an organizer who is neither', () => {
    const base = { organizerId: 'o' }
    expect(canApproveReview({ ...base, callerId: 'p', callerIsAdmin: false, callerIsPoAdmin: true })).toBe(true)
    expect(canApproveReview({ ...base, callerId: 'a', callerIsAdmin: true, callerIsPoAdmin: false })).toBe(true)
    expect(canApproveReview({ ...base, callerId: 's', callerIsAdmin: false, callerIsPoAdmin: false })).toBe(false)
    expect(canApproveReview({ ...base, callerId: 'o', callerIsAdmin: true, callerIsPoAdmin: false })).toBe(true)
    expect(canApproveReview({ ...base, callerId: 'o', callerIsAdmin: false, callerIsPoAdmin: true })).toBe(true)
    expect(canApproveReview({ ...base, callerId: 'o', callerIsAdmin: false, callerIsPoAdmin: false })).toBe(false)
  })

  it('needs a PO Admin for a change, for the organizer\'s own purchases and for a missing tolerance sign-off', () => {
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 0, stocked: 0 })).toBe(false)
    expect(reviewNeedsApproval({ edited: 1, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 0, stocked: 0 })).toBe(true)
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 2, unsignedTolerance: 0, added: 0, removed: 0, stocked: 0 })).toBe(true)
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 0, unsignedTolerance: 1, added: 0, removed: 0, stocked: 0 })).toBe(true)
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 1, removed: 0, stocked: 0 })).toBe(true)
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 1, stocked: 0 })).toBe(true)
    expect(reviewNeedsApproval({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 0, stocked: 1 })).toBe(true)
    expect(reviewApprovalReason({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 0, stocked: 2 })).toBe('2 items were taken from stock')
    expect(reviewApprovalReason({ edited: 0, organizerBought: 0, unsignedTolerance: 0, added: 0, removed: 0, stocked: 0 })).toBeNull()
    expect(reviewApprovalReason({ edited: 2, organizerBought: 1, unsignedTolerance: 1, added: 0, removed: 0, stocked: 0 })).toBe(
      '2 purchases were changed; the organizer recorded a purchase himself; 1 over-tolerance purchase needs a sign-off',
    )
  })

  it('remembers what a purchase held when the review began, and an edit back is no change', () => {
    const current = { qty: 10, price: 12.5 }
    const first = nextReviewOriginals({ current, originals: { qty: null, price: null }, next: { qty: 8, price: 12.5 } })
    expect(first).toEqual({ qty: 10, price: 12.5, currency: null })
    // a second edit keeps the FIRST "was"
    const second = nextReviewOriginals({ current: { qty: 8, price: 12.5 }, originals: first, next: { qty: 8, price: 14 } })
    expect(second).toEqual({ qty: 10, price: 12.5, currency: null })
    // back to the originals: unchanged
    const back = nextReviewOriginals({ current: { qty: 8, price: 14 }, originals: second, next: { qty: 10, price: 12.5 } })
    expect(back).toEqual({ qty: null, price: null, currency: null })
  })

  it('words an edit for the Log', () => {
    expect(
      describeReviewEdit({ description: 'Pipe', currency: 'USD', before: { qty: 10, price: 12.5 }, after: { qty: 8, price: 14 } }),
    ).toBe('Pipe: qty 10 → 8, price 12.5 → 14 USD')
    expect(
      describeReviewEdit({ description: '', currency: 'USD', before: { qty: 10, price: 12.5 }, after: { qty: 10, price: 13 } }),
    ).toBe('Item: price 12.5 → 13 USD')
  })
})

describe('after the last purchase the requisition goes to the organizer, and no purchase order exists yet', () => {
  it('moves to organizer_review, forks nothing, logs finish_buying and tells the organizer', async () => {
    const b = await reachReview()
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    expect(await childPOs(b.reqId)).toHaveLength(0)
    expect(await logActions(b.reqId)).toContain('finish_buying')
    const notes = await notices(b.reqId, 'REQ_REVIEW_REQUIRED')
    expect(notes).toHaveLength(1)
    expect(notes[0]!.payload.userId).toBe(userIds.organizer)
    expect(notes[0]!.payload.requisitionId).toBe(b.reqId)
    expect(notes[0]!.payload).not.toHaveProperty('poId')
  })

  it('the manual Finish Buying button on a requisition that has already moved on returns it unchanged', async () => {
    const b = await reachReview()
    const out = (await M.finishBuyingRequisition(null, { id: b.reqId }, ctxFor('admin'))) as { status: string }
    expect(out.status).toBe('organizer_review')
    expect(await childPOs(b.reqId)).toHaveLength(0)
  })

  it('a requisition with nothing bought (every line marked short) goes straight to Sourcing and forks nothing', async () => {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [{ description: 'Short item', qty: 5, unit_price: 3, uom: 'pc', requested_currency_code: 'USD' }],
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    await confirmCheck(created.id, ctxFor('admin'))
    await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
    const [lineId] = await lineIds(created.id)
    await M.markRequisitionLineShort(null, { lineId, reason: 'vendor has none' }, ctxFor('admin'))
    // the review is before the approval now (playbook #144): finishing buying goes straight to Sourcing and forks nothing
    expect(await statusOf(created.id)).toBe('sourcing')
    expect(await childPOs(created.id)).toHaveLength(0)
  })
})

describe('confirming without changes', () => {
  it('the organizer confirms: one child purchase order per vendor is created and the requisition moves to Sourcing', async () => {
    const b = await reachReview()
    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    const pos = await childPOs(b.reqId)
    expect(pos.map((p) => p.vendor_id).sort()).toEqual([vendorA, vendorB].sort())
    expect(pos.every((p) => p.status === 'bought')).toBe(true)
    expect(await logActions(b.reqId)).toContain('confirm_review')
  })

  it('an admin may confirm for the organizer; a stranger and a plain buyer may not; another company\'s admin does not even find it', async () => {
    const strangerReq = await reachReview()
    await expect(confirm(strangerReq.reqId, 'stranger')).rejects.toThrow(/organizer, or an admin/)
    await expect(confirm(strangerReq.reqId, 'buyer')).rejects.toThrow(/organizer, or an admin/)
    await expect(M.confirmReview(null, { requisitionId: strangerReq.reqId }, foreign())).rejects.toThrow('Requisition not found')
    expect(await statusOf(strangerReq.reqId)).toBe('organizer_review')
    await M.confirmReview(null, { requisitionId: strangerReq.reqId }, ctxFor('admin2'))
    expect(await statusOf(strangerReq.reqId)).toBe('sourcing')
  })

  it('refuses a requisition that is not in the review, in words', async () => {
    const b = await reachReview()
    await confirm(b.reqId)
    await expect(confirm(b.reqId)).rejects.toThrow(/'sourcing', not in Organizer Review/)
  })

  it('two confirms at once create the purchase orders once (the loser is refused)', async () => {
    const b = await reachReview()
    const results = await Promise.allSettled([confirm(b.reqId), confirm(b.reqId, 'organizer')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await childPOs(b.reqId)).toHaveLength(2)
  })

  it('a line bought for less than was ordered is a change for the PO Admin, not a refusal (playbook #116)', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, 6)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve/)
    await submit(b.reqId)
    expect(await statusOf(b.reqId)).toBe('review_approval')
  })
})

describe('changing a purchase', () => {
  it('stores the new quantity and price, keeps what it was, and logs it', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    const [p] = await purchasesOf(b.reqId)
    expect(Number(p!.actual_unit_price)).toBeCloseTo(12.9, 4)
    expect(Number(p!.review_original_price)).toBeCloseTo(12.5, 4)
    expect(Number(p!.review_original_qty)).toBeCloseTo(10, 4)
    const log = await pool.query<{ notes: string }>(
      `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='review_purchase_edited'`,
      [b.reqId],
    )
    expect(log.rows[0]!.notes).toBe('Item 1: price 12.5 → 12.9 USD. Reason: Test reason')
  })

  it('a second edit keeps the first "was"; editing back to the original clears it, so the review needs nobody again', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await edit(b.purchases[0]!, undefined, 13)
    expect(Number((await purchasesOf(b.reqId))[0]!.review_original_price)).toBeCloseTo(12.5, 4)
    await edit(b.purchases[0]!, undefined, 12.5)
    const [p] = await purchasesOf(b.reqId)
    expect(p!.review_original_price).toBeNull()
    expect(p!.review_original_qty).toBeNull()
    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })

  it('moves quantity between two purchases of one split line with two edits', async () => {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [{ description: 'Split item', qty: 10, unit_price: 12.5, uom: 'pc', requested_currency_code: 'USD' }],
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    await confirmCheck(created.id, ctxFor('admin'))
    await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
    const [lineId] = await lineIds(created.id)
    const buyPart = async (vendorId: string, qty: number) =>
      (await M.recordLinePurchase(
        null,
        { input: { lineId, vendorId, qty, actualUnitPrice: 12.5, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
        ctxFor('buyer', 'system_admin'),
      )) as { id: string }
    const a = await buyPart(vendorA, 6)
    const bb = await buyPart(vendorB, 4)
    await toLegacyReview(created.id, [lineId])
    expect(await statusOf(created.id)).toBe('organizer_review')
    await edit(a.id, 5)
    await edit(bb.id, 5)
    const rows = await purchasesOf(created.id)
    expect(rows.map((r) => Number(r.qty)).sort()).toEqual([5, 5])
    await expect(M.confirmReview(null, { requisitionId: created.id }, asAdmin('organizer'))).rejects.toThrow(/PO Admin must approve/)
  })

  it('refuses a zero or negative number, a no-op and an empty edit (more than was ordered is allowed: playbook #116)', async () => {
    const b = await reachReview()
    await expect(edit(b.purchases[0]!, 0)).rejects.toThrow(/greater than 0/)
    await expect(edit(b.purchases[0]!, undefined, -1)).rejects.toThrow(/greater than 0/)
    await expect(edit(b.purchases[0]!, 10, 12.5)).rejects.toThrow(/nothing to change/)
    await expect(M.editReviewPurchase(null, { reason: 'Test reason', purchaseId: b.purchases[0] }, asAdmin('organizer'))).rejects.toThrow(/new quantity, a new price, a line total, a price after discount or a new currency/)
  })

  it('only the organizer or an admin may change it, and only in the review', async () => {
    const b = await reachReview()
    await expect(edit(b.purchases[0]!, 9, undefined, 'stranger')).rejects.toThrow(/organizer, or an admin/)
    await expect(edit(b.purchases[0]!, 9, undefined, 'buyer')).rejects.toThrow(/organizer, or an admin/)
    await expect(M.editReviewPurchase(null, { reason: 'Test reason', purchaseId: b.purchases[0], qty: 9 }, foreign())).rejects.toThrow('Purchase entry not found')
    await edit(b.purchases[0]!, undefined, 12.6, 'admin2')
    await submit(b.reqId)
    await expect(edit(b.purchases[0]!, undefined, 12.7)).rejects.toThrow(/only while the requisition is in Organizer Review/)
  })

  it('a price above the approved ceiling plus tolerance is flagged again, unsigned, and a lower price clears it', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 14)
    let [p] = await purchasesOf(b.reqId)
    expect(p!.over_tolerance).toBe(true)
    expect(p!.tolerance_approved_by).toBeNull()
    await edit(b.purchases[0]!, undefined, 12.6)
    ;[p] = await purchasesOf(b.reqId)
    expect(p!.over_tolerance).toBe(false)
  })
})

describe('a purchase that was already signed off at Items Bought', () => {
  it('keeps its sign-off when only the quantity changes, and loses it when the price changes', async () => {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [{ description: 'Signed item', qty: 10, unit_price: 12.5, uom: 'pc', requested_currency_code: 'USD' }],
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    await confirmCheck(created.id, ctxFor('admin'))
    await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
    const [lineId] = await lineIds(created.id)
    // 13.30 is above the 13.125 ceiling: flagged, and it waits for a supervisor other than the buyer
    const bought = (await M.recordLinePurchase(
      null,
      { input: { lineId, vendorId: vendorA, qty: 10, actualUnitPrice: 13.3, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
      asAdmin('buyer'),
    )) as { id: string; over_tolerance: boolean }
    expect(bought.over_tolerance).toBe(true)
    expect(await statusOf(created.id)).toBe('items_bought')
    await M.approveTolerancePurchase(null, { purchaseId: bought.id }, ctxFor('admin2'))
    await toLegacyReview(created.id, [lineId])
    expect(await statusOf(created.id)).toBe('organizer_review')

    await edit(bought.id, 9)
    let [p] = await purchasesOf(created.id)
    expect(p!.over_tolerance).toBe(true)
    expect(p!.tolerance_approved_by).toBe(userIds.admin2)

    await edit(bought.id, undefined, 13.4)
    ;[p] = await purchasesOf(created.id)
    expect(p!.over_tolerance).toBe(true)
    expect(p!.tolerance_approved_by).toBeNull()
  })
})

describe('asking a PO Admin', () => {
  it('a change cannot be confirmed alone: it is submitted, the requisition waits, and the approvers are told (never the organizer)', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve this first \(1 purchase was changed\)/)
    await submit(b.reqId, 'organizer', 'supplier raised the price')
    expect(await statusOf(b.reqId)).toBe('review_approval')
    expect(await childPOs(b.reqId)).toHaveLength(0)
    const notes = await notices(b.reqId, 'REQ_REVIEW_APPROVAL_REQUIRED')
    const recipients = notes.map((n) => n.payload.userId)
    expect(recipients).toContain(userIds.poadmin)
    expect(recipients).not.toContain(userIds.organizer)
    expect(recipients).not.toContain(userIds.foreignadmin)
    const log = await pool.query<{ notes: string }>(
      `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='submit_review'`,
      [b.reqId],
    )
    expect(log.rows[0]!.notes).toBe('1 purchase was changed. supplier raised the price')
  })

  it('refuses to submit when nothing needs a PO Admin, and to confirm while it waits', async () => {
    const clean = await reachReview()
    await expect(submit(clean.reqId)).rejects.toThrow(/confirm the review instead/)
    const waiting = await reachReview()
    await edit(waiting.purchases[0]!, undefined, 12.9)
    await submit(waiting.reqId)
    await expect(confirm(waiting.reqId)).rejects.toThrow(/not in Organizer Review/)
  })

  it('a requisition whose purchases the organizer recorded himself always needs a PO Admin, even with no change', async () => {
    const b = await reachReview('organizer')
    await expect(confirm(b.reqId)).rejects.toThrow(/the organizer recorded 2 purchases himself/)
    await submit(b.reqId)
    expect(await statusOf(b.reqId)).toBe('review_approval')
    await approveR(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })

  it('a mix is judged by what the organizer recorded: his one purchase is enough', async () => {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [1, 2].map((n) => ({ description: `Mixed ${n}`, qty: 4, unit_price: 5, uom: 'pc', requested_currency_code: 'USD' })),
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    await confirmCheck(created.id, ctxFor('admin'))
    await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
    const lines = await lineIds(created.id)
    for (const [i, lineId] of lines.entries()) {
      await M.recordLinePurchase(
        null,
        { input: { lineId, vendorId: vendorA, qty: 4, actualUnitPrice: 5, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
        asAdmin(i === 0 ? 'buyer' : 'organizer'),
      )
    }
    await toLegacyReview(created.id, lines)
    await expect(confirm(created.id)).rejects.toThrow(/the organizer recorded a purchase himself/)
  })
})

describe('the PO Admin decides', () => {
  it('approves: the purchase orders are created from the CHANGED values and the requisition moves to Sourcing', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 13)
    await edit(b.purchases[1]!, undefined, 12.6)
    await submit(b.reqId)
    await approveR(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    const pos = await childPOs(b.reqId)
    expect(pos).toHaveLength(2)
    const lineOf = async (vendorId: string) =>
      (
        await pool.query<{ qty_ordered: string; unit_price: string }>(
          `SELECT pl.qty_ordered, pl.unit_price FROM po_lines pl JOIN purchase_orders po ON po.id=pl.po_id
            WHERE po.requisition_id=$1 AND po.vendor_id=$2`,
          [b.reqId, vendorId],
        )
      ).rows[0]!
    const lineA = await lineOf(vendorA)
    const lineB = await lineOf(vendorB)
    expect(Number(lineA.qty_ordered)).toBeCloseTo(10, 4)
    expect(Number(lineA.unit_price)).toBeCloseTo(13, 4)
    expect(Number(lineB.unit_price)).toBeCloseTo(12.6, 4)
    const log = await pool.query<{ actor_position: string | null }>(
      `SELECT actor_position FROM requisition_approval_log WHERE requisition_id=$1 AND action='approve_review'`,
      [b.reqId],
    )
    expect(log.rows[0]!.actor_position).toBe('po_admin')
    const decided = await notices(b.reqId, 'REQ_REVIEW_DECIDED')
    expect(decided[0]!.payload.userId).toBe(userIds.organizer)
  })

  it('an admin may approve too; an organizer who is neither admin nor PO Admin may not; a stranger may not; another company cannot find it', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.8)
    await submit(b.reqId)
    await expect(approveR(b.reqId, 'organizer')).rejects.toThrow(/PO Admin or an admin/)
    await expect(approveR(b.reqId, 'stranger')).rejects.toThrow(/PO Admin or an admin/)
    await expect(approveR(b.reqId, 'buyer')).rejects.toThrow(/PO Admin or an admin/)
    await expect(M.approveReview(null, { requisitionId: b.reqId }, foreign())).rejects.toThrow('Requisition not found')
    expect(await statusOf(b.reqId)).toBe('review_approval')
    await M.approveReview(null, { requisitionId: b.reqId }, ctxFor('admin2'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })

  it('an organizer who is an admin may approve (and send back) his own review', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.8, 'organizer')
    await submit(b.reqId)
    await M.approveReview(null, { requisitionId: b.reqId }, asAdmin('organizer'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
    const again = await reachReview()
    await edit(again.purchases[0]!, undefined, 12.8, 'organizer')
    await submit(again.reqId)
    await M.rejectReview(null, { requisitionId: again.reqId, reason: 'Checking again' }, asAdmin('organizer'))
    expect(await statusOf(again.reqId)).toBe('organizer_review')
  })

  it('approving signs off the over-tolerance purchase an edit brought back, together with creating the purchase orders', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 14)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve this first \(1 purchase was changed; 1 over-tolerance/)
    await submit(b.reqId)
    await approveR(b.reqId)
    // after the fork both purchases are on line 1 of their own purchase order, so find the edited one by id, not by position
    const p = (await purchasesOf(b.reqId)).find((r) => r.id === b.purchases[0])
    expect(p!.over_tolerance).toBe(true)
    expect(p!.tolerance_approved_by).toBe(userIds.poadmin)
  })

  it('rejects with a reason: back to the organizer, what he changed is kept, and he is told', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await submit(b.reqId)
    await expect(rejectR(b.reqId, '   ')).rejects.toThrow(/reason is required/)
    await expect(rejectR(b.reqId, 'no', 'stranger')).rejects.toThrow(/PO Admin or an admin/)
    await rejectR(b.reqId, 'Price is too high, ask the vendor again')
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    expect(Number((await purchasesOf(b.reqId))[0]!.actual_unit_price)).toBeCloseTo(12.9, 4)
    const decided = await notices(b.reqId, 'REQ_REVIEW_DECIDED')
    expect(decided.some((n) => String(n.payload.body).includes('Price is too high'))).toBe(true)
    const seen = (await Q.requisition(null, { id: b.reqId }, asAdmin('organizer'))) as {
      review: { last_rejection: { reason: string } | null }
    }
    expect(seen.review.last_rejection?.reason).toBe('Price is too high, ask the vendor again')
    // he may edit again and submit again
    await edit(b.purchases[0]!, undefined, 12.5)
    expect(await statusOf(b.reqId)).toBe('organizer_review')
  })
})

describe('sending the requisition back to the buyers', () => {
  it('with a reason and the purchases to record again: they are removed with their receipts, the buyers are told, and it comes back by itself', async () => {
    const b = await reachReview()
    // the edited purchase STAYS (the other one is removed): its "was" markers stay too, a change is still a change
    await edit(b.purchases[1]!, undefined, 12.9)
    expect((await purchasesOf(b.reqId))[1]!.review_original_price).not.toBeNull()
    await expect(sendBack(b.reqId, '  ')).rejects.toThrow(/reason is required/)
    await expect(sendBack(b.reqId, 'wrong vendor', undefined, 'stranger')).rejects.toThrow(/organizer, or an admin/)
    await sendBack(b.reqId, 'Wrong vendor on item 1', [b.purchases[0]!])
    expect(await statusOf(b.reqId)).toBe('items_bought')
    const rows = await purchasesOf(b.reqId)
    expect(rows).toHaveLength(1)
    expect(Number(rows[0]!.review_original_price)).toBeCloseTo(12.5, 4)
    expect(Number(rows[0]!.review_original_qty)).toBeCloseTo(10, 4)
    expect(Number(rows[0]!.actual_unit_price)).toBeCloseTo(12.9, 4) // the edited value itself is kept
    const attachments = await pool.query(`SELECT 1 FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1`, [b.purchases[0]])
    expect(attachments.rows).toHaveLength(0)
    const told = await notices(b.reqId, 'REQ_SENT_BACK_TO_BUYING')
    expect(told.map((n) => n.payload.userId)).toContain(userIds.buyer)
    expect(String(told[0]!.payload.body)).toContain('Wrong vendor on item 1')
    // the buyer records it again: back to the review by itself
    await M.recordLinePurchase(
      null,
      { input: { lineId: b.lines[0], vendorId: vendorB, qty: 10, actualUnitPrice: 12.5, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
      ctxFor('buyer', 'system_admin'),
    )
    expect(await statusOf(b.reqId)).toBe('organizer_review')
  })

  it('refuses a purchase that belongs to another requisition, and removes nothing', async () => {
    const one = await reachReview()
    const two = await reachReview()
    await expect(sendBack(one.reqId, 'x', [two.purchases[0]!])).rejects.toThrow(/does not belong to this requisition/)
    expect(await statusOf(one.reqId)).toBe('organizer_review')
    expect(await purchasesOf(two.reqId)).toHaveLength(2)
  })

  it('without removing anything it returns to Items Bought, and Finish Buying then forks to Sourcing (nothing changed, so no approval is owed)', async () => {
    const b = await reachReview()
    await sendBack(b.reqId, 'Receipt photo is unreadable')
    expect(await statusOf(b.reqId)).toBe('items_bought')
    await M.finishBuyingRequisition(null, { id: b.reqId }, ctxFor('admin'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
    expect(await childPOs(b.reqId)).toHaveLength(2)
  })

  it('is not possible once the PO Admin has it, only after he rejects', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await submit(b.reqId)
    await expect(sendBack(b.reqId, 'x')).rejects.toThrow(/not in Organizer Review/)
  })
})

describe('what the page reads', () => {
  it('review is filled in the two review statuses only, with per-currency totals that never add across currencies', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 13)
    const seen = (await Q.requisition(null, { id: b.reqId }, asAdmin('organizer'))) as {
      review: {
        needs_approval: boolean
        approval_reason: string
        edited_count: number
        caller_can_edit: boolean
        caller_can_approve: boolean
        totals: { currency_code: string; was: string; now: string; purchases: number }[]
      } | null
    }
    expect(seen.review).not.toBeNull()
    expect(seen.review!.needs_approval).toBe(true)
    expect(seen.review!.edited_count).toBe(1)
    expect(seen.review!.caller_can_edit).toBe(true)
    expect(seen.review!.caller_can_approve).toBe(false)
    expect(seen.review!.totals).toHaveLength(1)
    const t = seen.review!.totals[0]!
    expect(t.currency_code).toBe('USD')
    expect(Number(t.was)).toBeCloseTo(250, 4) // 10 x 12.50 twice
    expect(Number(t.now)).toBeCloseTo(10 * 13 + 125, 4)
    expect(t.purchases).toBe(2)

    const forStranger = (await Q.requisition(null, { id: b.reqId }, ctxFor('stranger'))) as { review: { caller_can_edit: boolean } | null }
    expect(forStranger.review?.caller_can_edit).toBe(false)

    await submit(b.reqId)
    const forPoAdmin = (await Q.requisition(null, { id: b.reqId }, ctxFor('poadmin'))) as {
      review: { caller_can_edit: boolean; caller_can_approve: boolean }
    }
    expect(forPoAdmin.review.caller_can_approve).toBe(true)
    expect(forPoAdmin.review.caller_can_edit).toBe(false)
    const forOrganizer = (await Q.requisition(null, { id: b.reqId }, asAdmin('organizer'))) as {
      review: { caller_can_approve: boolean; caller_can_edit: boolean }
    }
    // an organizer who is an admin may approve his own review (2026-11-25), so the flag is true for him
    expect(forOrganizer.review.caller_can_approve).toBe(true)
    // while a PO Admin holds it the organizer can no longer change anything (even as an admin)
    expect(forOrganizer.review.caller_can_edit).toBe(false)

    await approveR(b.reqId)
    const done = (await Q.requisition(null, { id: b.reqId }, ctxFor('admin'))) as { review: unknown }
    expect(done.review).toBeNull()
  })

  it('every field of the review and of a purchase\'s "was" values is in the real schema (a field the schema lacks nulls the page)', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    const res = await server.executeOperation(
      {
        query: `query($id: ID!) { requisition(id: $id) {
          id status
          review { needs_approval approval_reason edited_count organizer_bought_count unsigned_tolerance_count
                   caller_can_edit caller_can_approve last_rejection { reason by_name at }
                   totals { currency_code was now purchases } }
          lines { purchases { id qty actual_unit_price review_original_qty review_original_price receipt_filename } }
        } }`,
        variables: { id: b.reqId },
      },
      { contextValue: asAdmin('organizer') },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    const data = res.body.singleResult.data as {
      requisition: { review: { edited_count: number }; lines: { purchases: { review_original_price: string | null }[] }[] }
    }
    expect(data.requisition.review.edited_count).toBe(1)
    expect(Number(data.requisition.lines[0]!.purchases[0]!.review_original_price)).toBeCloseTo(12.5, 4)
  })

  it('the new mutations are in the real schema with the arguments the page sends', async () => {
    const b = await reachReview()
    const res = await server.executeOperation(
      {
        query: `mutation($id: ID!, $p: ID!) {
          editReviewPurchase(purchaseId: $p, qty: 9, reason: "probe") { id qty }
          confirmReviewProbe: sendBackToBuying(requisitionId: $id, reason: "probe", purchaseIds: []) { id status }
        }`,
        variables: { id: b.reqId, p: b.purchases[0] },
      },
      { contextValue: asAdmin('organizer') },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    expect(await statusOf(b.reqId)).toBe('items_bought')
  })
})

describe('flagging lines when the approver sends the review back', () => {
  const flagRow = async (lineId: string) =>
    (
      await pool.query<{
        flag_reason: string | null
        flagged_from_status: string | null
        flagged_by: string | null
        flag_addressed_at: string | null
        flag_resolved_at: string | null
      }>(
        `SELECT flag_reason, flagged_from_status, flagged_by, flag_addressed_at, flag_resolved_at FROM po_lines WHERE id=$1`,
        [lineId],
      )
    ).rows[0]!
  const rejectWithFlags = (
    reqId: string,
    lineFlags: { lineId: string; reason: string }[] | null | undefined,
    who: Who = 'poadmin',
    reason = 'Please look again',
  ) => M.rejectReview(null, { requisitionId: reqId, reason, lineFlags }, ctxFor(who))
  const reachApproval = async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await submit(b.reqId)
    return b
  }

  it('records the flag on the line, who raised it and from which step, and sends the review back', async () => {
    const b = await reachApproval()
    await rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: '  Price is too high ' }])
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    const f = await flagRow(b.lines[0]!)
    expect(f.flag_reason).toBe('Price is too high')
    expect(f.flagged_from_status).toBe('review_approval')
    expect(f.flagged_by).toBe(userIds.poadmin)
    expect(f.flag_addressed_at).toBeNull()
    expect(f.flag_resolved_at).toBeNull()
    // the line that was not flagged is untouched
    expect((await flagRow(b.lines[1]!)).flag_reason).toBeNull()
  })

  it('works without any flag, as before (a rejection can be about the whole requisition)', async () => {
    const b = await reachApproval()
    await rejectWithFlags(b.reqId, null)
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    expect((await flagRow(b.lines[0]!)).flag_reason).toBeNull()
    const again = await reachApproval()
    await rejectWithFlags(again.reqId, [])
    expect(await statusOf(again.reqId)).toBe('organizer_review')
  })

  it('refuses a flag without a reason, or on a line of another requisition, and nothing changes', async () => {
    const b = await reachApproval()
    const other = await reachReview()
    await expect(rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: '   ' }])).rejects.toThrow(
      /needs a reason/,
    )
    await expect(rejectWithFlags(b.reqId, [{ lineId: other.lines[0]!, reason: 'Not mine' }])).rejects.toThrow(
      /do not belong/,
    )
    // a good flag next to a bad one is not applied either (one transaction)
    await expect(
      rejectWithFlags(b.reqId, [
        { lineId: b.lines[0]!, reason: 'Fine' },
        { lineId: other.lines[0]!, reason: 'Not mine' },
      ]),
    ).rejects.toThrow(/do not belong/)
    expect(await statusOf(b.reqId)).toBe('review_approval')
    expect((await flagRow(b.lines[0]!)).flag_reason).toBeNull()
    expect((await flagRow(other.lines[0]!)).flag_reason).toBeNull()
  })

  it('still needs a reason for the rejection itself, and only an approver may send flags', async () => {
    const b = await reachApproval()
    await expect(rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: 'x' }], 'poadmin', '  ')).rejects.toThrow(
      /reason is required/,
    )
    await expect(rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: 'x' }], 'stranger')).rejects.toThrow(
      /PO Admin or an admin/,
    )
    expect((await flagRow(b.lines[0]!)).flag_reason).toBeNull()
    expect(await statusOf(b.reqId)).toBe('review_approval')
  })

  it('resubmitting answers the flags (addressed, not resolved)', async () => {
    const b = await reachApproval()
    await rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: 'Price is too high' }])
    await edit(b.purchases[0]!, undefined, 12.6)
    await submit(b.reqId)
    const f = await flagRow(b.lines[0]!)
    expect(f.flag_addressed_at).not.toBeNull()
    expect(f.flag_resolved_at).toBeNull()
  })

  it('approving settles the flags of the review, so none hangs on a requisition in Sourcing', async () => {
    const b = await reachApproval()
    await rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: 'Price is too high' }])
    await submit(b.reqId)
    await approveR(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    const f = await flagRow(b.lines[0]!)
    expect(f.flag_resolved_at).not.toBeNull()
  })

  it('confirming alone settles them too (the organizer undid the change, so nobody has to approve)', async () => {
    const b = await reachReview()
    // flagged in an earlier round, then the organizer put everything back and confirms
    await pool.query(
      `UPDATE po_lines SET flag_reason='Old', flagged_at=NOW(), flagged_from_status='review_approval' WHERE id=$1`,
      [b.lines[0]],
    )
    await confirm(b.reqId)
    expect((await flagRow(b.lines[0]!)).flag_resolved_at).not.toBeNull()
  })

  it('leaves the flags of other steps alone', async () => {
    const b = await reachReview()
    await pool.query(
      `UPDATE po_lines SET flag_reason='Verify', flagged_at=NOW(), flagged_from_status='price_verification' WHERE id=$1`,
      [b.lines[0]],
    )
    await confirm(b.reqId)
    expect((await flagRow(b.lines[0]!)).flag_resolved_at).toBeNull()
  })

  it('a PO Admin may confirm a review flag is fixed; a stranger may not', async () => {
    const b = await reachApproval()
    await rejectWithFlags(b.reqId, [{ lineId: b.lines[0]!, reason: 'Price is too high' }])
    await expect(M.resolveLineFlag(null, { lineId: b.lines[0] }, ctxFor('stranger'))).rejects.toThrow(
      /Not authorized/,
    )
    await M.resolveLineFlag(null, { lineId: b.lines[0] }, ctxFor('poadmin'))
    expect((await flagRow(b.lines[0]!)).flag_resolved_at).not.toBeNull()
  })

  it('the real schema takes the optional flags and returns the requisition', async () => {
    const b = await reachApproval()
    const res = await server.executeOperation(
      {
        query: `mutation($id: ID!, $reason: String!, $flags: [LineFlagInput!]) {
          rejectReview(requisitionId: $id, reason: $reason, lineFlags: $flags) { id status }
        }`,
        variables: { id: b.reqId, reason: 'Look again', flags: [{ lineId: b.lines[1], reason: 'Wrong vendor' }] },
      },
      { contextValue: ctxFor('poadmin') },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    const out = res.body.singleResult.data as { rejectReview: { status: string } }
    expect(out.rejectReview.status).toBe('organizer_review')
    const second = await flagRow(b.lines[1]!)
    expect(second.flag_reason).toBe('Wrong vendor')
    expect(second.flagged_from_status).toBe('review_approval')
  })
})

describe('My Queue', () => {
  const queueIds = async (who: Who, role?: string) =>
    ((await Q.myRequisitionApprovalQueue(null, {}, role ? ctxFor(who, role) : ctxFor(who))) as { id: string }[]).map((r) => r.id)

  it('lists the review for the organizer (and the admins who act for him), not for a stranger', async () => {
    const b = await reachReview()
    expect(await queueIds('organizer')).toContain(b.reqId)
    expect(await queueIds('admin')).toContain(b.reqId)
    expect(await queueIds('stranger')).not.toContain(b.reqId)
    expect(await queueIds('poadmin')).not.toContain(b.reqId)
  })

  it('lists the approval for a PO Admin and the admins, the organizer too when he is an admin, but not a plain organizer', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.9)
    await submit(b.reqId)
    expect(await queueIds('poadmin')).toContain(b.reqId)
    expect(await queueIds('admin')).toContain(b.reqId)
    expect(await queueIds('organizer')).not.toContain(b.reqId)
    expect(await queueIds('organizer', 'system_admin')).toContain(b.reqId)
    expect(await queueIds('stranger')).not.toContain(b.reqId)
  })

  it('has nothing for a requisition that moved on', async () => {
    const b = await reachReview()
    await confirm(b.reqId)
    expect(await queueIds('organizer')).not.toContain(b.reqId)
    expect(await queueIds('admin')).not.toContain(b.reqId)
  })
})

describe('cancelling', () => {
  it('works from the review and from the approval, with no purchase order to cancel', async () => {
    const one = await reachReview()
    await M.cancelRequisition(null, { id: one.reqId }, asAdmin('organizer'))
    expect(await statusOf(one.reqId)).toBe('cancelled')
    const two = await reachReview()
    await edit(two.purchases[0]!, undefined, 12.9)
    await submit(two.reqId)
    await M.cancelRequisition(null, { id: two.reqId }, ctxFor('admin'))
    expect(await statusOf(two.reqId)).toBe('cancelled')
  })
})

// A quantity or currency that differs from the order is part of the review (playbook #116): nothing is refused for being
// over or under what was ordered, the PO Admin approves it, and the purchase orders and the requisition's lines follow what
// was really bought.
const editCurrency = (purchaseId: string, currencyCode: string, price?: number, who: Who = 'organizer') =>
  M.editReviewPurchase(null, { reason: 'Test reason', purchaseId, currencyCode, actualUnitPrice: price }, ctxFor(who))

async function childLines(reqId: string) {
  return (
    await pool.query<{ qty_ordered: string; currency_code: string; unit_price: string }>(
      `SELECT pl.qty_ordered, pl.currency_code, pl.unit_price
         FROM po_lines pl JOIN purchase_orders po ON po.id = pl.po_id
        WHERE po.requisition_id=$1 ORDER BY po.created_at, pl.line_number`,
      [reqId],
    )
  ).rows
}
async function openLines(reqId: string) {
  return (
    await pool.query<{ id: string; qty_ordered: string; short_marked_at: string | null }>(
      `SELECT id, qty_ordered, short_marked_at FROM po_lines WHERE requisition_id=$1 AND po_id IS NULL ORDER BY line_number`,
      [reqId],
    )
  ).rows
}

describe('a quantity or currency that differs from the order', () => {
  it('more than was ordered is allowed, needs the PO Admin, and the line and its purchase order follow what was bought', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, 15)
    expect(Number((await purchasesOf(b.reqId))[0]!.review_original_qty)).toBeCloseTo(10, 4)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve/)
    await submit(b.reqId)
    await approveR(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    const lines = await childLines(b.reqId)
    expect(lines.map((l) => Number(l.qty_ordered)).sort((x, y) => x - y)).toEqual([10, 15])
    // the approved totals snapshot follows the lines: 15 + 10 units at the line price
    const totals = await pool.query<{ currency_code: string; subtotal: string }>(
      `SELECT currency_code, subtotal FROM requisition_approved_totals WHERE requisition_id=$1`,
      [b.reqId],
    )
    expect(totals.rows).toHaveLength(1)
    expect(Number(totals.rows[0]!.subtotal)).toBeCloseTo(25 * 12.5, 2)
  })

  it('less than was ordered is an accepted shortfall: the purchase order has what was bought, the rest stays as a short', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, 6)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve/)
    await submit(b.reqId)
    await approveR(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    expect((await childLines(b.reqId)).map((l) => Number(l.qty_ordered)).sort((x, y) => x - y)).toEqual([6, 10])
    const left = await openLines(b.reqId)
    expect(left).toHaveLength(1)
    expect(Number(left[0]!.qty_ordered)).toBeCloseTo(4, 4)
    expect(left[0]!.short_marked_at).not.toBeNull()
  })

  it('changing it and changing it back is no change at all: no approval, the order untouched', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, 15)
    await edit(b.purchases[0]!, 10)
    const p = (await purchasesOf(b.reqId))[0]!
    expect(p.review_original_qty).toBeNull()
    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
    expect((await childLines(b.reqId)).map((l) => Number(l.qty_ordered))).toEqual([10, 10])
  })

  it('the currency can be corrected: it needs the PO Admin, the log and the review totals say what it was, and the purchase order carries it', async () => {
    const b = await reachReview()
    await editCurrency(b.purchases[0]!, 'iqd', 18000)
    const row = (
      await pool.query<{ currency_code: string; review_original_currency: string | null; over_tolerance: boolean }>(
        `SELECT currency_code, review_original_currency, over_tolerance FROM po_line_purchases WHERE id=$1`,
        [b.purchases[0]],
      )
    ).rows[0]!
    expect(row.currency_code).toBe('IQD')
    expect(row.review_original_currency).toBe('USD')
    // a purchase in a currency other than the line's cannot be compared with the approved price: only the approval checks it
    expect(row.over_tolerance).toBe(false)
    const note = (
      await pool.query<{ notes: string }>(
        `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='review_purchase_edited'`,
        [b.reqId],
      )
    ).rows[0]!.notes
    expect(note).toContain('USD')
    expect(note).toContain('IQD')
    const seen = (await Q.requisition(null, { id: b.reqId }, asAdmin('organizer'))) as {
      review: { edited_count: number; totals: { currency_code: string; was: string; now: string }[] }
    }
    expect(seen.review.edited_count).toBe(1)
    const by = Object.fromEntries(seen.review.totals.map((t) => [t.currency_code, t]))
    expect(Number(by.USD!.was)).toBeCloseTo(250, 2) // both purchases were 125 USD each
    expect(Number(by.USD!.now)).toBeCloseTo(125, 2) // one is left in USD
    expect(Number(by.IQD!.was)).toBeCloseTo(0, 2)
    expect(Number(by.IQD!.now)).toBeCloseTo(180000, 2)
    await expect(confirm(b.reqId)).rejects.toThrow(/PO Admin must approve/)
    await submit(b.reqId)
    await approveR(b.reqId)
    expect((await childLines(b.reqId)).map((l) => l.currency_code).sort()).toEqual(['IQD', 'USD'])
  })

  it('the currency back to what it was is no change', async () => {
    const b = await reachReview()
    await editCurrency(b.purchases[0]!, 'IQD', 18000)
    await editCurrency(b.purchases[0]!, 'USD', 12.5)
    const p = (await purchasesOf(b.reqId))[0]!
    expect(p.review_original_price).toBeNull()
    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })

  it('a currency alone is enough: the same price in another currency is a change', async () => {
    const b = await reachReview()
    await editCurrency(b.purchases[0]!, 'EUR')
    const row = (
      await pool.query<{ currency_code: string; actual_unit_price: string; review_original_currency: string | null }>(
        `SELECT currency_code, actual_unit_price, review_original_currency FROM po_line_purchases WHERE id=$1`,
        [b.purchases[0]],
      )
    ).rows[0]!
    expect(row.currency_code).toBe('EUR')
    expect(Number(row.actual_unit_price)).toBeCloseTo(12.5, 4)
    expect(row.review_original_currency).toBe('USD')
  })

  it('a line a buyer had marked short that is fully bought again loses the short mark when the purchase orders are made', async () => {
    const b = await reachReview()
    // the state the old code could leave (short marked, then bought in full): put it there directly and say so
    await pool.query(`UPDATE po_lines SET short_marked_at=NOW(), short_reason='test' WHERE id=$1`, [b.lines[0]])
    await edit(b.purchases[0]!, undefined, 13)
    await submit(b.reqId)
    await approveR(b.reqId)
    const marks = await pool.query<{ short_marked_at: string | null }>(
      `SELECT short_marked_at FROM po_lines WHERE id=$1`,
      [b.lines[0]],
    )
    expect(marks.rows[0]!.short_marked_at).toBeNull()
  })

  it('refuses a currency that is not three letters, and a no-op currency', async () => {
    const b = await reachReview()
    await expect(editCurrency(b.purchases[0]!, 'DOLLARS')).rejects.toThrow(/three-letter/)
    await expect(editCurrency(b.purchases[0]!, 'USD')).rejects.toThrow(/nothing to change/)
  })

  it('sending the requisition back keeps what he changed marked, so coming back to the review still needs the PO Admin', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 13)
    await sendBack(b.reqId, 'Check the other item again')
    expect(await statusOf(b.reqId)).toBe('items_bought')
    const p = (await purchasesOf(b.reqId))[0]!
    expect(Number(p.review_original_price)).toBeCloseTo(12.5, 4)
    expect(Number(p.actual_unit_price)).toBeCloseTo(13, 4)
  })

  it('a quantity lowered, then sent back to the buyers: the line is short until they buy the rest or mark it short', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, 6)
    await sendBack(b.reqId, 'Buy the rest')
    await expect(M.finishBuyingRequisition(null, { id: b.reqId }, asAdmin('admin'))).rejects.toThrow(
      /fully bought or marked short/,
    )
  })
})

// ── The organizer check BEFORE the approval (playbook #144) ─────────────────────────────────────────────────────────────
// organizer_review now also means "never approved yet": the organizer confirms (-> Pending approval) or sends it back. The
// purchases review above is for a Finance return and for reviews left over from before the change.
describe('the organizer check before the approval', () => {
  async function atCheck(): Promise<{ id: string; lines: string[] }> {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [1, 2].map((n) => ({
            description: `Check item ${n}`,
            qty: 3,
            unit_price: 10,
            uom: 'pc',
            requested_currency_code: 'USD',
          })),
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    return { id: created.id, lines: await lineIds(created.id) }
  }
  const confirmOc = (id: string, who: Who = 'organizer') =>
    M.confirmOrganizerCheck(null, { requisitionId: id }, ctxFor(who))
  const sendBackOc = (
    id: string,
    destination: string,
    reason: string,
    lineFlags: { lineId: string; reason: string }[],
    who: Who = 'organizer',
  ) => M.sendBackOrganizerCheck(null, { requisitionId: id, destination, reason, lineFlags }, ctxFor(who))

  it('submitting lands in the check, and only the organizer or an admin is offered the buttons', async () => {
    const { id } = await atCheck()
    expect(await statusOf(id)).toBe('organizer_review')
    const read = async (who: Who) =>
      (await Q.requisition(null, { id }, ctxFor(who))) as {
        organizer_check: { caller_can_act: boolean } | null
        review: unknown
      }
    expect((await read('organizer')).organizer_check?.caller_can_act).toBe(true)
    expect((await read('admin')).organizer_check?.caller_can_act).toBe(true)
    expect((await read('stranger')).organizer_check?.caller_can_act).toBe(false)
    expect((await read('buyer')).organizer_check?.caller_can_act).toBe(false)
    // nothing was bought and nothing approved: the purchases review is not the thing on screen
    expect((await read('organizer')).review).toBeNull()
  })

  it('confirming moves it to Pending approval, logs it and tells the approvers', async () => {
    const { id } = await atCheck()
    await confirmOc(id)
    expect(await statusOf(id)).toBe('pending_approval')
    const log = await pool.query<{ action: string; from_status: string; to_status: string; actor_id: string }>(
      `SELECT action, from_status, to_status, actor_id FROM requisition_approval_log WHERE requisition_id=$1 AND action='confirm_organizer_check'`,
      [id],
    )
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0]).toMatchObject({
      from_status: 'organizer_review',
      to_status: 'pending_approval',
      actor_id: userIds.organizer,
    })
    const notes = await notices(id, 'REQ_APPROVAL_REQUIRED')
    expect(notes.length).toBeGreaterThan(0)
    for (const n of notes) expect(n.payload).toMatchObject({ requisitionId: id })
  })

  it('an administrator can confirm for the organizer; a stranger, a buyer and another company cannot, and nothing moves', async () => {
    const a = await atCheck()
    for (const who of ['stranger', 'buyer', 'poadmin'] as Who[]) {
      await expect(confirmOc(a.id, who)).rejects.toThrow(/organizer, or an admin/)
    }
    await expect(M.confirmOrganizerCheck(null, { requisitionId: a.id }, foreign())).rejects.toThrow(/not found/i)
    expect(await statusOf(a.id)).toBe('organizer_review')
    await confirmOc(a.id, 'admin')
    expect(await statusOf(a.id)).toBe('pending_approval')
  })

  it('cannot be confirmed twice', async () => {
    const { id } = await atCheck()
    await confirmOc(id)
    await expect(confirmOc(id)).rejects.toThrow()
    expect(await statusOf(id)).toBe('pending_approval')
  })

  it('sending it back to draft needs a reason, flags the lines with their own reasons and logs it', async () => {
    const { id, lines } = await atCheck()
    await expect(sendBackOc(id, 'draft', '  ', [{ lineId: lines[0]!, reason: 'x' }])).rejects.toThrow(/reason is required/i)
    expect(await statusOf(id)).toBe('organizer_review')
    await sendBackOc(id, 'draft', 'Quantities look wrong', [{ lineId: lines[0]!, reason: 'Too many' }])
    expect(await statusOf(id)).toBe('draft')
    const line = await pool.query<{ flag_reason: string | null; flagged_from_status: string | null }>(
      `SELECT flag_reason, flagged_from_status FROM po_lines WHERE id=$1`,
      [lines[0]],
    )
    expect(line.rows[0]).toMatchObject({ flag_reason: 'Too many', flagged_from_status: 'organizer_review' })
    const other = await pool.query<{ flag_reason: string | null }>(`SELECT flag_reason FROM po_lines WHERE id=$1`, [lines[1]])
    expect(other.rows[0]!.flag_reason).toBeNull()
    expect(await logActions(id)).toEqual(['submit_direct_supply', 'reject'])
  })

  it('a stranger cannot send it back, and a direct supply cannot go to market pricing or the inventory check', async () => {
    const { id, lines } = await atCheck()
    await expect(sendBackOc(id, 'draft', 'no', [{ lineId: lines[0]!, reason: 'x' }], 'stranger')).rejects.toThrow(
      /organizer, or an admin/,
    )
    await expect(sendBackOc(id, 'market_pricing', 'no', [{ lineId: lines[0]!, reason: 'x' }])).rejects.toThrow(
      /no market pricing step/,
    )
    await expect(sendBackOc(id, 'inventory_check', 'no', [{ lineId: lines[0]!, reason: 'x' }])).rejects.toThrow(
      /no inventory check/,
    )
    await expect(sendBackOc(id, 'approved', 'no', [])).rejects.toThrow(/draft, market_pricing or inventory_check/)
    expect(await statusOf(id)).toBe('organizer_review')
  })

  it('resubmitting after a send-back goes round again, and confirming answers the flag', async () => {
    const { id, lines } = await atCheck()
    await sendBackOc(id, 'draft', 'Fix it', [{ lineId: lines[0]!, reason: 'Too many' }])
    await M.submitRequisitionDirectSupply(null, { id }, asAdmin('organizer'))
    expect(await statusOf(id)).toBe('organizer_review')
    await confirmOc(id)
    const line = await pool.query<{ flag_addressed_at: string | null }>(
      `SELECT flag_addressed_at FROM po_lines WHERE id=$1`,
      [lines[0]],
    )
    expect(line.rows[0]!.flag_addressed_at).not.toBeNull()
  })

  it('confirming answers a flag that is still open on a line, whatever step raised it', async () => {
    const { id, lines } = await atCheck()
    // an open flag planted directly (as an earlier step could leave): the resubmit path is not what answers it here
    await pool.query(
      `UPDATE po_lines SET flagged_at=NOW(), flag_reason='Check this', flagged_from_status='organizer_review', flag_addressed_at=NULL WHERE id=$1`,
      [lines[0]],
    )
    await confirmOc(id)
    const line = await pool.query<{ flag_addressed_at: string | null }>(`SELECT flag_addressed_at FROM po_lines WHERE id=$1`, [lines[0]])
    expect(line.rows[0]!.flag_addressed_at).not.toBeNull()
  })

  it('the purchases-review mutations refuse a requisition that was never approved, so nothing can fork before the approval', async () => {
    const { id } = await atCheck()
    await expect(confirm(id)).rejects.toThrow()
    await expect(submit(id)).rejects.toThrow()
    await expect(M.sendBackToBuying(null, { requisitionId: id, reason: 'x' }, ctxFor('organizer'))).rejects.toThrow()
    expect(await statusOf(id)).toBe('organizer_review')
    expect(await childPOs(id)).toHaveLength(0)
  })

  it('the check mutations refuse an approved requisition (a review left over from before the change)', async () => {
    const b = await reachReview()
    await expect(confirmOc(b.reqId)).rejects.toThrow()
    await expect(sendBackOc(b.reqId, 'draft', 'x', [])).rejects.toThrow()
    expect(await statusOf(b.reqId)).toBe('organizer_review')
  })

  it('the ordinary approval is not possible at the check: the organizer has to confirm first', async () => {
    const { id } = await atCheck()
    await expect(M.approveRequisition(null, { id }, ctxFor('admin'))).rejects.toThrow()
    await expect(M.rejectRequisitionApproval(null, { id, reason: 'x', lineFlags: [] }, ctxFor('admin'))).rejects.toThrow()
    expect(await statusOf(id)).toBe('organizer_review')
  })

  it('Finish Buying forks the purchase orders straight to Sourcing, with nothing left for the organizer to review', async () => {
    const { id, lines } = await atCheck()
    await confirmOc(id)
    await M.approveRequisition(null, { id }, ctxFor('admin'))
    for (const [i, lineId] of lines.entries()) {
      await M.recordLinePurchase(
        null,
        {
          input: {
            lineId,
            vendorId: i === 0 ? vendorA : vendorB,
            qty: 3,
            actualUnitPrice: 10,
            currencyCode: 'USD',
            receiptFileId: await makeReceipt(),
          },
        },
        asAdmin('buyer'),
      )
    }
    expect(await statusOf(id)).toBe('sourcing')
    expect((await childPOs(id)).map((p) => p.vendor_id).sort()).toEqual([vendorA, vendorB].sort())
    const actions = await logActions(id)
    expect(actions).toContain('finish_buying')
    expect(actions).not.toContain('confirm_review')
  })
})

// ── Approval notes (migration 348, playbook #157) ───────────────────────────────────────────────────────────────────────
// An approver may leave a note when they approve; it stays with the requisition for good. Three approvals can carry one:
// the organizer's confirmation (organizer_check), the one approval (approve) and the approval of a purchases review
// (review_approval). Real Postgres through the real mutations and the real schema.
describe('approval notes on a requisition', () => {
  const ASK = `query($id: ID!) { requisition(id: $id) { id status approval_notes { id step note created_at author_name } } }`
  type NoteView = { id: string; step: string; note: string; created_at: string; author_name: string | null }

  async function atCheckN(): Promise<{ id: string; lines: string[] }> {
    const created = (await M.createRequisition(
      null,
      {
        input: { reason: 'Test purpose',
          purpose: 'direct_supply',
          project_id: projectId,
          lines: [1, 2].map((n) => ({ description: `Note item ${n}`, qty: 3, unit_price: 10, uom: 'pc', requested_currency_code: 'USD' })),
        },
      },
      asAdmin('organizer'),
    )) as { id: string }
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    return { id: created.id, lines: await lineIds(created.id) }
  }
  const confirmN = (id: string, note?: unknown, who: Who = 'organizer') =>
    M.confirmOrganizerCheck(null, { requisitionId: id, note }, ctxFor(who))
  const approveN = (id: string, note?: unknown, who: Who = 'admin') => M.approveRequisition(null, { id, note }, ctxFor(who))
  async function stored(id: string) {
    return (
      await pool.query<{ entity_type: string; step: string; note: string; created_by: string | null }>(
        `SELECT entity_type, step, note, created_by FROM approval_notes WHERE entity_id=$1 ORDER BY created_at, id`,
        [id],
      )
    ).rows
  }
  async function view(id: string, ctx: TestCtx): Promise<{ id: string; status: string; approval_notes: NoteView[] } | null> {
    const res = await server.executeOperation({ query: ASK, variables: { id } }, { contextValue: ctx })
    if (res.body.kind !== 'single') throw new Error('not single')
    expect(res.body.singleResult.errors).toBeUndefined()
    return (res.body.singleResult.data as { requisition: { id: string; status: string; approval_notes: NoteView[] } | null }).requisition
  }

  beforeEach(async () => {
    await pool.query(`DELETE FROM approval_notes WHERE company_id IN ($1,$2)`, [COMPANY_ID, OTHER_COMPANY_ID])
  })

  it("the organizer's confirmation saves its note at its own step, with who wrote it", async () => {
    const { id } = await atCheckN()
    await confirmN(id, '  Prices checked against the quote  ')
    expect(await statusOf(id)).toBe('pending_approval')
    expect(await stored(id)).toEqual([
      { entity_type: 'requisition', step: 'organizer_check', note: 'Prices checked against the quote', created_by: userIds.organizer },
    ])
    const v = await view(id, ctxFor('admin'))
    expect(v!.approval_notes).toHaveLength(1)
    expect(v!.approval_notes[0]).toMatchObject({ step: 'organizer_check', note: 'Prices checked against the quote' })
    expect(v!.approval_notes[0]!.author_name).toBeTruthy()
    expect(v!.approval_notes[0]!.created_at).toBeTruthy()
  })

  it('confirming without a note works as before and leaves an empty list; blank and non-text notes store nothing', async () => {
    for (const note of [undefined, null, '', '   ', 12]) {
      const { id } = await atCheckN()
      await confirmN(id, note)
      expect(await statusOf(id)).toBe('pending_approval')
      expect(await stored(id)).toHaveLength(0)
    }
    const { id } = await atCheckN()
    await confirmN(id)
    expect((await view(id, ctxFor('admin')))!.approval_notes).toEqual([])
  })

  it('a note over the limit is refused with the requisition still waiting; exactly the limit is taken', async () => {
    const { id } = await atCheckN()
    await expect(confirmN(id, 'x'.repeat(1001))).rejects.toThrow(/1,001 characters, the limit is 1,000/)
    expect(await statusOf(id)).toBe('organizer_review')
    expect(await stored(id)).toHaveLength(0)
    await confirmN(id, 'x'.repeat(1000))
    expect(await statusOf(id)).toBe('pending_approval')
    expect(await stored(id)).toHaveLength(1)
  })

  it('a refused confirmation (a stranger) leaves no note behind', async () => {
    const { id } = await atCheckN()
    await expect(confirmN(id, 'let me through', 'stranger')).rejects.toThrow(/organizer, or an admin/)
    expect(await statusOf(id)).toBe('organizer_review')
    expect(await stored(id)).toHaveLength(0)
  })

  it('the one approval saves its own note beside the confirmation note, oldest first', async () => {
    const { id } = await atCheckN()
    await confirmN(id, 'Checked')
    await approveN(id, 'Approved within budget')
    expect(['items_bought', 'sourcing']).toContain(await statusOf(id))
    expect((await stored(id)).map((n) => [n.step, n.note, n.created_by])).toEqual([
      ['organizer_check', 'Checked', userIds.organizer],
      ['approve', 'Approved within budget', userIds.admin],
    ])
    const v = await view(id, ctxFor('admin'))
    expect(v!.approval_notes.map((n) => n.step)).toEqual(['organizer_check', 'approve'])
  })

  it('approving without a note works as before', async () => {
    const { id } = await atCheckN()
    await confirmN(id)
    await approveN(id)
    expect(await stored(id)).toHaveLength(0)
  })

  it('an approval note over the limit is refused before ANYTHING changes: still pending, no approved prices, no note', async () => {
    const { id } = await atCheckN()
    await confirmN(id)
    await expect(approveN(id, 'y'.repeat(1001))).rejects.toThrow(/1,001 characters/)
    expect(await statusOf(id)).toBe('pending_approval')
    const lines = await pool.query<{ approved_unit_price: string | null }>(
      `SELECT approved_unit_price FROM po_lines WHERE requisition_id=$1`,
      [id],
    )
    expect(lines.rows.every((l) => l.approved_unit_price === null)).toBe(true)
    expect(await stored(id)).toHaveLength(0)
  })

  it('a refused approval (a stranger, or the wrong status) leaves no note behind', async () => {
    const { id } = await atCheckN()
    await expect(approveN(id, 'too early')).rejects.toThrow(/Cannot approve requisition in status/)
    await confirmN(id)
    await expect(approveN(id, 'not allowed', 'stranger')).rejects.toThrow(/Not authorized/)
    expect(await statusOf(id)).toBe('pending_approval')
    expect(await stored(id)).toHaveLength(0)
  })

  it('notes stay through a send-back and a second round; the new note is added, nothing is replaced', async () => {
    const { id, lines } = await atCheckN()
    await confirmN(id, 'First round')
    await M.rejectRequisitionApproval(null, { id, reason: 'Fix the quantities', lineFlags: [{ lineId: lines[0]!, reason: 'Too many' }] }, ctxFor('admin'))
    expect(await statusOf(id)).toBe('draft')
    await M.submitRequisitionDirectSupply(null, { id }, asAdmin('organizer'))
    await confirmN(id, 'Second round')
    await approveN(id, 'Fine now')
    expect((await stored(id)).map((n) => n.note)).toEqual(['First round', 'Second round', 'Fine now'])
    expect((await view(id, ctxFor('admin')))!.approval_notes.map((n) => n.note)).toEqual(['First round', 'Second round', 'Fine now'])
  })

  it("the approval of a purchases review saves its note at the review_approval step, and a long one is refused first", async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.8)
    await submit(b.reqId)
    await expect(M.approveReview(null, { requisitionId: b.reqId, note: 'z'.repeat(1001) }, ctxFor('poadmin'))).rejects.toThrow(/1,001 characters/)
    expect(await statusOf(b.reqId)).toBe('review_approval')
    expect(await childPOs(b.reqId)).toHaveLength(0)
    expect(await stored(b.reqId)).toHaveLength(0)
    await M.approveReview(null, { requisitionId: b.reqId, note: 'Price change accepted' }, ctxFor('poadmin'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
    expect(await childPOs(b.reqId)).not.toHaveLength(0)
    expect(await stored(b.reqId)).toEqual([
      { entity_type: 'requisition', step: 'review_approval', note: 'Price change accepted', created_by: userIds.poadmin },
    ])
  })

  it('a refused review approval (a stranger) leaves no note and the review still waiting', async () => {
    const b = await reachReview()
    await edit(b.purchases[0]!, undefined, 12.8)
    await submit(b.reqId)
    await expect(M.approveReview(null, { requisitionId: b.reqId, note: 'no right' }, ctxFor('stranger'))).rejects.toThrow(/PO Admin or an admin/)
    expect(await statusOf(b.reqId)).toBe('review_approval')
    expect(await stored(b.reqId)).toHaveLength(0)
  })

  it("every mutation's reply carries the notes too, so a reply cannot blank what the page loaded (a field resolver on the type)", async () => {
    const { id } = await atCheckN()
    const res = await server.executeOperation(
      {
        query: `mutation($id: ID!, $note: String) { confirmOrganizerCheck(requisitionId: $id, note: $note) { id status approval_notes { step note author_name } } }`,
        variables: { id, note: 'Through the schema' },
      },
      { contextValue: ctxFor('organizer') },
    )
    if (res.body.kind !== 'single') throw new Error('not single')
    expect(res.body.singleResult.errors).toBeUndefined()
    const out = res.body.singleResult.data as { confirmOrganizerCheck: { status: string; approval_notes: NoteView[] } }
    expect(out.confirmOrganizerCheck.status).toBe('pending_approval')
    expect(out.confirmOrganizerCheck.approval_notes).toHaveLength(1)
    expect(out.confirmOrganizerCheck.approval_notes[0]).toMatchObject({ step: 'organizer_check', note: 'Through the schema' })
  })

  it("does not show another company's note or another kind of document's note that carries the same id", async () => {
    const { id } = await atCheckN()
    await confirmN(id, 'Mine')
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'requisition',$2,'approve','Another company')`,
      [OTHER_COMPANY_ID, id],
    )
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'expense_claim',$2,'approve','A claim note')`,
      [COMPANY_ID, id],
    )
    expect((await view(id, ctxFor('admin')))!.approval_notes.map((n) => n.note)).toEqual(['Mine'])
  })

  it("another company's administrator cannot read the requisition, so its notes stay out of reach", async () => {
    const { id } = await atCheckN()
    await confirmN(id, 'Private to this company')
    expect(await view(id, foreign())).toBeNull()
  })
})
