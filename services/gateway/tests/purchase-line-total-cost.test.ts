// A purchase bought for a TYPED total (migration 343, playbook #151): 67,000 for 30 pieces has no exact four-decimal unit price
// (2,233.3333 x 30 = 66,999.999). The PO line keeps the exact total in `total_price`, so everything that used to recompute money
// as quantity x unit price must read it instead: the project cost of a jobsite delivery, what a price edit re-prices, what a vendor
// return takes off, and what the cost control tab still counts as committed.
//
// Real Postgres, nothing mocked, in an isolated company of its own. Lines are inserted as the fork makes them (unit_price is the
// rounded reference, total_price the exact money), so this tests the readers; purchase-line-total.test.ts tests the writers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'
import { COMMITTED_LINE_VALUE_SQL } from '../src/lib/costControlPurchases.js'
import { lineAmountSql, typedTotalSql } from '../src/lib/purchaseTotal.js'

const NAME_PREFIX = 'LTCOST-TEST-'
const TEST_EMAIL = (key: string) => `ltcost-test-${key}@fnc-erp.local`

let companyId: string
let adminId: string
let projectId: string
let seq = 0

const ctxFor = (userId: string, role = 'system_admin') =>
  ({ auth: { companyId, userId, role, module: 'all', sessionId: 'ltcost-test' } }) as never

async function makeUser(key: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [TEST_EMAIL(key)],
  )
  return r.rows[0]!.id
}

interface LineSpec {
  qty: number
  /** the rounded four-decimal reference the fork stores */
  price: number
  /** the exact money; defaults to qty x price like a purchase typed as a unit price */
  total?: number
  ccy?: string
  fromStock?: number
}

async function makePO(lines: LineSpec[]): Promise<{ poId: string; lineIds: string[] }> {
  const po = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders
       (company_id, po_number, currency_code, base_currency_code, status, purpose, project_id, linked_project_id,
        delivery_destination, created_by, organizer_id)
     VALUES ($1,$2,'IQD','IQD','bought','project',$3,$3,'jobsite',$4,$4) RETURNING id`,
    [companyId, `${NAME_PREFIX}PO-${Date.now()}-${++seq}`, projectId, adminId],
  )
  const poId = po.rows[0]!.id
  const lineIds: string[] = []
  for (const [i, l] of lines.entries()) {
    const product = await pool.query<{ id: string }>(
      `INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,$2,'unit','general') RETURNING id`,
      [companyId, `${NAME_PREFIX}SKU-${Date.now()}-${++seq}`],
    )
    const line = await pool.query<{ id: string }>(
      `INSERT INTO po_lines (po_id, line_number, description, product_id, qty_ordered, unit_price, total_price, currency_code, qty_from_stock)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        poId,
        i + 1,
        `line ${i + 1}`,
        product.rows[0]!.id,
        l.qty,
        l.price,
        l.total ?? l.qty * l.price,
        l.ccy ?? 'IQD',
        l.fromStock ?? 0,
      ],
    )
    lineIds.push(line.rows[0]!.id)
  }
  return { poId, lineIds }
}

const deliver = (poId: string, lines: { id: string; qty: number }[]) =>
  resolvers.Mutation.recordDirectDelivery(
    null,
    {
      poId,
      input: {
        received_date: '2026-11-05',
        lines: lines.map((l) => ({ po_line_id: l.id, qty_received: l.qty })),
      },
    } as never,
    ctxFor(adminId),
  )

async function cost(lineIds: string[], returnItemIds: string[] = []): Promise<Record<string, number[]>> {
  const rows = await pool.query<{ source_type: string; amount: string }>(
    `SELECT source_type, amount::text FROM project_cost_actuals
      WHERE source_id = ANY($1::uuid[]) OR source_id = ANY($2::uuid[]) ORDER BY source_type, created_at`,
    [lineIds, returnItemIds],
  )
  const out: Record<string, number[]> = {}
  for (const r of rows.rows) (out[r.source_type] ??= []).push(parseFloat(r.amount))
  return out
}
const sum = (xs: number[] | undefined) => Math.round((xs ?? []).reduce((a, b) => a + b, 0) * 10000) / 10000

async function committedOf(lineId: string): Promise<number> {
  const r = await pool.query<{ v: string }>(
    `SELECT (${COMMITTED_LINE_VALUE_SQL})::text AS v FROM po_lines pl WHERE pl.id=$1`,
    [lineId],
  )
  return parseFloat(r.rows[0]!.v)
}

async function makeAndApproveReturn(poId: string, lineId: string, qty: number) {
  const ret = (await resolvers.Mutation.createPOReturn(
    null,
    {
      poId,
      input: {
        return_type: 'full_refund',
        items: [{ po_line_id: lineId, description: 'Returned item', quantity_returned: qty }],
      },
    } as never,
    ctxFor(adminId),
  )) as { id: string; items: { id: string }[] }
  await resolvers.Mutation.submitPOReturn(null, { id: ret.id } as never, ctxFor(adminId))
  await resolvers.Mutation.approvePOReturn(null, { id: ret.id } as never, ctxFor(adminId))
  return ret
}

