// The description of a project invoice line (migration 345: VARCHAR(500) became TEXT).
//
// Creating an invoice with a pasted specification used to fail with the raw database message "value too long for type
// character varying(500)". Now a long description is stored whole, and one over the application limit (2,000
// characters) is refused with a message that names the line, before a document number is taken. Asserted through the
// real ApolloServer({ typeDefs, resolvers }) against real Postgres, in a throwaway company.
// Needs migration 345 applied to the test database.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  INVOICE_LINE_DESCRIPTION_MAX_LENGTH,
  assertInvoiceLineDescription,
} from '../src/lib/invoiceLineDescription.js'

const PREFIX = 'G-INVDESC-TEST-'
const EMAIL = 'g-invdesc@fnc-erp.local'

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyId: string
let ctx: TestCtx
let contractId: string

async function run(
  query: string,
  variables?: Record<string, unknown>,
): Promise<{ data?: Record<string, any> | null; errors?: readonly { message: string }[] }> {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as never
}

const CREATE = `mutation C($contractId: ID!, $input: ProjectInvoiceInput!) {
  createProjectInvoice(contractId: $contractId, input: $input) { id invoiceNumber } }`
const READ = `query R($id: ID!) { projectInvoice(id: $id) { id lines { id lineNumber description } } }`
const UPDATE = `mutation U($id: ID!, $lines: [InvoiceLineEditInput!]) {
  updateProjectInvoice(id: $id, lines: $lines) { id lines { id lineNumber description } } }`

const line = (description: string) => ({ description, sourceType: 'manual', qty: 1, unitCost: 100 })
const create = (lines: ReturnType<typeof line>[]) =>
  run(CREATE, { contractId, input: { billingMethod: 'fixed', dueDate: '2026-12-01', lines } })
const seq = (invoiceNumber: string) => parseInt(invoiceNumber.split('-').pop() ?? '0', 10)

async function storedDescriptions(invoiceId: string): Promise<string[]> {
  const r = await pool.query<{ description: string }>(
    `SELECT description FROM project_invoice_lines WHERE invoice_id=$1 ORDER BY line_number`,
    [invoiceId],
  )
  return r.rows.map((x) => x.description)
}

