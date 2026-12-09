// scripts/correct-received-quantity.ts (playbook #171): one item of a confirmed receipt was recorded with too many units and a
// Store Out issued all of them. Real Postgres: the receipt, its confirmation and the Store Out are made by the real mutations, so
// the stock moves, the balances and the triggers are the real ones; the script is then run in each of its three modes.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  correctReceivedQuantity,
  differences,
  type CorrectionOptions,
  type Snapshot,
} from '../src/scripts/correct-received-quantity.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL = 'correct-qty-test@fnc-erp.local'
const SKU_PREFIX = 'CRQTEST-'
const PO_PREFIX = 'CRQTEST-PO-'

let userId: string
let warehouseId: string
let ctx: { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
let projectId: string

async function makeProduct(label: string): Promise<{ id: string; sku: string }> {
  const sku = `${SKU_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const r = await pool.query<{ id: string }>(
    `INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,$2,'unit','general') RETURNING id`,
    [COMPANY_ID, sku],
  )
  return { id: r.rows[0]!.id, sku }
}

interface Fixture {
  poId: string
  poNumber: string
  receiptId: string
  receiptNumber: string
  issueId: string
  issueNumber: string
  celery: { id: string; sku: string }
  other: { id: string; sku: string }
  celeryLineId: string
  otherLineId: string
}

// A stock PO with two items (celery 20 at 250, other 5 at 10), received and confirmed on ONE receipt, then a Store Out linked to
// the PO that issued everything that was received. `shelfBefore` units of celery are already on the shelf before the receipt.
async function build(opts: { shelfBefore?: number } = {}): Promise<Fixture> {
  const celery = await makeProduct('celery')
  const other = await makeProduct('other')
  if (opts.shelfBefore) {
    const vin = await pool.query<{ id: string }>(
      `SELECT id FROM stock_locations WHERE company_id=$1 AND type='virtual_in' AND is_active=true LIMIT 1`,
      [COMPANY_ID],
    )
    await pool.query(
      `INSERT INTO stock_moves (company_id, product_id, from_location_id, to_location_id, moved_at, qty, unit_cost, total_cost, source_type, source_id, moved_by)
       VALUES ($1,$2,$3,$4,NOW(),$5,250,$6,'opening_balance',$7,$8)`,
      [COMPANY_ID, celery.id, vin.rows[0]!.id, warehouseId, opts.shelfBefore, opts.shelfBefore * 250, userId, userId],
    )
  }
  const poNumber = `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const po = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, status, currency_code, purpose)
     VALUES ($1,$2,$3,'bought','IQD','stock') RETURNING id`,
    [COMPANY_ID, poNumber, userId],
  )
  const poId = po.rows[0]!.id
  const line = async (n: number, p: { id: string }, qty: number, price: number): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO po_lines (po_id, line_number, description, product_id, qty_ordered, unit_price, total_price)
         VALUES ($1,$2,'test line',$3,$4,$5,$6) RETURNING id`,
        [poId, n, p.id, qty, price, qty * price],
      )
    ).rows[0]!.id
  const celeryLineId = await line(1, celery, 20, 250)
  const otherLineId = await line(2, other, 5, 10)

  const receipt = (await resolvers.Mutation.recordReceipt(
    null,
    {
      poId,
      input: {
        receipt_date: '2026-12-05',
        location_id: warehouseId,
        lines: [
          { po_line_id: celeryLineId, qty_received: 20, actual_unit_price: 250 },
          { po_line_id: otherLineId, qty_received: 5, actual_unit_price: 10 },
        ],
      },
    },
    ctx as never,
  )) as { id: string; receipt_number: string }
  for (const category of ['po_receipt_photo', 'po_receipt_document']) {
    const f = await pool.query<{ id: string }>(
      `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
       VALUES ($1,$2,$3,'t.jpg','image/jpeg',100,$4,'attached') RETURNING id`,
      [COMPANY_ID, userId, `crqtest-${category}-${receipt.id}`, category],
    )
    await pool.query(
      `INSERT INTO document_attachments (entity_type, entity_id, file_id, uploaded_by) VALUES ('po_receipt',$1,$2,$3)`,
      [receipt.id, f.rows[0]!.id, userId],
    )
  }
  await resolvers.Mutation.confirmReceipt(null, { id: receipt.id }, ctx as never)

  const issue = (await resolvers.Mutation.createMaterialIssue(
    null,
    { issueDate: '2026-12-06', issuedToName: 'Kitchen' },
    ctx as never,
  )) as { id: string; issue_number: string }
  for (const [p, qty, cost] of [
    [celery, 20, 250],
    [other, 5, 10],
  ] as const)
    await resolvers.Mutation.addMaterialIssueLine(
      null,
      { issueId: issue.id, productId: p.id, qtyIssued: qty, unitCost: cost, fromLocationId: warehouseId },
      ctx as never,
    )
  await pool.query(`UPDATE project_material_issues SET po_id=$2 WHERE id=$1`, [issue.id, poId])
  await resolvers.Mutation.issueMaterialIssue(null, { id: issue.id }, ctx as never)

  const numbers = await pool.query<{ receipt_number: string; issue_number: string }>(
    `SELECT (SELECT receipt_number FROM po_receipts WHERE id=$1) AS receipt_number,
            (SELECT issue_number FROM project_material_issues WHERE id=$2) AS issue_number`,
    [receipt.id, issue.id],
  )
  return {
    poId,
    poNumber,
    receiptId: receipt.id,
    receiptNumber: numbers.rows[0]!.receipt_number,
    issueId: issue.id,
    issueNumber: numbers.rows[0]!.issue_number,
    celery,
    other,
    celeryLineId,
    otherLineId,
  }
}

