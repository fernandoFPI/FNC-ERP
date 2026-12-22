// Preliminary Engineering documents: skipping the internal check and approval (playbook #197). The internal track is draft ->
// under_check -> under_approval -> ready_to_issue; bypass_to_ready takes a document from any of the first three straight to
// ready_to_issue, for whoever holds projects.engineering.approve (not for an editor), with a required reason that is written to the
// document's history. Real Postgres through the real ApolloServer schema, throwaway companies.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'

const PREFIX = 'G-ENGBYP-TEST-'
const EMAILS = {
  admin: 'g-engbyp-admin@fnc-erp.local',
  adminB: 'g-engbyp-adminb@fnc-erp.local',
  approver: 'g-engbyp-approver@fnc-erp.local',
  editor: 'g-engbyp-editor@fnc-erp.local',
  author: 'g-engbyp-author@fnc-erp.local',
} as const
type Who = keyof typeof EMAILS
type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyA = ''
let companyB = ''
const ids = {} as Record<Who, string>
let projectId = ''
const ctxOf = (who: Who, role: string, company: string): TestCtx => ({
  auth: { companyId: company, userId: ids[who], role, module: 'all', sessionId: 'engbyp' },
})
let admin: TestCtx
let adminB: TestCtx
let approver: TestCtx
let editor: TestCtx

async function run(ctx: TestCtx, query: string, variables?: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as { data?: Record<string, any> | null; errors?: readonly { message: string }[] }
}
const msg = (r: { errors?: readonly { message: string }[] }) => r.errors?.map((e) => e.message).join('; ') ?? ''
const ACT = `mutation($id: ID!, $action: String!, $notes: String) { performDocWorkflowAction(id: $id, action: $action, notes: $notes) { id status } }`

let seq = 0
async function doc(status: string, company = companyA, project = projectId): Promise<string> {
  seq++
  const r = await pool.query<{ id: string }>(
    `INSERT INTO engineering_documents (project_id, company_id, ref_number, discipline, doc_type, seq_no, title, status, originator_name)
     VALUES ($1,$2,$3,'civil','drawing',$4,$5,$6,'Ola Author') RETURNING id`,
    [project, company, `ENGBYP-${seq}-${Date.now()}`, seq, `Document ${seq}`, status],
  )
  return r.rows[0]!.id
}
const statusOf = async (id: string) => (await pool.query<{ status: string }>(`SELECT status FROM engineering_documents WHERE id=$1`, [id])).rows[0]!.status
const activities = async (id: string) =>
  (await pool.query<{ action: string; from_status: string; to_status: string; notes: string | null; actor_id: string }>(
    `SELECT action, from_status, to_status, notes, actor_id FROM engineering_doc_activities WHERE document_id=$1 ORDER BY created_at, id`,
    [id],
  )).rows

async function cleanup(): Promise<void> {
  const cs = [companyA, companyB].filter(Boolean)
  if (cs.length) {
    await pool.query(`DELETE FROM notifications WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM engineering_doc_activities WHERE document_id IN (SELECT id FROM engineering_documents WHERE company_id = ANY($1::uuid[]))`, [cs])
    await pool.query(`DELETE FROM engineering_doc_reminders WHERE document_id IN (SELECT id FROM engineering_documents WHERE company_id = ANY($1::uuid[]))`, [cs]).catch(() => undefined)
    await pool.query(`DELETE FROM engineering_documents WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM project_activities WHERE project_id IN (SELECT id FROM projects WHERE company_id = ANY($1::uuid[]))`, [cs]).catch(() => undefined)
    await pool.query(`DELETE FROM projects WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM employees WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM user_permissions WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM user_company_roles WHERE company_id = ANY($1::uuid[])`, [cs])
    await pool.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [cs])
  }
  await pool.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [Object.values(EMAILS)])
}

