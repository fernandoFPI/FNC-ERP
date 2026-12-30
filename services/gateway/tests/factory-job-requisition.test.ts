// Factory job requisitions (playbook #174 follow-up, slice 2a, migration 352): a requisition with purpose 'factory_job' is
// filed by one company (the requester) and fulfilled by the central-warehouse company (the factory). The factory's people
// do the inventory check and the pricing steps BEFORE the requester's approval; the requester's organizer reviews and the
// requester's PO Admin approves; approval stops at 'approved' (the factory takes the job over in a later slice).
//
// Real Postgres through the real mutations and the real queries; nothing mocked. One user per role, in the company they
// belong to: the requester's organizer, administrator and a store keeper; the factory's administrator, a store keeper, a
// procurement officer, a second procurement officer (price verification), a store keeper scoped to a factory project (who is
// NOT factory-wide) and an employee with no position.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  factoryJobCreateProblem,
  factoryJobSubmitProblem,
  isFactoryJob,
} from '../src/lib/factoryJob.js'
import { requisitionNeedsReason } from '../src/lib/requisitionReason.js'

const REQUESTER = 'f0000000-0000-0000-0000-000000000009'
const FACTORY = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'factory-job-test-'
const CODE_PREFIX = 'FJTEST-'

type Who =
  | 'organizer'
  | 'reqAdmin'
  | 'reqKeeper'
  | 'reqPoAdmin'
  | 'facAdmin'
  | 'facManager'
  | 'facKeeper'
  | 'facOutsider'
const WHO: Who[] = [
  'organizer',
  'reqAdmin',
  'reqKeeper',
  'reqPoAdmin',
  'facAdmin',
  'facManager',
  'facKeeper',
  'facOutsider',
]
const userIds = {} as Record<Who, string>
const COMPANY_OF: Record<Who, string> = {
  organizer: REQUESTER,
  reqAdmin: REQUESTER,
  reqKeeper: REQUESTER,
  reqPoAdmin: REQUESTER,
  facAdmin: FACTORY,
  facManager: FACTORY,
  facKeeper: FACTORY,
  facOutsider: FACTORY,
}
const ROLE_OF: Record<Who, string> = {
  organizer: 'user',
  reqAdmin: 'system_admin',
  reqKeeper: 'user',
  reqPoAdmin: 'user',
  facAdmin: 'company_admin',
  facManager: 'user',
  facKeeper: 'user',
  facOutsider: 'user',
}
let requesterProjectId: string
let factoryProjectId: string
let foreignProjectId: string
let otherCentralIds: string[] = []

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ctxFor = (who: Who, companyId?: string, role?: string): TestCtx => ({
  auth: {
    companyId: companyId ?? COMPANY_OF[who],
    userId: userIds[who],
    role: role ?? ROLE_OF[who],
    module: 'all',
    sessionId: 'fj-test',
  },
})
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut
const Q = resolvers.Query as unknown as Mut

async function addEmployee(who: Who): Promise<string> {
  const e = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Fj',$3,CURRENT_DATE,$4)
     ON CONFLICT (company_id, employee_number) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING id`,
    [COMPANY_OF[who], userIds[who], who, `${EMAIL_PREFIX}${who}`],
  )
  return e.rows[0]!.id
}
async function givePosition(
  who: Who,
  position: string,
  projectId: string | null = null,
): Promise<void> {
  const empId = await addEmployee(who)
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, project_id, is_active, assigned_by)
     VALUES ($1,$2,$3,$4,true,$5)`,
    [COMPANY_OF[who], empId, position, projectId, userIds.reqAdmin],
  )
}

async function createJob(extra: Record<string, unknown> = {}, lines = 2) {
  return (await M.createRequisition(
    null,
    {
      input: {
        purpose: 'factory_job',
        project_id: requesterProjectId,
        reason: 'A site cabin, 6 x 3 m, insulated',
        lines: Array.from({ length: lines }, (_, i) => ({
          description: `Cabin part ${i + 1}`,
          qty: 2,
          unit_price: 0,
          uom: 'pc',
          requested_currency_code: 'USD',
        })),
        ...extra,
      },
    },
    // the organizer is a plain user without the create permission in this fixture: an administrator ACTING with the
    // organizer's user id, so organizer_id is the organizer
    ctxFor('organizer', REQUESTER, 'system_admin') as never,
  )) as { id: string; status: string; purpose: string; fulfilling_company_id: string | null }
}
const statusOf = async (id: string) =>
  (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [id])).rows[0]!.status
