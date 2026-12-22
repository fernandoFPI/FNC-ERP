// Who a journal made by a background job is "created by" (playbook #200). The worker used to fill journal_entries.created_by
// with `SELECT id FROM users LIMIT 1`, so the Journal Entries page showed a stranger as the creator of an invoice journal.
// Each producer now names the person whose action caused the journal, and a job with nobody behind it names the built-in
// System user (migration 362). Real Postgres, the producers called directly (as the payroll and retention journal tests do).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, afterAll } from 'vitest'
import {
  pool,
  upsertCompanyPostingAccount,
  resolveJournalCreator,
  SYSTEM_USER_ID,
} from '@fnc-erp/db'
import {
  createInvoiceJournal,
  createPaymentJournal,
  createVendorInvoiceJournal,
  createVendorPaymentJournal,
  createRentalInvoiceJournal,
  createPayrollJournal,
} from '../src/jobs/outbox-processor.js'

const NAME_PREFIX = 'WRK-JCREATOR-TEST-'
const EMAIL_A = 'wrk-jcreator-a@fnc-erp.local'
const EMAIL_B = 'wrk-jcreator-b@fnc-erp.local'
const UNKNOWN_USER = '99999999-9999-4999-8999-999999999999'

interface Fixture {
  companyId: string
  a: string // the person who made the document
  b: string // the person who then issued / approved it
  projectId: string
  contractId: string
}

async function user(email: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'x')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [email],
  )
  return r.rows[0]!.id
}

async function fixture(): Promise<Fixture> {
  const companyId = (
    await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
      [`${NAME_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
    )
  ).rows[0]!.id
  const a = await user(EMAIL_A)
  const b = await user(EMAIL_B)
  const acc = await pool.query<{ id: string }>(
    `INSERT INTO chart_of_accounts (company_id, code, name, account_type, is_postable, is_active) VALUES
       ($1,'1210','Accounts Receivable','asset',true,true),
       ($1,'4100','Project Revenue','revenue',true,true),
       ($1,'1010','Cash','asset',true,true),
       ($1,'2100','Accounts Payable','liability',true,true),
       ($1,'5100','Expense','expense',true,true),
       ($1,'4200','Rental Revenue','revenue',true,true),
       ($1,'5600','Salaries and Wages','expense',true,true),
       ($1,'2600','Accrued Salaries Payable','liability',true,true),
       ($1,'2500','Payroll Tax Payable','liability',true,true) RETURNING id`,
    [companyId],
  )
  const [ar, revenue, cash, ap, expense, rental, salary, salaryPayable, tax] = acc.rows.map((r) => r.id) as [
    string, string, string, string, string, string, string, string, string,
  ]
  for (const [role, id] of [
    ['ar', ar], ['revenue_project', revenue], ['cash', cash], ['ap', ap], ['expense_default', expense],
    ['revenue_rental', rental], ['salaries_payable', salaryPayable], ['payroll_tax_payable', tax],
  ] as const)
    await upsertCompanyPostingAccount(companyId, role, null, id, a)
  void salary
  const projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'WRKJC-1','Journal project','approved',$2,'Acme') RETURNING id`,
      [companyId, a],
    )
  ).rows[0]!.id
  const contractId = (
    await pool.query<{ id: string }>(
      `INSERT INTO project_contracts (company_id, project_id, contract_number, contract_name, client_name, contract_value, currency_code, contract_date, status, created_by)
       VALUES ($1,$2,'WRKJC-C1','Contract','Acme',5000,'IQD',CURRENT_DATE,'active',$3) RETURNING id`,
      [companyId, projectId, a],
    )
  ).rows[0]!.id
  return { companyId, a, b, projectId, contractId }
}

