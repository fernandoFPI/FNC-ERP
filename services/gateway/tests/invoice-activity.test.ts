// The Activity tab of a project invoice (playbook #199): the history is built from the invoice's own columns, its payments, the
// audit rows written for it and the rows about its lines / header flags / the retention invoice that billed it. Real Postgres
// through the real ApolloServer schema, with throwaway companies. Each edit, void, bank-account and payment-type change must leave
// its own row, a save that changes nothing must leave none, and no fact may show twice.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { mapAuditRow, INVOICE_AUDIT_ACTIONS } from '../src/lib/invoiceActivity.js'
import { summariseInvoiceEdit, LIST_LIMIT, DESCRIPTION_LIMIT } from '../src/lib/invoiceChangeSummary.js'

const PREFIX = 'G-INVACT-TEST-'
const EMAILS = {
  admin: 'g-invact-admin@fnc-erp.local',
  adminB: 'g-invact-adminb@fnc-erp.local',
  viewer: 'g-invact-viewer@fnc-erp.local',
  plain: 'g-invact-plain@fnc-erp.local',
} as const
type Who = keyof typeof EMAILS
type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyA = ''
let companyB = ''
const ids = {} as Record<Who, string>
let projectId = ''
let contractId = ''
let admin: TestCtx
let adminB: TestCtx
let viewer: TestCtx
let plain: TestCtx
const bankIds: string[] = []
const ctxOf = (who: Who, role: string, company: string): TestCtx => ({
  auth: { companyId: company, userId: ids[who], role, module: 'all', sessionId: 'invact' },
})

type GqlResult = { data?: Record<string, any> | null; errors?: readonly { message: string }[] }
async function run(ctx: TestCtx, query: string, variables?: Record<string, unknown>): Promise<GqlResult> {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as GqlResult
}
const msg = (r: GqlResult) => r.errors?.map((e) => e.message).join('; ') ?? ''

const CREATE_INV = `mutation C($contractId: ID!, $input: ProjectInvoiceInput!) { createProjectInvoice(contractId: $contractId, input: $input) { id invoiceNumber } }`
const UPDATE_INV = `mutation U($id: ID!, $dueDate: String, $retentionPct: Float, $lines: [InvoiceLineEditInput!], $billToAddress: String) {
  updateProjectInvoice(id: $id, dueDate: $dueDate, retentionPct: $retentionPct, lines: $lines, billToAddress: $billToAddress) { id grossTotal } }`
const VOID = `mutation V($id: ID!, $reason: String) { voidProjectInvoice(id: $id, reason: $reason) { id status } }`
const BANK = `mutation B($invoiceId: ID!, $bankAccountId: ID) { setInvoiceBankAccount(invoiceId: $invoiceId, bankAccountId: $bankAccountId) }`
const PTYPE = `mutation P($invoiceId: ID!, $paymentType: String!) { setInvoicePaymentType(invoiceId: $invoiceId, paymentType: $paymentType) }`
const PAY = `mutation Y($invoiceId: ID!, $paymentDate: String!, $amount: Float!, $paymentMethod: String, $paymentReference: String) {
  recordInvoicePayment(invoiceId: $invoiceId, paymentDate: $paymentDate, amount: $amount, paymentMethod: $paymentMethod, paymentReference: $paymentReference) { id } }`
const BILL = `mutation R($contractId: ID!) { createRetentionInvoices(contractId: $contractId) { id invoiceNumber } }`
const ACTIVITY = `query A($id: ID!) { invoiceActivity(invoiceId: $id) { id kind at userName data } }`

interface Entry {
  id: string
  kind: string
  at: string
  userName: string | null
  data: Record<string, any>
}
async function activity(id: string, ctx: TestCtx = admin): Promise<Entry[]> {
  const r = await run(ctx, ACTIVITY, { id })
  expect(r.errors, msg(r)).toBeUndefined()
  return (r.data!.invoiceActivity as { id: string; kind: string; at: string; userName: string | null; data: string }[]).map((e) => ({
    ...e,
    data: JSON.parse(e.data) as Record<string, any>,
  }))
}
const ofKind = (es: Entry[], kind: string) => es.filter((e) => e.kind === kind)