const lineIds = async (id: string) =>
  (
    await pool.query<{ id: string }>(
      `SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`,
      [id],
    )
  ).rows.map((r) => r.id)
const logRows = async (id: string) =>
  (
    await pool.query<{ action: string; actor_id: string }>(
      `SELECT action, actor_id FROM requisition_approval_log WHERE requisition_id=$1`,
      [id],
    )
  ).rows

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE organizer_id IN (SELECT id FROM users WHERE email LIKE $1)`
  const p = [`${EMAIL_PREFIX}%`]
  await pool.query(
    `DELETE FROM service_outbox WHERE payload->>'requisitionId' IN (SELECT id::text FROM requisitions WHERE organizer_id IN (SELECT id FROM users WHERE email LIKE $1))`,
    p,
  )
  await pool.query(`DELETE FROM document_message_reads WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, p)
  await pool.query(`DELETE FROM document_attachments WHERE file_id IN (SELECT id FROM files WHERE file_key LIKE 'fjtest/%')`)
  await pool.query(`DELETE FROM document_messages WHERE author_id IN (SELECT id FROM users WHERE email LIKE $1)`, p)
  await pool.query(`DELETE FROM files WHERE file_key LIKE 'fjtest/%'`)
  // a job is made when the requester approves (migration 353): it must go before its requisition
  await pool.query(`DELETE FROM factory_job_stock_use WHERE job_id IN (SELECT id FROM factory_jobs WHERE requisition_id IN (${reqs}))`, p)
  await pool.query(`DELETE FROM factory_jobs WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM project_material_issue_lines WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}))`, p)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, p)
  await pool.query(`DELETE FROM requisitions WHERE organizer_id IN (SELECT id FROM users WHERE email LIKE $1)`, p)
  await pool.query(`DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE employee_number LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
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
  for (const who of WHO)
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`,
      [userIds[who], COMPANY_OF[who], ROLE_OF[who] === 'user' ? 'user' : ROLE_OF[who]],
    )
  // The test database holds more than one central-warehouse company (the real group's and another fixture). The factory
  // is the one the requisition finds, so for this file the fixture factory is the only one.
  otherCentralIds = (
    await pool.query<{ id: string }>(
      `UPDATE companies SET is_central_warehouse=false WHERE is_central_warehouse AND id<>$1 RETURNING id`,
      [FACTORY],
    )
  ).rows.map((r) => r.id)
  await pool.query(`UPDATE companies SET is_central_warehouse=true WHERE id=$1`, [FACTORY])
  const proj = async (company: string, code: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Factory job test','approved',$3) RETURNING id`,
        [company, `${CODE_PREFIX}${code}`, userIds.reqAdmin],
      )
    ).rows[0]!.id
  requesterProjectId = await proj(REQUESTER, 'REQ')
  factoryProjectId = await proj(FACTORY, 'FAC')
  foreignProjectId = factoryProjectId
  // the requester's own people work the steps before the approval; the factory's manager takes the approved job over
  // the requester's store keeper has no say in a factory job; its PO Admin does not approve one (the owner does)
  await givePosition('reqKeeper', 'store_keeper')
  await givePosition('reqPoAdmin', 'po_admin')
  await givePosition('facManager', 'factory_job_manager')
  // a store keeper of the factory holds no part in a factory job's steps
  await givePosition('facKeeper', 'store_keeper')
  await addEmployee('facOutsider')
})

