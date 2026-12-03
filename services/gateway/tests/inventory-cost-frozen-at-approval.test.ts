// The "Inventory cost" of a requisition line is frozen at approval (migration 344, playbook #152). It used to be a live read of the product's
// own Cost, so buying and receiving the item (which updates that Cost) changed the figure on an already approved requisition.
//
// Real Postgres, the real approval and the real fork, and the real schema for what the page reads. "The item was bought" is simulated by
// changing the product's Cost directly (recordProductCostChange writes the same column; the receipt path is covered by its own tests).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  FREEZE_LINE_INVENTORY_COST_SQL,
  FREEZE_REQUISITION_INVENTORY_COST_SQL,
  inventoryCostSelectSql,
} from '../src/lib/inventoryCostFreeze.js'
import { confirmCheck, passReview, toLegacyReview } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL_PREFIX = 'inv-freeze-test-'
const CODE_PREFIX = 'INVFRZ-'
const SKU_PREFIX = 'INVFRZ-SKU-'
const VENDOR_PREFIX = 'INVFRZ-VENDOR-'
const FILE_PREFIX = 'invfrz/'

type Who = 'organizer' | 'buyer' | 'admin'
const WHO: Who[] = ['organizer', 'buyer', 'admin']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string
const productIds: Record<string, string> = {}

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, role?: string): TestCtx => ({
  auth: {
    companyId: COMPANY_ID,
    userId: userIds[who],
    role: role ?? (who === 'admin' ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'inv-freeze-test',
  },
})
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

async function makeProduct(key: string, cost: number | null, currency: string | null): Promise<void> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO products (company_id, sku, name, uom, category, standard_cost, cost_currency)
     VALUES ($1,$2,$3,'unit','general',$4,$5) RETURNING id`,
    [COMPANY_ID, `${SKU_PREFIX}${key}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, `Freeze ${key}`, cost, currency],
  )
  productIds[key] = r.rows[0]!.id
}
const setCost = (key: string, cost: number, currency: string | null) =>
  pool.query(`UPDATE products SET standard_cost=$2, cost_currency=$3 WHERE id=$1`, [productIds[key], cost, currency])

async function makeReceipt(): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'receipt.jpg','image/jpeg',1024,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userIds.admin, `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return f.rows[0]!.id
}

interface LineSpec {
  key: string | null
  name: string
  qty?: number
}
// A direct supply requisition (Draft > Pending approval > Items bought > Sourcing), submitted and waiting for approval.
async function submitted(lines: LineSpec[]): Promise<{ reqId: string; lineIds: string[] }> {
  const created = (await M.createRequisition(
    null,
    {
      input: {
        reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: lines.map((l) => ({
          description: l.name,
          qty: l.qty ?? 10,
          unit_price: 5,
          uom: 'pc',
          requested_currency_code: 'USD',
          ...(l.key ? { product_id: productIds[l.key] } : {}),
        })),
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  await confirmCheck(created.id, ctxFor('admin'))
  const ids = (
    await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [created.id])
  ).rows.map((r) => r.id)
  return { reqId: created.id, lineIds: ids }
}
const approve = (reqId: string) => M.approveRequisition(null, { id: reqId }, ctxFor('admin'))

interface LineOut {
  description: string
  inventory_cost: string | null
  inventory_cost_currency: string | null
}
async function reqLines(reqId: string): Promise<Record<string, LineOut>> {
  const res = await server.executeOperation(
    {
      query: `query ($id: ID!) { requisition(id: $id) { lines { description inventory_cost inventory_cost_currency } } }`,
      variables: { id: reqId },
    },
    { contextValue: asAdmin('organizer') },
  )
  if (res.body.kind !== 'single') throw new Error('unexpected response')
  expect(res.body.singleResult.errors).toBeUndefined()
  const lines = (res.body.singleResult.data as { requisition: { lines: LineOut[] } }).requisition.lines
  return Object.fromEntries(lines.map((l) => [l.description, l]))
}
async function poLines(poId: string): Promise<LineOut[]> {
  const res = await server.executeOperation(
    {
      query: `query ($id: ID!) { purchaseOrder(id: $id) { lines { description inventory_cost inventory_cost_currency } } }`,
      variables: { id: poId },
    },
    { contextValue: asAdmin('organizer') },
  )
  if (res.body.kind !== 'single') throw new Error('unexpected response')
  expect(res.body.singleResult.errors).toBeUndefined()
  return (res.body.singleResult.data as { purchaseOrder: { lines: LineOut[] } }).purchaseOrder.lines
}
const num = (v: string | null | undefined) => (v == null ? null : parseFloat(v))

async function frozenRows(reqId: string) {
  return (
    await pool.query<{ description: string; cost: string | null; ccy: string | null; frozen: boolean }>(
      `SELECT description, approved_inventory_cost::text AS cost, approved_inventory_cost_currency AS ccy,
              inventory_cost_frozen_at IS NOT NULL AS frozen
         FROM po_lines WHERE requisition_id=$1 ORDER BY line_number, id`,
      [reqId],
    )
  ).rows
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
  await pool.query(`DELETE FROM products WHERE company_id=$1 AND sku LIKE $2`, [COMPANY_ID, `${SKU_PREFIX}%`])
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
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Inventory cost freeze project','approved',$3) RETURNING id`,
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
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the SQL in lib/inventoryCostFreeze.ts', () => {
  it('reads the frozen value when the line was frozen (even an empty one), otherwise the live Cost; a recorded 0 is "no cost"', () => {
    const sql = inventoryCostSelectSql('pol', 'p')
    expect(sql).toContain('pol.inventory_cost_frozen_at IS NOT NULL')
    expect(sql).toContain('pol.approved_inventory_cost')
    expect(sql).toContain('NULLIF(p.standard_cost, 0)')
    expect(sql).toContain('AS inventory_cost,')
    expect(sql).toContain('AS inventory_cost_currency')
    expect(inventoryCostSelectSql('x', 'y')).toContain('x.inventory_cost_frozen_at')
    expect(inventoryCostSelectSql('x', 'y')).toContain('y.cost_currency')
  })
})