async function newInvoice(opts: { lines?: { description: string; qty: number; unitCost: number }[]; retentionPct?: number } = {}) {
  const r = await run(admin, CREATE_INV, {
    contractId,
    input: {
      billingMethod: 'fixed',
      dueDate: '2026-12-01',
      retentionPct: opts.retentionPct ?? 0.1,
      lines: (opts.lines ?? [{ description: 'Works', qty: 1, unitCost: 100 }]).map((l) => ({ ...l, sourceType: 'manual' })),
    },
  })
  expect(r.errors, msg(r)).toBeUndefined()
  return { id: r.data!.createProjectInvoice.id as string, number: r.data!.createProjectInvoice.invoiceNumber as string }
}
const lineRows = async (invoiceId: string) =>
  (await pool.query<{ id: string; description: string; line_number: number }>(
    `SELECT id, description, line_number FROM project_invoice_lines WHERE invoice_id=$1 ORDER BY line_number`,
    [invoiceId],
  )).rows
const auditCount = async (invoiceId: string, action?: string) =>
  Number((await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM audit_log WHERE table_name='project_invoices' AND record_id=$1 AND ($2::text IS NULL OR action=$2)`,
    [invoiceId, action ?? null],
  )).rows[0]!.n)
async function bank(name: string): Promise<string> {
  const id = (await pool.query<{ id: string }>(
    `INSERT INTO bank_accounts (account_name, bank_name, currency_code) VALUES ($1,$2,'USD') RETURNING id`,
    [`${PREFIX}${name}`, `${PREFIX}Bank`],
  )).rows[0]!.id
  bankIds.push(id)
  return id
}

async function cleanup(): Promise<void> {
  const cs = [companyA, companyB].filter(Boolean)
  if (cs.length) {
    await pool.query(`DELETE FROM audit_log WHERE company_id = ANY($1::uuid[])`, [cs]).catch(() => undefined)
    await pool.query(`DELETE FROM project_invoice_payments WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id = ANY($1::uuid[]))`, [cs])
    await pool.query(`DELETE FROM project_invoice_header_flags WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id = ANY($1::uuid[]))`, [cs])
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
  await pool.query(`DELETE FROM bank_accounts WHERE account_name LIKE $1`, [`${PREFIX}%`]).catch(() => undefined)
}

beforeAll(async () => {
  await server.start()
  // a run that died half way must not poison this one: leftovers are found by the name prefix
  const old = await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name LIKE $1`, [`${PREFIX}%`])
  for (const o of old.rows) {
    companyA = o.id
    companyB = ''
    await cleanup()
  }
  companyA = ''
  const mk = async (tag: string) =>
    (await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
      [`${PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
    )).rows[0]!.id
  companyA = await mk('A')
  companyB = await mk('B')
  for (const c of [companyA, companyB])
    await pool.query(
      `INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator) VALUES ($1,'project_invoice','INV',1,4,true,'-')`,
      [c],
    )
  for (const [who, email] of Object.entries(EMAILS) as [Who, string][]) {
    ids[who] = (await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used') ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [email],
    )).rows[0]!.id
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`, [
      ids[who],
      who === 'adminB' ? companyB : companyA,
      who === 'admin' || who === 'adminB' ? 'system_admin' : 'user',
    ])
  }
  await pool.query(
    `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,'projects.invoices.view','view')
     ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
    [ids.viewer, companyA],
  )
  admin = ctxOf('admin', 'system_admin', companyA)
  adminB = ctxOf('adminB', 'system_admin', companyB)
  viewer = ctxOf('viewer', 'user', companyA)
  plain = ctxOf('plain', 'user', companyA)
  projectId = (await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'INVACT-1','Invoice activity project','ongoing',$2,'Acme') RETURNING id`,
    [companyA, ids.admin],
  )).rows[0]!.id
  const c = await run(
    admin,
    `mutation($projectId: ID!, $input: ProjectContractInput!) { createProjectContract(projectId: $projectId, input: $input) { id } }`,
    { projectId, input: { contractName: 'Contract A', clientName: 'Acme', contractValue: 5000, currencyCode: 'USD' } },
  )
  expect(c.errors, msg(c)).toBeUndefined()
  contractId = c.data!.createProjectContract.id
})

afterAll(async () => {
  await cleanup()
  await server.stop()
  await pool.end()
})

