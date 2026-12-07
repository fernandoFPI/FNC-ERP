// "Use stock instead" in a review reopened for a purchase order Finance sent back (playbook #145). Finance flags a line ("use it from
// factory"); the organizer covers all of it, or part of it, from stock instead of its purchase. The purchase is removed at once and the
// stock reserved, the PO line stays on the returned purchase order until the review is approved and then leaves it, the Store Out is
// made only at that approval, and Undo puts everything back while the review is open.
//
// Real Postgres, the real mutations and the real schema for the reads. The fixture is the real flow up to the fork (create, approve,
// buy, pass the review), so the purchase orders and po_lines.purchase_id links are made by the code under test. The only shortcut is
// the step to Finance review: the PO's status is set, with NOTHING received unless a test says so.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { confirmCheck, toLegacyReview } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL_PREFIX = 'reopen-stock-test-'
const CODE_PREFIX = 'REOPSTTEST-'
const VENDOR_PREFIX = 'REOPSTTEST-VENDOR-'
const FILE_PREFIX = 'reopsttest/'
const SKU_PREFIX = 'REOPSTTEST-SKU-'
const LOC_PREFIX = 'REOPSTTEST-LOC-'

type Who = 'organizer' | 'buyer' | 'admin' | 'keeper'
const WHO: Who[] = ['organizer', 'buyer', 'admin', 'keeper']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string
let productId: string
let locationId: string

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, role?: string): TestCtx => ({
  auth: {
    companyId: COMPANY_ID,
    userId: userIds[who],
    role: role ?? (who === 'admin' ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'reopen-stock-test',
  },
})
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut
const Q = resolvers.Query as unknown as Mut

async function makeReceipt(): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'receipt.jpg','image/jpeg',1024,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userIds.admin, `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return f.rows[0]!.id
}

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE company_id=$1 AND employee_number LIKE $2)`, [COMPANY_ID, `${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE company_id=$1 AND employee_number LIKE $2`, [COMPANY_ID, `${CODE_PREFIX}%`])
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
  await pool.query(`DELETE FROM project_material_issues WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_edit_requests WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_review_removed_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM purchase_orders WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs}) AND origin_line_id IS NOT NULL`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`, params)
  await pool.query(`DELETE FROM stock_balances WHERE product_id IN (SELECT id FROM products WHERE sku LIKE $1)`, [`${SKU_PREFIX}%`])
  await pool.query(`DELETE FROM stock_locations WHERE company_id=$1 AND name LIKE $2`, [COMPANY_ID, `${LOC_PREFIX}%`])
  await pool.query(`DELETE FROM products WHERE sku LIKE $1`, [`${SKU_PREFIX}%`])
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
  // a company-wide store keeper: a plain user holding the store_keeper position
  const keeperEmp = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Keeper','Tester',CURRENT_DATE,$3) RETURNING id`,
    [COMPANY_ID, userIds.keeper, `${CODE_PREFIX}KEEPER`],
  )
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, department_id, branch_id, is_active, assigned_by)
     VALUES ($1,$2,'store_keeper',NULL,NULL,true,$3)`,
    [COMPANY_ID, keeperEmp.rows[0]!.id, userIds.admin],
  )
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Reopened stock test project','approved',$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
    )
  ).rows[0]!.id
  const vendor = async (n: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`, [COMPANY_ID, `${VENDOR_PREFIX}${n}-${Date.now()}`])).rows[0]!.id
  vendorA = await vendor('A')
  vendorB = await vendor('B')
  productId = (
    await pool.query<{ id: string }>(
      `INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,'Shelf connector','unit','general') RETURNING id`,
      [COMPANY_ID, `${SKU_PREFIX}1`],
    )
  ).rows[0]!.id
  locationId = (
    await pool.query<{ id: string }>(
      `INSERT INTO stock_locations (company_id, name, type, is_active) VALUES ($1,$2,'warehouse',true) RETURNING id`,
      [COMPANY_ID, `${LOC_PREFIX}A`],
    )
  ).rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

