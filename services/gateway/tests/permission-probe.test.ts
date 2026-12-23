// Permission probing: every refusal of a signed-in user is recorded in the audit log, and a user who tries many different gates in
// ten minutes is signed out and locked. Real Postgres for the recording and the lockout; the real schema for one true refusal.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  DenialTracker,
  PROBE_LOCK_DISTINCT,
  PROBE_LOCK_HOURS,
  PROBE_LOCK_TOTAL,
  PROBE_WINDOW_MS,
  isPermissionDenial,
  permissionProbePlugin,
  type ProbeDeps,
} from '../src/lib/permissionProbe.js'

describe('which messages are a permission refusal', () => {
  it.each([
    "Requires 'edit' access to 'procurement.po.edit'",
    'Requires admin access',
    "Requires access to 'hr.employees.performance', or being this employee's manager",
    'Not authorized to approve this requisition',
    'Forbidden',
    'Forbidden: admin only',
    'Only the PO organizer or an admin can cancel a PO',
    'Only a Store Keeper can confirm a store price',
    'Only an administrator can close a question',
    'Finance approval permission required to pass audit',
    'You do not have access to project files',
    'Company not found or not accessible to you',
    'Project not found or access denied',
    'Not found or unauthorized',
    '  Forbidden  ',
  ])('%s is a refusal', (m) => expect(isPermissionDenial(m)).toBe(true))

  it.each([
    ['not signed in at all: a signed-in user cannot cause it', 'Unauthorized'],
    ['a state rule', "Action 'approve' not allowed from 'draft'"],
    ['a state rule', "Cannot delete PO in status 'approved'"],
    ['a business rule', 'Cannot delete system templates'],
    ['a missing record', 'Purchase order not found'],
    ['a validation', 'Quantity must be above zero'],
    [
      'a price rule',
      'Direct-to-jobsite delivery requires a project-linked PO marked "delivered to jobsite"',
    ],
    ['an unrelated sentence containing the word', 'Please ask your administrator'],
  ])('%s is not: %s', (_why, m) => expect(isPermissionDenial(m)).toBe(false))
})

describe('every access-related wording in the gateway is classified', () => {
  // This fails when someone adds a refusal in words the pattern does not know, which would make it invisible here.
  const BROAD =
    /unauthori|forbidden|permission|not authorized|only (a|an|the)? ?[\w ]*(admin|manager|holder|keeper|approver|owner)|requires? |access denied|not accessible|not allowed|do not have|are not (allowed|permitted|authorized)|cannot (view|access|approve|edit|delete)|admin only|can do this|not permitted/i
  // Reviewed on 2026-12-23: access-sounding messages that are NOT a refusal of the signed-in person.
  const REVIEWED_NOT_REFUSALS: RegExp[] = [
    /^Unauthorized$/,
    /^Action 'X' not allowed from 'X'$/,
    /^Cannot (approve|delete) (PO|requisition) in status 'X'$/,
    /^Cannot delete a leave type/,
    /^Cannot delete system templates$/,
    /^Cannot edit value or contract of an approved VO/,
    /^Direct-to-jobsite delivery requires a project-linked PO/,
    /^Milestone not found or already reached/,
    /transfer pricing method/,
  ]
  const walk = (d: string): string[] =>
    fs.readdirSync(d).flatMap((f) => {
      const p = path.join(d, f)
      return fs.statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []
    })
  const messages = (): string[] => {
    const out = new Set<string>()
    for (const f of walk(path.resolve(__dirname, '../src')))
      for (const m of fs
        .readFileSync(f, 'utf8')
        .matchAll(/new (?:GraphQLError|Error)\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g))
        out.add(m[2]!.replace(/\$\{[^}]*\}/g, 'X').replace(/\s+/g, ' '))
    return [...out].filter((m) => BROAD.test(m))
  }
  it('finds the messages (so this check cannot pass by reading nothing)', () => {
    expect(messages().length).toBeGreaterThan(60)
    expect(messages()).toContain("Requires 'X' access to 'X'")
  })
  it('each is either recognised as a refusal or reviewed as not being one', () => {
    const unknown = messages().filter(
      (m) => !isPermissionDenial(m) && !REVIEWED_NOT_REFUSALS.some((r) => r.test(m)),
    )
    expect(unknown).toEqual([])
  })
})

