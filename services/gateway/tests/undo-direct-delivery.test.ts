// Undo a delivery that went straight to the jobsite (playbook #150). recordDirectDelivery creates no receipt row, so the receipt
// reversal cannot reach it and a quantity could not be lowered below what was "received". Real Postgres through the real mutations
// and the real schema, in an isolated company of its own.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  UNDO_DELIVERY_PO_STATUSES,
  planDeliveryUndo,
  undoDeliveryReason,
} from '../src/lib/undoDirectDelivery.js'

const PREFIX = 'UNDODEL-TEST-'
const EMAIL = (key: string) => `undodel-test-${key}@fnc-erp.local`

let companyId: string
let otherCompanyId: string
let adminId: string
let plainId: string
let grantedId: string
let otherAdminId: string
let projectId: string
let seq = 0

const ctxFor = (userId: string, role = 'system_admin', company = companyId) =>
  ({ auth: { companyId: company, userId, role, module: 'all', sessionId: 'undodel-test' } }) as never

async function makeUser(key: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [EMAIL(key)],
  )
  return r.rows[0]!.id
}

interface LineSpec {
  ccy?: string
  qty: number
  price: number
  custom?: boolean
}

async function makePO(
  lines: LineSpec[],
  opts: { jobsite?: boolean; status?: string; purpose?: string } = {},
): Promise<{ poId: string; lineIds: string[] }> {
  const jobsite = opts.jobsite ?? true
  const po = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders
       (company_id, po_number, currency_code, base_currency_code, status, purpose, project_id, linked_project_id,
        delivery_destination, created_by, organizer_id)
     VALUES ($1,$2,'IQD','IQD',$3,$4,$5,$5,$6,$7,$7) RETURNING id`,
    [
      companyId,
      `${PREFIX}PO-${Date.now()}-${++seq}`,
      opts.status ?? 'bought',
      opts.purpose ?? (jobsite ? 'project' : 'stock'),
      jobsite ? projectId : null,
      jobsite ? 'jobsite' : null,
      adminId,
    ],
  )
  const poId = po.rows[0]!.id
  const lineIds: string[] = []
  for (const [i, l] of lines.entries()) {
    let productId: string | null = null
    if (!l.custom) {
      const product = await pool.query<{ id: string }>(
        `INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,$2,'unit','general') RETURNING id`,
        [companyId, `${PREFIX}SKU-${Date.now()}-${++seq}`],
      )
      productId = product.rows[0]!.id
    }
    const line = await pool.query<{ id: string }>(
      `INSERT INTO po_lines (po_id, line_number, description, product_id, qty_ordered, unit_price, total_price, currency_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [poId, i + 1, `line ${i + 1}`, productId, l.qty, l.price, l.qty * l.price, l.ccy ?? 'IQD'],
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

const undo = (
  poId: string,
  lines: { id: string; qty: number }[],
  reason: string | null = 'Delivered by mistake',
  ctx = ctxFor(adminId),
) =>
  resolvers.Mutation.undoDirectDelivery(
    null,
    { poId, input: { lines: lines.map((l) => ({ po_line_id: l.id, qty: l.qty })), reason } } as never,
    ctx,
  )

async function received(lineId: string): Promise<number> {
  const r = await pool.query<{ q: string }>(`SELECT COALESCE(qty_received,0)::text AS q FROM po_lines WHERE id=$1`, [lineId])
  return parseFloat(r.rows[0]!.q)
}
async function costOf(lineId: string): Promise<{ amount: number; ccy: string }[]> {
  const r = await pool.query<{ amount: string; currency_code: string }>(
    `SELECT amount::text, currency_code::text FROM project_cost_actuals WHERE source_type='po_direct_delivery' AND source_id=$1`,
    [lineId],
  )
  return r.rows.map((x) => ({ amount: parseFloat(x.amount), ccy: x.currency_code }))
}
async function logRows(poId: string): Promise<{ action: string; notes: string; from_status: string; to_status: string }[]> {
  const r = await pool.query<{ action: string; notes: string; from_status: string; to_status: string }>(
    `SELECT action, notes, from_status, to_status FROM po_approval_log WHERE po_id=$1 AND action='delivery_undone'`,
    [poId],
  )
  return r.rows
}
async function statusOf(poId: string): Promise<string> {
  return (await pool.query<{ status: string }>(`SELECT status FROM purchase_orders WHERE id=$1`, [poId])).rows[0]!.status
}

async function cleanup(): Promise<void> {
  const ids = [companyId, otherCompanyId].filter(Boolean)
  if (ids.length === 0) return
  const pos = `SELECT id FROM purchase_orders WHERE company_id = ANY($1::uuid[])`
  const lines = `SELECT id FROM po_lines WHERE po_id IN (${pos})`
  await pool.query(`DELETE FROM project_cost_actuals WHERE project_id IN (SELECT id FROM projects WHERE company_id = ANY($1::uuid[]))`, [ids])
  await pool.query(`DELETE FROM po_returns WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM po_receipt_lines WHERE po_line_id IN (${lines})`, [ids])
  await pool.query(`DELETE FROM po_receipts WHERE po_id IN (${pos})`, [ids])
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (${pos})`, [ids])
  await pool.query(`DELETE FROM pending_product_catalog_items WHERE po_id IN (${pos})`, [ids])
  await pool.query(`DELETE FROM po_lines WHERE id IN (${lines})`, [ids])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM products WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM user_permissions WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM projects WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM user_company_roles WHERE company_id = ANY($1::uuid[])`, [ids])
  await pool.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [ids])
}

