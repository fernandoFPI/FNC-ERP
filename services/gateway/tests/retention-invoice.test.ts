// Billing the retention later, on a retention invoice (migration 361, playbook #196). A contract has "retention due N days
// after the project closes"; the retention held on its ISSUED invoices is billed by one button, one draft invoice per
// currency, any time (the due date is a reminder only). Real Postgres through the real ApolloServer schema, throwaway companies.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  agreedWht,
  groupByCurrency,
  parseRetentionDueDays,
  retentionLineDescription,
} from '../src/lib/retentionInvoice.js'

const PREFIX = 'G-RETINV-TEST-'
const EMAILS = {
  admin: 'g-retinv-admin@fnc-erp.local',
  adminB: 'g-retinv-adminb@fnc-erp.local',
  editor: 'g-retinv-editor@fnc-erp.local',
  viewer: 'g-retinv-viewer@fnc-erp.local',
  plain: 'g-retinv-plain@fnc-erp.local',
} as const

type Who = keyof typeof EMAILS
type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyA = ''
let companyB = ''
const ids = {} as Record<Who, string>
let projectId = ''
let contractId = ''
let contractB = ''
const ctxOf = (who: Who, role: string, company: string): TestCtx => ({
  auth: { companyId: company, userId: ids[who], role, module: 'all', sessionId: 'retinv' },
})
let admin: TestCtx
let adminB: TestCtx
let editor: TestCtx
let viewer: TestCtx
let plain: TestCtx

async function run(ctx: TestCtx, query: string, variables?: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as { data?: Record<string, any> | null; errors?: readonly { message: string }[] }
}
const msg = (r: { errors?: readonly { message: string }[] }) => r.errors?.map((e) => e.message).join('; ') ?? ''

const CREATE_INV = `mutation C($contractId: ID!, $input: ProjectInvoiceInput!) { createProjectInvoice(contractId: $contractId, input: $input) { id invoiceNumber retentionAmount } }`
const BILL = `mutation B($contractId: ID!) { createRetentionInvoices(contractId: $contractId) {
  id invoiceNumber status currencyCode grossTotal netPayable retentionAmount retentionPct whtApplies whtRate whtAmount
  isRetentionInvoice bankAccountId paymentType dueDate clientContractNo } }`
const SUMMARY = `query S($contractId: ID!) { contractRetention(contractId: $contractId) {
  contractId dueDays projectClosedOn dueDate isDue
  held { currencyCode amount invoiceCount } billed { id invoiceNumber status currencyCode amount } } }`
const READ_INV = `query R($id: ID!) { projectInvoice(id: $id) { id isRetentionInvoice retentionAmount retentionBilledInvoiceId retentionBilledInvoiceNumber retentionDueDate retentionDueDays } }`

/** Makes an invoice of the contract with a retention, then puts it in the wanted status (the lifecycle is REST-only). */
async function invoice(opts: { retentionPct?: number; status?: string; currency?: string; unit?: number; wht?: { rate: number } } = {}) {
  const r = await run(admin, CREATE_INV, {
    contractId,
    input: {
      billingMethod: 'fixed',
      dueDate: '2026-12-01',
      retentionPct: opts.retentionPct ?? 0.1,
      ...(opts.wht ? { whtApplies: true, whtScenario: 'client_withholds', whtRate: opts.wht.rate } : {}),
      lines: [{ description: 'Works', sourceType: 'manual', qty: 1, unitCost: opts.unit ?? 1000 }],
    },
  })
  expect(r.errors).toBeUndefined()
  const id = r.data!.createProjectInvoice.id as string
  await pool.query(`UPDATE project_invoices SET status=$2, currency_code=COALESCE($3, currency_code) WHERE id=$1`, [id, opts.status ?? 'issued', opts.currency ?? null])
  return { id, number: r.data!.createProjectInvoice.invoiceNumber as string, retention: r.data!.createProjectInvoice.retentionAmount as number }
}