async function cleanup(): Promise<void> {
  if (!companyId) return
  const pos = `SELECT id FROM purchase_orders WHERE company_id=$1`
  const lines = `SELECT id FROM po_lines WHERE po_id IN (${pos})`
  await pool.query(`DELETE FROM project_cost_actuals WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1)`, [companyId])
  await pool.query(`DELETE FROM po_returns WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM po_edit_requests WHERE po_id IN (${pos})`, [companyId])
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (${pos})`, [companyId])
  await pool.query(`DELETE FROM pending_product_catalog_items WHERE po_id IN (${pos})`, [companyId])
  await pool.query(`DELETE FROM po_lines WHERE id IN (${lines})`, [companyId])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM products WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM projects WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM analytic_accounts WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM user_company_roles WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [companyId])
}

beforeAll(async () => {
  const co = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [`${NAME_PREFIX}${Date.now()}`],
  )
  companyId = co.rows[0]!.id
  adminId = await makeUser('admin')
  await pool.query(
    `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all') ON CONFLICT DO NOTHING`,
    [adminId, companyId],
  )
  const analytic = await pool.query<{ id: string }>(
    `INSERT INTO analytic_accounts (company_id, code, name) VALUES ($1,$2,'Test analytic') RETURNING id`,
    [companyId, `AA-${Date.now().toString(36)}`],
  )
  const project = await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, budget_amount, budget_currency, analytic_account_id, created_by)
     VALUES ($1,$2,'Test project','ongoing',1000000,'IQD',$3,$4) RETURNING id`,
    [companyId, `${NAME_PREFIX}PRJ`, analytic.rows[0]!.id, adminId],
  )
  projectId = project.rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE 'ltcost-test-%'`).catch(() => undefined)
  await pool.end()
})

describe('the SQL rule alone', () => {
  it('only a line whose total is NOT quantity x price, yet is within what a rounded price explains, counts as bought for a total', async () => {
    const check = async (l: LineSpec) => {
      const { lineIds } = await makePO([l])
      const r = await pool.query<{ typed: boolean }>(`SELECT ${typedTotalSql('pl')} AS typed FROM po_lines pl WHERE pl.id=$1`, [lineIds[0]])
      return r.rows[0]!.typed
    }
    expect(await check({ qty: 30, price: 2233.3333, total: 67000 })).toBe(true)
    // a total typed that happens to be exactly quantity x price is the ordinary case
    expect(await check({ qty: 30, price: 2250, total: 67500 })).toBe(false)
    // a total that drifted far from quantity x price for another reason is NOT a rounding of it: the old arithmetic stays
    expect(await check({ qty: 30, price: 2250, total: 50000 })).toBe(false)
    // a line partly covered from stock keeps the old arithmetic
    expect(await check({ qty: 30, price: 2233.3333, total: 67000, fromStock: 5 })).toBe(false)
  })

  it('a share of the typed total is exact; any other line is quantity x unit price rounded, as before', async () => {
    const { lineIds } = await makePO([
      { qty: 30, price: 2233.3333, total: 67000 },
      { qty: 30, price: 2250 },
    ])
    const amount = async (id: string, q: number) =>
      parseFloat(
        (await pool.query<{ a: string }>(`SELECT ${lineAmountSql(`${q}::numeric`, 'pl')}::text AS a FROM po_lines pl WHERE pl.id=$1`, [id])).rows[0]!.a,
      )
    expect(await amount(lineIds[0]!, 30)).toBe(67000)
    expect(await amount(lineIds[0]!, 10)).toBe(22333.3333)
    expect(await amount(lineIds[1]!, 30)).toBe(67500)
    expect(await amount(lineIds[1]!, 7)).toBe(15750)
  })
})

describe('a jobsite delivery of a line bought for a total', () => {
  it('delivering the whole quantity costs exactly the total, not quantity x the rounded price', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    expect((await cost(lineIds)).po_direct_delivery).toEqual([67000])
  })

  it('two deliveries add up to the total (the share of each is taken from the total)', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 10 }])
    expect(sum((await cost(lineIds)).po_direct_delivery)).toBe(22333.3333)
    await deliver(poId, [{ id: lineIds[0]!, qty: 20 }])
    expect(sum((await cost(lineIds)).po_direct_delivery)).toBe(67000)
  })

  it('a line bought at a plain unit price books exactly what it always did', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2250 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 7 }])
    expect((await cost(lineIds)).po_direct_delivery).toEqual([15750])
  })

  it('re-pricing a delivered line (an approved edit) keeps the exact total once everything is received', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    await pool.query(`UPDATE po_lines SET qty_received = 30 WHERE id=$1`, [lineIds[0]])
    const { repriceDirectDeliveryCost } = await import('../src/lib/directDeliveryCost.js')
    await repriceDirectDeliveryCost(pool, [lineIds[0]!])
    expect((await cost(lineIds)).po_direct_delivery).toEqual([67000])
  })
})