const setStock = async (onHand: number, reservedQty = 0) => {
  await pool.query(`DELETE FROM stock_balances WHERE product_id=$1 AND location_id=$2`, [productId, locationId])
  await pool.query(`INSERT INTO stock_balances (product_id, location_id, qty_on_hand, qty_reserved) VALUES ($1,$2,$3,$4)`, [
    productId,
    locationId,
    onHand,
    reservedQty,
  ])
}
const reservedAt = async () =>
  Number(
    (await pool.query<{ qty_reserved: string }>(`SELECT qty_reserved FROM stock_balances WHERE product_id=$1 AND location_id=$2`, [productId, locationId])).rows[0]!
      .qty_reserved,
  )

interface Fixture {
  reqId: string
  lines: string[] // the requisition's own lines, in order
  poA: string
  poB: string
  numberA: string
  purchases: string[] // one per line, in order
}

// A direct supply requisition with three lines of 5 x 40 USD: lines 1 and 2 (catalog items) from vendor A, line 3 from vendor B,
// each bought in full with a receipt. It passes the review (the real fork makes two purchase orders) and both are put at Finance
// review with nothing received. Stock: 50 of the product on a shelf.
async function reachFinanceReview(opts: { partStock?: boolean; twoPurchases?: boolean } = {}): Promise<Fixture> {
  const created = (await M.createRequisition(
    null,
    {
      input: { reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: [1, 2, 3].map((n) => ({ description: `Reopen item ${n}`, qty: 5, unit_price: 40, uom: 'pc', requested_currency_code: 'USD' })),
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  // the organizer's check now sits between the submission and the approval (playbook #144)
  await confirmCheck(created.id, ctxFor('organizer'))
  await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
  const lines = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [created.id])).rows.map((r) => r.id)
  await pool.query(`UPDATE po_lines SET product_id=$2 WHERE id = ANY($1::uuid[])`, [[lines[0], lines[1]], productId])
  const purchases: string[] = []
  for (const [i, lineId] of lines.entries()) {
    if (i === 0 && opts.twoPurchases) {
      // line 1 bought in two purchases from the same vendor (3 + 2): the line itself is the order line of the first, the second is
      // a line made from it
      for (const q of [3, 2]) {
        const p2 = (await M.recordLinePurchase(
          null,
          { input: { lineId, vendorId: vendorA, qty: q, actualUnitPrice: 40, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
          asAdmin('buyer'),
        )) as { id: string }
        purchases.push(p2.id)
      }
      continue
    }
    const p = (await M.recordLinePurchase(
      null,
      { input: { lineId, vendorId: i < 2 ? vendorA : vendorB, qty: 5, actualUnitPrice: 40, currencyCode: 'USD', receiptFileId: await makeReceipt() } },
      asAdmin('buyer'),
    )) as { id: string }
    purchases.push(p.id)
  }
  if (opts.partStock) {
    // Line 1 was lowered to 3 and the other 2 taken from stock in the FIRST review, so when the orders are made the item stays on
    // the requisition (as the stock part) and its purchase becomes a separate line of the order made from it.
    await setStock(50, 0)
    // Finish Buying now forks straight to Sourcing, so the review after buying is rebuilt the way the leftover reviews are (playbook #144)
    await toLegacyReview(created.id, lines)
    await M.editReviewPurchase(null, { reason: 'Test reason', purchaseId: purchases[0], qty: 3 }, ctxFor('organizer'))
    await M.takeReviewLineFromStock(null, { reason: 'Test reason', requisitionId: created.id, lineId: lines[0], sourceLocationId: locationId, qty: 2 }, ctxFor('organizer'))
    await M.submitReviewForApproval(null, { requisitionId: created.id }, ctxFor('organizer'))
    await M.approveReviewStock(null, { requisitionId: created.id }, ctxFor('admin'))
    await M.approveReview(null, { requisitionId: created.id }, ctxFor('admin'))
  }
  // otherwise the purchase orders were already made, straight to Sourcing, when the last purchase was recorded
  const pos = await pool.query<{ id: string; po_number: string; vendor_id: string }>(`SELECT id, po_number, vendor_id FROM purchase_orders WHERE requisition_id=$1`, [created.id])
  const a = pos.rows.find((p) => p.vendor_id === vendorA)!
  const b = pos.rows.find((p) => p.vendor_id === vendorB)!
  for (const po of [a, b]) await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
  // the first review's 2 units are still reserved for the item's Store Out
  await setStock(50, opts.partStock ? 2 : 0)
  return { reqId: created.id, lines, poA: a.id, poB: b.id, numberA: a.po_number, purchases }
}

async function poLines(poId: string) {
  return (
    await pool.query<{ id: string; purchase_id: string | null; qty_ordered: string; total_price: string; audit_status: string | null; line_number: number }>(
      `SELECT id, purchase_id, qty_ordered, total_price, audit_status, line_number FROM po_lines WHERE po_id=$1 ORDER BY line_number`,
      [poId],
    )
  ).rows
}
async function poRow(id: string) {
  return (await pool.query<{ status: string; total_amount: string | null }>(`SELECT status, total_amount FROM purchase_orders WHERE id=$1`, [id])).rows[0]!
}
const reqStatus = async (id: string) => (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [id])).rows[0]!.status
const purchaseCount = async (lineId: string) =>
  Number((await pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM po_line_purchases WHERE po_line_id=$1`, [lineId])).rows[0]!.c)
const receiptCount = async (purchaseId: string) =>
  Number((await pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1`, [purchaseId])).rows[0]!.c)
const rootRow = async (lineId: string) =>
  (
    await pool.query<{ qty_from_stock: string; review_stock_qty: string | null; review_stock_undo: unknown[] | null; source_location_id: string | null }>(
      `SELECT qty_from_stock, review_stock_qty, review_stock_undo, source_location_id FROM po_lines WHERE id=$1`,
      [lineId],
    )
  ).rows[0]!
const storeOutLines = async (reqId: string) =>
  (
    await pool.query<{ po_line_id: string; qty_issued: string; status: string }>(
      `SELECT m.po_line_id, m.qty_issued, h.status FROM project_material_issue_lines m JOIN project_material_issues h ON h.id = m.issue_id WHERE h.requisition_id=$1`,
      [reqId],
    )
  ).rows
const logActions = async (reqId: string) =>
  (await pool.query<{ action: string }>(`SELECT action FROM requisition_approval_log WHERE requisition_id=$1 ORDER BY created_at`, [reqId])).rows.map((r) => r.action)

// Finance has to say which lines are wrong: by default the first line of the purchase order (the item of requisition line 1).
const send = async (f: Fixture, poId = f.poA, reason = 'Use it from the factory stock') => {
  const first = (await poLines(poId))[0]!
  return M.returnPOToOrganizer(null, { id: poId, reason, lineFlags: [{ lineId: first.id, reason: 'use it from factory' }] }, ctxFor('admin'))
}
async function reopened(): Promise<Fixture> {
  const f = await reachFinanceReview()
  await send(f)
  expect(await reqStatus(f.reqId)).toBe('organizer_review')
  return f
}

const replace = (f: Fixture, lineId: string, qty?: number, who: Who = 'organizer') =>
  M.replaceReviewPurchasesWithStock(null, { reason: 'Test reason', requisitionId: f.reqId, lineId, sourceLocationId: locationId, ...(qty === undefined ? {} : { qty }) }, ctxFor(who))
const undo = (f: Fixture, lineId: string, who: Who = 'organizer') => M.undoReviewStockInstead(null, { requisitionId: f.reqId, lineId }, ctxFor(who))
const submit = (f: Fixture) => M.submitReviewForApproval(null, { requisitionId: f.reqId }, ctxFor('organizer'))
const approve = async (f: Fixture) => {
  await M.approveReviewStock(null, { requisitionId: f.reqId }, ctxFor('admin'))
  return M.approveReview(null, { requisitionId: f.reqId }, ctxFor('admin'))
}

describe('use stock instead of the whole purchase', () => {
  it('removes the purchase and its receipt and reserves the stock, but leaves the PO line on the returned order until approval', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    expect(await purchaseCount(f.lines[0]!)).toBe(0)
    expect(await receiptCount(f.purchases[0]!)).toBe(0)
    const root = await rootRow(f.lines[0]!)
    expect(Number(root.qty_from_stock)).toBe(5)
    expect(Number(root.review_stock_qty)).toBe(5)
    expect(root.source_location_id).toBe(locationId)
    expect(await reservedAt()).toBe(5)
    // the PO line is still on the locked purchase order, with its link to the purchase cleared
    const lines = await poLines(f.poA)
    expect(lines).toHaveLength(2)
    expect(lines.some((l) => l.purchase_id === f.purchases[0])).toBe(false)
    expect((await poRow(f.poA)).status).toBe('returned_to_organizer')
    // nothing is issued before the approval
    expect(await storeOutLines(f.reqId)).toHaveLength(0)
    expect(await logActions(f.reqId)).toContain('review_used_stock_instead')
  })

  it('needs the store keeper first, then the administrator; at approval the PO line leaves the order and the Store Out is made', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    await submit(f)
    await expect(M.approveReview(null, { requisitionId: f.reqId }, ctxFor('admin'))).rejects.toThrow(/store keeper/i)
    // a Finance return is approved at Pending approval (playbook #144)
    expect(await reqStatus(f.reqId)).toBe('pending_approval')
    expect(await storeOutLines(f.reqId)).toHaveLength(0)
    await approve(f)

    expect(await reqStatus(f.reqId)).toBe('sourcing')
    const po = await poRow(f.poA)
    expect(po.status).toBe('finance_review') // no receipt is needed for what left
    const lines = await poLines(f.poA)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.purchase_id).toBe(f.purchases[1])
    expect(Number(po.total_amount)).toBe(200)
    expect(lines[0]!.audit_status).toBe('pending') // Finance audits it again
    // the Finance-flagged line is gone with the move, its Store Out is a draft for exactly the quantity
    const outs = await storeOutLines(f.reqId)
    expect(outs).toHaveLength(1)
    expect(outs[0]).toMatchObject({ po_line_id: f.lines[0], status: 'draft' })
    expect(Number(outs[0]!.qty_issued)).toBe(5)
    expect(await reservedAt()).toBe(5) // still reserved until a store keeper confirms the Store Out
    const log = await pool.query<{ notes: string }>(`SELECT notes FROM po_approval_log WHERE po_id=$1 ORDER BY created_at DESC LIMIT 1`, [f.poA])
    expect(log.rows[0]!.notes).toContain('1 line(s) moved to stock')
    // the note names the item and says it is covered from stock now (playbook #167)
    expect(log.rows[0]!.notes).toContain('\n• "Reopen item 1": no longer bought, covered from stock instead. Reason: Test reason')
  })
})

