// Factory jobs, slice 3 (playbook #175, migration 353): once the requester approves a factory_job requisition the FACTORY
// accepts it (or returns it with a reason), buys what it must through its own requisition, and marks it done, which takes the
// reserved stock off its shelves. Real Postgres through the real mutations and queries; nothing mocked.
//
// One user per role: the requester's organizer and administrator; the factory's administrator, a job manager (a plain user
// holding factory_job_manager company-wide), a store keeper, a procurement officer, a second procurement officer and an
// employee with no position.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool, upsertCompanyPostingAccount } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'

const REQUESTER = 'f0000000-0000-0000-0000-000000000009'
const FACTORY = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'factory-lifecycle-test-'
const CODE_PREFIX = 'FJLTEST-'
const SKU_PREFIX = 'FJLTEST-SKU-'

type Who = 'organizer' | 'reqAdmin' | 'reqKeeper' | 'reqProc' | 'reqVerifier' | 'facAdmin' | 'facManager' | 'facKeeper' | 'facOutsider' | 'facFinance' | 'reqFinance'
const WHO: Who[] = ['organizer', 'reqAdmin', 'reqKeeper', 'reqProc', 'reqVerifier', 'facAdmin', 'facManager', 'facKeeper', 'facOutsider', 'facFinance', 'reqFinance']
const userIds = {} as Record<Who, string>
const COMPANY_OF: Record<Who, string> = {
  organizer: REQUESTER,
  reqAdmin: REQUESTER,
  reqKeeper: REQUESTER,
  reqProc: REQUESTER,
  reqVerifier: REQUESTER,
  facAdmin: FACTORY,
  facManager: FACTORY,
  facKeeper: FACTORY,
  facOutsider: FACTORY,
  facFinance: FACTORY,
  reqFinance: REQUESTER,
}
const ROLE_OF: Record<Who, string> = {
  organizer: 'user',
  reqAdmin: 'system_admin',
  reqKeeper: 'user',
  reqProc: 'user',
  reqVerifier: 'user',
  facAdmin: 'company_admin',
  facManager: 'user',
  facKeeper: 'user',
  facOutsider: 'user',
  facFinance: 'user',
  reqFinance: 'user',
}
let requesterProjectId: string
let factoryProductId: string
let requesterProductId: string
let warehouseId: string
let otherCentralIds: string[] = []
let vendorId: string

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const ctxFor = (who: Who, companyId?: string, role?: string): TestCtx => ({
  auth: { companyId: companyId ?? COMPANY_OF[who], userId: userIds[who], role: role ?? ROLE_OF[who], module: 'all', sessionId: 'fjl-test' },
})
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut
const Q = resolvers.Query as unknown as Mut
interface Job {
  id: string
  job_number: string
  status: string
  requisition_id: string
  requisitions?: { id: string; requisition_number: string; status: string; line_count: number }[]
  returned_reason: string | null
  caller_can_manage: boolean
  lines?: { description: string | null; qty: string }[]
  stock_use?: { qty: string; unit_cost: string; currency_code: string }[]
}

async function addEmployee(who: Who): Promise<string> {
  const e = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Fjl',$3,CURRENT_DATE,$4)
     ON CONFLICT (company_id, employee_number) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING id`,
    [COMPANY_OF[who], userIds[who], who, `${EMAIL_PREFIX}${who}`],
  )
  return e.rows[0]!.id
}
async function givePosition(who: Who, position: string): Promise<void> {
  const empId = await addEmployee(who)
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, is_active, assigned_by) VALUES ($1,$2,$3,true,$4)`,
    [COMPANY_OF[who], empId, position, userIds.reqAdmin],
  )
}

const statusOf = async (id: string) =>
  (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [id])).rows[0]!.status
const lineIds = async (id: string) =>
  (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [id])).rows.map((r) => r.id)
const balance = async () =>
  (
    await pool.query<{ qty_on_hand: string; qty_reserved: string }>(
      `SELECT qty_on_hand, qty_reserved FROM stock_balances WHERE product_id=$1 AND location_id=$2 AND lot_id IS NULL`,
      [factoryProductId, warehouseId],
    )
  ).rows[0]!
// The nested lists (lines, stock use) are field resolvers, which only the real schema runs (playbook #38).
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
async function jobViaSchema(id: string, who: Who): Promise<Job> {
  const res = await server.executeOperation(
    {
      query: `query($id: ID!) { factoryJob(id: $id) { id job_number status caller_can_manage returned_reason
        requisitions { id requisition_number status line_count }
        lines { description qty } stock_use { qty unit_cost currency_code } } }`,
      variables: { id },
    },
    { contextValue: ctxFor(who) },
  )
  if (res.body.kind !== 'single') throw new Error('unexpected response')
  expect(res.body.singleResult.errors).toBeUndefined()
  return (res.body.singleResult.data as { factoryJob: Job }).factoryJob
}
const organizerCtx = () => ctxFor('organizer', REQUESTER, 'system_admin')

/**
 * A job approved by the requester, who only says WHAT is to be made (no check, no price): line 1 a factory product (4), line 2 a
 * described item (3), line 3 a product of the requester's own catalog (1). The organizer is a plain user: the owner approves it.
 */
async function approvedJob(opts: { oneLine?: boolean } = {}): Promise<Job> {
  const lines: Record<string, unknown>[] = [
    { description: 'Steel plate', product_id: factoryProductId, qty: opts.oneLine ? 1 : 4, unit_price: 0, uom: 'pc' },
  ]
  if (!opts.oneLine) {
    lines.push({ description: 'Special paint', qty: 3, unit_price: 0, uom: 'l' })
    lines.push({ description: 'Customer product', product_id: requesterProductId, qty: 1, unit_price: 0, uom: 'pc' })
  }
  const created = (await M.createRequisition(
    null,
    { input: { purpose: 'factory_job', project_id: requesterProjectId, reason: 'A site cabin', lines } },
    organizerCtx() as never,
  )) as { id: string }
  await M.submitRequisitionFactoryJob(null, { id: created.id }, ctxFor('organizer') as never)
  await M.approveRequisition(null, { id: created.id }, ctxFor('organizer') as never)
  return (await Q.factoryJobForRequisition(null, { requisitionId: created.id }, ctxFor('facAdmin') as never)) as Job
}

/**
 * The factory raises ITS OWN requisition for an accepted job (playbook #212): General Stock, tied to the job, with what the old automatic one
 * carried (line 1 a factory product, line 2 a described item, line 3 a described customer item), or one line with `oneLine`.
 */
async function raise(job: Job, opts: { oneLine?: boolean; who?: Who } = {}): Promise<string> {
  const lines: Record<string, unknown>[] = [
    { description: 'Steel plate', product_id: factoryProductId, qty: opts.oneLine ? 1 : 4, unit_price: 0, uom: 'pc' },
  ]
  if (!opts.oneLine) {
    lines.push({ description: 'Special paint', qty: 3, unit_price: 0, uom: 'l' })
    lines.push({ description: 'Customer product', qty: 1, unit_price: 0, uom: 'pc' })
  }
  const created = (await M.createRequisition(
    null,
    { input: { purpose: 'stock', reason: `For factory job ${job.job_number}`, factory_job_id: job.id, lines } },
    ctxFor(opts.who ?? 'facAdmin') as never,
  )) as { id: string }
  return created.id
}

/**
 * The factory runs ITS OWN requisition (the one accepting a job makes) through its pipeline up to the approval, as a factory
 * administrator: inventory check (`stockQty` of the first line from the warehouse), market pricing and verification when something is
 * left to buy, the organizer check, the approval, and then the factory's store keeper confirms the Store Out that approval made.
 */