// ── the rules alone ──────────────────────────────────────────────────────────────────────────────────────────────────────
describe('summariseInvoiceEdit (what an edit changed)', () => {
  const head = {
    invoice_date: '2026-12-01', due_date: '2026-12-10', currency_code: 'USD', client_contract_no: 'PO-1', bill_to_address: 'A',
    deliver_to_address: null, delivery_date: null, period_of_performance: null, retention_pct: '0.1000',
    gross_total: '100.0000', retention_amount: '10.0000', net_payable: '90.0000',
  }
  const line = (id: string, over: Record<string, unknown> = {}) => ({ id, description: `Item ${id}`, qty: '1.0000', unit_cost: '100.0000', uom: null, ...over })

  it('says nothing changed when nothing did, including an empty text against none and a rounding speck', () => {
    expect(summariseInvoiceEdit(head, { ...head, deliver_to_address: '  ', gross_total: '100.00001' }, [line('a')], [line('a', { qty: '1.00001' })])).toBeNull()
  })
  it('lists a header field that changed with both values, empty as null', () => {
    const s = summariseInvoiceEdit(head, { ...head, due_date: '2026-12-31', bill_to_address: '' }, [line('a')], [line('a')])!
    expect(s.fields).toEqual({ due_date: { from: '2026-12-10', to: '2026-12-31' }, bill_to_address: { from: 'A', to: null } })
  })
  it('lists the retention percentage and a moved total as plain numbers', () => {
    const s = summariseInvoiceEdit(head, { ...head, retention_pct: '0.0500', gross_total: '250.5000', net_payable: '90.0000' }, [line('a')], [line('a')])!
    expect(s.fields.retention_pct).toEqual({ from: '0.1', to: '0.05' })
    expect(s.totals).toEqual({ gross_total: { from: '100', to: '250.5' } })
  })
  it('finds a line added, one removed and one changed, matching by id', () => {
    const s = summariseInvoiceEdit(head, head, [line('a'), line('b')], [line('a', { qty: '3.0000' }), line('c', { description: 'Gasket', unit_cost: '10.0000', qty: '2.0000', uom: 'Ea' })])!
    expect(s.lines.added.map((l) => l.description)).toEqual(['Gasket'])
    expect(s.lines.added[0]).toMatchObject({ qty: '2', unitCost: '10', unit: 'Ea' })
    expect(s.lines.removed.map((l) => l.description)).toEqual(['Item b'])
    expect(s.lines.changed).toHaveLength(1)
    expect(s.lines.changed[0]).toMatchObject({ description: 'Item a', from: { qty: '1' }, to: { qty: '3' } })
  })
  it('a unit, a description or a unit cost alone is a change of that line', () => {
    for (const over of [{ uom: 'M' }, { description: 'Other' }, { unit_cost: '101.0000' }]) {
      const s = summariseInvoiceEdit(head, head, [line('a')], [line('a', over)])!
      expect(s.lines.changed).toHaveLength(1)
    }
  })
  it('cuts a long description and a long list, and says how many more there were', () => {
    const many = Array.from({ length: LIST_LIMIT + 5 }, (_, i) => line(`n${i}`, { description: 'x'.repeat(DESCRIPTION_LIMIT + 30) }))
    const s = summariseInvoiceEdit(head, head, [], many)!
    expect(s.lines.added).toHaveLength(LIST_LIMIT)
    expect(s.lines.more.added).toBe(5)
    expect([...s.lines.added[0]!.description]).toHaveLength(DESCRIPTION_LIMIT + 3)
    expect(s.lines.added[0]!.description.endsWith('...')).toBe(true)
  })
  it('counts an emoji or an Arabic letter as one character when cutting', () => {
    const s = summariseInvoiceEdit(head, head, [], [line('z', { description: 'ب'.repeat(DESCRIPTION_LIMIT + 5) })])!
    expect([...s.lines.added[0]!.description]).toHaveLength(DESCRIPTION_LIMIT + 3)
  })
})