describe('a vendor return of a line bought for a total', () => {
  it('returning the whole quantity takes back exactly the total, in the return item and in the project cost', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    const ret = await makeAndApproveReturn(poId, lineIds[0]!, 30)
    const item = await pool.query<{ line_total: string }>(`SELECT line_total::text FROM po_return_items WHERE id=$1`, [ret.items[0]!.id])
    expect(parseFloat(item.rows[0]!.line_total)).toBe(67000)
    const c = await cost(lineIds, [ret.items[0]!.id])
    expect(c.po_vendor_return).toEqual([-67000])
    expect(sum([...(c.po_direct_delivery ?? []), ...(c.po_vendor_return ?? [])])).toBe(0)
  })

  it('a part of the quantity takes back its share of the total', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    const ret = await makeAndApproveReturn(poId, lineIds[0]!, 10)
    const c = await cost(lineIds, [ret.items[0]!.id])
    expect(c.po_vendor_return).toEqual([-22333.3333])
  })

  it('the PO total the return reports is the exact share too (the return total follows its items)', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    const ret = await makeAndApproveReturn(poId, lineIds[0]!, 30)
    const total = await pool.query<{ total_returned_value: string }>(`SELECT total_returned_value::text FROM po_returns WHERE id=$1`, [ret.id])
    expect(parseFloat(total.rows[0]!.total_returned_value)).toBe(67000)
  })

  it('a return of a line bought at a plain unit price is unchanged (quantity x price)', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2250 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    const ret = await makeAndApproveReturn(poId, lineIds[0]!, 4)
    const item = await pool.query<{ line_total: string }>(`SELECT line_total::text FROM po_return_items WHERE id=$1`, [ret.items[0]!.id])
    expect(parseFloat(item.rows[0]!.line_total)).toBe(9000)
  })

  it('a damage return is quantity x the assessed price: the typed total does not apply to a price someone assessed', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 30 }])
    const ret = (await resolvers.Mutation.createPOReturn(
      null,
      {
        poId,
        input: {
          return_type: 'damage',
          damage_description: 'cracked',
          items: [{ po_line_id: lineIds[0]!, description: 'x', quantity_returned: 3, assessed_unit_price: 1000 }],
        },
      } as never,
      ctxFor(adminId),
    )) as { id: string; items: { id: string }[] }
    const item = await pool.query<{ line_total: string }>(`SELECT line_total::text FROM po_return_items WHERE id=$1`, [ret.items[0]!.id])
    expect(parseFloat(item.rows[0]!.line_total)).toBe(3000)
  })

  it('a return item inserted without a total (older code, a script) still gets quantity x assessed price from the trigger', async () => {
    const { poId, lineIds } = await makePO([{ qty: 5, price: 10 }])
    const r = await pool.query<{ id: string }>(
      `INSERT INTO po_returns (company_id, po_id, return_number, return_type, status, currency_code, created_by)
       VALUES ($1,$2,$3,'full_refund','draft','IQD',$4) RETURNING id`,
      [companyId, poId, `${NAME_PREFIX}RTN-${Date.now()}`, adminId],
    )
    const item = await pool.query<{ line_total: string }>(
      `INSERT INTO po_return_items (return_id, po_line_id, description, quantity_returned, original_unit_price, assessed_unit_price)
       VALUES ($1,$2,'x',3,10,10) RETURNING line_total::text`,
      [r.rows[0]!.id, lineIds[0]],
    )
    expect(parseFloat(item.rows[0]!.line_total)).toBe(30)
  })
})

describe('what the cost control tab counts as committed', () => {
  it('what is left to receive is its exact share of the total', async () => {
    const { poId, lineIds } = await makePO([{ qty: 30, price: 2233.3333, total: 67000 }])
    expect(await committedOf(lineIds[0]!)).toBeCloseTo(67000, 4)
    await deliver(poId, [{ id: lineIds[0]!, qty: 10 }])
    await pool.query(`UPDATE po_lines SET qty_received = 10 WHERE id=$1`, [lineIds[0]])
    expect(await committedOf(lineIds[0]!)).toBeCloseTo(44666.6667, 3)
  })

  it('a line bought at a plain unit price still commits quantity x price', async () => {
    const { lineIds } = await makePO([{ qty: 30, price: 2250 }])
    await pool.query(`UPDATE po_lines SET qty_received = 10 WHERE id=$1`, [lineIds[0]])
    expect(await committedOf(lineIds[0]!)).toBe(45000)
  })
})