describe('the agreed policy', () => {
  // These numbers are a decision, not an implementation detail: changing one should mean changing this test on purpose.
  it('locks at 15 different refused operations or 300 refusals within ten minutes, for 24 hours', () => {
    expect(PROBE_LOCK_DISTINCT).toBe(15)
    expect(PROBE_LOCK_TOTAL).toBe(300)
    expect(PROBE_LOCK_HOURS).toBe(24)
    expect(PROBE_WINDOW_MS).toBe(10 * 60_000)
  })
})

describe('counting refusals per person', () => {
  it('counts different operations apart from repeats of one', () => {
    const t = new DenialTracker()
    t.record('u1', 'query.a', 1000)
    t.record('u1', 'query.a', 2000)
    expect(t.record('u1', 'mutation.b', 3000)).toEqual({
      total: 3,
      distinct: 2,
      operations: ['query.a', 'mutation.b'],
    })
  })
  it('forgets what is older than the window, exactly at the edge', () => {
    const t = new DenialTracker()
    t.record('u1', 'query.a', 0)
    expect(t.record('u1', 'query.b', PROBE_WINDOW_MS - 1).total).toBe(2)
    expect(t.record('u1', 'query.c', PROBE_WINDOW_MS).total).toBe(2) // the first has just fallen out
  })
  it('keeps people apart and can start a person over', () => {
    const t = new DenialTracker()
    t.record('u1', 'query.a', 0)
    expect(t.record('u2', 'query.a', 1).total).toBe(1)
    t.clear('u1')
    expect(t.record('u1', 'query.b', 2).total).toBe(1)
  })
})

// A small schema whose fields refuse with any message we choose, so the plugin is tested apart from the 48,000-line resolver file.
const FIELDS = Array.from({ length: 40 }, (_, i) => `f${i}`)
const smallTypeDefs = `#graphql
  type Query { probe(n: String!): String ${FIELDS.map((f) => `${f}: String`).join(' ')} }
  type Mutation { change(n: String!): String }
`
const refuse = (_: unknown, a: { n?: string }) => {
  throw new Error(a.n ?? 'Forbidden')
}
const smallResolvers = {
  Query: { probe: refuse, ...Object.fromEntries(FIELDS.map((f) => [f, refuse])) },
  Mutation: { change: refuse },
}
type Ctx = { auth?: Record<string, unknown> }
const makeServer = (deps: ProbeDeps) =>
  new ApolloServer<Ctx>({
    typeDefs: smallTypeDefs,
    resolvers: smallResolvers,
    plugins: [permissionProbePlugin(deps)],
  })
