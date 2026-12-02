// The city of an expense claim (migration 340, playbook #146): one of the filing company's branches, chosen on the
// New Requisition form (Purpose: Expense). Optional. Judged in the caller's company: another company's branch, an unknown
// id and an inactive branch are refused and leave no claim behind. Real Postgres through the real routes (supertest).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { TEST_COMPANY_ID, createTestUser, cleanFinanceData, getAccountId } from './setup.js'

const app = createApp()
// The gateway's fixture company: any OTHER company will do for "a branch that is not mine".
const OTHER_COMPANY_ID = '00000000-0000-0000-0000-000000000001'
const PREFIX = 'CITYTEST'

let token: string
let categoryId: string
let erbil: string
let basra: string
let basraInactive: string
let foreign: string

async function cleanFixtures(): Promise<void> {
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_categories WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employees WHERE employee_number='EXP-CITY-TEST'`)
  await pool.query(`DELETE FROM company_branches WHERE name LIKE $1`, [`${PREFIX}%`])
}

async function branch(companyId: string, name: string, city: string, active = true): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO company_branches (company_id, name, city, is_active) VALUES ($1,$2,$3,$4) RETURNING id`,
    [companyId, `${PREFIX} ${name}`, city, active],
  )
  return r.rows[0]!.id
}

function body(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    currency_code: 'IQD',
    lines: [{ expense_date: '2026-01-10', category_id: categoryId, description: 'City test', amount: 5000 }],
    ...extra,
  }
}

async function submit(extra: Record<string, unknown> = {}): Promise<request.Response> {
  return request(app).post('/finance/expense-claims/request-self').set('Authorization', `Bearer ${token}`).send(body(extra))
}

async function claimCount(): Promise<number> {
  const r = await pool.query<{ n: string }>(`SELECT count(*) AS n FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  return Number(r.rows[0]!.n)
}

async function storedBranch(claimId: string): Promise<string | null> {
  const r = await pool.query<{ branch_id: string | null }>(`SELECT branch_id FROM expense_claims WHERE id=$1`, [claimId])
  return r.rows[0]!.branch_id
}

// A claim the filer may revise: made through the real route, then sent back (rejected).
async function rejectedClaim(extra: Record<string, unknown> = {}): Promise<{ id: string; lines: { id: string }[] }> {
  const res = await submit(extra)
  expect(res.status).toBe(201)
  await pool.query(`UPDATE expense_claims SET status='rejected' WHERE id=$1`, [res.body.data.id])
  return { id: res.body.data.id as string, lines: res.body.data.lines as { id: string }[] }
}

function revise(id: string, lines: { id: string }[], extra: Record<string, unknown> = {}): request.Test {
  return request(app)
    .post(`/finance/expense-claims/${id}/revise`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      lines: lines.map((l) => ({ id: l.id, expense_date: '2026-01-10', amount: 5000 })),
      ...extra,
    })
}

beforeAll(async () => {
  const user = await createTestUser()
  token = user.token
  await cleanFixtures()
  const glAccountId = await getAccountId('5700')
  // The route finds the filer through employees.user_id.
  await pool.query(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'City','Tester',CURRENT_DATE,'EXP-CITY-TEST')
     ON CONFLICT (company_id, employee_number) DO UPDATE SET user_id = EXCLUDED.user_id`,
    [TEST_COMPANY_ID, user.userId],
  )
  const catRes = await pool.query<{ id: string }>(
    `INSERT INTO expense_categories (company_id, name, gl_account_id) VALUES ($1,'City Test Category',$2) RETURNING id`,
    [TEST_COMPANY_ID, glAccountId],
  )
  categoryId = catRes.rows[0]!.id
  erbil = await branch(TEST_COMPANY_ID, 'Erbil', 'Erbil')
  basra = await branch(TEST_COMPANY_ID, 'Basra', 'Basra')
  basraInactive = await branch(TEST_COMPANY_ID, 'Old office', 'Basra', false)
  foreign = await branch(OTHER_COMPANY_ID, 'Elsewhere', 'Elsewhere')
})

beforeEach(async () => {
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
})

afterAll(async () => {
  await cleanFixtures()
  await cleanFinanceData()
  await pool.end()
})