const optsFor = (f: Fixture, over: Partial<CorrectionOptions> = {}): CorrectionOptions => ({
  mode: 'apply',
  company: COMPANY_ID,
  po: f.poNumber,
  receipt: f.receiptNumber,
  storeOut: f.issueNumber,
  sku: f.celery.sku,
  qty: 10,
  reason: 'Vendor receipt shows 10',
  actorEmail: EMAIL,
  ...over,
})

async function state(f: Fixture) {
  const q = async <T extends object>(sql: string, p: unknown[]): Promise<T[]> => (await pool.query<T>(sql, p)).rows
  return {
    receiptLines: await q<{ qty_received: string }>(
      `SELECT po_line_id, qty_received FROM po_receipt_lines WHERE receipt_id=$1 ORDER BY po_line_id`,
      [f.receiptId],
    ),
    poLines: await q<{ qty_received: string; qty_ordered: string }>(
      `SELECT qty_ordered, qty_received FROM po_lines WHERE po_id=$1 ORDER BY line_number`,
      [f.poId],
    ),
    issueLines: await q<{ qty_issued: string; total_cost: string }>(
      `SELECT product_id, qty_issued, total_cost FROM project_material_issue_lines WHERE issue_id=$1 ORDER BY product_id`,
      [f.issueId],
    ),
    moves: await q<{ n: string }>(
      `SELECT count(*)::text AS n FROM stock_moves WHERE product_id = ANY($1::uuid[])`,
      [[f.celery.id, f.other.id]],
    ),
    live: await q<{ product_id: string; source_type: string; qty: string }>(
      `SELECT product_id, source_type, qty FROM stock_moves WHERE product_id = ANY($1::uuid[]) AND superseded_at IS NULL
        ORDER BY product_id, source_type`,
      [[f.celery.id, f.other.id]],
    ),
    balances: await q<{ product_id: string; location_id: string; qty_on_hand: string; last_move_at: string }>(
      `SELECT product_id, location_id, qty_on_hand, last_move_at FROM stock_balances
        WHERE product_id = ANY($1::uuid[]) ORDER BY product_id, location_id`,
      [[f.celery.id, f.other.id]],
    ),
    audit: await q<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE action='correct_received_quantity' AND company_id=$1 AND user_id=$2`,
      [COMPANY_ID, userId],
    ),
  }
}

async function cleanup(): Promise<void> {
  const pos = `SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`
  const pp = [COMPANY_ID, `${PO_PREFIX}%`]
  const skus = `SELECT id FROM products WHERE company_id=$1 AND sku LIKE $2`
  const sp = [COMPANY_ID, `${SKU_PREFIX}%`]
  await pool.query(`DELETE FROM audit_log WHERE action='correct_received_quantity' AND company_id=$1`, [COMPANY_ID])
  await pool.query(
    `DELETE FROM project_material_issue_lines WHERE issue_id IN (SELECT id FROM project_material_issues WHERE created_by=$1)`,
    [userId],
  )
  await pool.query(`DELETE FROM project_material_issues WHERE created_by=$1`, [userId])
  await pool.query(
    `DELETE FROM vendor_invoice_lines WHERE po_line_id IN (SELECT id FROM po_lines WHERE po_id IN (${pos}))`,
    pp,
  )
  await pool.query(`DELETE FROM vendor_invoices WHERE po_id IN (${pos})`, pp)
  await pool.query(
    `DELETE FROM po_return_items WHERE return_id IN (SELECT id FROM po_returns WHERE po_id IN (${pos}))`,
    pp,
  )
  await pool.query(`DELETE FROM po_returns WHERE po_id IN (${pos})`, pp)
  await pool.query(
    `DELETE FROM document_attachments WHERE entity_type='po_receipt' AND entity_id IN (SELECT id FROM po_receipts WHERE po_id IN (${pos}))`,
    pp,
  )
  await pool.query(`DELETE FROM files WHERE company_id=$1 AND file_key LIKE 'crqtest-%'`, [COMPANY_ID])
  await pool.query(`DELETE FROM stock_moves WHERE company_id=$1 AND product_id IN (${skus})`, sp)
  await pool.query(
    `DELETE FROM po_receipt_lines WHERE receipt_id IN (SELECT id FROM po_receipts WHERE po_id IN (${pos}))`,
    pp,
  )
  await pool.query(`DELETE FROM po_receipts WHERE po_id IN (${pos})`, pp)
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (${pos})`, pp)
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (${pos})`, pp)
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`, pp)
  await pool.query(`DELETE FROM product_cost_history WHERE product_id IN (${skus})`, sp)
  await pool.query(`DELETE FROM stock_lots WHERE product_id IN (${skus})`, sp)
  await pool.query(`DELETE FROM stock_balances WHERE product_id IN (${skus})`, sp)
  await pool.query(`DELETE FROM products WHERE company_id=$1 AND sku LIKE $2`, sp)
  await pool.query(`DELETE FROM projects WHERE company_id=$1 AND code LIKE 'CRQTEST-%'`, [COMPANY_ID])
}

