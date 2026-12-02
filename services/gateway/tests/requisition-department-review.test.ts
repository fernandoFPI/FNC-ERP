// "Assign to department" on requisitions (migration 339, playbook #143): a PO Admin or an administrator hands a requisition that is
// waiting for approval to ONE employee, who approves it first (approveRequisitionDepartmentReview) or rejects it outright
// (rejectRequisitionApproval, extended for them); the administrator's own approve waits until the employee has approved, or the
// assignment is withdrawn.
//
// Real Postgres, real resolvers, and the real schema for the fields the page reads (ApolloServer). One user per role: an
// administrator, a PO Admin (a plain user holding the po_admin position), the assignee and a second employee (plain users with
// no position at all), a stranger and an administrator of another company. The shortest road to Pending approval is a direct
// supply requisition (draft > pending approval).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  assigneeProblem,
  canAssignDepartmentReview,
  canDecideDepartmentReview,
  departmentReviewBlocksApproval,
  departmentReviewPendingMessage,
  readDepartmentReviewStatus,
} from '../src/lib/departmentReview.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'dept-review-test-'
const CODE_PREFIX = 'DRVTEST-'
const EMP_PREFIX = 'DRVTEST-EMP-'

type Who = 'admin' | 'organizer' | 'poadmin' | 'assignee' | 'second' | 'stranger' | 'nologin' | 'gone' | 'foreignadmin' | 'foreignemp'
const WHO: Who[] = ['admin', 'organizer', 'poadmin', 'assignee', 'second', 'stranger', 'nologin', 'gone', 'foreignadmin', 'foreignemp']
const userIds = {} as Record<Who, string>
const empIds = {} as Record<'poadmin' | 'assignee' | 'second' | 'nologin' | 'gone' | 'foreignemp', string>
let projectId: string

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'drv-test' },
})
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')
const adminCtx = (): TestCtx => ctxFor('admin', 'system_admin')
const foreignAdmin = (): TestCtx => ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID)

const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut
const Q = resolvers.Query as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>