afterAll(async () => {
  await cleanup()
  for (const id of otherCentralIds)
    await pool.query(`UPDATE companies SET is_central_warehouse=true WHERE id=$1`, [id])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the rules in lib/factoryJob.ts', () => {
  it('knows only its own purpose', () => {
    expect(isFactoryJob('factory_job')).toBe(true)
    for (const p of ['project', 'stock', 'direct_supply', 'manufacturing', '', null, undefined])
      expect(isFactoryJob(p)).toBe(false)
  })

  it('wants a project, a factory that is not the requester', () => {
    const ok = { project_id: 'p', requesterIsCentral: false, factoryCompanyId: 'f' }
    expect(factoryJobCreateProblem(ok)).toBeNull()
    expect(factoryJobCreateProblem({ ...ok, project_id: null })).toMatch(/project/)
    expect(factoryJobCreateProblem({ ...ok, project_id: undefined })).toMatch(/project/)
    expect(factoryJobCreateProblem({ ...ok, requesterIsCentral: true })).toMatch(/itself/)
    expect(factoryJobCreateProblem({ ...ok, factoryCompanyId: null })).toMatch(/No factory company/)
  })

  it('wants a project and a factory job to submit it for approval, and a quantity above zero on any line it has', () => {
    const ok = { purpose: 'factory_job', project_id: 'p' }
    const line = { description: 'Cabin', qty_ordered: '2' }
    expect(factoryJobSubmitProblem(ok, [line])).toBeNull()
    expect(factoryJobSubmitProblem({ ...ok, purpose: 'project' }, [line])).toMatch(/Only a factory job/)
    expect(factoryJobSubmitProblem({ ...ok, project_id: null }, [line])).toMatch(/project/)
    // a factory job carries no lines (playbook #213): none is fine
    expect(factoryJobSubmitProblem(ok, [])).toBeNull()
    expect(factoryJobSubmitProblem({ ...ok, project_id: null }, [])).toMatch(/project/)
    expect(factoryJobSubmitProblem(ok, [line, { description: 'Paint', qty_ordered: '0' }])).toMatch(/Line 2 \(Paint\) needs a quantity above zero/)
    expect(factoryJobSubmitProblem(ok, [{ description: null, qty_ordered: 'x' }])).toMatch(/Line 1 needs a quantity/)
  })

  it('asks for the description of what is to be made, like General Stock and Project Supply', () => {
    expect(requisitionNeedsReason('factory_job')).toBe(true)
    expect(requisitionNeedsReason('direct_supply')).toBe(false)
  })
})

describe('creating a factory job', () => {
  it('records the factory that will fulfil it, tied to the requester project', async () => {
    const job = await createJob()
    expect(job.purpose).toBe('factory_job')
    expect(job.status).toBe('draft')
    const row = (
      await pool.query<{ company_id: string; fulfilling_company_id: string | null; project_id: string; delivery_destination: string | null }>(
        `SELECT company_id, fulfilling_company_id, project_id, delivery_destination FROM requisitions WHERE id=$1`,
        [job.id],
      )
    ).rows[0]!
    expect(row.company_id).toBe(REQUESTER)
    expect(row.fulfilling_company_id).toBe(FACTORY)
    expect(row.project_id).toBe(requesterProjectId)
    expect(row.delivery_destination).toBeNull()
  })

  it('shows the factory by name through the schema field', async () => {
    const job = await createJob()
    const r = (await Q.requisition(null, { id: job.id }, ctxFor('reqAdmin') as never)) as Record<string, unknown>
    expect(r.fulfilling_company_id).toBe(FACTORY)
    const field = (resolvers as unknown as { Requisition: Record<string, (p: unknown) => Promise<string | null>> })
      .Requisition.fulfilling_company_name!
    expect(await field({ fulfilling_company_id: FACTORY })).toBeTruthy()
    expect(await field({ fulfilling_company_id: null })).toBeNull()
  })

  it('tells the form which company is the factory, so the factory is not offered the purpose', async () => {
    const list = async (who: Who) =>
      (await Q.myCompanies(null, {}, ctxFor(who) as never)) as {
        id: string
        is_central_warehouse: boolean | null
      }[]
    const asRequester = await list('reqAdmin')
    expect(asRequester.find((c) => c.id === REQUESTER)?.is_central_warehouse).toBe(false)
    const asFactory = await list('facAdmin')
    expect(asFactory.find((c) => c.id === FACTORY)?.is_central_warehouse).toBe(true)
  })

  it('needs a project of the requester, a description, and is never asked of itself', async () => {
    await expect(createJob({ project_id: undefined })).rejects.toThrow(/tied to a project/)
    await expect(createJob({ project_id: foreignProjectId })).rejects.toThrow(/Project not found/)
    await expect(createJob({ reason: '  ' })).rejects.toThrow(/purpose/)
    await expect(
      M.createRequisition(
        null,
        { input: { purpose: 'factory_job', project_id: factoryProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 0 }] } },
        ctxFor('facAdmin') as never,
      ),
    ).rejects.toThrow(/itself/)
  })

  it('never lets another purpose name a fulfilling company (the database refuses it)', async () => {
    const job = await createJob()
    await expect(
      pool.query(`UPDATE requisitions SET purpose='project' WHERE id=$1`, [job.id]),
    ).rejects.toThrow(/requisitions_factory_job_shape_check/)
    await expect(
      pool.query(`UPDATE requisitions SET fulfilling_company_id=company_id WHERE id=$1`, [job.id]),
    ).rejects.toThrow(/requisitions_factory_job_shape_check/)
  })
})

