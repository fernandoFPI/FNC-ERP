// Inter-company transactions (playbook #174). Three things this pins, against real Postgres and the real resolvers:
//  1. posting books a receivable / revenue pair on the from-company and an expense / payable pair on the
//     to-company (it used to hit ONE account twice per journal, Dr Revenue / Cr Revenue, so nothing was ever
//     booked to a receivable or payable);
//  2. posting needs BOTH companies' approval and each company's configured receivable / payable posting
//     account, and a company that is not a party to the transaction can neither post, cancel nor approve it;
//  3. creating, approving, posting and cancelling one needs the interco permission, and creating one is
//     limited to the caller's own company's transactions.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { pool, upsertCompanyPostingAccount } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'

const PFX = 'ICRULES-'
const EMAIL = 'interco-rules-test@fnc-erp.local'

type Auth = { companyId: string; userId: string; role: string; module: string; sessionId: string }
type Ctx = { auth: Auth }

let userId = ''
let coA = '' // from (factory side)
let coB = '' // to (requesting side)
let coC = '' // outsider
const acct: Record<string, string> = {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = resolvers.Mutation as any

const as = (companyId: string, role = 'system_admin'): Ctx => ({
  auth: { companyId, userId, role, module: 'all', sessionId: 'icrules' },
})

async function makeCompany(tag: string): Promise<string> {
  const name = `${PFX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  return (
    await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, currency_code) VALUES ($1,$1,'IQD') RETURNING id`,
      [name],
    )
  ).rows[0]!.id
}
async function makeAccount(companyId: string, code: string, name: string, type: string): Promise<string> {
  return (
    await pool.query<{ id: string }>(
      `INSERT INTO chart_of_accounts (company_id, code, name, account_type, is_active, is_postable)
       VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
      [companyId, code, name, type],
    )
  ).rows[0]!.id
}

// A pending transaction A -> B with both companies' accounts chosen. approvals: which sides have approved.
async function makeTx(opts: { fromApproved?: boolean; toApproved?: boolean; accounts?: boolean } = {}): Promise<string> {
  const accounts = opts.accounts !== false
  const r = await pool.query<{ id: string }>(
    `INSERT INTO interco_transactions
       (from_company_id, to_company_id, transaction_type, amount, currency_code, fx_rate, reference, status, created_by,
        from_account_id, to_account_id,
        from_company_approved_by, from_company_approved_at, to_company_approved_by, to_company_approved_at)
     VALUES ($1,$2,'service_charge',1000,'IQD',1,$3,'pending',$4,$5,$6,
             $7, CASE WHEN $8 THEN NOW() END, $9, CASE WHEN $10 THEN NOW() END)
     RETURNING id`,
    [
      coA,
      coB,
      `${PFX}REF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId,
      accounts ? acct.revenueA : null,
      accounts ? acct.expenseB : null,
      opts.fromApproved ? userId : null,
      !!opts.fromApproved,
      opts.toApproved ? userId : null,
      !!opts.toApproved,
    ],
  )
  return r.rows[0]!.id
}

async function journalLines(txId: string) {
  const r = await pool.query<{ company_id: string; account_id: string; debit: string; credit: string; status: string }>(
    `SELECT je.company_id, jl.account_id, jl.debit, jl.credit, je.status
     FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id
     WHERE je.source_type='interco_transaction' AND je.source_id=$1`,
    [txId],
  )
  return r.rows
}

