// The project of an expense claim (playbook #149): can be set when a claim is filed and set, changed or cleared when a rejected
// claim is revised, for someone who forgot it. Judged in the caller's company: another company's project and an unknown id are
// refused and leave nothing behind. Real Postgres through the real routes (supertest).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { TEST_COMPANY_ID, createTestUser, cleanFinanceData, getAccountId } from './setup.js'

const app = createApp()
// The gateway's fixture company: any OTHER company will do for "a project that is not mine".
const OTHER_COMPANY_ID = '00000000-0000-0000-0000-000000000001'
const PREFIX = 'CPRJT'

let token: string
let userId: string
let categoryId: string
let alpha: string
let beta: string
let foreign: string

async function cleanProjects(): Promise<void> {
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM analytic_accounts WHERE code LIKE $1`, [`%${PREFIX}%`])
}

async function cleanFixtures(): Promise<void> {
  await cleanProjects()
  await pool.query(`DELETE FROM expense_categories WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employees WHERE employee_number='EXP-PRJ-TEST'`)
}

async function project(companyId: string, code: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,$3,'ongoing',$4) RETURNING id`,
    [companyId, `${PREFIX}-${code}`, `Project ${code}`, userId],
  )
  return r.rows[0]!.id
}

function body(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    currency_code: 'IQD',
    lines: [{ expense_date: '2026-01-10', category_id: categoryId, description: 'Project test', amount: 5000 }],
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

async function storedProject(claimId: string): Promise<string | null> {
  const r = await pool.query<{ project_id: string | null }>(`SELECT project_id FROM expense_claims WHERE id=$1`, [claimId])
  return r.rows[0]!.project_id
}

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
  userId = user.userId
  await cleanFixtures()
  const glAccountId = await getAccountId('5700')
  await pool.query(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Project','Tester',CURRENT_DATE,'EXP-PRJ-TEST')
     ON CONFLICT (company_id, employee_number) DO UPDATE SET user_id = EXCLUDED.user_id`,
    [TEST_COMPANY_ID, userId],
  )
  const catRes = await pool.query<{ id: string }>(
    `INSERT INTO expense_categories (company_id, name, gl_account_id) VALUES ($1,'Project Test Category',$2) RETURNING id`,
    [TEST_COMPANY_ID, glAccountId],
  )
  categoryId = catRes.rows[0]!.id
  alpha = await project(TEST_COMPANY_ID, 'A')
  beta = await project(TEST_COMPANY_ID, 'B')
  foreign = await project(OTHER_COMPANY_ID, 'F')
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

describe('project on a new expense claim (request-self)', () => {
  it('saves the chosen project on the claim', async () => {
    const res = await submit({ project_id: alpha })
    expect(res.status).toBe(201)
    expect(await storedProject(res.body.data.id as string)).toBe(alpha)
  })

  it('is optional: a claim with no project is saved with none', async () => {
    const res = await submit()
    expect(res.status).toBe(201)
    expect(await storedProject(res.body.data.id as string)).toBeNull()
  })

  it("refuses another company's project and leaves no claim behind", async () => {
    const res = await submit({ project_id: foreign })
    expect(res.status).toBe(422)
    expect(res.body.error.message).toBe('Project not found')
    expect(await claimCount()).toBe(0)
  })

  it('refuses an id that is no project at all', async () => {
    const res = await submit({ project_id: '11111111-1111-4111-8111-111111111111' })
    expect(res.status).toBe(422)
    expect(await claimCount()).toBe(0)
  })
})

describe('project when a rejected claim is revised', () => {
  it('keeps the stored project when the field is left out', async () => {
    const c = await rejectedClaim({ project_id: alpha })
    const res = await revise(c.id, c.lines)
    expect(res.status).toBe(200)
    expect(await storedProject(c.id)).toBe(alpha)
  })

  it('sets a project on a claim that had none (the person forgot it)', async () => {
    const c = await rejectedClaim()
    const res = await revise(c.id, c.lines, { project_id: alpha })
    expect(res.status).toBe(200)
    expect(res.body.data.project_id).toBe(alpha)
    expect(await storedProject(c.id)).toBe(alpha)
  })

  it('changes the project', async () => {
    const c = await rejectedClaim({ project_id: alpha })
    const res = await revise(c.id, c.lines, { project_id: beta })
    expect(res.status).toBe(200)
    expect(await storedProject(c.id)).toBe(beta)
  })

  it('clears the project when null is sent', async () => {
    const c = await rejectedClaim({ project_id: alpha })
    const res = await revise(c.id, c.lines, { project_id: null })
    expect(res.status).toBe(200)
    expect(await storedProject(c.id)).toBeNull()
  })

  it("refuses another company's project, and changes nothing else either", async () => {
    const c = await rejectedClaim({ project_id: alpha })
    const res = await revise(c.id, c.lines, { project_id: foreign, description: 'Changed text' })
    expect(res.status).toBe(422)
    expect(res.body.error.message).toBe('Project not found')
    expect(await storedProject(c.id)).toBe(alpha)
    const d = await pool.query<{ description: string | null }>(`SELECT description FROM expense_claims WHERE id=$1`, [c.id])
    expect(d.rows[0]!.description).not.toBe('Changed text')
  })

  it('refuses an unknown id', async () => {
    const c = await rejectedClaim()
    const res = await revise(c.id, c.lines, { project_id: '11111111-1111-4111-8111-111111111111' })
    expect(res.status).toBe(422)
    expect(await storedProject(c.id)).toBeNull()
  })

  it('refuses a value that is not an id', async () => {
    const c = await rejectedClaim()
    const res = await revise(c.id, c.lines, { project_id: 'Tower' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(await storedProject(c.id)).toBeNull()
  })

  it('judges only a CHOICE: the project the claim already holds, sent back unchanged, passes even if it now belongs elsewhere', async () => {
    const c = await rejectedClaim({ project_id: alpha })
    // A pointer the routes would never create (older data): sending the same id back must not block the save.
    await pool.query(`UPDATE expense_claims SET project_id=$2 WHERE id=$1`, [c.id, foreign])
    const res = await revise(c.id, c.lines, { project_id: foreign })
    expect(res.status).toBe(200)
    expect(await storedProject(c.id)).toBe(foreign)
  })

  it('shows the project on the reads after it is set', async () => {
    const c = await rejectedClaim()
    await revise(c.id, c.lines, { project_id: beta })
    const res = await request(app).get('/finance/expense-claims/mine').set('Authorization', `Bearer ${token}`)
    const row = (res.body.data as { id: string; project_code: string | null; project_name: string | null }[]).find(
      (r) => r.id === c.id,
    )
    expect(row?.project_code).toBe(`${PREFIX}-B`)
    expect(row?.project_name).toBe('Project B')
  })
})