describe('city on a new expense claim (request-self)', () => {
  it('saves the chosen branch on the claim', async () => {
    const res = await submit({ branch_id: erbil })
    expect(res.status).toBe(201)
    expect(await storedBranch(res.body.data.id)).toBe(erbil)
  })

  it('is optional: a claim with no city is saved with none', async () => {
    const res = await submit()
    expect(res.status).toBe(201)
    expect(await storedBranch(res.body.data.id)).toBeNull()
  })

  it("refuses another company's branch and leaves no claim behind", async () => {
    const res = await submit({ branch_id: foreign })
    expect(res.status).toBe(422)
    expect(res.body.error.message).toBe('City not found')
    expect(await claimCount()).toBe(0)
  })

  it('refuses an id that is no branch at all', async () => {
    const res = await submit({ branch_id: '11111111-1111-4111-8111-111111111111' })
    expect(res.status).toBe(422)
    expect(await claimCount()).toBe(0)
  })

  it('refuses a branch that has been switched off', async () => {
    const res = await submit({ branch_id: basraInactive })
    expect(res.status).toBe(422)
    expect(await claimCount()).toBe(0)
  })

  it('refuses a value that is not an id', async () => {
    const res = await submit({ branch_id: 'Erbil' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await claimCount()).toBe(0)
  })

  it('does not take a claim number for a refused city', async () => {
    const first = await submit()
    await submit({ branch_id: foreign })
    const second = await submit()
    const n = (s: string): number => Number(s.slice(-4))
    expect(n(second.body.data.claim_number as string)).toBe(n(first.body.data.claim_number as string) + 1)
  })
})

describe('the claim reads carry the city name', () => {
  it('GET /mine returns the branch name and city, and null for a claim with none', async () => {
    await submit({ branch_id: erbil })
    await submit()
    const res = await request(app).get('/finance/expense-claims/mine').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    const rows = res.body.data as { branch_id: string | null; branch_name: string | null; branch_city: string | null }[]
    const withCity = rows.find((r) => r.branch_id === erbil)
    expect(withCity?.branch_name).toBe(`${PREFIX} Erbil`)
    expect(withCity?.branch_city).toBe('Erbil')
    const without = rows.find((r) => r.branch_id === null)
    expect(without?.branch_name).toBeNull()
  })

  it('GET /:id returns the branch name', async () => {
    const created = await submit({ branch_id: basra })
    const res = await request(app)
      .get(`/finance/expense-claims/${created.body.data.id as string}`)
      .set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    expect(res.body.data.branch_id).toBe(basra)
    expect(res.body.data.branch_name).toBe(`${PREFIX} Basra`)
  })

  it('never names a branch of another company, even when the claim points at one', async () => {
    const created = await submit()
    // A pointer that the routes would never create: the join must still not leak the other company's branch.
    await pool.query(`UPDATE expense_claims SET branch_id=$2 WHERE id=$1`, [created.body.data.id, foreign])
    const res = await request(app)
      .get(`/finance/expense-claims/${created.body.data.id as string}`)
      .set('Authorization', `Bearer ${token}`)
    expect(res.body.data.branch_name).toBeNull()
  })
})

describe('city when a rejected claim is revised', () => {
  it('keeps the stored city when the field is left out', async () => {
    const c = await rejectedClaim({ branch_id: erbil })
    const res = await revise(c.id, c.lines)
    expect(res.status).toBe(200)
    expect(await storedBranch(c.id)).toBe(erbil)
  })

  it('changes it to another branch of the company', async () => {
    const c = await rejectedClaim({ branch_id: erbil })
    const res = await revise(c.id, c.lines, { branch_id: basra })
    expect(res.status).toBe(200)
    expect(await storedBranch(c.id)).toBe(basra)
  })

  it('clears it with null', async () => {
    const c = await rejectedClaim({ branch_id: erbil })
    const res = await revise(c.id, c.lines, { branch_id: null })
    expect(res.status).toBe(200)
    expect(await storedBranch(c.id)).toBeNull()
  })

  it("refuses another company's branch and changes nothing", async () => {
    const c = await rejectedClaim({ branch_id: erbil })
    const res = await revise(c.id, c.lines, { branch_id: foreign })
    expect(res.status).toBe(422)
    expect(await storedBranch(c.id)).toBe(erbil)
  })

  it('refuses switching to a branch that is switched off', async () => {
    const c = await rejectedClaim({ branch_id: erbil })
    const res = await revise(c.id, c.lines, { branch_id: basraInactive })
    expect(res.status).toBe(422)
    expect(await storedBranch(c.id)).toBe(erbil)
  })

  it('accepts the city the claim already holds even after that branch was switched off', async () => {
    const c = await rejectedClaim({ branch_id: basra })
    await pool.query(`UPDATE company_branches SET is_active=false WHERE id=$1`, [basra])
    try {
      const res = await revise(c.id, c.lines, { branch_id: basra, notes: 'edited' })
      expect(res.status).toBe(200)
      expect(await storedBranch(c.id)).toBe(basra)
    } finally {
      await pool.query(`UPDATE company_branches SET is_active=true WHERE id=$1`, [basra])
    }
  })
})

describe('GET /cities/mine (the editor list)', () => {
  it("lists this company's active branches by name, and nothing else", async () => {
    const res = await request(app).get('/finance/expense-claims/cities/mine').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    const rows = (res.body.data as { id: string; name: string; city: string | null }[]).filter((r) =>
      r.name.startsWith(PREFIX),
    )
    // ordered by name: Basra before Erbil
    expect(rows.map((r) => r.id)).toEqual([basra, erbil])
    expect(rows.map((r) => r.name)).toEqual([`${PREFIX} Basra`, `${PREFIX} Erbil`])
    expect(rows.map((r) => r.city)).toEqual(['Basra', 'Erbil'])
  })

  it('leaves out an inactive branch and another company’s branch', async () => {
    const res = await request(app).get('/finance/expense-claims/cities/mine').set('Authorization', `Bearer ${token}`)
    const ids = (res.body.data as { id: string }[]).map((r) => r.id)
    expect(ids).not.toContain(basraInactive)
    expect(ids).not.toContain(foreign)
  })
})

describe('a deleted branch', () => {
  it('clears the claim city instead of blocking the delete', async () => {
    const temp = await branch(TEST_COMPANY_ID, 'Closing', 'Closing')
    const created = await submit({ branch_id: temp })
    expect(await storedBranch(created.body.data.id)).toBe(temp)
    await pool.query(`DELETE FROM company_branches WHERE id=$1`, [temp])
    expect(await storedBranch(created.body.data.id)).toBeNull()
  })
})
