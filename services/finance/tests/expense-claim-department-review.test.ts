// "Assign to department" on expense claims (migration 339, playbook #143): an expense approver hands a SUBMITTED claim to ONE
// employee, who approves it first or rejects it outright; the approver's own approve waits until the employee has approved or
// the assignment is withdrawn.
//
// Real Postgres through the real routes (supertest). The assignee is a plain `user` with NO finance.expenses.* permission,
// which is who most employees are (playbook #57): the assignment itself is what lets them open and decide this one claim.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { createHash } from 'crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { hashPassword, signAccessToken } from '@fnc-erp/auth'
import { TEST_COMPANY_ID, createTestUser, cleanFinanceData, getAccountId } from './setup.js'

const app = createApp()
const OTHER_COMPANY_ID = '00000000-0000-0000-0000-000000000001'
const REFRESH_HASH = 'test-refresh-hash-finance-dept-review'
const PREFIX = 'exp-dept'

let adminToken: string
let ownerToken: string
let approverToken: string
let assigneeToken: string
let assigneeUserId: string
let secondToken: string
let strangerToken: string
let outsiderToken: string
let assigneeEmpId: string
let secondEmpId: string
let noLoginEmpId: string
let terminatedEmpId: string
let foreignEmpId: string
let categoryId: string

async function makeUser(
  email: string,
  companyId: string,
  role: string,
): Promise<{ userId: string; token: string }> {
  const passwordHash = await hashPassword('TestPass123!')
  const u = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,$2)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [email, passwordHash],
  )
  const userId = u.rows[0]!.id
  await pool.query(
    `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`,
    [userId, companyId, role],
  )
  const token = signAccessToken({ userId, companyId, role, module: 'all', sessionId: 'test-session' })
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, refresh_token_hash, expires_at, refresh_expires_at)
     VALUES ($1,$2,$3,NOW() + INTERVAL '1 hour',NOW() + INTERVAL '7 days') ON CONFLICT DO NOTHING`,
    [userId, createHash('sha256').update(token).digest('hex'), `${REFRESH_HASH}-${userId}`],
  )
  return { userId, token }
}

async function makeEmployee(
  companyId: string,
  userId: string | null,
  number: string,
  first: string,
  status = 'active',
): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number, status)
     VALUES ($1,$2,$3,'Reviewer',CURRENT_DATE,$4,$5) RETURNING id`,
    [companyId, userId, first, number, status],
  )
  return r.rows[0]!.id
}