describe('use stock instead of part of a purchase', () => {
  it('lowers the purchase and the PO line, keeps the vendor and the receipt, and makes the Store Out for just the part', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!, 2)
    expect(await purchaseCount(f.lines[0]!)).toBe(1)
    expect(await receiptCount(f.purchases[0]!)).toBe(1)
    expect(Number((await rootRow(f.lines[0]!)).qty_from_stock)).toBe(2)
    expect(await reservedAt()).toBe(2)
    await submit(f)
    await approve(f)

    const lines = await poLines(f.poA)
    expect(lines).toHaveLength(2)
    const l1 = lines.find((l) => l.purchase_id === f.purchases[0])!
    expect(Number(l1.qty_ordered)).toBe(3)
    expect(Number(l1.total_price)).toBe(120)
    // the item was split in two: its purchase is a NEW line of the order made from the item, and the item itself left the order
    // as the stock part (2 ordered, 2 from stock), the way the fork shapes a part-stock item
    expect(l1.id).not.toBe(f.lines[0])
    const item = await pool.query<{ po_id: string | null; qty_ordered: string; qty_from_stock: string; origin: string | null }>(
      `SELECT po_id, qty_ordered, qty_from_stock, NULL::uuid AS origin FROM po_lines WHERE id=$1`,
      [f.lines[0]],
    )
    expect(item.rows[0]!.po_id).toBeNull()
    expect(Number(item.rows[0]!.qty_ordered)).toBe(2)
    expect(Number(item.rows[0]!.qty_from_stock)).toBe(2)
    const madeRow = await pool.query<{ origin_line_id: string | null; qty_from_stock: string }>(
      `SELECT origin_line_id, qty_from_stock FROM po_lines WHERE id=$1`,
      [l1.id],
    )
    expect(madeRow.rows[0]!.origin_line_id).toBe(f.lines[0])
    expect(Number(madeRow.rows[0]!.qty_from_stock)).toBe(0)
    expect((await poRow(f.poA)).status).toBe('finance_review') // fewer, not more: no receipt needed
    const outs = await storeOutLines(f.reqId)
    expect(outs).toHaveLength(1)
    expect(Number(outs[0]!.qty_issued)).toBe(2)
  })

  it('the order line the split makes carries the Inventory cost frozen at approval, like the item it was made from (playbook #152)', async () => {
    const f = await reopened()
    // This fixture gives the line its product after the requisition was approved, so approval froze nothing here: put the state
    // approval writes (a Cost of 42 USD, frozen) on the item, and check that the split copies it.
    await pool.query(
      `UPDATE po_lines SET approved_inventory_cost=42, approved_inventory_cost_currency='USD', inventory_cost_frozen_at=NOW() WHERE id=$1`,
      [f.lines[0]],
    )
    await replace(f, f.lines[0]!, 2)
    await submit(f)
    await approve(f)
    const made = (await poLines(f.poA)).find((l) => l.purchase_id === f.purchases[0])!
    expect(made.id).not.toBe(f.lines[0]) // the split really happened: the purchase is a NEW line
    const rows = await pool.query<{ id: string; cost: string | null; ccy: string | null; frozen: boolean }>(
      `SELECT id, approved_inventory_cost::text AS cost, approved_inventory_cost_currency AS ccy,
              inventory_cost_frozen_at IS NOT NULL AS frozen
         FROM po_lines WHERE id = ANY($1::uuid[])`,
      [[f.lines[0], made.id]],
    )
    expect(rows.rows).toHaveLength(2)
    // both are frozen at the same figure and currency (the new line copied it, it did not read the product again)
    expect(rows.rows.map((r) => r.frozen)).toEqual([true, true])
    expect(rows.rows.map((r) => parseFloat(r.cost!))).toEqual([42, 42])
    expect(rows.rows.map((r) => r.ccy)).toEqual(['USD', 'USD'])
  })
})