beforeAll(async () => {
  // A leftover company of an aborted earlier run would poison this one: find them by name prefix.
  const old = await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name LIKE $1`, [`${PREFIX}%`])
  for (const o of old.rows) {
    companyId = o.id
    await cleanup()
  }
  const co = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [`${PREFIX}${Date.now()}`],
  )
  companyId = co.rows[0]!.id
  const co2 = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [`${PREFIX}other-${Date.now()}`],
  )
  otherCompanyId = co2.rows[0]!.id
  adminId = await makeUser('admin')
  plainId = await makeUser('plain')
  grantedId = await makeUser('granted')
  otherAdminId = await makeUser('otheradmin')
  for (const [uid, role, cid] of [
    [adminId, 'system_admin', companyId],
    [plainId, 'user', companyId],
    [grantedId, 'user', companyId],
    [otherAdminId, 'system_admin', otherCompanyId],
  ] as const) {
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`,
      [uid, cid, role],
    )
  }
  await pool.query(
    `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,'procurement.po.reverse_receipt','edit')`,
    [grantedId, companyId],
  )
  const project = await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Undo test project','ongoing',$3) RETURNING id`,
    [companyId, `${PREFIX}PRJ`.slice(0, 14), adminId],
  )
  projectId = project.rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE 'undodel-test-%'`).catch(() => undefined)
  await pool.end()
})

describe('the rules alone', () => {
  it('takes any quantity above zero up to what was received, and says what is left', () => {
    expect(planDeliveryUndo(3, 1)).toEqual({ problem: null, remaining: 2 })
    expect(planDeliveryUndo(3, 3)).toEqual({ problem: null, remaining: 0 })
    expect(planDeliveryUndo(2.5, 0.5)).toEqual({ problem: null, remaining: 2 })
  })
  it('refuses zero, negative and more than was received', () => {
    expect(planDeliveryUndo(3, 0).problem).toMatch(/above zero/)
    expect(planDeliveryUndo(3, -1).problem).toMatch(/above zero/)
    expect(planDeliveryUndo(3, 4).problem).toMatch(/Only 3 units were received/)
    expect(planDeliveryUndo(1, 2).problem).toMatch(/Only 1 unit was received/)
  })
  it('wants a reason, trimmed, up to 500 characters', () => {
    expect(undoDeliveryReason(undefined).problem).toMatch(/Write the reason/)
    expect(undoDeliveryReason('   ').problem).toMatch(/Write the reason/)
    expect(undoDeliveryReason('x'.repeat(501)).problem).toMatch(/at most 500/)
    expect(undoDeliveryReason('  wrong item  ')).toEqual({ value: 'wrong item', problem: null })
    expect(undoDeliveryReason('x'.repeat(500)).problem).toBeNull()
  })
  it('allows the statuses where goods are still being received or audited, and the held order, never the paid ones', () => {
    for (const s of ['approved', 'bought', 'goods_received', 'finance_review', 'finance_audit', 'returned_to_organizer'])
      expect(UNDO_DELIVERY_PO_STATUSES).toContain(s)
    for (const s of ['payment_pending', 'closed', 'invoiced', 'completed', 'cancelled', 'draft'])
      expect(UNDO_DELIVERY_PO_STATUSES).not.toContain(s)
  })
})

describe('undoing a whole delivery', () => {
  it('takes the received quantity and the project cost back, logs the reason, and leaves the status alone', async () => {
    const { poId, lineIds } = await makePO([{ ccy: 'IQD', qty: 3, price: 7000 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    expect(await received(lineIds[0]!)).toBe(3)
    expect(await costOf(lineIds[0]!)).toEqual([{ amount: 21000, ccy: 'IQD' }])
    const statusBefore = await statusOf(poId)

    const res = (await undo(poId, [{ id: lineIds[0]!, qty: 3 }], '  Only 2 arrived  ')) as { poId: string; status: string }
    expect(res.poId).toBe(poId)
    expect(res.status).toBe(statusBefore)
    expect(await received(lineIds[0]!)).toBe(0)
    expect(await costOf(lineIds[0]!)).toEqual([])
    expect(await statusOf(poId)).toBe(statusBefore)
    const log = await logRows(poId)
    expect(log).toHaveLength(1)
    expect(log[0]!.notes).toContain('line 1 -3 (3 to 0)')
    expect(log[0]!.notes).toContain('Reason: Only 2 arrived')
    expect(log[0]!.from_status).toBe(statusBefore)
    expect(log[0]!.to_status).toBe(statusBefore)
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE record_id=$1 AND action='delivery_undone'`, [poId])
    expect(audit.rows).toHaveLength(1)
  })

  it('the item can be delivered again afterwards and costs only what is delivered then', async () => {
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    await undo(poId, [{ id: lineIds[0]!, qty: 3 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 2 }])
    expect(await received(lineIds[0]!)).toBe(2)
    expect(await costOf(lineIds[0]!)).toEqual([{ amount: 20, ccy: 'IQD' }])
  })
})

