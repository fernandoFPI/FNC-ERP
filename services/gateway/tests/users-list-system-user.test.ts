// The built-in System user (migration 362, playbook #200) is the creator of journals made by a job with nobody behind it. It is not a
// person an administrator manages, so the admin user list and its total leave it out. Real Postgres through the real resolver.
import { describe, it, expect } from 'vitest'
import { pool, SYSTEM_USER_ID } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'

interface UsersPage {
  items: { id: string; email: string }[]
  total: number
}
const listUsers = resolvers.Query.users as unknown as (parent: unknown, args: Record<string, unknown>, ctx: unknown) => Promise<UsersPage>
const ctx = { auth: { companyId: 'f0000000-0000-0000-0000-000000000009', userId: SYSTEM_USER_ID, role: 'system_admin', module: 'all', sessionId: 'sys-test' } }

describe('the admin user list and the System user', () => {
  it('the System user exists (migration 362)', async () => {
    const r = await pool.query(`SELECT 1 FROM users WHERE id=$1`, [SYSTEM_USER_ID])
    expect(r.rows).toHaveLength(1)
  })

  it('is not in the list, even when searched for by its email', async () => {
    const res = await listUsers(null, { search: 'system@fnc-erp.internal', limit: 50 }, ctx)
    expect(res.items.map((u) => u.id)).not.toContain(SYSTEM_USER_ID)
    expect(res.items).toHaveLength(0)
  })

  it('is not in an unfiltered list of every user, and the total counts people only', async () => {
    const people = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM users WHERE id <> $1`, [SYSTEM_USER_ID])
    const res = await listUsers(null, { limit: 100000 }, ctx)
    expect(res.items.map((u) => u.id)).not.toContain(SYSTEM_USER_ID)
    expect(res.total).toBe(Number(people.rows[0]!.n))
  })
})