async function factoryRunsRequisition(mirrorId: string, stockQty: number): Promise<void> {
  const admin = ctxFor('facAdmin') as never
  await M.submitRequisitionToInventoryCheck(null, { id: mirrorId }, admin)
  const ids = await lineIds(mirrorId)
  await M.confirmRequisitionInventoryCheck(
    null,
    {
      id: mirrorId,
      lineStockQtys: ids.map((lineId, i) =>
        i === 0 && stockQty > 0
          ? { lineId, qtyFromStock: stockQty, sourceLocationId: warehouseId, productId: factoryProductId }
          : { lineId, qtyFromStock: 0 },
      ),
    },
    admin,
  )
  if ((await statusOf(mirrorId)) === 'market_pricing') {
    await M.submitRequisitionMarketPricing(
      null,
      // only what is left to buy is priced: the stock-covered line already has the store price from its inventory check
      { id: mirrorId, linePrices: ids.slice(stockQty > 0 ? 1 : 0).map((lineId) => ({ lineId, marketPrice: 50, currencyCode: 'USD' })), side: 'PROCUREMENT' },
      admin,
    )
    await M.verifyRequisitionPrices(null, { id: mirrorId }, admin)
  }
  await M.confirmOrganizerCheck(null, { requisitionId: mirrorId }, admin)
  await M.approveRequisition(null, { id: mirrorId }, admin)
  if (stockQty > 0) {
    const issues = await pool.query<{ id: string }>(`SELECT id FROM project_material_issues WHERE requisition_id=$1 AND status='draft'`, [mirrorId])
    for (const row of issues.rows) await M.issueMaterialIssue(null, { id: row.id }, admin)
  }
}

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE organizer_id IN (SELECT id FROM users WHERE email LIKE $1) OR company_id=$2 AND notes LIKE 'Materials for factory job FJ%' AND organizer_id IN (SELECT id FROM users WHERE email LIKE $1)`
  const p = [`${EMAIL_PREFIX}%`, FACTORY]
  await pool.query(
    `DELETE FROM service_outbox WHERE payload->>'requisitionId' IN (SELECT id::text FROM requisitions WHERE organizer_id IN (SELECT id FROM users WHERE email LIKE $1))`,
    [`${EMAIL_PREFIX}%`],
  )
  const jobs = `SELECT id FROM factory_jobs WHERE requisition_id IN (${reqs})`
  const invs = `SELECT id FROM factory_job_invoices WHERE job_id IN (${jobs})`
  await pool.query(`UPDATE interco_transactions SET from_journal_entry_id=NULL, to_journal_entry_id=NULL WHERE factory_job_invoice_id IN (${invs})`, p)
  await pool.query(`DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE source_type='interco_transaction' AND source_id IN (SELECT id FROM interco_transactions WHERE factory_job_invoice_id IN (${invs})))`, p)
  await pool.query(`DELETE FROM journal_entries WHERE source_type='interco_transaction' AND source_id IN (SELECT id FROM interco_transactions WHERE factory_job_invoice_id IN (${invs}))`, p)
  await pool.query(`DELETE FROM interco_transactions WHERE factory_job_invoice_id IN (${invs})`, p)
  await pool.query(`DELETE FROM factory_job_invoice_lines WHERE invoice_id IN (${invs})`, p)
  await pool.query(`DELETE FROM factory_job_invoices WHERE job_id IN (${jobs})`, p)
  await pool.query(`DELETE FROM factory_job_stock_use WHERE job_id IN (SELECT id FROM factory_jobs WHERE requisition_id IN (${reqs}))`, p)
  await pool.query(`DELETE FROM stock_moves WHERE source_type='factory_job' AND product_id IN (SELECT id FROM products WHERE sku LIKE $1)`, [`${SKU_PREFIX}%`])
  await pool.query(`UPDATE requisitions SET factory_job_id=NULL WHERE factory_job_id IN (${jobs})`, p)
  await pool.query(`DELETE FROM factory_jobs WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM project_material_issue_lines WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}))`, p)
  await pool.query(`DELETE FROM project_material_issues WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM po_line_purchases WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}))`, p)
  // a Store Out's stock moves point at the lines they issued
  await pool.query(`DELETE FROM stock_moves WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}))`, p)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM requisitions WHERE id IN (${reqs})`, p)
  await pool.query(`DELETE FROM vendors WHERE name LIKE 'FJLTEST-VENDOR%'`)
  await pool.query(`DELETE FROM company_posting_accounts WHERE company_id IN ($1,$2) AND role IN ('interco_receivable','interco_payable')`, [FACTORY, REQUESTER])
  await pool.query(`DELETE FROM chart_of_accounts WHERE code LIKE '9961-%' AND company_id IN ($1,$2)`, [FACTORY, REQUESTER])
  await pool.query(`DELETE FROM stock_moves WHERE product_id IN (SELECT id FROM products WHERE sku LIKE $1)`, [`${SKU_PREFIX}%`])
  await pool.query(`DELETE FROM stock_balances WHERE product_id IN (SELECT id FROM products WHERE sku LIKE $1)`, [`${SKU_PREFIX}%`])
  await pool.query(`DELETE FROM stock_locations WHERE name LIKE 'FJLTEST%'`)
  await pool.query(`DELETE FROM products WHERE sku LIKE $1`, [`${SKU_PREFIX}%`])
  await pool.query(`DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE employee_number LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`, [
      userIds[who],
      COMPANY_OF[who],
      ROLE_OF[who],
    ])
  }
  await cleanup()
  // the test database holds more than one central-warehouse company; for this file the fixture factory is the only one
  otherCentralIds = (
    await pool.query<{ id: string }>(`UPDATE companies SET is_central_warehouse=false WHERE is_central_warehouse AND id<>$1 RETURNING id`, [FACTORY])
  ).rows.map((r) => r.id)
  await pool.query(`UPDATE companies SET is_central_warehouse=true WHERE id=$1`, [FACTORY])
  requesterProjectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Factory lifecycle test','approved',$3) RETURNING id`,
      [REQUESTER, `${CODE_PREFIX}REQ`, userIds.reqAdmin],
    )
  ).rows[0]!.id
  const product = async (company: string, tag: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,$2,'unit','general') RETURNING id`,
        [company, `${SKU_PREFIX}${tag}-${Date.now()}`],
      )
    ).rows[0]!.id
  factoryProductId = await product(FACTORY, 'F')
  requesterProductId = await product(REQUESTER, 'R')
  warehouseId = (
    await pool.query<{ id: string }>(
      `INSERT INTO stock_locations (company_id, name, type, is_active) VALUES ($1,'FJLTEST warehouse','warehouse',true) RETURNING id`,
      [FACTORY],
    )
  ).rows[0]!.id
  const vin = await pool.query<{ id: string }>(`SELECT id FROM stock_locations WHERE company_id=$1 AND type='virtual_in' AND is_active=true LIMIT 1`, [FACTORY])
  const virtualIn =
    vin.rows[0]?.id ??
    (
      await pool.query<{ id: string }>(
        `INSERT INTO stock_locations (company_id, name, type, is_active) VALUES ($1,'FJLTEST virtual in','virtual_in',true) RETURNING id`,
        [FACTORY],
      )
    ).rows[0]!.id
  await pool.query(
    `INSERT INTO stock_moves (company_id, product_id, from_location_id, to_location_id, moved_at, qty, unit_cost, total_cost, source_type, moved_by)
     VALUES ($1,$2,$3,$4,NOW(),500,5,2500,'po_receipt',$5)`,
    [FACTORY, factoryProductId, virtualIn, warehouseId, userIds.reqAdmin],
  )
  // factory finance sets the markup and issues; the requester's finance accepts or rejects (permission keys, not positions)
  await pool.query(`INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,'finance.ar.edit','edit') ON CONFLICT DO NOTHING`, [userIds.facFinance, FACTORY])
  await pool.query(`INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,'finance.ap.approve','approve') ON CONFLICT DO NOTHING`, [userIds.reqFinance, REQUESTER])
  vendorId = (await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`, [FACTORY, `FJLTEST-VENDOR-${Date.now()}`])).rows[0]!.id
  // the shelf's cost is in USD for this file, so stock and purchases bill in one currency and the IQD purchase stands alone
  await pool.query(`UPDATE stock_balances SET last_cost_currency='USD' WHERE product_id=$1 AND location_id=$2`, [factoryProductId, warehouseId])
  // a Store Out charges in the product's own cost currency (playbook #94)
  await pool.query(`UPDATE products SET cost_currency='USD', standard_cost=5 WHERE id=$1`, [factoryProductId])
  await givePosition('facManager', 'factory_job_manager')
  // the requester's own people work the steps before the approval (the factory takes the job over once it is approved)
  await givePosition('reqKeeper', 'store_keeper')
  await givePosition('reqProc', 'procurement_officer')
  await givePosition('reqVerifier', 'procurement_2nd')
  // a factory store keeper holds no part in a factory job's steps (negative tests)
  await givePosition('facKeeper', 'store_keeper')
  await addEmployee('facOutsider')
})

