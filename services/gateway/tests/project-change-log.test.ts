// What a project edit changed, one History line per changed field (playbook #194). The edit form sends every field on every save, and the old
// log line listed the names of everything sent, so nobody could tell which field changed or to what. Now the row before the
// save is compared with the row after it. Real Postgres through the real ApolloServer schema.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { describeProjectChanges, changedRefIds } from '../src/lib/projectChangeLog.js'

vi.mock('../src/lib/projectNotify.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/projectNotify.js')>()),
  notifyProjectEventGW: vi.fn(),
}))

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL = 'change-log-test@fnc-erp.local'
const CODE = 'CHGLOG-1'
let userId = ''
let projectId = ''
let employeeId = ''
let otherEmployeeId = ''
let costCenterId = ''

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
const ctx = (): TestCtx => ({ auth: { companyId: COMPANY_ID, userId, role: 'system_admin', module: 'all', sessionId: 'change-log-test' } })

async function gql(query: string, variables: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx() })
  if (res.body.kind !== 'single') throw new Error('unexpected response kind')
  const { errors } = res.body.singleResult
  return { error: errors?.map((e) => e.message).join('; ') }
}
const UPDATE = `mutation($id: ID!, $input: ProjectUpdateInput!) { updateProject(id: $id, input: $input) { id } }`
const PRICING = `mutation($projectId: ID!, $input: ProjectBidPricingInput!) { setProjectBidPricing(projectId: $projectId, input: $input) { id } }`
const DATES = `mutation($projectId: ID!, $plannedStartDate: String, $plannedEndDate: String) { setProjectPlannedDates(projectId: $projectId, plannedStartDate: $plannedStartDate, plannedEndDate: $plannedEndDate) { id } }`
const update = (input: Record<string, unknown>) => gql(UPDATE, { id: projectId, input })

async function log(): Promise<{ event_type: string; summary: string; actor_id: string }[]> {
  return (
    await pool.query(`SELECT event_type, summary, actor_id FROM project_activity_log WHERE project_id=$1 ORDER BY created_at, id`, [projectId])
  ).rows as { event_type: string; summary: string; actor_id: string }[]
}
const summaries = async () => (await log()).map((r) => r.summary)

// What the edit form sends on every save: all of its filled fields, changed or not.
const FULL = {
  name: 'Change log project',
  description: 'A short description',
  projectType: 'construction',
  clientName: 'Rebwar Real Estate',
  clientContact: 'Sara 07700000000',
  rfqNumber: 'RFQ-100',
  contractName: 'Main works',
  projectLocation: 'Erbil',
  receivingDate: '2026-12-01',
  submissionDate: '2026-12-20',
  submissionTime: '10:00',
  siteVisitDate: '2026-12-05',
  siteVisitTime: '09:30',
  questionDate: '2026-12-10',
  questionTime: '15:00',
  budgetCurrency: 'IQD',
  projectValueCurrency: 'IQD',
}

async function resetProject() {
  await pool.query(
    `UPDATE projects SET name=$2, description=$3, project_type=$4, client_name=$5, client_contact=$6, rfq_number=$7, contract_name=$8,
            project_location=$9, receiving_date=$10, submission_date=$11, submission_time=$12, site_visit_date=$13, site_visit_time=$14,
            question_date=$15, question_time=$16, budget_currency='IQD', project_value_currency='IQD', project_value=NULL,
            rfq_estimated_cost=NULL, budget_amount=0, planned_start_date=NULL, planned_end_date=NULL, project_manager_id=NULL,
            cost_center_id=NULL, remarks=NULL, wht_applies=false, wht_scenario=NULL, wht_rate=0, client_id=NULL, client_contact_id=NULL
      WHERE id=$1`,
    [projectId, FULL.name, FULL.description, FULL.projectType, FULL.clientName, FULL.clientContact, FULL.rfqNumber, FULL.contractName,
     FULL.projectLocation, FULL.receivingDate, FULL.submissionDate, FULL.submissionTime, FULL.siteVisitDate, FULL.siteVisitTime,
     FULL.questionDate, FULL.questionTime],
  )
  await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
}