beforeAll(async () => {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [EMAIL],
  )
  userId = u.rows[0]!.id
  ctx = { auth: { companyId: COMPANY_ID, userId, role: 'system_admin', module: 'all', sessionId: 'crq-test' } }
  const wh = await pool.query<{ id: string }>(
    `SELECT id FROM stock_locations WHERE company_id=$1 AND type='warehouse' AND is_active=true LIMIT 1`,
    [COMPANY_ID],
  )
  if (!wh.rows[0]) throw new Error('No warehouse location seeded for the test company')
  warehouseId = wh.rows[0].id
  await cleanup()
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'CRQ test project','approved',$3) RETURNING id`,
      [COMPANY_ID, `CRQTEST-A`, userId],
    )
  ).rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

beforeEach(async () => {
  await pool.query(`DELETE FROM audit_log WHERE action='correct_received_quantity' AND company_id=$1`, [COMPANY_ID])
})

describe('a dry run', () => {
  it('prints what it would do and writes nothing', async () => {
    const f = await build()
    const before = await state(f)
    const r = await correctReceivedQuantity(optsFor(f, { mode: 'plan', actorEmail: undefined as never }))
    expect(r.mode).toBe('plan')
    expect(r.after).toBeNull()
    expect(r.target.oldQty).toBe(20)
    expect(r.steps).toHaveLength(5)
    expect(r.before.receiptLineQty).toBe('20.0000')
    expect(await state(f)).toEqual(before)
  })
})

describe('a rehearsal', () => {
  it('does every write, reports the result, then leaves the database exactly as it was', async () => {
    const f = await build()
    const before = await state(f)
    const r = await correctReceivedQuantity(optsFor(f, { mode: 'rehearse' }))
    expect(r.verified).toBe(true)
    expect(r.after?.receiptLineQty).toBe('10.0000')
    expect(r.after?.issueLineQty).toBe('10.0000')
    expect(r.after?.shelfOnHand).toBe(r.before.shelfOnHand)
    expect(await state(f)).toEqual(before)
  })
})

describe('applying the correction', () => {
  it('brings the receipt line, the order line, the Store Out line and both stock moves down together, leaving the shelf and the other item alone', async () => {
    const f = await build({ shelfBefore: 7 })
    const before = await state(f)
    const shelfBefore = before.balances.find((b) => b.product_id === f.celery.id && b.location_id === warehouseId)!
    expect(Number(shelfBefore.qty_on_hand)).toBe(7)

    const r = await correctReceivedQuantity(optsFor(f))
    expect(r.verified).toBe(true)

    const after = await state(f)
    const celeryReceipt = after.receiptLines.find((l) => Number(l.qty_received) === 10)
    expect(celeryReceipt).toBeDefined()
    expect(after.receiptLines.map((l) => Number(l.qty_received)).sort((a, b) => a - b)).toEqual([5, 10])
    // received follows, ordered is NOT touched
    const poCelery = after.poLines[0]!
    expect(Number(poCelery.qty_received)).toBe(10)
    expect(Number(poCelery.qty_ordered)).toBe(20)
    expect(Number(after.poLines[1]!.qty_received)).toBe(5)
    // the Store Out line: quantity and cost = quantity x unit cost; the other line unchanged
    const celeryIssue = after.issueLines.find((l) => Number(l.qty_issued) === 10)!
    expect(Number(celeryIssue.total_cost)).toBe(2500)
    expect(after.issueLines.find((l) => Number(l.qty_issued) === 5)).toBeDefined()
    // live moves: celery one receipt (10) and one issue (10); the other item untouched (5 and 5); the opening balance stays
    const liveOf = (id: string) => after.live.filter((m) => m.product_id === id).map((m) => `${m.source_type}:${Number(m.qty)}`).sort()
    expect(liveOf(f.celery.id)).toEqual(['material_issue:10', 'opening_balance:7', 'po_receipt:10'])
    expect(liveOf(f.other.id)).toEqual(['material_issue:5', 'po_receipt:5'])
    // the ledger kept the history: four new rows (two reversals, two corrected) beside the two superseded originals
    expect(Number(after.moves[0]!.n) - Number(before.moves[0]!.n)).toBe(4)
    // the shelf ends where it started, and a correction is not a physical movement
    const shelfAfter = after.balances.find((b) => b.product_id === f.celery.id && b.location_id === warehouseId)!
    expect(Number(shelfAfter.qty_on_hand)).toBe(7)
    expect(new Date(shelfAfter.last_move_at).getTime()).toBe(new Date(shelfBefore.last_move_at).getTime())
    // the other item's balance rows are not touched at all
    expect(after.balances.filter((b) => b.product_id === f.other.id)).toEqual(before.balances.filter((b) => b.product_id === f.other.id))
    // three audit rows, with the reason
    expect(Number(after.audit[0]!.n) - Number(before.audit[0]!.n)).toBe(3)
    const a = await pool.query<{ new_values: { reason: string } }>(
      `SELECT new_values FROM audit_log WHERE action='correct_received_quantity' AND table_name='po_lines' AND company_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [COMPANY_ID],
    )
    expect(a.rows[0]!.new_values.reason).toBe('Vendor receipt shows 10')
  })

  it('the shelf never goes below zero in between: with nothing else on the shelf the steps still run', async () => {
    const f = await build()
    const r = await correctReceivedQuantity(optsFor(f))
    expect(r.after?.shelfOnHand).toBe('0.0000')
  })

  it('after the correction the receipt can no longer be corrected again as the same case (the records now differ from the old quantity)', async () => {
    const f = await build()
    await correctReceivedQuantity(optsFor(f))
    await expect(correctReceivedQuantity(optsFor(f, { qty: 6 }))).resolves.toBeDefined() // 10 -> 6 is a valid new case
    await expect(correctReceivedQuantity(optsFor(f, { qty: 6 }))).rejects.toThrow(/less than 6/)
  })
})

