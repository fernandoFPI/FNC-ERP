// The Employee Advances dashboard counts every ISSUED advance (open and settled), shows every currency in its own row, and a
// system administrator can read the other companies they hold the system_admin role in without switching company.
//
// Before: the dashboard only counted open advances (approved, partially settled), so an employee whose advances were all settled
// vanished and "how much they have settled" was missing; it showed one currency at a time; and it only ever read the session's
// own company. Real Postgres through the real routes (supertest). Three fixture companies, so nothing else's data can move the
// numbers: A (the session's company), B (the administrator also holds system_admin there) and C (they hold no role there).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash } from 'crypto'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { hashPassword, signAccessToken } from '@fnc-erp/auth'
import { TEST_COMPANY_ID, getAccountId } from './setup.js'

const app = createApp()
const PREFIX = 'ADVDASH-'
const REFRESH_HASH = 'test-refresh-hash-finance-advdash'
const EMAIL = (tag: string) => `advdash-${tag}@fnc-erp.local`

let companyA = ''
let companyB = ''
let companyC = ''
let sysAdminToken = '' // system_admin in A and B, none in C; the session is company A
let sysAdminInactiveBToken = '' // system_admin in A, an INACTIVE role in B
let companyAdminToken = '' // company_admin in A
let userSysAdmin = ''

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` })

async function makeCompany(tag: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
    [`${PREFIX}Company ${tag}`],
  )
  return r.rows[0]!.id
}

async function makeUser(
  tag: string,
  roles: { companyId: string; role: string; active?: boolean }[],
  sessionCompanyId: string,
  sessionRole: string,
): Promise<{ userId: string; token: string }> {
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,$2)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [EMAIL(tag), await hashPassword('TestPass123!')],
  )
  const userId = u.rows[0]!.id
  for (const r of roles) {
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module, is_active) VALUES ($1,$2,$3,'all',$4)
       ON CONFLICT DO NOTHING`,
      [userId, r.companyId, r.role, r.active ?? true],
    )
  }
  const token = signAccessToken({ userId, companyId: sessionCompanyId, role: sessionRole, module: 'all', sessionId: 'test-session' })
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, refresh_token_hash, expires_at, refresh_expires_at)
     VALUES ($1,$2,$3,NOW() + INTERVAL '1 hour',NOW() + INTERVAL '7 days') ON CONFLICT DO NOTHING`,
    [userId, createHash('sha256').update(token).digest('hex'), `${REFRESH_HASH}-${userId}`],
  )
  return { userId, token }
}

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM employee_advances WHERE advance_number LIKE $1`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'advdash-%')`)
  await pool.query(`DELETE FROM sessions WHERE refresh_token_hash LIKE $1`, [`${REFRESH_HASH}%`])
  await pool.query(`DELETE FROM users WHERE email LIKE 'advdash-%'`)
  await pool.query(`DELETE FROM companies WHERE name LIKE $1`, [`${PREFIX}%`])
}

let cashId = ''
let advAssetId = ''
let n = 0
async function employee(companyId: string, first: string): Promise<{ id: string; name: string }> {
  n += 1
  const r = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, first_name, last_name, hire_date, employee_number, status)
     VALUES ($1,$2,'Dash',CURRENT_DATE,$3,'active') RETURNING id`,
    [companyId, first, `${PREFIX}EMP-${n}`],
  )
  return { id: r.rows[0]!.id, name: `${first} Dash` }
}
async function advance(
  companyId: string,
  emp: { id: string; name: string },
  ccy: string,
  amount: number,
  settled: number,
  status: string,
  returned = 0,
): Promise<void> {
  n += 1
  await pool.query(
    `INSERT INTO employee_advances (company_id, advance_number, employee_id, employee_name, currency_code, amount, settled_amount,
                                    returned_amount, cash_account_id, advance_account_id, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [companyId, `${PREFIX}${n}`, emp.id, emp.name, ccy, amount, settled, returned, cashId, advAssetId, status],
  )
}

beforeAll(async () => {
  await cleanup()
  cashId = await getAccountId('1100')
  advAssetId = await getAccountId('1200')
  companyA = await makeCompany('A')
  companyB = await makeCompany('B')
  companyC = await makeCompany('C')

  const sa = await makeUser(
    'sysadmin',
    [
      { companyId: companyA, role: 'system_admin' },
      { companyId: companyB, role: 'system_admin' },
    ],
    companyA,
    'system_admin',
  )
  sysAdminToken = sa.token
  userSysAdmin = sa.userId
  sysAdminInactiveBToken = (
    await makeUser(
      'sysadmin-inactive-b',
      [
        { companyId: companyA, role: 'system_admin' },
        { companyId: companyB, role: 'system_admin', active: false },
      ],
      companyA,
      'system_admin',
    )
  ).token
  companyAdminToken = (await makeUser('companyadmin', [{ companyId: companyA, role: 'company_admin' }], companyA, 'company_admin')).token

  // Company A: Ann has an open IQD advance, a fully settled IQD one and an open USD one; Bob has only a settled IQD advance.
  const ann = await employee(companyA, 'Ann')
  const bob = await employee(companyA, 'Bob')
  await advance(companyA, ann, 'IQD', 1_000_000, 400_000, 'partially_settled') // outstanding 600,000
  await advance(companyA, ann, 'IQD', 500_000, 500_000, 'settled')
  await advance(companyA, ann, 'USD', 1_000, 0, 'approved')
  await advance(companyA, bob, 'IQD', 200_000, 200_000, 'settled')
  // requested or approved but no cash has left yet: shown as "waiting", never as issued, settled or outstanding
  await advance(companyA, ann, 'IQD', 9_999, 0, 'pending_approval')
  await advance(companyA, ann, 'IQD', 7_777, 0, 'pending_issue')
  // Eve has ONLY an advance waiting for the cash: the case that made employees vanish from the dashboard
  const eve = await employee(companyA, 'Eve')
  await advance(companyA, eve, 'IQD', 4_000_000, 0, 'pending_issue')
  // refused, withdrawn or never sent: nobody's money, so they count nowhere
  await advance(companyA, ann, 'IQD', 8_888, 0, 'rejected')
  await advance(companyA, ann, 'IQD', 6_666, 0, 'cancelled')
  await advance(companyA, ann, 'IQD', 5_555, 0, 'draft')
  // an employee whose advances all went nowhere does not belong on the dashboard at all
  const fred = await employee(companyA, 'Fred')
  await advance(companyA, fred, 'IQD', 3_000, 0, 'rejected')
  await advance(companyA, fred, 'IQD', 2_000, 0, 'cancelled')
  await advance(companyA, fred, 'IQD', 1_000, 0, 'draft')

  // Company B: Carl has an open IQD advance and a partly settled USD one.
  const carl = await employee(companyB, 'Carl')
  await advance(companyB, carl, 'IQD', 3_000_000, 1_000_000, 'approved') // outstanding 2,000,000
  await advance(companyB, carl, 'USD', 500, 100, 'partially_settled', 50) // outstanding 350 (500 - 100 - 50)
  // a currency in which Carl has only a request waiting for approval
  await advance(companyB, carl, 'EUR', 40, 0, 'pending_approval')

  // Company C: the administrator holds no role here, so none of it may ever reach them.
  const dina = await employee(companyC, 'Dina')
  await advance(companyC, dina, 'IQD', 9_000_000, 0, 'approved')
})

afterAll(async () => {
  await cleanup()
  await pool.end()
})

interface EmployeeRow {
  employee_name: string
  currency_code: string
  advance_count: number
  open_count: number
  waiting_count: number
  total_waiting: string
  total_issued: string
  total_settled: string
  total_returned: string
  total_outstanding: string
}
interface Totals {
  currency_code: string
  advance_count: number
  open_count: number
  waiting_count: number
  employee_count: number
  total_waiting: string
  total_issued: string
  total_settled: string
  total_outstanding: string
}
const num = (v: string | number) => Number(v)

async function dashboard(token: string, query: Record<string, string> = {}) {
  return request(app).get('/finance/advances/dashboard').query(query).set(bearer(token))
}
const row = (rows: EmployeeRow[], name: string, ccy: string) => rows.find((r) => r.employee_name === name && r.currency_code === ccy)

describe('the employee table counts every issued advance, one row per employee and currency', () => {
  it("shows what each employee was given, has settled and still owes, in each currency", async () => {
    const res = await dashboard(sysAdminToken)
    expect(res.status).toBe(200)
    const rows = res.body.data.by_employee as EmployeeRow[]
    const annIqd = row(rows, 'Ann Dash', 'IQD')
    expect(annIqd).toMatchObject({ advance_count: 2, open_count: 1, waiting_count: 2 })
    expect(num(annIqd!.total_waiting)).toBe(17_776)
    expect(num(annIqd!.total_issued)).toBe(1_500_000)
    expect(num(annIqd!.total_settled)).toBe(900_000)
    expect(num(annIqd!.total_returned)).toBe(0)
    expect(num(annIqd!.total_outstanding)).toBe(600_000)
    const annUsd = row(rows, 'Ann Dash', 'USD')
    expect(annUsd).toMatchObject({ advance_count: 1, open_count: 1, waiting_count: 0 })
    expect(num(annUsd!.total_waiting)).toBe(0)
    expect(num(annUsd!.total_issued)).toBe(1_000)
    expect(num(annUsd!.total_settled)).toBe(0)
    expect(num(annUsd!.total_outstanding)).toBe(1_000)
  })

  it('keeps an employee whose advances are ALL settled (they used to vanish)', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    const bob = row(rows, 'Bob Dash', 'IQD')
    expect(bob).toMatchObject({ advance_count: 1, open_count: 0 })
    expect(num(bob!.total_issued)).toBe(200_000)
    expect(num(bob!.total_settled)).toBe(200_000)
    expect(num(bob!.total_outstanding)).toBe(0)
  })

  it('never blends two currencies into one row', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    // Ann has two currencies, so two rows; and each employee and currency appears once
    expect(rows.filter((r) => r.employee_name === 'Ann Dash')).toHaveLength(2)
    const keys = rows.map((r) => `${r.employee_name}|${r.currency_code}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('keeps an employee whose advances are all WAITING for the cash (they used to vanish)', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    const eve = row(rows, 'Eve Dash', 'IQD')
    expect(eve).toMatchObject({ advance_count: 0, open_count: 0, waiting_count: 1 })
    expect(num(eve!.total_waiting)).toBe(4_000_000)
    // no cash has left, so none of it is issued, settled or outstanding
    expect(num(eve!.total_issued)).toBe(0)
    expect(num(eve!.total_settled)).toBe(0)
    expect(num(eve!.total_outstanding)).toBe(0)
  })

  it('does not list an employee whose advances were all rejected, cancelled or never sent', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    expect(rows.some((r) => r.employee_name === 'Fred Dash')).toBe(false)
  })

  it('counts waiting advances apart from issued ones, and leaves out rejected, cancelled and draft', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    const ann = row(rows, 'Ann Dash', 'IQD')!
    // waiting = the pending-approval 9,999 and the awaiting-cash 7,777, none of the 8,888 / 6,666 / 5,555
    expect(num(ann.total_waiting)).toBe(17_776)
    expect(ann.waiting_count).toBe(2)
    // issued and outstanding are still only the two advances that were paid out
    expect(num(ann.total_issued)).toBe(1_500_000)
    expect(ann.advance_count).toBe(2)
    expect(num(ann.total_outstanding)).toBe(600_000)
  })

  it('sorts each currency by what is still outstanding, biggest first', async () => {
    const rows = (await dashboard(sysAdminToken)).body.data.by_employee as EmployeeRow[]
    const iqd = rows.filter((r) => r.currency_code === 'IQD')
    expect(iqd.map((r) => r.employee_name)).toEqual(['Ann Dash', 'Bob Dash', 'Eve Dash'])
    // currencies come in order, not interleaved
    expect(rows.map((r) => r.currency_code)).toEqual(['IQD', 'IQD', 'IQD', 'USD'])
  })
})