async function cleanFixtures(): Promise<void> {
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_categories WHERE company_id=$1 AND name LIKE 'Dept Test%'`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE 'EXP-DEPT-%'`)
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE '${PREFIX}-%')`)
  await pool.query(`DELETE FROM users WHERE email LIKE '${PREFIX}-%'`)
  await pool.query(`DELETE FROM sessions WHERE refresh_token_hash LIKE $1`, [`${REFRESH_HASH}%`])
  await pool.query(`DELETE FROM service_outbox WHERE event_type LIKE 'EXPENSE_DEPT_REVIEW_%'`)
}

beforeAll(async () => {
  adminToken = (await createTestUser()).token
  await cleanFixtures()

  ownerToken = (await makeUser(`${PREFIX}-owner@fnc-erp.local`, TEST_COMPANY_ID, 'user')).token
  const owner = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email=$1`, [`${PREFIX}-owner@fnc-erp.local`])
  await makeEmployee(TEST_COMPANY_ID, owner.rows[0]!.id, 'EXP-DEPT-OWNER', 'Owner')

  // The approver is a plain user who holds the claim approval permission (not an admin role).
  const approver = await makeUser(`${PREFIX}-approver@fnc-erp.local`, TEST_COMPANY_ID, 'user')
  approverToken = approver.token
  await pool.query(
    `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level)
     VALUES ($1,$2,'finance.expenses.view','view'), ($1,$2,'finance.expenses.approve','approve')
     ON CONFLICT (user_id, company_id, permission_key) DO NOTHING`,
    [approver.userId, TEST_COMPANY_ID],
  )

  // The assignee and a second employee hold NO finance.expenses.* permission.
  const assignee = await makeUser(`${PREFIX}-assignee@fnc-erp.local`, TEST_COMPANY_ID, 'user')
  assigneeToken = assignee.token
  assigneeUserId = assignee.userId
  assigneeEmpId = await makeEmployee(TEST_COMPANY_ID, assignee.userId, 'EXP-DEPT-A1', 'Assignee')
  const second = await makeUser(`${PREFIX}-second@fnc-erp.local`, TEST_COMPANY_ID, 'user')
  secondToken = second.token
  secondEmpId = await makeEmployee(TEST_COMPANY_ID, second.userId, 'EXP-DEPT-A2', 'Second')
  strangerToken = (await makeUser(`${PREFIX}-stranger@fnc-erp.local`, TEST_COMPANY_ID, 'user')).token
  outsiderToken = (await makeUser(`${PREFIX}-outsider@fnc-erp.local`, OTHER_COMPANY_ID, 'company_admin')).token

  noLoginEmpId = await makeEmployee(TEST_COMPANY_ID, null, 'EXP-DEPT-NOLOGIN', 'NoLogin')
  const gone = await makeUser(`${PREFIX}-gone@fnc-erp.local`, TEST_COMPANY_ID, 'user')
  terminatedEmpId = await makeEmployee(TEST_COMPANY_ID, gone.userId, 'EXP-DEPT-GONE', 'Gone', 'terminated')
  const foreign = await makeUser(`${PREFIX}-foreign@fnc-erp.local`, OTHER_COMPANY_ID, 'user')
  foreignEmpId = await makeEmployee(OTHER_COMPANY_ID, foreign.userId, 'EXP-DEPT-FOREIGN', 'Foreign')

  const gl = await getAccountId('5700')
  categoryId = (
    await pool.query<{ id: string }>(
      `INSERT INTO expense_categories (company_id, name, gl_account_id) VALUES ($1,'Dept Test Fuel',$2) RETURNING id`,
      [TEST_COMPANY_ID, gl],
    )
  ).rows[0]!.id
})

afterAll(async () => {
  await cleanFixtures()
  await cleanFinanceData()
  await pool.end()
})