describe('mapAuditRow (one audit row into a kind)', () => {
  const m = (action: string, newValues: unknown = null, oldValues: unknown = null) => mapAuditRow({ action, new_values: newValues, old_values: oldValues })
  it('words each status move', () => {
    expect(m('UPDATE', { status: 'review' })!.kind).toBe('submitted')
    expect(m('UPDATE', { status: 'approved' })!.kind).toBe('approved')
    expect(m('UPDATE', { status: 'issued' })!.kind).toBe('issued')
    expect(m('UPDATE', { status: 'cancelled' })!.kind).toBe('cancelled')
    expect(JSON.parse(m('UPDATE', { status: 'void', void_reason: 'Dup' })!.data)).toEqual({ reason: 'Dup' })
  })
  it('a rejection carries its reason and counts, and a draft move without a reason is not one', () => {
    const r = m('UPDATE', { status: 'draft', rejection_reason: 'Wrong qty', lines_flagged: 2, header_fields_flagged: 1 })!
    expect(r.kind).toBe('rejected')
    expect(JSON.parse(r.data)).toEqual({ reason: 'Wrong qty', linesFlagged: 2, headerFieldsFlagged: 1 })
    expect(m('UPDATE', { status: 'draft' })!.kind).toBe('other')
  })
  it('the print attachment: a file id is set, null is removed', () => {
    expect(m('UPDATE', { print_attachment_file_id: 'f1' })!.kind).toBe('attachment_set')
    expect(m('UPDATE', { print_attachment_file_id: null })!.kind).toBe('attachment_removed')
  })
  it('a CREATE row is not an entry (the invoice columns say "created")', () => {
    expect(m('CREATE', { retention_invoice: true })).toBeNull()
  })
  it('the new actions and the old data correction', () => {
    expect(m(INVOICE_AUDIT_ACTIONS.edited, { fields: {} })!.kind).toBe('edited')
    expect(JSON.parse(m(INVOICE_AUDIT_ACTIONS.bankAccount, { label: 'B - 2' }, { label: 'B - 1' })!.data)).toEqual({ from: 'B - 1', to: 'B - 2' })
    expect(JSON.parse(m(INVOICE_AUDIT_ACTIONS.paymentType, { payment_type: 'cash' }, { payment_type: 'wire_transfer' })!.data)).toEqual({ from: 'wire_transfer', to: 'cash' })
    expect(JSON.parse(m(INVOICE_AUDIT_ACTIONS.bankAccountDataFix, { reason: 'Missing' })!.data)).toMatchObject({ correction: true, reason: 'Missing' })
  })
  it('keeps a row it cannot word, under the action name, instead of hiding it', () => {
    const o = m('SOMETHING_NEW', { a: 1 })!
    expect(o.kind).toBe('other')
    expect(JSON.parse(o.data)).toEqual({ action: 'SOMETHING_NEW' })
  })
})

// ── through the real mutations and the real schema ───────────────────────────────────────────────────────────────────────
describe('invoiceActivity: created', () => {
  it('shows who created the invoice and when, from the invoice itself (no audit row needed)', async () => {
    const inv = await newInvoice()
    const es = await activity(inv.id)
    const created = ofKind(es, 'created')
    expect(created).toHaveLength(1)
    expect(created[0]!.userName).toBe(EMAILS.admin)
    expect(created[0]!.data).toMatchObject({ invoiceNumber: inv.number, retentionInvoice: false, sourceNumbers: [] })
    expect(created[0]!.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/)
  })
  it('an invoice made before any history row existed still has its "created" entry', async () => {
    const inv = await newInvoice()
    await pool.query(`DELETE FROM audit_log WHERE record_id=$1`, [inv.id])
    expect(ofKind(await activity(inv.id), 'created')).toHaveLength(1)
  })
})