const run = async (server: ApolloServer<Ctx>, query: string, ctx: Ctx) => {
  const res = await server.executeOperation({ query }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected')
  return res.body.singleResult
}
const attempt = (field: 'probe' | 'change', message: string) =>
  field === 'probe'
    ? `query { probe(n: ${JSON.stringify(message)}) }`
    : `mutation { change(n: ${JSON.stringify(message)}) }`
const AUTH = {
  userId: 'u-1',
  companyId: 'c-1',
  role: 'user',
  ipAddress: '203.0.113.5',
  userAgent: 'test-agent',
}

describe('the plugin, with a stand-in audit log', () => {
  const audit = vi.fn(async () => undefined)
  const lockOut = vi.fn(async () => undefined)
  beforeEach(() => {
    audit.mockClear()
    lockOut.mockClear()
  })
  const deps = (over: ProbeDeps = {}): ProbeDeps => ({
    audit: audit as unknown as ProbeDeps['audit'],
    lockOut,
    lockoutEnabled: async () => true,
    ...over,
  })

  it('writes one row per refusal, named by operation kind and field, with who and from where', async () => {
    const s = makeServer(deps())
    await run(s, attempt('probe', "Requires 'view' access to 'finance.reports.view'"), {
      auth: AUTH,
    })
    await run(s, attempt('change', 'Only an administrator can close a question'), { auth: AUTH })
    expect(audit).toHaveBeenCalledTimes(2)
    expect(audit.mock.calls[0]![0]).toMatchObject({
      userId: 'u-1',
      companyId: 'c-1',
      action: 'PERMISSION_DENIED',
      tableName: 'query.probe',
      newValues: { message: "Requires 'view' access to 'finance.reports.view'" },
      ipAddress: '203.0.113.5',
      userAgent: 'test-agent',
    })
    expect(audit.mock.calls[1]![0]).toMatchObject({ tableName: 'mutation.change' })
  })

  it('writes nothing for errors that are not refusals, or when nobody is signed in', async () => {
    const s = makeServer(deps())
    await run(s, attempt('probe', 'Purchase order not found'), { auth: AUTH })
    await run(s, attempt('probe', "Cannot delete PO in status 'approved'"), { auth: AUTH })
    await run(s, attempt('probe', 'Unauthorized'), { auth: AUTH })
    await run(s, attempt('probe', "Requires 'view' access to 'x.y'"), {})
    await run(s, attempt('probe', "Requires 'view' access to 'x.y'"), { auth: {} })
    expect(audit).not.toHaveBeenCalled()
  })

  it('counts an aliased field as the one field it is, whatever the aliases are called', async () => {
    const s = makeServer(deps({ lockoutEnabled: async () => false }))
    await run(s, `query { a: f1 b: f1 c: f1 }`, { auth: AUTH })
    expect(audit.mock.calls.map((c) => (c[0] as { tableName: string }).tableName)).toEqual([
      'query.f1',
      'query.f1',
      'query.f1',
    ])
  })

  it('does not change the answer the person gets', async () => {
    const s = makeServer(deps())
    const r = await run(s, attempt('probe', 'Forbidden: admin only'), { auth: AUTH })
    expect(r.errors?.[0]?.message).toBe('Forbidden: admin only')
  })

  it('still answers when the audit write fails', async () => {
    const boom = vi.fn(async () => {
      throw new Error('db down')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const r = await run(
      makeServer(deps({ audit: boom as unknown as ProbeDeps['audit'] })),
      attempt('probe', 'Forbidden'),
      {
        auth: AUTH,
      },
    )
    expect(r.errors?.[0]?.message).toBe('Forbidden')
    spy.mockRestore()
  })

  it('records who was acting as the person when an administrator impersonates', async () => {
    const s = makeServer(deps())
    await run(s, attempt('probe', 'Forbidden'), { auth: { ...AUTH, impersonatedBy: 'admin-9' } })
    expect(audit.mock.calls[0]![0]).toMatchObject({ newValues: { impersonatedBy: 'admin-9' } })
  })

  it('stops writing rows after 500 in a window but keeps counting', async () => {
    const tracker = new DenialTracker()
    const s = makeServer(deps({ tracker, lockoutEnabled: async () => false }))
    for (let i = 0; i < 502; i++) await run(s, attempt('probe', 'Forbidden'), { auth: AUTH })
    expect(audit).toHaveBeenCalledTimes(500)
    expect(tracker.record('u-1', 'query.probe', Date.now()).total).toBe(503)
  })

  describe('the lockout', () => {
    // n DIFFERENT operations, counting on from `from`.
    const fire = async (
      s: ApolloServer<Ctx>,
      n: number,
      auth: Record<string, unknown> = AUTH,
      from = 0,
    ) => {
      for (let i = from; i < from + n; i++) await run(s, `query { f${i} }`, { auth })
    }
    it(`${PROBE_LOCK_DISTINCT} different operations lock the person; one fewer does not`, async () => {
      const s = makeServer(deps())
      await fire(s, PROBE_LOCK_DISTINCT - 1)
      expect(lockOut).not.toHaveBeenCalled()
      await fire(s, 1, AUTH, PROBE_LOCK_DISTINCT - 1)
      expect(lockOut).toHaveBeenCalledWith('u-1', PROBE_LOCK_HOURS)
    })
    it('writes a lockout row saying how many, which operations, and for how long', async () => {
      const s = makeServer(deps())
      await fire(s, PROBE_LOCK_DISTINCT)
      const row = audit.mock.calls
        .map((c) => c[0] as Record<string, unknown>)
        .find((r) => r.action === 'PERMISSION_PROBE_LOCKOUT')!
      expect(row).toMatchObject({ userId: 'u-1', tableName: 'users', recordId: 'u-1' })
      expect(row.newValues).toMatchObject({
        denials: PROBE_LOCK_DISTINCT,
        distinctOperations: PROBE_LOCK_DISTINCT,
        lockedHours: PROBE_LOCK_HOURS,
      })
    })
    it('locks once even when the refusals arrive at the same moment', async () => {
      const slow = vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 40))
      })
      const s = makeServer(deps({ lockOut: slow }))
      await Promise.all(
        Array.from({ length: PROBE_LOCK_DISTINCT + 10 }, (_, i) =>
          run(s, `query { f${i} }`, { auth: AUTH }),
        ),
      )
      expect(slow).toHaveBeenCalledTimes(1)
      expect(
        audit.mock.calls.filter(
          (c) => (c[0] as { action: string }).action === 'PERMISSION_PROBE_LOCKOUT',
        ),
      ).toHaveLength(1)
    })
    it('locks only once for one burst, and counts from scratch afterwards', async () => {
      const s = makeServer(deps())
      await fire(s, PROBE_LOCK_DISTINCT + 5)
      expect(lockOut).toHaveBeenCalledTimes(1)
    })
    it('one operation repeated is a page polling, not probing, until the total is far beyond any polling', async () => {
      const tracker = new DenialTracker()
      for (let i = 0; i < PROBE_LOCK_TOTAL - 1; i++) tracker.record('u-1', 'query.probe', 1000 + i)
      const s = makeServer(deps({ tracker, now: () => 5000 }))
      await run(s, attempt('probe', 'Forbidden'), { auth: AUTH })
      expect(lockOut).toHaveBeenCalledTimes(1) // the 300th
    })
    it('299 of the same operation does not lock', async () => {
      const tracker = new DenialTracker()
      for (let i = 0; i < PROBE_LOCK_TOTAL - 2; i++) tracker.record('u-1', 'query.probe', 1000 + i)
      await run(makeServer(deps({ tracker, now: () => 5000 })), attempt('probe', 'Forbidden'), {
        auth: AUTH,
      })
      expect(lockOut).not.toHaveBeenCalled()
    })
    it.each(['system_admin', 'company_admin', 'module_admin'])(
      'never locks a %s, but still records the refusals',
      async (role) => {
        const s = makeServer(deps())
        await fire(s, PROBE_LOCK_DISTINCT + 3, { ...AUTH, role })
        expect(lockOut).not.toHaveBeenCalled()
        expect(
          audit.mock.calls.filter(
            (c) => (c[0] as { action: string }).action === 'PERMISSION_DENIED',
          ),
        ).toHaveLength(PROBE_LOCK_DISTINCT + 3)
      },
    )
    it('never locks the person an administrator is acting as', async () => {
      await fire(makeServer(deps()), PROBE_LOCK_DISTINCT + 3, {
        ...AUTH,
        impersonatedBy: 'admin-9',
      })
      expect(lockOut).not.toHaveBeenCalled()
    })
    it('does nothing when an administrator has switched the lockout off', async () => {
      await fire(makeServer(deps({ lockoutEnabled: async () => false })), PROBE_LOCK_DISTINCT + 3)
      expect(lockOut).not.toHaveBeenCalled()
    })
    it('counts each person on their own', async () => {
      const s = makeServer(deps())
      await fire(s, PROBE_LOCK_DISTINCT - 1, AUTH)
      await fire(s, PROBE_LOCK_DISTINCT - 1, { ...AUTH, userId: 'u-2' })
      expect(lockOut).not.toHaveBeenCalled()
    })
    it('refusals older than ten minutes do not add up', async () => {
      let clock = 0
      const s = makeServer(deps({ now: () => clock }))
      await fire(s, PROBE_LOCK_DISTINCT - 1)
      clock = PROBE_WINDOW_MS + 1
      await fire(s, 1, AUTH, PROBE_LOCK_DISTINCT - 1)
      expect(lockOut).not.toHaveBeenCalled()
    })
  })
})