afterAll(async () => {
  await cleanup()
  for (const id of otherCentralIds) await pool.query(`UPDATE companies SET is_central_warehouse=true WHERE id=$1`, [id])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the requester approval creates the factory job', () => {
  it('makes a pending job numbered in the factory company, and leaves the requisition approved', async () => {
    const job = await approvedJob()
    expect(job.status).toBe('pending_approval')
    expect(job.job_number).toMatch(/^FJ-/)
    expect(await statusOf(job.requisition_id)).toBe('approved')
    const row = (
      await pool.query<{ requester_company_id: string; factory_company_id: string }>(`SELECT requester_company_id, factory_company_id FROM factory_jobs WHERE id=$1`, [job.id])
    ).rows[0]!
    expect(row.requester_company_id).toBe(REQUESTER)
    expect(row.factory_company_id).toBe(FACTORY)
  })

  it('tells the factory administrators and job managers, and nobody else', async () => {
    const job = await approvedJob()
    let rows: { payload: { userId: string } }[] = []
    let last = -1
    for (let i = 0; i < 40; i++) {
      rows = (
        await pool.query<{ payload: { userId: string } }>(
          `SELECT payload FROM service_outbox WHERE event_type='REQ_FACTORY_JOB_APPROVAL_REQUIRED' AND payload->>'requisitionId'=$1`,
          [job.requisition_id],
        )
      ).rows
      if (rows.length > 0 && rows.length === last) break
      last = rows.length
      await new Promise((r) => setTimeout(r, 100))
    }
    const told = rows.map((r) => r.payload.userId)
    expect(told).toContain(userIds.facManager)
    expect(told).toContain(userIds.facAdmin)
    expect(told).not.toContain(userIds.facKeeper)
    expect(told).not.toContain(userIds.organizer)
  })

  it('accepts the new position in the position table', async () => {
    const r = await pool.query(`SELECT 1 FROM po_position_assignments WHERE position='factory_job_manager' LIMIT 1`)
    expect(r.rows.length).toBeGreaterThan(0)
  })
})

describe('who sees a job', () => {
  it('lists it for the factory and not for the requester, and opens it read only for the requester', async () => {
    const job = await approvedJob()
    const list = (await Q.factoryJobs(null, {}, ctxFor('facOutsider') as never)) as Job[]
    expect(list.map((j) => j.id)).toContain(job.id)
    expect(list.find((j) => j.id === job.id)!.caller_can_manage).toBe(false)
    expect(((await Q.factoryJobs(null, {}, ctxFor('reqAdmin') as never)) as Job[]).map((j) => j.id)).not.toContain(job.id)
    const theirs = (await Q.factoryJob(null, { id: job.id }, ctxFor('reqAdmin') as never)) as Job
    expect(theirs.id).toBe(job.id)
    expect(theirs.caller_can_manage).toBe(false)
    const mine = await jobViaSchema(job.id, 'facManager')
    expect(mine.caller_can_manage).toBe(true)
    expect(mine.lines!.length).toBe(3)
    const stranger = ctxFor('facAdmin', '00000000-0000-0000-0000-000000000003', 'system_admin')
    expect(await Q.factoryJob(null, { id: job.id }, stranger as never)).toBeNull()
  })

  it('filters the list by status and finds the job of a requisition from either side', async () => {
    const job = await approvedJob()
    expect(((await Q.factoryJobs(null, { status: 'done' }, ctxFor('facAdmin') as never)) as Job[]).map((j) => j.id)).not.toContain(job.id)
    expect(((await Q.factoryJobs(null, { status: 'pending_approval' }, ctxFor('facAdmin') as never)) as Job[]).map((j) => j.id)).toContain(job.id)
    expect(((await Q.factoryJobForRequisition(null, { requisitionId: job.requisition_id }, ctxFor('organizer') as never)) as Job).id).toBe(job.id)
    expect(await Q.factoryJobForRequisition(null, { requisitionId: 'nope' }, ctxFor('organizer') as never)).toBeNull()
  })
})

describe('approving a job', () => {
  it('is refused for the requester, a factory employee with no position, a store keeper and a procurement officer', async () => {
    const job = await approvedJob()
    for (const who of ['reqAdmin', 'organizer', 'facOutsider', 'facKeeper', 'reqKeeper'] as Who[])
      await expect(M.approveFactoryJob(null, { id: job.id }, ctxFor(who) as never)).rejects.toThrow(/not found|Only a factory job manager/)
    expect(((await Q.factoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job).status).toBe('pending_approval')
  })

  it('does not count a job manager position scoped to one project of the factory', async () => {
    const job = await approvedJob()
    const proj = (
      await pool.query<{ id: string }>(
        `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Factory scoped','approved',$3) RETURNING id`,
        [FACTORY, `${CODE_PREFIX}FAC`, userIds.reqAdmin],
      )
    ).rows[0]!.id
    const empId = await addEmployee('facOutsider')
    await pool.query(
      `INSERT INTO po_position_assignments (company_id, employee_id, position, project_id, is_active, assigned_by) VALUES ($1,$2,'factory_job_manager',$3,true,$4)`,
      [FACTORY, empId, proj, userIds.reqAdmin],
    )
    await expect(M.approveFactoryJob(null, { id: job.id }, ctxFor('facOutsider') as never)).rejects.toThrow(/Only a factory job manager/)
    expect(((await Q.factoryJob(null, { id: job.id }, ctxFor('facOutsider') as never)) as Job).caller_can_manage).toBe(false)
  })

  it('lets a job manager approve, and makes NOTHING: the requester\'s lines are a description, not a requisition', async () => {
    const job = await approvedJob()
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facManager') as never)) as Job
    expect(approved.status).toBe('approved')
    // the requisition is still the requester's, still approved
    expect(await statusOf(job.requisition_id)).toBe('approved')
    // no factory requisition was made for it, and the retired link stays empty
    const made = await pool.query(`SELECT 1 FROM requisitions WHERE factory_job_id=$1 OR (company_id=$2 AND notes LIKE 'Materials for factory job%')`, [job.id, FACTORY])
    expect(made.rows.length).toBe(0)
    const row = (await pool.query<{ mirror_requisition_id: string | null }>(`SELECT mirror_requisition_id FROM factory_jobs WHERE id=$1`, [job.id])).rows[0]!
    expect(row.mirror_requisition_id).toBeNull()
    const viaSchema = await jobViaSchema(job.id, 'facAdmin')
    expect(viaSchema.requisitions).toEqual([])
    // the lines are still there to read
    expect(viaSchema.lines!.length).toBe(3)
    const log = await pool.query<{ notes: string }>(`SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='factory_approve'`, [job.requisition_id])
    expect(log.rows.map((r) => r.notes)).toEqual(['The factory accepted the job'])
    // nothing was reserved or issued on either side
    expect(Number((await balance()).qty_reserved)).toBe(0)
  })

  it('lets a factory administrator approve it too, even for one line', async () => {
    const job = await approvedJob({ oneLine: true })
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    expect(approved.status).toBe('approved')
    expect((await jobViaSchema(job.id, 'facAdmin')).requisitions).toEqual([])
  })

  it('cannot be approved twice', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    await expect(M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/already approved/)
  })

  it('tells the requester organizer', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    let rows: { payload: { userId: string } }[] = []
    let last = -1
    for (let i = 0; i < 40; i++) {
      rows = (
        await pool.query<{ payload: { userId: string } }>(
          `SELECT payload FROM service_outbox WHERE event_type='REQ_FACTORY_JOB_DECIDED' AND payload->>'requisitionId'=$1`,
          [job.requisition_id],
        )
      ).rows
      if (rows.length > 0 && rows.length === last) break
      last = rows.length
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(rows.map((r) => r.payload.userId)).toEqual([userIds.organizer])
  })
})

describe('returning a job', () => {
  it('needs a reason, and only a manager may', async () => {
    const job = await approvedJob()
    await expect(M.returnFactoryJob(null, { id: job.id, reason: '  ' }, ctxFor('facAdmin') as never)).rejects.toThrow(/reason/)
    await expect(M.returnFactoryJob(null, { id: job.id, reason: 'x'.repeat(1001) }, ctxFor('facAdmin') as never)).rejects.toThrow(/too long/)
    await expect(M.returnFactoryJob(null, { id: job.id, reason: 'no' }, ctxFor('reqAdmin') as never)).rejects.toThrow(/not found|Only a factory job manager/)
    await expect(M.returnFactoryJob(null, { id: job.id, reason: 'no' }, ctxFor('facKeeper') as never)).rejects.toThrow(/Only a factory job manager/)
    expect(await statusOf(job.requisition_id)).toBe('approved')
  })

  it('sends the requisition back to the requester as a draft with the reason, and lets the owner submit and approve it again', async () => {
    const job = await approvedJob()
    const returned = (await M.returnFactoryJob(null, { id: job.id, reason: 'We cannot build it in aluminium' }, ctxFor('facManager') as never)) as Job
    expect(returned.status).toBe('returned')
    expect(returned.returned_reason).toBe('We cannot build it in aluminium')
    expect(await statusOf(job.requisition_id)).toBe('draft')
    const log = (
      await pool.query<{ action: string; notes: string | null }>(`SELECT action, notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='factory_return'`, [job.requisition_id])
    ).rows
    expect(log.length).toBe(1)
    expect(log[0]!.notes).toContain('aluminium')
    // it is the requester's draft again: the owner submits it and approves it once more, which makes a new job
    await M.submitRequisitionFactoryJob(null, { id: job.requisition_id }, ctxFor('organizer') as never)
    expect(await statusOf(job.requisition_id)).toBe('pending_approval')
    await M.approveRequisition(null, { id: job.requisition_id }, ctxFor('organizer') as never)
    const again = (await Q.factoryJobForRequisition(null, { requisitionId: job.requisition_id }, ctxFor('facAdmin') as never)) as Job
    expect(again.id).not.toBe(job.id)
    expect(again.status).toBe('pending_approval')
    // the first job stays as history
    expect(((await Q.factoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job).status).toBe('returned')
  })

  it('cannot return a job the factory already accepted', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    await expect(M.returnFactoryJob(null, { id: job.id, reason: 'late' }, ctxFor('facAdmin') as never)).rejects.toThrow(/only be returned before/)
  })
})