async function cleanup() {
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (SELECT id FROM projects WHERE code=$1)`, [CODE])
  await pool.query(`DELETE FROM project_budgets WHERE project_id IN (SELECT id FROM projects WHERE code=$1)`, [CODE])
  await pool.query(`DELETE FROM projects WHERE code=$1`, [CODE])
  await pool.query(`DELETE FROM clients WHERE name LIKE 'CHGLOG%'`)
  await pool.query(`DELETE FROM employees WHERE company_id=$1 AND first_name LIKE 'CHGLOG%'`, [COMPANY_ID])
  await pool.query(`DELETE FROM cost_centers WHERE company_id=$1 AND code LIKE 'CHGLOG%'`, [COMPANY_ID])
}

beforeAll(async () => {
  userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'x','Log','Tester')
       ON CONFLICT (email) DO UPDATE SET is_active=true RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  await cleanup()
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Change log project','pending',$3) RETURNING id`,
      [COMPANY_ID, CODE, userId],
    )
  ).rows[0]!.id
  employeeId = (
    await pool.query<{ id: string }>(
      `INSERT INTO employees (company_id, first_name, last_name, hire_date) VALUES ($1,'CHGLOG-Sara','Karim',CURRENT_DATE) RETURNING id`,
      [COMPANY_ID],
    )
  ).rows[0]!.id
  otherEmployeeId = (
    await pool.query<{ id: string }>(
      `INSERT INTO employees (company_id, first_name, last_name, hire_date) VALUES ($1,'CHGLOG-Omar','Aziz',CURRENT_DATE) RETURNING id`,
      [COMPANY_ID],
    )
  ).rows[0]!.id
  costCenterId = (
    await pool.query<{ id: string }>(
      `INSERT INTO cost_centers (company_id, code, name, type) VALUES ($1,'CHGLOG-CC','Erbil Office','department') RETURNING id`,
      [COMPANY_ID],
    )
  ).rows[0]!.id
})

beforeEach(resetProject)

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

describe('the comparison alone', () => {
  const before = { name: 'A', project_location: 'Erbil', receiving_date: '2026-12-01', project_value: '45100.0000', project_value_currency: 'USD' }

  it('lists only the fields whose value differs, in the form’s order, with old and new', () => {
    const after = { ...before, project_location: 'Duhok', name: 'B' }
    expect(describeProjectChanges(before, after).map((c) => c.summary)).toEqual([
      'Updated name: A → B',
      'Updated location: Erbil → Duhok',
    ])
  })

  it('says nothing when nothing differs, and treats null, empty and spaces as the same', () => {
    expect(describeProjectChanges(before, { ...before })).toEqual([])
    expect(describeProjectChanges({ remarks: null }, { remarks: '' })).toEqual([])
    expect(describeProjectChanges({ remarks: '  ' }, { remarks: null })).toEqual([])
    expect(describeProjectChanges({ name: 'A ' }, { name: 'A' })).toEqual([])
  })

  it('shows a cleared or newly set value as (empty)', () => {
    expect(describeProjectChanges({ remarks: 'x' }, { remarks: null })[0]!.summary).toBe('Updated remarks: x → (empty)')
    expect(describeProjectChanges({ planned_start_date: null }, { planned_start_date: '2026-12-20' })[0]!.summary).toBe('Updated start date: (empty) → 2026-12-20')
  })

  it('shows money with its own currency, and compares the amounts as numbers', () => {
    expect(describeProjectChanges({ project_value: '45100.0000', project_value_currency: 'USD' }, { project_value: '50000.5000', project_value_currency: 'USD' })[0]!.summary).toBe(
      'Updated bid price: 45,100 USD → 50,000.5 USD',
    )
    expect(describeProjectChanges({ project_value: '100.00' }, { project_value: '100.0000' })).toEqual([])
  })

  it('a date held as a Date, a time with seconds and a bool as t / f are the same value, not a change', () => {
    expect(describeProjectChanges({ receiving_date: '2026-12-01' }, { receiving_date: new Date(Date.UTC(2026, 11, 1)) })).toEqual([])
    expect(describeProjectChanges({ wht_applies: true }, { wht_applies: 't' })).toEqual([])
    expect(describeProjectChanges({ wht_applies: false }, { wht_applies: 'f' })).toEqual([])
    expect(describeProjectChanges({ wht_applies: false }, { wht_applies: 't' })[0]!.summary).toBe('Updated withholding tax: no → yes')
  })

  it('rounds the tax rate to two decimals of a percent', () => {
    expect(describeProjectChanges({ wht_rate: '0.03' }, { wht_rate: '0.0333' })[0]!.summary).toBe('Updated withholding tax rate: 3% → 3.33%')
  })

  it('shows times without seconds, and dates as the day only', () => {
    expect(describeProjectChanges({ submission_time: '10:00:00' }, { submission_time: '10:00' })).toEqual([])
    expect(describeProjectChanges({ submission_time: '10:00:00' }, { submission_time: '11:30:00' })[0]!.summary).toBe('Updated submission time: 10:00 → 11:30')
    expect(describeProjectChanges({ receiving_date: '2026-12-01' }, { receiving_date: new Date(Date.UTC(2026, 11, 2)) })[0]!.summary).toBe(
      'Updated receiving date: 2026-12-01 → 2026-12-02',
    )
  })

  it('shows tax as yes or no, the scenario in words and the rate as a percent', () => {
    const c = describeProjectChanges(
      { wht_applies: false, wht_scenario: null, wht_rate: '0' },
      { wht_applies: true, wht_scenario: 'client_withholds', wht_rate: '0.03' },
    ).map((x) => x.summary)
    expect(c).toEqual([
      'Updated withholding tax: no → yes',
      'Updated withholding tax scenario: (empty) → client withholds',
      'Updated withholding tax rate: 0% → 3%',
    ])
  })

  it('names a manager, client and cost center instead of showing ids', () => {
    const names = { manager: { m1: 'Sara Karim', m2: 'Omar Aziz' }, costCenter: { c2: 'Erbil Office' } }
    const c = describeProjectChanges(
      { project_manager_id: 'm1', cost_center_id: null },
      { project_manager_id: 'm2', cost_center_id: 'c2' },
      names,
    ).map((x) => x.summary)
    expect(c).toEqual(['Updated project manager: Sara Karim → Omar Aziz', 'Updated cost center: (empty) → Erbil Office'])
    expect(changedRefIds({ project_manager_id: 'm1', cost_center_id: 'c1' }, { project_manager_id: 'm2', cost_center_id: 'c1' })).toEqual({ manager: ['m1', 'm2'] })
  })

  it('cuts a long text to 80 characters', () => {
    const long = 'x'.repeat(200)
    const s = describeProjectChanges({ remarks: 'short' }, { remarks: long })[0]!.summary
    expect(s).toBe(`Updated remarks: short → ${'x'.repeat(80)}…`)
  })

  it('logs the internal cost estimate WITHOUT its figures, old or new', () => {
    const c = describeProjectChanges({ rfq_estimated_cost: '31200.5' }, { rfq_estimated_cost: '99999' })
    expect(c.map((x) => x.summary)).toEqual(['Updated internal cost estimate'])
    expect(c[0]!.summary).not.toMatch(/\d/)
  })

  it('one currency line, not two, when the bid price and the budget currency change together', () => {
    const c = describeProjectChanges(
      { project_value_currency: 'IQD', budget_currency: 'IQD' },
      { project_value_currency: 'USD', budget_currency: 'USD' },
    ).map((x) => x.summary)
    expect(c).toEqual(['Updated currency: IQD → USD'])
    // changed separately, both are reported
    expect(
      describeProjectChanges({ project_value_currency: 'IQD', budget_currency: 'EUR' }, { project_value_currency: 'USD', budget_currency: 'EUR' }).map((x) => x.col),
    ).toEqual(['project_value_currency'])
    expect(
      describeProjectChanges({ project_value_currency: 'IQD', budget_currency: 'IQD' }, { project_value_currency: 'USD', budget_currency: 'TRY' }).map((x) => x.col),
    ).toEqual(['project_value_currency', 'budget_currency'])
  })

  it('can be limited to the columns a save can touch', () => {
    const c = describeProjectChanges({ name: 'A', remarks: 'x' }, { name: 'B', remarks: 'y' }, {}, ['remarks'])
    expect(c.map((x) => x.col)).toEqual(['remarks'])
  })
})