// A requisition waiting for approval (organizer: the 'organizer' user, who a plain user cannot act as, so an admin ctx carries his id).
async function pendingRequisition(): Promise<string> {
  const created = (await M.createRequisition(
    null,
    {
      input: { reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: [{ description: 'Item 1', qty: 10, unit_price: 12.5, uom: 'pc', requested_currency_code: 'USD' }],
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  // the organizer review now sits before the approval (playbook #144): confirm it so it waits for the approval
  await M.confirmOrganizerCheck(null, { requisitionId: created.id }, asAdmin('organizer'))
  expect(await statusOf(created.id)).toBe('pending_approval')
  return created.id
}

const assign = (reqId: string, employeeId: string, ctx: TestCtx = adminCtx()) =>
  M.assignRequisitionToDepartment(null, { requisitionId: reqId, employeeId }, ctx)
const withdraw = (reqId: string, ctx: TestCtx = adminCtx()) =>
  M.withdrawRequisitionDepartmentAssignment(null, { requisitionId: reqId }, ctx)
const approveReview = (reqId: string, who: Who = 'assignee', note?: string) =>
  M.approveRequisitionDepartmentReview(null, { requisitionId: reqId, note }, ctxFor(who))
const finalApprove = (reqId: string, ctx: TestCtx = adminCtx()) => M.approveRequisition(null, { id: reqId }, ctx)
// A requisition rejection always flags at least one line with a reason (the existing rule for every approver), so the
// employee's rejection is no different: one flagged line, whose reason is the rejection's.
async function reject(reqId: string, reason: string, ctx: TestCtx, flagReason = reason || 'wrong') {
  const line = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [reqId])).rows[0]!
  return M.rejectRequisitionApproval(null, { id: reqId, reason, lineFlags: [{ lineId: line.id, reason: flagReason }] }, ctx)
}

async function statusOf(reqId: string): Promise<string> {
  return (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]!.status
}
async function reviewRow(reqId: string): Promise<Record<string, any>> {
  return (await pool.query(`SELECT * FROM requisitions WHERE id=$1`, [reqId])).rows[0] as Record<string, any>
}
async function logRows(reqId: string): Promise<{ action: string; actor_position: string | null; notes: string | null }[]> {
  return (
    await pool.query(
      `SELECT action, actor_position, notes FROM requisition_approval_log WHERE requisition_id=$1 ORDER BY created_at, id`,
      [reqId],
    )
  ).rows
}
async function notices(reqId: string, type: string, expectSome = true) {
  const read = async () =>
    (
      await pool.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM service_outbox WHERE event_type=$1 AND payload->>'requisitionId'=$2`,
        [type, reqId],
      )
    ).rows
  if (!expectSome) return read()
  let last = -1
  for (let i = 0; i < 40; i++) {
    const rows = await read()
    if (rows.length > 0 && rows.length === last) return rows
    last = rows.length
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no ${type} notice was written`)
}

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`
  const params = [COMPANY_ID, `${EMAIL_PREFIX}%`]
  await pool.query(
    `DELETE FROM service_outbox WHERE payload->>'requisitionId' IN (SELECT id::text FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2))`,
    params,
  )
  await pool.query(`DELETE FROM po_edit_requests WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`, params)
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(
    `DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE employee_number LIKE $1)`,
    [`${EMP_PREFIX}%`],
  )
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${EMP_PREFIX}%`])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  const emp = async (key: keyof typeof empIds, companyId: string, userId: string | null, status = 'active') => {
    empIds[key] = (
      await pool.query<{ id: string }>(
        `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number, status)
         VALUES ($1,$2,$3,'Reviewer',CURRENT_DATE,$4,$5) RETURNING id`,
        [companyId, userId, key[0]!.toUpperCase() + key.slice(1), `${EMP_PREFIX}${key}`, status],
      )
    ).rows[0]!.id
  }
  await emp('poadmin', COMPANY_ID, userIds.poadmin)
  await emp('assignee', COMPANY_ID, userIds.assignee)
  await emp('second', COMPANY_ID, userIds.second)
  await emp('nologin', COMPANY_ID, null)
  await emp('gone', COMPANY_ID, userIds.gone, 'terminated')
  await emp('foreignemp', OTHER_COMPANY_ID, userIds.foreignemp)
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, department_id, branch_id, is_active, assigned_by)
     VALUES ($1,$2,'po_admin',NULL,NULL,true,$3)`,
    [COMPANY_ID, empIds.poadmin, userIds.admin],
  )
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Department review test','approved',$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
    )
  ).rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the rules alone', () => {
  it('reads a half-written pair as "nobody assigned"', () => {
    expect(readDepartmentReviewStatus(null, 'pending')).toBeNull()
    expect(readDepartmentReviewStatus('e1', null)).toBeNull()
    expect(readDepartmentReviewStatus('e1', 'weird')).toBeNull()
    expect(readDepartmentReviewStatus('e1', 'pending')).toBe('pending')
    expect(readDepartmentReviewStatus('e1', 'approved')).toBe('approved')
  })

  it('blocks the final approve only while pending', () => {
    expect(departmentReviewBlocksApproval('e1', 'pending')).toBe(true)
    expect(departmentReviewBlocksApproval('e1', 'approved')).toBe(false)
    expect(departmentReviewBlocksApproval(null, null)).toBe(false)
    expect(departmentReviewBlocksApproval(null, 'pending')).toBe(false)
  })

  it('assigns only at pending approval, and only for a caller who may', () => {
    expect(canAssignDepartmentReview({ documentStatus: 'pending_approval', callerMayAssign: true })).toBe(true)
    expect(canAssignDepartmentReview({ documentStatus: 'pending_approval', callerMayAssign: false })).toBe(false)
    for (const s of ['draft', 'approved', 'items_bought', 'rejected', 'sourcing', 'organizer_review'])
      expect(canAssignDepartmentReview({ documentStatus: s, callerMayAssign: true })).toBe(false)
  })

  it('lets only the pending assignee decide, at pending approval', () => {
    const base = { documentStatus: 'pending_approval', callerIsAssignee: true, reviewStatus: 'pending' as const }
    expect(canDecideDepartmentReview(base)).toBe(true)
    expect(canDecideDepartmentReview({ ...base, callerIsAssignee: false })).toBe(false)
    expect(canDecideDepartmentReview({ ...base, reviewStatus: 'approved' })).toBe(false)
    expect(canDecideDepartmentReview({ ...base, reviewStatus: null })).toBe(false)
    expect(canDecideDepartmentReview({ ...base, documentStatus: 'approved' })).toBe(false)
  })

  it('names the problem with an assignee', () => {
    expect(assigneeProblem(null)).toMatch(/not found/i)
    expect(assigneeProblem({ status: 'terminated', user_id: 'u', user_is_active: true })).toMatch(/not active/i)
    expect(assigneeProblem({ status: 'active', user_id: null, user_is_active: null })).toMatch(/no login/i)
    expect(assigneeProblem({ status: 'active', user_id: 'u', user_is_active: false })).toMatch(/no active login/i)
    expect(assigneeProblem({ status: 'active', user_id: 'u', user_is_active: true })).toBeNull()
  })

  it('names the assignee in the "waiting" message, with a fallback', () => {
    expect(departmentReviewPendingMessage('Ali Hassan')).toContain('Ali Hassan')
    expect(departmentReviewPendingMessage('  ')).toContain('the assigned employee')
    expect(departmentReviewPendingMessage(null)).toContain('the assigned employee')
  })
})

describe('assigning', () => {
  it('a PO Admin (a plain user with the position) assigns a requisition at pending approval', async () => {
    const reqId = await pendingRequisition()
    const res = (await assign(reqId, empIds.assignee, ctxFor('poadmin'))) as {
      status: string
      department_review: { status: string; employee_name: string }
    }
    expect(res.status).toBe('pending_approval')
    const db = await reviewRow(reqId)
    expect(db.dept_review_employee_id).toBe(empIds.assignee)
    expect(db.dept_review_status).toBe('pending')
    expect(db.dept_review_assigned_by).toBe(userIds.poadmin)
    expect(db.dept_review_assigned_at).not.toBeNull()
    expect(db.status).toBe('pending_approval')
    const log = (await logRows(reqId)).find((l) => l.action === 'assign_department')
    expect(log).toMatchObject({ actor_position: 'po_admin', notes: 'Assigned to Assignee Reviewer' })
  })

  it('an administrator assigns too, and is logged as the admin', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    expect((await logRows(reqId)).find((l) => l.action === 'assign_department')?.actor_position).toBe('admin')
  })

  it('tells the assignee, with the id the worker reads', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    const rows = await notices(reqId, 'REQ_DEPT_REVIEW_REQUIRED')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.payload['userId']).toBe(userIds.assignee)
    expect(rows[0]!.payload['requisitionId']).toBe(reqId)
  })

  it.each<[string, Who]>([
    ['a stranger', 'stranger'],
    ['the organizer (a plain user)', 'organizer'],
    ['the assignee themselves', 'assignee'],
  ])('refuses %s, and writes nothing', async (_l, who) => {
    const reqId = await pendingRequisition()
    await expect(assign(reqId, empIds.second, ctxFor(who))).rejects.toThrow(/only a po admin or an administrator/i)
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
    expect((await logRows(reqId)).some((l) => l.action === 'assign_department')).toBe(false)
  })

  it('refuses a requisition that is not waiting for approval', async () => {
    const created = (await M.createRequisition(
      null,
      { input: { reason: 'Test purpose', purpose: 'direct_supply', project_id: projectId, lines: [{ description: 'x', qty: 1, unit_price: 1, requested_currency_code: 'USD' }] } },
      asAdmin('organizer'),
    )) as { id: string }
    await expect(assign(created.id, empIds.assignee)).rejects.toThrow(/waiting for approval/i)
    // and one that has already been approved
    const done = await pendingRequisition()
    await finalApprove(done)
    await expect(assign(done, empIds.assignee)).rejects.toThrow(/waiting for approval/i)
    expect((await reviewRow(done)).dept_review_employee_id).toBeNull()
  })

  it.each<[string, () => string, RegExp]>([
    ['an employee with no login', () => empIds.nologin, /no login/i],
    ['a terminated employee', () => empIds.gone, /not active/i],
    ["another company's employee", () => empIds.foreignemp, /not found/i],
    ['an unknown employee', () => '00000000-0000-4000-8000-000000000099', /not found/i],
  ])('refuses %s', async (_l, empId, message) => {
    const reqId = await pendingRequisition()
    await expect(assign(reqId, empId())).rejects.toThrow(message)
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
  })

  it("another company's administrator cannot find it, even with an employee of their own company", async () => {
    const reqId = await pendingRequisition()
    // The requisition's own company is the first thing refused: with an employee of THEIR company the employee check passes,
    // so only the requisition's company scope stands between them and assigning it.
    await expect(assign(reqId, empIds.foreignemp, foreignAdmin())).rejects.toThrow(/requisition not found/i)
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
    // and with an employee of the requisition's company it is refused for the employee instead
    await expect(assign(reqId, empIds.assignee, foreignAdmin())).rejects.toThrow(/not found/i)
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
  })

  it('reassigning while pending replaces the assignee and starts the review again', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await assign(reqId, empIds.second)
    const db = await reviewRow(reqId)
    expect(db.dept_review_employee_id).toBe(empIds.second)
    expect(db.dept_review_status).toBe('pending')
    // the first assignee has nothing left to decide
    await expect(approveReview(reqId, 'assignee')).rejects.toThrow(/not waiting for your department review/i)
    await approveReview(reqId, 'second')
  })

  it('cannot be reassigned once the employee has approved', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId)
    await expect(assign(reqId, empIds.second)).rejects.toThrow(/already approved/i)
    expect((await reviewRow(reqId)).dept_review_employee_id).toBe(empIds.assignee)
  })
})

describe('the administrator\'s final approve waits for the employee', () => {
  it('is refused while pending, naming the employee, for an administrator and for a PO Admin', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(finalApprove(reqId)).rejects.toThrow(/Assignee Reviewer/)
    await expect(finalApprove(reqId, ctxFor('poadmin'))).rejects.toThrow(/assigned to Assignee Reviewer/)
    expect(await statusOf(reqId)).toBe('pending_approval')
  })

  it('goes through once the employee approved', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId, 'assignee', 'Checked with the store')
    const res = (await finalApprove(reqId)) as { status: string }
    expect(res.status).not.toBe('pending_approval')
    // the record of who looked at it first stays on the requisition
    const db = await reviewRow(reqId)
    expect(db.dept_review_status).toBe('approved')
    expect(db.dept_review_note).toBe('Checked with the store')
  })

  it('goes through when nobody was assigned (the flow is unchanged)', async () => {
    const reqId = await pendingRequisition()
    await finalApprove(reqId)
    expect(await statusOf(reqId)).not.toBe('pending_approval')
  })

  it('goes through after the assignment is withdrawn', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await withdraw(reqId)
    await finalApprove(reqId)
    expect(await statusOf(reqId)).not.toBe('pending_approval')
  })

  it('the assignee cannot give the final approval, even after approving as the reviewer', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(finalApprove(reqId, ctxFor('assignee'))).rejects.toThrow(/not authorized to approve/i)
    await approveReview(reqId)
    await expect(finalApprove(reqId, ctxFor('assignee'))).rejects.toThrow(/not authorized to approve/i)
    expect(await statusOf(reqId)).toBe('pending_approval')
  })
})

describe('withdrawing', () => {
  it('clears the assignment, and logs it', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await withdraw(reqId, ctxFor('poadmin'))
    const db = await reviewRow(reqId)
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    expect(db.dept_review_assigned_by).toBeNull()
    expect((await logRows(reqId)).find((l) => l.action === 'withdraw_department_review')?.actor_position).toBe('po_admin')
    await expect(approveReview(reqId)).rejects.toThrow(/not waiting for your department review/i)
  })

  it('needs a pending assignment: nothing to withdraw, and nothing after the employee approved', async () => {
    const reqId = await pendingRequisition()
    await expect(withdraw(reqId)).rejects.toThrow(/no pending department assignment/i)
    await assign(reqId, empIds.assignee)
    await approveReview(reqId)
    await expect(withdraw(reqId)).rejects.toThrow(/no pending department assignment/i)
    expect((await reviewRow(reqId)).dept_review_status).toBe('approved')
  })

  it.each<[string, Who]>([
    ['the assignee', 'assignee'],
    ['a stranger', 'stranger'],
  ])('is refused for %s', async (_l, who) => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(withdraw(reqId, ctxFor(who))).rejects.toThrow(/only a po admin or an administrator/i)
    expect((await reviewRow(reqId)).dept_review_status).toBe('pending')
  })

  it("another company's administrator cannot withdraw it", async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(withdraw(reqId, foreignAdmin())).rejects.toThrow(/not found/i)
    expect((await reviewRow(reqId)).dept_review_status).toBe('pending')
  })
})

describe('the assigned employee approves', () => {
  it('moves nothing: the requisition stays at pending approval and goes back to the administrator', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    const res = (await approveReview(reqId)) as { status: string }
    expect(res.status).toBe('pending_approval')
    expect(await statusOf(reqId)).toBe('pending_approval')
    const db = await reviewRow(reqId)
    expect(db.dept_review_status).toBe('approved')
    expect(db.dept_review_decided_at).not.toBeNull()
    expect((await logRows(reqId)).find((l) => l.action === 'approve_department_review')?.actor_position).toBe('dept_reviewer')
  })

  it('tells the person who assigned it', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee, ctxFor('poadmin'))
    await approveReview(reqId)
    const rows = await notices(reqId, 'REQ_DEPT_REVIEW_DECIDED')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.payload['userId']).toBe(userIds.poadmin)
    expect(String(rows[0]!.payload['body'])).toContain('Assignee Reviewer')
  })

  it('once; a second approve is refused', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId)
    await expect(approveReview(reqId)).rejects.toThrow(/not waiting for your department review/i)
  })

  it.each<[string, Who]>([
    ['the second employee', 'second'],
    ['a stranger', 'stranger'],
    ['the administrator', 'admin'],
    ['a PO Admin', 'poadmin'],
    ['the organizer', 'organizer'],
  ])('is refused for %s: only the assignee decides', async (_l, who) => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(approveReview(reqId, who)).rejects.toThrow(/not waiting for your department review/i)
    expect((await reviewRow(reqId)).dept_review_status).toBe('pending')
  })

  it("is refused for another company's user, and for a requisition nobody was assigned to", async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(
      M.approveRequisitionDepartmentReview(null, { requisitionId: reqId }, ctxFor('foreignemp', 'user', OTHER_COMPANY_ID)),
    ).rejects.toThrow(/not found/i)
    const plain = await pendingRequisition()
    await expect(approveReview(plain)).rejects.toThrow(/not waiting for your department review/i)
  })
})

describe('the assigned employee rejects outright', () => {
  it('sends it back to draft with their reason, as the ordinary rejection, and clears the review', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    const res = (await reject(reqId, 'Prices are too high', ctxFor('assignee'))) as { status: string }
    expect(res.status).toBe('draft')
    expect(await statusOf(reqId)).toBe('draft')
    const db = await reviewRow(reqId)
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    const log = (await logRows(reqId)).find((l) => l.action === 'reject')
    expect(log).toMatchObject({ actor_position: 'dept_reviewer', notes: 'Prices are too high' })
  })

  it('needs a reason', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(reject(reqId, '  ', ctxFor('assignee'))).rejects.toThrow(/reason is required/i)
    expect(await statusOf(reqId)).toBe('pending_approval')
  })

  it('is refused for someone it was not assigned to', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(reject(reqId, 'no', ctxFor('second'))).rejects.toThrow(/not authorized to reject/i)
    await expect(reject(reqId, 'no', ctxFor('stranger'))).rejects.toThrow(/not authorized to reject/i)
    expect(await statusOf(reqId)).toBe('pending_approval')
  })

  it('is refused once they approved (they decided) and when nothing was assigned to them', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId)
    await expect(reject(reqId, 'changed my mind', ctxFor('assignee'))).rejects.toThrow(/not authorized to reject/i)
    const other = await pendingRequisition()
    await expect(reject(other, 'no', ctxFor('assignee'))).rejects.toThrow(/not authorized to reject/i)
  })

  it('cannot send it back to an earlier step: those stay with the approvers', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await expect(
      M.rejectRequisitionToMarketPricing(null, { id: reqId, reason: 'x', lineFlags: [] }, ctxFor('assignee')),
    ).rejects.toThrow(/not authorized to reject/i)
    await expect(
      M.rejectRequisitionToInventoryCheck(null, { id: reqId, reason: 'x', lineFlags: [] }, ctxFor('assignee')),
    ).rejects.toThrow(/not authorized to reject/i)
    expect(await statusOf(reqId)).toBe('pending_approval')
  })

  it('an administrator can still reject while the review is pending', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await reject(reqId, 'fix it', adminCtx())
    expect(await statusOf(reqId)).toBe('draft')
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
  })
})

describe('the review never carries into a new round', () => {
  it('a pending review is gone after a rejection and a resubmit', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await reject(reqId, 'fix it', adminCtx())
    await M.submitRequisitionDirectSupply(null, { id: reqId }, asAdmin('organizer'))
    await M.confirmOrganizerCheck(null, { requisitionId: reqId }, asAdmin('organizer'))
    expect(await statusOf(reqId)).toBe('pending_approval')
    expect((await reviewRow(reqId)).dept_review_employee_id).toBeNull()
    await expect(approveReview(reqId)).rejects.toThrow(/not waiting for your department review/i)
  })

  it('an approved review does not carry into the next round: the administrator is not blocked, and nothing is stale', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId)
    await reject(reqId, 'fix it', adminCtx())
    await M.submitRequisitionDirectSupply(null, { id: reqId }, asAdmin('organizer'))
    await M.confirmOrganizerCheck(null, { requisitionId: reqId }, asAdmin('organizer'))
    const db = await reviewRow(reqId)
    expect(db.dept_review_status).toBeNull()
    expect(db.dept_review_decided_at).toBeNull()
    expect(db.dept_review_note).toBeNull()
    // assigning in the new round starts from pending, not from the old approval
    await assign(reqId, empIds.second)
    expect((await reviewRow(reqId)).dept_review_status).toBe('pending')
    await expect(finalApprove(reqId)).rejects.toThrow(/assigned to Second Reviewer/)
  })
})

describe('a stale review planted before a requisition enters the approval step', () => {
  it('is cleared when it enters (defence in depth: it is also cleared on the way out)', async () => {
    const created = (await M.createRequisition(
      null,
      { input: { reason: 'Test purpose', purpose: 'direct_supply', project_id: projectId, lines: [{ description: 'x', qty: 1, unit_price: 1, requested_currency_code: 'USD' }] } },
      asAdmin('organizer'),
    )) as { id: string }
    // a draft that somehow carries an approved review from an earlier life
    await pool.query(
      `UPDATE requisitions SET dept_review_employee_id=$2, dept_review_status='approved', dept_review_assigned_by=$3,
              dept_review_assigned_at=NOW(), dept_review_decided_at=NOW(), dept_review_note='old' WHERE id=$1`,
      [created.id, empIds.assignee, userIds.admin],
    )
    await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
    await M.confirmOrganizerCheck(null, { requisitionId: created.id }, asAdmin('organizer'))
    expect(await statusOf(created.id)).toBe('pending_approval')
    const db = await reviewRow(created.id)
    expect(db.dept_review_employee_id).toBeNull()
    expect(db.dept_review_status).toBeNull()
    expect(db.dept_review_note).toBeNull()
  })
})

describe('the real schema', () => {
  const ASK = `query($id: ID!) { requisition(id: $id) {
    id status dept_review_employee_id dept_review_status
    department_review { employee_id employee_name status assigned_by_name assigned_at decided_at note }
    callerCanAssignDepartment callerCanDecideDepartmentReview callerCanApprove
  } }`
  type View = {
    dept_review_employee_id: string | null
    dept_review_status: string | null
    department_review: null | { employee_id: string; employee_name: string; status: string; assigned_by_name: string; note: string | null }
    callerCanAssignDepartment: boolean
    callerCanDecideDepartmentReview: boolean
    callerCanApprove: boolean
  }
  async function view(reqId: string, ctx: TestCtx): Promise<View> {
    const res = await server.executeOperation({ query: ASK, variables: { id: reqId } }, { contextValue: ctx })
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') throw new Error('not single')
    expect(res.body.singleResult.errors).toBeUndefined()
    return (res.body.singleResult.data as { requisition: View }).requisition
  }

  it('shows an administrator and a PO Admin the assignment and that they may assign, but not decide', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee, ctxFor('poadmin'))
    for (const ctx of [adminCtx(), ctxFor('poadmin')]) {
      const v = await view(reqId, ctx)
      expect(v.department_review).toMatchObject({
        employee_id: empIds.assignee,
        employee_name: 'Assignee Reviewer',
        status: 'pending',
        assigned_by_name: expect.any(String),
      })
      expect(v.dept_review_status).toBe('pending')
      expect(v.callerCanAssignDepartment).toBe(true)
      expect(v.callerCanDecideDepartmentReview).toBe(false)
    }
  })

  it('shows the assignee that they may decide, and not assign or give the final approval', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    const v = await view(reqId, ctxFor('assignee'))
    expect(v.callerCanDecideDepartmentReview).toBe(true)
    expect(v.callerCanAssignDepartment).toBe(false)
    expect(v.callerCanApprove).toBe(false)
  })

  it('shows a stranger and the second employee nothing they may do', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    for (const who of ['stranger', 'second'] as Who[]) {
      const v = await view(reqId, ctxFor(who))
      expect(v.callerCanAssignDepartment).toBe(false)
      expect(v.callerCanDecideDepartmentReview).toBe(false)
    }
  })

  it('stops offering the decision once they approved, and records it', async () => {
    const reqId = await pendingRequisition()
    await assign(reqId, empIds.assignee)
    await approveReview(reqId, 'assignee', 'Fine by me')
    const v = await view(reqId, ctxFor('assignee'))
    expect(v.callerCanDecideDepartmentReview).toBe(false)
    expect(v.department_review).toMatchObject({ status: 'approved', note: 'Fine by me' })
  })

  it('offers assigning only while the requisition waits for approval', async () => {
    const reqId = await pendingRequisition()
    await finalApprove(reqId)
    const v = await view(reqId, adminCtx())
    expect(v.callerCanAssignDepartment).toBe(false)
    expect(v.department_review).toBeNull()
  })

  it('a mutation\'s reply carries the review too, so it cannot blank what the page loaded (a field resolver on the type)', async () => {
    const reqId = await pendingRequisition()
    const res = await server.executeOperation(
      {
        query: `mutation($r: ID!, $e: ID!) { assignRequisitionToDepartment(requisitionId: $r, employeeId: $e) {
          id status dept_review_status department_review { employee_name status } } }`,
        variables: { r: reqId, e: empIds.assignee },
      },
      { contextValue: adminCtx() },
    )
    expect(res.body.kind).toBe('single')
    if (res.body.kind !== 'single') return
    expect(res.body.singleResult.errors).toBeUndefined()
    const out = res.body.singleResult.data as {
      assignRequisitionToDepartment: { dept_review_status: string; department_review: { employee_name: string; status: string } }
    }
    expect(out.assignRequisitionToDepartment.dept_review_status).toBe('pending')
    expect(out.assignRequisitionToDepartment.department_review).toEqual({ employee_name: 'Assignee Reviewer', status: 'pending' })
  })

  it("never names an employee of another company, even from a requisition row pointing at one", async () => {
    const reqId = await pendingRequisition()
    // a row forced to point at a foreign employee (the mutations refuse this; the field must not leak a name anyway)
    await pool.query(
      `UPDATE requisitions SET dept_review_employee_id=$2, dept_review_status='pending' WHERE id=$1`,
      [reqId, empIds.foreignemp],
    )
    const v = await view(reqId, adminCtx())
    expect(v.department_review).toBeNull()
  })
})

describe('the assignee\'s worklist', () => {
  const queueIds = async (ctx: TestCtx) =>
    ((await Q.myRequisitionApprovalQueue(null, {}, ctx)) as { id: string }[]).map((r) => r.id)

  it('shows the assignee the requisition while the review is pending, and nobody else who has no other claim on it', async () => {
    const reqId = await pendingRequisition()
    expect(await queueIds(ctxFor('assignee'))).not.toContain(reqId)
    await assign(reqId, empIds.assignee)
    expect(await queueIds(ctxFor('assignee'))).toContain(reqId)
    expect(await queueIds(ctxFor('second'))).not.toContain(reqId)
    expect(await queueIds(ctxFor('stranger'))).not.toContain(reqId)
  })

  it('takes it off the assignee\'s list once they decided, or when the assignment is withdrawn', async () => {
    const a = await pendingRequisition()
    const b = await pendingRequisition()
    await assign(a, empIds.assignee)
    await assign(b, empIds.assignee)
    await approveReview(a)
    await withdraw(b)
    const ids = await queueIds(ctxFor('assignee'))
    expect(ids).not.toContain(a)
    expect(ids).not.toContain(b)
  })

  it('takes it off the approvers\' lists while it waits, the PO Admin and a system admin included, and shows it to the assignee instead', async () => {
    const reqId = await pendingRequisition()
    expect(await queueIds(ctxFor('poadmin'))).toContain(reqId)
    expect(await queueIds(adminCtx())).toContain(reqId)
    await assign(reqId, empIds.assignee)
    expect(await queueIds(ctxFor('poadmin'))).not.toContain(reqId)
    expect(await queueIds(adminCtx())).not.toContain(reqId)
    expect(await queueIds(ctxFor('assignee'))).toContain(reqId)
  })

  it('brings it back to the approvers\' lists once the assignee has approved, and again when the assignment is withdrawn', async () => {
    const a = await pendingRequisition()
    const b = await pendingRequisition()
    await assign(a, empIds.assignee)
    await assign(b, empIds.assignee)
    expect(await queueIds(ctxFor('poadmin'))).not.toContain(a)
    expect(await queueIds(ctxFor('poadmin'))).not.toContain(b)
    await approveReview(a)
    await withdraw(b)
    const ids = await queueIds(ctxFor('poadmin'))
    expect(ids).toContain(a)
    expect(ids).toContain(b)
    expect(await queueIds(adminCtx())).toContain(a)
    expect(await queueIds(adminCtx())).toContain(b)
  })

  it('leaves another requisition that is not handed over on the approvers\' lists', async () => {
    const handed = await pendingRequisition()
    const other = await pendingRequisition()
    await assign(handed, empIds.assignee)
    const ids = await queueIds(ctxFor('poadmin'))
    expect(ids).toContain(other)
    expect(ids).not.toContain(handed)
  })
})

describe('the two services use the same words', () => {
  const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8')
  const gateway = read('../src/lib/departmentReview.ts')
  const finance = read('../../finance/src/lib/departmentReview.ts')
  it.each([
    'This is assigned to ${who} for a department review.',
    'That employee is not active',
    'That employee has no login, so they cannot review it',
    'That employee has no active login, so they cannot review it',
  ])('both files carry "%s"', (sentence) => {
    expect(gateway).toContain(sentence)
    expect(finance).toContain(sentence)
  })
})
