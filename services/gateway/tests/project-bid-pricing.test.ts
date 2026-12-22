// The things that moved off the New RFQ form (playbook #188): the Bid pricing panel of the Bidding tab
// (Bid Price, Internal Cost Estimate, withholding tax) and the planned start / end dates, asked for at the
// award step and editable on the Overview. Real Postgres through the real ApolloServer schema, the selection
// sets the web sends.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { assertDayOrder, dayText, parseBidMoney, parseProjectDay } from '../src/lib/projectBidPricing.js'

// The award notice is fire-and-forget and would write notifications for the project team.
vi.mock('../src/lib/projectNotify.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/projectNotify.js')>()),
  notifyProjectEventGW: vi.fn(),
}))

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'bid-pricing-test-'
const CODE_PREFIX = 'BIDPRC-'

type Who = 'admin' | 'commercial' | 'technical' | 'pm' | 'viewer' | 'editor' | 'outsider' | 'otherAdmin'
const WHO: Who[] = ['admin', 'commercial', 'technical', 'pm', 'viewer', 'editor', 'outsider', 'otherAdmin']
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
    sessionId: 'bid-pricing-test',
  },
})

const FIELDS = `id projectValue rfqEstimatedCost whtApplies whtScenario whtRate whtAmount plannedStartDate plannedEndDate`
const PRICING = `mutation($projectId: ID!, $input: ProjectBidPricingInput!) { setProjectBidPricing(projectId: $projectId, input: $input) { ${FIELDS} } }`
const DATES = `mutation($projectId: ID!, $plannedStartDate: String, $plannedEndDate: String) {
  setProjectPlannedDates(projectId: $projectId, plannedStartDate: $plannedStartDate, plannedEndDate: $plannedEndDate) { ${FIELDS} } }`
const DATES_START_ONLY = `mutation($projectId: ID!, $plannedStartDate: String) {
  setProjectPlannedDates(projectId: $projectId, plannedStartDate: $plannedStartDate) { ${FIELDS} } }`
const AWARD = `mutation($id: ID!, $plannedStartDate: String, $plannedEndDate: String) {
  approveRFQ(id: $id, plannedStartDate: $plannedStartDate, plannedEndDate: $plannedEndDate) { id status lifecyclePhase plannedStartDate plannedEndDate } }`
const AWARD_PLAIN = `mutation($id: ID!) { approveRFQ(id: $id) { id status plannedStartDate plannedEndDate } }`
const READ = `query($id: ID!) { project(id: $id) { id rfqEstimatedCost projectValue } }`

interface P {
  id: string
  projectValue: number | null
  rfqEstimatedCost: number | null
  whtApplies: boolean | null
  whtScenario: string | null
  whtRate: number | null
  whtAmount: number | null
  plannedStartDate: string | null
  plannedEndDate: string | null
}

async function gql<T>(who: Who, query: string, variables: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor(who) })
  if (res.body.kind !== 'single') throw new Error('unexpected response kind')
  const { data, errors } = res.body.singleResult
  return { data: data as T | null | undefined, error: errors?.map((e) => e.message).join('; ') }
}
const pricing = (who: Who, input: Record<string, unknown>, project = projectId) =>
  gql<{ setProjectBidPricing: P }>(who, PRICING, { projectId: project, input })
const dates = (who: Who, vars: Record<string, unknown>, project = projectId) =>
  gql<{ setProjectPlannedDates: P }>(who, DATES, { projectId: project, ...vars })

async function pricingOk(who: Who, input: Record<string, unknown>): Promise<P> {
  const r = await pricing(who, input)
  expect(r.error).toBeUndefined()
  return r.data!.setProjectBidPricing
}
async function datesOk(who: Who, vars: Record<string, unknown>): Promise<P> {
  const r = await dates(who, vars)
  expect(r.error).toBeUndefined()
  return r.data!.setProjectPlannedDates
}