describe('updateProject', () => {
  it('a save of the whole form with ONE field changed logs ONE line saying which', async () => {
    const r = await update({ ...FULL, projectLocation: 'Duhok' })
    expect(r.error).toBeUndefined()
    const rows = await log()
    expect(rows).toEqual([{ event_type: 'field_update', summary: 'Updated location: Erbil → Duhok', actor_id: userId }])
  })

  it('a save with nothing changed logs nothing', async () => {
    expect((await update({ ...FULL })).error).toBeUndefined()
    expect(await log()).toEqual([])
  })

  it('several changed fields give one line each, in the form’s order, and unchanged ones none', async () => {
    await update({ ...FULL, name: 'Renamed', projectLocation: 'Duhok', submissionDate: '2026-12-22', siteVisitTime: '11:00' })
    expect(await summaries()).toEqual([
      'Updated name: Change log project → Renamed',
      'Updated location: Erbil → Duhok',
      'Updated submission date: 2026-12-20 → 2026-12-22',
      'Updated site visit time: 09:30 → 11:00',
    ])
  })

  it('names the project manager and the cost center', async () => {
    await update({ ...FULL, projectManagerId: employeeId, costCenterId })
    expect(await summaries()).toEqual(['Updated project manager: (empty) → CHGLOG-Sara Karim', 'Updated cost center: (empty) → Erbil Office'])
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
    await update({ ...FULL, projectManagerId: otherEmployeeId })
    expect(await summaries()).toEqual(['Updated project manager: CHGLOG-Sara Karim → CHGLOG-Omar Aziz'])
  })

  it('names the client and the client contact person when a client is picked', async () => {
    const client = (await pool.query<{ id: string }>(`INSERT INTO clients (name) VALUES ('CHGLOG Client') RETURNING id`)).rows[0]!.id
    const contact = (await pool.query<{ id: string }>(`INSERT INTO client_contacts (client_id, name) VALUES ($1,'CHGLOG Contact') RETURNING id`, [client])).rows[0]!.id
    expect((await update({ clientId: client, clientContactId: contact })).error).toBeUndefined()
    const all = await summaries()
    expect(all).toContain('Updated client: (empty) → CHGLOG Client')
    expect(all).toContain('Updated client contact person: (empty) → CHGLOG Contact')
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
    // unlinking is a change too, and names what was linked
    await update({ clientId: null, clientContactId: null })
    const after = await summaries()
    expect(after).toContain('Updated client: CHGLOG Client → (empty)')
    expect(after).toContain('Updated client contact person: CHGLOG Contact → (empty)')
  })

  it('the one Currency box changes both currencies and is logged once', async () => {
    await update({ ...FULL, budgetCurrency: 'USD', projectValueCurrency: 'USD' })
    expect(await summaries()).toEqual(['Updated currency: IQD → USD'])
  })

  it('a budget amount is logged with its currency', async () => {
    await update({ ...FULL, budgetAmount: 250000 })
    expect(await summaries()).toEqual(['Updated budget amount: 0 IQD → 250,000 IQD'])
  })

  it('does not log a value that was left out of the request (an old tab, a partial save)', async () => {
    await update({ remarks: 'Only this' })
    expect(await summaries()).toEqual(['Updated remarks: (empty) → Only this'])
  })

  it('a refused save logs nothing', async () => {
    const r = await gql(UPDATE, { id: '00000000-0000-0000-0000-00000000dead', input: { name: 'x' } })
    expect(r.error).toContain('Project not found')
    expect(await log()).toEqual([])
  })
})