const summary = async (ctx = admin, cid = contractId) => {
  const r = await run(ctx, SUMMARY, { contractId: cid })
  expect(r.errors).toBeUndefined()
  return r.data!.contractRetention as null | {
    dueDays: number | null; projectClosedOn: string | null; dueDate: string | null; isDue: boolean
    held: { currencyCode: string; amount: number; invoiceCount: number }[]
    billed: { id: string; invoiceNumber: string; status: string; currencyCode: string; amount: number }[]
  }
}

async function setClosed(completedAt: string | null) {
  await pool.query(`UPDATE projects SET status=$2, completed_at=$3 WHERE id=$1`, [projectId, completedAt ? 'completed' : 'ongoing', completedAt])
}
const setDays = (days: number | null) => pool.query(`UPDATE project_contracts SET retention_due_days=$2 WHERE id=$1`, [contractId, days])

async function wipeInvoices() {
  await pool.query(`DELETE FROM project_invoice_lines WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id = ANY($1::uuid[]))`, [[companyA, companyB]])
  await pool.query(`DELETE FROM project_invoices WHERE company_id = ANY($1::uuid[])`, [[companyA, companyB]])
}

async function cleanup(): Promise<void> {
  const cs = [companyA, companyB].filter(Boolean)
  if (cs.length) {
    await pool.query(`DELETE FROM audit_log WHERE company_id = ANY($1::uuid[])`, [cs]).catch(() => undefined)
    await pool.query(`DELETE FROM project_invoice_lines WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id = ANY($1::uuid[]))`, [cs])
    await pool.query(`DELETE FROM project_invoices WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM project_contract_revisions WHERE contract_id IN (SELECT id FROM project_contracts WHERE company_id = ANY($1::uuid[]))`, [cs])
    await pool.query(`DELETE FROM project_contracts WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM projects WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM user_permissions WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM document_sequences WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM user_company_roles WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [cs])
  }
  await pool.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [Object.values(EMAILS)])
}

beforeAll(async () => {
  await server.start()
  // A run that died half way must not poison this one: find leftovers by the name prefix.
  const old = await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name LIKE $1`, [`${PREFIX}%`])
  for (const o of old.rows) {
    companyA = o.id
    companyB = ''
    await cleanup()
  }
  companyA = ''
  const mk = async (tag: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
        [`${PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
      )
    ).rows[0]!.id
  companyA = await mk('A')
  companyB = await mk('B')
  for (const c of [companyA, companyB])
    await pool.query(
      `INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator) VALUES ($1,'project_invoice','INV',1,4,true,'-')`,
      [c],
    )
  for (const [who, email] of Object.entries(EMAILS) as [Who, string][]) {
    ids[who] = (
      await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used') ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
        [email],
      )
    ).rows[0]!.id
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`, [
      ids[who],
      who === 'adminB' ? companyB : companyA,
      who === 'admin' || who === 'adminB' ? 'system_admin' : 'user',
    ])
  }
  const grant = (who: Who, key: string, level: string) =>
    pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
      [ids[who], companyA, key, level],
    )
  await grant('editor', 'projects.invoices.edit', 'edit')
  await grant('editor', 'projects.invoices.view', 'edit')
  await grant('viewer', 'projects.invoices.view', 'view')
  admin = ctxOf('admin', 'system_admin', companyA)
  adminB = ctxOf('adminB', 'system_admin', companyB)
  editor = ctxOf('editor', 'user', companyA)
  viewer = ctxOf('viewer', 'user', companyA)
  plain = ctxOf('plain', 'user', companyA)

  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'RETINV-1','Retention invoice project','ongoing',$2,'Acme') RETURNING id`,
      [companyA, ids.admin],
    )
  ).rows[0]!.id
  const c = await run(
    admin,
    `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id retentionDueDays } }`,
    { projectId, input: { contractName: 'Contract A', clientName: 'Acme', contractValue: 5000, currencyCode: 'USD' } },
  )
  expect(c.errors).toBeUndefined()
  contractId = c.data!.createProjectContract.id
  const pB = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'RETINV-B','Other company project','ongoing',$2,'Other') RETURNING id`,
      [companyB, ids.adminB],
    )
  ).rows[0]!.id
  const cB = await run(
    adminB,
    `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id } }`,
    { projectId: pB, input: { contractName: 'Contract B', clientName: 'Other', contractValue: 100, currencyCode: 'USD' } },
  )
  contractB = cB.data!.createProjectContract.id
})