const storeOutQty = async (reqId: string, lineId: string) =>
  Number(
    (await pool.query<{ q: string }>(
      `SELECT COALESCE(SUM(m.qty_issued),0) AS q -- currency-safe: a stock quantity
         FROM project_material_issue_lines m JOIN project_material_issues h ON h.id = m.issue_id
        WHERE h.requisition_id=$1 AND m.po_line_id=$2 AND h.status <> 'cancelled'`,
      [reqId, lineId],
    )).rows[0]!.q,
  )

describe('an item that was already part stock when the purchase orders were made', () => {
  // The item (the requisition line) stays on the requisition with 2 from stock; its purchase of 3 is a line of the order made
  // from it (origin_line_id). Finance returns the order and the organizer takes the purchase from stock.
  it('all of it: the order line made from the item is deleted at approval and the item becomes fully stock', async () => {
    const f = await reachFinanceReview({ partStock: true })
    expect(await storeOutQty(f.reqId, f.lines[0]!)).toBe(2)
    await send(f)
    await replace(f, f.lines[0]!)
    const root = await rootRow(f.lines[0]!)
    expect(Number(root.qty_from_stock)).toBe(5)
    expect(await reservedAt()).toBe(2 + 3)
    await submit(f)
    await approve(f)
    expect(await reqStatus(f.reqId)).toBe('sourcing')
    const lines = await poLines(f.poA)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.purchase_id).toBe(f.purchases[1])
    expect(Number((await poRow(f.poA)).total_amount)).toBe(200)
    expect(await storeOutQty(f.reqId, f.lines[0]!)).toBe(5) // the 2 from the first review and the 3 now
    const ordered = await pool.query<{ qty_ordered: string; po_id: string | null }>(`SELECT qty_ordered, po_id FROM po_lines WHERE id=$1`, [f.lines[0]])
    expect(Number(ordered.rows[0]!.qty_ordered)).toBe(5)
    expect(ordered.rows[0]!.po_id).toBeNull()
    const note = await pool.query<{ notes: string }>(`SELECT notes FROM po_approval_log WHERE po_id=$1 ORDER BY created_at DESC LIMIT 1`, [f.poA])
    expect(note.rows[0]!.notes).toContain('\n• "Reopen item 1": no longer bought, covered from stock instead. Reason: Test reason')
  })

  it('part of it: the order line is lowered and the item takes the rest as stock', async () => {
    const f = await reachFinanceReview({ partStock: true })
    await send(f)
    await replace(f, f.lines[0]!, 1)
    const root = await rootRow(f.lines[0]!)
    expect(Number(root.qty_from_stock)).toBe(3)
    await submit(f)
    await approve(f)
    const lines = await poLines(f.poA)
    const made = lines.find((l) => l.purchase_id === f.purchases[0])!
    expect(Number(made.qty_ordered)).toBe(2)
    expect(Number(made.total_price)).toBe(80)
    expect(await storeOutQty(f.reqId, f.lines[0]!)).toBe(3)
    // a part taken from stock lowers the order line, and the note says from what to what
    const note = await pool.query<{ notes: string }>(`SELECT notes FROM po_approval_log WHERE po_id=$1 ORDER BY created_at DESC LIMIT 1`, [f.poA])
    expect(note.rows[0]!.notes).toMatch(/quantity 3 → 2 pc/)
  })

  it('undo gives the item its ordered quantity and its purchase back, linked to its order line', async () => {
    const f = await reachFinanceReview({ partStock: true })
    await send(f)
    await replace(f, f.lines[0]!)
    await undo(f, f.lines[0]!)
    const ordered = await pool.query<{ qty_ordered: string; qty_from_stock: string }>(`SELECT qty_ordered, qty_from_stock FROM po_lines WHERE id=$1`, [f.lines[0]])
    expect(Number(ordered.rows[0]!.qty_ordered)).toBe(2)
    expect(Number(ordered.rows[0]!.qty_from_stock)).toBe(2)
    expect(await purchaseCount(f.lines[0]!)).toBe(1)
    expect((await poLines(f.poA)).filter((l) => l.purchase_id === f.purchases[0])).toHaveLength(1)
    expect(await reservedAt()).toBe(2)
  })
})