beforeEach(async () => {
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM service_outbox WHERE event_type LIKE 'EXPENSE_DEPT_REVIEW_%'`)
})

async function fileClaim(): Promise<string> {
  const res = await request(app)
    .post('/finance/expense-claims/request-self')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({
      currency_code: 'IQD',
      lines: [
        { expense_date: '2026-03-02', category_id: categoryId, description: 'Fuel', amount: 20000 },
        { expense_date: '2026-03-01', category_id: categoryId, description: 'Taxi', amount: 10000 },
      ],
    })
  expect(res.status).toBe(201)
  return res.body.data.id as string
}

const post = (path: string, token: string, body: object = {}) =>
  request(app).post(`/finance/expense-claims${path}`).set('Authorization', `Bearer ${token}`).send(body)
const get = (path: string, token: string) =>
  request(app).get(`/finance/expense-claims${path}`).set('Authorization', `Bearer ${token}`)
const assign = (id: string, employeeId: string, token = approverToken) =>
  post(`/${id}/assign-department`, token, { employee_id: employeeId })

async function row(id: string): Promise<Record<string, any>> {
  const r = await pool.query(`SELECT * FROM expense_claims WHERE id=$1`, [id])
  return r.rows[0] as Record<string, any>
}

describe('assigning', () => {
  it('an expense approver (permission only, no admin role) assigns a submitted claim to an employee', async () => {
    const id = await fileClaim()
    const res = await assign(id, assigneeEmpId)
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('submitted')
    expect(res.body.data.department_review).toMatchObject({
      employee_id: assigneeEmpId,
      employee_name: 'Assignee Reviewer',
      status: 'pending',
    })
    const db = await row(id)
    expect(db.dept_review_employee_id).toBe(assigneeEmpId)
    expect(db.dept_review_status).toBe('pending')
    expect(db.dept_review_assigned_by).not.toBeNull()
    expect(db.dept_review_assigned_at).not.toBeNull()
    expect(db.status).toBe('submitted')
  })

  it('an admin may assign too', async () => {
    const id = await fileClaim()
    expect((await assign(id, assigneeEmpId, adminToken)).status).toBe(200)
  })

  it('tells the assignee, with the id the worker reads', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const out = await pool.query(
      `SELECT event_type, payload FROM service_outbox WHERE event_type='EXPENSE_DEPT_REVIEW_REQUIRED'`,
    )
    expect(out.rows).toHaveLength(1)
    const payload = out.rows[0]!.payload as Record<string, string>
    expect(payload['userId']).toBe(assigneeUserId)
    expect(payload['claimId']).toBe(id)
    expect(payload['companyId']).toBe(TEST_COMPANY_ID)
  })

  it('refuses a user without the approval permission, and writes nothing', async () => {
    const id = await fileClaim()
    expect((await assign(id, assigneeEmpId, strangerToken)).status).toBe(403)
    expect((await assign(id, assigneeEmpId, ownerToken)).status).toBe(403)
    expect((await row(id)).dept_review_employee_id).toBeNull()
  })

  it('the assignee cannot assign it onward', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await assign(id, secondEmpId, assigneeToken)).status).toBe(403)
    expect((await row(id)).dept_review_employee_id).toBe(assigneeEmpId)
  })

  it('only a submitted claim can be assigned', async () => {
    const id = await fileClaim()
    await pool.query(`UPDATE expense_claims SET status='approved' WHERE id=$1`, [id])
    expect((await assign(id, assigneeEmpId)).status).toBe(409)
    await pool.query(`UPDATE expense_claims SET status='rejected' WHERE id=$1`, [id])
    expect((await assign(id, assigneeEmpId)).status).toBe(409)
    await pool.query(`UPDATE expense_claims SET status='draft' WHERE id=$1`, [id])
    expect((await assign(id, assigneeEmpId)).status).toBe(409)
    expect((await row(id)).dept_review_employee_id).toBeNull()
  })

  it.each([
    ['an employee with no login', () => noLoginEmpId],
    ['a terminated employee', () => terminatedEmpId],
    ["another company's employee", () => foreignEmpId],
    ['an unknown employee', () => '00000000-0000-4000-8000-000000000099'],
  ])('refuses %s', async (_label, empId) => {
    const id = await fileClaim()
    const res = await assign(id, empId())
    expect(res.status).toBe(422)
    expect((await row(id)).dept_review_employee_id).toBeNull()
  })

  it('refuses a body with no employee', async () => {
    const id = await fileClaim()
    expect((await post(`/${id}/assign-department`, approverToken, {})).status).toBe(422)
  })

  it("another company's administrator cannot see or assign it", async () => {
    const id = await fileClaim()
    expect((await assign(id, assigneeEmpId, outsiderToken)).status).toBe(404)
    expect((await row(id)).dept_review_employee_id).toBeNull()
  })

  it('reassigning while pending replaces the assignee and starts the review again', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const again = await assign(id, secondEmpId)
    expect(again.status).toBe(200)
    expect(again.body.data.department_review.employee_id).toBe(secondEmpId)
    expect((await row(id)).dept_review_status).toBe('pending')
    // the first assignee no longer has it
    expect((await get(`/${id}`, assigneeToken)).status).toBe(403)
    expect((await get(`/${id}`, secondToken)).status).toBe(200)
  })

  it('cannot be reassigned once the employee has approved it', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    const res = await assign(id, secondEmpId)
    expect(res.status).toBe(409)
    expect((await row(id)).dept_review_employee_id).toBe(assigneeEmpId)
  })
})

describe('the final approve waits for the employee', () => {
  it('is refused while the review is pending, naming the employee, and the claim stays submitted', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const res = await post(`/${id}/approve`, approverToken)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('DEPT_REVIEW_PENDING')
    expect(res.body.error.message).toContain('Assignee Reviewer')
    expect((await row(id)).status).toBe('submitted')
    // an administrator is held back too
    expect((await post(`/${id}/approve`, adminToken)).status).toBe(409)
  })

  it('goes through once the employee approved: the claim comes back to the approver', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const done = await post(`/${id}/department-review/approve`, assigneeToken, { note: 'Receipts match' })
    expect(done.status).toBe(200)
    expect(done.body.data.department_review.status).toBe('approved')
    expect((await row(id)).status).toBe('submitted')
    const res = await post(`/${id}/approve`, approverToken)
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('approved')
    // the record of who looked at it first stays on the claim
    const db = await row(id)
    expect(db.dept_review_status).toBe('approved')
    expect(db.dept_review_note).toBe('Receipts match')
    expect(db.dept_review_decided_at).not.toBeNull()
  })

  it('goes through when nobody was assigned (nothing changes for the existing flow)', async () => {
    const id = await fileClaim()
    expect((await post(`/${id}/approve`, approverToken)).status).toBe(200)
  })

  it('goes through after the assignment is withdrawn', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const w = await post(`/${id}/withdraw-department`, approverToken)
    expect(w.status).toBe(200)
    expect(w.body.data.department_review).toBeNull()
    const db = await row(id)
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    expect((await post(`/${id}/approve`, approverToken)).status).toBe(200)
  })

  it('a wrong-status answer is still the status error, not the review one', async () => {
    const id = await fileClaim()
    await pool.query(`UPDATE expense_claims SET status='draft' WHERE id=$1`, [id])
    const res = await post(`/${id}/approve`, approverToken)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('INVALID_STATUS')
  })
})

describe('withdrawing', () => {
  it('needs a pending assignment', async () => {
    const id = await fileClaim()
    expect((await post(`/${id}/withdraw-department`, approverToken)).status).toBe(409)
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    // after the employee approved there is nothing to withdraw
    expect((await post(`/${id}/withdraw-department`, approverToken)).status).toBe(409)
    expect((await row(id)).dept_review_status).toBe('approved')
  })

  it('is for the approvers only', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/withdraw-department`, assigneeToken)).status).toBe(403)
    expect((await post(`/${id}/withdraw-department`, strangerToken)).status).toBe(403)
    expect((await row(id)).dept_review_status).toBe('pending')
  })

  it("another company's administrator cannot withdraw it", async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/withdraw-department`, outsiderToken)).status).toBe(409)
    expect((await row(id)).dept_review_status).toBe('pending')
  })
})

describe('the assigned employee', () => {
  it('can open the claim without any expense permission, and is told what they may do', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const res = await get(`/${id}`, assigneeToken)
    expect(res.status).toBe(200)
    expect(res.body.data.lines).toHaveLength(2)
    expect(res.body.data.can_decide_department).toBe(true)
    expect(res.body.data.can_assign_department).toBe(false)
    expect(res.body.data.department_review.employee_name).toBe('Assignee Reviewer')
  })

  it('an approver sees they may assign, but not decide', async () => {
    const id = await fileClaim()
    const res = await get(`/${id}`, approverToken)
    expect(res.body.data.can_assign_department).toBe(true)
    expect(res.body.data.can_decide_department).toBe(false)
    expect(res.body.data.department_review).toBeNull()
  })

  it('nobody else can open it: not the stranger, not the second employee', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await get(`/${id}`, strangerToken)).status).toBe(403)
    expect((await get(`/${id}`, secondToken)).status).toBe(403)
  })

  it('loses the right to open it once they decided', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    expect((await get(`/${id}`, assigneeToken)).status).toBe(403)
  })

  it('approves once; a second approve is refused', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/department-review/approve`, assigneeToken)).status).toBe(200)
    expect((await post(`/${id}/department-review/approve`, assigneeToken)).status).toBe(403)
  })

  it('nobody but the assignee can approve the department review, administrators included', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/department-review/approve`, strangerToken)).status).toBe(403)
    expect((await post(`/${id}/department-review/approve`, secondToken)).status).toBe(403)
    expect((await post(`/${id}/department-review/approve`, adminToken)).status).toBe(403)
    expect((await post(`/${id}/department-review/approve`, approverToken)).status).toBe(403)
    expect((await row(id)).dept_review_status).toBe('pending')
  })

  it('cannot give the final approval, assign, withdraw or pay it', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/approve`, assigneeToken)).status).toBe(403)
    expect((await assign(id, secondEmpId, assigneeToken)).status).toBe(403)
    expect((await post(`/${id}/withdraw-department`, assigneeToken)).status).toBe(403)
    expect((await post(`/${id}/post-payment`, assigneeToken, {})).status).toBe(403)
    expect((await row(id)).status).toBe('submitted')
  })

  it('can reject it outright, which is the ordinary rejection and clears the review', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const res = await post(`/${id}/reject`, assigneeToken, { reason: 'Receipt is for another trip' })
    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('rejected')
    const db = await row(id)
    expect(db.status).toBe('rejected')
    expect(db.rejection_reason).toBe('Receipt is for another trip')
    expect(db.rejected_by).not.toBeNull()
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
  })

  it('may flag lines in the rejection, like an approver', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    const lines = await pool.query<{ id: string }>(
      `SELECT id FROM expense_claim_lines WHERE claim_id=$1 ORDER BY line_number`,
      [id],
    )
    const res = await post(`/${id}/reject`, assigneeToken, {
      lineFlags: [{ lineId: lines.rows[0]!.id, reason: 'Wrong amount' }],
    })
    expect(res.status).toBe(200)
    const flagged = await pool.query(`SELECT flag_reason FROM expense_claim_lines WHERE id=$1`, [lines.rows[0]!.id])
    expect(flagged.rows[0]!.flag_reason).toBe('Wrong amount')
  })

  it('cannot reject a claim that was not assigned to them', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/reject`, secondToken, { reason: 'no' })).status).toBe(403)
    expect((await post(`/${id}/reject`, strangerToken, { reason: 'no' })).status).toBe(403)
    expect((await row(id)).status).toBe('submitted')
  })

  it('cannot reject once they approved (they decided), nor a claim that has moved on', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    expect((await post(`/${id}/reject`, assigneeToken, { reason: 'changed my mind' })).status).toBe(403)
    // the approver approves it; the assignee still cannot reject an approved claim
    await post(`/${id}/approve`, approverToken)
    expect((await post(`/${id}/reject`, assigneeToken, { reason: 'late' })).status).toBe(403)
    expect((await row(id)).status).toBe('approved')
  })

  it('a rejection with no reason and no flagged line is still refused for them', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/reject`, assigneeToken, {})).status).toBe(422)
    expect((await row(id)).status).toBe('submitted')
  })

  it('tells the approver who assigned it when they approve', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    const out = await pool.query(
      `SELECT payload FROM service_outbox WHERE event_type='EXPENSE_DEPT_REVIEW_DECIDED'`,
    )
    expect(out.rows).toHaveLength(1)
    const payload = out.rows[0]!.payload as Record<string, string>
    expect(payload['claimId']).toBe(id)
    expect(payload['body']).toContain('Assignee Reviewer')
  })
})