describe('the totals and the open list', () => {
  it('gives one total per currency: advances, open ones, employees holding one, issued, settled, outstanding', async () => {
    const totals = (await dashboard(sysAdminToken)).body.data.totals as Totals[]
    expect(totals.map((t) => t.currency_code)).toEqual(['IQD', 'USD'])
    const iqd = totals[0]!
    expect(iqd).toMatchObject({ advance_count: 3, open_count: 1, waiting_count: 3, employee_count: 1 })
    expect(num(iqd.total_waiting)).toBe(4_017_776)
    expect(num(iqd.total_issued)).toBe(1_700_000)
    expect(num(iqd.total_settled)).toBe(1_100_000)
    expect(num(iqd.total_outstanding)).toBe(600_000)
    const usd = totals[1]!
    expect(usd).toMatchObject({ advance_count: 1, open_count: 1, waiting_count: 0, employee_count: 1 })
    expect(num(usd.total_waiting)).toBe(0)
    expect(num(usd.total_issued)).toBe(1_000)
    expect(num(usd.total_outstanding)).toBe(1_000)
  })

  it('lists only the OPEN advances, in every currency, biggest outstanding first within a currency', async () => {
    const adv = (await dashboard(sysAdminToken)).body.data.advances as { currency_code: string; status: string; outstanding_amount: string }[]
    expect(adv.map((a) => `${a.currency_code}:${a.status}`)).toEqual(['IQD:partially_settled', 'USD:approved'])
  })

  it('names the company it read', async () => {
    const res = await dashboard(sysAdminToken)
    expect(res.body.data.company).toEqual({ id: companyA, name: `${PREFIX}Company A` })
  })

  it('still honours currency_code for a browser tab that sends it', async () => {
    const res = await dashboard(sysAdminToken, { currency_code: 'USD' })
    const data = res.body.data as { by_employee: EmployeeRow[]; totals: Totals[]; advances: { currency_code: string }[] }
    expect(data.by_employee.map((r) => r.currency_code)).toEqual(['USD'])
    expect(data.totals.map((t) => t.currency_code)).toEqual(['USD'])
    expect(data.advances.map((a) => a.currency_code)).toEqual(['USD'])
  })
})

