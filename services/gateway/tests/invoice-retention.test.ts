// Retention on the INVOICE, not the contract (migration 360, playbook #195). Before, a contract carried a retention % that
// changed nothing (invoices made through the app were saved with retention 0). Now each invoice carries its own retention,
// set when it is created and editable on it: retention = (gross - discount) x %, amount payable = that base - retention, and
// ONE totals rule serves creating and editing. Real Postgres through the real ApolloServer schema, in throwaway companies.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { verifyRouter } from '../src/routes/verify.js'
import { computeInvoiceTotals, parseRetentionPct } from '../src/lib/invoiceTotals.js'

const PREFIX = 'G-INVRET-TEST-'
const EMAIL = 'g-invret@fnc-erp.local'

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyId = ''
let userId = ''
let ctx: TestCtx
let contractId = ''

async function run(query: string, variables?: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as { data?: Record<string, any> | null; errors?: readonly { message: string }[] }
}

const FIELDS = `id invoiceNumber grossTotal discountAmount retentionPct retentionAmount netPayable whtAmount`
const CREATE = `mutation C($contractId: ID!, $input: ProjectInvoiceInput!) { createProjectInvoice(contractId: $contractId, input: $input) { ${FIELDS} } }`
const READ = `query R($id: ID!) { projectInvoice(id: $id) { ${FIELDS} } }`
const UPDATE = `mutation U($id: ID!, $retentionPct: Float, $lines: [InvoiceLineEditInput!]) {
  updateProjectInvoice(id: $id, retentionPct: $retentionPct, lines: $lines) { ${FIELDS} lines { id qty unitCost } } }`
const UPDATE_KEEP = `mutation U($id: ID!, $lines: [InvoiceLineEditInput!]) { updateProjectInvoice(id: $id, lines: $lines) { ${FIELDS} lines { id qty unitCost } } }`

interface Inv {
  id: string
  invoiceNumber: string
  grossTotal: number
  discountAmount: number
  retentionPct: number
  retentionAmount: number
  netPayable: number
  whtAmount: number
  lines?: { id: string; qty: number; unitCost: number }[]
}