describe('marking a job done', () => {
  it('is refused while no requisition has been raised for the job: there would be nothing to bill', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/Raise at least one requisition/)
    expect(await statusOf(job.requisition_id)).toBe('approved')
    const invoice = await pool.query(`SELECT 1 FROM factory_job_invoices WHERE job_id=$1`, [job.id])
    expect(invoice.rows.length).toBe(0)
  })

  it('is refused while a requisition raised for the job has not reached Sourcing, naming it', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const mirrorId = await raise(job)
    const number = (await pool.query<{ requisition_number: string }>(`SELECT requisition_number FROM requisitions WHERE id=$1`, [mirrorId])).rows[0]!.requisition_number
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(new RegExp(`${number} is still draft: finish the purchases`))
    expect(await statusOf(job.requisition_id)).toBe('approved')
  })

  it('is refused while ANY requisition of the job is unfinished, even when another one is at Sourcing', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const a = await raise(job, { oneLine: true })
    const b = await raise(job, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [a])
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/is still draft/)
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [b])
    expect(((await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job).status).toBe('done')
  })

  it('ignores a cancelled requisition, but not one that is still alive', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const live = await raise(job, { oneLine: true })
    const dropped = await raise(job, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='cancelled' WHERE id=$1`, [dropped])
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [live])
    expect(((await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job).status).toBe('done')
  })

  it('is refused when every requisition raised for the job was cancelled (nothing is left to bill)', async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const only = await raise(job, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='cancelled' WHERE id=$1`, [only])
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/Raise at least one requisition/)
  })

  it('is refused for a job that is not accepted, and for people who may not', async () => {
    const job = await approvedJob()
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/only an accepted job/)
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    for (const who of ['reqAdmin', 'organizer', 'facKeeper', 'facOutsider'] as Who[])
      await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor(who) as never)).rejects.toThrow(/not found|Only a factory job manager/)
  })

  it('bills the stock its own Store Out issued, at that cost, and completes the requisition', async () => {
    const job = await approvedJob()
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    const mirrorId = await raise(job)
    const before = await balance()
    await factoryRunsRequisition(mirrorId, 2)
    // the Store Out took the stock off the shelf (the factory's own ordinary flow), not the job
    const afterStoreOut = await balance()
    expect(Number(afterStoreOut.qty_on_hand)).toBe(Number(before.qty_on_hand) - 2)
    // the factory's purchases are done: its requisition reached Sourcing
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [mirrorId])
    const done = (await M.completeFactoryJob(null, { id: job.id }, ctxFor('facManager') as never)) as Job
    expect(done.status).toBe('done')
    expect(await statusOf(job.requisition_id)).toBe('completed')
    // completing took nothing more off the shelf
    expect(Number((await balance()).qty_on_hand)).toBe(Number(afterStoreOut.qty_on_hand))
    const viaSchema = await jobViaSchema(job.id, 'facAdmin')
    expect(viaSchema.stock_use!.length).toBe(1)
    expect(Number(viaSchema.stock_use![0]!.qty)).toBe(2)
    expect(Number(viaSchema.stock_use![0]!.unit_cost)).toBe(5)
    expect(viaSchema.stock_use![0]!.currency_code).toBe('USD')
    // no stock move of the job's own: the Store Out already moved the stock
    const moves = await pool.query(`SELECT 1 FROM stock_moves WHERE source_id=$1 AND source_type='factory_job'`, [job.id])
    expect(moves.rows.length).toBe(0)
    // a second completion is refused
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/only an accepted job/)
  })

  it('refuses, writing nothing, while a stock line still waits for its Store Out to be confirmed', async () => {
    const job = await approvedJob()
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    const mirrorId = await raise(job)
    const admin = ctxFor('facAdmin') as never
    // everything but the last step of the factory's pipeline: the Store Out exists as a draft
    await M.submitRequisitionToInventoryCheck(null, { id: mirrorId }, admin)
    const ids = await lineIds(mirrorId)
    await M.confirmRequisitionInventoryCheck(
      null,
      {
        id: mirrorId,
        lineStockQtys: ids.map((lineId, i) =>
          i === 0 ? { lineId, qtyFromStock: 2, sourceLocationId: warehouseId, productId: factoryProductId } : { lineId, qtyFromStock: 0 },
        ),
      },
      admin,
    )
    await M.submitRequisitionMarketPricing(
      null,
      { id: mirrorId, linePrices: ids.slice(1).map((lineId) => ({ lineId, marketPrice: 50, currencyCode: 'USD' })), side: 'PROCUREMENT' },
      admin,
    )
    await M.verifyRequisitionPrices(null, { id: mirrorId }, admin)
    await M.confirmOrganizerCheck(null, { requisitionId: mirrorId }, admin)
    await M.approveRequisition(null, { id: mirrorId }, admin)
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [mirrorId])
    await expect(M.completeFactoryJob(null, { id: job.id }, admin)).rejects.toThrow(/Confirm the Store Out for Steel plate/)
    expect(await statusOf(job.requisition_id)).toBe('approved')
    expect(((await Q.factoryJob(null, { id: job.id }, admin)) as Job).status).toBe('approved')
    const written = await pool.query(`SELECT 1 FROM factory_job_stock_use WHERE job_id=$1`, [job.id])
    expect(written.rows.length).toBe(0)
    const invoice = await pool.query(`SELECT 1 FROM factory_job_invoices WHERE job_id=$1`, [job.id])
    expect(invoice.rows.length).toBe(0)
    // confirming the Store Out lets it through
    const issues = await pool.query<{ id: string }>(`SELECT id FROM project_material_issues WHERE requisition_id=$1 AND status='draft'`, [mirrorId])
    for (const row of issues.rows) await M.issueMaterialIssue(null, { id: row.id }, admin)
    expect(((await M.completeFactoryJob(null, { id: job.id }, admin)) as Job).status).toBe('done')
  })

  it('completes a job whose lines are all bought, with no stock to bill', async () => {
    const job = await approvedJob()
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    const mirrorId = await raise(job)
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [mirrorId])
    const done = (await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    expect(done.status).toBe('done')
    const uses = await pool.query(`SELECT 1 FROM factory_job_stock_use WHERE job_id=$1`, [job.id])
    expect(uses.rows.length).toBe(0)
  })
})

