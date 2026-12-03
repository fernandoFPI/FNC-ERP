// A purchase entered as the TOTAL the vendor charged (migration 343, playbook #151): 67,000 for 30 pieces is 2,233.3333... per
// piece, which no four-decimal unit price can hold (30 x 2,233.3333 = 66,999.999). The buyer types the total, the system stores it as
// the exact money of the purchase and derives the unit price from it as a rounded reference.
//
// Real Postgres, the real mutations and the real schema for what the page reads. The fixture is the real flow up to the fork (create,
// approve, buy, pass the check) so the purchase orders and their purchase links are made by the code under test; the only shortcut is
// the last step to Finance review (the lines are marked received and the status set), as in po-return-to-organizer-review.test.ts.
// purchase-line-total-cost.test.ts covers the readers of the money (jobsite cost, returns, committed).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  derivedUnitPrice,
  lineTotalProblem,
  moneyDiffers,
  planPurchasePrice,
  purchaseMoney,
  purchaseMoneySql,
  scaleLineTotal,
} from '../src/lib/purchaseTotal.js'
import { passReview, confirmCheck } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL_PREFIX = 'line-total-test-'
const CODE_PREFIX = 'LTOTTEST-'
const VENDOR_PREFIX = 'LTOTTEST-VENDOR-'
const FILE_PREFIX = 'ltottest/'