// Two lines: 2 x 300 and 1 x 400, gross 1000 with no tax.
const LINES = [
  { description: 'Works', sourceType: 'manual', qty: 2, unitCost: 300 },
  { description: 'Materials', sourceType: 'manual', qty: 1, unitCost: 400 },
]
async function create(extra: Record<string, unknown> = {}): Promise<{ inv?: Inv; error?: string }> {
  const r = await run(CREATE, { contractId, input: { billingMethod: 'fixed', dueDate: '2026-12-01', lines: LINES, ...extra } })
  return { inv: r.data?.createProjectInvoice as Inv | undefined, error: r.errors?.map((e) => e.message).join('; ') }
}
async function createOk(extra: Record<string, unknown> = {}): Promise<Inv> {
  const r = await create(extra)
  expect(r.error).toBeUndefined()
  return r.inv!
}
async function read(id: string): Promise<Inv> {
  const r = await run(READ, { id })
  expect(r.errors).toBeUndefined()
  return r.data!.projectInvoice as Inv
}
async function stored(id: string) {
  const r = await pool.query(
    `SELECT retention_pct::float8 AS pct, retention_amount::float8 AS amount, net_payable::float8 AS net, wht_amount::float8 AS wht FROM project_invoices WHERE id=$1`,
    [id],
  )
  return r.rows[0] as { pct: number; amount: number; net: number; wht: number }
}
const nextNumber = async (): Promise<number> =>
  Number((await pool.query<{ n: number }>(`SELECT next_number AS n FROM document_sequences WHERE company_id=$1 AND doc_type='project_invoice'`, [companyId])).rows[0]!.n)

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM project_invoice_lines WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id=$1)`, [companyId])
  await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM project_contract_revisions WHERE contract_id IN (SELECT id FROM project_contracts WHERE company_id=$1)`, [companyId])
  await pool.query(`DELETE FROM project_contracts WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM projects WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM document_sequences WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM user_company_roles WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [companyId])
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
}

beforeAll(async () => {
  await server.start()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL]).catch(() => undefined)
  companyId = (
    await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
      [`${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
    )
  ).rows[0]!.id
  userId = (
    await pool.query<{ id: string }>(`INSERT INTO users (email, password_hash) VALUES ($1,'x') RETURNING id`, [EMAIL])
  ).rows[0]!.id
  await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all')`, [userId, companyId])
  await pool.query(
    `INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator) VALUES ($1,'project_invoice','INV',1,4,true,'-')`,
    [companyId],
  )
  ctx = { auth: { companyId, userId, role: 'system_admin', module: 'all', sessionId: 'invret' } }
  const p = await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'INVRET-1','Retention project','ongoing',$2,'Acme') RETURNING id`,
    [companyId, userId],
  )
  const c = await run(
    `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id } }`,
    { projectId: p.rows[0]!.id, input: { contractName: 'Retention contract', clientName: 'Acme', contractValue: 5000, currencyCode: 'USD' } },
  )
  expect(c.errors).toBeUndefined()
  contractId = c.data!.createProjectContract.id
})

afterAll(async () => {
  await cleanup()
  await server.stop()
  await pool.end()
})

describe('the totals rule alone', () => {
  const base = { gross: 1000, discountPct: 0, discountAmount: 0, retentionPct: 0, whtApplies: false, whtRate: 0 }

  it('retention comes off the amount payable and nothing else', () => {
    expect(computeInvoiceTotals({ ...base, retentionPct: 0.1 })).toEqual({ discountTotal: 0, basePayable: 1000, retentionAmount: 100, netPayable: 900, whtAmount: 0 })
    expect(computeInvoiceTotals(base)).toMatchObject({ retentionAmount: 0, netPayable: 1000 })
  })

  it('works on the amount AFTER the discount, and the withholding tax follows the same base (before retention)', () => {
    const t = computeInvoiceTotals({ ...base, discountPct: 10, discountAmount: 50, retentionPct: 0.1, whtApplies: true, whtRate: 0.03 })
    expect(t).toEqual({ discountTotal: 150, basePayable: 850, retentionAmount: 85, netPayable: 765, whtAmount: 25.5 })
  })

  it('never goes below zero, and rounds to four decimals', () => {
    expect(computeInvoiceTotals({ ...base, discountAmount: 5000, retentionPct: 0.1 })).toMatchObject({ basePayable: 0, retentionAmount: 0, netPayable: 0 })
    expect(computeInvoiceTotals({ ...base, gross: 100, retentionPct: 0.0333 }).retentionAmount).toBe(3.33)
    expect(computeInvoiceTotals({ ...base, gross: 1, retentionPct: 0.3333 }).retentionAmount).toBe(0.3333)
  })

  it('a withholding tax that does not apply is 0 whatever the rate', () => {
    expect(computeInvoiceTotals({ ...base, whtApplies: false, whtRate: 0.5 }).whtAmount).toBe(0)
  })

  it('reads a retention as a fraction: none, 0, a normal figure, 100% and two decimals of a percent', () => {
    expect(parseRetentionPct(undefined)).toBe(0)
    expect(parseRetentionPct(null)).toBe(0)
    expect(parseRetentionPct(0)).toBe(0)
    expect(parseRetentionPct(0.1)).toBe(0.1)
    expect(parseRetentionPct(1)).toBe(1)
    expect(parseRetentionPct(0.0333)).toBe(0.0333)
    expect(parseRetentionPct(0.05)).toBe(0.05)
  })

  it('refuses a figure out of range, one with more than two decimals of a percent, and a non-number', () => {
    expect(() => parseRetentionPct(-0.01)).toThrow('between 0% and 100%')
    expect(() => parseRetentionPct(1.5)).toThrow('between 0% and 100%')
    expect(() => parseRetentionPct(10)).toThrow('between 0% and 100%')
    expect(() => parseRetentionPct(0.03333)).toThrow('at most two decimals')
    expect(() => parseRetentionPct(Number.NaN)).toThrow('must be a number')
    expect(() => parseRetentionPct('10%')).toThrow('must be a number')
  })
})

describe('createProjectInvoice', () => {
  it('saves the retention on the invoice, held back from the amount payable', async () => {
    const inv = await createOk({ retentionPct: 0.1 })
    expect(inv).toMatchObject({ grossTotal: 1000, retentionPct: 0.1, retentionAmount: 100, netPayable: 900 })
    expect(await stored(inv.id)).toEqual({ pct: 0.1, amount: 100, net: 900, wht: 0 })
  })

  it('with no retention named, there is none (0%)', async () => {
    const inv = await createOk()
    expect(inv).toMatchObject({ retentionPct: 0, retentionAmount: 0, netPayable: 1000 })
    expect((await createOk({ retentionPct: null })).retentionAmount).toBe(0)
  })

  it('counts the discount first, and the withholding tax follows the same base', async () => {
    const inv = await createOk({ retentionPct: 0.1, discountPct: 10, discountAmount: 50, whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    expect(inv).toMatchObject({ grossTotal: 1000, retentionAmount: 85, netPayable: 765, whtAmount: 25.5 })
  })

  it('refuses a bad retention, leaving no invoice and not using up a document number', async () => {
    const before = await nextNumber()
    for (const bad of [-0.1, 1.5, 12, 0.03333]) {
      const r = await create({ retentionPct: bad })
      expect(r.error, String(bad)).toBeTruthy()
    }
    expect(await nextNumber()).toBe(before)
  })

  it('is read back with the invoice’s OWN retention, never the contract’s', async () => {
    await pool.query(`UPDATE project_contracts SET retention_pct = 0.5 WHERE id=$1`, [contractId])
    const inv = await createOk({ retentionPct: 0.1 })
    expect((await read(inv.id)).retentionPct).toBe(0.1)
    const none = await createOk()
    expect((await read(none.id)).retentionPct).toBe(0)
    await pool.query(`UPDATE project_contracts SET retention_pct = 0 WHERE id=$1`, [contractId])
  })

  it('the public verification page carries the invoice’s own retention too', async () => {
    await pool.query(`UPDATE project_contracts SET retention_pct = 0.5 WHERE id=$1`, [contractId])
    const inv = await createOk({ retentionPct: 0.1 })
    const tok = await pool.query<{ verification_token: string }>(
      `UPDATE project_invoices SET verification_token = gen_random_uuid() WHERE id=$1 RETURNING verification_token`,
      [inv.id],
    )
    const app = express()
    app.use('/verify', verifyRouter)
    const srv = app.listen(0)
    try {
      const { port } = srv.address() as AddressInfo
      const res = await fetch(`http://127.0.0.1:${port}/verify/invoice/${tok.rows[0]!.verification_token}`)
      const body = (await res.json()) as { data: { invoice: { retentionPct: number; retentionAmount: number } } }
      expect(body.data.invoice).toMatchObject({ retentionPct: 0.1, retentionAmount: 100 })
    } finally {
      await new Promise((r) => srv.close(r))
      await pool.query(`UPDATE project_contracts SET retention_pct = 0 WHERE id=$1`, [contractId])
    }
  })
})