describe('an item bought in two purchases', () => {
  it('part of it is not offered (which purchase gives it up is the organizer call); all of it is, and both leave the order', async () => {
    const f = await reachFinanceReview({ twoPurchases: true })
    await send(f)
    await expect(replace(f, f.lines[0]!, 1)).rejects.toThrow(/bought in 2 purchases/)
    expect(await purchaseCount(f.lines[0]!)).toBe(2)
    expect(await reservedAt()).toBe(0)
    await replace(f, f.lines[0]!)
    expect(await purchaseCount(f.lines[0]!)).toBe(0)
    expect(Number((await rootRow(f.lines[0]!)).qty_from_stock)).toBe(5)
    await submit(f)
    await approve(f)
    const lines = await poLines(f.poA)
    expect(lines).toHaveLength(1) // only line 2 is left on the order
    expect(Number((await poRow(f.poA)).total_amount)).toBe(200)
    expect(await storeOutQty(f.reqId, f.lines[0]!)).toBe(5)
  })
})

describe('undo while the review is open', () => {
  it('puts the whole purchase back with its receipt and its link to the PO line, and the approval then drops nothing', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    await undo(f, f.lines[0]!)
    expect(await purchaseCount(f.lines[0]!)).toBe(1)
    expect(await receiptCount(f.purchases[0]!)).toBe(1)
    expect(await reservedAt()).toBe(0)
    const root = await rootRow(f.lines[0]!)
    expect(Number(root.qty_from_stock)).toBe(0)
    expect(root.review_stock_qty).toBeNull()
    expect((await poLines(f.poA)).filter((l) => l.purchase_id === f.purchases[0])).toHaveLength(1)
    await M.confirmReview(null, { requisitionId: f.reqId }, ctxFor('organizer'))
    expect(await reqStatus(f.reqId)).toBe('sourcing')
    expect(await poLines(f.poA)).toHaveLength(2)
    expect(await storeOutLines(f.reqId)).toHaveLength(0)
  })

  it('gives a lowered purchase its quantity back', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!, 2)
    await undo(f, f.lines[0]!)
    const q = await pool.query<{ qty: string }>(`SELECT qty FROM po_line_purchases WHERE id=$1`, [f.purchases[0]])
    expect(Number(q.rows[0]!.qty)).toBe(5)
    expect(await reservedAt()).toBe(0)
  })

  it('refuses to undo a use of stock that was made before the purchase orders existed', async () => {
    const f = await reopened()
    await pool.query(`UPDATE po_lines SET review_stock_undo='[{"took":1}]'::jsonb WHERE id=$1`, [f.lines[0]])
    await expect(undo(f, f.lines[0]!)).rejects.toThrow(/before the purchase orders were created/)
  })
})