describe('raising requisitions for a job (playbook #212)', () => {
  const countRequisitions = async () => Number((await pool.query(`SELECT count(*) AS n FROM requisitions WHERE company_id=$1`, [FACTORY])).rows[0].n)
  const acceptedJob = async () => {
    const job = await approvedJob()
    await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    return job
  }

  it('makes a General Stock requisition of the factory, tied to the job, listed on the job for the factory only', async () => {
    const job = await acceptedJob()
    const id = await raise(job)
    const row = (await pool.query<{ company_id: string; purpose: string; status: string; factory_job_id: string; fulfilling_company_id: string | null }>(
      `SELECT company_id, purpose, status, factory_job_id, fulfilling_company_id FROM requisitions WHERE id=$1`, [id])).rows[0]!
    expect(row).toMatchObject({ company_id: FACTORY, purpose: 'stock', status: 'draft', factory_job_id: job.id, fulfilling_company_id: null })
    const mine = await jobViaSchema(job.id, 'facAdmin')
    expect(mine.requisitions!.map((r) => r.id)).toEqual([id])
    expect(mine.requisitions![0]).toMatchObject({ status: 'draft', line_count: 3 })
    // the factory's buying is its own business: the requester sees the job but not the requisitions
    expect((await jobViaSchema(job.id, 'reqAdmin')).requisitions).toEqual([])
    // and the requisition says which job it was raised for, through the schema
    const res = await server.executeOperation(
      { query: `query($id: ID!) { requisition(id: $id) { factory_job { id job_number status } } }`, variables: { id } },
      { contextValue: ctxFor('facAdmin') },
    )
    if (res.body.kind !== 'single') throw new Error('unexpected')
    expect(res.body.singleResult.errors).toBeUndefined()
    expect((res.body.singleResult.data as { requisition: { factory_job: { job_number: string; status: string } } }).requisition.factory_job).toMatchObject({ job_number: job.job_number, status: 'approved' })
  })

  it('any number of them, and an ordinary requisition has no job', async () => {
    const job = await acceptedJob()
    const a = await raise(job, { oneLine: true })
    const b = await raise(job, { oneLine: true })
    expect((await jobViaSchema(job.id, 'facAdmin')).requisitions!.map((r) => r.id).sort()).toEqual([a, b].sort())
    const plain = (await M.createRequisition(null, { input: { purpose: 'stock', reason: 'Plain', lines: [{ description: 'x', qty: 1, unit_price: 0, uom: 'pc' }] } }, ctxFor('facAdmin') as never)) as { id: string }
    expect((await pool.query(`SELECT factory_job_id FROM requisitions WHERE id=$1`, [plain.id])).rows[0].factory_job_id).toBeNull()
  })

  it('is refused for a job that is not accepted (waiting, returned or done), writing nothing', async () => {
    const waiting = await approvedJob()
    const returned = await approvedJob()
    await M.returnFactoryJob(null, { id: returned.id, reason: 'no' }, ctxFor('facAdmin') as never)
    const done = await acceptedJob()
    const d = await raise(done, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [d])
    await M.completeFactoryJob(null, { id: done.id }, ctxFor('facAdmin') as never)
    const before = await countRequisitions()
    await expect(raise(waiting)).rejects.toThrow(/waiting for approval: requisitions can be raised only for an accepted job/)
    await expect(raise(returned)).rejects.toThrow(/is returned: requisitions can be raised only for an accepted job/)
    await expect(raise(done)).rejects.toThrow(/is done: requisitions can be raised only for an accepted job/)
    expect(await countRequisitions()).toBe(before)
  })

  it('is General Stock only', async () => {
    const job = await acceptedJob()
    const before = await countRequisitions()
    await expect(
      M.createRequisition(null, { input: { purpose: 'direct_supply', factory_job_id: job.id, project_id: requesterProjectId, lines: [{ description: 'x', qty: 1, unit_price: 1, uom: 'pc', requested_currency_code: 'USD' }] } }, ctxFor('facAdmin') as never),
    ).rejects.toThrow(/must be General Stock/)
    expect(await countRequisitions()).toBe(before)
    // and the database says the same, whatever writes the row
    const id = await raise(job, { oneLine: true })
    await expect(pool.query(`UPDATE requisitions SET purpose='project' WHERE id=$1`, [id])).rejects.toThrow(/requisitions_factory_job_link_check/)
  })

  it('only the factory can raise one: the requester, another company and a bad id read as "not found"', async () => {
    const job = await acceptedJob()
    const before = await countRequisitions()
    const asRequester = ctxFor('reqAdmin') as never
    await expect(M.createRequisition(null, { input: { purpose: 'stock', reason: 'x', factory_job_id: job.id, lines: [{ description: 'x', qty: 1, unit_price: 0, uom: 'pc' }] } }, asRequester)).rejects.toThrow(/Factory job not found/)
    const other = ctxFor('facAdmin', '00000000-0000-0000-0000-000000000003', 'system_admin') as never
    await expect(M.createRequisition(null, { input: { purpose: 'stock', reason: 'x', factory_job_id: job.id, lines: [{ description: 'x', qty: 1, unit_price: 0, uom: 'pc' }] } }, other)).rejects.toThrow(/Factory job not found/)
    for (const bad of ['not-a-uuid', '00000000-0000-0000-0000-00000000dead'])
      await expect(M.createRequisition(null, { input: { purpose: 'stock', reason: 'x', factory_job_id: bad, lines: [{ description: 'x', qty: 1, unit_price: 0, uom: 'pc' }] } }, ctxFor('facAdmin') as never)).rejects.toThrow(/Factory job not found/)
    expect(await countRequisitions()).toBe(before)
  })

  it('a job marked done at the same moment wins: the requisition being raised is refused, not left unbilled', async () => {
    const job = await acceptedJob()
    const first = await raise(job, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [first])
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`SELECT 1 FROM factory_jobs WHERE id=$1 FOR UPDATE`, [job.id])
      // starts raising a requisition: it passes the first check (the job is still accepted) and then waits for the row lock
      const racing = raise(job, { oneLine: true }).then(
        () => 'raised',
        (e: Error) => e.message,
      )
      for (let i = 0; i < 60; i++) {
        const waiting = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query ILIKE '%FROM factory_jobs WHERE id=%FOR SHARE%'`)
        if (waiting.rows.length > 0) break
        await new Promise((r) => setTimeout(r, 50))
      }
      await holder.query(`UPDATE factory_jobs SET status='done' WHERE id=$1`, [job.id])
      await holder.query('COMMIT')
      expect(await racing).toMatch(/is done: requisitions can be raised only for an accepted job/)
    } finally {
      holder.release()
    }
    expect((await jobViaSchema(job.id, 'facAdmin')).requisitions!.length).toBe(1)
  })

  it('bills every requisition raised for the job: stock from each one\'s Store Outs and purchases from all of them', async () => {
    const job = await acceptedJob()
    // requisition A: 2 units from the shelf (confirmed Store Out) and three purchases; requisition B: one purchase of 60 USD
    const a = await raise(job)
    await factoryRunsRequisition(a, 2)
    const ids = await lineIds(a)
    const buy = (lineId: string, qty: number, price: number, currency: string) =>
      pool.query(`INSERT INTO po_line_purchases (po_line_id, vendor_id, currency_code, qty, actual_unit_price) VALUES ($1,$2,$3,$4,$5)`, [lineId, vendorId, currency, qty, price])
    await buy(ids[0]!, 2, 40, 'USD')
    await buy(ids[1]!, 3, 50, 'USD')
    // requisition B: one unit from the shelf, through its own confirmed Store Out; requisition C: one purchase of 60 USD
    const b = await raise(job, { oneLine: true })
    await factoryRunsRequisition(b, 1)
    const c = await raise(job, { oneLine: true })
    await buy((await lineIds(c))[0]!, 1, 60, 'USD')
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id = ANY($1::uuid[])`, [[a, b, c]])
    await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const inv = (await invoiceOf(job.id, 'facAdmin'))!
    // the stock of BOTH requisitions that took some: 2 units from A and 1 from B
    expect(inv.lines.filter((l) => l.kind === 'stock').map((l) => Number(l.qty)).sort()).toEqual([1, 2])
    expect(inv.lines.filter((l) => l.kind === 'purchase').map((l) => Number(l.cost_amount)).sort((x, y) => x - y)).toEqual([60, 80, 150])
    // stock 2 x 5 + 1 x 5 = 15, purchases 80 + 150 + 60
    expect(Number(totalOf(inv, 'USD')!.cost)).toBe(305)
  })

  it('is refused while a stock line of ANY requisition of the job still waits for its Store Out', async () => {
    const job = await acceptedJob()
    const a = await raise(job, { oneLine: true })
    const b = await raise(job, { oneLine: true })
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id = ANY($1::uuid[])`, [[a, b]])
    // the second requisition says one unit comes from the shelf, but no Store Out was confirmed for it
    await pool.query(`UPDATE po_lines SET qty_from_stock=1 WHERE id=$1`, [(await lineIds(b))[0]])
    await expect(M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)).rejects.toThrow(/Confirm the Store Out for Steel plate/)
    expect(((await Q.factoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job).status).toBe('approved')
  })

  it('a cancelled requisition\'s purchases are not billed', async () => {
    const job = await acceptedJob()
    const live = await raise(job, { oneLine: true })
    const dropped = await raise(job, { oneLine: true })
    const buy = (reqId: string, price: number) =>
      lineIds(reqId).then((l) => pool.query(`INSERT INTO po_line_purchases (po_line_id, vendor_id, currency_code, qty, actual_unit_price) VALUES ($1,$2,'USD',1,$3)`, [l[0], vendorId, price]))
    await buy(live, 10)
    await buy(dropped, 999)
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [live])
    await pool.query(`UPDATE requisitions SET status='cancelled' WHERE id=$1`, [dropped])
    await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const inv = (await invoiceOf(job.id, 'facAdmin'))!
    expect(inv.lines.map((l) => Number(l.cost_amount))).toEqual([10])
  })
})

// ── slice 4: the invoice to the requester ──────────────────────────────────────────────────────────────────────────────
interface InvoiceData {
  id: string
  invoice_number: string
  status: string
  markup_pct: string | null
  markup_mode: string
  markup_set: boolean
  rejected_reason: string | null
  caller_can_edit: boolean
  caller_can_decide: boolean
  lines: { kind: string; description: string | null; qty: string; unit_cost: string | null; cost_amount: string; currency_code: string }[]
  totals: { currency_code: string; cost: string; markup: string; total: string; markup_pct: string | null; set_total: string | null }[]
  transactions: { id: string; reference: string | null; currency_code: string; amount: string; status: string }[]
}
const invoiceOf = (jobId: string, who: Who) => Q.factoryJobInvoice(null, { jobId }, ctxFor(who) as never) as Promise<InvoiceData | null>
const totalOf = (inv: InvoiceData, cur: string) => inv.totals.find((x) => x.currency_code === cur)

/** A job the factory finished: its stock used (2 x 5 USD), and purchases of 76 USD (discounted), 149.99 USD (a typed total) and 1000 IQD. */
async function doneJob(): Promise<{ job: Job; mirrorId: string; invoice: InvoiceData }> {
  const job = await approvedJob()
  const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
  const mirrorId = await raise(job)
  await factoryRunsRequisition(mirrorId, 2)
  const ids = await lineIds(mirrorId)
  const buy = (lineId: string, qty: number, price: number, currency: string, extra = '', extraVal: number | null = null) =>
    pool.query(
      `INSERT INTO po_line_purchases (po_line_id, vendor_id, currency_code, qty, actual_unit_price${extra ? ', ' + extra : ''}) VALUES ($1,$2,$3,$4,$5${extra ? ',$6' : ''})`,
      extra ? [lineId, vendorId, currency, qty, price, extraVal] : [lineId, vendorId, currency, qty, price],
    )
  await buy(ids[0]!, 2, 40, 'USD', 'discounted_unit_price', 38)
  await buy(ids[1]!, 3, 50, 'USD', 'line_total', 149.99)
  await buy(ids[2]!, 1, 1000, 'IQD')
  await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [mirrorId])
  await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
  const invoice = (await invoiceOf(job.id, 'facAdmin'))!
  return { job, mirrorId, invoice }
}
const setMarkup = (id: string, pct: string, who: Who = 'facFinance') => M.setFactoryJobInvoiceMarkup(null, { id, markupPct: pct }, ctxFor(who) as never) as Promise<InvoiceData>
const issue = (id: string, who: Who = 'facFinance') => M.issueFactoryJobInvoice(null, { id }, ctxFor(who) as never) as Promise<InvoiceData>
const accept = (id: string, who: Who = 'reqFinance') => M.acceptFactoryJobInvoice(null, { id }, ctxFor(who) as never) as Promise<InvoiceData>
const rejectInv = (id: string, reason: string, who: Who = 'reqFinance') => M.rejectFactoryJobInvoice(null, { id, reason }, ctxFor(who) as never) as Promise<InvoiceData>

describe('the draft invoice made when a job is done', () => {
  it('bills the stock at the shelf cost and every purchase at what was paid, each in its own currency', async () => {
    const { invoice } = await doneJob()
    expect(invoice.status).toBe('draft')
    expect(invoice.invoice_number).toMatch(/^FJI-/)
    expect(invoice.markup_pct).toBeNull()
    expect(invoice.lines.length).toBe(4)
    const stock = invoice.lines.filter((l) => l.kind === 'stock')
    expect(stock.length).toBe(1)
    expect(Number(stock[0]!.qty)).toBe(2)
    expect(Number(stock[0]!.cost_amount)).toBe(10)
    expect(stock[0]!.currency_code).toBe('USD')
    const amounts = invoice.lines.filter((l) => l.kind === 'purchase').map((l) => Number(l.cost_amount)).sort((a, b) => a - b)
    // 2 x 38 (the price after the discount), the typed total 149.99 and 1000 IQD
    expect(amounts).toEqual([76, 149.99, 1000])
    // no markup yet: the totals are the cost alone, per currency, never added across
    expect(Number(totalOf(invoice, 'USD')!.cost)).toBe(235.99)
    expect(Number(totalOf(invoice, 'USD')!.markup)).toBe(0)
    expect(Number(totalOf(invoice, 'IQD')!.total)).toBe(1000)
    expect(invoice.totals.length).toBe(2)
  })

  it('is the factory\'s working copy: the requester does not see it while it is a draft', async () => {
    const { job, invoice } = await doneJob()
    expect(await invoiceOf(job.id, 'reqFinance')).toBeNull()
    expect(await invoiceOf(job.id, 'reqAdmin')).toBeNull()
    const seen = await invoiceOf(job.id, 'facOutsider')
    expect(seen?.id).toBe(invoice.id)
    expect(seen?.caller_can_edit).toBe(false)
    expect((await invoiceOf(job.id, 'facFinance'))!.caller_can_edit).toBe(true)
    const stranger = ctxFor('facAdmin', '00000000-0000-0000-0000-000000000003', 'system_admin')
    expect(await Q.factoryJobInvoice(null, { jobId: job.id }, stranger as never)).toBeNull()
    // through the schema, the nested invoice on the job follows the same rule
    const gql = async (who: Who) => {
      const res = await server.executeOperation(
        { query: `query($id: ID!) { factoryJob(id: $id) { invoice { id status lines { kind } totals { currency_code } } } }`, variables: { id: job.id } },
        { contextValue: ctxFor(who) },
      )
      if (res.body.kind !== 'single') throw new Error('unexpected')
      expect(res.body.singleResult.errors).toBeUndefined()
      return (res.body.singleResult.data as { factoryJob: { invoice: { id: string; lines: unknown[] } | null } }).factoryJob.invoice
    }
    expect((await gql('facAdmin'))?.id).toBe(invoice.id)
    expect((await gql('facAdmin'))?.lines.length).toBe(4)
    expect(await gql('reqAdmin')).toBeNull()
  })

  it('is made once, whatever the job bills, and a job with nothing to bill gets an empty draft that cannot be issued', async () => {
    const job = await approvedJob({ oneLine: true })
    const approved = (await M.approveFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)) as Job
    const mirrorId = await raise(job, { oneLine: true })
    // one line, all of it from the factory's stock: nothing is bought
    await factoryRunsRequisition(mirrorId, 1)
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1 AND status <> 'sourcing'`, [mirrorId])
    await M.completeFactoryJob(null, { id: job.id }, ctxFor('facAdmin') as never)
    const inv = (await invoiceOf(job.id, 'facAdmin'))!
    expect(inv.lines.length).toBe(1)
    await pool.query(`DELETE FROM factory_job_invoice_lines WHERE invoice_id=$1`, [inv.id])
    await setMarkup(inv.id, '5')
    await expect(issue(inv.id)).rejects.toThrow(/nothing to issue/)
  })
})