async function cleanup(f: Fixture): Promise<void> {
  await pool.query(`UPDATE project_invoices SET journal_entry_id=NULL WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM vendor_payments WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE company_id=$1)`, [f.companyId])
  await pool.query(`DELETE FROM journal_entries WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM project_invoice_payments WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id=$1)`, [f.companyId])
  await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM vendor_invoices WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM vendors WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM payroll_runs WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM project_contracts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM projects WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM company_posting_accounts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM chart_of_accounts WHERE company_id=$1`, [f.companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [f.companyId])
}

afterAll(async () => {
  await pool.query(`DELETE FROM users WHERE email = ANY($1)`, [[EMAIL_A, EMAIL_B]])
  await pool.end()
})

// the creator of the journal a producer made for `sourceId`
async function creatorOf(sourceType: string, sourceId: string): Promise<string> {
  const r = await pool.query<{ created_by: string }>(
    `SELECT created_by FROM journal_entries WHERE source_type=$1 AND source_id=$2`,
    [sourceType, sourceId],
  )
  expect(r.rows).toHaveLength(1)
  return r.rows[0]!.created_by
}

async function projectInvoice(f: Fixture, number: string, issuedBy: string | null): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO project_invoices (company_id, project_id, contract_id, invoice_number, billing_method, display_mode, gross_total,
       retention_amount, net_payable, currency_code, status, invoice_date, due_date, created_by, issued_by)
     VALUES ($1,$2,$3,$4,'fixed_lump_sum','detailed',1000,0,1000,'IQD','issued',NOW(),CURRENT_DATE+30,$5,$6) RETURNING id`,
    [f.companyId, f.projectId, f.contractId, number, f.a, issuedBy],
  )
  return r.rows[0]!.id
}

describe('resolveJournalCreator', () => {
  it('returns the first candidate that is a real user, in the order given', async () => {
    const f = await fixture()
    try {
      expect(await resolveJournalCreator([f.b, f.a])).toBe(f.b)
      expect(await resolveJournalCreator([f.a, f.b])).toBe(f.a)
    } finally {
      await cleanup(f)
    }
  })

  it('skips empty and unknown candidates and uses the next real one', async () => {
    const f = await fixture()
    try {
      expect(await resolveJournalCreator([null, undefined, '', UNKNOWN_USER, f.a])).toBe(f.a)
    } finally {
      await cleanup(f)
    }
  })

  it('is the System user when nobody is left, for no candidates, and for ones that no longer exist', async () => {
    expect(await resolveJournalCreator([])).toBe(SYSTEM_USER_ID)
    expect(await resolveJournalCreator([null, undefined])).toBe(SYSTEM_USER_ID)
    expect(await resolveJournalCreator([UNKNOWN_USER])).toBe(SYSTEM_USER_ID)
  })

  it('the System user exists, cannot sign in and holds no role in any company (migration 362)', async () => {
    const u = await pool.query<{ is_active: boolean; first_name: string }>(`SELECT is_active, first_name FROM users WHERE id=$1`, [SYSTEM_USER_ID])
    expect(u.rows).toHaveLength(1)
    expect(u.rows[0]!.is_active).toBe(false)
    expect(u.rows[0]!.first_name).toBe('Automatic')
    const roles = await pool.query(`SELECT 1 FROM user_company_roles WHERE user_id=$1`, [SYSTEM_USER_ID])
    expect(roles.rows).toHaveLength(0)
  })
})