describe('updateProjectInvoice', () => {
  it('changing only the retention recalculates the amounts', async () => {
    const inv = await createOk()
    const r = await run(UPDATE, { id: inv.id, retentionPct: 0.05 })
    expect(r.errors).toBeUndefined()
    expect(r.data!.updateProjectInvoice).toMatchObject({ retentionPct: 0.05, retentionAmount: 50, netPayable: 950 })
    expect(await stored(inv.id)).toMatchObject({ pct: 0.05, amount: 50, net: 950 })
  })

  it('null clears it back to none; a retention left out keeps the stored one', async () => {
    const inv = await createOk({ retentionPct: 0.1 })
    const kept = await run(UPDATE_KEEP, { id: inv.id })
    expect(kept.errors).toBeUndefined()
    expect(kept.data!.updateProjectInvoice).toMatchObject({ retentionPct: 0.1, retentionAmount: 100 })
    const cleared = await run(UPDATE, { id: inv.id, retentionPct: null })
    expect(cleared.data!.updateProjectInvoice).toMatchObject({ retentionPct: 0, retentionAmount: 0, netPayable: 1000 })
  })

  it('editing the lines keeps the percentage and recalculates the amount from the new gross', async () => {
    const inv = await createOk({ retentionPct: 0.1 })
    const first = (await run(UPDATE_KEEP, { id: inv.id })).data!.updateProjectInvoice as Inv
    const lines = first.lines!.map((l, i) => ({ id: l.id, qty: i === 0 ? 4 : l.qty, unitCost: l.unitCost })) // 4 x 300 + 400 = 1600
    const r = await run(UPDATE_KEEP, { id: inv.id, lines })
    expect(r.errors).toBeUndefined()
    expect(r.data!.updateProjectInvoice).toMatchObject({ grossTotal: 1600, retentionPct: 0.1, retentionAmount: 160, netPayable: 1440 })
  })

  it('uses the SAME rule as creating: the discount counts and the withholding tax follows the new base', async () => {
    const inv = await createOk({ retentionPct: 0.1, discountPct: 10, whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    expect(inv).toMatchObject({ retentionAmount: 90, netPayable: 810, whtAmount: 27 })
    const first = (await run(UPDATE_KEEP, { id: inv.id })).data!.updateProjectInvoice as Inv
    // saving the invoice again without a change must give the same numbers it was created with
    expect(first).toMatchObject({ retentionAmount: 90, netPayable: 810, whtAmount: 27 })
    const lines = first.lines!.map((l, i) => ({ id: l.id, qty: i === 0 ? 4 : l.qty, unitCost: l.unitCost }))
    const r = (await run(UPDATE_KEEP, { id: inv.id, lines })).data!.updateProjectInvoice as Inv
    // gross 1600, discount 10% = 160, base 1440, retention 144, net 1296, withholding tax 43.2
    expect(r).toMatchObject({ grossTotal: 1600, retentionAmount: 144, netPayable: 1296, whtAmount: 43.2 })
  })

  it('refuses a bad retention and changes nothing', async () => {
    const inv = await createOk({ retentionPct: 0.1 })
    for (const bad of [1.2, -0.5, 0.123456]) {
      const r = await run(UPDATE, { id: inv.id, retentionPct: bad })
      expect(r.errors?.length, String(bad)).toBeTruthy()
    }
    expect(await stored(inv.id)).toMatchObject({ pct: 0.1, amount: 100, net: 900 })
  })

  it('is refused for an invoice of another company', async () => {
    const other = (
      await pool.query<{ id: string }>(`INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`, [`${PREFIX}other-${Date.now()}`])
    ).rows[0]!.id
    try {
      const inv = await createOk({ retentionPct: 0.1 })
      const outsider: TestCtx = { auth: { companyId: other, userId, role: 'system_admin', module: 'all', sessionId: 'other' } }
      const res = await server.executeOperation({ query: UPDATE, variables: { id: inv.id, retentionPct: 0.9 } }, { contextValue: outsider })
      const sr = (res.body as { singleResult: { errors?: { message: string }[] } }).singleResult
      expect(sr.errors?.[0]?.message).toContain('Invoice not found')
      expect(await stored(inv.id)).toMatchObject({ pct: 0.1 })
    } finally {
      await pool.query(`DELETE FROM companies WHERE id=$1`, [other])
    }
  })
})

describe('a contract no longer carries a retention', () => {
  const dbPct = async () => Number((await pool.query<{ p: string }>(`SELECT retention_pct AS p FROM project_contracts WHERE id=$1`, [contractId])).rows[0]!.p)

  it('creating a contract ignores a retention sent with it', async () => {
    const p = await pool.query<{ id: string }>(`SELECT project_id AS id FROM project_contracts WHERE id=$1`, [contractId])
    const r = await run(
      `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id retentionPct } }`,
      { projectId: p.rows[0]!.id, input: { contractName: 'With retention', clientName: 'Acme', contractValue: 100, retentionPct: 25 } },
    )
    expect(r.errors).toBeUndefined()
    expect(r.data!.createProjectContract.retentionPct).toBe(0)
  })

  it('editing a contract ignores a retention and leaves the stored value alone', async () => {
    await pool.query(`UPDATE project_contracts SET retention_pct = 10 WHERE id=$1`, [contractId])
    const r = await run(
      `mutation($id: ID!, $input: ProjectContractInput!) { updateProjectContract(id: $id, input: $input) { id contractName } }`,
      { id: contractId, input: { contractName: 'Renamed', clientName: 'Acme', contractValue: 5000, retentionPct: 99 } },
    )
    expect(r.errors).toBeUndefined()
    expect(r.data!.updateProjectContract.contractName).toBe('Renamed')
    expect(await dbPct()).toBe(10)
    await pool.query(`UPDATE project_contracts SET retention_pct = 0 WHERE id=$1`, [contractId])
  })

  it('a revision snapshot keeps the retention the contract already has (a hidden 10% is left alone)', async () => {
    await pool.query(`UPDATE project_contracts SET retention_pct = 0.1 WHERE id=$1`, [contractId])
    const r = await run(
      `mutation($id: ID!, $value: Float!) { reviseContract(id: $id, contractValue: $value, changeSummary: "snapshot") { id revision retentionPct } }`,
      { id: contractId, value: 5300 },
    )
    expect(r.errors).toBeUndefined()
    expect(r.data!.reviseContract.retentionPct).toBe(0.1)
    const rev = await pool.query<{ p: string }>(
      `SELECT retention_pct AS p FROM project_contract_revisions WHERE contract_id=$1 AND change_summary='snapshot'`,
      [contractId],
    )
    expect(rev.rows.map((x) => Number(x.p))).toEqual([0.1])
    expect(await dbPct()).toBe(0.1)
    await pool.query(`UPDATE project_contracts SET retention_pct = 0 WHERE id=$1`, [contractId])
  })

  it('revising a contract needs no retention, and an old tab that sends one cannot change it', async () => {
    const REVISE = `mutation($id: ID!, $value: Float!, $ret: Float) { reviseContract(id: $id, contractValue: $value, retentionPct: $ret, changeSummary: "x") { id revision contractValue } }`
    const none = await run(`mutation($id: ID!, $value: Float!) { reviseContract(id: $id, contractValue: $value, changeSummary: "no retention") { id revision } }`, { id: contractId, value: 5100 })
    expect(none.errors).toBeUndefined()
    const sent = await run(REVISE, { id: contractId, value: 5200, ret: 30 })
    expect(sent.errors).toBeUndefined()
    expect(sent.data!.reviseContract.contractValue).toBe(5200)
    expect(await dbPct()).toBe(0)
  })
})