describe('before approval the column still follows the product', () => {
  it('shows the product Cost as it is now, and nothing is frozen', async () => {
    await makeProduct('before', 100, 'USD')
    const { reqId } = await submitted([{ key: 'before', name: 'Before item' }])
    expect(num((await reqLines(reqId))['Before item']!.inventory_cost)).toBe(100)
    await setCost('before', 120, 'USD')
    expect(num((await reqLines(reqId))['Before item']!.inventory_cost)).toBe(120)
    expect((await frozenRows(reqId))[0]!.frozen).toBe(false)
  })
})

describe('approval freezes it', () => {
  it('buying the item afterwards changes the product Cost and not the figure the requisition was approved on', async () => {
    await makeProduct('frz', 100, 'USD')
    const { reqId } = await submitted([{ key: 'frz', name: 'Frozen item' }])
    await setCost('frz', 120, 'USD') // changed during the approval wait: this is the figure approved
    await approve(reqId)
    const rows = await frozenRows(reqId)
    expect(rows[0]).toMatchObject({ cost: '120.0000', ccy: 'USD', frozen: true })

    // the item is bought and received: the product's Cost (and even its currency) moves
    await setCost('frz', 175, 'IQD')
    const line = (await reqLines(reqId))['Frozen item']!
    expect(num(line.inventory_cost)).toBe(120)
    expect(line.inventory_cost_currency).toBe('USD')
  })

  it('a product with no cost recorded at approval stays "no cost" even after a cost appears', async () => {
    await makeProduct('nocost', 0, 'IQD')
    const { reqId } = await submitted([{ key: 'nocost', name: 'No cost item' }])
    await approve(reqId)
    expect((await frozenRows(reqId))[0]).toMatchObject({ cost: null, frozen: true })
    await setCost('nocost', 80, 'USD')
    expect((await reqLines(reqId))['No cost item']!.inventory_cost).toBeNull()
  })

  it('a custom line has no product, so nothing is frozen and nothing is shown', async () => {
    const { reqId } = await submitted([{ key: null, name: 'Custom item' }])
    await approve(reqId)
    expect((await frozenRows(reqId))[0]).toMatchObject({ cost: null, frozen: false })
    expect((await reqLines(reqId))['Custom item']!.inventory_cost).toBeNull()
  })

  it('every catalog line of the requisition is frozen at the same approval, each at its own product Cost', async () => {
    await makeProduct('m1', 11, 'USD')
    await makeProduct('m2', 22, 'IQD')
    const { reqId } = await submitted([
      { key: 'm1', name: 'Multi 1' },
      { key: 'm2', name: 'Multi 2' },
    ])
    await approve(reqId)
    await setCost('m1', 99, 'USD')
    await setCost('m2', 99, 'USD')
    const lines = await reqLines(reqId)
    expect(num(lines['Multi 1']!.inventory_cost)).toBe(11)
    expect(lines['Multi 1']!.inventory_cost_currency).toBe('USD')
    expect(num(lines['Multi 2']!.inventory_cost)).toBe(22)
    expect(lines['Multi 2']!.inventory_cost_currency).toBe('IQD')
  })

  it('freezing again never overwrites what was frozen first (the requisition-wide and the single-line statements)', async () => {
    await makeProduct('again', 40, 'USD')
    const { reqId, lineIds } = await submitted([{ key: 'again', name: 'Again item' }])
    await approve(reqId)
    await setCost('again', 400, 'USD')
    await pool.query(FREEZE_REQUISITION_INVENTORY_COST_SQL, [reqId])
    await pool.query(FREEZE_LINE_INVENTORY_COST_SQL, [lineIds[0]])
    expect(num((await reqLines(reqId))['Again item']!.inventory_cost)).toBe(40)
  })
})