afterAll(async () => {
  await cleanup()
  await server.stop()
  await pool.end()
})

beforeEach(async () => {
  await wipeInvoices()
  await setClosed(null)
  await setDays(null)
})

describe('the rules alone', () => {
  it('reads the days after the project closes: not sent, none, or a whole number from 0 to 3650', () => {
    expect(parseRetentionDueDays(undefined)).toBeUndefined()
    expect(parseRetentionDueDays(null)).toBeNull()
    expect(parseRetentionDueDays('')).toBeNull()
    expect(parseRetentionDueDays(0)).toBe(0)
    expect(parseRetentionDueDays(365)).toBe(365)
    expect(parseRetentionDueDays(3650)).toBe(3650)
  })

  it('refuses days that are negative, too many, fractional or not a number', () => {
    expect(() => parseRetentionDueDays(-1)).toThrow('between 0 and 3650')
    expect(() => parseRetentionDueDays(3651)).toThrow('between 0 and 3650')
    expect(() => parseRetentionDueDays(1.5)).toThrow('whole number')
    expect(() => parseRetentionDueDays('90')).toThrow('whole number')
    expect(() => parseRetentionDueDays(Number.NaN)).toThrow('whole number')
  })

  it('groups the held invoices by currency, in order', () => {
    const g = groupByCurrency([
      { currency_code: 'USD ', id: 1 },
      { currency_code: 'IQD', id: 2 },
      { currency_code: 'USD', id: 3 },
    ])
    expect(g.map((x) => [x.currencyCode, x.rows.map((r) => r.id)])).toEqual([
      ['USD', [1, 3]],
      ['IQD', [2]],
    ])
  })

  it('copies a withholding tax only when every source agrees', () => {
    const w = (applies: boolean, scenario: string | null, rate: number) => ({ wht_applies: applies, wht_scenario: scenario, wht_rate: rate })
    expect(agreedWht([w(true, 'client_withholds', 0.03), w(true, 'client_withholds', 0.03)])).toEqual({ applies: true, scenario: 'client_withholds', rate: 0.03 })
    expect(agreedWht([w(true, 'client_withholds', 0.03), w(false, null, 0)])).toEqual({ applies: false, scenario: null, rate: 0 })
    expect(agreedWht([w(true, 'client_withholds', 0.03), w(true, 'fnc_pays', 0.03)]).applies).toBe(false)
    expect(agreedWht([w(true, 'client_withholds', 0.03), w(true, 'client_withholds', 0.05)]).applies).toBe(false)
    expect(agreedWht([])).toEqual({ applies: false, scenario: null, rate: 0 })
  })

  it('names the source invoice and its day on each line', () => {
    expect(retentionLineDescription({ invoice_number: 'INV-2026-0007', invoice_date: '2026-03-05 10:00:00+00' })).toBe('Retention held on invoice INV-2026-0007 (2026-03-05)')
  })
})