describe('the review never carries into a new round', () => {
  it('a rejection by the approver clears a pending review', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await post(`/${id}/reject`, adminToken, { reason: 'fix it' })).status).toBe(200)
    expect((await row(id)).dept_review_employee_id).toBeNull()
  })

  it('an approved review does not survive reject, revise and resubmit', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    await post(`/${id}/reject`, adminToken, { reason: 'fix it' })
    const lines = await pool.query<{ id: string; amount: string }>(
      `SELECT id, amount FROM expense_claim_lines WHERE claim_id=$1 ORDER BY line_number`,
      [id],
    )
    const revised = await post(`/${id}/revise`, ownerToken, {
      resubmit: true,
      lines: lines.rows.map((l, i) => ({
        id: l.id,
        expense_date: i === 0 ? '2026-03-02' : '2026-03-01',
        amount: Number(l.amount),
      })),
    })
    expect(revised.status).toBe(200)
    expect(revised.body.data.status).toBe('submitted')
    const db = await row(id)
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    // nothing blocks the approver in the new round, and the old assignee has no claim to open
    expect((await get(`/${id}`, assigneeToken)).status).toBe(403)
    expect((await post(`/${id}/approve`, approverToken)).status).toBe(200)
  })

  it('failing the audit sends it back to draft with no review left', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await post(`/${id}/department-review/approve`, assigneeToken)
    await post(`/${id}/approve`, approverToken)
    await pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level)
       SELECT id, $1, 'finance.expenses.audit', 'approve' FROM users WHERE email=$2
       ON CONFLICT (user_id, company_id, permission_key) DO NOTHING`,
      [TEST_COMPANY_ID, `${PREFIX}-approver@fnc-erp.local`],
    )
    const res = await post(`/${id}/fail-audit`, adminToken, { reason: 'Not enough proof' })
    expect(res.status).toBe(200)
    const db = await row(id)
    expect(db.status).toBe('draft')
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
  })
})

describe('a stale review planted on a claim that left the approval step', () => {
  // Each way into the approval step clears the review itself (defence in depth: leaving it also clears it), so a review that
  // somehow survived is never seen by the next round.
  const plant = (id: string, status: string) =>
    pool.query(
      `UPDATE expense_claims SET status=$2, dept_review_employee_id=$3, dept_review_status='approved', dept_review_assigned_by=NULL,
              dept_review_assigned_at=NOW(), dept_review_decided_at=NOW(), dept_review_note='old' WHERE id=$1`,
      [id, status, assigneeEmpId],
    )

  it('Submit from draft clears it', async () => {
    const id = await fileClaim()
    await plant(id, 'draft')
    const res = await post(`/${id}/submit`, adminToken)
    expect(res.status).toBe(200)
    const db = await row(id)
    expect(db.status).toBe('submitted')
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    expect(db.dept_review_note).toBeNull()
  })

  it('an edit and resubmit of a rejected claim clears it', async () => {
    const id = await fileClaim()
    await plant(id, 'rejected')
    const lines = await pool.query<{ id: string; amount: string }>(
      `SELECT id, amount FROM expense_claim_lines WHERE claim_id=$1 ORDER BY line_number`,
      [id],
    )
    const res = await post(`/${id}/revise`, ownerToken, {
      resubmit: true,
      lines: lines.rows.map((l, i) => ({ id: l.id, expense_date: i === 0 ? '2026-03-02' : '2026-03-01', amount: Number(l.amount) })),
    })
    expect(res.status).toBe(200)
    const db = await row(id)
    expect(db.status).toBe('submitted')
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
  })

  it('an edit that is not resubmitted leaves the rejected claim as it is (nothing re-entered the approval step)', async () => {
    const id = await fileClaim()
    await plant(id, 'rejected')
    const lines = await pool.query<{ id: string; amount: string }>(
      `SELECT id, amount FROM expense_claim_lines WHERE claim_id=$1 ORDER BY line_number`,
      [id],
    )
    const res = await post(`/${id}/revise`, ownerToken, {
      resubmit: false,
      lines: lines.rows.map((l, i) => ({ id: l.id, expense_date: i === 0 ? '2026-03-02' : '2026-03-01', amount: Number(l.amount) })),
    })
    expect(res.status).toBe(200)
    expect((await row(id)).status).toBe('rejected')
  })
})

describe("the assignee's right to open and reject is tied to the review step and to the company", () => {
  it('ends with the step: a claim that moved past Submitted with a review still pending cannot be opened or rejected by them', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    await pool.query(`UPDATE expense_claims SET status='approved' WHERE id=$1`, [id])
    expect((await get(`/${id}`, assigneeToken)).status).toBe(403)
    expect((await post(`/${id}/reject`, assigneeToken, { reason: 'late' })).status).toBe(403)
    expect((await row(id)).status).toBe('approved')
  })

  it('does not reach across companies: the same person signed into another company is refused at the gate', async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    // the assignee also holds a role in the other company and works there
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'user','all') ON CONFLICT DO NOTHING`,
      [assigneeUserId, OTHER_COMPANY_ID],
    )
    const token = signAccessToken({
      userId: assigneeUserId,
      companyId: OTHER_COMPANY_ID,
      role: 'user',
      module: 'all',
      sessionId: 'test-session',
    })
    await pool.query(
      `INSERT INTO sessions (user_id, token_hash, refresh_token_hash, expires_at, refresh_expires_at)
       VALUES ($1,$2,$3,NOW() + INTERVAL '1 hour',NOW() + INTERVAL '7 days') ON CONFLICT DO NOTHING`,
      [assigneeUserId, createHash('sha256').update(token).digest('hex'), `${REFRESH_HASH}-${assigneeUserId}-other`],
    )
    // refused by the permission gate (403), not let through to a handler that answers 404 / 409
    expect((await get(`/${id}`, token)).status).toBe(403)
    expect((await post(`/${id}/reject`, token, { reason: 'x' })).status).toBe(403)
  })
})