beforeAll(async () => {
  await server.start()
  const old = await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name LIKE $1`, [`${PREFIX}%`])
  for (const o of old.rows) {
    companyA = o.id
    companyB = ''
    await cleanup()
  }
  const mk = async (tag: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
        [`${PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
      )
    ).rows[0]!.id
  companyA = await mk('A')
  companyB = await mk('B')
  for (const [who, email] of Object.entries(EMAILS) as [Who, string][]) {
    ids[who] = (
      await pool.query<{ id: string }>(
        `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'test-hash-not-used',$2,'Tester') ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
        [email, who],
      )
    ).rows[0]!.id
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'all') ON CONFLICT DO NOTHING`, [
      ids[who],
      who === 'adminB' ? companyB : companyA,
      who === 'admin' || who === 'adminB' ? 'system_admin' : 'user',
    ])
  }
  const grant = (who: Who, key: string, level: string) =>
    pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
      [ids[who], companyA, key, level],
    )
  await grant('approver', 'projects.engineering.approve', 'approve')
  await grant('approver', 'projects.engineering.edit', 'edit')
  await grant('editor', 'projects.engineering.edit', 'edit')
  admin = ctxOf('admin', 'system_admin', companyA)
  adminB = ctxOf('adminB', 'system_admin', companyB)
  approver = ctxOf('approver', 'user', companyA)
  editor = ctxOf('editor', 'user', companyA)
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by, client_name) VALUES ($1,'ENGBYP-1','Engineering bypass project','ongoing',$2,'Acme') RETURNING id`,
      [companyA, ids.admin],
    )
  ).rows[0]!.id
  // The document's author: an employee linked to a login, so the notice can be delivered.
  await pool.query(
    `INSERT INTO employees (company_id, employee_number, first_name, last_name, email, hire_date, status, user_id)
     VALUES ($1,'EB-1','Ola','Author','ola.author@fnc-erp.local',CURRENT_DATE,'active',$2)`,
    [companyA, ids.author],
  )
})

afterAll(async () => {
  await cleanup()
  await server.stop()
  await pool.end()
})

beforeEach(async () => {
  await pool.query(`DELETE FROM notifications WHERE company_id=$1`, [companyA])
})

describe('bypass_to_ready', () => {
  it.each(['draft', 'preliminary', 'under_check', 'under_approval'])('takes a document from %s straight to ready to issue', async (from) => {
    const id = await doc(from)
    const r = await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'Client deadline; reviewed offline' })
    expect(r.errors).toBeUndefined()
    expect(r.data!.performDocWorkflowAction.status).toBe('ready_to_issue')
    expect(await statusOf(id)).toBe('ready_to_issue')
  })

  it('records who did it, from and to, and the reason, in the document history', async () => {
    const id = await doc('draft')
    await run(approver, ACT, { id, action: 'bypass_to_ready', notes: '  Reviewed by the client engineer directly  ' })
    const a = await activities(id)
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({
      action: 'bypass_to_ready',
      from_status: 'draft',
      to_status: 'ready_to_issue',
      notes: 'Review bypassed: Reviewed by the client engineer directly',
      actor_id: ids.approver,
    })
  })

  it('needs a reason: none, spaces only, or more than 500 characters is refused and the document does not move', async () => {
    const id = await doc('under_check')
    for (const notes of [undefined, '', '   ']) {
      expect(msg(await run(approver, ACT, { id, action: 'bypass_to_ready', notes }))).toMatch(/reason for skipping the review/i)
    }
    expect(msg(await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'x'.repeat(501) }))).toMatch(/at most 500/i)
    expect(await statusOf(id)).toBe('under_check')
    expect(await activities(id)).toHaveLength(0)
    expect((await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'x'.repeat(500) })).errors).toBeUndefined()
  })

  it('is for whoever may approve: an administrator and an approver may, an editor may not', async () => {
    const a = await doc('draft')
    expect((await run(admin, ACT, { id: a, action: 'bypass_to_ready', notes: 'ok' })).errors).toBeUndefined()
    const b = await doc('draft')
    expect(msg(await run(editor, ACT, { id: b, action: 'bypass_to_ready', notes: 'ok' }))).toMatch(/requires 'approve' access to 'projects\.engineering\.approve'/i)
    expect(await statusOf(b)).toBe('draft')
  })

  it('is refused from any status that is not on the internal track before the approval', async () => {
    for (const from of ['ready_to_issue', 'IFA', 'IFC', 'AFC', 'as_built', 'superseded', 'cancelled', 'bidding']) {
      const id = await doc(from)
      expect(msg(await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'try' }))).toMatch(/not valid from status/i)
      expect(await statusOf(id)).toBe(from)
    }
  })

  it("another company's document is not found", async () => {
    const id = await doc('draft')
    expect(msg(await run(adminB, ACT, { id, action: 'bypass_to_ready', notes: 'try' }))).toMatch(/document not found/i)
    expect(await statusOf(id)).toBe('draft')
  })

  it('the document can then be issued like any other approved one', async () => {
    const id = await doc('draft')
    await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'skip' })
    const r = await run(approver, `mutation($id: ID!) { performDocWorkflowAction(id: $id, action: "issue", issueType: "IFA") { status } }`, { id })
    expect(r.errors).toBeUndefined()
    expect(r.data!.performDocWorkflowAction.status).toBe('IFA')
  })

  it('tells the author, and says the review was skipped and why', async () => {
    const id = await doc('under_check')
    await run(approver, ACT, { id, action: 'bypass_to_ready', notes: 'Client deadline' })
    const n = await pool.query<{ body: string; type: string; user_id: string }>(
      `SELECT body, type, user_id FROM notifications WHERE company_id=$1 AND type='eng_doc_approved_for_issue'`,
      [companyA],
    )
    expect(n.rows).toHaveLength(1)
    expect(n.rows[0]!.user_id).toBe(ids.author)
    expect(n.rows[0]!.body).toContain('without the internal review')
    expect(n.rows[0]!.body).toContain('Client deadline')
  })

  it('the normal Approve for Issue is unchanged: only from under approval, no reason needed', async () => {
    const a = await doc('under_approval')
    expect((await run(approver, ACT, { id: a, action: 'approve_for_issue' })).errors).toBeUndefined()
    expect(await statusOf(a)).toBe('ready_to_issue')
    const b = await doc('draft')
    expect(msg(await run(approver, ACT, { id: b, action: 'approve_for_issue' }))).toMatch(/not valid from status/i)
  })
})