describe('a factory job with no lines (playbook #213)', () => {
  it('is created, submitted and approved with a project and a purpose alone', async () => {
    const job = await createJob({ lines: [] })
    expect(job.status).toBe('draft')
    expect(await lineIds(job.id)).toEqual([])
    const reasonRow = await pool.query<{ reason: string }>(`SELECT reason FROM requisitions WHERE id=$1`, [job.id])
    expect(reasonRow.rows[0]!.reason).toBe('A site cabin, 6 x 3 m, insulated')
    expect((await submitJob(job.id)).status).toBe('pending_approval')
    expect((await approveJob(job.id)).status).toBe('approved')
    const jobs = await pool.query(`SELECT 1 FROM factory_jobs WHERE requisition_id=$1`, [job.id])
    expect(jobs.rows.length).toBe(1)
    // nothing to snapshot, nothing issued, nothing bought
    const totals = await pool.query(`SELECT 1 FROM requisition_approved_totals WHERE requisition_id=$1`, [job.id])
    expect(totals.rows.length).toBe(0)
    const actions = (await logRows(job.id)).map((l) => l.action)
    expect(actions).not.toContain('start_buying')
  })

  it('is created when the lines are left out altogether', async () => {
    const job = await createJob({ lines: undefined })
    expect(await lineIds(job.id)).toEqual([])
  })

  it('still needs a project and a written purpose', async () => {
    await expect(createJob({ lines: [], project_id: undefined })).rejects.toThrow(/tied to a project/)
    await expect(createJob({ lines: [], reason: '   ' })).rejects.toThrow(/purpose/)
  })

  it('is still refused for any other purpose: they need a line', async () => {
    for (const purpose of ['stock', 'project', 'direct_supply'])
      await expect(
        M.createRequisition(
          null,
          { input: { purpose, project_id: requesterProjectId, reason: 'x', delivery_destination: 'jobsite', lines: [] } },
          ctxFor('organizer', REQUESTER, 'system_admin') as never,
        ),
      ).rejects.toThrow(/needs at least one line/)
  })
})

const submitJob = (id: string, who: Who = 'organizer') =>
  M.submitRequisitionFactoryJob(null, { id }, ctxFor(who) as never) as Promise<{ id: string; status: string }>
const approveJob = (id: string, who: Who = 'organizer') =>
  M.approveRequisition(null, { id }, ctxFor(who) as never) as Promise<{ id: string; status: string }>

/** A job the requester has approved, so the factory has taken it over (its factory_jobs row exists). */
async function approvedJob() {
  const job = await createJob()
  await submitJob(job.id)
  await approveJob(job.id)
  return job
}