describe('it refuses, and writes nothing', () => {
  async function refuses(f: Fixture, over: Partial<CorrectionOptions>, message: RegExp): Promise<void> {
    const before = await state(f)
    await expect(correctReceivedQuantity(optsFor(f, over))).rejects.toThrow(message)
    expect(await state(f)).toEqual(before)
  }

  it('a quantity that is not lower, or not above zero', async () => {
    const f = await build()
    await refuses(f, { qty: 20 }, /more than 0 and less than 20/)
    await refuses(f, { qty: 25 }, /more than 0 and less than 20/)
    await refuses(f, { qty: 0 }, /more than 0 and less than 20/)
    await refuses(f, { qty: -3 }, /more than 0 and less than 20/)
  })

  it('a missing reason or actor', async () => {
    const f = await build()
    await refuses(f, { reason: '   ' }, /--reason is required/)
    await refuses(f, { actorEmail: undefined as never }, /need --actor-email/)
    await refuses(f, { actorEmail: 'nobody@fnc-erp.local' }, /No user with the email/)
  })

  it('an unknown or foreign document, product or company', async () => {
    const f = await build()
    await refuses(f, { po: 'CRQTEST-PO-NONE' }, /Expected exactly one purchase order/)
    await refuses(f, { receipt: 'NOPE' }, /Expected exactly one receipt/)
    await refuses(f, { storeOut: 'NOPE' }, /Expected exactly one Store Out/)
    await refuses(f, { sku: 'NOPE-SKU' }, /Expected exactly one product/)
    await refuses(f, { company: 'No Such Company' }, /Expected exactly one company/)
  })

  it('a receipt that is not confirmed', async () => {
    const f = await build()
    await pool.query(`UPDATE po_receipts SET status='reversed' WHERE id=$1`, [f.receiptId])
    await refuses(f, {}, /only a confirmed receipt/)
  })

  it('a Store Out that is not issued, not of this order, or that belongs to a project', async () => {
    const f = await build()
    await pool.query(`UPDATE project_material_issues SET status='cancelled' WHERE id=$1`, [f.issueId])
    await refuses(f, {}, /only an issued Store Out/)
    await pool.query(`UPDATE project_material_issues SET status='issued', po_id=NULL WHERE id=$1`, [f.issueId])
    await refuses(f, {}, /not linked to purchase order/)
    await pool.query(`UPDATE project_material_issues SET po_id=$2, project_id=$3 WHERE id=$1`, [f.issueId, f.poId, projectId])
    await refuses(f, {}, /belongs to a project/)
  })

  it('records that do not hold the same quantity', async () => {
    const f = await build()
    await pool.query(`UPDATE project_material_issue_lines SET qty_issued=19 WHERE issue_id=$1 AND product_id=$2`, [f.issueId, f.celery.id])
    await refuses(f, {}, /do not hold the same quantity/)
  })

  it('equipment', async () => {
    const f = await build()
    await pool.query(`UPDATE project_material_issue_lines SET is_returnable=true WHERE issue_id=$1 AND product_id=$2`, [f.issueId, f.celery.id])
    await refuses(f, {}, /is equipment/)
  })

  it('a line on a vendor invoice, covered by a vendor return, or with another receipt', async () => {
    const f = await build()
    const vendor = await pool.query<{ id: string }>(
      `INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`,
      [COMPANY_ID, `CRQTEST-Vendor-${Date.now()}`],
    )
    const inv = await pool.query<{ id: string }>(
      `INSERT INTO vendor_invoices (company_id, vendor_id, po_id, invoice_number, invoice_date, due_date, currency_code, status, created_by)
       VALUES ($1,$2,$3,$4,CURRENT_DATE,CURRENT_DATE,'IQD','draft',$5) RETURNING id`,
      [COMPANY_ID, vendor.rows[0]!.id, f.poId, `CRQTEST-INV-${Date.now()}`, userId],
    )
    await pool.query(
      `INSERT INTO vendor_invoice_lines (vendor_invoice_id, po_line_id, description, qty, unit_price, total_price) VALUES ($1,$2,'t',20,250,5000)`,
      [inv.rows[0]!.id, f.celeryLineId],
    )
    await refuses(f, {}, /is on a vendor invoice/)
    await pool.query(`DELETE FROM vendor_invoice_lines WHERE po_line_id=$1`, [f.celeryLineId])
    await pool.query(`DELETE FROM vendor_invoices WHERE id=$1`, [inv.rows[0]!.id])

    const ret = await pool.query<{ id: string }>(
      `INSERT INTO po_returns (company_id, po_id, return_number, currency_code, created_by) VALUES ($1,$2,$3,'IQD',$4) RETURNING id`,
      [COMPANY_ID, f.poId, `CRQTEST-RET-${Date.now()}`, userId],
    )
    await pool.query(
      `INSERT INTO po_return_items (return_id, po_line_id, description, quantity_returned, original_unit_price, assessed_unit_price) VALUES ($1,$2,'t',2,250,250)`,
      [ret.rows[0]!.id, f.celeryLineId],
    )
    await refuses(f, {}, /covered by a vendor return/)
    await pool.query(`DELETE FROM po_return_items WHERE return_id=$1`, [ret.rows[0]!.id])
    await pool.query(`DELETE FROM po_returns WHERE id=$1`, [ret.rows[0]!.id])

    const r2 = await pool.query<{ id: string }>(
      `INSERT INTO po_receipts (po_id, receipt_number, received_date, received_by, status) VALUES ($1,$2,CURRENT_DATE,$3,'confirmed') RETURNING id`,
      [f.poId, `CRQTEST-R2-${Date.now()}`, userId],
    )
    await pool.query(`INSERT INTO po_receipt_lines (receipt_id, po_line_id, qty_received) VALUES ($1,$2,1)`, [r2.rows[0]!.id, f.celeryLineId])
    await refuses(f, {}, /has another receipt/)
  })

  it('project cost booked against the Store Out', async () => {
    const f = await build()
    await pool.query(
      `INSERT INTO project_cost_actuals (project_id, source_type, source_id, cost_category, amount, currency_code, entry_date)
       VALUES ($1,'po_direct_delivery',$2,'materials',5000,'IQD',CURRENT_DATE)`,
      [projectId, f.issueId],
    )
    await refuses(f, {}, /Project cost was booked/)
    await pool.query(`DELETE FROM project_cost_actuals WHERE project_id=$1`, [projectId])
  })

  it('moves that do not look like a receipt into a real shelf and an issue out of it', async () => {
    const f = await build()
    const loc = async (type: string): Promise<string> =>
      (
        await pool.query<{ id: string }>(
          `SELECT id FROM stock_locations WHERE company_id=$1 AND type=$2 AND is_active=true LIMIT 1`,
          [COMPANY_ID, type],
        )
      ).rows[0]!.id
    const vin = await loc('virtual_in')
    const vout = await loc('virtual_out')
    const setMove = async (where: string, col: string, id: string): Promise<void> => {
      await pool.query(`UPDATE stock_moves SET ${col}=$1 WHERE ${where} AND product_id=$2`, [id, f.celery.id])
    }
    const isReceipt = `source_type='po_receipt'`
    const isIssue = `source_type='material_issue'`
    // the Store Out took the units from somewhere other than where the receipt put them
    await setMove(isIssue, 'from_location_id', vout)
    await refuses(f, {}, /somewhere other than the shelf/)
    await setMove(isIssue, 'from_location_id', warehouseId)
    // the receipt did not come from Virtual Receipts
    await setMove(isReceipt, 'from_location_id', vout)
    await refuses(f, {}, /does not come from Virtual Receipts/)
    await setMove(isReceipt, 'from_location_id', vin)
    // the Store Out did not go to Virtual Consumption
    await setMove(isIssue, 'to_location_id', vin)
    await refuses(f, {}, /does not go to Virtual Consumption/)
    await setMove(isIssue, 'to_location_id', vout)
    // the "shelf" is a virtual place
    await setMove(isReceipt, 'to_location_id', vout)
    await setMove(isIssue, 'from_location_id', vout)
    await refuses(f, {}, /shelf is not a real location/)
  })

  it('a lot tracked move', async () => {
    const f = await build()
    const lot = await pool.query<{ id: string }>(
      `INSERT INTO stock_lots (product_id, lot_number) VALUES ($1,$2) RETURNING id`,
      [f.celery.id, `CRQ-LOT-${Date.now()}`],
    )
    await pool.query(`UPDATE project_material_issue_lines SET lot_id=$1 WHERE issue_id=$2 AND product_id=$3`, [
      lot.rows[0]!.id,
      f.issueId,
      f.celery.id,
    ])
    await refuses(f, {}, /lot tracked/)
    await pool.query(`UPDATE project_material_issue_lines SET lot_id=NULL WHERE issue_id=$1`, [f.issueId])
    // a lot on the receipt move alone (the line has none)
    await pool.query(`UPDATE stock_moves SET lot_id=$1 WHERE source_type='po_receipt' AND product_id=$2`, [
      lot.rows[0]!.id,
      f.celery.id,
    ])
    await refuses(f, {}, /A lot tracked move is not corrected here/)
    await pool.query(`UPDATE stock_moves SET lot_id=NULL WHERE product_id=$1`, [f.celery.id])
    await pool.query(`DELETE FROM stock_lots WHERE id=$1`, [lot.rows[0]!.id])
  })

  it('a stock move that is not the simple pair (the receipt move was already corrected once and a second live row exists)', async () => {
    const f = await build()
    await pool.query(
      `UPDATE stock_moves SET superseded_at=NOW() WHERE source_type='material_issue' AND source_id=$1 AND product_id=$2`,
      [f.issueId, f.celery.id],
    )
    await refuses(f, {}, /Expected exactly one live stock move of the Store Out line/)
  })
})

