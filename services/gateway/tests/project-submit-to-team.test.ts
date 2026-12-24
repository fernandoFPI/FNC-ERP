// Start Scope Review (playbook #191, #202): the tender schedule (site visit day and question deadline day) is OPTIONAL again
// (Skip) and, when given, travels with the move from Client Enquiry to Scope Review, in one call, under the move's own permission. Real
// Postgres through the real ApolloServer schema, with the selection set the web sends.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { planTenderSchedule } from '../src/lib/tenderSchedule.js'

// The status notice is fire-and-forget and would write notifications for the project team.
vi.mock('../src/lib/projectNotify.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/projectNotify.js')>()),
  notifyProjectEventGW: vi.fn(),
}))

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'team-ready-test-'
const CODE_PREFIX = 'TEAMRDY-'

type Who = 'admin' | 'bidder' | 'viewer' | 'projectEditor' | 'outsider' | 'otherAdmin'
const WHO: Who[] = ['admin', 'bidder', 'viewer', 'projectEditor', 'outsider', 'otherAdmin']
const userIds = {} as Record<Who, string>
let projectId: string
let otherProjectId: string

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
const ctxFor = (who: Who): TestCtx => ({
  auth: {
    companyId: who === 'otherAdmin' ? OTHER_COMPANY_ID : COMPANY_ID,
    userId: userIds[who],
    role: who === 'admin' || who === 'otherAdmin' ? 'system_admin' : 'user',
    module: 'all',
    sessionId: 'team-ready-test',
  },
})

const START = `mutation($id: ID!, $siteVisitDate: String, $siteVisitTime: String, $questionDate: String, $questionTime: String) {
  submitToTeam(id: $id, siteVisitDate: $siteVisitDate, siteVisitTime: $siteVisitTime, questionDate: $questionDate, questionTime: $questionTime) {
    id status lifecyclePhase siteVisitDate siteVisitTime questionDate questionTime allowedActions
  } }`
const START_BARE = `mutation($id: ID!) { submitToTeam(id: $id) { id status lifecyclePhase } }`

interface P {
  id: string
  status: string
  lifecyclePhase: string
  siteVisitDate: string | null
  siteVisitTime: string | null
  questionDate: string | null
  questionTime: string | null
}

async function gql<T>(who: Who, query: string, variables: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor(who) })
  if (res.body.kind !== 'single') throw new Error('unexpected response kind')
  const { data, errors } = res.body.singleResult
  return { data: data as T | null | undefined, error: errors?.map((e) => e.message).join('; ') }
}
const start = (who: Who, vars: Record<string, unknown> = {}, id = projectId) =>
  gql<{ submitToTeam: P }>(who, START, { id, ...vars })

async function startOk(who: Who, vars: Record<string, unknown>): Promise<P> {
  const r = await start(who, vars)
  expect(r.error).toBeUndefined()
  return r.data!.submitToTeam
}

const FULL = { siteVisitDate: '2026-12-20', questionDate: '2026-12-28' }

async function dbRow(id = projectId) {
  const r = await pool.query(
    `SELECT status, lifecycle_phase, to_char(site_visit_date,'YYYY-MM-DD') AS visit, to_char(question_date,'YYYY-MM-DD') AS question,
            to_char(site_visit_time,'HH24:MI') AS visit_time, to_char(question_time,'HH24:MI') AS question_time
       FROM projects WHERE id=$1`,
    [id],
  )
  return r.rows[0] as {
    status: string
    lifecycle_phase: string
    visit: string | null
    question: string | null
    visit_time: string | null
    question_time: string | null
  }
}
async function reset(id = projectId) {
  await pool.query(
    `UPDATE projects SET status='pending', lifecycle_phase='enquiry', site_visit_date=NULL, site_visit_time=NULL,
            question_date=NULL, question_time=NULL WHERE id=$1`,
    [id],
  )
  await pool.query(`DELETE FROM project_status_history WHERE project_id=$1`, [id])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [id])
}
const historyCount = async (id = projectId) =>
  Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM project_status_history WHERE project_id=$1`, [id])).rows[0]!.n)

const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id

async function cleanup(): Promise<void> {
  const ids = `SELECT id FROM projects WHERE code LIKE $1`
  await pool.query(`DELETE FROM project_status_history WHERE project_id IN (${ids})`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (${ids})`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
}
async function grant(who: Who, keys: { key: string; level: 'view' | 'edit' }[]): Promise<void> {
  for (const { key, level } of keys) {
    await pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
      [userIds[who], COMPANY_ID, key, level],
    )
  }
  await invalidatePermissionCache(userIds[who], COMPANY_ID)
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
  projectId = await one(
    `INSERT INTO projects (company_id, code, name, status, lifecycle_phase, created_by) VALUES ($1,$2,'Team ready test','pending','enquiry',$3) RETURNING id`,
    [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
  )
  otherProjectId = await one(
    `INSERT INTO projects (company_id, code, name, status, lifecycle_phase, created_by) VALUES ($1,$2,'Team ready other company','pending','enquiry',$3) RETURNING id`,
    [OTHER_COMPANY_ID, `${CODE_PREFIX}B`, userIds.admin],
  )
  await grant('bidder', [
    { key: 'projects.view', level: 'view' },
    { key: 'projects.bidding.view', level: 'view' },
    { key: 'projects.bidding.edit', level: 'edit' },
  ])
  await grant('viewer', [
    { key: 'projects.view', level: 'view' },
    { key: 'projects.bidding.view', level: 'view' },
  ])
  // Can add team members (projects.edit) but holds no Bidding edit: the move is not theirs.
  await grant('projectEditor', [
    { key: 'projects.view', level: 'view' },
    { key: 'projects.edit', level: 'edit' },
  ])
})