describe('reading another company', () => {
  it('lets a system administrator read a company they hold system_admin in, without switching', async () => {
    const res = await dashboard(sysAdminToken, { company_id: companyB })
    expect(res.status).toBe(200)
    expect(res.body.data.company).toEqual({ id: companyB, name: `${PREFIX}Company B` })
    const rows = res.body.data.by_employee as EmployeeRow[]
    expect(rows.map((r) => `${r.employee_name}|${r.currency_code}`)).toEqual(['Carl Dash|EUR', 'Carl Dash|IQD', 'Carl Dash|USD'])
    // a currency with only a request waiting still gets its row, with nothing issued
    const eur = row(rows, 'Carl Dash', 'EUR')!
    expect(eur).toMatchObject({ advance_count: 0, open_count: 0, waiting_count: 1 })
    expect(num(eur.total_waiting)).toBe(40)
    expect(num(eur.total_issued)).toBe(0)
    expect(num(eur.total_outstanding)).toBe(0)
    const usd = row(rows, 'Carl Dash', 'USD')!
    expect(num(usd.total_settled)).toBe(100)
    expect(num(usd.total_returned)).toBe(50)
    expect(num(usd.total_outstanding)).toBe(350)
    // none of company A's people leak into B's view
    expect(rows.some((r) => r.employee_name.startsWith('Ann') || r.employee_name.startsWith('Bob'))).toBe(false)
  })

  it('refuses a company the administrator holds no role in, and says nothing about its data', async () => {
    const res = await dashboard(sysAdminToken, { company_id: companyC })
    expect(res.status).toBe(404)
    expect(JSON.stringify(res.body)).not.toContain('Dina')
  })

  it('refuses a company where their system_admin role is switched off', async () => {
    const res = await dashboard(sysAdminInactiveBToken, { company_id: companyB })
    expect(res.status).toBe(404)
  })

  it('treats an unknown or malformed company id as not found, never a database error', async () => {
    expect((await dashboard(sysAdminToken, { company_id: 'f0000000-0000-0000-0000-00000000dead' })).status).toBe(404)
    expect((await dashboard(sysAdminToken, { company_id: 'not-a-uuid' })).status).toBe(404)
  })

  it('refuses anyone who is not a system administrator, even a company admin', async () => {
    const res = await dashboard(companyAdminToken, { company_id: companyB })
    expect(res.status).toBe(403)
    expect(JSON.stringify(res.body)).not.toContain('Carl')
  })

  it('lets anyone name their own company explicitly (same as leaving it out)', async () => {
    const res = await dashboard(companyAdminToken, { company_id: companyA })
    expect(res.status).toBe(200)
    expect((res.body.data.by_employee as EmployeeRow[]).length).toBe(4)
  })

  it('a company administrator still sees their own company (now including settled advances)', async () => {
    const res = await dashboard(companyAdminToken)
    expect(res.status).toBe(200)
    expect(row(res.body.data.by_employee as EmployeeRow[], 'Bob Dash', 'IQD')).toBeTruthy()
  })
})