beforeAll(async () => {
  await server.start()
  companyId = (
    await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
      [`${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
    )
  ).rows[0]!.id
  // A real sequence row, otherwise nextDocumentNumber falls back to a timestamp and cannot show a burned number.
  await pool.query(
    `INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator)
     VALUES ($1, 'project_invoice', 'INV', 1, 4, true, '-')`,
    [companyId],
  )
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [EMAIL],
  )
  const userId = u.rows[0]!.id
  await pool.query(
    `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all') ON CONFLICT DO NOTHING`,
    [userId, companyId],
  )
  ctx = { auth: { companyId, userId, role: 'system_admin', module: 'all', sessionId: 'invdesc' } }
  const p = await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, created_by, client_name)
     VALUES ($1,'INVDESC-1','Description test project','ongoing',$2,'Acme Oil') RETURNING id`,
    [companyId, userId],
  )
  const c = await run(
    `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id } }`,
    {
      projectId: p.rows[0]!.id,
      input: { contractName: 'Description contract', clientName: 'Acme Oil Ltd', contractValue: 1000, currencyCode: 'USD' },
    },
  )
  expect(c.errors).toBeUndefined()
  contractId = c.data!.createProjectContract.id
})

afterAll(async () => {
  await pool.query(
    `DELETE FROM project_invoice_lines WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id=$1)`,
    [companyId],
  )
  await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM project_contracts WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM projects WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM document_sequences WHERE company_id=$1`, [companyId]).catch(() => undefined)
  await pool.query(`DELETE FROM user_company_roles WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [companyId])
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await server.stop()
  await pool.end()
})

describe('assertInvoiceLineDescription', () => {
  it('accepts exactly the limit and refuses one more, naming the line and the numbers', () => {
    expect(() => assertInvoiceLineDescription('x'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH), 1)).not.toThrow()
    expect(() =>
      assertInvoiceLineDescription('x'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH + 1), 3),
    ).toThrow(/^Line 3: the description is 2,001 characters, the limit is 2,000/)
  })

  it('counts what a person sees: an emoji or an Arabic letter is one character', () => {
    expect(() => assertInvoiceLineDescription('😀'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH), 1)).not.toThrow()
    expect(() => assertInvoiceLineDescription('ب'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH), 1)).not.toThrow()
  })

  it('leaves a missing or non-text description to the caller', () => {
    expect(() => assertInvoiceLineDescription(undefined, 1)).not.toThrow()
    expect(() => assertInvoiceLineDescription(null, 1)).not.toThrow()
  })
})

describe('the column', () => {
  it('is TEXT, not VARCHAR(500)', async () => {
    const r = await pool.query<{ data_type: string; character_maximum_length: number | null }>(
      `SELECT data_type, character_maximum_length FROM information_schema.columns
        WHERE table_name='project_invoice_lines' AND column_name='description'`,
    )
    expect(r.rows[0]).toEqual({ data_type: 'text', character_maximum_length: null })
  })
})

describe('createProjectInvoice', () => {
  it('stores a description longer than 500 characters whole (the case that used to fail)', async () => {
    const long = 'Traffic sign schedule: ' + 'reflective aluminium panel 900 mm, '.repeat(40)
    expect(long.length).toBeGreaterThan(500)
    const r = await create([line('Short one'), line(long)])
    expect(r.errors).toBeUndefined()
    const id = r.data!.createProjectInvoice.id as string
    expect(await storedDescriptions(id)).toEqual(['Short one', long])
    const read = await run(READ, { id })
    expect(read.data!.projectInvoice.lines.map((l: { description: string }) => l.description)).toEqual([
      'Short one',
      long,
    ])
  })

  it('stores a description of exactly the limit', async () => {
    const exact = 'y'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH)
    const r = await create([line(exact)])
    expect(r.errors).toBeUndefined()
    expect(await storedDescriptions(r.data!.createProjectInvoice.id)).toEqual([exact])
  })

  it('refuses one over the limit with a message naming the line, writes nothing and burns no invoice number', async () => {
    const before = await create([line('Before')])
    expect(before.errors).toBeUndefined()
    const bad = await create([line('Fine'), line('z'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH + 1))])
    expect(bad.errors?.[0]?.message).toMatch(/^Line 2: the description is 2,001 characters, the limit is 2,000/)
    expect(bad.errors?.[0]?.message).not.toMatch(/varying/)
    const after = await create([line('After')])
    expect(seq(after.data!.createProjectInvoice.invoiceNumber)).toBe(
      seq(before.data!.createProjectInvoice.invoiceNumber) + 1,
    )
    const orphan = await pool.query(
      `SELECT 1 FROM project_invoice_lines WHERE description = 'Fine'
         AND invoice_id IN (SELECT id FROM project_invoices WHERE company_id=$1)`,
      [companyId],
    )
    expect(orphan.rowCount).toBe(0)
  })
})

describe('updateProjectInvoice', () => {
  it('saves a long description on an existing line and on a new one', async () => {
    const made = await create([line('Original')])
    const id = made.data!.createProjectInvoice.id as string
    const first = (await run(READ, { id })).data!.projectInvoice.lines[0] as { id: string }
    const long = 'Detailed scope. '.repeat(100)
    expect(long.length).toBeGreaterThan(500)
    const r = await run(UPDATE, {
      id,
      lines: [
        { id: first.id, description: long },
        { description: long + 'second' },
      ],
    })
    expect(r.errors).toBeUndefined()
    expect(await storedDescriptions(id)).toEqual([long, long + 'second'])
  })

  it('refuses one over the limit, naming the line, and changes nothing', async () => {
    const made = await create([line('Keep me'), line('Keep me too')])
    const id = made.data!.createProjectInvoice.id as string
    const lines = (await run(READ, { id })).data!.projectInvoice.lines as { id: string }[]
    const r = await run(UPDATE, {
      id,
      lines: [
        { id: lines[0]!.id, description: 'Changed' },
        { id: lines[1]!.id, description: 'q'.repeat(INVOICE_LINE_DESCRIPTION_MAX_LENGTH + 1) },
      ],
    })
    expect(r.errors?.[0]?.message).toMatch(/^Line 2: the description is 2,001 characters/)
    expect(await storedDescriptions(id)).toEqual(['Keep me', 'Keep me too'])
  })
})