beforeEach(async () => {
  await reset()
  await reset(otherProjectId)
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the schedule rule alone', () => {
  const none = { siteVisitDate: null, questionDate: null }

  it('takes both days from the call', () => {
    expect(planTenderSchedule(FULL, none)).toEqual({ site_visit_date: '2026-12-20', question_date: '2026-12-28' })
  })

  it('takes a missing day from the project, and a given day wins over the stored one', () => {
    expect(planTenderSchedule({}, { siteVisitDate: '2026-12-01', questionDate: '2026-12-05' })).toEqual({
      site_visit_date: '2026-12-01',
      question_date: '2026-12-05',
    })
    expect(
      planTenderSchedule({ questionDate: '2026-12-09' }, { siteVisitDate: '2026-12-01', questionDate: '2026-12-05' }),
    ).toEqual({ site_visit_date: '2026-12-01', question_date: '2026-12-09' })
  })

  it('treats an empty day like a missing one', () => {
    expect(planTenderSchedule({ siteVisitDate: '' }, { siteVisitDate: '2026-12-01', questionDate: '2026-12-05' })).toMatchObject({
      site_visit_date: '2026-12-01',
    })
    // an empty day with nothing stored is simply not in the plan: nothing is written for it
    expect(planTenderSchedule({ siteVisitDate: '', questionDate: '2026-12-05' }, none)).toEqual({ question_date: '2026-12-05' })
  })

  it('accepts a day that is missing everywhere: the plan holds only the days that exist', () => {
    expect(planTenderSchedule({}, none)).toEqual({})
    expect(planTenderSchedule({ siteVisitDate: '2026-12-20' }, none)).toEqual({ site_visit_date: '2026-12-20' })
    expect(planTenderSchedule({ questionDate: '2026-12-20' }, none)).toEqual({ question_date: '2026-12-20' })
    expect(planTenderSchedule({}, { siteVisitDate: '2026-12-01', questionDate: null })).toEqual({ site_visit_date: '2026-12-01' })
  })

  it('refuses an impossible or oddly formatted day, and a bad time', () => {
    expect(() => planTenderSchedule({ ...FULL, siteVisitDate: '2026-02-31' }, none)).toThrow('not a real date')
    expect(() => planTenderSchedule({ ...FULL, questionDate: '20/12/2026' }, none)).toThrow('must be a date')
    expect(() => planTenderSchedule({ ...FULL, siteVisitTime: '25:00' }, none)).toThrow('site visit time must be a time')
    expect(() => planTenderSchedule({ ...FULL, questionTime: '9:30' }, none)).toThrow('question deadline time must be a time')
  })

  it('leaves a time alone when it is not mentioned, sets it when it is, and clears it on an empty one', () => {
    const plain = planTenderSchedule(FULL, none)
    expect('site_visit_time' in plain).toBe(false)
    expect('question_time' in plain).toBe(false)
    expect(planTenderSchedule({ ...FULL, siteVisitTime: '09:30', questionTime: '17:00' }, none)).toMatchObject({
      site_visit_time: '09:30',
      question_time: '17:00',
    })
    expect(planTenderSchedule({ ...FULL, siteVisitTime: '' }, none).site_visit_time).toBeNull()
    expect(planTenderSchedule({ ...FULL, siteVisitTime: null }, none).site_visit_time).toBeNull()
  })
})

