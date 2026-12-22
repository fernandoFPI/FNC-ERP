// The journal of a RETENTION INVOICE (playbook #196). The invoice that held the retention booked
// Dr AR (net), Dr Retention Receivable (retention), Cr Revenue (gross). When the retention is billed later the retention invoice
// must move it into Accounts Receivable (Dr AR, Cr Retention Receivable) and book NO revenue again, or the revenue is counted twice
// and Retention Receivable never clears. Real Postgres, the producer called directly (as the payroll journal test does).
import { describe, it, expect, afterAll } from 'vitest'
import { pool, upsertCompanyPostingAccount, PostingAccountNotConfiguredError } from '@fnc-erp/db'
import { createInvoiceJournal } from '../src/jobs/outbox-processor.js'

const NAME_PREFIX = 'WRK-RETJ-TEST-'
const EMAIL = 'wrk-retj-test@fnc-erp.local'

interface Fixture {
  companyId: string
  userId: string
  projectId: string
  contractId: string
  ar: string
  revenue: string
  retention: string
}

async function fixture(configureRetention = true): Promise<Fixture> {
  const companyId = (
    await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
      [`${NAME_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
    )
  ).rows[0]!.id
  const userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  const acc = await pool.query<{ id: string }>(
    `INSERT INTO chart_of_accounts (company_id, code, name, account_type, is_postable, is_active) VALUES
       ($1,'1210','Accounts Receivable','asset',true,true),
       ($1,'4100','Project Revenue','revenue',true,true),
       ($1,'1220','Retention Receivable','asset',true,true) RETURNING id`,
    [companyId],
  )
  const [ar, revenue, retention] = acc.rows.map((r) => r.id) as [string, string, string]
  await upsertCompanyPostingAccount(companyId, 'ar', null, ar, userId)
  await upsertCompanyPostingAccount(companyId, 'revenue_project', null, revenue, userId)
  if (configureRetention) await upsertCompanyPostingAccount(companyId, 'retention_receivable', null, retention, userId)
  const projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'WRKRET-1','Journal project','approved',$2,'Acme') RETURNING id`,
      [companyId, userId],
    )
  ).rows[0]!.id
  const contractId = (
    await pool.query<{ id: string }>(
      `INSERT INTO project_contracts (company_id, project_id, contract_number, contract_name, client_name, contract_value, currency_code, contract_date, status, created_by)
       VALUES ($1,$2,'WRK-C1','Contract','Acme',5000,'USD',CURRENT_DATE,'active',$3) RETURNING id`,
      [companyId, projectId, userId],
    )
  ).rows[0]!.id
  return { companyId, userId, projectId, contractId, ar, revenue, retention }
}

async function invoice(f: Fixture, o: { number: string; gross: number; retention: number; net: number; isRetentionInvoice: boolean }): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO project_invoices (company_id, project_id, contract_id, invoice_number, billing_method, display_mode, gross_total,
       retention_amount, net_payable, currency_code, status, invoice_date, due_date, created_by, is_retention_invoice)
     VALUES ($1,$2,$3,$4,'fixed_lump_sum','detailed',$5,$6,$7,'USD','issued',NOW(),CURRENT_DATE+30,$8,$9) RETURNING id`,
    [f.companyId, f.projectId, f.contractId, o.number, o.gross, o.retention, o.net, f.userId, o.isRetentionInvoice],
  )
  return r.rows[0]!.id
}

const post = (f: Fixture, id: string, gross: number, retention: number, net: number) =>
  createInvoiceJournal({ company_id: f.companyId, invoice_id: id, gross_total: gross, retention_amount: retention, net_payable: net, currency_code: 'USD', invoice_date: '2031-01-01' })

async function linesOf(invoiceId: string) {
  const r = await pool.query<{ account_id: string; debit: string; credit: string; analytic_account_id: string | null }>(
    `SELECT jl.account_id, jl.debit, jl.credit, jl.analytic_account_id
       FROM project_invoices pi JOIN journal_lines jl ON jl.journal_entry_id = pi.journal_entry_id WHERE pi.id = $1`,
    [invoiceId],
  )
  return r.rows.map((l) => ({ account: l.account_id, debit: parseFloat(l.debit), credit: parseFloat(l.credit), analytic: l.analytic_account_id }))
}
const sum = (rows: { debit: number; credit: number }[], k: 'debit' | 'credit') => rows.reduce((s, l) => s + l[k], 0)

async function cleanup(f: Fixture): Promise<void> {
  await pool.query(`UPDATE project_invoices SET journal_entry_id=NULL WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE company_id=$1)`, [f.companyId])
  await pool.query(`DELETE FROM journal_entries WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM project_contracts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM projects WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM company_posting_accounts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM chart_of_accounts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [f.companyId])
}