describe('the contract carries the days', () => {
  const GET = `query($id: ID!) { projectContract(id: $id) { id retentionDueDays } }`
  const UPD = `mutation($id: ID!, $input: ProjectContractInput!) { updateProjectContract(id: $id, input: $input) { id retentionDueDays contractName } }`
  const days = async () => Number((await pool.query(`SELECT retention_due_days AS d FROM project_contracts WHERE id=$1`, [contractId])).rows[0]!.d ?? -1)

  it('is empty on a new contract, and is stored when given on create', async () => {
    expect((await run(admin, GET, { id: contractId })).data!.projectContract.retentionDueDays).toBeNull()
    const made = await run(
      admin,
      `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id retentionDueDays } }`,
      { projectId, input: { contractName: 'With days', clientName: 'Acme', contractValue: 10, retentionDueDays: 365 } },
    )
    expect(made.errors).toBeUndefined()
    expect(made.data!.createProjectContract.retentionDueDays).toBe(365)
    expect((await run(admin, GET, { id: made.data!.createProjectContract.id })).data!.projectContract.retentionDueDays).toBe(365)
  })

  it('a bad value on create is refused and no contract is made', async () => {
    const before = Number((await pool.query(`SELECT count(*) AS n FROM project_contracts WHERE company_id=$1`, [companyA])).rows[0]!.n)
    const r = await run(
      admin,
      `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id } }`,
      { projectId, input: { contractName: 'Bad days', clientName: 'Acme', contractValue: 10, retentionDueDays: -5 } },
    )
    expect(msg(r)).toMatch(/between 0 and 3650/)
    expect(Number((await pool.query(`SELECT count(*) AS n FROM project_contracts WHERE company_id=$1`, [companyA])).rows[0]!.n)).toBe(before)
  })

  it('edit: set, keep when left out, clear with null, refuse a bad one and change nothing', async () => {
    const base = { contractName: 'Contract A', clientName: 'Acme', contractValue: 5000 }
    expect((await run(admin, UPD, { id: contractId, input: { ...base, retentionDueDays: 180 } })).data!.updateProjectContract.retentionDueDays).toBe(180)
    const kept = await run(admin, UPD, { id: contractId, input: { ...base, contractName: 'Renamed' } })
    expect(kept.data!.updateProjectContract.retentionDueDays).toBe(180)
    expect(kept.data!.updateProjectContract.contractName).toBe('Renamed')
    const bad = await run(admin, UPD, { id: contractId, input: { ...base, contractName: 'Nope', retentionDueDays: 99999 } })
    expect(msg(bad)).toMatch(/between 0 and 3650/)
    expect(await days()).toBe(180)
    expect((await run(admin, UPD, { id: contractId, input: { ...base, retentionDueDays: null } })).data!.updateProjectContract.retentionDueDays).toBeNull()
    expect(await days()).toBe(-1)
    await run(admin, UPD, { id: contractId, input: { ...base, contractName: 'Contract A' } })
  })
})

describe('what retention is held', () => {
  it('nothing, on a contract with no invoices', async () => {
    const s = await summary()
    expect(s!.held).toEqual([])
    expect(s!.billed).toEqual([])
  })

  it('only the retention of ISSUED invoices (issued, partial, paid) is held', async () => {
    for (const status of ['draft', 'review', 'approved', 'void', 'cancelled']) await invoice({ status })
    expect((await summary())!.held).toEqual([])
    await invoice({ status: 'issued' })
    await invoice({ status: 'partial', unit: 2000 })
    await invoice({ status: 'paid', unit: 500 })
    expect((await summary())!.held).toEqual([{ currencyCode: 'USD', amount: 350, invoiceCount: 3 }])
  })

  it('an invoice with no retention holds nothing', async () => {
    await invoice({ retentionPct: 0 })
    expect((await summary())!.held).toEqual([])
  })

  it('is added up per currency, never across', async () => {
    await invoice({})
    await invoice({ currency: 'IQD', unit: 300 })
    const held = (await summary())!.held
    expect(held).toEqual([
      { currencyCode: 'IQD', amount: 30, invoiceCount: 1 },
      { currencyCode: 'USD', amount: 100, invoiceCount: 1 },
    ])
  })

  it("a retention invoice's own retention is never held again", async () => {
    await invoice({})
    expect((await run(admin, BILL, { contractId })).errors).toBeUndefined()
    const ret = await pool.query<{ id: string }>(`SELECT id FROM project_invoices WHERE contract_id=$1 AND is_retention_invoice`, [contractId])
    await pool.query(`UPDATE project_invoices SET status='issued', retention_amount=40 WHERE id=$1`, [ret.rows[0]!.id])
    expect((await summary())!.held).toEqual([])
  })

  it('is read only for people who may see invoices, and another company sees nothing', async () => {
    await invoice({})
    expect((await summary(viewer))!.held).toHaveLength(1)
    expect(msg(await run(plain, SUMMARY, { contractId }))).toMatch(/requires '(view|edit)' access to 'projects\.invoices\.(view|edit)'/i)
    expect(await summary(adminB, contractId)).toBeNull()
    expect(await summary(admin, '00000000-0000-0000-0000-000000000000')).toBeNull()
  })
})