describe('what the requester does: Draft, then Approval, by the owner', () => {
  it('lets the owner submit it, with no inventory check and no pricing, and records them', async () => {
    const job = await createJob()
    const r = await submitJob(job.id)
    expect(r.status).toBe('pending_approval')
    const log = await logRows(job.id)
    expect(log.some((l) => l.action === 'submit_factory_job' && l.actor_id === userIds.organizer)).toBe(true)
    // the document never left the requester's company
    const row = (await pool.query<{ company_id: string }>(`SELECT company_id FROM requisitions WHERE id=$1`, [job.id])).rows[0]!
    expect(row.company_id).toBe(REQUESTER)
  })

  it('lets an administrator of the requester submit it too, and refuses everyone else', async () => {
    const job = await createJob()
    for (const who of ['reqKeeper', 'reqPoAdmin'] as Who[])
      await expect(submitJob(job.id, who)).rejects.toThrow(/Only the requisition organizer or an admin/)
    expect(await statusOf(job.id)).toBe('draft')
    expect((await submitJob(job.id, 'reqAdmin')).status).toBe('pending_approval')
  })

  it('refuses a factory employee: it is another company\'s requisition', async () => {
    const job = await createJob()
    for (const who of ['facAdmin', 'facManager'] as Who[])
      await expect(submitJob(job.id, who)).rejects.toThrow(/Requisition not found|Only the requisition organizer/)
    expect(await statusOf(job.id)).toBe('draft')
  })

  it('is only for a factory job', async () => {
    const plain = (await M.createRequisition(
      null,
      { input: { purpose: 'project', project_id: requesterProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 1 }] } },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as { id: string }
    await expect(submitJob(plain.id)).rejects.toThrow(/Only a factory job is submitted/)
    expect(await statusOf(plain.id)).toBe('draft')
  })

  it('refuses the steps a factory job does not have: the inventory check and the pricing send-backs', async () => {
    const job = await createJob()
    await expect(
      M.submitRequisitionToInventoryCheck(null, { id: job.id }, ctxFor('organizer', REQUESTER, 'system_admin') as never),
    ).rejects.toThrow(/no inventory check: submit it for approval instead/)
    await submitJob(job.id)
    const input = { id: job.id, reason: 'x', lineFlags: [] as unknown[] }
    await expect(M.rejectRequisitionToMarketPricing(null, input, ctxFor('reqAdmin') as never)).rejects.toThrow(/send it back to draft instead/)
    await expect(M.rejectRequisitionToInventoryCheck(null, input, ctxFor('reqAdmin') as never)).rejects.toThrow(/send it back to draft instead/)
    expect(await statusOf(job.id)).toBe('pending_approval')
  })

  it('lets the owner send it back to draft with a reason, then submit it again', async () => {
    const job = await createJob()
    await submitJob(job.id)
    const lines = await lineIds(job.id)
    const r = (await M.rejectRequisitionApproval(
      null,
      { id: job.id, reason: 'Wrong size', lineFlags: [{ lineId: lines[0], reason: 'check the size' }] },
      ctxFor('organizer') as never,
    )) as { status: string }
    expect(r.status).toBe('draft')
    expect((await submitJob(job.id)).status).toBe('pending_approval')
  })
})

describe('who approves a factory job: its owner or an administrator, not the PO Admin', () => {
  it('is approved by the owner, a plain user, with nothing priced, and stops at approved', async () => {
    const job = await createJob()
    await submitJob(job.id)
    const r = await approveJob(job.id, 'organizer')
    expect(r.status).toBe('approved')
    const log = (await pool.query<{ actor_position: string | null }>(`SELECT actor_position FROM requisition_approval_log WHERE requisition_id=$1 AND action='approve'`, [job.id])).rows
    expect(log[0]!.actor_position).toBe('owner')
    // no stock issued and no buying started on the requester's side; the factory takes it over
    const actions = (await logRows(job.id)).map((l) => l.action)
    expect(actions).not.toContain('start_buying')
    expect(actions).not.toContain('skip_buying')
    const jobs = await pool.query(`SELECT 1 FROM factory_jobs WHERE requisition_id=$1`, [job.id])
    expect(jobs.rows.length).toBe(1)
    const issues = await pool.query(`SELECT 1 FROM project_material_issues WHERE requisition_id=$1`, [job.id])
    expect(issues.rows.length).toBe(0)
  })

  it('is approved by an administrator too', async () => {
    const job = await createJob()
    await submitJob(job.id)
    expect((await approveJob(job.id, 'reqAdmin')).status).toBe('approved')
  })

  it('is refused for the PO Admin, a store keeper and someone who is not the owner', async () => {
    const job = await createJob()
    await submitJob(job.id)
    for (const who of ['reqPoAdmin', 'reqKeeper'] as Who[])
      await expect(approveJob(job.id, who)).rejects.toThrow(/Not authorized to approve/)
    expect(await statusOf(job.id)).toBe('pending_approval')
    // nor can they reject it
    await expect(
      M.rejectRequisitionApproval(null, { id: job.id, reason: 'x', lineFlags: [] }, ctxFor('reqPoAdmin') as never),
    ).rejects.toThrow(/Not authorized to reject/)
  })

  it('cannot be approved by the factory, even by its administrator', async () => {
    const job = await createJob()
    await submitJob(job.id)
    await expect(approveJob(job.id, 'facAdmin')).rejects.toThrow(/not found|Not authorized/i)
    expect(await statusOf(job.id)).toBe('pending_approval')
  })

  it('tells the page who may approve, and that nothing is assigned to a department', async () => {
    const job = await createJob()
    await submitJob(job.id)
    const seen = async (who: Who) =>
      (await Q.requisition(null, { id: job.id }, ctxFor(who) as never)) as Record<string, unknown>
    expect((await seen('organizer')).callerCanApprove).toBe(true)
    expect((await seen('reqAdmin')).callerCanApprove).toBe(true)
    expect((await seen('reqPoAdmin')).callerCanApprove).toBe(false)
    expect((await seen('reqKeeper')).callerCanApprove).toBe(false)
    expect((await seen('reqAdmin')).callerCanAssignDepartment).toBe(false)
    await expect(
      M.assignRequisitionToDepartment(null, { requisitionId: job.id, employeeId: '00000000-0000-0000-0000-000000000000' }, ctxFor('reqAdmin') as never),
    ).rejects.toThrow(/approved by its owner/)
  })

  it('leaves an ordinary requisition on its own approvers: the PO Admin still approves it', async () => {
    const plain = (await M.createRequisition(
      null,
      { input: { purpose: 'project', project_id: requesterProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 1 }] } },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as { id: string }
    await pool.query(`UPDATE requisitions SET status='pending_approval' WHERE id=$1`, [plain.id])
    // a plain organizer is not an approver of an ordinary requisition
    await expect(approveJob(plain.id, 'organizer')).rejects.toThrow(/Not authorized to approve/)
    expect((await approveJob(plain.id, 'reqPoAdmin')).status).not.toBe('pending_approval')
  })
})