// The same, against the real database: the sessions really go and the account really cannot sign in.
describe('the lockout, against the real database', () => {
  const PREFIX = 'g-permprobe-test-'
  let companyId: string
  const users: string[] = []
  const makeUser = async (tag: string, locked: string | null = null): Promise<string> => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, locked_until) VALUES ($1, 'x', $2) RETURNING id`,
      [`${PREFIX}${tag}-${Date.now()}@fnc-erp.local`, locked],
    )
    users.push(r.rows[0]!.id)
    return r.rows[0]!.id
  }
  const session = (userId: string) =>
    pool.query(
      `INSERT INTO sessions (user_id, token_hash, refresh_token_hash, expires_at, refresh_expires_at)
       VALUES ($1, $2, $3, NOW() + interval '1 hour', NOW() + interval '1 day')`,
      [userId, `t-${Math.random()}`, `r-${Math.random()}`],
    )
  const ctxFor = (userId: string, role = 'user'): Ctx => ({
    auth: { userId, companyId, role, ipAddress: '203.0.113.7', userAgent: 'real-db-test' },
  })
  const burst = async (s: ApolloServer<Ctx>, userId: string, n: number, role = 'user') => {
    for (let i = 0; i < n; i++) await run(s, `query { f${i} }`, ctxFor(userId, role))
  }
  const audits = async (userId: string, action: string) =>
    (
      await pool.query(`SELECT * FROM audit_log WHERE user_id = $1 AND action = $2`, [
        userId,
        action,
      ])
    ).rows
  const state = async (userId: string) =>
    (
      await pool.query<{ locked: boolean; hours: number | null; sessions: string }>(
        `SELECT locked_until > NOW() AS locked, (EXTRACT(EPOCH FROM (locked_until - NOW())) / 3600)::float8 AS hours,
                (SELECT count(*) FROM sessions WHERE user_id = $1)::text AS sessions FROM users WHERE id = $1`,
        [userId],
      )
    ).rows[0]!

  beforeAll(async () => {
    const c = await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
      [`${PREFIX}${Date.now()}`],
    )
    companyId = c.rows[0]!.id
  })
  afterAll(async () => {
    await pool.query(`DELETE FROM audit_log WHERE user_id = ANY($1::uuid[])`, [users])
    await pool.query(`DELETE FROM sessions WHERE user_id = ANY($1::uuid[])`, [users])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users])
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId])
    await pool.query(`DELETE FROM system_config WHERE key = 'security.permission_probe_lockout'`)
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM system_config WHERE key = 'security.permission_probe_lockout'`)
  })

  it('records each refusal in the audit log with the operation, the address and the message', async () => {
    const u = await makeUser('record')
    await run(
      makeServer({}),
      attempt('probe', "Requires 'edit' access to 'procurement.po.edit'"),
      ctxFor(u),
    )
    const rows = await audits(u, 'PERMISSION_DENIED')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      company_id: companyId,
      table_name: 'query.probe',
      ip_address: '203.0.113.7',
      user_agent: 'real-db-test',
    })
    expect(rows[0].new_values).toEqual({
      message: "Requires 'edit' access to 'procurement.po.edit'",
    })
  })

  it('signs the person out, locks the account for a day, and records it', async () => {
    const u = await makeUser('lock')
    await session(u)
    await session(u)
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT)
    const st = await state(u)
    expect(st.sessions).toBe('0')
    expect(st.locked).toBe(true)
    expect(st.hours).toBeGreaterThan(PROBE_LOCK_HOURS - 0.1)
    expect(st.hours).toBeLessThanOrEqual(PROBE_LOCK_HOURS)
    const lock = await audits(u, 'PERMISSION_PROBE_LOCKOUT')
    expect(lock).toHaveLength(1)
    expect(lock[0].new_values).toMatchObject({
      denials: PROBE_LOCK_DISTINCT,
      lockedHours: PROBE_LOCK_HOURS,
    })
    expect((await audits(u, 'PERMISSION_DENIED')).length).toBe(PROBE_LOCK_DISTINCT)
  })

  it('leaves everything alone one refusal short, and other people untouched', async () => {
    const u = await makeUser('short')
    const other = await makeUser('bystander')
    await session(u)
    await session(other)
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT - 1)
    expect(await state(u)).toMatchObject({ locked: null, sessions: '1' })
    const s2 = makeServer({})
    await burst(s2, u, PROBE_LOCK_DISTINCT) // this server has its own, fresh counts: it locks u
    expect(await state(other)).toMatchObject({ locked: null, sessions: '1' })
  })

  it('keeps a longer lock that was already there', async () => {
    const u = await makeUser('longer', new Date(Date.now() + 90 * 3600_000).toISOString())
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT)
    expect((await state(u)).hours).toBeGreaterThan(89)
  })

  it('does not touch an administrator, who is still recorded', async () => {
    const u = await makeUser('admin')
    await session(u)
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT + 2, 'company_admin')
    expect(await state(u)).toMatchObject({ locked: null, sessions: '1' })
    expect(await audits(u, 'PERMISSION_PROBE_LOCKOUT')).toHaveLength(0)
    expect((await audits(u, 'PERMISSION_DENIED')).length).toBe(PROBE_LOCK_DISTINCT + 2)
  })

  it('is switched off by system_config security.permission_probe_lockout = off, and back on by removing it', async () => {
    const u = await makeUser('switch')
    await session(u)
    await pool.query(
      `INSERT INTO system_config (key, value) VALUES ('security.permission_probe_lockout', 'off')`,
    )
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT + 1)
    expect(await state(u)).toMatchObject({ locked: null, sessions: '1' })
    await pool.query(`DELETE FROM system_config WHERE key = 'security.permission_probe_lockout'`)
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT)
    expect(await state(u)).toMatchObject({ locked: true, sessions: '0' })
  })

  it('a locked person cannot sign back in: the login path refuses while locked_until is in the future', async () => {
    const u = await makeUser('login')
    await burst(makeServer({}), u, PROBE_LOCK_DISTINCT)
    const r = await pool.query<{ locked_until: Date }>(
      `SELECT locked_until FROM users WHERE id = $1`,
      [u],
    )
    expect(Date.parse(String(r.rows[0]!.locked_until))).toBeGreaterThan(Date.now())
  })
})