describe('GET /finance/advances/dashboard/companies', () => {
  interface CompanyRow {
    company_id: string
    company_name: string
    currency_code: string
    advance_count: number
    open_count: number
  waiting_count: number
    employee_count: number
    total_waiting: string
  total_issued: string
    total_settled: string
    total_returned: string
    total_outstanding: string
  }
  const companies = (token: string) => request(app).get('/finance/advances/dashboard/companies').set(bearer(token))

  it('gives one row per company and currency for the companies the administrator holds system_admin in', async () => {
    const res = await companies(sysAdminToken)
    expect(res.status).toBe(200)
    const rows = res.body.data.companies as CompanyRow[]
    expect(rows.map((r) => `${r.company_name.slice(PREFIX.length)}|${r.currency_code}`)).toEqual([
      'Company A|IQD',
      'Company A|USD',
      'Company B|EUR',
      'Company B|IQD',
      'Company B|USD',
    ])
    const a = rows.find((r) => r.company_id === companyA && r.currency_code === 'IQD')!
    expect(a).toMatchObject({ advance_count: 3, open_count: 1, waiting_count: 3, employee_count: 1 })
    expect(num(a.total_waiting)).toBe(4_017_776)
    expect(num(a.total_issued)).toBe(1_700_000)
    expect(num(a.total_settled)).toBe(1_100_000)
    expect(num(a.total_outstanding)).toBe(600_000)
    const bIqd = rows.find((r) => r.company_id === companyB && r.currency_code === 'IQD')!
    expect(bIqd).toMatchObject({ advance_count: 1, open_count: 1, waiting_count: 0, employee_count: 1 })
    // a currency with only a waiting request still shows, with nothing issued
    const bEur = rows.find((r) => r.company_id === companyB && r.currency_code === 'EUR')!
    expect(bEur).toMatchObject({ advance_count: 0, open_count: 0, waiting_count: 1 })
    expect(num(bEur.total_waiting)).toBe(40)
    expect(num(bEur.total_issued)).toBe(0)
    expect(num(bEur.total_outstanding)).toBe(0)
    expect(num(bIqd.total_issued)).toBe(3_000_000)
    expect(num(bIqd.total_settled)).toBe(1_000_000)
    expect(num(bIqd.total_outstanding)).toBe(2_000_000)
    const bUsd = rows.find((r) => r.company_id === companyB && r.currency_code === 'USD')!
    expect(num(bUsd.total_returned)).toBe(50)
    expect(num(bUsd.total_outstanding)).toBe(350)
  })

  it('never includes a company the administrator holds no role in', async () => {
    const res = await companies(sysAdminToken)
    const rows = res.body.data.companies as CompanyRow[]
    expect(rows.some((r) => r.company_id === companyC)).toBe(false)
    expect(JSON.stringify(res.body)).not.toContain('Dina')
    expect(num(rows.reduce((s, r) => s + (r.currency_code === 'IQD' ? num(r.total_issued) : 0), 0))).toBe(4_700_000)
    // waiting is its own figure: it never inflates what was issued
    expect(num(rows.reduce((s, r) => s + (r.currency_code === 'IQD' ? num(r.total_waiting) : 0), 0))).toBe(4_017_776)
  })

  it('lists the companies the administrator can look at, for the company picker', async () => {
    const res = await companies(sysAdminToken)
    const accessible = res.body.data.accessibleCompanies as { id: string; name: string }[]
    expect(accessible.map((c) => c.id).sort()).toEqual([companyA, companyB].sort())
  })

  it('leaves out a company where the role is switched off', async () => {
    const res = await companies(sysAdminInactiveBToken)
    expect(res.status).toBe(200)
    const rows = res.body.data.companies as CompanyRow[]
    expect([...new Set(rows.map((r) => r.company_id))]).toEqual([companyA])
    expect((res.body.data.accessibleCompanies as { id: string }[]).map((c) => c.id)).toEqual([companyA])
  })

  it('refuses a company administrator', async () => {
    const res = await companies(companyAdminToken)
    expect(res.status).toBe(403)
    expect(JSON.stringify(res.body)).not.toContain('Carl')
  })

  it('refuses a request with no login', async () => {
    const res = await request(app).get('/finance/advances/dashboard/companies')
    expect(res.status).toBe(401)
  })

  it('keeps the administrator who asked (sanity: the fixture user is the one holding both roles)', async () => {
    const r = await pool.query(`SELECT COUNT(*)::INT AS n FROM user_company_roles WHERE user_id=$1 AND role='system_admin' AND is_active`, [userSysAdmin])
    expect(r.rows[0].n).toBe(2)
  })
})