async function cleanup(): Promise<void> {
  const cos = (await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name LIKE $1`, [`${PFX}%`])).rows.map((r) => r.id)
  if (cos.length === 0) return
  await pool.query(
    `DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE company_id = ANY($1))`,
    [cos],
  )
  await pool.query(`DELETE FROM interco_transactions WHERE from_company_id = ANY($1) OR to_company_id = ANY($1)`, [cos])
  await pool.query(`DELETE FROM journal_entries WHERE company_id = ANY($1)`, [cos])
  await pool.query(`DELETE FROM company_posting_accounts WHERE company_id = ANY($1)`, [cos])
  await pool.query(`DELETE FROM chart_of_accounts WHERE company_id = ANY($1)`, [cos])
  await pool.query(`DELETE FROM companies WHERE id = ANY($1)`, [cos])
}

beforeAll(async () => {
  await cleanup()
  userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') ON CONFLICT (email) DO UPDATE SET password_hash='x' RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  coA = await makeCompany('A')
  coB = await makeCompany('B')
  coC = await makeCompany('C')
  acct.receivableA = await makeAccount(coA, '9801', 'Interco receivable', 'asset')
  acct.revenueA = await makeAccount(coA, '9802', 'Revenue', 'revenue')
  acct.payableB = await makeAccount(coB, '9811', 'Interco payable', 'liability')
  acct.expenseB = await makeAccount(coB, '9812', 'Expense', 'expense')
  acct.expenseC = await makeAccount(coC, '9822', 'Expense', 'expense')
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
})

describe('posting books the receivable / revenue and expense / payable pairs', () => {
  it('uses four different accounts and balances each company', async () => {
    await upsertCompanyPostingAccount(coA, 'interco_receivable', null, acct.receivableA!, userId)
    await upsertCompanyPostingAccount(coB, 'interco_payable', null, acct.payableB!, userId)
    const txId = await makeTx({ fromApproved: true, toApproved: true })

    await M.postIntercoTransaction(null, { id: txId }, as(coA))

    const lines = await journalLines(txId)
    expect(lines).toHaveLength(4)
    const a = lines.filter((l) => l.company_id === coA)
    const b = lines.filter((l) => l.company_id === coB)
    const find = (rows: typeof lines, account: string) => rows.find((l) => l.account_id === account)

    // from-company: Dr receivable 1,000 / Cr revenue 1,000
    expect(parseFloat(find(a, acct.receivableA!)!.debit)).toBe(1000)
    expect(parseFloat(find(a, acct.revenueA!)!.credit)).toBe(1000)
    // to-company: Dr expense 1,000 / Cr payable 1,000
    expect(parseFloat(find(b, acct.expenseB!)!.debit)).toBe(1000)
    expect(parseFloat(find(b, acct.payableB!)!.credit)).toBe(1000)
    // never the same account on both lines of one journal
    expect(new Set(a.map((l) => l.account_id)).size).toBe(2)
    expect(new Set(b.map((l) => l.account_id)).size).toBe(2)
    // drafts: Finance posts them, like every auto-created entry
    expect(lines.every((l) => l.status === 'draft')).toBe(true)

    const tx = await pool.query<{ status: string }>(`SELECT status FROM interco_transactions WHERE id=$1`, [txId])
    expect(tx.rows[0]!.status).toBe('posted')
  })

  it('stops with POSTING_ACCOUNT_NOT_CONFIGURED when the receivable account is not set, and books nothing', async () => {
    await pool.query(`DELETE FROM company_posting_accounts WHERE company_id=$1 AND role='interco_receivable'`, [coA])
    const txId = await makeTx({ fromApproved: true, toApproved: true })

    await expect(M.postIntercoTransaction(null, { id: txId }, as(coA))).rejects.toThrow(
      /POSTING_ACCOUNT_NOT_CONFIGURED: interco_receivable/,
    )

    expect(await journalLines(txId)).toHaveLength(0)
    const tx = await pool.query<{ status: string }>(`SELECT status FROM interco_transactions WHERE id=$1`, [txId])
    expect(tx.rows[0]!.status).toBe('pending')
    await upsertCompanyPostingAccount(coA, 'interco_receivable', null, acct.receivableA!, userId)
  })

  it('stops with POSTING_ACCOUNT_NOT_CONFIGURED when the payable account is not set', async () => {
    await pool.query(`DELETE FROM company_posting_accounts WHERE company_id=$1 AND role='interco_payable'`, [coB])
    const txId = await makeTx({ fromApproved: true, toApproved: true })

    await expect(M.postIntercoTransaction(null, { id: txId }, as(coB))).rejects.toThrow(
      /POSTING_ACCOUNT_NOT_CONFIGURED: interco_payable/,
    )
    expect(await journalLines(txId)).toHaveLength(0)
    await upsertCompanyPostingAccount(coB, 'interco_payable', null, acct.payableB!, userId)
  })
})

describe('posting needs both approvals and a party to the transaction', () => {
  it('refuses with only the from-company approved', async () => {
    const txId = await makeTx({ fromApproved: true })
    await expect(M.postIntercoTransaction(null, { id: txId }, as(coA))).rejects.toThrow(/Both companies must approve/)
  })

  it('refuses with only the to-company approved', async () => {
    const txId = await makeTx({ toApproved: true })
    await expect(M.postIntercoTransaction(null, { id: txId }, as(coB))).rejects.toThrow(/Both companies must approve/)
  })

  it('refuses without both posting accounts chosen', async () => {
    const txId = await makeTx({ fromApproved: true, toApproved: true, accounts: false })
    await expect(M.postIntercoTransaction(null, { id: txId }, as(coA))).rejects.toThrow(
      /Both companies must select a posting account/,
    )
  })

  it('answers "not found" to a company that is not a party, and leaves the transaction pending', async () => {
    const txId = await makeTx({ fromApproved: true, toApproved: true })
    await expect(M.postIntercoTransaction(null, { id: txId }, as(coC))).rejects.toThrow(/Transaction not found/)
    expect(await journalLines(txId)).toHaveLength(0)
    const tx = await pool.query<{ status: string }>(`SELECT status FROM interco_transactions WHERE id=$1`, [txId])
    expect(tx.rows[0]!.status).toBe('pending')
  })

  it('does not let a third company approve or cancel it', async () => {
    const txId = await makeTx()
    await expect(M.approveIntercoCompany(null, { id: txId }, as(coC))).rejects.toThrow(/Transaction not found/)
    await expect(M.cancelIntercoTransaction(null, { id: txId }, as(coC))).rejects.toThrow(/Cannot cancel/)
    const tx = await pool.query<{ status: string; a: string | null; b: string | null }>(
      `SELECT status, from_company_approved_by AS a, to_company_approved_by AS b FROM interco_transactions WHERE id=$1`,
      [txId],
    )
    expect(tx.rows[0]).toEqual({ status: 'pending', a: null, b: null })
  })

  it('lets each party cancel its own pending transaction, once', async () => {
    const t1 = await makeTx()
    const done = await M.cancelIntercoTransaction(null, { id: t1 }, as(coA))
    expect(done.status).toBe('cancelled')
    await expect(M.cancelIntercoTransaction(null, { id: t1 }, as(coA))).rejects.toThrow(/Cannot cancel/)
    const t2 = await makeTx()
    expect((await M.cancelIntercoTransaction(null, { id: t2 }, as(coB))).status).toBe('cancelled')
  })

  it('records an approval from each side through the mutation', async () => {
    const txId = await makeTx()
    await M.approveIntercoCompany(null, { id: txId }, as(coA))
    await M.approveIntercoCompany(null, { id: txId }, as(coB))
    const tx = await pool.query<{ a: string | null; b: string | null }>(
      `SELECT from_company_approved_by AS a, to_company_approved_by AS b FROM interco_transactions WHERE id=$1`,
      [txId],
    )
    expect(tx.rows[0]!.a).toBe(userId)
    expect(tx.rows[0]!.b).toBe(userId)
  })
})

describe('permissions: the interco keys are checked on the server', () => {
  // A plain user with no grants. Admins pass everywhere; this one holds nothing.
  const nobody = (companyId: string): Ctx => as(companyId, 'user')

  it('refuses create, set account, approve, post and cancel to a user with no interco permission', async () => {
    const txId = await makeTx({ fromApproved: true, toApproved: true })
    await expect(
      M.createIntercoTransaction(
        null,
        { input: { fromCompanyId: coA, toCompanyId: coB, transactionType: 'service_charge', amount: 5 } },
        nobody(coA),
      ),
    ).rejects.toThrow(/interco\.transactions\.edit/)
    await expect(M.setIntercoTransactionAccount(null, { id: txId, accountId: acct.revenueA }, nobody(coA))).rejects.toThrow(
      /interco\.transactions\.edit/,
    )
    await expect(M.approveIntercoCompany(null, { id: txId }, nobody(coA))).rejects.toThrow(/interco\.transactions\.approve/)
    await expect(M.postIntercoTransaction(null, { id: txId }, nobody(coA))).rejects.toThrow(/interco\.transactions\.approve/)
    await expect(M.cancelIntercoTransaction(null, { id: txId }, nobody(coA))).rejects.toThrow(/interco\.transactions\.edit/)
    const tx = await pool.query<{ status: string }>(`SELECT status FROM interco_transactions WHERE id=$1`, [txId])
    expect(tx.rows[0]!.status).toBe('pending')
  })

  it('lets a company administrator through the permission check', async () => {
    const r = await M.createIntercoTransaction(
      null,
      { input: { fromCompanyId: coA, toCompanyId: coB, transactionType: 'service_charge', amount: 5 } },
      as(coA, 'company_admin'),
    )
    expect(r.status).toBe('pending')
  })
})

describe('creating a transaction', () => {
  const input = (over: Record<string, unknown> = {}) => ({
    fromCompanyId: coA,
    toCompanyId: coB,
    transactionType: 'service_charge',
    amount: 250,
    ...over,
  })

  it('creates a pending transaction between the caller and another company', async () => {
    const r = await M.createIntercoTransaction(null, { input: input() }, as(coA))
    expect(r.status).toBe('pending')
    expect((await M.createIntercoTransaction(null, { input: input() }, as(coB))).status).toBe('pending')
  })

  it('refuses a transaction between two other companies, but lets a system admin file one anywhere', async () => {
    await expect(
      M.createIntercoTransaction(null, { input: input() }, as(coC, 'company_admin')),
    ).rejects.toThrow(/involves your own company/)
    // system_admin has no company restriction
    const r = await M.createIntercoTransaction(null, { input: input() }, as(coC, 'system_admin'))
    expect(r.status).toBe('pending')
  })

  it('refuses the same company on both sides, an unknown company and an amount of zero', async () => {
    await expect(M.createIntercoTransaction(null, { input: input({ toCompanyId: coA }) }, as(coA))).rejects.toThrow(
      /two different companies/,
    )
    await expect(
      M.createIntercoTransaction(
        null,
        { input: input({ toCompanyId: '00000000-0000-0000-0000-00000000dead' }) },
        as(coA),
      ),
    ).rejects.toThrow(/Company not found/)
    await expect(M.createIntercoTransaction(null, { input: input({ amount: 0 }) }, as(coA))).rejects.toThrow(
      /above zero/,
    )
  })

  it("refuses a posting account that belongs to the other company, and writes nothing", async () => {
    const before = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM interco_transactions WHERE from_company_id=$1`,
      [coA],
    )
    await expect(
      M.createIntercoTransaction(null, { input: input({ fromAccountId: acct.expenseC }) }, as(coA)),
    ).rejects.toThrow(/from account does not belong/)
    await expect(
      M.createIntercoTransaction(null, { input: input({ toAccountId: acct.revenueA }) }, as(coA)),
    ).rejects.toThrow(/to account does not belong/)
    const after = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM interco_transactions WHERE from_company_id=$1`,
      [coA],
    )
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n)
  })

  it('accepts each side its own account', async () => {
    const r = await M.createIntercoTransaction(
      null,
      { input: input({ fromAccountId: acct.revenueA, toAccountId: acct.expenseB }) },
      as(coA),
    )
    expect(r.status).toBe('pending')
  })
})