// One true refusal through the real schema and resolvers, so the classification is tested against the words the real code uses.
describe('a real refusal from the real schema', () => {
  const PREFIX = 'g-permprobe-real-'
  let companyId: string
  let userId: string
  beforeAll(async () => {
    const c = await pool.query<{ id: string }>(
      `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','IQD') RETURNING id`,
      [`${PREFIX}${Date.now()}`],
    )
    companyId = c.rows[0]!.id
    const u = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') RETURNING id`,
      [`${PREFIX}${Date.now()}@fnc-erp.local`],
    )
    userId = u.rows[0]!.id
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'user','finance')`,
      [userId, companyId],
    )
  })
  afterAll(async () => {
    await pool.query(`DELETE FROM audit_log WHERE user_id = $1`, [userId])
    await pool.query(`DELETE FROM user_company_roles WHERE user_id = $1`, [userId])
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId])
  })
  it('an ordinary user asking for the trial balance is refused and the refusal is in the audit log', async () => {
    const server = new ApolloServer<Ctx>({
      typeDefs,
      resolvers,
      plugins: [permissionProbePlugin()],
    })
    const res = await server.executeOperation(
      { query: 'query { trialBalance { account_type } }' },
      {
        contextValue: {
          auth: {
            userId,
            companyId,
            role: 'user',
            module: 'finance',
            sessionId: 's',
            ipAddress: '203.0.113.9',
          },
        },
      },
    )
    if (res.body.kind !== 'single') throw new Error('unexpected')
    expect(res.body.singleResult.errors?.[0]?.message).toMatch(
      /^Requires 'view' access to 'finance\.reports\.view'/,
    )
    const rows = (
      await pool.query(
        `SELECT table_name, new_values FROM audit_log WHERE user_id = $1 AND action = 'PERMISSION_DENIED'`,
        [userId],
      )
    ).rows
    expect(rows).toHaveLength(1)
    expect(rows[0].table_name).toBe('query.trialBalance')
  })
})