describe('invoiceActivity: edits', () => {
  it('records what an edit changed: header fields, totals and each line added, removed or changed', async () => {
    const inv = await newInvoice({ lines: [{ description: 'Pipes', qty: 1, unitCost: 100 }, { description: 'Valves', qty: 2, unitCost: 50 }] })
    const [pipes] = await lineRows(inv.id)
    const r = await run(admin, UPDATE_INV, {
      id: inv.id,
      dueDate: '2026-12-31',
      retentionPct: 0.05,
      lines: [{ id: pipes!.id, description: 'Pipes', qty: 3, unitCost: 100 }, { description: 'Gasket', qty: 2, unitCost: 10 }],
    })
    expect(r.errors, msg(r)).toBeUndefined()
    const edited = ofKind(await activity(inv.id), 'edited')
    expect(edited).toHaveLength(1)
    const d = edited[0]!.data
    expect(edited[0]!.userName).toBe(EMAILS.admin)
    expect(d.fields.due_date).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(d.fields.retention_pct).toEqual({ from: '0.1', to: '0.05' })
    expect(d.totals.gross_total).toEqual({ from: '200', to: '320' })
    expect(d.lines.added.map((l: any) => l.description)).toEqual(['Gasket'])
    expect(d.lines.removed.map((l: any) => l.description)).toEqual(['Valves'])
    expect(d.lines.changed).toHaveLength(1)
    expect(d.lines.changed[0]).toMatchObject({ description: 'Pipes', from: { qty: '1' }, to: { qty: '3' } })
    expect(d.currencyCode).toBe('USD')
  })
  it('a save that changed nothing leaves no history row', async () => {
    const inv = await newInvoice()
    const before = await auditCount(inv.id, INVOICE_AUDIT_ACTIONS.edited)
    const r = await run(admin, UPDATE_INV, { id: inv.id, dueDate: '2026-12-01' })
    expect(r.errors, msg(r)).toBeUndefined()
    expect(await auditCount(inv.id, INVOICE_AUDIT_ACTIONS.edited)).toBe(before)
    expect(ofKind(await activity(inv.id), 'edited')).toHaveLength(0)
  })
  it('two edits are two entries, each against what the other left', async () => {
    const inv = await newInvoice()
    await run(admin, UPDATE_INV, { id: inv.id, dueDate: '2026-12-05' })
    await run(admin, UPDATE_INV, { id: inv.id, dueDate: '2026-12-09' })
    const edited = ofKind(await activity(inv.id), 'edited')
    expect(edited).toHaveLength(2)
    const pairs = edited.map((e) => `${e.data.fields.due_date.from}>${e.data.fields.due_date.to}`).sort()
    expect(pairs).toEqual(['2026-12-01>2026-12-05', '2026-12-05>2026-12-09'])
  })
  it('a refused edit (a bad currency change on an issued invoice) writes nothing', async () => {
    const inv = await newInvoice()
    await pool.query(`UPDATE project_invoices SET status='issued' WHERE id=$1`, [inv.id])
    const before = await auditCount(inv.id)
    const r = await run(admin, `mutation($id: ID!) { updateProjectInvoice(id: $id, currencyCode: "EUR") { id } }`, { id: inv.id })
    expect(msg(r)).toMatch(/draft/i)
    expect(await auditCount(inv.id)).toBe(before)
  })
})