describe('when it falls due', () => {
  it('has no date until the project is closed, whatever the days', async () => {
    await setDays(30)
    const s = (await summary())!
    expect(s.dueDays).toBe(30)
    expect(s.projectClosedOn).toBeNull()
    expect(s.dueDate).toBeNull()
    expect(s.isDue).toBe(false)
  })

  it('has no date when the contract has no days, even after the project is closed', async () => {
    await setClosed('2026-06-10T12:00:00Z')
    const s = (await summary())!
    expect(s.projectClosedOn).toBe('2026-06-10')
    expect(s.dueDate).toBeNull()
    expect(s.isDue).toBe(false)
  })

  it('is the day the project closed plus the days', async () => {
    await setDays(30)
    await setClosed('2026-06-10T12:00:00Z')
    const s = (await summary())!
    expect(s.dueDate).toBe('2026-07-10')
    expect(s.isDue).toBe(true) // long past
  })

  it("counts the day in Baghdad's calendar: 22:00 UTC is already the next day there", async () => {
    await setDays(30)
    await setClosed('2026-06-10T22:00:00Z')
    const s = (await summary())!
    expect(s.projectClosedOn).toBe('2026-06-11')
    expect(s.dueDate).toBe('2026-07-11')
  })

  it('days = 0 is due the day it closed; a date in the future is not due yet', async () => {
    await setDays(0)
    await setClosed(new Date().toISOString())
    expect((await summary())!.isDue).toBe(true)
    await setDays(400)
    expect((await summary())!.isDue).toBe(false)
  })

  it('a project that is not closed any more has no date (an administrator moved it back)', async () => {
    await setDays(30)
    await setClosed('2026-06-10T12:00:00Z')
    await pool.query(`UPDATE projects SET status='approved' WHERE id=$1`, [projectId])
    expect((await summary())!.dueDate).toBeNull()
  })
})

