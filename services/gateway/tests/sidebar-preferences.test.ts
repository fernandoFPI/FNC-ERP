// Sidebar preferences (playbook #183, migration 357): a person's own pinned pages, hidden pages and sections, section order and view. A preference,
// never an access rule: it needs only a login and only ever touches the caller's own row. Real Postgres through the real resolvers (and one pass
// through the real schema); the pure rules first.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  MAX_SIDEBAR_ENTRIES,
  mergeSidebarPreferences,
  normaliseSidebarChange,
  sidebarPreferencesFromRow,
} from '../src/lib/sidebarPreferences.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL_PREFIX = 'sbpref-test-'

type Who = 'a' | 'b'
const userIds = {} as Record<Who, string>
const ctxFor = (who: Who) => ({ auth: { companyId: COMPANY_ID, userId: userIds[who], role: 'user', module: 'all', sessionId: 'sb-test' } }) as never

type R = Record<string, unknown>
const Q = resolvers.Query as unknown as Record<string, (...a: unknown[]) => Promise<R>>
const M = resolvers.Mutation as unknown as Record<string, (...a: unknown[]) => Promise<R>>
const get = (who: Who) => Q.mySidebarPreferences!(null, {}, ctxFor(who))
const set = (who: Who, input: R) => M.setMySidebarPreferences!(null, { input }, ctxFor(who))
const reset = (who: Who) => M.resetMySidebarPreferences!(null, {}, ctxFor(who))
const rowCount = async (who: Who) => (await pool.query(`SELECT 1 FROM user_sidebar_preferences WHERE user_id=$1`, [userIds[who]])).rows.length

beforeAll(async () => {
  for (const who of ['a', 'b'] as const) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await pool.query(`DELETE FROM user_sidebar_preferences WHERE user_id = ANY($1::uuid[])`, [Object.values(userIds)])
})

