// The backfill that rebuilds the Inventory cost of requisitions approved BEFORE the freeze existed (migration 344, playbook #152).
// Real Postgres, in two isolated companies, with hand-made cost history so every rule has a case:
//   history    a logged change at or before the approval: the last one is the Cost at approval
//   unchanged  nothing logged before or after, approval later than the history begins: the live Cost is the Cost at approval
//   review     the first logged change came AFTER the approval and its old currency is not recorded: listed, never changed
//   unknown    approved before the history begins: nothing can say, left alone
// A sentinel history row dated 2000-01-01 (on a throwaway product, removed with it) makes "the history begins" deterministic whatever the
// database already holds; every call is scoped to the test company, so real rows are never read or written.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  backfillApprovedInventoryCost,
  planApprovedInventoryCost,
} from '../src/scripts/backfill-approved-inventory-cost.js'

const NAME_PREFIX = 'INVBF-TEST-'
const TEST_EMAIL = 'invbf-test-admin@fnc-erp.local'
const APPROVED = '2026-11-01T12:00:00.000Z'

let companyA: string
let companyB: string
let companyAName: string
let adminId: string
const products: Record<string, string> = {}
const lines: Record<string, string> = {}
const reqs: Record<string, string> = {}
let seq = 0

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

async function makeCompany(label: string): Promise<{ id: string; name: string }> {
  const name = `${NAME_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const r = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [name],
  )
  return { id: r.rows[0]!.id, name }
}

async function makeProduct(company: string, key: string, cost: number | null, currency: string | null) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO products (company_id, sku, name, uom, category, standard_cost, cost_currency)
     VALUES ($1,$2,$2,'unit','general',$3,$4) RETURNING id`,
    [company, `${NAME_PREFIX}${key}-${++seq}`, cost, currency],
  )
  products[key] = r.rows[0]!.id
}

async function history(key: string, oldCost: number | null, newCost: number, currency: string, at: string) {
  await pool.query(
    `INSERT INTO product_cost_history (product_id, old_cost, new_cost, currency_code, source_type, changed_at)
     VALUES ($1,$2,$3,$4,'manual_edit',$5)`,
    [products[key], oldCost, newCost, currency, at],
  )
}

// A requisition with ONE line; `approvedAt` null = it was never approved. `action` is the log action of that approval.
async function makeReq(
  company: string,
  key: string,
  productKey: string | null,
  approvedAt: string | null,
  action = 'approve',
): Promise<void> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO requisitions (company_id, requisition_number, purpose, priority, organizer_id, status)
     VALUES ($1,$2,'stock','low',$3,'approved') RETURNING id`,
    [company, `${NAME_PREFIX}REQ-${key}-${++seq}`, adminId],
  )
  reqs[key] = r.rows[0]!.id
  const l = await pool.query<{ id: string }>(
    `INSERT INTO po_lines (requisition_id, line_number, description, product_id, qty_ordered, unit_price, total_price, currency_code)
     VALUES ($1,1,$2,$3,2,10,20,'USD') RETURNING id`,
    [reqs[key], key, productKey ? products[productKey] : null],
  )
  lines[key] = l.rows[0]!.id
  if (approvedAt)
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, action, actor_id, created_at)
       VALUES ($1,'pending_approval','approved',$2,$3,$4)`,
      [reqs[key], action, adminId, approvedAt],
    )
}

interface FrozenRow {
  frozen_at: string | null
  cost: string | null
  ccy: string | null
}
async function frozen(key: string): Promise<FrozenRow> {
  return (
    await pool.query<FrozenRow>(
      `SELECT inventory_cost_frozen_at::text AS frozen_at, approved_inventory_cost::text AS cost,
              approved_inventory_cost_currency AS ccy
         FROM po_lines WHERE id=$1`,
      [lines[key]],
    )
  ).rows[0]!
}
const inPlan = async (company: string) => {
  const plan = await planApprovedInventoryCost(pool, company)
  return Object.fromEntries(plan.rows.map((r) => [reqKey(r.line_id), r]))
}
const reqKey = (lineId: string) => Object.entries(lines).find(([, v]) => v === lineId)![0]

async function cleanup(): Promise<void> {
  for (const c of [companyA, companyB]) {
    if (!c) continue
    await pool.query(`DELETE FROM audit_log WHERE company_id=$1`, [c])
    await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1)`, [c])
    await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1)`, [c])
    await pool.query(`DELETE FROM requisitions WHERE company_id=$1`, [c])
    await pool.query(`DELETE FROM products WHERE company_id=$1`, [c]) // the cost history goes with its product
    await pool.query(`DELETE FROM user_company_roles WHERE company_id=$1`, [c])
    await pool.query(`DELETE FROM companies WHERE id=$1`, [c])
  }
}

