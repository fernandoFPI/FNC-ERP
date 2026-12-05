// One vendor, one record (playbook #154).
//
// A child purchase order is made per vendor RECORD, so two active vendors with the same name split one supplier's purchases
// into several purchase orders (AW-REQ-2026-0132: three "asnkar" records, three POs). Creating or renaming a vendor now
// refuses a name an ACTIVE vendor of the same company already has. Asserted through the real ApolloServer({ typeDefs,
// resolvers }) against real Postgres, in throwaway companies.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { vendorNameTakenMessage } from '../src/lib/vendorName.js'

const PREFIX = 'G-VNDNAME-TEST-'

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

let companyA: string
let companyB: string
let ctxA: TestCtx
let ctxB: TestCtx

async function run(
  ctx: TestCtx,
  query: string,
  variables?: Record<string, unknown>,
): Promise<{ data?: Record<string, any> | null; errors?: readonly { message: string }[] }> {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
  if (res.body.kind !== 'single') throw new Error('unexpected incremental GraphQL response')
  return res.body.singleResult as never
}

const CREATE = `mutation C($input: VendorInput!) { createVendor(input: $input) { id name } }`
const UPDATE = `mutation U($id: ID!, $input: VendorInput!) { updateVendor(id: $id, input: $input) { id name city } }`

const create = (ctx: TestCtx, name: string) => run(ctx, CREATE, { input: { name } })
const update = (ctx: TestCtx, id: string, input: Record<string, unknown>) =>
  run(ctx, UPDATE, { id, input })

async function countNamed(companyId: string, nameLike: string): Promise<number> {
  const r = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM vendors WHERE company_id=$1 AND lower(name) LIKE lower($2)`,
    [companyId, nameLike],
  )
  return Number(r.rows[0]!.n)
}

/** A vendor made straight in the table: what exists on production today, which the new rule never allowed. */
async function plant(companyId: string, name: string, active = true): Promise<string> {
  return (
    await pool.query<{ id: string }>(
      `INSERT INTO vendors (company_id, name, is_active) VALUES ($1,$2,$3) RETURNING id`,
      [companyId, name, active],
    )
  ).rows[0]!.id
}

beforeAll(async () => {
  await server.start()
  const mk = async (tag: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`,
        [`${PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`],
      )
    ).rows[0]!.id
  companyA = await mk('A')
  companyB = await mk('B')
  const auth = (companyId: string, sessionId: string): TestCtx => ({
    auth: {
      companyId,
      userId: '00000000-0000-0000-0000-000000000000',
      role: 'system_admin',
      module: 'all',
      sessionId,
    },
  })
  ctxA = auth(companyA, 'vndname-a')
  ctxB = auth(companyB, 'vndname-b')
})

afterAll(async () => {
  for (const c of [companyA, companyB].filter(Boolean)) {
    await pool.query(`DELETE FROM vendors WHERE company_id=$1`, [c])
    await pool.query(`DELETE FROM companies WHERE id=$1`, [c])
  }
  await server.stop()
  await pool.end()
})