describe('undoing part of a delivery', () => {
  it('lowers the quantity and the cost in proportion', async () => {
    const { poId, lineIds } = await makePO([{ qty: 5, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 4 }])
    await undo(poId, [{ id: lineIds[0]!, qty: 1 }])
    expect(await received(lineIds[0]!)).toBe(3)
    expect(await costOf(lineIds[0]!)).toEqual([{ amount: 30, ccy: 'IQD' }])
  })

  it('keeps the average price of deliveries made at different prices (2 at 10 plus 1 at 15, then 1 back)', async () => {
    const { poId, lineIds } = await makePO([{ qty: 5, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 2 }])
    await pool.query(`UPDATE po_lines SET unit_price=15 WHERE id=$1`, [lineIds[0]!])
    await deliver(poId, [{ id: lineIds[0]!, qty: 1 }])
    expect((await costOf(lineIds[0]!))[0]!.amount).toBe(35)
    await undo(poId, [{ id: lineIds[0]!, qty: 1 }])
    expect(await received(lineIds[0]!)).toBe(2)
    expect((await costOf(lineIds[0]!))[0]!.amount).toBeCloseTo(23.3333, 3)
  })

  it('keeps the line currency on the cost', async () => {
    const { poId, lineIds } = await makePO([{ ccy: 'USD', qty: 6, price: 1.5 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 6 }])
    await undo(poId, [{ id: lineIds[0]!, qty: 2 }])
    expect(await costOf(lineIds[0]!)).toEqual([{ amount: 6, ccy: 'USD' }])
  })

  it('undoes several items in one go and only the ones named', async () => {
    const { poId, lineIds } = await makePO([
      { qty: 4, price: 10 },
      { qty: 4, price: 20 },
      { qty: 4, price: 30 },
    ])
    await deliver(poId, [
      { id: lineIds[0]!, qty: 4 },
      { id: lineIds[1]!, qty: 4 },
      { id: lineIds[2]!, qty: 4 },
    ])
    await undo(poId, [
      { id: lineIds[0]!, qty: 4 },
      { id: lineIds[2]!, qty: 2 },
    ])
    expect(await received(lineIds[0]!)).toBe(0)
    expect(await received(lineIds[1]!)).toBe(4)
    expect(await received(lineIds[2]!)).toBe(2)
    expect(await costOf(lineIds[1]!)).toEqual([{ amount: 80, ccy: 'IQD' }])
    expect(await costOf(lineIds[2]!)).toEqual([{ amount: 60, ccy: 'IQD' }])
    expect(await logRows(poId)).toHaveLength(1)
  })
})