describe('invoiceActivity: status moves, void, bank account, payment type', () => {
  it('a void keeps its reason and who voided it', async () => {
    const inv = await newInvoice()
    const r = await run(admin, VOID, { id: inv.id, reason: ' Duplicate of INV-9 ' })
    expect(r.errors, msg(r)).toBeUndefined()
    const v = ofKind(await activity(inv.id), 'voided')
    expect(v).toHaveLength(1)
    expect(v[0]!.data).toEqual({ reason: 'Duplicate of INV-9' })
    expect(v[0]!.userName).toBe(EMAILS.admin)
    const row = (await pool.query(`SELECT old_values FROM audit_log WHERE record_id=$1 AND new_values->>'status'='void'`, [inv.id])).rows[0]
    expect(row.old_values).toEqual({ status: 'draft' })
  })
  it('a refused void (an issued invoice) writes nothing', async () => {
    const inv = await newInvoice()
    await pool.query(`UPDATE project_invoices SET status='issued' WHERE id=$1`, [inv.id])
    const before = await auditCount(inv.id)
    expect(msg(await run(admin, VOID, { id: inv.id }))).toMatch(/cannot be voided/i)
    expect(await auditCount(inv.id)).toBe(before)
  })
  it('choosing a bank account records the account by name, changing it records both, choosing the same one records nothing', async () => {
    const inv = await newInvoice()
    const b1 = await bank('One')
    const b2 = await bank('Two')
    expect((await run(admin, BANK, { invoiceId: inv.id, bankAccountId: b1 })).errors).toBeUndefined()
    expect((await run(admin, BANK, { invoiceId: inv.id, bankAccountId: b1 })).errors).toBeUndefined()
    expect((await run(admin, BANK, { invoiceId: inv.id, bankAccountId: b2 })).errors).toBeUndefined()
    expect((await run(admin, BANK, { invoiceId: inv.id, bankAccountId: null })).errors).toBeUndefined()
    const es = ofKind(await activity(inv.id), 'bank_account')
    expect(es).toHaveLength(3)
    const seq = es.map((e) => `${e.data.from}>${e.data.to}`).sort()
    expect(seq).toEqual(
      [`null>${PREFIX}Bank - ${PREFIX}One`, `${PREFIX}Bank - ${PREFIX}One>${PREFIX}Bank - ${PREFIX}Two`, `${PREFIX}Bank - ${PREFIX}Two>null`].sort(),
    )
  })
  it('the payment type: a change records both values, the same value records nothing, a refused one records nothing', async () => {
    const inv = await newInvoice()
    expect((await run(admin, PTYPE, { invoiceId: inv.id, paymentType: 'wire_transfer' })).errors).toBeUndefined()
    expect((await run(admin, PTYPE, { invoiceId: inv.id, paymentType: 'cash' })).errors).toBeUndefined()
    expect(msg(await run(admin, PTYPE, { invoiceId: inv.id, paymentType: 'bitcoin' }))).toMatch(/invalid payment type/i)
    const es = ofKind(await activity(inv.id), 'payment_type')
    expect(es).toHaveLength(1)
    expect(es[0]!.data).toEqual({ from: 'wire_transfer', to: 'cash' })
  })
  it('a bank account change on an issued invoice is refused and recorded nowhere', async () => {
    const inv = await newInvoice()
    await pool.query(`UPDATE project_invoices SET status='issued' WHERE id=$1`, [inv.id])
    const b = await bank('Late')
    const before = await auditCount(inv.id)
    expect(msg(await run(admin, BANK, { invoiceId: inv.id, bankAccountId: b }))).toMatch(/cannot change bank account/i)
    expect(await auditCount(inv.id)).toBe(before)
  })
})

describe('invoiceActivity: payments', () => {
  it('shows every payment, including one recorded before this history existed, with who and the details', async () => {
    const inv = await newInvoice({ lines: [{ description: 'Works', qty: 1, unitCost: 1000 }], retentionPct: 0 })
    await pool.query(`UPDATE project_invoices SET status='issued' WHERE id=$1`, [inv.id])
    await pool.query(
      `INSERT INTO project_invoice_payments (invoice_id, payment_date, amount, currency_code, payment_method, payment_reference, created_by, created_at)
       VALUES ($1,'2026-11-01',100,'USD','cash','OLD-1',$2,'2026-11-01T10:00:00Z')`,
      [inv.id, ids.viewer],
    )
    const r = await run(admin, PAY, { invoiceId: inv.id, paymentDate: '2026-12-02', amount: 250.5, paymentMethod: 'wire', paymentReference: 'TT-77' })
    expect(r.errors, msg(r)).toBeUndefined()
    const pays = ofKind(await activity(inv.id), 'payment')
    expect(pays).toHaveLength(2)
    const newest = pays[0]!
    expect(newest.data).toMatchObject({ amount: '250.5000', currencyCode: 'USD', paymentDate: '2026-12-02', method: 'wire', reference: 'TT-77' })
    expect(newest.userName).toBe(EMAILS.admin)
    expect(pays[1]!.data).toMatchObject({ amount: '100.0000', reference: 'OLD-1' })
    expect(pays[1]!.userName).toBe(EMAILS.viewer)
    expect(pays[1]!.at).toBe('2026-11-01T10:00:00.000000Z')
  })
})