describe('what it refuses, with nothing changed', () => {
  it('a purchase on a purchase order Finance did not send back', async () => {
    const f = await reopened()
    await expect(replace(f, f.lines[2]!)).rejects.toThrow(/not sent back/)
    expect(await purchaseCount(f.lines[2]!)).toBe(1)
    expect(await reservedAt()).toBe(0)
  })

  it('an item that already has goods received on the order: all of it, and a part that would go below what arrived', async () => {
    const f = await reopened()
    await pool.query(`UPDATE po_lines SET qty_received=3 WHERE purchase_id=$1`, [f.purchases[0]])
    await expect(replace(f, f.lines[0]!)).rejects.toThrow(/already has 3 received/)
    await expect(replace(f, f.lines[0]!, 3)).rejects.toThrow(/already has 3 received/)
    expect(await purchaseCount(f.lines[0]!)).toBe(1)
    expect(await receiptCount(f.purchases[0]!)).toBe(1)
    expect(await reservedAt()).toBe(0)
  })

  it('leaving the purchase order with no items', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    await expect(replace(f, f.lines[1]!)).rejects.toThrow(/no items/)
    expect(await purchaseCount(f.lines[1]!)).toBe(1)
    expect(await reservedAt()).toBe(5)
  })

  it('a buyer who is not the organizer, and a shelf that cannot give the quantity', async () => {
    const f = await reopened()
    await expect(replace(f, f.lines[0]!, undefined, 'buyer')).rejects.toThrow(/organizer, or an admin/)
    await setStock(3, 0)
    await expect(replace(f, f.lines[0]!)).rejects.toThrow(/Insufficient available stock/)
    expect(await purchaseCount(f.lines[0]!)).toBe(1)
    expect(await receiptCount(f.purchases[0]!)).toBe(1)
  })

  it('stock is still not offered for the other stock actions', async () => {
    const f = await reopened()
    await expect(
      M.takeReviewLineFromStock(null, { reason: 'Test reason', requisitionId: f.reqId, lineId: f.lines[0], sourceLocationId: locationId, qty: 1 }, ctxFor('organizer')),
    ).rejects.toThrow(/is not available while the review is reopened/)
  })

  it('approval checks again: a PO that would be left with no items is refused and nothing changes', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    // something else removed the order's other line meanwhile
    const other = (await poLines(f.poA)).find((l) => l.purchase_id === f.purchases[1])!
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [other.id])
    await submit(f)
    await M.approveReviewStock(null, { requisitionId: f.reqId }, ctxFor('admin'))
    await expect(M.approveReview(null, { requisitionId: f.reqId }, ctxFor('admin'))).rejects.toThrow(/no items/)
    // a Finance return is approved at Pending approval (playbook #144)
    expect(await reqStatus(f.reqId)).toBe('pending_approval')
    expect((await poRow(f.poA)).status).toBe('returned_to_organizer')
    expect(await storeOutLines(f.reqId)).toHaveLength(0)
  })
})