async function dbRow(id = projectId) {
  const r = await pool.query(
    `SELECT project_value::float8 AS project_value, rfq_estimated_cost::float8 AS rfq_estimated_cost,
            wht_applies, wht_scenario, wht_rate::float8 AS wht_rate,
            to_char(planned_start_date,'YYYY-MM-DD') AS start_date, to_char(planned_end_date,'YYYY-MM-DD') AS end_date,
            status, lifecycle_phase
       FROM projects WHERE id=$1`,
    [id],
  )
  return r.rows[0] as {
    project_value: number | null
    rfq_estimated_cost: number | null
    wht_applies: boolean
    wht_scenario: string | null
    wht_rate: number
    start_date: string | null
    end_date: string | null
    status: string
    lifecycle_phase: string
  }
}
async function reset(id = projectId) {
  await pool.query(
    `UPDATE projects SET project_value=NULL, rfq_estimated_cost=NULL, wht_applies=false, wht_scenario=NULL, wht_rate=0,
            planned_start_date=NULL, planned_end_date=NULL WHERE id=$1`,
    [id],
  )
}
async function activityCount(summaryLike: string): Promise<number> {
  const r = await pool.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM project_activity_log WHERE project_id=$1 AND summary LIKE $2`,
    [projectId, summaryLike],
  )
  return Number(r.rows[0]!.n)
}

const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_stages WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_status_history WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM analytic_accounts WHERE company_id=$1 AND name LIKE 'Project: Bid pricing test%'`, [COMPANY_ID])
  await pool.query(`DELETE FROM employees WHERE company_id=$1 AND first_name LIKE 'BIDPRC%'`, [COMPANY_ID])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
}

async function makeEmployee(who: Who): Promise<string> {
  return one(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date) VALUES ($1,$2,$3,'Test',CURRENT_DATE) RETURNING id`,
    [COMPANY_ID, userIds[who], `BIDPRC-${who}`],
  )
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
const BID_VIEW = { key: 'projects.bidding.view', level: 'view' } as const
const BID_EDIT = { key: 'projects.bidding.edit', level: 'edit' } as const
const PROJECT_EDIT = { key: 'projects.edit', level: 'edit' } as const
const PROJECT_VIEW = { key: 'projects.view', level: 'view' } as const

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
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Bid pricing test project','ongoing',$3) RETURNING id`,
    [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
  )
  otherProjectId = await one(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Bid pricing other company','ongoing',$3) RETURNING id`,
    [OTHER_COMPANY_ID, `${CODE_PREFIX}B`, userIds.admin],
  )
  const commercial = await makeEmployee('commercial')
  const technical = await makeEmployee('technical')
  const pm = await makeEmployee('pm')
  const editor = await makeEmployee('editor')
  // A technical member who ALSO holds the company-wide projects.edit grant: the grant lifts the restriction.
  await pool.query(`INSERT INTO project_members (project_id, employee_id, member_type, is_active) VALUES ($1,$2,'technical',true)`, [projectId, editor])
  await pool.query(`INSERT INTO project_members (project_id, employee_id, member_type, is_active) VALUES ($1,$2,'commercial',true)`, [projectId, commercial])
  await pool.query(`INSERT INTO project_members (project_id, employee_id, member_type, is_active) VALUES ($1,$2,'technical',true)`, [projectId, technical])
  await pool.query(`UPDATE projects SET project_manager_id=$1 WHERE id=$2`, [pm, projectId])
  await grant('commercial', [PROJECT_VIEW, BID_VIEW, BID_EDIT])
  await grant('technical', [PROJECT_VIEW, BID_VIEW, BID_EDIT])
  await grant('pm', [PROJECT_VIEW, BID_VIEW, BID_EDIT])
  await grant('viewer', [PROJECT_VIEW, BID_VIEW])
  await grant('editor', [PROJECT_VIEW, PROJECT_EDIT])
  // 'outsider' holds nothing.
})