describe('invoiceActivity: nothing shows twice, and older rows still show', () => {
  it('"issued" comes from the audit row when there is one and from the invoice columns when there is not', async () => {
    const inv = await newInvoice()
    await pool.query(`UPDATE project_invoices SET status='issued', issued_by=$2, issued_at='2026-12-03T09:00:00Z' WHERE id=$1`, [inv.id, ids.viewer])
    let issued = ofKind(await activity(inv.id), 'issued')
    expect(issued).toHaveLength(1)
    expect(issued[0]!.userName).toBe(EMAILS.viewer)
    expect(issued[0]!.at).toBe('2026-12-03T09:00:00.000000Z')
    await pool.query(
      `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values, created_at) VALUES ($1,$2,'UPDATE','project_invoices',$3,'{"status":"issued"}','2026-12-03T09:00:01Z')`,
      [ids.admin, companyA, inv.id],
    )
    issued = ofKind(await activity(inv.id), 'issued')
    expect(issued).toHaveLength(1)
    expect(issued[0]!.userName).toBe(EMAILS.admin)
  })
  it('a rejection shows once: the audit row when there is one, the invoice columns when there is not', async () => {
    const inv = await newInvoice()
    await pool.query(`UPDATE project_invoices SET rejected_by=$2, rejected_at='2026-12-04T09:00:00Z', rejection_reason='Wrong qty' WHERE id=$1`, [inv.id, ids.viewer])
    let rej = ofKind(await activity(inv.id), 'rejected')
    expect(rej).toHaveLength(1)
    expect(rej[0]!.data).toMatchObject({ reason: 'Wrong qty' })
    await pool.query(
      `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values) VALUES ($1,$2,'UPDATE','project_invoices',$3,'{"status":"review"}','{"status":"draft","rejection_reason":"Wrong qty","lines_flagged":2,"header_fields_flagged":1}')`,
      [ids.admin, companyA, inv.id],
    )
    rej = ofKind(await activity(inv.id), 'rejected')
    expect(rej).toHaveLength(1)
    expect(rej[0]!.data).toMatchObject({ reason: 'Wrong qty', linesFlagged: 2, headerFieldsFlagged: 1 })
  })
  it('a status row, an unknown row and a print attachment each show once', async () => {
    const inv = await newInvoice()
    for (const nv of ['{"status":"review"}', '{"status":"approved"}', '{"print_attachment_file_id":"abc"}', '{"print_attachment_file_id":null}', '{"x":1}']) {
      await pool.query(
        `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values) VALUES ($1,$2,'UPDATE','project_invoices',$3,$4::jsonb)`,
        [ids.admin, companyA, inv.id, nv],
      )
    }
    const es = await activity(inv.id)
    expect(ofKind(es, 'submitted')).toHaveLength(1)
    expect(ofKind(es, 'approved')).toHaveLength(1)
    expect(ofKind(es, 'attachment_set')).toHaveLength(1)
    expect(ofKind(es, 'attachment_removed')).toHaveLength(1)
    expect(ofKind(es, 'other')).toHaveLength(1)
  })
  it('a fixed flag on a line and on a header field shows, and a flag of a line of another invoice does not', async () => {
    const inv = await newInvoice({ lines: [{ description: 'Pipes', qty: 1, unitCost: 100 }, { description: 'Valves', qty: 1, unitCost: 10 }] })
    const other = await newInvoice()
    const [, valves] = await lineRows(inv.id)
    const [otherLine] = await lineRows(other.id)
    const ins = (table: string, recordId: string, nv: object, company = companyA) =>
      pool.query(`INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values) VALUES ($1,$2,'UPDATE',$3,$4,$5::jsonb)`, [ids.admin, company, table, recordId, JSON.stringify(nv)])
    await ins('project_invoice_lines', valves!.id, { flag_resolved: true })
    await ins('project_invoice_lines', otherLine!.id, { flag_resolved: true })
    await ins('project_invoice_header_flags', inv.id, { field: 'due_date', flag_resolved: true })
    const es = ofKind(await activity(inv.id), 'flag_confirmed')
    expect(es).toHaveLength(2)
    expect(es.find((e) => e.data.target === 'line')!.data).toEqual({ target: 'line', lineNumber: 2, description: 'Valves' })
    expect(es.find((e) => e.data.target === 'header')!.data).toEqual({ target: 'header', field: 'due_date' })
  })
})