afterAll(async () => {
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

describe('the journal of an invoice that holds retention, and of the invoice that bills it', () => {
  it('the invoice that holds the retention is unchanged: Dr AR net, Dr Retention Receivable, Cr Revenue gross', async () => {
    const f = await fixture()
    try {
      const id = await invoice(f, { number: 'WRK-1', gross: 1000, retention: 100, net: 900, isRetentionInvoice: false })
      await post(f, id, 1000, 100, 900)
      const l = await linesOf(id)
      expect(l).toHaveLength(3)
      expect(l.find((x) => x.account === f.ar)).toMatchObject({ debit: 900, credit: 0 })
      expect(l.find((x) => x.account === f.retention)).toMatchObject({ debit: 100, credit: 0 })
      expect(l.find((x) => x.account === f.revenue)).toMatchObject({ debit: 0, credit: 1000 })
      expect(sum(l, 'debit')).toBe(sum(l, 'credit'))
    } finally {
      await cleanup(f)
    }
  })

  it('a retention invoice debits AR and CREDITS Retention Receivable: no revenue line at all', async () => {
    const f = await fixture()
    try {
      const id = await invoice(f, { number: 'WRK-R1', gross: 100, retention: 0, net: 100, isRetentionInvoice: true })
      await post(f, id, 100, 0, 100)
      const l = await linesOf(id)
      expect(l).toHaveLength(2)
      expect(l.find((x) => x.account === f.ar)).toMatchObject({ debit: 100, credit: 0 })
      expect(l.find((x) => x.account === f.retention)).toMatchObject({ debit: 0, credit: 100, analytic: null })
      expect(l.find((x) => x.account === f.revenue)).toBeUndefined()
      expect(sum(l, 'debit')).toBe(sum(l, 'credit'))
    } finally {
      await cleanup(f)
    }
  })

  it('across both invoices Retention Receivable nets to zero and revenue is counted once', async () => {
    const f = await fixture()
    try {
      const a = await invoice(f, { number: 'WRK-A', gross: 1000, retention: 100, net: 900, isRetentionInvoice: false })
      const b = await invoice(f, { number: 'WRK-B', gross: 100, retention: 0, net: 100, isRetentionInvoice: true })
      await post(f, a, 1000, 100, 900)
      await post(f, b, 100, 0, 100)
      const all = [...(await linesOf(a)), ...(await linesOf(b))]
      const net = (acct: string) => sum(all.filter((x) => x.account === acct), 'debit') - sum(all.filter((x) => x.account === acct), 'credit')
      expect(net(f.retention)).toBe(0)
      expect(net(f.revenue)).toBe(-1000)
      expect(net(f.ar)).toBe(1000)
    } finally {
      await cleanup(f)
    }
  })

  it('a retention invoice needs the Retention Receivable account and says so, posting nothing, when it is not set', async () => {
    const f = await fixture(false)
    try {
      const id = await invoice(f, { number: 'WRK-R2', gross: 100, retention: 0, net: 100, isRetentionInvoice: true })
      await expect(post(f, id, 100, 0, 100)).rejects.toThrow(PostingAccountNotConfiguredError)
      expect(await linesOf(id)).toEqual([])
    } finally {
      await cleanup(f)
    }
  })

  it('a second run for the same invoice posts nothing more (retry safety is kept)', async () => {
    const f = await fixture()
    try {
      const id = await invoice(f, { number: 'WRK-R3', gross: 100, retention: 0, net: 100, isRetentionInvoice: true })
      await post(f, id, 100, 0, 100)
      await post(f, id, 100, 0, 100)
      expect(await linesOf(id)).toHaveLength(2)
    } finally {
      await cleanup(f)
    }
  })
})