describe('what is made from an approved line carries the frozen figure', () => {
  it('the purchase orders, including the extra line a split purchase makes, show the Cost frozen at approval', async () => {
    await makeProduct('split', 60, 'USD')
    const { reqId, lineIds } = await submitted([{ key: 'split', name: 'Split item', qty: 10 }])
    await approve(reqId)
    await setCost('split', 300, 'USD') // bought and received at a much higher price
    // two vendors for one line: the first purchase is the line itself, the second is a line the fork makes
    const buy = async (vendorId: string, qty: number) =>
      M.recordLinePurchase(
        null,
        {
          input: {
            lineId: lineIds[0],
            vendorId,
            qty,
            actualUnitPrice: 5,
            currencyCode: 'USD',
            receiptFileId: await makeReceipt(),
          },
        },
        asAdmin('buyer'),
      )
    await buy(vendorA, 4)
    await buy(vendorB, 6)
    await passReview(reqId, ctxFor('organizer'))
    const pos = await pool.query<{ id: string }>(`SELECT id FROM purchase_orders WHERE requisition_id=$1`, [reqId])
    expect(pos.rows).toHaveLength(2)
    const all: LineOut[] = []
    for (const po of pos.rows) all.push(...(await poLines(po.id)))
    expect(all).toHaveLength(2)
    for (const l of all) {
      expect(num(l.inventory_cost)).toBe(60)
      expect(l.inventory_cost_currency).toBe('USD')
    }
    // and in the table, both lines (the original and the one the fork made) hold the frozen columns
    const rows = await pool.query<{ cost: string; frozen: boolean }>(
      `SELECT approved_inventory_cost::text AS cost, inventory_cost_frozen_at IS NOT NULL AS frozen
         FROM po_lines WHERE requisition_id=$1 AND po_id IS NOT NULL`,
      [reqId],
    )
    expect(rows.rows.map((r) => r.frozen)).toEqual([true, true])
    expect(rows.rows.map((r) => parseFloat(r.cost))).toEqual([60, 60])
  })

  it('an item the organizer adds in a review after approval is frozen when it is added, and no older line is touched', async () => {
    await makeProduct('old', 10, 'USD')
    await makeProduct('added', 50, 'USD')
    const { reqId, lineIds } = await submitted([{ key: 'old', name: 'Old item', qty: 2 }])
    await approve(reqId)
    await setCost('old', 15, 'USD')
    await M.recordLinePurchase(
      null,
      {
        input: { lineId: lineIds[0], vendorId: vendorA, qty: 2, actualUnitPrice: 5, currencyCode: 'USD', receiptFileId: await makeReceipt() },
      },
      asAdmin('buyer'),
    )
    await passReview(reqId, ctxFor('organizer'))
    await toLegacyReview(reqId, lineIds)
    await M.addReviewLine(
      null,
      {
        input: {
          requisitionId: reqId,
          productId: productIds.added,
          qty: 1,
          vendorId: vendorA,
          actualUnitPrice: 5,
          currencyCode: 'USD',
          receiptFileId: await makeReceipt(),
          reason: 'It was bought and forgotten',
        },
      },
      ctxFor('organizer'),
    )
    await setCost('added', 500, 'USD')
    await setCost('old', 1500, 'USD')
    const rows = await frozenRows(reqId)
    const byName = Object.fromEntries(rows.map((r) => [r.description, r]))
    // the old line keeps the figure from its approval (10), not the 15 it had when the item was added
    expect(parseFloat(byName['Old item']!.cost!)).toBe(10)
    // the added catalog line is frozen at ITS product's Cost when it was added (50)
    const added = rows.find((r) => r.description !== 'Old item')!
    expect(added.frozen).toBe(true)
    expect(parseFloat(added.cost!)).toBe(50)
  })
})
