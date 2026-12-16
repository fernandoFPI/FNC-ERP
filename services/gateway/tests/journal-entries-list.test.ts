// The Journal Entries list (journalEntries query) read through the real resolver against real Postgres (playbook #187).
//   - "Created by" was always blank: the list query never selected created_by_email (only the detail query did), so the
//     column showed a dash and searching by employee found nothing.
//   - Entries of one day came back in no fixed order, so which ones fell inside the 100-row limit could change.
// Isolated company, own users.
import { describe, it, expect, afterAll } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'

const PREFIX = 'G-JELIST-TEST-'
const EMAILS: string[] = []

interface ListRow {
  id: string
  reference: string
  created_by_email: string | null
  total_debit: string | null
  payment_currency: string | null
}

async function makeCompany(): Promise<{ companyId: string; accountId: string }> {
  const c = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [`${PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
  )
  const companyId = c.rows[0]!.id
  const a = await pool.query<{ id: string }>(
    `INSERT INTO chart_of_accounts (company_id, code, name, account_type, is_postable, is_active)
     VALUES ($1,$2,'Test Expense','expense',true,true) RETURNING id`,
    [companyId, String(9000 + Math.floor(Math.random() * 999))],
  )
  return { companyId, accountId: a.rows[0]!.id }
}

async function makeUser(
  companyId: string,
  names: { first: string | null; last: string | null },
): Promise<{ userId: string; email: string }> {
  const email = `${PREFIX.toLowerCase()}${Date.now()}-${Math.random().toString(36).slice(2, 7)}@fnc-erp.local`
  EMAILS.push(email)
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'test-hash-not-used',$2,$3) RETURNING id`,
    [email, names.first, names.last],
  )
  const userId = u.rows[0]!.id
  await pool.query(
    `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all') ON CONFLICT DO NOTHING`,
    [userId, companyId],
  )
  return { userId, email }
}

async function makeEntry(args: {
  companyId: string
  accountId: string
  userId: string
  reference: string
  entryDate: string
  createdAt?: string
  status?: string
}): Promise<string> {
  const je = await pool.query<{ id: string }>(
    `INSERT INTO journal_entries (company_id, reference, description, entry_date, status, created_by, created_at)
     VALUES ($1,$2,'test entry',$3,$4,$5, COALESCE($6::timestamptz, NOW())) RETURNING id`,
    [
      args.companyId,
      args.reference,
      args.entryDate,
      args.status ?? 'posted',
      args.userId,
      args.createdAt ?? null,
    ],
  )
  const id = je.rows[0]!.id
  await pool.query(
    `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
     VALUES ($1,$2,500,0,'IQD',500),($1,$2,0,500,'IQD',500)`,
    [id, args.accountId],
  )
  return id
}

function ctxFor(companyId: string, userId: string) {
  return { auth: { companyId, userId, role: 'system_admin', module: 'all', sessionId: 'je-list-test' } }
}

async function list(
  companyId: string,
  userId: string,
  args: { status?: string; from_date?: string; to_date?: string } = {},
): Promise<ListRow[]> {
  return (await resolvers.Query.journalEntries(null, args, ctxFor(companyId, userId) as never)) as ListRow[]
}

async function cleanup(companyId: string): Promise<void> {
  await pool.query(
    `DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE company_id=$1)`,
    [companyId],
  )
  await pool.query(`DELETE FROM journal_entries WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM chart_of_accounts WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM user_company_roles WHERE company_id=$1`, [companyId])
  await pool.query(`DELETE FROM companies WHERE id=$1`, [companyId])
}

afterAll(async () => {
  if (EMAILS.length > 0) await pool.query(`DELETE FROM users WHERE email = ANY($1)`, [EMAILS])
  await pool.end()
})