describe('a new round starts clean', () => {
  it('forgets what the earlier review took from stock and its undo entries when Finance sends a PO back', async () => {
    const f = await reachFinanceReview()
    await pool.query(`UPDATE po_lines SET review_stock_qty=3, review_stock_undo='[{"took":3}]'::jsonb WHERE id=$1`, [f.lines[0]])
    await send(f)
    const root = await rootRow(f.lines[0]!)
    expect(root.review_stock_qty).toBeNull()
    expect(root.review_stock_undo).toBeNull()
  })
})

describe('the real schema', () => {
  it('shows Undo for a use of stock made in this review', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    const res = await server.executeOperation(
      { query: `query($id: ID!) { requisition(id: $id) { lines { id review_can_undo_stock qty_from_stock } review { reopened_pos { id } } } }`, variables: { id: f.reqId } },
      { contextValue: ctxFor('organizer') },
    )
    if (res.body.kind !== 'single') throw new Error('unexpected response')
    expect(res.body.singleResult.errors).toBeUndefined()
    const r = (res.body.singleResult.data as { requisition: { lines: { id: string; review_can_undo_stock: boolean }[]; review: { reopened_pos: { id: string }[] } } }).requisition
    expect(r.lines.find((l) => l.id === f.lines[0])!.review_can_undo_stock).toBe(true)
    expect(r.review.reopened_pos.map((p) => p.id)).toEqual([f.poA])
  })
})