afterAll(async () => {
  await pool.query(`DELETE FROM user_sidebar_preferences WHERE user_id = ANY($1::uuid[])`, [Object.values(userIds)])
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('what a change may hold', () => {
  it('keeps the order, drops a repeat and trims', () => {
    const c = normaliseSidebarChange({ pinned: ['/finance/ar', ' /procurement/requisitions ', '/finance/ar'] })
    expect(c.pinned).toEqual(['/finance/ar', '/procurement/requisitions'])
  })

  it('leaves out what is not named, and an empty list is a real change', () => {
    expect(normaliseSidebarChange({})).toEqual({})
    expect(normaliseSidebarChange({ hidden: [] })).toEqual({ hidden: [] })
    expect(normaliseSidebarChange({ view: null })).toEqual({ view: null })
  })

  it('takes a page path or a whole section as a hidden entry', () => {
    expect(normaliseSidebarChange({ hidden: ['/inventory/lots', 'section:Inventory'] }).hidden).toEqual(['/inventory/lots', 'section:Inventory'])
    expect(() => normaliseSidebarChange({ hidden: ['Inventory'] })).toThrow(/not a page path or a section/)
    expect(() => normaliseSidebarChange({ hidden: ['section:'] })).toThrow(/not a page path or a section/)
  })

  it('refuses a pin that is not a page path, naming it', () => {
    for (const bad of ['finance/ar', 'https://evil.test', '/finance ar', '<script>', '', 'section:Finance']) {
      expect(() => normaliseSidebarChange({ pinned: [bad] }), bad).toThrow(/Pinned pages/)
    }
    expect(() => normaliseSidebarChange({ pinned: [5] })).toThrow(/must hold text/)
    expect(() => normaliseSidebarChange({ pinned: 'nope' })).toThrow(/must be a list/)
  })

  it('refuses too many entries, an entry that is too long and a section name that is not one', () => {
    expect(() => normaliseSidebarChange({ pinned: Array.from({ length: MAX_SIDEBAR_ENTRIES + 1 }, (_, i) => `/p/${i}`) })).toThrow(/the limit is 200/)
    expect(() => normaliseSidebarChange({ pinned: [`/${'a'.repeat(200)}`] })).toThrow(/not a page path/)
    expect(() => normaliseSidebarChange({ sectionOrder: ['Finance', '../x'] })).toThrow(/not a section name/)
    expect(normaliseSidebarChange({ sectionOrder: ['People', 'Finance', 'People'] }).sectionOrder).toEqual(['People', 'Finance'])
  })

  it('knows two views only, or none', () => {
    expect(normaliseSidebarChange({ view: 'pinned' }).view).toBe('pinned')
    expect(normaliseSidebarChange({ view: 'all' }).view).toBe('all')
    expect(() => normaliseSidebarChange({ view: 'compact' })).toThrow(/View must be one of pinned, all/)
    expect(() => normaliseSidebarChange({ view: 3 })).toThrow(/View must be one of/)
  })

  it('merges a change into what is saved: what it names replaces, the rest stays', () => {
    const cur = { pinned: ['/a'], hidden: ['/b'], sectionOrder: ['X'], view: 'pinned' as const }
    expect(mergeSidebarPreferences(cur, { hidden: [] })).toEqual({ pinned: ['/a'], hidden: [], sectionOrder: ['X'], view: 'pinned' })
    expect(mergeSidebarPreferences(cur, { view: null }).view).toBeNull()
    expect(mergeSidebarPreferences(cur, {}).view).toBe('pinned')
  })

  it('reads a hand-edited row without breaking: junk is dropped, a bad view is none', () => {
    const r = sidebarPreferencesFromRow({ pinned: ['/a', 5, null], hidden: 'oops', section_order: ['X'], view: 'weird' })
    expect(r).toEqual({ pinned: ['/a'], hidden: [], sectionOrder: ['X'], view: null })
    expect(sidebarPreferencesFromRow(undefined)).toEqual({ pinned: [], hidden: [], sectionOrder: [], view: null })
  })
})

describe('saving and reading a person\'s own arrangement', () => {
  it('starts with nothing: no pins, nothing hidden, the default order and view', async () => {
    expect(await get('a')).toEqual({ pinned: [], hidden: [], sectionOrder: [], view: null })
    expect(await rowCount('a')).toBe(0)
  })

  it('saves what is sent and gives it back', async () => {
    const out = await set('a', { pinned: ['/finance/ar', '/procurement/requisitions'], hidden: ['/inventory/lots'], sectionOrder: ['Procurement', 'Finance'], view: 'pinned' })
    expect(out).toEqual({ pinned: ['/finance/ar', '/procurement/requisitions'], hidden: ['/inventory/lots'], sectionOrder: ['Procurement', 'Finance'], view: 'pinned' })
    expect(await get('a')).toEqual(out)
  })

  it('changes only what a save names: pinning one more page keeps the hidden pages, the order and the view', async () => {
    await set('a', { pinned: ['/finance/ar'], hidden: ['/inventory/lots'], sectionOrder: ['Finance'], view: 'all' })
    const out = await set('a', { pinned: ['/finance/ar', '/projects'] })
    expect(out).toEqual({ pinned: ['/finance/ar', '/projects'], hidden: ['/inventory/lots'], sectionOrder: ['Finance'], view: 'all' })
  })

  it('goes back to the default view with null, and an empty list clears a list', async () => {
    await set('a', { pinned: ['/finance/ar'], view: 'pinned' })
    const out = await set('a', { view: null, pinned: [] })
    expect(out).toEqual({ pinned: [], hidden: expect.any(Array), sectionOrder: expect.any(Array), view: null })
  })

  it('refuses a bad value and writes nothing, leaving what was saved', async () => {
    await set('a', { pinned: ['/keep/me'] })
    await expect(set('a', { pinned: ['/ok', 'not-a-path'] })).rejects.toThrow(/Pinned pages/)
    await expect(set('a', { view: 'compact' })).rejects.toThrow(/View must be one of/)
    expect((await get('a')).pinned).toEqual(['/keep/me'])
  })

  it('keeps each person\'s arrangement apart', async () => {
    await set('a', { pinned: ['/only/for/a'] })
    expect((await get('b')).pinned).toEqual([])
    await set('b', { pinned: ['/only/for/b'] })
    expect((await get('a')).pinned).toEqual(['/only/for/a'])
    expect((await get('b')).pinned).toEqual(['/only/for/b'])
  })

  it('needs a login, for reading, saving and resetting', async () => {
    const none = { auth: null } as never
    await expect(Q.mySidebarPreferences!(null, {}, none)).rejects.toThrow(/Unauthorized/)
    await expect(M.setMySidebarPreferences!(null, { input: {} }, none)).rejects.toThrow(/Unauthorized/)
    await expect(M.resetMySidebarPreferences!(null, {}, none)).rejects.toThrow(/Unauthorized/)
  })

  it('needs no permission: a user with none can arrange their own sidebar', async () => {
    // the test users hold no permission at all, and the saves above succeeded
    expect(await rowCount('a')).toBe(1)
  })

  it('resets to the default by removing the row, and touches nobody else', async () => {
    await set('a', { pinned: ['/x'] })
    await set('b', { pinned: ['/y'] })
    expect(await reset('a')).toEqual({ pinned: [], hidden: [], sectionOrder: [], view: null })
    expect(await rowCount('a')).toBe(0)
    expect((await get('b')).pinned).toEqual(['/y'])
  })

  it('holds the database to the same two views and to lists', async () => {
    await set('a', { pinned: ['/x'] })
    await expect(pool.query(`UPDATE user_sidebar_preferences SET view='compact' WHERE user_id=$1`, [userIds.a])).rejects.toThrow(/view_check/)
    await expect(pool.query(`UPDATE user_sidebar_preferences SET pinned='{"a":1}'::jsonb WHERE user_id=$1`, [userIds.a])).rejects.toThrow(/lists_check/)
  })

  it('goes with the user: deleting a user removes their row', async () => {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') RETURNING id`,
      [`${EMAIL_PREFIX}gone@fnc-erp.local`],
    )
    await pool.query(`INSERT INTO user_sidebar_preferences (user_id, pinned) VALUES ($1, '["/x"]')`, [r.rows[0]!.id])
    await pool.query(`DELETE FROM users WHERE id=$1`, [r.rows[0]!.id])
    expect((await pool.query(`SELECT 1 FROM user_sidebar_preferences WHERE user_id=$1`, [r.rows[0]!.id])).rows).toHaveLength(0)
  })
})

describe('through the real schema', () => {
  it('answers the operations the page sends, and a partial input leaves the rest', async () => {
    const server = new ApolloServer({ typeDefs, resolvers })
    const run = async (query: string, variables?: R) => {
      const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor('a') as never })
      if (res.body.kind !== 'single') throw new Error('unexpected response')
      return res.body.singleResult
    }
    const fields = 'pinned hidden sectionOrder view'
    const saved = await run(`mutation($input: SidebarPreferencesInput!) { setMySidebarPreferences(input: $input) { ${fields} } }`, {
      input: { pinned: ['/finance/ar'], hidden: ['section:People'], view: 'pinned' },
    })
    expect(saved.errors).toBeUndefined()
    const partial = await run(`mutation($input: SidebarPreferencesInput!) { setMySidebarPreferences(input: $input) { ${fields} } }`, { input: { sectionOrder: ['People'] } })
    expect(partial.data).toEqual({ setMySidebarPreferences: { pinned: ['/finance/ar'], hidden: ['section:People'], sectionOrder: ['People'], view: 'pinned' } })
    const cleared = await run(`mutation($input: SidebarPreferencesInput!) { setMySidebarPreferences(input: $input) { view } }`, { input: { view: null } })
    expect(cleared.data).toEqual({ setMySidebarPreferences: { view: null } })
    const read = await run(`query { mySidebarPreferences { ${fields} } }`)
    expect(read.errors).toBeUndefined()
    const out = await run(`mutation { resetMySidebarPreferences { ${fields} } }`)
    expect(out.data).toEqual({ resetMySidebarPreferences: { pinned: [], hidden: [], sectionOrder: [], view: null } })
  })
})
