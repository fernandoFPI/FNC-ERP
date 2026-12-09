// Removing ONE purchase of an item that has several, in a review reopened for a purchase order Finance sent back (playbook #172).
// Real Postgres, the real mutations and the real schema for the reads the page makes.
//
// The fixture is the real flow up to the fork (create, approve, buy, pass the review), so the purchase orders, the PO lines the extra
// purchases become (origin_line_id) and po_lines.purchase_id are made by the code under test. The only shortcut is the last step to
// Finance review: the PO lines are marked received and the status set, because receipts have their own tests.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { describeRemovedLine } from '../src/lib/reviewApplySummary.js'
import { passReview, confirmCheck, toLegacyReview } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL_PREFIX = 'rm-purchase-test-'
const CODE_PREFIX = 'RMPTEST-'
const VENDOR_PREFIX = 'RMPTEST-VENDOR-'
const FILE_PREFIX = 'rmptest/'

type Who = 'organizer' | 'buyer' | 'admin' | 'stranger'
const WHO: Who[] = ['organizer', 'buyer', 'admin', 'stranger']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string
let vendorC: string

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, role?: string): TestCtx => ({
  auth: {
    companyId: COMPANY_ID,
    userId: userIds[who],
    role: role ?? (who === 'admin' ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'rm-purchase-test',
  },
})
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

async function makeReceipt(uploader: Who = 'admin'): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'receipt.jpg','image/jpeg',1024,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userIds[uploader], `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return f.rows[0]!.id
}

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
  await pool.query(`DELETE FROM requisition_review_change_reasons WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_edit_requests WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_review_removed_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(
    `DELETE FROM po_receipt_lines WHERE receipt_id IN (SELECT id FROM po_receipts WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs})))`,
    params,
  )
  await pool.query(`DELETE FROM po_receipts WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM purchase_orders WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`, params)
  await pool.query(`DELETE FROM project_cost_actuals WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM vendors WHERE company_id=$1 AND name LIKE $2`, [COMPANY_ID, `${VENDOR_PREFIX}%`])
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
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Remove purchase test project','approved',$3) RETURNING id`,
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
  vendorC = await vendor('C')
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

interface Fixture {
  reqId: string
  lines: string[] // the requisition's own lines, in order
  poA: string
  poB: string
  poC: string | null
  /** the two purchases of line 1 (7 pc and 3 pc, both vendor A): `first` is the one whose PO line IS the item, `second` the one made from it */
  first: string
  second: string
  secondLine: string
  /** line 2's single purchase (5 pc, vendor A), line 3's (vendor B) */
  single: string
  otherVendor: string
  /** with `splitToC`: the second purchase of line 2 (vendor C), alone on its own order */
  lonely: string | null
}

// Line 1 (10 pc) is bought twice from vendor A: 7 @ 40 and 3 @ 41. Line 2 (5 pc) once from vendor A, line 3 (5 pc) from vendor B.
// With `splitToC`, line 2 is bought 3 from vendor A and 2 from vendor C, so vendor C's order holds only that second purchase.
// With `thirdToC`, line 3 is bought from vendor C too, so vendor C's order holds line 3 as well as (with `splitToC`) the second purchase.
// With `shortThird`, line 3 is bought for 3 of 5 and the rest is marked short: the item then stays on the requisition and its single
// purchase becomes a line made from it (the fork's second shape), so a purchase that is the only one of its item has a MADE line.
async function reachFinanceReview(opts: { splitToC?: boolean; thirdToC?: boolean; shortThird?: boolean } = {}): Promise<Fixture> {
  const created = (await M.createRequisition(
    null,
    {
      input: {
        reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: [
          { description: 'Split item', qty: 10, unit_price: 40, uom: 'pc', requested_currency_code: 'USD' },
          { description: 'Single item', qty: 5, unit_price: 40, uom: 'pc', requested_currency_code: 'USD' },
          { description: 'Other vendor item', qty: 5, unit_price: 40, uom: 'pc', requested_currency_code: 'USD' },
        ],
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  await confirmCheck(created.id, ctxFor('admin'))
  await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
  const lines = (
    await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [created.id])
  ).rows.map((r) => r.id)
  const buy = async (lineId: string, vendorId: string, qty: number, price: number): Promise<string> =>
    (
      (await M.recordLinePurchase(
        null,
        { input: { lineId, vendorId, qty, actualUnitPrice: price, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
        asAdmin('buyer'),
      )) as { id: string }
    ).id
  const p1a = await buy(lines[0]!, vendorA, 7, 40)
  const p1b = await buy(lines[0]!, vendorA, 3, 41)
  let single: string
  let lonely: string | null = null
  if (opts.splitToC) {
    single = await buy(lines[1]!, vendorA, 3, 40)
    lonely = await buy(lines[1]!, vendorC, 2, 40)
  } else {
    single = await buy(lines[1]!, vendorA, 5, 40)
  }
  const thirdVendor = opts.thirdToC ? vendorC : vendorB
  const otherVendor = await buy(lines[2]!, thirdVendor, opts.shortThird ? 3 : 5, 40)
  if (opts.shortThird)
    await M.markRequisitionLineShort(null, { lineId: lines[2], reason: 'The vendor could only supply 3' }, asAdmin('buyer'))
  await passReview(created.id, ctxFor('organizer'))
  const pos = await pool.query<{ id: string; vendor_id: string }>(`SELECT id, vendor_id FROM purchase_orders WHERE requisition_id=$1`, [created.id])
  const byVendor = (v: string) => pos.rows.find((p) => p.vendor_id === v)
  for (const po of pos.rows) {
    await pool.query(`UPDATE po_lines SET qty_received = qty_ordered WHERE po_id=$1`, [po.id])
    await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
  }
  // which of the item's two purchases did the fork make the item itself?
  const rootPurchase = (await pool.query<{ purchase_id: string }>(`SELECT purchase_id FROM po_lines WHERE id=$1`, [lines[0]]))
    .rows[0]!.purchase_id
  const second = rootPurchase === p1a ? p1b : p1a
  const secondLine = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE purchase_id=$1`, [second])).rows[0]!.id
  return {
    reqId: created.id,
    lines,
    poA: byVendor(vendorA)!.id,
    poB: byVendor(vendorB)?.id ?? '',
    poC: byVendor(vendorC)?.id ?? null,
    first: rootPurchase,
    second,
    secondLine,
    single,
    otherVendor,
    lonely,
  }
}

const reqStatus = async (id: string): Promise<string> =>
  (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [id])).rows[0]!.status
async function poRow(id: string) {
  return (
    await pool.query<{ status: string; total_amount: string | null }>(`SELECT status, total_amount FROM purchase_orders WHERE id=$1`, [id])
  ).rows[0]!
}
async function poLineIds(poId: string): Promise<string[]> {
  return (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE po_id=$1 ORDER BY line_number`, [poId])).rows.map((r) => r.id)
}
const purchaseExists = async (id: string) => (await pool.query(`SELECT 1 FROM po_line_purchases WHERE id=$1`, [id])).rows.length > 0
const send = async (poId: string, reason = 'The invoice does not match') => {
  const lineId = (await poLineIds(poId))[0]!
  return M.returnPOToOrganizer(null, { id: poId, reason, lineFlags: [{ lineId, reason: 'Wrong line' }] }, ctxFor('admin'))
}
const remove = (f: Fixture, purchaseId: string = f.second, reason: string | null = 'Not delivered by the vendor', who: Who = 'organizer') =>
  M.removeReviewPurchase(null, { requisitionId: f.reqId, purchaseId, reason }, ctxFor(who))

async function removedRows(reqId: string) {
  return (
    await pool.query<{ description: string; qty_ordered: string; reason: string; purchases: { vendor: string; qty: string; part?: boolean }[]; closed_at: string | null }>(
      `SELECT description, qty_ordered, reason, purchases, closed_at FROM requisition_review_removed_lines WHERE requisition_id=$1 ORDER BY removed_at`,
      [reqId],
    )
  ).rows
}

async function notices(reqId: string, type: string) {
  let last = -1
  for (let i = 0; i < 40; i++) {
    const rows = (
      await pool.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM service_outbox WHERE event_type=$1 AND payload->>'requisitionId'=$2`,
        [type, reqId],
      )
    ).rows
    if (rows.length > 0 && rows.length === last) return rows
    last = rows.length
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no ${type} notice was written`)
}

async function reviewOf(reqId: string, who: Who = 'organizer') {
  const res = await server.executeOperation(
    {
      query: `query($id: ID!) { requisition(id: $id) { status
        lines { id origin_line_id purchases { id review_can_remove } }
        review { removed_count needs_approval removed_lines { description qty_ordered reason purchases { vendor qty part } } } } }`,
      variables: { id: reqId },
    },
    { contextValue: ctxFor(who) },
  )
  if (res.body.kind !== 'single') throw new Error('unexpected response')
  expect(res.body.singleResult.errors).toBeUndefined()
  return (
    res.body.singleResult.data as {
      requisition: {
        status: string
        lines: { id: string; origin_line_id: string | null; purchases: { id: string; review_can_remove: boolean | null }[] | null }[]
        review: {
          removed_count: number
          needs_approval: boolean
          removed_lines: { description: string; qty_ordered: string; reason: string; purchases: { vendor: string; qty: string; part: boolean | null }[] }[]
        } | null
      }
    }
  ).requisition
}

const canRemoveFlags = async (f: Fixture): Promise<Record<string, boolean | null>> => {
  const r = await reviewOf(f.reqId)
  const out: Record<string, boolean | null> = {}
  for (const l of r.lines) for (const p of l.purchases ?? []) out[p.id] = p.review_can_remove
  return out
}

describe('what the item says it can do (review_can_remove)', () => {
  it('is true only for the item\'s later purchase: not for its first, not for an item bought once', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    const flags = await canRemoveFlags(f)
    expect(flags[f.second]).toBe(true)
    expect(flags[f.first]).toBe(false)
    expect(flags[f.single]).toBe(false)
    expect(flags[f.otherVendor]).toBe(false)
  })

  it('is false once stock was used instead of purchases on the item (its Undo entries point at those purchases)', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await pool.query(`UPDATE po_lines SET review_stock_undo='[{"x":1}]'::jsonb WHERE id=$1`, [f.lines[0]])
    expect((await canRemoveFlags(f))[f.second]).toBe(false)
  })
})

describe('removing one purchase of an item that has several', () => {
  it('takes the purchase, its receipt link and its line off the order, and keeps the item and its other purchases', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    const before = await poLineIds(f.poA)
    const attachmentsBefore = await pool.query(`SELECT 1 FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1`, [f.second])
    expect(attachmentsBefore.rows.length).toBeGreaterThan(0)
    await remove(f)
    expect(await purchaseExists(f.second)).toBe(false)
    expect((await pool.query(`SELECT 1 FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1`, [f.second])).rows).toHaveLength(0)
    const after = await poLineIds(f.poA)
    expect(after).toHaveLength(before.length - 1)
    expect(after).not.toContain(f.secondLine)
    // the item itself (its first purchase and line) and the other items are untouched
    expect(await purchaseExists(f.first)).toBe(true)
    expect(after).toContain(f.lines[0])
    expect(await purchaseExists(f.single)).toBe(true)
    // the order stays locked in the review
    expect((await poRow(f.poA)).status).toBe('returned_to_organizer')
    // the other order is not touched
    expect((await poRow(f.poB)).status).toBe('finance_review')
    expect(await purchaseExists(f.otherVendor)).toBe(true)
  })

  it('keeps what it was for the approver: the item, the quantity removed and the purchase, marked as one purchase of an item that stays, with the reason', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await remove(f, f.second, 'The vendor never delivered these 3')
    const rows = await removedRows(f.reqId)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.description).toBe('Split item')
    expect(Number(rows[0]!.qty_ordered)).toBe(Number(rows[0]!.purchases[0]!.qty))
    expect(rows[0]!.reason).toBe('The vendor never delivered these 3')
    expect(rows[0]!.purchases).toHaveLength(1)
    expect(rows[0]!.purchases[0]!.part).toBe(true)
    // through the schema, with the same fields the page asks for
    const review = (await reviewOf(f.reqId)).review!
    expect(review.removed_count).toBe(1)
    expect(review.needs_approval).toBe(true)
    expect(review.removed_lines[0]!.purchases[0]!.part).toBe(true)
  })

  it('writes one log row naming the item and the reason', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await remove(f, f.second, 'Not delivered')
    const log = await pool.query<{ action: string; notes: string; actor_id: string }>(
      `SELECT action, notes, actor_id FROM requisition_approval_log WHERE requisition_id=$1 AND action='review_purchase_removed'`,
      [f.reqId],
    )
    expect(log.rows).toHaveLength(1)
    expect(log.rows[0]!.notes).toBe('Removed one purchase of Split item: Not delivered')
    expect(log.rows[0]!.actor_id).toBe(userIds.organizer)
  })

  it('when the review is approved the order goes back to Finance review with its total recalculated, and the removal is closed', async () => {
    const f = await reachFinanceReview()
    const totalBefore = Number((await poRow(f.poA)).total_amount)
    await send(f.poA)
    await remove(f, f.second)
    await passReview(f.reqId, ctxFor('organizer'))
    const po = await poRow(f.poA)
    expect(po.status).toBe('finance_review')
    // vendor A held 7 @ 40 + 3 @ 41 + 5 @ 40; the 3 @ 41 are gone
    expect(totalBefore).toBe(7 * 40 + 3 * 41 + 5 * 40)
    expect(Number(po.total_amount)).toBe(7 * 40 + 5 * 40)
    expect((await removedRows(f.reqId))[0]!.closed_at).not.toBeNull()
    // the item is still ordered for what its remaining purchase covers
    const item = (await pool.query<{ qty_ordered: string }>(`SELECT qty_ordered FROM po_lines WHERE id=$1`, [f.lines[0]])).rows[0]!
    expect(Number(item.qty_ordered)).toBe(7)
  })

  it('the note Finance reads says it was one purchase, the item stays, and why', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await remove(f, f.second, 'Vendor shipped 7 only')
    await passReview(f.reqId, ctxFor('organizer'))
    const note = (
      await pool.query<{ notes: string }>(
        `SELECT notes FROM po_approval_log WHERE po_id=$1 AND action IN ('resubmit_to_finance','reopen_receiving') ORDER BY created_at DESC LIMIT 1`,
        [f.poA],
      )
    ).rows[0]!.notes
    expect(note).toContain('• Removed one purchase of "Split item": 3 pc at 41 USD from')
    expect(note).toContain('The item stays.')
    expect(note).toContain('Reason: Vendor shipped 7 only')
  })

  it('removes a purchase whose receipt was reversed (the history of that receipt is detached, not a blocker)', async () => {
    const f = await reachFinanceReview()
    const r = await pool.query<{ id: string }>(
      `INSERT INTO po_receipts (po_id, receipt_number, received_date, received_by, status) VALUES ($1,$2,CURRENT_DATE,$3,'reversed') RETURNING id`,
      [f.poA, `RMPTEST-RCPT-${Date.now()}`, userIds.admin],
    )
    await pool.query(`INSERT INTO po_receipt_lines (receipt_id, po_line_id, qty_received) VALUES ($1,$2,3)`, [r.rows[0]!.id, f.secondLine])
    await pool.query(`UPDATE po_lines SET qty_received=0 WHERE id=$1`, [f.secondLine])
    await send(f.poA)
    await remove(f)
    expect(await poLineIds(f.poA)).not.toContain(f.secondLine)
    expect((await pool.query(`SELECT 1 FROM po_receipt_lines WHERE po_line_id=$1`, [f.secondLine])).rows).toHaveLength(0)
  })

  it('drops the jobsite cost booked for the removed purchase\'s delivery, and only that one', async () => {
    const f = await reachFinanceReview()
    for (const id of [f.secondLine, f.lines[0]!])
      await pool.query(
        `INSERT INTO project_cost_actuals (project_id, source_type, source_id, cost_category, amount, currency_code, entry_date)
         VALUES ($1,'po_direct_delivery',$2,'materials',100,'USD',CURRENT_DATE)`,
        [projectId, id],
      )
    await send(f.poA)
    await remove(f)
    const cost = async (id: string) =>
      (await pool.query(`SELECT 1 FROM project_cost_actuals WHERE source_type='po_direct_delivery' AND source_id=$1`, [id])).rows.length
    expect(await cost(f.secondLine)).toBe(0)
    expect(await cost(f.lines[0]!)).toBe(1)
  })

  it('tells the buyer whose purchase it was, and not the person who removed it', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await remove(f, f.second, 'Wrong quantity', 'admin')
    const told = await notices(f.reqId, 'REQ_REVIEW_LINE_REMOVED')
    expect(told.map((n) => n.payload.userId)).toEqual([userIds.buyer])
    expect(String(told[0]!.payload.body)).toContain('one purchase of Split item was removed')
    expect(String(told[0]!.payload.body)).toContain('Wrong quantity')
  })
})