describe('invoiceActivity: retention invoices', () => {
  it('the retention invoice says it is one and names the invoices it billed, once; each billed invoice says who billed its retention', async () => {
    await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [companyA]).catch(() => undefined)
    const a = await newInvoice({ retentionPct: 0.1 })
    const b = await newInvoice({ retentionPct: 0.1 })
    await pool.query(`UPDATE project_invoices SET status='issued' WHERE id = ANY($1::uuid[])`, [[a.id, b.id]])
    const billed = await run(admin, BILL, { contractId })
    expect(billed.errors, msg(billed)).toBeUndefined()
    const ri = billed.data!.createRetentionInvoices[0] as { id: string; invoiceNumber: string }
    const riEs = await activity(ri.id)
    expect(ofKind(riEs, 'created')).toHaveLength(1)
    expect(ofKind(riEs, 'created')[0]!.data).toMatchObject({ retentionInvoice: true, sourceNumbers: [a.number, b.number].sort() })
    for (const src of [a, b]) {
      const bd = ofKind(await activity(src.id), 'retention_billed')
      expect(bd).toHaveLength(1)
      expect(bd[0]!.data).toMatchObject({ invoiceNumber: ri.invoiceNumber, currencyCode: 'USD' })
      expect(bd[0]!.userName).toBe(EMAILS.admin)
    }
  })
})

describe('invoiceActivity: order, access and company', () => {
  it('newest first, and the order is the same on every load', async () => {
    const inv = await newInvoice()
    await run(admin, UPDATE_INV, { id: inv.id, billToAddress: 'New address' })
    await run(admin, PTYPE, { invoiceId: inv.id, paymentType: 'cash' })
    const a = await activity(inv.id)
    expect(a.map((e) => e.kind)).toEqual(['payment_type', 'edited', 'created'])
    const times = a.map((e) => e.at)
    expect([...times].sort().reverse()).toEqual(times)
    expect((await activity(inv.id)).map((e) => e.id)).toEqual(a.map((e) => e.id))
  })
  it('whoever can open the invoice can read it; someone with no invoice right is refused', async () => {
    const inv = await newInvoice()
    expect(ofKind(await activity(inv.id, viewer), 'created')).toHaveLength(1)
    const r = await run(plain, ACTIVITY, { id: inv.id })
    expect(msg(r)).toMatch(/projects\.invoices/)
  })
  it("another company's invoice is empty, and another company's rows with the same ids are not shown", async () => {
    const inv = await newInvoice()
    expect(await activity(inv.id, adminB)).toEqual([])
    await pool.query(
      `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values) VALUES ($1,$2,'UPDATE','project_invoices',$3,'{"status":"approved"}')`,
      [ids.adminB, companyB, inv.id],
    )
    expect(ofKind(await activity(inv.id), 'approved')).toHaveLength(0)
  })
  it("another company's rows about this invoice's lines and header fields are not shown either", async () => {
    const inv = await newInvoice()
    const [theLine] = await lineRows(inv.id)
    const ins = (table: string, recordId: string, nv: object) =>
      pool.query(`INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values) VALUES ($1,$2,'UPDATE',$3,$4,$5::jsonb)`, [ids.adminB, companyB, table, recordId, JSON.stringify(nv)])
    await ins('project_invoice_lines', theLine!.id, { flag_resolved: true })
    await ins('project_invoice_header_flags', inv.id, { field: 'due_date', flag_resolved: true })
    expect(ofKind(await activity(inv.id), 'flag_confirmed')).toHaveLength(0)
    // and the same rows filed under this company do show, so the test above is not passing because nothing is read
    await pool.query(`INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, new_values) VALUES ($1,$2,'UPDATE','project_invoice_lines',$3,'{"flag_resolved":true}')`, [ids.admin, companyA, theLine!.id])
    expect(ofKind(await activity(inv.id), 'flag_confirmed')).toHaveLength(1)
  })
  it('entries made at the same instant come in the same fixed order on every load (newer id first)', async () => {
    const inv = await newInvoice()
    const at = '2030-01-01T00:00:00Z'
    for (const [id, status] of [['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'approved'], ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'issued']]) {
      await pool.query(
        `INSERT INTO audit_log (id, user_id, company_id, action, table_name, record_id, new_values, created_at) VALUES ($1,$2,$3,'UPDATE','project_invoices',$4,$5::jsonb,$6)`,
        [id, ids.admin, companyA, inv.id, JSON.stringify({ status }), at],
      )
    }
    const es = await activity(inv.id)
    expect(es.slice(0, 2).map((e) => e.id)).toEqual(['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'])
    expect((await activity(inv.id)).map((e) => e.id)).toEqual(es.map((e) => e.id))
  })
  it('a malformed id is an empty list, not a database error', async () => {
    expect(await activity('not-a-uuid')).toEqual([])
    expect(await activity('00000000-0000-0000-0000-000000000000')).toEqual([])
  })
})