describe('createRetentionInvoices', () => {
  it('refuses when nothing is held, and makes nothing', async () => {
    const r = await run(admin, BILL, { contractId })
    expect(msg(r)).toMatch(/no retention to bill/i)
    expect(Number((await pool.query(`SELECT count(*) AS n FROM project_invoices WHERE contract_id=$1`, [contractId])).rows[0]!.n)).toBe(0)
  })

  it('bills all the held retention on ONE draft invoice, with a line per source invoice', async () => {
    const a = await invoice({})
    const b = await invoice({ retentionPct: 0.05, unit: 2000 })
    const r = await run(admin, BILL, { contractId })
    expect(r.errors).toBeUndefined()
    const made = r.data!.createRetentionInvoices as Record<string, any>[]
    expect(made).toHaveLength(1)
    const inv = made[0]!
    expect(inv).toMatchObject({ status: 'draft', currencyCode: 'USD', grossTotal: 200, netPayable: 200, retentionAmount: 0, retentionPct: 0, isRetentionInvoice: true })
    const lines = await pool.query(`SELECT description, qty::float8 AS qty, unit_cost::float8 AS unit_cost, line_total::float8 AS line_total, source_type, source_id::text FROM project_invoice_lines WHERE invoice_id=$1 ORDER BY line_number`, [inv.id])
    expect(lines.rows.map((l) => [l.description.startsWith(`Retention held on invoice ${a.number}`) ? 'a' : l.description.startsWith(`Retention held on invoice ${b.number}`) ? 'b' : '?', l.qty, l.unit_cost, l.line_total, l.source_type])).toEqual([
      ['a', 1, 100, 100, 'manual'],
      ['b', 1, 100, 100, 'manual'],
    ])
    expect(lines.rows.map((l) => l.source_id).sort()).toEqual([a.id, b.id].sort())
    const linked = await pool.query(`SELECT id, retention_billed_invoice_id::text AS billed FROM project_invoices WHERE id = ANY($1::uuid[])`, [[a.id, b.id]])
    expect(linked.rows.map((x) => x.billed)).toEqual([inv.id, inv.id])
  })

  it('works at any time: before the project closes and before the date', async () => {
    await invoice({})
    await setDays(365)
    expect((await run(admin, BILL, { contractId })).errors).toBeUndefined()
  })

  it('does not bill the same retention twice', async () => {
    await invoice({})
    expect((await run(admin, BILL, { contractId })).errors).toBeUndefined()
    expect(msg(await run(admin, BILL, { contractId }))).toMatch(/no retention to bill/i)
    expect(Number((await pool.query(`SELECT count(*) AS n FROM project_invoices WHERE contract_id=$1 AND is_retention_invoice`, [contractId])).rows[0]!.n)).toBe(1)
    const s = (await summary())!
    expect(s.held).toEqual([])
    expect(s.billed).toHaveLength(1)
    expect(s.billed[0]).toMatchObject({ status: 'draft', currencyCode: 'USD', amount: 100 })
  })

  it('two people pressing it together bill it once', async () => {
    await invoice({})
    const [x, y] = await Promise.all([run(admin, BILL, { contractId }), run(editor, BILL, { contractId })])
    const ok = [x, y].filter((r) => !r.errors)
    const failed = [x, y].filter((r) => r.errors)
    expect(ok).toHaveLength(1)
    expect(failed).toHaveLength(1)
    expect(msg(failed[0]!)).toMatch(/no retention to bill/i)
    expect(Number((await pool.query(`SELECT count(*) AS n FROM project_invoices WHERE contract_id=$1 AND is_retention_invoice`, [contractId])).rows[0]!.n)).toBe(1)
  })

  it('an invoice issued later is billed on its own next time', async () => {
    await invoice({})
    await run(admin, BILL, { contractId })
    const later = await invoice({ unit: 3000 })
    const r = await run(admin, BILL, { contractId })
    expect(r.errors).toBeUndefined()
    expect(r.data!.createRetentionInvoices).toHaveLength(1)
    expect(r.data!.createRetentionInvoices[0].grossTotal).toBe(300)
    const linked = await pool.query(`SELECT retention_billed_invoice_id IS NOT NULL AS b FROM project_invoices WHERE id=$1`, [later.id])
    expect(linked.rows[0]!.b).toBe(true)
  })

  it('voiding the retention invoice frees the retention it billed', async () => {
    const a = await invoice({})
    const made = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    expect((await summary())!.held).toEqual([])
    const v = await run(admin, `mutation($id: ID!) { voidProjectInvoice(id: $id, reason: "wrong") { id status } }`, { id: made.id })
    expect(v.errors).toBeUndefined()
    const s = (await summary())!
    expect(s.held).toEqual([{ currencyCode: 'USD', amount: 100, invoiceCount: 1 }])
    expect(s.billed).toEqual([])
    const again = await run(admin, BILL, { contractId })
    expect(again.errors).toBeUndefined()
    const row = await pool.query(`SELECT retention_billed_invoice_id::text AS b FROM project_invoices WHERE id=$1`, [a.id])
    expect(row.rows[0]!.b).toBe(again.data!.createRetentionInvoices[0].id)
  })

  it('makes one invoice per currency, each with only its own sources', async () => {
    await invoice({})
    await invoice({ currency: 'IQD', unit: 5000 })
    const made = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices as Record<string, any>[]
    expect(made.map((m) => [m.currencyCode, m.grossTotal]).sort()).toEqual([
      ['IQD', 500],
      ['USD', 100],
    ])
    const numbers = made.map((m) => m.invoiceNumber)
    expect(new Set(numbers).size).toBe(2)
  })

  it('copies the withholding tax when every source has the same one, and the bank account of the latest', async () => {
    const bank = (
      await pool.query<{ id: string }>(
        `INSERT INTO bank_accounts (account_name, bank_name, account_number, currency_code, is_active) VALUES ('Retention test', 'Test Bank', '123456', 'USD', true) RETURNING id`,
      )
    ).rows[0]!.id
    try {
      const a = await invoice({ wht: { rate: 0.03 } })
      const b = await invoice({ wht: { rate: 0.03 }, unit: 2000 })
      await pool.query(`UPDATE project_invoices SET bank_account_id=$1, payment_type='wire_transfer' WHERE id = ANY($2::uuid[])`, [bank, [a.id, b.id]])
      const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
      expect(inv).toMatchObject({ whtApplies: true, whtRate: 0.03, whtAmount: 9, bankAccountId: bank, paymentType: 'wire_transfer' })
    } finally {
      await wipeInvoices()
      await pool.query(`DELETE FROM bank_accounts WHERE id=$1`, [bank])
    }
  })

  it('starts without a withholding tax when the sources disagree', async () => {
    await invoice({ wht: { rate: 0.03 } })
    await invoice({})
    const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    expect(inv).toMatchObject({ whtApplies: false, whtRate: 0, whtAmount: 0 })
  })

  it('is due after the company payment terms, and carries the contract header', async () => {
    await invoice({})
    const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    const due = await pool.query(`SELECT (due_date - CURRENT_DATE) AS d, created_by::text AS by FROM project_invoices WHERE id=$1`, [inv.id])
    expect(Number(due.rows[0]!.d)).toBe(30)
    expect(due.rows[0]!.by).toBe(ids.admin)
  })

  it('writes an audit row naming the contract, the amount and the sources', async () => {
    const a = await invoice({})
    const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    const au = await pool.query(`SELECT new_values FROM audit_log WHERE record_id=$1 AND table_name='project_invoices' AND action='CREATE'`, [inv.id])
    expect(au.rows).toHaveLength(1)
    expect(au.rows[0]!.new_values).toMatchObject({ retention_invoice: true, contract_id: contractId, currency_code: 'USD', amount: 100, source_invoices: [a.id] })
  })

  it('needs projects.invoices.edit: an editor may, a viewer and a plain user may not', async () => {
    await invoice({})
    expect(msg(await run(viewer, BILL, { contractId }))).toMatch(/requires '(view|edit)' access to 'projects\.invoices\.(view|edit)'/i)
    expect(msg(await run(plain, BILL, { contractId }))).toMatch(/requires '(view|edit)' access to 'projects\.invoices\.(view|edit)'/i)
    expect(Number((await pool.query(`SELECT count(*) AS n FROM project_invoices WHERE is_retention_invoice AND contract_id=$1`, [contractId])).rows[0]!.n)).toBe(0)
    expect((await run(editor, BILL, { contractId })).errors).toBeUndefined()
  })

  it("another company's contract is not found, and its retention is untouched", async () => {
    await invoice({})
    expect(msg(await run(adminB, BILL, { contractId }))).toMatch(/contract not found/i)
    expect((await summary())!.held).toHaveLength(1)
    expect(msg(await run(admin, BILL, { contractId: contractB }))).toMatch(/contract not found/i)
  })
})