type Who = 'organizer' | 'buyer' | 'admin'
const WHO: Who[] = ['organizer', 'buyer', 'admin']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string
let toleranceBefore: { tolerance_pct: string; tolerance_abs: string; is_provisional: boolean } | null = null

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, role?: string): TestCtx => ({
  auth: {
    companyId: COMPANY_ID,
    userId: userIds[who],
    role: role ?? (who === 'admin' ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'line-total-test',
  },
})
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

async function makeReceipt(): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'receipt.jpg','image/jpeg',1024,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userIds.admin, `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return f.rows[0]!.id
}

interface PurchaseRow {
  id: string
  qty: string
  actual_unit_price: string
  discounted_unit_price: string | null
  line_total: string | null
  over_tolerance: boolean
  review_original_price: string | null
}
async function purchaseRow(id: string): Promise<PurchaseRow> {
  return (
    await pool.query<PurchaseRow>(
      `SELECT id, qty::text, actual_unit_price::text, discounted_unit_price::text, line_total::text, over_tolerance, review_original_price::text
         FROM po_line_purchases WHERE id=$1`,
      [id],
    )
  ).rows[0]!
}
const num = (v: string | null | undefined) => (v == null ? null : parseFloat(v))

// Three lines. Lines 1 and 2 (30 pieces, estimated 2,250 USD each) go to vendor A and line 3 (5 pieces at 40) to vendor B.
async function createAndApprove(): Promise<{ reqId: string; lines: string[] }> {
  const created = (await M.createRequisition(
    null,
    {
      input: {
        reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: [
          { qty: 30, unit_price: 2250 },
          { qty: 30, unit_price: 2250 },
          { qty: 5, unit_price: 40 },
        ].map((l, i) => ({
          description: `Total item ${i + 1}`,
          qty: l.qty,
          unit_price: l.unit_price,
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
  const lines = (
    await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [created.id])
  ).rows.map((r) => r.id)
  return { reqId: created.id, lines }
}

type Priced = { price?: number; total?: number; discounted?: number | null }
async function record(lineId: string, vendorId: string, qty: number, p: Priced): Promise<{ id: string }> {
  return (await M.recordLinePurchase(
    null,
    {
      input: {
        lineId,
        vendorId,
        qty,
        ...(p.price === undefined ? {} : { actualUnitPrice: p.price }),
        ...(p.total === undefined ? {} : { lineTotal: p.total }),
        ...(p.discounted === undefined ? {} : { discountedUnitPrice: p.discounted }),
        currencyCode: 'USD',
        receiptFileId: await makeReceipt(),
      },
    },
    asAdmin('buyer'),
  )) as { id: string }
}

interface Fixture {
  reqId: string
  lines: string[]
  purchases: string[] // one per line
  poA: string
  poB: string
}
// Line 1: 30 pieces bought for a TYPED total of 67,000. Line 2: 30 pieces bought at a unit price of 2,250 (67,500). Line 3: 5 at 40.
async function reachFinanceReview(): Promise<Fixture> {
  const { reqId, lines } = await createAndApprove()
  const purchases = [
    (await record(lines[0]!, vendorA, 30, { total: 67000 })).id,
    (await record(lines[1]!, vendorA, 30, { price: 2250 })).id,
    (await record(lines[2]!, vendorB, 5, { price: 40 })).id,
  ]
  await passReview(reqId, ctxFor('organizer'))
  const pos = await pool.query<{ id: string; vendor_id: string }>(
    `SELECT id, vendor_id FROM purchase_orders WHERE requisition_id=$1`,
    [reqId],
  )
  const a = pos.rows.find((p) => p.vendor_id === vendorA)!
  const b = pos.rows.find((p) => p.vendor_id === vendorB)!
  for (const po of [a, b]) {
    await pool.query(`UPDATE po_lines SET qty_received = 0 WHERE po_id=$1`, [po.id])
    await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
  }
  return { reqId, lines, purchases, poA: a.id, poB: b.id }
}

async function poLine(poId: string, purchaseId: string) {
  return (
    await pool.query<{ unit_price: string; total_price: string; qty_ordered: string }>(
      `SELECT unit_price::text, total_price::text, qty_ordered::text FROM po_lines WHERE po_id=$1 AND purchase_id=$2`,
      [poId, purchaseId],
    )
  ).rows[0]!
}
async function poTotal(poId: string): Promise<number> {
  return parseFloat((await pool.query<{ t: string }>(`SELECT total_amount::text AS t FROM purchase_orders WHERE id=$1`, [poId])).rows[0]!.t)
}
const send = async (f: Fixture, flaggedPurchase: string, poId: string) => {
  const line = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE po_id=$1 AND purchase_id=$2`, [poId, flaggedPurchase])).rows[0]!.id
  await M.returnPOToOrganizer(
    null,
    { id: poId, reason: 'Totals on the invoice do not match', lineFlags: [{ lineId: line, reason: 'wrong total' }] },
    ctxFor('admin'),
  )
}
async function approveReopened(f: Fixture) {
  await M.submitReviewForApproval(null, { requisitionId: f.reqId }, ctxFor('organizer'))
  await M.approveReview(null, { requisitionId: f.reqId }, ctxFor('admin'))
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
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Line total test project','approved',$3) RETURNING id`,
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
  const before = await pool.query(
    `SELECT tolerance_pct, tolerance_abs, is_provisional FROM company_price_tolerance WHERE company_id=$1 AND currency_code='USD'`,
    [COMPANY_ID],
  )
  toleranceBefore = before.rows[0] ?? null
  // 5% or 1 USD, whichever is less: an approved price of 2,250 tolerates up to 2,251 and no more.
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

describe('the rule in lib/purchaseTotal.ts', () => {
  const base = { qty: 30, list: 2250, discounted: null, lineTotal: null }

  it('the money is the typed total when there is one, otherwise quantity x the price that counts', () => {
    expect(purchaseMoney({ qty: 30, list: 2233.3333, lineTotal: 67000 })).toBe(67000)
    expect(purchaseMoney({ qty: 30, list: '2233.3333', lineTotal: '67000.0000' })).toBe(67000)
    expect(purchaseMoney({ qty: 30, list: 2250 })).toBe(67500)
    expect(purchaseMoney({ qty: 5, list: 42.5, discounted: 40 })).toBe(200)
    expect(purchaseMoney({ qty: 5, list: 42.5, discounted: 40, lineTotal: null })).toBe(200)
  })

  it('derives the unit price from a total to the four decimals a price is stored with', () => {
    expect(derivedUnitPrice(67000, 30)).toBe(2233.3333)
    expect(derivedUnitPrice(100, 3)).toBe(33.3333)
    expect(derivedUnitPrice(200, 8)).toBe(25)
  })

  it('scales a total with the quantity', () => {
    expect(scaleLineTotal(67000, 30, 15)).toBe(33500)
    expect(scaleLineTotal(67000, 30, 10)).toBe(22333.3333)
  })

  it('refuses a total that is not above zero, in words', () => {
    expect(lineTotalProblem(null)).toBeNull()
    expect(lineTotalProblem(67000)).toBeNull()
    expect(lineTotalProblem(0)).toMatch(/greater than 0/)
    expect(lineTotalProblem(-5)).toMatch(/greater than 0/)
  })

  it('tells a rounding difference from a real one', () => {
    expect(moneyDiffers(67000, 66999.999, 30)).toBe(false)
    expect(moneyDiffers(67000, 66999, 30)).toBe(true)
  })

  it('a typed total makes the total the money and derives the price, with no discount', () => {
    const p = planPurchasePrice(base, { discountGiven: false, lineTotal: 67000 })
    expect(p).toEqual({ qty: 30, list: 2233.3333, discounted: null, lineTotal: 67000, money: 67000 })
  })

  it('a typed total together with a unit price, or with a price after discount, is refused', () => {
    expect(() => planPurchasePrice(base, { discountGiven: false, list: 2233, lineTotal: 67000 })).toThrow(/either the unit price or the line total/i)
    expect(() => planPurchasePrice(base, { discountGiven: true, discounted: 2000, lineTotal: 67000 })).toThrow(
      /either the line total or a price after discount/i,
    )
    expect(() => planPurchasePrice(base, { discountGiven: false, lineTotal: 0 })).toThrow(/greater than 0/)
    // a discount argument that REMOVES the discount (null) is not "both"
    expect(planPurchasePrice(base, { discountGiven: true, discounted: null, lineTotal: 67000 }).lineTotal).toBe(67000)
  })

  it('a typed price or discount puts a total purchase back to quantity x price', () => {
    const typed = { qty: 30, list: 2233.3333, discounted: null, lineTotal: 67000 }
    const byPrice = planPurchasePrice(typed, { discountGiven: false, list: 2300 })
    expect(byPrice.lineTotal).toBeNull()
    expect(byPrice.money).toBe(69000)
    const byDiscount = planPurchasePrice(typed, { discountGiven: true, discounted: 2000 })
    expect(byDiscount.lineTotal).toBeNull()
    expect(byDiscount.money).toBe(60000)
  })

  it('a quantity alone keeps the unit price, so a typed total scales with it; a price-mode purchase just multiplies', () => {
    const typed = { qty: 30, list: 2233.3333, discounted: null, lineTotal: 67000 }
    const half = planPurchasePrice(typed, { discountGiven: false, qty: 15 })
    expect(half.lineTotal).toBe(33500)
    expect(half.money).toBe(33500)
    expect(half.list).toBe(2233.3333)
    expect(planPurchasePrice(base, { discountGiven: false, qty: 10 }).money).toBe(22500)
    expect(planPurchasePrice(base, { discountGiven: false, qty: 10 }).lineTotal).toBeNull()
  })

  it('has one SQL expression for the money of a purchase', () => {
    expect(purchaseMoneySql('plp')).toBe('COALESCE(plp.line_total, plp.qty * COALESCE(plp.discounted_unit_price, plp.actual_unit_price))')
    expect(purchaseMoneySql()).toBe(purchaseMoneySql('plp'))
  })
})

describe('recording a purchase for a total', () => {
  it('stores the exact total and the derived unit price, with no discount', async () => {
    const { lines } = await createAndApprove()
    const p = await record(lines[0]!, vendorA, 30, { total: 67000 })
    const row = await purchaseRow(p.id)
    expect(num(row.line_total)).toBe(67000)
    expect(num(row.actual_unit_price)).toBe(2233.3333)
    expect(row.discounted_unit_price).toBeNull()
    expect(num(row.qty)).toBe(30)
  })

  it('a purchase entered as a unit price stores no total (quantity x price is the money, as always)', async () => {
    const { lines } = await createAndApprove()
    const p = await record(lines[0]!, vendorA, 30, { price: 2250 })
    const row = await purchaseRow(p.id)
    expect(row.line_total).toBeNull()
    expect(num(row.actual_unit_price)).toBe(2250)
  })

  it('refuses a unit price together with a total, a total with a discount, zero, and neither: nothing is written', async () => {
    const { lines } = await createAndApprove()
    await expect(record(lines[0]!, vendorA, 30, { price: 2233.3333, total: 67000 })).rejects.toThrow(/either the unit price or the line total/i)
    await expect(record(lines[0]!, vendorA, 30, { total: 67000, discounted: 2000 })).rejects.toThrow(/either the line total or a price after discount/i)
    await expect(record(lines[0]!, vendorA, 30, { total: 0 })).rejects.toThrow(/greater than 0/)
    await expect(record(lines[0]!, vendorA, 30, {})).rejects.toThrow(/actualUnitPrice must be greater than 0/)
    const n = await pool.query<{ c: string }>(`SELECT COUNT(*) AS c FROM po_line_purchases WHERE po_line_id=$1`, [lines[0]!])
    expect(Number(n.rows[0]!.c)).toBe(0)
  })

  it('the tolerance check judges the derived unit price against the approved price', async () => {
    const { lines } = await createAndApprove()
    // 67,000 / 30 = 2,233.33 is under the 2,251 ceiling; 70,000 / 30 = 2,333.33 is over it
    expect((await purchaseRow((await record(lines[0]!, vendorA, 30, { total: 67000 })).id)).over_tolerance).toBe(false)
    expect((await purchaseRow((await record(lines[1]!, vendorA, 30, { total: 70000 })).id)).over_tolerance).toBe(true)
  })

  it('the database refuses a total of zero', async () => {
    const { lines } = await createAndApprove()
    const p = await record(lines[0]!, vendorA, 30, { total: 67000 })
    await expect(pool.query(`UPDATE po_line_purchases SET line_total=0 WHERE id=$1`, [p.id])).rejects.toThrow(/po_line_purchases_line_total_check/)
  })
})

describe('the purchase orders', () => {
  it('are made with the exact total on the line and on the purchase order, and the unit price as its rounded reference', async () => {
    const f = await reachFinanceReview()
    const typed = await poLine(f.poA, f.purchases[0]!)
    expect(num(typed.total_price)).toBe(67000)
    expect(num(typed.unit_price)).toBe(2233.3333)
    expect(num(typed.qty_ordered)).toBe(30)
    const plain = await poLine(f.poA, f.purchases[1]!)
    expect(num(plain.total_price)).toBe(67500)
    expect(num(plain.unit_price)).toBe(2250)
    expect(await poTotal(f.poA)).toBe(134500)
    expect(await poTotal(f.poB)).toBe(200)
  })
})

describe('reading it through the real schema', () => {
  it('returns the total on the purchase (null when the buyer typed a price) and the review counts the exact money', async () => {
    const { reqId, lines } = await createAndApprove()
    await record(lines[0]!, vendorA, 30, { total: 67000 })
    await record(lines[1]!, vendorA, 30, { price: 2250 })
    await record(lines[2]!, vendorB, 5, { price: 40 })
    // an approved requisition whose buying finished goes to Sourcing; rebuild the review state the way the other tests do
    const { toLegacyReview } = await import('./review-helpers.js')
    await toLegacyReview(reqId, lines)
    const res = await server.executeOperation(
      {
        query: `query($id: ID!) { requisition(id: $id) {
          review { totals { currency_code was now purchases } }
          lines { line_number purchases { actual_unit_price discounted_unit_price line_total } }
        } }`,
        variables: { id: reqId },
      },
      { contextValue: asAdmin('organizer') },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    const data = res.body.singleResult.data as {
      requisition: {
        review: { totals: { currency_code: string; was: string; now: string }[] }
        lines: { line_number: number; purchases: { actual_unit_price: string; line_total: string | null }[] }[]
      }
    }
    const [first, second] = data.requisition.lines
    expect(num(first!.purchases[0]!.line_total)).toBe(67000)
    expect(num(first!.purchases[0]!.actual_unit_price)).toBe(2233.3333)
    expect(second!.purchases[0]!.line_total).toBeNull()
    const total = data.requisition.review.totals[0]!
    expect(total.currency_code).toBe('USD')
    // exactly 67,000 + 67,500 + 200, not 66,999.999 + ...
    expect(num(total.now)).toBe(134700)
    expect(num(total.was)).toBe(134700)
  })
})

describe('changing the purchase when Finance sent its order back', () => {
  it('a purchase that nobody changes keeps its total, and its purchase order keeps the exact figure', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    expect(num((await purchaseRow(f.purchases[0]!)).line_total)).toBe(67000)
    await M.confirmReview(null, { requisitionId: f.reqId }, ctxFor('organizer')).catch(() => undefined)
    // (confirm is only for a review with nothing to approve; either way the figure on the line is untouched)
    expect(num((await poLine(f.poA, f.purchases[0]!)).total_price)).toBe(67000)
  })

  it('typing a new total changes the money exactly and derives the price; approving applies it to the SAME purchase order line', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await M.editReviewPurchase(null, { reason: 'Invoice says 60,000', purchaseId: f.purchases[0], lineTotal: 60000 }, ctxFor('organizer'))
    const row = await purchaseRow(f.purchases[0]!)
    expect(num(row.line_total)).toBe(60000)
    expect(num(row.actual_unit_price)).toBe(2000)
    expect(row.discounted_unit_price).toBeNull()
    expect(num(row.review_original_price)).toBe(2233.3333) // what counted when the review began
    await approveReopened(f)
    const line = await poLine(f.poA, f.purchases[0]!)
    expect(num(line.total_price)).toBe(60000)
    expect(num(line.unit_price)).toBe(2000)
    expect(await poTotal(f.poA)).toBe(60000 + 67500)
  })

  it('a quantity change alone scales the total: 30 to 15 pieces is exactly half of 67,000', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await M.editReviewPurchase(null, { reason: 'Only 15 were taken', purchaseId: f.purchases[0], qty: 15 }, ctxFor('organizer'))
    const row = await purchaseRow(f.purchases[0]!)
    expect(num(row.line_total)).toBe(33500)
    expect(num(row.actual_unit_price)).toBe(2233.3333)
    await approveReopened(f)
    const line = await poLine(f.poA, f.purchases[0]!)
    expect(num(line.total_price)).toBe(33500)
    expect(num(line.qty_ordered)).toBe(15)
  })

  it('typing a price after a total puts the purchase back to quantity x price', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await M.editReviewPurchase(null, { reason: 'Vendor corrected the price', purchaseId: f.purchases[0], actualUnitPrice: 2200 }, ctxFor('organizer'))
    const row = await purchaseRow(f.purchases[0]!)
    expect(row.line_total).toBeNull()
    expect(num(row.actual_unit_price)).toBe(2200)
    await approveReopened(f)
    expect(num((await poLine(f.poA, f.purchases[0]!)).total_price)).toBe(66000)
  })

  it('typing the exact total over a rounded unit price is a change (it was 66,999.999), and the line then holds 67,000', async () => {
    const { reqId, lines } = await createAndApprove()
    const purchases = [
      (await record(lines[0]!, vendorA, 30, { price: 2233.3333 })).id,
      (await record(lines[1]!, vendorA, 30, { price: 2250 })).id,
      (await record(lines[2]!, vendorB, 5, { price: 40 })).id,
    ]
    await passReview(reqId, ctxFor('organizer'))
    const pos = await pool.query<{ id: string; vendor_id: string }>(`SELECT id, vendor_id FROM purchase_orders WHERE requisition_id=$1`, [reqId])
    const a = pos.rows.find((p) => p.vendor_id === vendorA)!
    const b = pos.rows.find((p) => p.vendor_id === vendorB)!
    for (const po of [a, b]) {
      await pool.query(`UPDATE po_lines SET qty_received = 0 WHERE po_id=$1`, [po.id])
      await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
    }
    const f: Fixture = { reqId, lines, purchases, poA: a.id, poB: b.id }
    expect(num((await poLine(f.poA, purchases[0]!)).total_price)).toBe(66999.999)
    await send(f, purchases[0]!, f.poA)
    await M.editReviewPurchase(null, { reason: 'The invoice says 67,000', purchaseId: purchases[0], lineTotal: 67000 }, ctxFor('organizer'))
    expect(num((await purchaseRow(purchases[0]!)).line_total)).toBe(67000)
    // correcting a thousandth is not a price change (the unit price is the same), so nothing needs a PO Admin: the organizer confirms
    await expect(M.submitReviewForApproval(null, { requisitionId: reqId }, ctxFor('organizer'))).rejects.toThrow(/Nothing needs a PO Admin/)
    await M.confirmReview(null, { requisitionId: reqId }, ctxFor('organizer'))
    expect(num((await poLine(f.poA, purchases[0]!)).total_price)).toBe(67000)
    expect(await poTotal(f.poA)).toBe(67000 + 67500)
  })

  it('typing the same total again is "nothing to change"', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await expect(
      M.editReviewPurchase(null, { reason: 'same', purchaseId: f.purchases[0], lineTotal: 67000 }, ctxFor('organizer')),
    ).rejects.toThrow(/nothing to change/)
  })

  it('refuses a total together with a price or a discount, and a total of zero, changing nothing', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    const edit = (a: Record<string, unknown>) =>
      M.editReviewPurchase(null, { reason: 'x', purchaseId: f.purchases[0], ...a }, ctxFor('organizer'))
    await expect(edit({ lineTotal: 60000, actualUnitPrice: 2000 })).rejects.toThrow(/either the unit price or the line total/i)
    await expect(edit({ lineTotal: 60000, discountedUnitPrice: 1900 })).rejects.toThrow(/either the line total or a price after discount/i)
    await expect(edit({ lineTotal: 0 })).rejects.toThrow(/greater than 0/)
    expect(num((await purchaseRow(f.purchases[0]!)).line_total)).toBe(67000)
  })

  it('an item added in the reopened review for a typed total: the purchase holds the total, and so does its line once approved', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await M.addReviewLine(
      null,
      {
        input: {
          requisitionId: f.reqId,
          description: 'Forgotten washers',
          qty: 3,
          uom: 'pc',
          vendorId: vendorA,
          lineTotal: 100,
          currencyCode: 'USD',
          receiptFileId: await makeReceipt(),
          reason: 'It was bought and forgotten',
        },
      },
      ctxFor('organizer'),
    )
    const added = await pool.query<{ id: string }>(
      `SELECT plp.id FROM po_line_purchases plp JOIN po_lines pl ON pl.id = plp.po_line_id
        WHERE pl.requisition_id=$1 AND pl.description='Forgotten washers'`,
      [f.reqId],
    )
    const purchaseId = added.rows[0]!.id
    const row = await purchaseRow(purchaseId)
    expect(num(row.line_total)).toBe(100)
    expect(num(row.actual_unit_price)).toBe(33.3333)
    expect(row.discounted_unit_price).toBeNull()
    // the requisition line it hangs on carries the exact total too (3 x 33.3333 would be 99.9999)
    const reqLine = await pool.query<{ total_price: string }>(
      `SELECT pl.total_price::text FROM po_lines pl JOIN po_line_purchases plp ON plp.po_line_id = pl.id WHERE plp.id=$1`,
      [purchaseId],
    )
    expect(num(reqLine.rows[0]!.total_price)).toBe(100)
    await approveReopened(f)
    expect(num((await poLine(f.poA, purchaseId)).total_price)).toBe(100)
    expect(await poTotal(f.poA)).toBe(67000 + 67500 + 100)
  })

  it('an item added for a total together with a unit price is refused and nothing is added', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    await expect(
      M.addReviewLine(
        null,
        {
          input: {
            requisitionId: f.reqId,
            description: 'Refused washers',
            qty: 3,
            vendorId: vendorA,
            actualUnitPrice: 33,
            lineTotal: 100,
            currencyCode: 'USD',
            receiptFileId: await makeReceipt(),
            reason: 'x',
          },
        },
        ctxFor('organizer'),
      ),
    ).rejects.toThrow(/either the unit price or the line total/i)
    const n = await pool.query<{ c: string }>(
      `SELECT COUNT(*) AS c FROM po_lines WHERE requisition_id=$1 AND description='Refused washers'`,
      [f.reqId],
    )
    expect(Number(n.rows[0]!.c)).toBe(0)
  })

  it('the review totals count the typed total exactly while the order is reopened', async () => {
    const f = await reachFinanceReview()
    await send(f, f.purchases[0]!, f.poA)
    const res = await server.executeOperation(
      { query: `query($id: ID!) { requisition(id: $id) { review { totals { currency_code was now } } } }`, variables: { id: f.reqId } },
      { contextValue: asAdmin('organizer') },
    )
    if (res.body.kind !== 'single') throw new Error('unexpected response')
    expect(res.body.singleResult.errors).toBeUndefined()
    const totals = (res.body.singleResult.data as { requisition: { review: { totals: { now: string; was: string }[] } } }).requisition.review.totals
    expect(num(totals[0]!.now)).toBe(134700)
    expect(num(totals[0]!.was)).toBe(134700)
  })
})