describe('setProjectBidPricing', () => {
  const pricing = (input: Record<string, unknown>) => gql(PRICING, { projectId, input })

  it('logs the bid price with old and new, in the project’s currency', async () => {
    await pool.query(`UPDATE projects SET project_value_currency='USD' WHERE id=$1`, [projectId])
    expect((await pricing({ projectValue: 45100 })).error).toBeUndefined()
    expect(await summaries()).toEqual(['Updated bid price: (empty) → 45,100 USD'])
    await pricing({ projectValue: 50000 })
    expect((await summaries()).at(-1)).toBe('Updated bid price: 45,100 USD → 50,000 USD')
  })

  it('logs the internal cost estimate without a figure', async () => {
    await pricing({ rfqEstimatedCost: 31200.5 })
    await pricing({ rfqEstimatedCost: 99999 })
    const all = await summaries()
    expect(all).toEqual(['Updated internal cost estimate', 'Updated internal cost estimate'])
    expect(all.join(' ')).not.toMatch(/\d/)
  })

  it('logs the tax fields, and a save that changes nothing logs nothing', async () => {
    await pricing({ whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    expect(await summaries()).toEqual([
      'Updated withholding tax: no → yes',
      'Updated withholding tax scenario: (empty) → client withholds',
      'Updated withholding tax rate: 0% → 3%',
    ])
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
    await pricing({ whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    expect(await log()).toEqual([])
  })

  it('logs only the pricing fields, not a change made to the project by someone else meanwhile', async () => {
    await pricing({ projectValue: 100 })
    expect((await log()).every((r) => /bid price/.test(r.summary))).toBe(true)
  })
})

describe('setProjectPlannedDates', () => {
  const dates = (vars: Record<string, unknown>) => gql(DATES, { projectId, ...vars })

  it('logs each date that changed with old and new', async () => {
    expect((await dates({ plannedStartDate: '2026-12-20', plannedEndDate: '2027-03-01' })).error).toBeUndefined()
    expect(await summaries()).toEqual(['Updated start date: (empty) → 2026-12-20', 'Updated end date: (empty) → 2027-03-01'])
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
    await dates({ plannedStartDate: '2026-12-21' })
    expect(await summaries()).toEqual(['Updated start date: 2026-12-20 → 2026-12-21'])
  })

  it('logs a cleared date as (empty), and the same date again as nothing', async () => {
    await dates({ plannedStartDate: '2026-12-20' })
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
    await dates({ plannedStartDate: '2026-12-20' })
    expect(await log()).toEqual([])
    await dates({ plannedStartDate: null })
    expect(await summaries()).toEqual(['Updated start date: 2026-12-20 → (empty)'])
  })
})
