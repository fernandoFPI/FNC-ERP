// The Activity tab of a project invoice read a REST route (`/admin/audit`) that no service has, and the
// component swallowed the failure, so the tab was always empty although every invoice action writes an
// audit_log row (playbook #185). It now reads the `auditTrail` query, which allows `project_invoices` behind
// `projects.invoices.view`. Real Postgres through the real ApolloServer, the selection set the web sends.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'inv-activity-test-'

type Who = 'admin' | 'viewer' | 'nobody' | 'wrongKey'
const WHO: Who[] = ['admin', 'viewer', 'nobody', 'wrongKey']
const userIds = {} as Record<Who, string>
// audit_log.record_id is a uuid: one invoice id per test file run, no real invoice row is needed
const INVOICE_ID = '0a0a0a0a-0000-4000-8000-0000000000a1'
const OTHER_INVOICE_ID = '0a0a0a0a-0000-4000-8000-0000000000a2'

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
const ctxFor = (who: Who, companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role: who === 'admin' ? 'system_admin' : 'user', module: 'all', sessionId: 'inv-activity' },
})

const TRAIL = `query($tableName: String!, $recordId: ID!) {
  auditTrail(tableName: $tableName, recordId: $recordId) { id action tableName recordId oldValues newValues userEmail createdAt }
}`

async function trail(who: Who, recordId = INVOICE_ID, tableName = 'project_invoices', companyId = COMPANY_ID) {
  const res = await server.executeOperation({ query: TRAIL, variables: { tableName, recordId } }, { contextValue: ctxFor(who, companyId) })
  if (res.body.kind !== 'single') throw new Error('unexpected response')
  return res.body.singleResult
}

async function grant(who: Who, key: string): Promise<void> {
  await pool.query(
    `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,'view')
     ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
    [userIds[who], COMPANY_ID, key],
  )
  await invalidatePermissionCache(userIds[who], COMPANY_ID)
}

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM audit_log WHERE record_id = ANY($1::uuid[])`, [[INVOICE_ID, OTHER_INVOICE_ID]])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
}

async function seed(
  action: string,
  oldV: Record<string, unknown> | null,
  newV: Record<string, unknown> | null,
  hoursAgo: number,
  opts: { company?: string; recordId?: string; table?: string; user?: Who } = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, NOW() - make_interval(hours => $8))`,
    [
      userIds[opts.user ?? 'admin'],
      opts.company ?? COMPANY_ID,
      action,
      opts.table ?? 'project_invoices',
      opts.recordId ?? INVOICE_ID,
      oldV ? JSON.stringify(oldV) : null,
      newV ? JSON.stringify(newV) : null,
      hoursAgo,
    ],
  )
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
  await grant('viewer', 'projects.invoices.view')
  await grant('wrongKey', 'finance.journals.view')
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the Activity tab of a project invoice', () => {
  it('lists the invoice history, newest first, with the values and who did it', async () => {
    await seed('CREATE', null, { status: 'draft' }, 3)
    await seed('UPDATE', { status: 'draft' }, { status: 'review' }, 2)
    await seed('UPDATE', { status: 'review' }, { status: 'approved' }, 1)

    const r = await trail('viewer')
    expect(r.errors).toBeUndefined()
    const rows = (r.data as { auditTrail: { action: string; newValues: string | null; userEmail: string | null; tableName: string }[] }).auditTrail
    expect(rows.map((x) => JSON.parse(x.newValues ?? 'null'))).toEqual([{ status: 'approved' }, { status: 'review' }, { status: 'draft' }])
    expect(rows.every((x) => x.tableName === 'project_invoices')).toBe(true)
    expect(rows[0]!.userEmail).toContain(EMAIL_PREFIX)
  })

  it('is allowed for an administrator without any granted key', async () => {
    const r = await trail('admin')
    expect(r.errors).toBeUndefined()
    expect((r.data as { auditTrail: unknown[] }).auditTrail.length).toBeGreaterThan(0)
  })

  it('refuses a person without projects.invoices.view, and a key from another module does not count', async () => {
    const none = await trail('nobody')
    expect(none.errors?.length).toBeGreaterThan(0)
    const wrong = await trail('wrongKey')
    expect(wrong.errors?.length).toBeGreaterThan(0)
  })

  it('never returns another company\'s rows for the same invoice id', async () => {
    await seed('UPDATE', null, { status: 'paid' }, 0, { company: OTHER_COMPANY_ID })
    const r = await trail('viewer')
    const rows = (r.data as { auditTrail: { newValues: string | null }[] }).auditTrail
    expect(rows.some((x) => JSON.parse(x.newValues ?? 'null')?.status === 'paid')).toBe(false)
  })

  it('shows only the asked invoice, never another invoice\'s history', async () => {
    await seed('UPDATE', null, { status: 'void' }, 0, { recordId: OTHER_INVOICE_ID })
    const r = await trail('viewer')
    const rows = (r.data as { auditTrail: { newValues: string | null }[] }).auditTrail
    expect(rows.some((x) => JSON.parse(x.newValues ?? 'null')?.status === 'void')).toBe(false)
  })

  it('answers an empty list, not a database error, for a malformed id', async () => {
    const r = await trail('viewer', 'not-a-uuid')
    expect(r.errors).toBeUndefined()
    expect((r.data as { auditTrail: unknown[] }).auditTrail).toEqual([])
  })

  it('stays closed for every table that is not on the list', async () => {
    for (const table of ['users', 'employee', 'asset_maintenance_records', 'project_invoice_lines', 'constructor', '__proto__']) {
      // an administrator and a plain viewer alike: an unlisted name is an empty list, never an error
      for (const who of ['admin', 'viewer'] as Who[]) {
        const r = await trail(who, INVOICE_ID, table)
        expect(r.errors).toBeUndefined()
        expect((r.data as { auditTrail: unknown[] }).auditTrail).toEqual([])
      }
    }
  })

  it('keeps journal entries behind their own key (a project invoice viewer cannot read them)', async () => {
    const r = await trail('viewer', INVOICE_ID, 'journal_entries')
    expect(r.errors?.length).toBeGreaterThan(0)
    const ok = await trail('wrongKey', INVOICE_ID, 'journal_entries')
    expect(ok.errors).toBeUndefined()
  })
})