describe('journalEntries list: who made each entry', () => {
  it("returns the creator's full name", async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Mina', last: 'Haddad' })
      await makeEntry({ companyId, accountId, userId, reference: 'JE-NAME-1', entryDate: '2031-03-10' })
      const rows = await list(companyId, userId)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.created_by_email).toBe('Mina Haddad')
    } finally {
      await cleanup(companyId)
    }
  })

  it('falls back to the email when the user has no name, and when only one half of the name is set', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const noName = await makeUser(companyId, { first: null, last: null })
      const halfName = await makeUser(companyId, { first: 'Solo', last: null })
      await makeEntry({ companyId, accountId, userId: noName.userId, reference: 'JE-NONAME', entryDate: '2031-03-10' })
      await makeEntry({ companyId, accountId, userId: halfName.userId, reference: 'JE-HALF', entryDate: '2031-03-11' })
      const rows = await list(companyId, noName.userId)
      const byRef = Object.fromEntries(rows.map((r) => [r.reference, r.created_by_email]))
      expect(byRef['JE-NONAME']).toBe(noName.email)
      expect(byRef['JE-HALF']).toBe(halfName.email)
    } finally {
      await cleanup(companyId)
    }
  })

  it('shows each entry its own creator when several people made entries', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const a = await makeUser(companyId, { first: 'Amir', last: 'One' })
      const b = await makeUser(companyId, { first: 'Bana', last: 'Two' })
      await makeEntry({ companyId, accountId, userId: a.userId, reference: 'JE-A', entryDate: '2031-03-10' })
      await makeEntry({ companyId, accountId, userId: b.userId, reference: 'JE-B', entryDate: '2031-03-11' })
      const rows = await list(companyId, a.userId)
      const byRef = Object.fromEntries(rows.map((r) => [r.reference, r.created_by_email]))
      expect(byRef).toEqual({ 'JE-A': 'Amir One', 'JE-B': 'Bana Two' })
    } finally {
      await cleanup(companyId)
    }
  })

  it("keeps the totals and the currency it already returned (the join must not change them)", async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Tot', last: 'Als' })
      await makeEntry({ companyId, accountId, userId, reference: 'JE-TOT', entryDate: '2031-03-10' })
      const rows = await list(companyId, userId)
      expect(rows).toHaveLength(1)
      expect(parseFloat(rows[0]!.total_debit ?? 'x')).toBe(500)
      expect(rows[0]!.payment_currency).toBe('IQD')
    } finally {
      await cleanup(companyId)
    }
  })

  it("never lists another company's entries", async () => {
    const mine = await makeCompany()
    const other = await makeCompany()
    try {
      const me = await makeUser(mine.companyId, { first: 'Me', last: 'Here' })
      const them = await makeUser(other.companyId, { first: 'Them', last: 'There' })
      await makeEntry({ companyId: mine.companyId, accountId: mine.accountId, userId: me.userId, reference: 'JE-MINE', entryDate: '2031-03-10' })
      await makeEntry({ companyId: other.companyId, accountId: other.accountId, userId: them.userId, reference: 'JE-THEIRS', entryDate: '2031-03-10' })
      const rows = await list(mine.companyId, me.userId)
      expect(rows.map((r) => r.reference)).toEqual(['JE-MINE'])
    } finally {
      await cleanup(mine.companyId)
      await cleanup(other.companyId)
    }
  })
})

describe('journalEntries list: a fixed order', () => {
  it('puts the newest day first, and within a day the entry made last first', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Or', last: 'Der' })
      const base = { companyId, accountId, userId }
      await makeEntry({ ...base, reference: 'JE-OLD-DAY', entryDate: '2031-03-09', createdAt: '2031-03-09T10:00:00Z' })
      await makeEntry({ ...base, reference: 'JE-DAY-EARLY', entryDate: '2031-03-10', createdAt: '2031-03-10T08:00:00Z' })
      await makeEntry({ ...base, reference: 'JE-DAY-LATE', entryDate: '2031-03-10', createdAt: '2031-03-10T17:00:00Z' })
      await makeEntry({ ...base, reference: 'JE-DAY-MID', entryDate: '2031-03-10', createdAt: '2031-03-10T12:00:00Z' })
      const rows = await list(companyId, userId)
      expect(rows.map((r) => r.reference)).toEqual(['JE-DAY-LATE', 'JE-DAY-MID', 'JE-DAY-EARLY', 'JE-OLD-DAY'])
    } finally {
      await cleanup(companyId)
    }
  })

  it('gives entries made in one transaction (same created_at) the same order every time', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Tie', last: 'Break' })
      const base = { companyId, accountId, userId, entryDate: '2031-03-10', createdAt: '2031-03-10T09:00:00Z' }
      for (const ref of ['JE-T1', 'JE-T2', 'JE-T3', 'JE-T4', 'JE-T5']) {
        await makeEntry({ ...base, reference: ref })
      }
      const first = (await list(companyId, userId)).map((r) => r.id)
      const second = (await list(companyId, userId)).map((r) => r.id)
      const third = (await list(companyId, userId)).map((r) => r.id)
      expect(second).toEqual(first)
      expect(third).toEqual(first)
      // and that fixed order is the id order the tie-break asks for
      expect(first).toEqual([...first].sort())
    } finally {
      await cleanup(companyId)
    }
  })
})

describe('journalEntries list: the date and status filters the page relies on', () => {
  it('includes an entry dated the last day of the month when to_date is that day, and one on the first day when from_date is that day', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Da', last: 'Tes' })
      const base = { companyId, accountId, userId }
      await makeEntry({ ...base, reference: 'JE-NOV-30', entryDate: '2031-11-30' })
      await makeEntry({ ...base, reference: 'JE-DEC-01', entryDate: '2031-12-01' })
      await makeEntry({ ...base, reference: 'JE-DEC-31', entryDate: '2031-12-31' })
      await makeEntry({ ...base, reference: 'JE-JAN-01', entryDate: '2032-01-01' })
      const december = await list(companyId, userId, { from_date: '2031-12-01', to_date: '2031-12-31' })
      expect(december.map((r) => r.reference).sort()).toEqual(['JE-DEC-01', 'JE-DEC-31'])
    } finally {
      await cleanup(companyId)
    }
  })

  it('filters by status and still returns the creator', async () => {
    const { companyId, accountId } = await makeCompany()
    try {
      const { userId } = await makeUser(companyId, { first: 'Sta', last: 'Tus' })
      const base = { companyId, accountId, userId, entryDate: '2031-03-10' }
      await makeEntry({ ...base, reference: 'JE-DRAFT', status: 'draft' })
      await makeEntry({ ...base, reference: 'JE-POSTED', status: 'posted' })
      const drafts = await list(companyId, userId, { status: 'draft' })
      expect(drafts.map((r) => r.reference)).toEqual(['JE-DRAFT'])
      expect(drafts[0]!.created_by_email).toBe('Sta Tus')
    } finally {
      await cleanup(companyId)
    }
  })
})