describe('the worklist of the assignee', () => {
  it('lists the claims waiting on the caller, with their lines, and nothing else', async () => {
    const id = await fileClaim()
    const other = await fileClaim()
    await assign(id, assigneeEmpId)
    await assign(other, secondEmpId)
    const mine = await get('/awaiting-my-review', assigneeToken)
    expect(mine.status).toBe(200)
    expect(mine.body.data.map((c: { id: string }) => c.id)).toEqual([id])
    expect(mine.body.data[0].lines).toHaveLength(2)
    expect((await get('/awaiting-my-review', strangerToken)).body.data).toEqual([])
  })

  it('drops a claim once the employee decided or the assignment was withdrawn', async () => {
    const a = await fileClaim()
    const b = await fileClaim()
    await assign(a, assigneeEmpId)
    await assign(b, assigneeEmpId)
    await post(`/${a}/department-review/approve`, assigneeToken)
    await post(`/${b}/withdraw-department`, approverToken)
    expect((await get('/awaiting-my-review', assigneeToken)).body.data).toEqual([])
  })

  it("never shows another company's claims", async () => {
    const id = await fileClaim()
    await assign(id, assigneeEmpId)
    expect((await get('/awaiting-my-review', outsiderToken)).body.data).toEqual([])
  })
})

describe('the two services use the same words', () => {
  // The finance service cannot import the gateway's file, so the rules are written twice and pinned to each other.
  const finance = readFileSync(resolve(__dirname, '../src/lib/departmentReview.ts'), 'utf8')
  const gateway = readFileSync(resolve(__dirname, '../../gateway/src/lib/departmentReview.ts'), 'utf8')
  const lines = (src: string, needle: string) => src.split('\n').filter((l) => l.includes(needle)).map((l) => l.trim())

  it.each([
    'This is assigned to ${who} for a department review.',
    'That employee is not active',
    'That employee has no login, so they cannot review it',
    'That employee has no active login, so they cannot review it',
    'Employee not found',
  ])('both files carry the sentence "%s"', (sentence) => {
    expect(finance).toContain(sentence)
    expect(gateway).toContain(sentence)
    expect(lines(finance, sentence)).toEqual(lines(gateway, sentence))
  })
})