beforeAll(async () => {
  await server.start()
  const a = await makeCompany('A')
  const b = await makeCompany('B')
  companyA = a.id
  companyAName = a.name
  companyB = b.id
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [TEST_EMAIL],
  )
  adminId = u.rows[0]!.id
  for (const c of [companyA, companyB])
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all') ON CONFLICT DO NOTHING`,
      [adminId, c],
    )

  // the sentinel: the history "begins" in 2000, so an approval in 2026 is later than it and one in 1999 is earlier
  await makeProduct(companyA, 'sentinel', 1, 'USD')
  await history('sentinel', null, 1, 'USD', '2000-01-01T00:00:00.000Z')

  // history: three logged changes (10 USD, 20 USD before the approval, 30 USD after); live 30
  await makeProduct(companyA, 'h1', 30, 'USD')
  await history('h1', null, 10, 'USD', '2026-10-10T00:00:00.000Z')
  await history('h1', 10, 20, 'USD', '2026-10-25T00:00:00.000Z')
  await history('h1', 20, 30, 'USD', '2026-11-10T00:00:00.000Z')
  await makeReq(companyA, 'h1', 'h1', APPROVED)

  // history, cost reset to 0 before the approval ("no cost recorded"), a cost appears later
  await makeProduct(companyA, 'h0', 9, 'USD')
  await history('h0', 5, 0, 'IQD', '2026-10-20T00:00:00.000Z')
  await history('h0', 0, 9, 'USD', '2026-11-12T00:00:00.000Z')
  await makeReq(companyA, 'h0', 'h0', APPROVED)

  // unchanged: nothing logged for this product at all
  await makeProduct(companyA, 'u1', 55, 'USD')
  await makeReq(companyA, 'u1', 'u1', APPROVED)

  // review: the only logged change is after the approval (20 -> 30)
  await makeProduct(companyA, 'rv', 30, 'USD')
  await history('rv', 20, 30, 'USD', '2026-11-10T00:00:00.000Z')
  await makeReq(companyA, 'rv', 'rv', APPROVED)

  // unknown: approved before the history begins
  await makeProduct(companyA, 'un', 70, 'USD')
  await makeReq(companyA, 'un', 'un', '1999-06-01T00:00:00.000Z')

  // already frozen: never touched
  await makeProduct(companyA, 'fr', 99, 'USD')
  await makeReq(companyA, 'fr', 'fr', APPROVED)
  await pool.query(
    `UPDATE po_lines SET approved_inventory_cost=7, approved_inventory_cost_currency='EUR', inventory_cost_frozen_at='2026-11-01T12:00:00Z' WHERE id=$1`,
    [lines.fr],
  )

  // never in the plan: a custom line, a requisition that was never approved, one that has only a Finance re-approval
  await makeReq(companyA, 'custom', null, APPROVED)
  await makeProduct(companyA, 'na', 12, 'USD')
  await makeReq(companyA, 'na', 'na', null)
  await makeProduct(companyA, 'rr', 13, 'USD')
  await makeReq(companyA, 'rr', 'rr', APPROVED, 'approve_review')

  // another company: the same "unchanged" case, which a run scoped to company A must never touch
  await makeProduct(companyB, 'b1', 44, 'USD')
  await makeReq(companyB, 'b1', 'b1', APPROVED)
})

afterAll(async () => {
  await server.stop()
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [TEST_EMAIL])
  await pool.end()
})

describe('the plan: which rule each line falls under', () => {
  it('rebuilds a line from the last logged change at or before the approval', async () => {
    const p = (await inPlan(companyAName))
    expect(p.h1).toMatchObject({ rule: 'history', freeze_cost: '20.0000', freeze_currency: 'USD', live_cost: '30.0000' })
    expect(new Date(p.h1!.approved_at).toISOString()).toBe(APPROVED)
  })

  it('a cost reset to 0 before the approval is frozen as "no cost", keeping the currency that was logged', async () => {
    const p = await inPlan(companyAName)
    expect(p.h0).toMatchObject({ rule: 'history', freeze_cost: null, freeze_currency: 'IQD' })
  })

  it('a product nothing was ever logged for is frozen at the live Cost (it cannot have changed since the history began)', async () => {
    const p = await inPlan(companyAName)
    expect(p.u1).toMatchObject({ rule: 'unchanged', freeze_cost: '55.0000', freeze_currency: 'USD' })
  })

  it('lists, and does not rebuild, a line whose first logged change came after the approval (its old currency is not recorded)', async () => {
    const p = await inPlan(companyAName)
    expect(p.rv).toMatchObject({ rule: 'review', freeze_cost: null, old_cost_before_first_change: '20.0000', live_cost: '30.0000' })
  })

  it('leaves an approval older than the history alone: nothing can say what the Cost was', async () => {
    const p = await inPlan(companyAName)
    expect(p.un).toMatchObject({ rule: 'unknown' })
  })

  it('does not list a line that is already frozen, a custom line, a requisition never approved, or one with only a re-approval', async () => {
    const p = await inPlan(companyAName)
    for (const k of ['fr', 'custom', 'na', 'rr']) expect(p[k], k).toBeUndefined()
    expect(Object.keys(p).sort()).toEqual(['h0', 'h1', 'rv', 'u1', 'un'])
  })

  it("is scoped to the company asked for: the other company's line is not in the plan", async () => {
    expect((await inPlan(companyAName)).b1).toBeUndefined()
    expect(Object.keys(await inPlan(companyB))).toEqual(['b1'])
  })

  it('a dry run writes nothing', async () => {
    const report = await backfillApprovedInventoryCost({ apply: false, company: companyAName })
    expect(report.applied).toBe(false)
    for (const k of ['h1', 'h0', 'u1', 'rv', 'un'])
      expect((await frozen(k)).frozen_at, k).toBeNull()
  })
})