describe("the store keeper's sign-off in the approval of a Finance return (playbook #144)", () => {
  const flagFor = async (reqId: string, who: Who): Promise<boolean> => {
    const res = await server.executeOperation(
      { query: `query($id: ID!) { requisition(id: $id) { review { caller_can_decide_stock } } }`, variables: { id: reqId } },
      { contextValue: ctxFor(who) },
    )
    if (res.body.kind !== 'single') throw new Error('unexpected response')
    expect(res.body.singleResult.errors).toBeUndefined()
    // `review` is null when this requisition is not in a review at all
    return (res.body.singleResult.data as { requisition: { review: { caller_can_decide_stock: boolean } | null } }).requisition.review?.caller_can_decide_stock ?? false
  }
  const inQueue = async (reqId: string, who: Who): Promise<boolean> =>
    ((await Q.myRequisitionApprovalQueue(null, {}, ctxFor(who))) as { id: string }[]).some((r) => r.id === reqId)

  it('is offered and queued at Pending approval while a purchase order is held, and a plain store keeper can sign', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    await submit(f)
    expect(await reqStatus(f.reqId)).toBe('pending_approval')
    // the page flag: the store keeper, not the organizer
    expect(await flagFor(f.reqId, 'keeper')).toBe(true)
    expect(await flagFor(f.reqId, 'organizer')).toBe(false)
    // the queue: the store keeper sees it until they sign
    expect(await inQueue(f.reqId, 'keeper')).toBe(true)
    await M.approveReviewStock(null, { requisitionId: f.reqId }, ctxFor('keeper'))
    const log = await pool.query<{ from_status: string; to_status: string; actor_position: string }>(
      `SELECT from_status, to_status, actor_position FROM requisition_approval_log WHERE requisition_id=$1 AND action='approve_stock_review'`,
      [f.reqId],
    )
    expect(log.rows).toEqual([{ from_status: 'pending_approval', to_status: 'pending_approval', actor_position: 'store_keeper' }])
    expect(await inQueue(f.reqId, 'keeper')).toBe(false)
    // and the administrator can now approve
    await M.approveReview(null, { requisitionId: f.reqId }, ctxFor('admin'))
    expect(await reqStatus(f.reqId)).not.toBe('pending_approval')
  })

  it('is not offered to a store keeper once no purchase order is held (an ordinary approval is not theirs)', async () => {
    const f = await reopened()
    await replace(f, f.lines[0]!)
    await submit(f)
    await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE requisition_id=$1`, [f.reqId])
    expect(await flagFor(f.reqId, 'keeper')).toBe(false)
    await expect(M.approveReviewStock(null, { requisitionId: f.reqId }, ctxFor('keeper'))).rejects.toThrow(/not waiting/)
  })
})