beforeEach(async () => {
  await reset()
  await reset(otherProjectId)
  await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the rules alone', () => {
  it('accepts a figure with two decimals, zero, and null to clear', () => {
    expect(parseBidMoney(45100, 'x')).toBe(45100)
    expect(parseBidMoney(0, 'x')).toBe(0)
    expect(parseBidMoney(12.5, 'x')).toBe(12.5)
    expect(parseBidMoney(null, 'x')).toBeNull()
  })

  it('refuses a negative, a third decimal, a huge figure and a non-number, naming the field', () => {
    expect(() => parseBidMoney(-1, 'The Bid Price')).toThrow('The Bid Price cannot be negative')
    expect(() => parseBidMoney(10.123, 'The Bid Price')).toThrow('The Bid Price can have at most two decimals')
    expect(() => parseBidMoney(1e15, 'The Bid Price')).toThrow('too large')
    expect(() => parseBidMoney('5', 'The Bid Price')).toThrow('must be a number')
    expect(() => parseBidMoney(Number.NaN, 'The Bid Price')).toThrow('must be a number')
  })

  it('reads a real day and refuses an impossible or oddly formatted one', () => {
    expect(parseProjectDay('2026-12-16', 'd')).toBe('2026-12-16')
    expect(parseProjectDay('2028-02-29', 'd')).toBe('2028-02-29')
    expect(parseProjectDay(null, 'd')).toBeNull()
    expect(() => parseProjectDay('2026-02-31', 'The date')).toThrow('The date is not a real date')
    expect(() => parseProjectDay('2027-02-29', 'The date')).toThrow('not a real date')
    expect(() => parseProjectDay('16/12/2026', 'The date')).toThrow('must be a date')
    expect(() => parseProjectDay(20261216, 'The date')).toThrow('must be a date')
  })

  it('lets the end equal the start but not precede it, and reads stored days defensively', () => {
    expect(() => assertDayOrder('2026-12-16', '2026-12-16')).not.toThrow()
    expect(() => assertDayOrder('2026-12-16', '2026-12-17')).not.toThrow()
    expect(() => assertDayOrder('2026-12-16', '2026-12-15')).toThrow('cannot be before')
    expect(() => assertDayOrder(null, '2026-12-15')).not.toThrow()
    expect(() => assertDayOrder('2026-12-16', null)).not.toThrow()
    expect(dayText('2026-12-16')).toBe('2026-12-16')
    expect(dayText(new Date(Date.UTC(2026, 11, 16)))).toBe('2026-12-16')
    expect(dayText(null)).toBeNull()
    expect(dayText('not a date')).toBeNull()
  })
})