describe('what it refuses, changing nothing', () => {
  it('the item\'s first purchase (its line is the item itself): remove the others, or the whole item', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await expect(remove(f, f.first)).rejects.toThrow(/first purchase of "Split item".*Remove item/)
    expect(await purchaseExists(f.first)).toBe(true)
    expect(await removedRows(f.reqId)).toHaveLength(0)
  })

  it('a purchase that is the only one of its item: use Remove item', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await expect(remove(f, f.single)).rejects.toThrow(/only purchase of "Single item".*Remove item/)
    expect(await purchaseExists(f.single)).toBe(true)
  })

  it('a reason: none, blank or too long', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await expect(remove(f, f.second, null)).rejects.toThrow(/reason/i)
    await expect(remove(f, f.second, '   ')).rejects.toThrow(/reason/i)
    await expect(remove(f, f.second, 'x'.repeat(501))).rejects.toThrow(/500|long/i)
    expect(await purchaseExists(f.second)).toBe(true)
  })

  it('a purchase of an order that was not sent back, naming the one that was', async () => {
    const f = await reachFinanceReview()
    await send(f.poB)
    await expect(remove(f, f.second)).rejects.toThrow(/not sent back/)
    expect(await purchaseExists(f.second)).toBe(true)
  })

  it('a requisition that is not in a review reopened for an order: before the orders exist, send it back to Items Bought', async () => {
    const f = await reachFinanceReview()
    // nothing was sent back: the requisition is in Sourcing
    await expect(remove(f, f.second)).rejects.toThrow(/Organizer Review/)
    expect(await purchaseExists(f.second)).toBe(true)
  })

  it('a purchase that has a confirmed receipt: names the receipt as the blocker', async () => {
    const f = await reachFinanceReview()
    const r = await pool.query<{ id: string }>(
      `INSERT INTO po_receipts (po_id, receipt_number, received_date, received_by, status) VALUES ($1,$2,CURRENT_DATE,$3,'confirmed') RETURNING id`,
      [f.poA, `RMPTEST-RCPT-${Date.now()}-c`, userIds.admin],
    )
    await pool.query(`INSERT INTO po_receipt_lines (receipt_id, po_line_id, qty_received) VALUES ($1,$2,3)`, [r.rows[0]!.id, f.secondLine])
    await send(f.poA)
    await expect(remove(f, f.second)).rejects.toThrow(/receipt/i)
    expect(await purchaseExists(f.second)).toBe(true)
    expect(await poLineIds(f.poA)).toContain(f.secondLine)
    expect(await removedRows(f.reqId)).toHaveLength(0)
  })

  it('a purchase whose removal would leave its order with no items, saying to cancel the order instead', async () => {
    const f = await reachFinanceReview({ splitToC: true })
    expect(f.poC).not.toBeNull()
    await send(f.poC!)
    await expect(remove(f, f.lonely!)).rejects.toThrow(/with no items/)
    expect(await purchaseExists(f.lonely!)).toBe(true)
    expect(await poLineIds(f.poC!)).toHaveLength(1)
  })

  it('an item that stock replaced purchases on (its Undo entries point at the purchases)', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await pool.query(`UPDATE po_lines SET review_stock_undo='[{"x":1}]'::jsonb WHERE id=$1`, [f.lines[0]])
    await expect(remove(f, f.second)).rejects.toThrow(/Stock was used instead/)
    expect(await purchaseExists(f.second)).toBe(true)
  })

  it('a purchase of an item added in this review: remove the item instead', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await M.addReviewLine(
      null,
      {
        input: {
          reason: 'Bought on site and forgotten',
          requisitionId: f.reqId,
          description: 'Forgotten gasket',
          qty: 2,
          uom: 'pc',
          vendorId: vendorA,
          actualUnitPrice: 10,
          currencyCode: 'USD',
          receiptFileId: await makeReceipt(),
        },
      },
      ctxFor('organizer'),
    )
    const added = (
      await pool.query<{ id: string }>(
        `SELECT plp.id FROM po_line_purchases plp JOIN po_lines pl ON pl.id = plp.po_line_id WHERE pl.requisition_id=$1 AND pl.review_added_at IS NOT NULL`,
        [f.reqId],
      )
    ).rows[0]!.id
    await expect(remove(f, added)).rejects.toThrow(/added in this review/)
    expect(await purchaseExists(added)).toBe(true)
  })

  it('a purchase id from another requisition', async () => {
    const f = await reachFinanceReview()
    const g = await reachFinanceReview()
    await send(f.poA)
    await send(g.poA)
    await expect(M.removeReviewPurchase(null, { requisitionId: f.reqId, purchaseId: g.second, reason: 'x' }, ctxFor('organizer'))).rejects.toThrow(/not found/i)
    expect(await purchaseExists(g.second)).toBe(true)
  })
})