describe('the markup', () => {
  it('is set by factory finance only, as a percentage of 0 to 100, and worked out per currency', async () => {
    const { invoice } = await doneJob()
    for (const who of ['reqFinance', 'reqAdmin', 'facOutsider', 'facManager'] as Who[])
      await expect(setMarkup(invoice.id, '10', who)).rejects.toThrow(/finance team|not found/)
    for (const bad of ['', 'abc', '-1', '100.1', '10.12345', '1e2', ' ']) await expect(setMarkup(invoice.id, bad)).rejects.toThrow(/percentage from 0 to 100/)
    const set = await setMarkup(invoice.id, '10')
    expect(Number(set.markup_pct)).toBe(10)
    expect(Number(totalOf(set, 'USD')!.markup)).toBe(23.599)
    expect(Number(totalOf(set, 'USD')!.total)).toBe(259.589)
    expect(Number(totalOf(set, 'IQD')!.markup)).toBe(100)
    expect(Number(totalOf(set, 'IQD')!.total)).toBe(1100)
    // 0 is an answer ("no markup"), and a factory administrator may set it too
    const zero = await setMarkup(invoice.id, '0', 'facAdmin')
    expect(Number(zero.markup_pct)).toBe(0)
    expect(Number(totalOf(zero, 'IQD')!.total)).toBe(1000)
  })

  it('cannot be changed once the invoice is issued', async () => {
    const { invoice } = await doneJob()
    await setMarkup(invoice.id, '10')
    await issue(invoice.id)
    await expect(setMarkup(invoice.id, '20')).rejects.toThrow(/Only a draft invoice/)
  })
})