describe('setProjectBidPricing', () => {
  it('stores the Bid Price, the internal estimate and the tax, and works the tax out from the price', async () => {
    const p = await pricingOk('admin', {
      projectValue: 45100,
      rfqEstimatedCost: 31200.5,
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.03,
    })
    expect(p).toMatchObject({
      projectValue: 45100,
      rfqEstimatedCost: 31200.5,
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.03,
      whtAmount: 1353,
    })
    expect(await dbRow()).toMatchObject({
      project_value: 45100,
      rfq_estimated_cost: 31200.5,
      wht_applies: true,
      wht_scenario: 'client_withholds',
      wht_rate: 0.03,
    })
  })

  it('leaves a field the input does not mention as it was', async () => {
    await pricingOk('admin', { projectValue: 1000, rfqEstimatedCost: 700, whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.05 })

    await pricingOk('admin', { rfqEstimatedCost: 800 })
    expect(await dbRow()).toMatchObject({ project_value: 1000, rfq_estimated_cost: 800, wht_applies: true, wht_scenario: 'fnc_pays', wht_rate: 0.05 })

    await pricingOk('admin', { projectValue: 2000 })
    expect(await dbRow()).toMatchObject({ project_value: 2000, rfq_estimated_cost: 800, wht_applies: true, wht_rate: 0.05 })

    await pricingOk('admin', { whtRate: 0.04 })
    expect(await dbRow()).toMatchObject({ project_value: 2000, rfq_estimated_cost: 800, wht_applies: true, wht_scenario: 'fnc_pays', wht_rate: 0.04 })
  })

  it('clears a figure on an explicit null, which updateProject cannot do', async () => {
    await pricingOk('admin', { projectValue: 1000, rfqEstimatedCost: 700 })

    const p = await pricingOk('admin', { projectValue: null })

    expect(p.projectValue).toBeNull()
    expect(await dbRow()).toMatchObject({ project_value: null, rfq_estimated_cost: 700 })
    await pricingOk('admin', { rfqEstimatedCost: null })
    expect(await dbRow()).toMatchObject({ project_value: null, rfq_estimated_cost: null })
  })

  it('switching the tax off clears its scenario and rate, and shows no amount', async () => {
    await pricingOk('admin', { projectValue: 1000, whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })

    const p = await pricingOk('admin', { whtApplies: false })

    expect(p).toMatchObject({ whtApplies: false, whtScenario: null, whtRate: 0, whtAmount: null })
    expect(await dbRow()).toMatchObject({ wht_applies: false, wht_scenario: null, wht_rate: 0, project_value: 1000 })
  })

  it('shows no tax amount while there is no Bid Price', async () => {
    const p = await pricingOk('admin', { whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    expect(p.whtAmount).toBeNull()
  })

  it('refuses a bad figure, a bad rate and a missing scenario, and changes nothing', async () => {
    await pricingOk('admin', { projectValue: 500, rfqEstimatedCost: 300 })

    expect((await pricing('admin', { projectValue: -5 })).error).toContain('cannot be negative')
    expect((await pricing('admin', { rfqEstimatedCost: 10.005 })).error).toContain('at most two decimals')
    expect((await pricing('admin', { projectValue: 900, whtApplies: true, whtRate: 0.03 })).error).toContain('Choose who pays the withholding tax')
    expect((await pricing('admin', { projectValue: 900, whtApplies: true, whtScenario: 'fnc_pays', whtRate: 1.5 })).error).toContain('between 0% and 100%')
    expect((await pricing('admin', { projectValue: 900, whtApplies: true, whtScenario: 'someone_else', whtRate: 0.03 })).error).toContain('Choose who pays')

    expect(await dbRow()).toMatchObject({ project_value: 500, rfq_estimated_cost: 300, wht_applies: false })
  })

  it('refuses an input that changes nothing', async () => {
    expect((await pricing('admin', {})).error).toBe('Nothing to change')
  })

  it('records what changed in the project activity', async () => {
    await pricingOk('admin', { projectValue: 1000, rfqEstimatedCost: 700 })
    // one line per field that really changed, with old and new (playbook #194); the internal estimate never shows a figure
    expect(await activityCount('Updated bid price: (empty) → 1,000%')).toBe(1)
    expect(await activityCount('Updated internal cost estimate')).toBe(1)
    await pricingOk('admin', { whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.03 })
    expect(await activityCount('Updated withholding tax: no → yes')).toBe(1)
    // a save that changes nothing logs nothing
    await pricingOk('admin', { whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.03 })
    expect(await activityCount('Updated withholding tax: no → yes')).toBe(1)
  })

  it('lets the commercial member, the project manager and an administrator in', async () => {
    for (const who of ['commercial', 'pm', 'admin'] as Who[]) {
      const p = await pricingOk(who, { projectValue: 100 })
      expect(p.projectValue).toBe(100)
    }
  })

  it('keeps a plain technical member out although they hold the bidding edit permission', async () => {
    const r = await pricing('technical', { projectValue: 100 })

    expect(r.error).toContain('not available to technical team members')
    expect(await dbRow()).toMatchObject({ project_value: null })
  })

  it('refuses someone with the view permission only, and someone with no permission', async () => {
    expect((await pricing('viewer', { projectValue: 100 })).error).toContain("Requires 'edit' access")
    expect((await pricing('outsider', { projectValue: 100 })).error).toContain("Requires 'edit' access")
    expect(await dbRow()).toMatchObject({ project_value: null })
  })

  it("does not even read another company's project: its stored tax changes nothing about the answer", async () => {
    // Its tax is off, so asking for the tax with no scenario would be refused for THIS company's project; for the
    // other company's the answer must be "not found" and nothing about its settings may show through.
    const r = await pricing('admin', { whtApplies: true }, otherProjectId)
    expect(r.error).toBe('Project not found')
    expect((await pricing('admin', { whtApplies: true })).error).toContain('Choose who pays the withholding tax')
  })

  it("does not reach another company's project, and does not touch it", async () => {
    const r = await pricing('admin', { projectValue: 100 }, otherProjectId)
    expect(r.error).toBe('Project not found')

    const o = await pricing('otherAdmin', { projectValue: 100 }, projectId)
    expect(o.error).toBe('Project not found')
    expect(await dbRow(projectId)).toMatchObject({ project_value: null })
    expect(await dbRow(otherProjectId)).toMatchObject({ project_value: null })
  })
})

describe('the Internal Cost Estimate is hidden from a technical member at the API', () => {
  beforeEach(async () => {
    await pricingOk('admin', { projectValue: 1000, rfqEstimatedCost: 650 })
  })

  it('an administrator, the commercial member and the project manager read it', async () => {
    for (const who of ['admin', 'commercial', 'pm'] as Who[]) {
      const r = await gql<{ project: { rfqEstimatedCost: number | null } }>(who, READ, { id: projectId })
      expect(r.error).toBeUndefined()
      expect(r.data!.project.rfqEstimatedCost).toBe(650)
    }
  })

  it('a plain technical member reads null, while the Bid Price itself stays visible', async () => {
    const r = await gql<{ project: { rfqEstimatedCost: number | null; projectValue: number | null } }>('technical', READ, { id: projectId })

    expect(r.error).toBeUndefined()
    expect(r.data!.project.rfqEstimatedCost).toBeNull()
    expect(r.data!.project.projectValue).toBe(1000)
  })

  it('a technical member who also holds projects.edit reads it', async () => {
    const r = await gql<{ project: { rfqEstimatedCost: number | null } }>('editor', READ, { id: projectId })
    expect(r.error).toBeUndefined()
    expect(r.data!.project.rfqEstimatedCost).toBe(650)
  })
})

describe('setProjectPlannedDates', () => {
  it('sets both dates', async () => {
    const p = await datesOk('admin', { plannedStartDate: '2026-12-20', plannedEndDate: '2027-06-30' })

    expect(p).toMatchObject({ plannedStartDate: '2026-12-20', plannedEndDate: '2027-06-30' })
    expect(await dbRow()).toMatchObject({ start_date: '2026-12-20', end_date: '2027-06-30' })
  })

  it('leaves a date the call does not mention, and clears one on an explicit null', async () => {
    await datesOk('admin', { plannedStartDate: '2026-12-20', plannedEndDate: '2027-06-30' })

    await datesOk('admin', { plannedEndDate: '2027-07-31' })
    expect(await dbRow()).toMatchObject({ start_date: '2026-12-20', end_date: '2027-07-31' })

    const r = await gql<{ setProjectPlannedDates: P }>('admin', DATES_START_ONLY, { projectId, plannedStartDate: null })
    expect(r.error).toBeUndefined()
    expect(await dbRow()).toMatchObject({ start_date: null, end_date: '2027-07-31' })
  })

  it('refuses an end before the start, also against the date already stored', async () => {
    expect((await dates('admin', { plannedStartDate: '2026-12-20', plannedEndDate: '2026-12-19' })).error).toContain('cannot be before')
    await datesOk('admin', { plannedStartDate: '2026-12-20', plannedEndDate: '2026-12-20' })

    expect((await dates('admin', { plannedEndDate: '2026-12-01' })).error).toContain('cannot be before')
    const early = await gql('admin', DATES_START_ONLY, { projectId, plannedStartDate: '2027-01-05' })
    expect(early.error).toContain('cannot be before')
    expect(await dbRow()).toMatchObject({ start_date: '2026-12-20', end_date: '2026-12-20' })
  })

  it('refuses an impossible date, a badly formatted one and a call that changes nothing', async () => {
    expect((await dates('admin', { plannedStartDate: '2026-02-31' })).error).toContain('not a real date')
    expect((await dates('admin', { plannedStartDate: '20/12/2026' })).error).toContain('must be a date')
    expect((await gql('admin', `mutation($projectId: ID!) { setProjectPlannedDates(projectId: $projectId) { id } }`, { projectId })).error).toBe('Nothing to change')
    expect(await dbRow()).toMatchObject({ start_date: null, end_date: null })
  })

  it('lets the project manager and a holder of projects.edit change them, without any bidding permission', async () => {
    expect((await datesOk('pm', { plannedStartDate: '2026-12-21' })).plannedStartDate).toBe('2026-12-21')
    expect((await datesOk('editor', { plannedEndDate: '2027-01-21' })).plannedEndDate).toBe('2027-01-21')
  })

  it('refuses a member who is neither, a viewer and someone with no permission', async () => {
    for (const who of ['commercial', 'technical', 'viewer', 'outsider'] as Who[]) {
      const r = await dates(who, { plannedStartDate: '2026-12-22' })
      expect(r.error, who).toContain("Requires 'edit' access to 'projects.edit'")
    }
    expect(await dbRow()).toMatchObject({ start_date: null })
  })

  it("does not read another company's stored dates: they cannot make a date look wrong or right", async () => {
    await pool.query(`UPDATE projects SET planned_start_date='2027-05-01' WHERE id=$1`, [otherProjectId])
    // Against THAT project's start this end would be refused as "before the start"; the answer must be "not found".
    const r = await dates('admin', { plannedEndDate: '2027-04-01' }, otherProjectId)
    expect(r.error).toBe('Project not found')
  })

  it("does not reach another company's project", async () => {
    expect((await dates('admin', { plannedStartDate: '2026-12-22' }, otherProjectId)).error).toBe('Project not found')
    expect((await dates('otherAdmin', { plannedStartDate: '2026-12-22' }, projectId)).error).toBe('Project not found')
    expect(await dbRow(projectId)).toMatchObject({ start_date: null })
    expect(await dbRow(otherProjectId)).toMatchObject({ start_date: null })
  })

  it('records the change in the project activity', async () => {
    await datesOk('admin', { plannedStartDate: '2026-12-20', plannedEndDate: '2027-06-30' })
    expect(await activityCount('Updated start date: (empty) → 2026-12-20')).toBe(1)
    expect(await activityCount('Updated end date: (empty) → 2027-06-30')).toBe(1)
  })
})

describe('Mark as Awarded with planned dates', () => {
  let awardId: string
  let seq = 0

  beforeEach(async () => {
    awardId = await one(
      `INSERT INTO projects (company_id, code, name, status, lifecycle_phase, is_rfq, created_by)
       VALUES ($1,$2,'Bid pricing test award','submitted','client_approval',true,$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}W${++seq}-${Date.now() % 100000}`, userIds.admin],
    )
  })

  it('moves the project to execution and stores the dates given', async () => {
    const r = await gql<{ approveRFQ: P & { status: string; lifecyclePhase: string } }>('admin', AWARD, {
      id: awardId,
      plannedStartDate: '2027-01-10',
      plannedEndDate: '2027-09-30',
    })

    expect(r.error).toBeUndefined()
    expect(r.data!.approveRFQ).toMatchObject({ status: 'approved', lifecyclePhase: 'execution', plannedStartDate: '2027-01-10', plannedEndDate: '2027-09-30' })
    expect(await dbRow(awardId)).toMatchObject({ status: 'approved', lifecycle_phase: 'execution', start_date: '2027-01-10', end_date: '2027-09-30' })
  })

  it('awards without dates when none are given, and keeps dates set earlier', async () => {
    await pool.query(`UPDATE projects SET planned_start_date='2027-02-01', planned_end_date='2027-08-01' WHERE id=$1`, [awardId])

    const r = await gql('admin', AWARD_PLAIN, { id: awardId })

    expect(r.error).toBeUndefined()
    expect(await dbRow(awardId)).toMatchObject({ status: 'approved', start_date: '2027-02-01', end_date: '2027-08-01' })
  })

  it('treats an empty date as not given', async () => {
    const r = await gql('admin', AWARD, { id: awardId, plannedStartDate: '', plannedEndDate: '' })
    expect(r.error).toBeUndefined()
    expect(await dbRow(awardId)).toMatchObject({ status: 'approved', start_date: null, end_date: null })
  })

  it('refuses an end before the start, or a bad date, and the project is not awarded', async () => {
    const r1 = await gql('admin', AWARD, { id: awardId, plannedStartDate: '2027-03-01', plannedEndDate: '2027-02-01' })
    expect(r1.error).toContain('cannot be before')
    const r2 = await gql('admin', AWARD, { id: awardId, plannedStartDate: '2027-02-30' })
    expect(r2.error).toContain('not a real date')
    expect(await dbRow(awardId)).toMatchObject({ status: 'submitted', lifecycle_phase: 'client_approval', start_date: null })
  })

  it('judges a new end date against the start already stored', async () => {
    await pool.query(`UPDATE projects SET planned_start_date='2027-05-01' WHERE id=$1`, [awardId])

    const r = await gql('admin', AWARD, { id: awardId, plannedEndDate: '2027-04-01' })

    expect(r.error).toContain('cannot be before')
    expect((await dbRow(awardId)).status).toBe('submitted')
  })
})
