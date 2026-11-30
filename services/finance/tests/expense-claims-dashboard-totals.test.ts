// Expense claims dashboard: a rejected claim was refused and a draft was never
// filed, so neither belongs in the totals, the per-employee rows or either count.
// The claims LIST still carries every claim so a person can find them.
// Real Postgres through the real route. The claims use a currency of their own
// (ZZZ) so the shared test company's other claims cannot move the numbers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { TEST_COMPANY_ID, createTestUser } from './setup.js'

const app = createApp()
const PREFIX = 'G-EXPDASH-TEST-'
const CURRENCY = 'ZZZ'

let token: string
let employeeId: string
let otherEmployeeId: string

interface Rollup {
  employee_id: string
  currency_code: string
  claim_count: number
  total_amount: string
}
interface Total {
  currency_code: string
  claim_count: number
  total_amount: string
}
interface Dash {
  claims: { claim_number: string; status: string }[]
  by_employee: Rollup[]
  totals: Total[]
}

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM expense_claims WHERE claim_number LIKE $1`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${PREFIX}%`])
}

async function makeEmployee(tag: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, first_name, last_name, hire_date, employee_number, status)
     VALUES ($1,'ExpDash',$2,CURRENT_DATE,$3,'active') RETURNING id`,
    [TEST_COMPANY_ID, tag, `${PREFIX}${tag}-${Date.now()}`],
  )
  return r.rows[0]!.id
}

async function claim(employee: string, status: string, amount: number, n: string): Promise<void> {
  await pool.query(
    `INSERT INTO expense_claims (company_id, claim_number, employee_id, employee_name, currency_code, total_amount, status)
     VALUES ($1,$2,$3,'ExpDash Tester',$4,$5,$6)`,
    [TEST_COMPANY_ID, `${PREFIX}${n}`, employee, CURRENCY, amount, status],
  )
}

async function dashboard(): Promise<Dash> {
  const res = await request(app)
    .get('/finance/expense-claims/dashboard')
    .set('Authorization', `Bearer ${token}`)
  expect(res.status).toBe(200)
  return res.body.data as Dash
}

beforeAll(async () => {
  await cleanup()
  token = (await createTestUser()).token
  employeeId = await makeEmployee('Main')
  otherEmployeeId = await makeEmployee('OnlyRejected')

  // Main employee: counted statuses 100 + 200 + 400 + 800, then a rejected 5,000 and a draft 7,000.
  await claim(employeeId, 'submitted', 100, 'A')
  await claim(employeeId, 'approved', 200, 'B')
  await claim(employeeId, 'posted', 400, 'C')
  await claim(employeeId, 'paid', 800, 'D')
  await claim(employeeId, 'rejected', 5000, 'E')
  await claim(employeeId, 'draft', 7000, 'F')
  // An employee whose only claim was rejected has nothing to show in the roll-up.
  await claim(otherEmployeeId, 'rejected', 900, 'G')
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM sessions WHERE refresh_token_hash = 'test-refresh-hash-finance'`)
  await pool.query(`DELETE FROM users WHERE email = 'finance-test@fnc-erp.local'`)
  await pool.end()
})

describe('GET /finance/expense-claims/dashboard — what counts', () => {
  it('leaves rejected and draft claims out of the employee amount and count', async () => {
    const d = await dashboard()
    const row = d.by_employee.find((e) => e.employee_id === employeeId && e.currency_code === CURRENCY)
    expect(row).toBeDefined()
    expect(parseFloat(row!.total_amount)).toBe(1500)
    expect(row!.claim_count).toBe(4)
  })

  it('has no row at all for an employee whose only claim was rejected', async () => {
    const d = await dashboard()
    expect(d.by_employee.find((e) => e.employee_id === otherEmployeeId)).toBeUndefined()
  })

  it('totals (the card and the claim count) leave them out too', async () => {
    const d = await dashboard()
    const t = d.totals.find((x) => x.currency_code === CURRENCY)
    expect(t).toBeDefined()
    expect(parseFloat(t!.total_amount)).toBe(1500)
    expect(t!.claim_count).toBe(4)
  })

  it('still lists every claim, rejected and draft ones included, with their status', async () => {
    const d = await dashboard()
    const mine = d.claims.filter((c) => c.claim_number.startsWith(PREFIX))
    expect(mine).toHaveLength(7)
    const status = (n: string): string | undefined =>
      mine.find((c) => c.claim_number === `${PREFIX}${n}`)?.status
    expect(status('E')).toBe('rejected')
    expect(status('F')).toBe('draft')
    expect(status('G')).toBe('rejected')
  })

  it('a claim that becomes rejected stops counting', async () => {
    await pool.query(`UPDATE expense_claims SET status='rejected' WHERE claim_number=$1`, [`${PREFIX}D`])
    const d = await dashboard()
    const t = d.totals.find((x) => x.currency_code === CURRENCY)
    expect(parseFloat(t!.total_amount)).toBe(700)
    expect(t!.claim_count).toBe(3)
    await pool.query(`UPDATE expense_claims SET status='paid' WHERE claim_number=$1`, [`${PREFIX}D`])
  })
})