describe('the project invoice journal', () => {
  const post = (f: Fixture, id: string) =>
    createInvoiceJournal({ company_id: f.companyId, invoice_id: id, gross_total: 1000, retention_amount: 0, net_payable: 1000, currency_code: 'IQD', invoice_date: '2031-01-01' })

  it('is created by the person who ISSUED the invoice, not by whoever made it', async () => {
    const f = await fixture()
    try {
      const id = await projectInvoice(f, 'WRKJC-1', f.b)
      await post(f, id)
      expect(await creatorOf('project_invoice', id)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('falls back to the person who made the invoice when nobody is recorded as having issued it', async () => {
    const f = await fixture()
    try {
      const id = await projectInvoice(f, 'WRKJC-2', null)
      await post(f, id)
      expect(await creatorOf('project_invoice', id)).toBe(f.a)
    } finally {
      await cleanup(f)
    }
  })
})

describe('the invoice payment journal', () => {
  const pay = (f: Fixture, invoiceId: string, extra: { payment_id?: string }) =>
    createPaymentJournal({ company_id: f.companyId, invoice_id: invoiceId, amount: 200, currency_code: 'IQD', payment_date: '2031-02-01', ...extra })
  const payment = async (invoiceId: string, by: string, amount: number, seconds: number) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO project_invoice_payments (invoice_id, payment_date, amount, currency_code, created_by, created_at)
         VALUES ($1,'2031-02-01',$2,'IQD',$3, NOW() - make_interval(secs => $4)) RETURNING id`,
        [invoiceId, amount, by, seconds],
      )
    ).rows[0]!.id

  it('is created by the person who recorded THAT payment (the payment id in the event)', async () => {
    const f = await fixture()
    try {
      const inv = await projectInvoice(f, 'WRKJC-P1', f.a)
      await payment(inv, f.a, 200, 10) // an earlier payment of the same amount by someone else
      const mine = await payment(inv, f.b, 200, 0)
      await pay(f, inv, { payment_id: mine })
      expect(await creatorOf('invoice_payment', inv)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('an event queued before the payment id was added is matched by invoice, amount and date (the newest payment)', async () => {
    const f = await fixture()
    try {
      const inv = await projectInvoice(f, 'WRKJC-P2', f.a)
      await payment(inv, f.a, 200, 30)
      await payment(inv, f.b, 200, 0)
      await payment(inv, f.a, 999, 0) // another amount: never matched
      await pay(f, inv, {})
      expect(await creatorOf('invoice_payment', inv)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('is created by System when no payment row can be found at all', async () => {
    const f = await fixture()
    try {
      const inv = await projectInvoice(f, 'WRKJC-P3', f.a)
      await pay(f, inv, {})
      expect(await creatorOf('invoice_payment', inv)).toBe(SYSTEM_USER_ID)
    } finally {
      await cleanup(f)
    }
  })
})

describe('the vendor bill and vendor payment journals', () => {
  async function vendorInvoice(f: Fixture, approvedBy: string | null): Promise<{ vendorId: string; invoiceId: string }> {
    const vendorId = (await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,'Vendor JC') RETURNING id`, [f.companyId])).rows[0]!.id
    const invoiceId = (
      await pool.query<{ id: string }>(
        `INSERT INTO vendor_invoices (company_id, vendor_id, invoice_number, invoice_date, due_date, created_by, approved_by)
         VALUES ($1,$2,'VJC-1','2031-03-01','2031-04-01',$3,$4) RETURNING id`,
        [f.companyId, vendorId, f.a, approvedBy],
      )
    ).rows[0]!.id
    return { vendorId, invoiceId }
  }
  const bill = (f: Fixture, v: { vendorId: string; invoiceId: string }) =>
    createVendorInvoiceJournal({ invoice_id: v.invoiceId, company_id: f.companyId, vendor_id: v.vendorId, total_amount: 500, currency_code: 'IQD', invoice_date: '2031-03-01' })

  it('the bill journal is created by the person who APPROVED the bill', async () => {
    const f = await fixture()
    try {
      const v = await vendorInvoice(f, f.b)
      await bill(f, v)
      expect(await creatorOf('vendor_invoice', v.invoiceId)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('the bill journal falls back to the person who entered the bill when none is recorded as approving it', async () => {
    const f = await fixture()
    try {
      const v = await vendorInvoice(f, null)
      await bill(f, v)
      expect(await creatorOf('vendor_invoice', v.invoiceId)).toBe(f.a)
    } finally {
      await cleanup(f)
    }
  })

  it('the payment journal is created by the person who recorded the payment', async () => {
    const f = await fixture()
    try {
      const v = await vendorInvoice(f, f.a)
      const paymentId = (
        await pool.query<{ id: string }>(
          `INSERT INTO vendor_payments (company_id, vendor_invoice_id, vendor_id, payment_date, amount, created_by)
           VALUES ($1,$2,$3,'2031-03-15',300,$4) RETURNING id`,
          [f.companyId, v.invoiceId, v.vendorId, f.b],
        )
      ).rows[0]!.id
      await createVendorPaymentJournal({ paymentId, invoiceId: v.invoiceId, vendorId: v.vendorId, amount: 300, currencyCode: 'IQD', paymentDate: '2031-03-15', companyId: f.companyId })
      expect(await creatorOf('vendor_payment', paymentId)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })
})

describe('the rental invoice journal', () => {
  it('is created by the person who raised the invoice', async () => {
    const f = await fixture()
    const invoiceId = '11111111-1111-4111-8111-111111111111'
    try {
      await createRentalInvoiceJournal({ invoice_id: invoiceId, contract_id: invoiceId, company_id: f.companyId, amount: 100, actor_id: f.b })
      expect(await creatorOf('rental_invoice', invoiceId)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('is created by System when it is the scheduled billing job (no person in the event)', async () => {
    const f = await fixture()
    const invoiceId = '22222222-2222-4222-8222-222222222222'
    try {
      await createRentalInvoiceJournal({ invoice_id: invoiceId, contract_id: invoiceId, company_id: f.companyId, amount: 100 })
      expect(await creatorOf('rental_invoice', invoiceId)).toBe(SYSTEM_USER_ID)
    } finally {
      await cleanup(f)
    }
  })
})

describe('the payroll journal', () => {
  async function run(f: Fixture, approvedBy: string | null, processedBy: string | null): Promise<string> {
    return (
      await pool.query<{ id: string }>(
        `INSERT INTO payroll_runs (company_id, period_name, start_date, end_date, status, created_by, approved_by, processed_by)
         VALUES ($1,$2,'2031-06-01','2031-06-30','approved',$3,$4,$5) RETURNING id`,
        [f.companyId, `${NAME_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, f.a, approvedBy, processedBy],
      )
    ).rows[0]!.id
  }
  const post = (f: Fixture, runId: string) =>
    createPayrollJournal({ payroll_run_id: runId, company_id: f.companyId, period_name: 'June 2031', total_gross: 1000, total_net: 800, total_deductions: 200, end_date: '2031-06-30' })

  it('is created by the person who approved the run', async () => {
    const f = await fixture()
    try {
      const id = await run(f, f.b, null)
      await post(f, id)
      expect(await creatorOf('payroll_run', id)).toBe(f.b)
    } finally {
      await cleanup(f)
    }
  })

  it('falls back to the person who processed it, then to the person who created the run', async () => {
    const f = await fixture()
    try {
      const processed = await run(f, null, f.b)
      await post(f, processed)
      expect(await creatorOf('payroll_run', processed)).toBe(f.b)
      const created = await run(f, null, null)
      await post(f, created)
      expect(await creatorOf('payroll_run', created)).toBe(f.a)
    } finally {
      await cleanup(f)
    }
  })
})

describe('no job picks an arbitrary user any more', () => {
  const jobs = join(__dirname, '..', 'src', 'jobs')
  const sources = readdirSync(jobs).filter((n) => n.endsWith('.ts')).map((n) => ({ name: n, text: readFileSync(join(jobs, n), 'utf8') }))

  it('no worker job takes the first row of users', () => {
    const offenders = sources.filter((s) => /FROM users\s+LIMIT\s+1/i.test(s.text)).map((s) => s.name)
    expect(offenders).toEqual([])
  })

  it('the scheduled depreciation run names the System user', () => {
    const dep = sources.find((s) => s.name === 'asset-depreciation.ts')!
    expect(dep.text).toContain('SYSTEM_USER_ID')
  })
})