describe('a final total per currency instead of a percentage (playbook #181)', () => {
  const setTotals = (id: string, totals: { currencyCode: string; total: string }[], who: Who = 'facFinance') =>
    M.setFactoryJobInvoiceTotals(null, { id, totals }, ctxFor(who) as never) as Promise<InvoiceData>
  const rowsOf = async (id: string) => (await pool.query(`SELECT currency_code, total_amount FROM factory_job_invoice_set_totals WHERE invoice_id=$1 ORDER BY currency_code`, [id])).rows
  const modeOf = async (id: string) => (await pool.query<{ markup_mode: string; markup_pct: string | null }>(`SELECT markup_mode, markup_pct FROM factory_job_invoices WHERE id=$1`, [id])).rows[0]!

  it('makes the typed total the amount billed and the markup the difference, per currency, and reads back as set', async () => {
    const { invoice } = await doneJob()
    expect(invoice.markup_set).toBe(false)
    expect(invoice.markup_mode).toBe('percent')
    const set = await setTotals(invoice.id, [
      { currencyCode: 'USD', total: '300' },
      { currencyCode: 'iqd', total: '1000' },
    ])
    expect(set.markup_mode).toBe('total')
    expect(set.markup_set).toBe(true)
    expect(set.markup_pct).toBeNull()
    expect(Number(totalOf(set, 'USD')!.total)).toBe(300)
    expect(Number(totalOf(set, 'USD')!.markup)).toBe(64.01)
    expect(Number(totalOf(set, 'USD')!.set_total)).toBe(300)
    // the effective percentage of the cost, worked out on the server: 64.01 / 235.99
    expect(Number(totalOf(set, 'USD')!.markup_pct)).toBe(27.1240)
    // a total equal to the cost is allowed: no markup on that currency
    expect(Number(totalOf(set, 'IQD')!.markup)).toBe(0)
    expect(Number(totalOf(set, 'IQD')!.total)).toBe(1000)
    expect((await rowsOf(invoice.id)).length).toBe(2)
  })

  it('refuses a total below its cost, a missing or unknown currency, a repeat and a bad number, leaving nothing changed', async () => {
    const { invoice } = await doneJob()
    const ok = [{ currencyCode: 'USD', total: '300' }, { currencyCode: 'IQD', total: '1000' }]
    await expect(setTotals(invoice.id, [{ currencyCode: 'USD', total: '235.9899' }, ok[1]!])).rejects.toThrow(/total for USD cannot be below its cost of 235.99/)
    await expect(setTotals(invoice.id, [ok[0]!])).rejects.toThrow(/Type the total for IQD too/)
    await expect(setTotals(invoice.id, [...ok, { currencyCode: 'EUR', total: '5' }])).rejects.toThrow(/nothing in EUR/)
    await expect(setTotals(invoice.id, [ok[0]!, ok[0]!, ok[1]!])).rejects.toThrow(/given twice/)
    for (const bad of ['', 'abc', '-5', '1e3', '10.12345']) await expect(setTotals(invoice.id, [{ currencyCode: 'USD', total: bad }, ok[1]!])).rejects.toThrow(/at most four decimals/)
    await expect(setTotals(invoice.id, [{ currencyCode: 'US', total: '300' }, ok[1]!])).rejects.toThrow(/three-letter currency/)
    expect(await rowsOf(invoice.id)).toEqual([])
    expect((await modeOf(invoice.id)).markup_mode).toBe('percent')
  })

  it('is for factory finance only, and only while the invoice is a draft', async () => {
    const { invoice } = await doneJob()
    const ok = [{ currencyCode: 'USD', total: '300' }, { currencyCode: 'IQD', total: '1000' }]
    for (const who of ['reqFinance', 'reqAdmin', 'facOutsider', 'facManager'] as Who[]) await expect(setTotals(invoice.id, ok, who)).rejects.toThrow(/finance team|not found/)
    expect(await rowsOf(invoice.id)).toEqual([])
    await setTotals(invoice.id, ok, 'facAdmin')
    await issue(invoice.id)
    await expect(setTotals(invoice.id, ok)).rejects.toThrow(/Only a draft invoice/)
  })

  it('replaces a percentage, and a percentage replaces the totals again', async () => {
    const { invoice } = await doneJob()
    await setMarkup(invoice.id, '10')
    const toTotal = await setTotals(invoice.id, [{ currencyCode: 'USD', total: '250' }, { currencyCode: 'IQD', total: '1200' }])
    expect(toTotal.markup_pct).toBeNull()
    expect(Number(totalOf(toTotal, 'IQD')!.total)).toBe(1200)
    const back = await setMarkup(invoice.id, '5')
    expect(back.markup_mode).toBe('percent')
    expect(Number(back.markup_pct)).toBe(5)
    expect(Number(totalOf(back, 'IQD')!.total)).toBe(1050)
    expect(Number(totalOf(back, 'USD')!.set_total ?? 0)).toBe(0)
    expect(await rowsOf(invoice.id)).toEqual([])
  })

  it('can be issued once every currency has a total, and accepting bills exactly the typed totals', async () => {
    const { invoice } = await doneJob()
    await expect(issue(invoice.id)).rejects.toThrow(/Set the markup first/)
    await setTotals(invoice.id, [{ currencyCode: 'USD', total: '300.5' }, { currencyCode: 'IQD', total: '1500' }])
    // a total typed for every currency counts as the markup being set, even though no percentage exists
    const issued = await issue(invoice.id)
    expect(issued.status).toBe('issued')
    const accepted = await accept(invoice.id)
    const rows = (await pool.query<{ currency_code: string; amount: string }>(`SELECT currency_code, amount FROM interco_transactions WHERE factory_job_invoice_id=$1 ORDER BY currency_code`, [invoice.id])).rows
    expect(rows.map((r) => [r.currency_code, Number(r.amount)])).toEqual([['IQD', 1500], ['USD', 300.5]])
    // the amount accepted is the amount the invoice page showed
    expect(accepted.totals.map((x) => [x.currency_code, Number(x.total)])).toEqual([['IQD', 1500], ['USD', 300.5]])
  })

  it('leaves a currency with no total typed at its cost, so the invoice is not ready to issue', async () => {
    const { invoice } = await doneJob()
    await setTotals(invoice.id, [{ currencyCode: 'USD', total: '300' }, { currencyCode: 'IQD', total: '1000' }])
    // a currency added to the invoice afterwards has no typed total: not ready, and it reads at its cost
    await pool.query(`INSERT INTO factory_job_invoice_lines (invoice_id, kind, description, qty, cost_amount, currency_code) VALUES ($1,'purchase','Late item',1,50,'EUR')`, [invoice.id])
    const now = (await invoiceOf((await pool.query<{ job_id: string }>(`SELECT job_id FROM factory_job_invoices WHERE id=$1`, [invoice.id])).rows[0]!.job_id, 'facFinance'))!
    expect(now.markup_set).toBe(false)
    expect(Number(totalOf(now, 'EUR')!.total)).toBe(50)
    await expect(issue(invoice.id)).rejects.toThrow(/Set the markup first/)
  })
})