describe('who may remove a purchase', () => {
  it('the organizer and an admin may; a buyer, a stranger and another company may not', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await expect(remove(f, f.second, 'x', 'buyer')).rejects.toThrow(/organizer, or an admin/)
    await expect(remove(f, f.second, 'x', 'stranger')).rejects.toThrow(/organizer, or an admin/)
    const foreign: TestCtx = {
      auth: { companyId: 'f0000000-0000-0000-0000-0000000000ee', userId: userIds.admin, role: 'system_admin', module: 'all', sessionId: 'x' },
    }
    await expect(M.removeReviewPurchase(null, { requisitionId: f.reqId, purchaseId: f.second, reason: 'x' }, foreign)).rejects.toThrow(/not found/i)
    expect(await purchaseExists(f.second)).toBe(true)
    await remove(f, f.second, 'admin removes it', 'admin')
    expect(await purchaseExists(f.second)).toBe(false)
  })

  it('refuses a second removal of the same purchase', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await remove(f)
    await expect(remove(f)).rejects.toThrow(/not found/i)
  })
})

describe('the cases only a closer look at the data shows', () => {
  it('an item that stays on the requisition (part of it short) with one purchase: that purchase is the only one, and the page is not offered the button', async () => {
    const f = await reachFinanceReview({ shortThird: true })
    await send(f.poB)
    // the purchase's line is a line MADE from the item here, so only the purchase count can tell it is the item's only one
    const made = await pool.query<{ origin_line_id: string | null }>(`SELECT origin_line_id FROM po_lines WHERE purchase_id=$1`, [f.otherVendor])
    expect(made.rows[0]!.origin_line_id).not.toBeNull()
    expect((await canRemoveFlags(f))[f.otherVendor]).toBe(false)
    await expect(remove(f, f.otherVendor)).rejects.toThrow(/only purchase of "Other vendor item"/)
    expect(await purchaseExists(f.otherVendor)).toBe(true)
  })

  it('counts the items other stock changes already take off the order: two together cannot leave it empty', async () => {
    const f = await reachFinanceReview({ splitToC: true, thirdToC: true })
    await send(f.poC!)
    // vendor C's order holds line 3 and the 2 pc of line 2. Line 3 is planned to leave it (stock used instead of its purchase).
    await pool.query(`UPDATE po_lines SET review_stock_undo=$2::jsonb WHERE id=$1`, [f.lines[2], JSON.stringify([{ po_line_drops: [f.lines[2]] }])])
    await expect(remove(f, f.lonely!)).rejects.toThrow(/with no items/)
    expect(await purchaseExists(f.lonely!)).toBe(true)
    // without that plan the order keeps line 3 and the removal goes through
    await pool.query(`UPDATE po_lines SET review_stock_undo='[]'::jsonb WHERE id=$1`, [f.lines[2]])
    await remove(f, f.lonely!)
    expect(await purchaseExists(f.lonely!)).toBe(false)
    expect(await poLineIds(f.poC!)).toHaveLength(1)
  })

  it('a review that is open but has no order sent back (before the orders exist): send the requisition back to Items Bought instead', async () => {
    const f = await reachFinanceReview()
    await toLegacyReview(f.reqId, f.lines)
    expect(await reqStatus(f.reqId)).toBe('organizer_review')
    await expect(remove(f, f.second)).rejects.toThrow(/only in a review reopened for a purchase order Finance sent back/)
    expect(await purchaseExists(f.second)).toBe(true)
  })

  it('does not tell the person who removed it about their own purchase', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    await pool.query(`UPDATE po_line_purchases SET bought_by=$2 WHERE id=$1`, [f.second, userIds.organizer])
    await remove(f, f.second, 'My own mistake', 'organizer')
    // the notice is written without being awaited: give it the same time the positive case waits for
    await new Promise((r) => setTimeout(r, 700))
    const rows = await pool.query(`SELECT 1 FROM service_outbox WHERE event_type='REQ_REVIEW_LINE_REMOVED' AND payload->>'requisitionId'=$1`, [f.reqId])
    expect(rows.rows).toHaveLength(0)
  })

  it('refuses when the requisition left Organizer Review while the call was waiting for its row (nothing is removed)', async () => {
    const f = await reachFinanceReview()
    await send(f.poA)
    const c2 = await pool.connect()
    try {
      await c2.query('BEGIN')
      await c2.query(`SELECT 1 FROM requisitions WHERE id=$1 FOR UPDATE`, [f.reqId])
      const call = remove(f).then(
        () => 'removed',
        (e: Error) => e.message,
      )
      // wait until the call is queued behind the lock
      for (let i = 0; i < 60; i++) {
        const w = await pool.query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%FROM requisitions WHERE id=$1 AND company_id=$2 FOR UPDATE%'`,
        )
        if (w.rows.length > 0) break
        await new Promise((r) => setTimeout(r, 100))
      }
      await c2.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [f.reqId])
      await c2.query('COMMIT')
      expect(await call).toMatch(/only while the requisition is in Organizer Review/)
    } finally {
      c2.release()
    }
    expect(await purchaseExists(f.second)).toBe(true)
  })
})

describe('the note when only a purchase was removed (pure wording)', () => {
  it('says one purchase, keeps the quantity, price and vendor, and names the reason', () => {
    const text = describeRemovedLine({
      name: 'Split item',
      qty: 3,
      unit: 'pc',
      purchases: [{ vendor: 'Acme', qty: 3, price: 41, currency: 'USD', part: true }],
      reason: 'Not delivered',
    })
    expect(text).toBe('• Removed one purchase of "Split item": 3 pc at 41 USD from Acme. The item stays. Reason: Not delivered')
  })

  it('a whole item removed keeps its old wording', () => {
    const text = describeRemovedLine({
      name: 'Split item',
      qty: 10,
      unit: 'pc',
      purchases: [{ vendor: 'Acme', qty: 10, price: 40, currency: 'USD' }],
      reason: 'Not delivered',
    })
    expect(text).toContain('• Removed "Split item" (quantity 10 pc).')
    expect(text).not.toContain('The item stays')
  })
})