describe('createVendor', () => {
  it('refuses a name an active vendor of the company already has, with a message that names it', async () => {
    const first = await create(ctxA, 'asnkar')
    expect(first.errors).toBeUndefined()
    const dup = await create(ctxA, 'asnkar')
    expect(dup.errors?.[0]?.message).toBe(vendorNameTakenMessage('asnkar'))
    expect(dup.errors?.[0]?.message).toMatch(/^A vendor named "asnkar" already exists\./)
    expect(await countNamed(companyA, 'asnkar')).toBe(1)
  })

  it('compares the way a person reads: capitals and extra spaces do not make a different supplier', async () => {
    expect((await create(ctxA, 'Al Rasheed Hardware')).errors).toBeUndefined()
    for (const variant of ['al rasheed hardware', '  AL   RASHEED  hardware ', 'Al\tRasheed Hardware']) {
      const r = await create(ctxA, variant)
      expect(r.errors?.[0]?.message).toBe(vendorNameTakenMessage('Al Rasheed Hardware'))
    }
    expect(await countNamed(companyA, '%rasheed%')).toBe(1)
  })

  it('compares Arabic names too', async () => {
    expect((await create(ctxA, 'محمد الجعاري')).errors).toBeUndefined()
    const r = await create(ctxA, ' محمد  الجعاري ')
    expect(r.errors?.[0]?.message).toBe(vendorNameTakenMessage('محمد الجعاري'))
  })

  it('a different name is fine, and so is a name that only contains another one', async () => {
    expect((await create(ctxA, 'Beta Co')).errors).toBeUndefined()
    expect((await create(ctxA, 'Beta Co Trading')).errors).toBeUndefined()
    expect((await create(ctxA, 'Beta')).errors).toBeUndefined()
  })

  it('another company may have a vendor of the same name', async () => {
    expect((await create(ctxA, 'Shared Name Ltd')).errors).toBeUndefined()
    const other = await create(ctxB, 'Shared Name Ltd')
    expect(other.errors).toBeUndefined()
  })

  it('a deactivated vendor of that name does not block setting the supplier up again', async () => {
    await plant(companyA, 'Retired Co', false)
    const r = await create(ctxA, 'Retired Co')
    expect(r.errors).toBeUndefined()
  })

  it('the Cash Purchase vendor counts like any other', async () => {
    const ensured = await run(ctxA, `mutation { ensureCashPurchaseVendor { id name } }`)
    expect(ensured.errors).toBeUndefined()
    const r = await create(ctxA, 'cash purchase')
    expect(r.errors?.[0]?.message).toBe(vendorNameTakenMessage('Cash Purchase'))
  })
})

describe('updateVendor', () => {
  it('refuses renaming a vendor to the name of another active vendor, and changes nothing', async () => {
    const a = await create(ctxA, 'Rename Source')
    await create(ctxA, 'Rename Target')
    const id = a.data!.createVendor.id as string
    const r = await update(ctxA, id, { name: 'rename   TARGET', city: 'Erbil' })
    expect(r.errors?.[0]?.message).toBe(vendorNameTakenMessage('Rename Target'))
    const row = await pool.query<{ name: string; city: string | null }>(
      `SELECT name, city FROM vendors WHERE id=$1`,
      [id],
    )
    expect(row.rows[0]).toEqual({ name: 'Rename Source', city: null })
  })

  it('renaming to a free name works', async () => {
    const a = await create(ctxA, 'Old Name Co')
    const r = await update(ctxA, a.data!.createVendor.id, { name: 'New Name Co' })
    expect(r.errors).toBeUndefined()
    expect(r.data!.updateVendor.name).toBe('New Name Co')
  })

  it('saving a vendor with its own name unchanged works (the form always sends the name), even in different capitals', async () => {
    const a = await create(ctxA, 'Same Name Edit')
    const r1 = await update(ctxA, a.data!.createVendor.id, { name: 'Same Name Edit', city: 'Basra' })
    expect(r1.errors).toBeUndefined()
    expect(r1.data!.updateVendor.city).toBe('Basra')
    const r2 = await update(ctxA, a.data!.createVendor.id, { name: 'SAME NAME EDIT', city: 'Mosul' })
    expect(r2.errors).toBeUndefined()
  })

  it('a vendor that ALREADY shares its name with another can still be edited, so existing duplicates are not locked out', async () => {
    const d1 = await plant(companyA, 'Legacy Dup Co')
    await plant(companyA, 'Legacy Dup Co')
    const r = await update(ctxA, d1, { name: 'Legacy Dup Co', city: 'Dohuk' })
    expect(r.errors).toBeUndefined()
    expect(r.data!.updateVendor.city).toBe('Dohuk')
  })

  it('renaming into the name of a deactivated vendor is allowed', async () => {
    await plant(companyA, 'Inactive Target', false)
    const a = await create(ctxA, 'Wants Inactive Name')
    const r = await update(ctxA, a.data!.createVendor.id, { name: 'Inactive Target' })
    expect(r.errors).toBeUndefined()
  })

  it('does not see another company\'s vendors', async () => {
    await create(ctxB, 'Only In B')
    const a = await create(ctxA, 'Only In A')
    const r = await update(ctxA, a.data!.createVendor.id, { name: 'Only In B' })
    expect(r.errors).toBeUndefined()
  })
})