describe('applying it', () => {
  it('needs an administrator named, and one that exists, and writes nothing otherwise', async () => {
    await expect(backfillApprovedInventoryCost({ apply: true, company: companyAName })).rejects.toThrow(/--actor-email/)
    await expect(
      backfillApprovedInventoryCost({ apply: true, company: companyAName, actorEmail: 'nobody@fnc-erp.local' }),
    ).rejects.toThrow(/No user with the email/)
    expect((await frozen('h1')).frozen_at).toBeNull()
  })

  it('freezes exactly the rebuildable lines, at the approval time, and nothing else', async () => {
    const report = await backfillApprovedInventoryCost({ apply: true, company: companyAName, actorEmail: TEST_EMAIL })
    expect(report.applied).toBe(true)

    const h1 = await frozen('h1')
    expect(h1).toMatchObject({ cost: '20.0000', ccy: 'USD' })
    // "frozen at" says when it was true: the approval, not the moment the script ran
    expect(new Date(h1.frozen_at!).toISOString()).toBe(APPROVED)
    expect(await frozen('h0')).toMatchObject({ cost: null, ccy: 'IQD' })
    expect((await frozen('h0')).frozen_at).not.toBeNull()
    expect(await frozen('u1')).toMatchObject({ cost: '55.0000', ccy: 'USD' })

    // listed or unknown lines, and other companies, are untouched
    for (const k of ['rv', 'un', 'b1']) expect((await frozen(k)).frozen_at, k).toBeNull()
    // an already frozen line keeps what it had
    expect(await frozen('fr')).toMatchObject({ cost: '7.0000', ccy: 'EUR' })
  })

  it('writes one audit row per frozen line, naming the rule and the new values', async () => {
    const rows = await pool.query<{ record_id: string; new_values: Record<string, unknown> }>(
      `SELECT record_id, new_values FROM audit_log WHERE company_id=$1 AND action='backfill_approved_inventory_cost'`,
      [companyA],
    )
    expect(rows.rows).toHaveLength(3)
    const byLine = Object.fromEntries(rows.rows.map((r) => [reqKey(r.record_id), r.new_values]))
    expect(byLine.h1).toMatchObject({ rule: 'history', approved_inventory_cost: 20, approved_inventory_cost_currency: 'USD' })
    expect(byLine.u1).toMatchObject({ rule: 'unchanged', approved_inventory_cost: 55 })
    expect(byLine.h0).toMatchObject({ rule: 'history', approved_inventory_cost: null })
  })

  it('is safe to run again: nothing left to freeze, no more audit rows, the listed ones are still listed', async () => {
    const after = await inPlan(companyAName)
    expect(Object.keys(after).sort()).toEqual(['rv', 'un'])
    await backfillApprovedInventoryCost({ apply: true, company: companyAName, actorEmail: TEST_EMAIL })
    const n = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE company_id=$1 AND action='backfill_approved_inventory_cost'`,
      [companyA],
    )
    expect(parseInt(n.rows[0]!.n, 10)).toBe(3)
  })

  it('what the page reads afterwards: the rebuilt figure survives a later change of the product Cost, the listed line still follows it', async () => {
    await pool.query(`UPDATE products SET standard_cost=999, cost_currency='TRY' WHERE id = ANY($1::uuid[])`, [[products.h1, products.rv]])
    for (const [key, expectedCost, expectedCcy] of [
      ['h1', 20, 'USD'],
      ['rv', 999, 'TRY'],
    ] as const) {
      const res = await server.executeOperation(
        {
          query: `query ($id: ID!) { requisition(id: $id) { lines { description inventory_cost inventory_cost_currency } } }`,
          variables: { id: reqs[key] },
        },
        { contextValue: { auth: { companyId: companyA, userId: adminId, role: 'system_admin', module: 'all', sessionId: 'invbf' } } },
      )
      if (res.body.kind !== 'single') throw new Error('unexpected response')
      expect(res.body.singleResult.errors).toBeUndefined()
      const line = (res.body.singleResult.data as { requisition: { lines: { inventory_cost: string; inventory_cost_currency: string }[] } })
        .requisition.lines[0]!
      expect(parseFloat(line.inventory_cost), key).toBe(expectedCost)
      expect(line.inventory_cost_currency, key).toBe(expectedCcy)
    }
  })
})