describe('a custom item queued for the store keeper', () => {
  it('leaves the queue when nothing is delivered any more, and shrinks when only part is undone', async () => {
    const { poId, lineIds } = await makePO([
      { qty: 3, price: 10, custom: true },
      { qty: 4, price: 10, custom: true },
    ])
    await deliver(poId, [
      { id: lineIds[0]!, qty: 3 },
      { id: lineIds[1]!, qty: 4 },
    ])
    const queued = async (lineId: string) =>
      (await pool.query<{ qty: string; status: string }>(`SELECT qty::text, status FROM pending_product_catalog_items WHERE po_line_id=$1`, [lineId])).rows
    expect(await queued(lineIds[0]!)).toHaveLength(1)
    await undo(poId, [
      { id: lineIds[0]!, qty: 3 },
      { id: lineIds[1]!, qty: 1 },
    ])
    expect(await queued(lineIds[0]!)).toEqual([])
    const second = await queued(lineIds[1]!)
    expect(second).toHaveLength(1)
    expect(parseFloat(second[0]!.qty)).toBe(3)
  })

  it('leaves an item the store keeper already catalogued as it is', async () => {
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10, custom: true }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    await pool.query(`UPDATE pending_product_catalog_items SET status='resolved' WHERE po_line_id=$1`, [lineIds[0]!])
    await undo(poId, [{ id: lineIds[0]!, qty: 3 }])
    const rows = await pool.query<{ status: string }>(`SELECT status FROM pending_product_catalog_items WHERE po_line_id=$1`, [lineIds[0]!])
    expect(rows.rows).toEqual([{ status: 'resolved' }])
  })
})