describe('the check that compares the corrected state with what it must be', () => {
  const base: Snapshot = {
    receiptLineQty: '20.0000',
    poLineReceived: '20.0000',
    poLineOrdered: '20.0000',
    issueLineQty: '20.0000',
    issueLineCost: '5000.0000',
    receiptTotal: '5050.0000',
    issueTotal: '5050.0000',
    liveReceiptMoves: ['20.0000'],
    liveIssueMoves: ['20.0000'],
    shelfOnHand: '7.0000',
  }
  const good: Snapshot = {
    ...base,
    receiptLineQty: '10.0000',
    poLineReceived: '10.0000',
    issueLineQty: '10.0000',
    liveReceiptMoves: ['10.0000'],
    liveIssueMoves: ['10.0000'],
  }

  it('accepts the right result and names every wrong part', () => {
    expect(differences(base, good, 10)).toEqual([])
    expect(differences(base, { ...good, receiptLineQty: '20.0000' }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, poLineReceived: '20.0000' }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, issueLineQty: '20.0000' }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, shelfOnHand: '17.0000' }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, liveReceiptMoves: ['10.0000', '20.0000'] }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, liveIssueMoves: [] }, 10)).toHaveLength(1)
    expect(differences(base, { ...good, poLineOrdered: '10.0000' }, 10)).toHaveLength(1)
  })
})