describe('what each side sees', () => {
  const queue = async (who: Who) =>
    ((await Q.myRequisitionApprovalQueue(null, {}, ctxFor(who) as never)) as { id: string }[]).map((r) => r.id)

  it('puts a job waiting for approval on its owner\'s list, and not on the PO Admin\'s or the factory\'s', async () => {
    const job = await createJob()
    // a draft is the owner's too
    expect(await queue('organizer')).toContain(job.id)
    await submitJob(job.id)
    expect(await queue('organizer')).toContain(job.id)
    expect(await queue('reqAdmin')).toContain(job.id)
    expect(await queue('reqPoAdmin')).not.toContain(job.id)
    for (const who of ['facAdmin', 'facManager', 'facKeeper'] as Who[]) expect(await queue(who)).not.toContain(job.id)
    await approveJob(job.id)
    // once approved it is the factory's job, on its own page: on no requisition worklist
    for (const who of ['organizer', 'reqAdmin', 'facAdmin', 'facManager'] as Who[]) expect(await queue(who)).not.toContain(job.id)
  })

  it('does not show the factory the job before the requester has approved it', async () => {
    const job = await createJob()
    for (const who of ['facAdmin', 'facKeeper', 'facManager'] as Who[])
      expect(await Q.requisition(null, { id: job.id }, ctxFor(who) as never)).toBeNull()
    await submitJob(job.id)
    expect(await Q.requisition(null, { id: job.id }, ctxFor('facAdmin') as never)).toBeNull()
  })

  it('shows the factory the approved job, read only: none of the requester\'s steps or buttons', async () => {
    const job = await approvedJob()
    const seen = (await Q.requisition(null, { id: job.id }, ctxFor('facAdmin') as never)) as Record<string, unknown>
    expect(seen).not.toBeNull()
    expect(seen.id).toBe(job.id)
    expect(seen.callerHasStoreKeeperPosition).toBe(false)
    expect(seen.callerHasMarketPricingPosition).toBe(false)
    expect(seen.callerHasPriceVerificationPosition).toBe(false)
    expect(seen.callerHasBuyerPosition).toBe(false)
    expect(seen.callerCanApprove).toBe(false)
    expect(seen.callerCanAssignDepartment).toBe(false)
    expect(seen.review).toBeNull()
    expect(seen.organizer_check).toBeNull()
  })

  it('does not show the factory a requisition that is not a factory job, nor another company a factory job', async () => {
    const plain = (await M.createRequisition(
      null,
      { input: { purpose: 'project', project_id: requesterProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 1 }] } },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as { id: string }
    expect(await Q.requisition(null, { id: plain.id }, ctxFor('facAdmin') as never)).toBeNull()
    const job = await approvedJob()
    const stranger = ctxFor('facAdmin', '00000000-0000-0000-0000-000000000003', 'system_admin')
    expect(await Q.requisition(null, { id: job.id }, stranger as never)).toBeNull()
  })

  it('does not send the factory\'s store keepers a notice when it is submitted', async () => {
    const job = await createJob()
    await submitJob(job.id)
    // anything fire-and-forget would still be written within this time
    await new Promise((r) => setTimeout(r, 400))
    const rows = (
      await pool.query<{ payload: { userId: string } }>(
        `SELECT payload FROM service_outbox WHERE event_type='REQ_INVENTORY_CHECK_REQUIRED' AND payload->>'requisitionId'=$1`,
        [job.id],
      )
    ).rows
    expect(rows.length).toBe(0)
  })
})