describe('refusals leave nothing changed', () => {
  async function delivered(qty = 3, price = 10) {
    const m = await makePO([{ qty, price }])
    await deliver(m.poId, [{ id: m.lineIds[0]!, qty }])
    return m
  }
  const untouched = async (lineId: string, qty = 3, cost = 30) => {
    expect(await received(lineId)).toBe(qty)
    expect(await costOf(lineId)).toEqual([{ amount: cost, ccy: 'IQD' }])
  }

  it('wants a reason, before anything else is read', async () => {
    const { poId, lineIds } = await delivered()
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }], null)).rejects.toThrow('Write the reason for undoing this delivery')
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }], '   ')).rejects.toThrow('Write the reason')
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }], 'x'.repeat(501))).rejects.toThrow(/at most 500/)
    await untouched(lineIds[0]!)
    expect(await logRows(poId)).toHaveLength(0)
  })

  it('refuses more than was received, zero and a list with nothing in it', async () => {
    const { poId, lineIds } = await delivered()
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 4 }])).rejects.toThrow(/Only 3 units were received/)
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 0 }])).rejects.toThrow(/above zero/)
    await expect(undo(poId, [])).rejects.toThrow(/at least one item/)
    await untouched(lineIds[0]!)
  })

  it('refuses an item listed twice', async () => {
    const { poId, lineIds } = await delivered()
    await expect(
      undo(poId, [
        { id: lineIds[0]!, qty: 1 },
        { id: lineIds[0]!, qty: 1 },
      ]),
    ).rejects.toThrow(/listed twice/)
    await untouched(lineIds[0]!)
  })

  it('is all or nothing: a bad second item leaves the first one delivered', async () => {
    const m = await makePO([
      { qty: 3, price: 10 },
      { qty: 3, price: 10 },
    ])
    await deliver(m.poId, [{ id: m.lineIds[0]!, qty: 3 }])
    await expect(
      undo(m.poId, [
        { id: m.lineIds[0]!, qty: 1 },
        { id: m.lineIds[1]!, qty: 1 },
      ]),
    ).rejects.toThrow(/Only 0 units were received/)
    await untouched(m.lineIds[0]!)
    expect(await logRows(m.poId)).toHaveLength(0)
  })

  it('refuses an item of another purchase order', async () => {
    const a = await delivered()
    const b = await delivered()
    await expect(undo(a.poId, [{ id: b.lineIds[0]!, qty: 1 }])).rejects.toThrow(/not a line of this purchase order/)
    await untouched(b.lineIds[0]!)
  })

  it('refuses a purchase order that is not a project order delivered to the jobsite', async () => {
    const stock = await makePO([{ qty: 3, price: 10 }], { jobsite: false })
    await pool.query(`UPDATE po_lines SET qty_received=3 WHERE id=$1`, [stock.lineIds[0]!])
    await expect(undo(stock.poId, [{ id: stock.lineIds[0]!, qty: 1 }])).rejects.toThrow(/straight to the jobsite/)
    expect(await received(stock.lineIds[0]!)).toBe(3)
    const inventory = await makePO([{ qty: 3, price: 10 }])
    await pool.query(`UPDATE purchase_orders SET delivery_destination='inventory' WHERE id=$1`, [inventory.poId])
    await pool.query(`UPDATE po_lines SET qty_received=3 WHERE id=$1`, [inventory.lineIds[0]!])
    await expect(undo(inventory.poId, [{ id: inventory.lineIds[0]!, qty: 1 }])).rejects.toThrow(/straight to the jobsite/)
  })

  it('refuses an order whose purpose is not project even when it carries a project and a jobsite destination', async () => {
    const m = await makePO([{ qty: 3, price: 10 }])
    await pool.query(`UPDATE po_lines SET qty_received=3 WHERE id=$1`, [m.lineIds[0]!])
    await pool.query(`UPDATE purchase_orders SET purpose='stock' WHERE id=$1`, [m.poId])
    await expect(undo(m.poId, [{ id: m.lineIds[0]!, qty: 1 }])).rejects.toThrow(/straight to the jobsite/)
    expect(await received(m.lineIds[0]!)).toBe(3)
  })

  it.each(['payment_pending', 'closed', 'cancelled'])('refuses once the order is %s', async (status) => {
    const { poId, lineIds } = await delivered()
    await pool.query(`UPDATE purchase_orders SET status=$2 WHERE id=$1`, [poId, status])
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }])).rejects.toThrow(/cannot be undone on a PO with status/)
    await untouched(lineIds[0]!)
  })

  it('refuses an item that also has a receipt, pointing at the receipt', async () => {
    const { poId, lineIds } = await delivered()
    const r = await pool.query<{ id: string }>(
      `INSERT INTO po_receipts (po_id, receipt_number, received_date, received_by, status) VALUES ($1,$2,CURRENT_DATE,$3,'confirmed') RETURNING id`,
      [poId, `${PREFIX}R-${Date.now()}`, adminId],
    )
    await pool.query(`INSERT INTO po_receipt_lines (receipt_id, po_line_id, qty_received) VALUES ($1,$2,1)`, [r.rows[0]!.id, lineIds[0]!])
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }])).rejects.toThrow(/also has a receipt/)
    await untouched(lineIds[0]!)
  })

  it('does not count a reversed or cancelled receipt as a receipt', async () => {
    const { poId, lineIds } = await delivered()
    for (const status of ['reversed', 'cancelled']) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO po_receipts (po_id, receipt_number, received_date, received_by, status) VALUES ($1,$2,CURRENT_DATE,$3,$4) RETURNING id`,
        [poId, `${PREFIX}R-${status}-${Date.now()}`, adminId, status],
      )
      await pool.query(`INSERT INTO po_receipt_lines (receipt_id, po_line_id, qty_received) VALUES ($1,$2,1)`, [r.rows[0]!.id, lineIds[0]!])
    }
    await undo(poId, [{ id: lineIds[0]!, qty: 1 }])
    expect(await received(lineIds[0]!)).toBe(2)
  })

  it('refuses an item that is already covered by a vendor return', async () => {
    const { poId, lineIds } = await delivered()
    const ret = (await resolvers.Mutation.createPOReturn(
      null,
      {
        poId,
        input: {
          return_type: 'full_refund',
          items: [{ po_line_id: lineIds[0]!, description: 'Returned item', quantity_returned: 1 }],
        },
      } as never,
      ctxFor(adminId),
    )) as { id: string }
    expect(ret.id).toBeTruthy()
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }])).rejects.toThrow(/vendor return/)
    expect(await received(lineIds[0]!)).toBe(3)
  })

  it('a cancelled or rejected vendor return no longer covers the item (playbook #210)', async () => {
    const { poId, lineIds } = await delivered()
    const ret = (await resolvers.Mutation.createPOReturn(
      null,
      {
        poId,
        input: {
          return_type: 'full_refund',
          items: [{ po_line_id: lineIds[0]!, description: 'Returned item', quantity_returned: 1 }],
        },
      } as never,
      ctxFor(adminId),
    )) as { id: string }
    for (const state of ['cancelled', 'rejected']) {
      await pool.query(`UPDATE po_returns SET status = $2::po_return_status WHERE id = $1`, [ret.id, state])
      await undo(poId, [{ id: lineIds[0]!, qty: 1 }])
    }
    expect(await received(lineIds[0]!)).toBe(1)
  })

  it('refuses an item that is on an AP invoice', async () => {
    const { poId, lineIds } = await delivered()
    const vendor = await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`, [
      companyId,
      `${PREFIX}vendor-${Date.now()}`,
    ])
    const invoice = await pool.query<{ id: string }>(
      `INSERT INTO vendor_invoices (company_id, vendor_id, po_id, invoice_number, invoice_date, due_date, currency_code, status, created_by)
       VALUES ($1,$2,$3,$4,CURRENT_DATE,CURRENT_DATE,'IQD','draft',$5) RETURNING id`,
      [companyId, vendor.rows[0]!.id, poId, `${PREFIX}INV-${Date.now()}`, adminId],
    )
    await pool.query(
      `INSERT INTO vendor_invoice_lines (vendor_invoice_id, po_line_id, description, qty, unit_price, total_price) VALUES ($1,$2,'x',1,10,10)`,
      [invoice.rows[0]!.id, lineIds[0]!],
    )
    try {
      await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }])).rejects.toThrow(/Already invoiced on AP invoice/)
      await untouched(lineIds[0]!)
    } finally {
      await pool.query(`DELETE FROM vendor_invoice_lines WHERE vendor_invoice_id=$1`, [invoice.rows[0]!.id])
      await pool.query(`DELETE FROM vendor_invoices WHERE id=$1`, [invoice.rows[0]!.id])
      await pool.query(`DELETE FROM vendors WHERE id=$1`, [vendor.rows[0]!.id])
    }
  })
})