describe('issuing, rejecting and accepting', () => {
  it('cannot be issued without a markup, nor by anyone but factory finance', async () => {
    const { invoice } = await doneJob()
    await expect(issue(invoice.id)).rejects.toThrow(/Set the markup first/)
    await setMarkup(invoice.id, '10')
    for (const who of ['reqFinance', 'facOutsider', 'facManager'] as Who[]) await expect(issue(invoice.id, who)).rejects.toThrow(/finance team|not found/)
    const issued = await issue(invoice.id)
    expect(issued.status).toBe('issued')
    await expect(issue(invoice.id)).rejects.toThrow(/Only a draft invoice can be issued/)
  })

  it('shows the issued invoice to the requester, who alone may decide it, and tells them', async () => {
    const { job, invoice } = await doneJob()
    await setMarkup(invoice.id, '10')
    await issue(invoice.id)
    const theirs = (await invoiceOf(job.id, 'reqFinance'))!
    expect(theirs.status).toBe('issued')
    expect(theirs.caller_can_decide).toBe(true)
    expect(theirs.caller_can_edit).toBe(false)
    expect((await invoiceOf(job.id, 'reqAdmin'))!.caller_can_decide).toBe(true)
    // the factory's own people cannot decide it
    expect((await invoiceOf(job.id, 'facFinance'))!.caller_can_decide).toBe(false)
    expect((await invoiceOf(job.id, 'organizer'))!.caller_can_decide).toBe(false)
    let rows: { payload: { userId: string } }[] = []
    let last = -1
    for (let i = 0; i < 40; i++) {
      rows = (await pool.query<{ payload: { userId: string } }>(`SELECT payload FROM service_outbox WHERE event_type='REQ_FACTORY_INVOICE_ISSUED' AND payload->>'requisitionId'=$1`, [job.requisition_id])).rows
      if (rows.length > 0 && rows.length === last) break
      last = rows.length
      await new Promise((r) => setTimeout(r, 100))
    }
    const told = rows.map((r) => r.payload.userId)
    expect(told).toContain(userIds.organizer)
    expect(told).toContain(userIds.reqAdmin)
    expect(told).not.toContain(userIds.facAdmin)
  })

  it('goes back to the factory as a draft when the requester rejects it, with the reason, and can be issued again', async () => {
    const { job, invoice } = await doneJob()
    await setMarkup(invoice.id, '10')
    await issue(invoice.id)
    await expect(rejectInv(invoice.id, '   ')).rejects.toThrow(/reason/)
    await expect(rejectInv(invoice.id, 'x'.repeat(1001))).rejects.toThrow(/too long/)
    for (const who of ['facFinance', 'facAdmin', 'organizer'] as Who[]) await expect(rejectInv(invoice.id, 'no', who)).rejects.toThrow(/finance team|not found/)
    await rejectInv(invoice.id, 'The paint was not part of the order')
    const back = (await invoiceOf(job.id, 'facFinance'))!
    expect(back.status).toBe('draft')
    expect(back.rejected_reason).toBe('The paint was not part of the order')
    // the requester no longer sees the draft
    expect(await invoiceOf(job.id, 'reqFinance')).toBeNull()
    await setMarkup(invoice.id, '5')
    const again = await issue(invoice.id)
    expect(again.status).toBe('issued')
    expect(again.rejected_reason).toBeNull()
    await expect(rejectInv(invoice.id, 'again', 'reqFinance')).resolves.toBeTruthy()
    await expect(rejectInv(invoice.id, 'twice')).rejects.toThrow(/not found|Only an issued/)
  })

  it('makes one inter-company transaction per currency when accepted, tagged to the project, both approvals given', async () => {
    const { job, invoice } = await doneJob()
    await expect(accept(invoice.id)).rejects.toThrow(/not found/)
    await setMarkup(invoice.id, '10')
    await expect(accept(invoice.id)).rejects.toThrow(/not found/)
    await issue(invoice.id)
    for (const who of ['facFinance', 'facAdmin', 'organizer', 'reqKeeperNoPerm' as Who]) {
      if (who === ('reqKeeperNoPerm' as Who)) continue
      await expect(accept(invoice.id, who)).rejects.toThrow(/finance team|not found/)
    }
    const accepted = await accept(invoice.id)
    expect(accepted.status).toBe('accepted')
    expect(accepted.transactions.length).toBe(2)
    const rows = (
      await pool.query<{ from_company_id: string; to_company_id: string; transaction_type: string; amount: string; currency_code: string; status: string; project_id: string; factory_job_invoice_id: string; from_company_approved_by: string | null; to_company_approved_by: string | null; reference: string }>(
        `SELECT * FROM interco_transactions WHERE factory_job_invoice_id=$1 ORDER BY currency_code`,
        [invoice.id],
      )
    ).rows
    expect(rows.map((r) => r.currency_code)).toEqual(['IQD', 'USD'])
    expect(rows.map((r) => Number(r.amount))).toEqual([1100, 259.589])
    for (const r of rows) {
      expect(r.from_company_id).toBe(FACTORY)
      expect(r.to_company_id).toBe(REQUESTER)
      expect(r.transaction_type).toBe('service_charge')
      expect(r.status).toBe('pending')
      expect(r.project_id).toBe(requesterProjectId)
      expect(r.from_company_approved_by).toBe(userIds.facFinance)
      expect(r.to_company_approved_by).toBe(userIds.reqFinance)
      expect(r.reference).toContain(invoice.invoice_number)
    }
    await expect(accept(invoice.id)).rejects.toThrow(/Only an issued invoice can be accepted/)
    await expect(rejectInv(invoice.id, 'late')).rejects.toThrow(/Only an issued invoice can be rejected/)
    expect((await invoiceOf(job.id, 'reqFinance'))!.transactions.length).toBe(2)
  })

  it('makes no transaction for a currency that bills nothing', async () => {
    const { invoice } = await doneJob()
    await pool.query(`DELETE FROM factory_job_invoice_lines WHERE invoice_id=$1 AND currency_code='USD'`, [invoice.id])
    await setMarkup(invoice.id, '0')
    await issue(invoice.id)
    const accepted = await accept(invoice.id)
    expect(accepted.transactions.map((t) => t.currency_code)).toEqual(['IQD'])
  })
})

describe('posting the transaction an invoice made', () => {
  async function makeAccount(company: string, code: string, type: string): Promise<string> {
    return (await pool.query<{ id: string }>(`INSERT INTO chart_of_accounts (company_id, code, name, account_type, is_active, is_postable) VALUES ($1,$2,$2,$3,true,true) RETURNING id`, [company, code, type])).rows[0]!.id
  }
  async function acceptedIqdTx(): Promise<string> {
    const { invoice } = await doneJob()
    await setMarkup(invoice.id, '10')
    await issue(invoice.id)
    const accepted = await accept(invoice.id)
    return must(accepted.transactions.find((t) => t.currency_code === 'IQD')).id
  }
  const must = <T,>(v: T | undefined | null): T => {
    if (v === null || v === undefined) throw new Error('expected a value')
    return v
  }

  it('tags the requester expense line with the project, so its cost reaches the project once posted', async () => {
    const txId = await acceptedIqdTx()
    const revenue = await makeAccount(FACTORY, '9961-01', 'revenue')
    const receivable = await makeAccount(FACTORY, '9961-02', 'asset')
    const expense = await makeAccount(REQUESTER, '9961-03', 'expense')
    const payable = await makeAccount(REQUESTER, '9961-04', 'liability')
    await upsertCompanyPostingAccount(FACTORY, 'interco_receivable', null, receivable, userIds.facAdmin)
    await upsertCompanyPostingAccount(REQUESTER, 'interco_payable', null, payable, userIds.reqAdmin)
    await M.setIntercoTransactionAccount(null, { id: txId, accountId: revenue }, ctxFor('facAdmin') as never)
    await M.setIntercoTransactionAccount(null, { id: txId, accountId: expense }, ctxFor('reqAdmin') as never)
    const posted = (await M.postIntercoTransaction(null, { id: txId }, ctxFor('facAdmin') as never)) as { status: string; toJournalId: string }
    expect(posted.status).toBe('posted')
    const analytic = (await pool.query<{ analytic_account_id: string | null }>(`SELECT analytic_account_id FROM projects WHERE id=$1`, [requesterProjectId])).rows[0]!.analytic_account_id
    expect(analytic).toBeTruthy()
    const lines = (await pool.query<{ account_id: string; analytic_account_id: string | null; debit: string }>(`SELECT account_id, analytic_account_id, debit FROM journal_lines WHERE journal_entry_id=$1`, [posted.toJournalId])).rows
    const expenseLine = must(lines.find((l) => l.account_id === expense))
    expect(expenseLine.analytic_account_id).toBe(analytic)
    expect(Number(expenseLine.debit)).toBe(1100)
    // only the expense line carries the project: the payable does not, and nothing on the factory side does
    expect(lines.find((l) => l.account_id === payable)!.analytic_account_id).toBeNull()
    const fromLines = (await pool.query<{ analytic_account_id: string | null }>(`SELECT jl.analytic_account_id FROM journal_lines jl JOIN interco_transactions t ON t.from_journal_entry_id = jl.journal_entry_id WHERE t.id=$1`, [txId])).rows
    expect(fromLines.every((l) => l.analytic_account_id === null)).toBe(true)
  })

  it('refuses, booking nothing, when the project has no analytic account to tag', async () => {
    const txId = await acceptedIqdTx()
    const revenue = await makeAccount(FACTORY, '9961-05', 'revenue')
    const expense = await makeAccount(REQUESTER, '9961-06', 'expense')
    await M.setIntercoTransactionAccount(null, { id: txId, accountId: revenue }, ctxFor('facAdmin') as never)
    await M.setIntercoTransactionAccount(null, { id: txId, accountId: expense }, ctxFor('reqAdmin') as never)
    const saved = (await pool.query<{ analytic_account_id: string | null }>(`SELECT analytic_account_id FROM projects WHERE id=$1`, [requesterProjectId])).rows[0]!.analytic_account_id
    await pool.query(`UPDATE projects SET analytic_account_id=NULL WHERE id=$1`, [requesterProjectId])
    try {
      await expect(M.postIntercoTransaction(null, { id: txId }, ctxFor('facAdmin') as never)).rejects.toThrow(/no analytic account/)
    } finally {
      await pool.query(`UPDATE projects SET analytic_account_id=$2 WHERE id=$1`, [requesterProjectId, saved])
    }
    const row = (await pool.query<{ status: string }>(`SELECT status FROM interco_transactions WHERE id=$1`, [txId])).rows[0]!
    expect(row.status).toBe('pending')
    const journals = await pool.query(`SELECT 1 FROM journal_entries WHERE source_type='interco_transaction' AND source_id=$1`, [txId])
    expect(journals.rows.length).toBe(0)
  })
})