describe('the conversation of a factory job (slice 2b): shared with the factory once it has taken the job over', () => {
  type Entry = { id: string; kind: string; body: string | null; author_id: string | null; attachments?: { filename: string }[] | null }
  type Conv = { entries: Entry[]; unread: number; my_open_questions: number } | null
  const conv = (id: string, who: Who) => Q.documentConversation(null, { docType: 'requisition', docId: id }, ctxFor(who) as never) as Promise<Conv>
  const post = (id: string, who: Who, body: string, fileIds?: string[]) =>
    M.postDocumentMessage(null, { docType: 'requisition', docId: id, body, fileIds }, ctxFor(who) as never) as Promise<Entry>
  async function makeFile(company: string, owner: Who): Promise<string> {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
       VALUES ($1,$2,$3,'sketch.pdf','application/pdf',2048,'attachment','uploaded') RETURNING id`,
      [company, userIds[owner], `fjtest/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
    )
    return r.rows[0]!.id
  }

  it('stays closed to the factory before the approval', async () => {
    const job = await createJob()
    await submitJob(job.id)
    expect(await conv(job.id, 'facManager')).toBeNull()
    await expect(post(job.id, 'facManager', 'hello')).rejects.toThrow(/Document not found/)
    // the requester's own people are unaffected
    expect(await conv(job.id, 'organizer')).not.toBeNull()
  })

  it('lets the factory read and write it, in the requester company, once the job is approved', async () => {
    const job = await approvedJob()
    const c = await conv(job.id, 'facManager')
    expect(c).not.toBeNull()
    const sent = await post(job.id, 'facManager', 'Do you want it insulated on the floor too?')
    expect(sent.kind).toBe('message')
    const row = (await pool.query<{ company_id: string }>(`SELECT company_id FROM document_messages WHERE id=$1`, [sent.id])).rows[0]!
    expect(row.company_id).toBe(REQUESTER)
    const mine = await conv(job.id, 'organizer')
    expect(mine!.entries.some((e) => e.id === sent.id)).toBe(true)
    // the requester answers; the factory sees it too
    const reply = await post(job.id, 'organizer', 'Yes please')
    expect((await conv(job.id, 'facManager'))!.entries.some((e) => e.id === reply.id)).toBe(true)
  })

  it('counts unread per person across the two companies', async () => {
    const job = await approvedJob()
    await post(job.id, 'organizer', 'First question about the cabin')
    expect((await conv(job.id, 'facManager'))!.unread).toBeGreaterThan(0)
    await M.markConversationRead(null, { docType: 'requisition', docId: job.id }, ctxFor('facManager') as never)
    expect((await conv(job.id, 'facManager'))!.unread).toBe(0)
    // the requester's own count is not touched by the factory reading
    expect((await conv(job.id, 'organizer'))!.unread).toBe(0)
  })

  it('stays closed to the factory for an ordinary requisition, and to any other company', async () => {
    const plain = (await M.createRequisition(
      null,
      { input: { purpose: 'project', project_id: requesterProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 1 }] } },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as { id: string }
    expect(await conv(plain.id, 'facManager')).toBeNull()
    await expect(post(plain.id, 'facManager', 'hello')).rejects.toThrow(/Document not found/)
    const job = await approvedJob()
    const stranger = ctxFor('facAdmin', '00000000-0000-0000-0000-000000000003', 'system_admin')
    expect(await Q.documentConversation(null, { docType: 'requisition', docId: job.id }, stranger as never)).toBeNull()
  })

  it('carries a file the factory sends, and refuses a file of the requester company sent by the factory', async () => {
    const job = await approvedJob()
    const own = await makeFile(FACTORY, 'facManager')
    const sent = await post(job.id, 'facManager', 'Drawing attached', [own])
    expect(sent.attachments?.[0]?.filename).toBe('sketch.pdf')
    // the requester sees the factory's file in the feed
    const seen = (await conv(job.id, 'organizer'))!.entries.find((e) => e.id === sent.id)
    expect(seen?.attachments?.[0]?.filename).toBe('sketch.pdf')
    // a file that belongs to the other company is not the factory user's to attach
    const theirs = await makeFile(REQUESTER, 'organizer')
    await expect(post(job.id, 'facManager', 'Their file', [theirs])).rejects.toThrow()
    // and the requester cannot attach the factory's
    const factoryFile = await makeFile(FACTORY, 'facManager')
    await expect(post(job.id, 'organizer', 'Not mine', [factoryFile])).rejects.toThrow()
  })

  it('lists the factory managers as who can be asked once it has the job, and lets one answer a question', async () => {
    const job = await approvedJob()
    const people = (await Q.conversationParticipants(null, { docType: 'requisition', docId: job.id }, ctxFor('organizer') as never)) as {
      id: string
      detail: string
    }[]
    const manager = people.find((p) => p.id === userIds.facManager)
    expect(manager?.detail).toBe('Factory')
    expect(people.some((p) => p.id === userIds.facAdmin)).toBe(true)
    // a factory store keeper has no part in a factory job's steps, and a person with no role is never listed
    expect(people.some((p) => p.id === userIds.facKeeper)).toBe(false)
    expect(people.some((p) => p.id === userIds.facOutsider)).toBe(false)
    const asked = (await M.askQuestion(
      null,
      { docType: 'requisition', docId: job.id, askedUserId: userIds.facManager, body: 'How long to build?' },
      ctxFor('organizer') as never,
    )) as Entry
    // it is on the factory person's list of questions waiting for them
    const waiting = (await Q.myOpenQuestions(null, {}, ctxFor('facManager') as never)) as { id: string }[]
    expect(waiting.map((w) => w.id)).toContain(asked.id)
    expect((await conv(job.id, 'facManager'))!.my_open_questions).toBe(1)
    const answer = (await M.answerQuestion(null, { questionId: asked.id, body: 'Three weeks' }, ctxFor('facManager') as never)) as Entry
    expect(answer.kind).toBe('answer')
    const row = (await pool.query<{ company_id: string }>(`SELECT company_id FROM document_messages WHERE id=$1`, [answer.id])).rows[0]!
    expect(row.company_id).toBe(REQUESTER)
    expect(((await Q.myOpenQuestions(null, {}, ctxFor('facManager') as never)) as { id: string }[]).map((w) => w.id)).not.toContain(asked.id)
  })

  it('does not list the factory people as who can be asked before it has the job', async () => {
    const job = await createJob()
    const people = (await Q.conversationParticipants(null, { docType: 'requisition', docId: job.id }, ctxFor('organizer') as never)) as {
      id: string
    }[]
    expect(people.some((p) => p.id === userIds.facManager || p.id === userIds.facAdmin)).toBe(false)
    await expect(
      M.askQuestion(null, { docType: 'requisition', docId: job.id, askedUserId: userIds.facManager, body: 'x' }, ctxFor('organizer') as never),
    ).rejects.toThrow(/cannot be asked/)
  })

  it('does not let a factory person answer a question of another document, nor ask someone with no part in the job', async () => {
    const job = await approvedJob()
    const plain = (await M.createRequisition(
      null,
      { input: { purpose: 'project', project_id: requesterProjectId, reason: 'x', lines: [{ description: 'a', qty: 1, unit_price: 1 }] } },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as { id: string }
    const q = (await M.askQuestion(
      null,
      { docType: 'requisition', docId: plain.id, askedUserId: userIds.reqAdmin, body: "Need it?" },
      ctxFor('organizer', REQUESTER, 'system_admin') as never,
    )) as Entry
    // a factory person cannot answer a question on an ordinary requisition of the other company
    await expect(M.answerQuestion(null, { questionId: q.id, body: 'x' }, ctxFor('facManager') as never)).rejects.toThrow(/not found/i)
    // an employee of the factory with no part in the job is not on the list of people who can be asked
    await expect(
      M.askQuestion(null, { docType: 'requisition', docId: job.id, askedUserId: userIds.facOutsider, body: 'x' }, ctxFor('organizer') as never),
    ).rejects.toThrow(/cannot be asked/)
  })
})