describe('submitToTeam', () => {
  it('moves the project to Scope Review and saves the schedule in the same call', async () => {
    const p = await startOk('bidder', { ...FULL, siteVisitTime: '09:30', questionTime: '17:00' })
    expect(p).toMatchObject({ status: 'ongoing', lifecyclePhase: 'scope_review', siteVisitDate: '2026-12-20', questionDate: '2026-12-28' })
    expect(await dbRow()).toEqual({
      status: 'ongoing',
      lifecycle_phase: 'scope_review',
      visit: '2026-12-20',
      question: '2026-12-28',
      visit_time: '09:30',
      question_time: '17:00',
    })
    expect(await historyCount()).toBe(1)
  })

  it('is logged like any other status change', async () => {
    await startOk('admin', FULL)
    const r = await pool.query<{ summary: string }>(
      `SELECT summary FROM project_activity_log WHERE project_id=$1 AND summary LIKE 'Status changed%'`,
      [projectId],
    )
    expect(r.rows[0]?.summary).toContain('pending → ongoing')
  })

  it('needs no arguments when the project already has both days', async () => {
    await pool.query(`UPDATE projects SET site_visit_date='2026-12-01', question_date='2026-12-05' WHERE id=$1`, [projectId])
    const r = await gql<{ submitToTeam: P }>('bidder', START_BARE, { id: projectId })
    expect(r.error).toBeUndefined()
    expect(r.data!.submitToTeam).toMatchObject({ status: 'ongoing', lifecyclePhase: 'scope_review' })
    expect(await dbRow()).toMatchObject({ visit: '2026-12-01', question: '2026-12-05' })
  })

  it('a given day replaces the stored one and a time that is not mentioned stays as it was', async () => {
    await pool.query(
      `UPDATE projects SET site_visit_date='2026-12-01', site_visit_time='08:00', question_date='2026-12-05', question_time='12:00' WHERE id=$1`,
      [projectId],
    )
    await startOk('bidder', { siteVisitDate: '2026-12-22' })
    expect(await dbRow()).toMatchObject({ visit: '2026-12-22', visit_time: '08:00', question: '2026-12-05', question_time: '12:00' })
  })

  it('an empty time clears the stored one', async () => {
    await pool.query(`UPDATE projects SET site_visit_time='08:00' WHERE id=$1`, [projectId])
    await startOk('bidder', { ...FULL, siteVisitTime: '' })
    expect((await dbRow()).visit_time).toBeNull()
  })

  it('Skip: starts Scope Review with no days anywhere and saves no schedule', async () => {
    const r = await start('bidder')
    expect(r.error).toBeUndefined()
    expect(r.data!.submitToTeam).toMatchObject({ status: 'ongoing', lifecyclePhase: 'scope_review' })
    expect(await dbRow()).toMatchObject({ status: 'ongoing', lifecycle_phase: 'scope_review', visit: null, question: null, visit_time: null, question_time: null })
    expect(await historyCount()).toBe(1)
  })

  it('with only one day, starts Scope Review and saves just that day', async () => {
    const r = await start('bidder', { siteVisitDate: '2026-12-20' })
    expect(r.error).toBeUndefined()
    expect(await dbRow()).toMatchObject({ status: 'ongoing', lifecycle_phase: 'scope_review', visit: '2026-12-20', question: null })
    expect(await historyCount()).toBe(1)
  })

  it('refuses an impossible day or a bad time, leaving the days and the status untouched', async () => {
    const day = await start('bidder', { ...FULL, siteVisitDate: '2026-02-31' })
    expect(day.error).toContain('not a real date')
    const time = await start('bidder', { ...FULL, questionTime: '99:99' })
    expect(time.error).toContain('must be a time')
    expect(await dbRow()).toMatchObject({ status: 'pending', lifecycle_phase: 'enquiry', visit: null, question: null, question_time: null })
    expect(await historyCount()).toBe(0)
  })

  it('is refused for someone with only Bidding view, only projects.edit, or nothing, leaving everything as it was', async () => {
    for (const who of ['viewer', 'projectEditor', 'outsider'] as const) {
      const r = await start(who, FULL)
      expect(r.error, who).toBeTruthy()
    }
    expect(await dbRow()).toMatchObject({ status: 'pending', lifecycle_phase: 'enquiry', visit: null, question: null })
    expect(await historyCount()).toBe(0)
  })

  it('does not find another company\'s project', async () => {
    const r = await start('admin', FULL, otherProjectId)
    expect(r.error).toContain('Project not found')
    // with no days given, the other company's stored days must not be read either: it is "not found", not "set the date"
    await pool.query(`UPDATE projects SET site_visit_date='2026-12-01', question_date='2026-12-05' WHERE id=$1`, [otherProjectId])
    const bare = await gql<{ submitToTeam: P }>('admin', START_BARE, { id: otherProjectId })
    expect(bare.error).toContain('Project not found')
    await pool.query(`UPDATE projects SET site_visit_date=NULL, question_date=NULL WHERE id=$1`, [otherProjectId])
    const noDays = await gql<{ submitToTeam: P }>('admin', START_BARE, { id: otherProjectId })
    expect(noDays.error).toContain('Project not found')
    expect(await dbRow(otherProjectId)).toMatchObject({ status: 'pending', visit: null })
    // and the other company's own administrator can start it
    const ok = await start('otherAdmin', FULL, otherProjectId)
    expect(ok.error).toBeUndefined()
  })

  it('cannot be run twice: a project already in Scope Review keeps its schedule', async () => {
    await startOk('bidder', FULL)
    const again = await start('bidder', { siteVisitDate: '2027-01-10', questionDate: '2027-01-12' })
    expect(again.error).toBeTruthy()
    expect(await dbRow()).toMatchObject({ status: 'ongoing', visit: '2026-12-20', question: '2026-12-28' })
    expect(await historyCount()).toBe(1)
  })

  it('refuses a project on hold or cancelled, and leaves the schedule as it was', async () => {
    for (const status of ['on_hold', 'cancelled']) {
      await pool.query(`UPDATE projects SET status=$2 WHERE id=$1`, [projectId, status])
      const r = await start('bidder', FULL)
      expect(r.error, status).toBeTruthy()
      expect(await dbRow(), status).toMatchObject({ status, visit: null, question: null })
    }
  })
})