describe('the statuses where it is allowed', () => {
  it.each(['approved', 'bought', 'goods_received', 'finance_review', 'finance_audit', 'returned_to_organizer'])(
    'works on an order at %s and leaves that status',
    async (status) => {
      const m = await makePO([{ qty: 3, price: 10 }])
      await deliver(m.poId, [{ id: m.lineIds[0]!, qty: 3 }])
      await pool.query(`UPDATE purchase_orders SET status=$2 WHERE id=$1`, [m.poId, status])
      await undo(m.poId, [{ id: m.lineIds[0]!, qty: 1 }])
      expect(await received(m.lineIds[0]!)).toBe(2)
      expect(await statusOf(m.poId)).toBe(status)
    },
  )
})

describe('who may', () => {
  it('refuses a plain user with no permission, and changes nothing', async () => {
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    await expect(undo(poId, [{ id: lineIds[0]!, qty: 1 }], 'x', ctxFor(plainId, 'user'))).rejects.toThrow(/procurement\.po\.reverse_receipt/)
    expect(await received(lineIds[0]!)).toBe(3)
  })

  it('lets someone who holds Reverse Confirmed Receipts do it', async () => {
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    await undo(poId, [{ id: lineIds[0]!, qty: 1 }], 'wrong count', ctxFor(grantedId, 'user'))
    expect(await received(lineIds[0]!)).toBe(2)
  })

  it("never reaches another company's order", async () => {
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    await expect(
      undo(poId, [{ id: lineIds[0]!, qty: 1 }], 'x', ctxFor(otherAdminId, 'system_admin', otherCompanyId)),
    ).rejects.toThrow(/PO not found/)
    expect(await received(lineIds[0]!)).toBe(3)
  })
})