describe('what the invoice page reads', () => {
  it('a source invoice says which retention invoice billed it, and when its retention falls due', async () => {
    const a = await invoice({})
    await setDays(30)
    await setClosed('2026-06-10T12:00:00Z')
    const before = (await run(admin, READ_INV, { id: a.id })).data!.projectInvoice
    expect(before).toMatchObject({ isRetentionInvoice: false, retentionBilledInvoiceId: null, retentionBilledInvoiceNumber: null, retentionDueDate: '2026-07-10', retentionDueDays: 30 })
    const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    const after = (await run(admin, READ_INV, { id: a.id })).data!.projectInvoice
    expect(after).toMatchObject({ retentionBilledInvoiceId: inv.id, retentionBilledInvoiceNumber: inv.invoiceNumber })
  })

  it('the retention invoice says it is one, and has no retention due date of its own', async () => {
    await invoice({})
    await setDays(30)
    await setClosed('2026-06-10T12:00:00Z')
    const inv = (await run(admin, BILL, { contractId })).data!.createRetentionInvoices[0]
    const r = (await run(admin, READ_INV, { id: inv.id })).data!.projectInvoice
    expect(r).toMatchObject({ isRetentionInvoice: true, retentionAmount: 0, retentionDueDate: null, retentionBilledInvoiceId: null })
  })

  it('an invoice with no retention has no retention due date', async () => {
    const a = await invoice({ retentionPct: 0 })
    await setDays(30)
    await setClosed('2026-06-10T12:00:00Z')
    expect((await run(admin, READ_INV, { id: a.id })).data!.projectInvoice.retentionDueDate).toBeNull()
  })
})