describe('through the real schema', () => {
  it('is a mutation of the schema that answers with the order and its status', async () => {
    const server = new ApolloServer({ typeDefs, resolvers: resolvers as never })
    await server.start()
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    const res = await server.executeOperation(
      {
        query: `mutation U($poId: ID!, $input: UndoDirectDeliveryInput!) { undoDirectDelivery(poId: $poId, input: $input) { poId status } }`,
        variables: { poId, input: { lines: [{ po_line_id: lineIds[0]!, qty: 1 }], reason: 'Counted again' } },
      },
      { contextValue: ctxFor(adminId) as never },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    // the delivery had moved the order to goods_received, and the undo leaves the status alone
    expect(res.body.singleResult.data).toEqual({ undoDirectDelivery: { poId, status: 'goods_received' } })
    expect(await received(lineIds[0]!)).toBe(2)
    await server.stop()
  })

  it('an older tab that sends no reason gets the sentence, not a validation error', async () => {
    const server = new ApolloServer({ typeDefs, resolvers: resolvers as never })
    await server.start()
    const { poId, lineIds } = await makePO([{ qty: 3, price: 10 }])
    await deliver(poId, [{ id: lineIds[0]!, qty: 3 }])
    const res = await server.executeOperation(
      {
        query: `mutation U($poId: ID!, $input: UndoDirectDeliveryInput!) { undoDirectDelivery(poId: $poId, input: $input) { poId } }`,
        variables: { poId, input: { lines: [{ po_line_id: lineIds[0]!, qty: 1 }] } },
      },
      { contextValue: ctxFor(adminId) as never },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors?.[0]?.message).toBe('Write the reason for undoing this delivery')
    expect(await received(lineIds[0]!)).toBe(3)
    await server.stop()
  })
})

describe('the quantity guard now points at the undo', () => {
  it('the review message names both ways back', async () => {
    const file = path.resolve(__dirname, '../src/graphql/resolvers.ts')
    const src = fs.readFileSync(file, 'utf8')
    expect(src.includes('Reverse the receipt (or undo the jobsite delivery) on the purchase order first')).toBe(true)
  })
})
