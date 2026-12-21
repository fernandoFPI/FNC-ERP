// Clients (migration 358, playbook #189): one shared list for the group, with contacts, picked on the project form.
// Real Postgres through the real ApolloServer schema, the selection sets the web sends.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { deriveInvoiceHeaderDefaults } from '../src/lib/invoiceHeader.js'
import { normalizeClientInput, normalizeContactInput } from '../src/lib/clients.js'

const PREFIX = 'GCLT '
const EMAIL_PREFIX = 'g-clients-test-'

type Who = 'admin' | 'editor' | 'viewer' | 'outsider' | 'creator' | 'otherAdmin'
const WHO: Who[] = ['admin', 'editor', 'viewer', 'outsider', 'creator', 'otherAdmin']
const userIds = {} as Record<Who, string>
let companyA: string
let companyB: string
let projectA: string
let projectB: string
const addedSequences: string[] = []

type Ctx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<Ctx>({ typeDefs, resolvers })
const ctxFor = (who: Who): Ctx => ({
  auth: {
    companyId: who === 'otherAdmin' ? companyB : companyA,
    userId: userIds[who],
    role: who === 'admin' || who === 'otherAdmin' ? 'system_admin' : 'user',
    module: 'all',
    sessionId: 'clients-test',
  },
})

const CLIENT = `id name legalName taxId address city countryCode phone email notes isActive projectCount contactCount contacts { id clientId name role email phone isActive }`
const LIST = `query($includeInactive: Boolean, $search: String) { clients(includeInactive: $includeInactive, search: $search) { ${CLIENT} } }`
const ONE = `query($id: ID!) { client(id: $id) { ${CLIENT} } }`
const CREATE = `mutation($input: ClientInput!) { createClient(input: $input) { ${CLIENT} } }`
const UPDATE = `mutation($id: ID!, $input: ClientInput!) { updateClient(id: $id, input: $input) { ${CLIENT} } }`
const ADD_CONTACT = `mutation($clientId: ID!, $input: ClientContactInput!) { createClientContact(clientId: $clientId, input: $input) { id clientId name role email phone isActive } }`
const SET_CONTACT = `mutation($id: ID!, $input: ClientContactInput!) { updateClientContact(id: $id, input: $input) { id clientId name role email phone isActive } }`
const PFIELDS = `id clientId clientContactId`
const RFQ = `mutation($input: ProjectCreateInput!) { createRFQ(input: $input) { ${PFIELDS} } }`
const UPDATE_PROJECT = `mutation($id: ID!, $input: ProjectUpdateInput!) { updateProject(id: $id, input: $input) { ${PFIELDS} } }`

interface Contact { id: string; clientId: string; name: string; role: string | null; email: string | null; phone: string | null; isActive: boolean }
interface C {
  id: string; name: string; legalName: string | null; taxId: string | null; address: string | null; city: string | null
  countryCode: string | null; phone: string | null; email: string | null; notes: string | null; isActive: boolean
  projectCount: number; contactCount: number; contacts: Contact[]
}

async function gql<T>(who: Who, query: string, variables: Record<string, unknown> = {}) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor(who) })
  if (res.body.kind !== 'single') throw new Error('unexpected response kind')
  const { data, errors } = res.body.singleResult
  return { data: data as T | null | undefined, error: errors?.map((e) => e.message).join('; ') }
}
const create = (who: Who, input: Record<string, unknown>) => gql<{ createClient: C }>(who, CREATE, { input })
async function make(name: string, extra: Record<string, unknown> = {}, who: Who = 'admin'): Promise<C> {
  const r = await create(who, { name: `${PREFIX}${name}`, ...extra })
  expect(r.error).toBeUndefined()
  return r.data!.createClient
}
async function contact(clientId: string, name: string, extra: Record<string, unknown> = {}): Promise<Contact> {
  const r = await gql<{ createClientContact: Contact }>('admin', ADD_CONTACT, { clientId, input: { name, ...extra } })
  expect(r.error).toBeUndefined()
  return r.data!.createClientContact
}
const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id
async function projectRow(id: string) {
  const r = await pool.query(`SELECT client_id, client_contact_id, client_name, client_contact FROM projects WHERE id=$1`, [id])
  return r.rows[0] as { client_id: string | null; client_contact_id: string | null; client_name: string | null; client_contact: string | null }
}

async function grant(who: Who, keys: { key: string; level: 'view' | 'edit' }[]): Promise<void> {
  for (const { key, level } of keys) {
    await pool.query(
      `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
      [userIds[who], companyA, key, level],
    )
  }
  await invalidatePermissionCache(userIds[who], companyA)
}
const CLIENTS_VIEW = { key: 'projects.clients.view', level: 'view' } as const
const CLIENTS_EDIT = { key: 'projects.clients.edit', level: 'edit' } as const
const BID_EDIT = { key: 'projects.bidding.edit', level: 'edit' } as const
const PROJECT_EDIT = { key: 'projects.edit', level: 'edit' } as const

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM audit_log WHERE table_name='clients' AND record_id IN (SELECT id FROM clients WHERE name LIKE $1)`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'GCLT-%')`)
  await pool.query(`DELETE FROM project_contracts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'GCLT-%')`)
  await pool.query(`DELETE FROM projects WHERE name LIKE $1 OR code LIKE 'GCLT-%'`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM clients WHERE name LIKE $1`, [`${PREFIX}%`])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
}

beforeAll(async () => {
  await server.start()
  await cleanup()
  const mkCompany = async (tag: string) =>
    one(`INSERT INTO companies (name, legal_name, country_code, currency_code) VALUES ($1,$1,'IQ','USD') RETURNING id`, [
      `${PREFIX}${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ])
  companyA = await mkCompany('A')
  companyB = await mkCompany('B')
  for (const who of WHO) {
    const id = await one(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = id
    await pool.query(
      `INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,'projects') ON CONFLICT DO NOTHING`,
      [id, who === 'otherAdmin' ? companyB : companyA, who === 'admin' || who === 'otherAdmin' ? 'system_admin' : 'user'],
    )
  }
  for (const company of [companyA, companyB]) {
    for (const [docType, prefix] of [['project', 'PRJ'], ['rfq', 'RFQ']] as const) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO document_sequences (company_id, doc_type, prefix) VALUES ($1,$2,$3) ON CONFLICT (company_id, doc_type) DO NOTHING RETURNING id`,
        [company, docType, prefix],
      )
      if (r.rows[0]) addedSequences.push(r.rows[0].id)
    }
  }
  projectA = await one(
    `INSERT INTO projects (company_id, code, name, status, created_by, client_name, client_contact) VALUES ($1,'GCLT-A',$2,'ongoing',$3,'Typed Name','Typed Contact') RETURNING id`,
    [companyA, `${PREFIX}project A`, userIds.admin],
  )
  projectB = await one(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,'GCLT-B',$2,'ongoing',$3) RETURNING id`,
    [companyB, `${PREFIX}project B`, userIds.otherAdmin],
  )
  await grant('editor', [CLIENTS_VIEW, CLIENTS_EDIT])
  await grant('viewer', [CLIENTS_VIEW])
  await grant('creator', [BID_EDIT, PROJECT_EDIT]) // may create and edit projects, but holds no Clients permission
})

beforeEach(async () => {
  await pool.query(`DELETE FROM projects WHERE company_id = $1 AND code NOT LIKE 'GCLT-%' AND name LIKE $2`, [companyA, `${PREFIX}%`])
  await pool.query(`UPDATE projects SET client_id=NULL, client_contact_id=NULL, client_name='Typed Name', client_contact='Typed Contact' WHERE id=$1`, [projectA])
  await pool.query(`UPDATE projects SET client_id=NULL, client_contact_id=NULL WHERE id=$1`, [projectB])
  await pool.query(`DELETE FROM clients WHERE name LIKE $1`, [`${PREFIX}%`])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM document_sequences WHERE id = ANY($1::uuid[])`, [addedSequences])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM companies WHERE id = ANY($1::uuid[])`, [[companyA, companyB]])
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await server.stop()
  await pool.end()
})

describe('what a client and a contact may hold', () => {
  it('trims, empties to null, upper-cases the country and keeps what is given', () => {
    const { values } = normalizeClientInput({ name: '  Total  Energies ', legalName: '', countryCode: 'iq', email: ' a@b.co ' }, true)
    expect(values).toEqual({ name: 'Total Energies', legal_name: null, country_code: 'IQ', email: 'a@b.co' })
  })

  it('needs a name on create, and refuses to blank it on update', () => {
    expect(() => normalizeClientInput({}, true)).toThrow('The name is required')
    expect(() => normalizeClientInput({ name: '   ' }, true)).toThrow('The name is required')
    expect(() => normalizeClientInput({ name: '' }, false)).toThrow('The name is required')
    expect(normalizeClientInput({}, false).values).toEqual({})
  })

  it('refuses a bad email, a bad country code and a text that is too long, naming the limit', () => {
    expect(() => normalizeClientInput({ name: 'A', email: 'not-an-email' }, true)).toThrow('not a valid email')
    expect(() => normalizeClientInput({ name: 'A', countryCode: 'IRQ' }, true)).toThrow('limit is 2')
    expect(() => normalizeClientInput({ name: 'A', countryCode: '1Q' }, true)).toThrow('2-letter')
    expect(() => normalizeClientInput({ name: 'x'.repeat(256) }, true)).toThrow('256 characters, the limit is 255')
    expect(() => normalizeClientInput({ name: 'A', phone: 5 }, true)).toThrow('must be text')
    expect(() => normalizeClientInput({ name: 'A', isActive: 'yes' }, true)).toThrow('true or false')
  })

  it('counts characters as a person sees them (an Arabic name of 255 letters fits)', () => {
    expect(() => normalizeClientInput({ name: 'ع'.repeat(255) }, true)).not.toThrow()
    expect(() => normalizeClientInput({ name: 'ع'.repeat(256) }, true)).toThrow('limit is 255')
    // An emoji is two code units but one character to a person: 255 of them fit, 256 do not.
    expect(() => normalizeClientInput({ name: '😀'.repeat(255) }, true)).not.toThrow()
    expect(() => normalizeClientInput({ name: '😀'.repeat(256) }, true)).toThrow('limit is 255')
  })

  it('a contact needs a name and may carry a role, email and phone', () => {
    expect(normalizeContactInput({ name: ' Farah ', role: ' Buyer ', phone: '' }, true).values).toEqual({ name: 'Farah', role: 'Buyer', phone: null })
    expect(() => normalizeContactInput({ role: 'x' }, true)).toThrow('The contact name is required')
    expect(() => normalizeContactInput({ name: 'A', email: 'x' }, true)).toThrow('not a valid email')
  })
})

describe('creating and reading clients', () => {
  it('creates a client with its details and reads it back', async () => {
    const c = await make('Total', { legalName: 'Total EP Iraq', taxId: 'T-1', address: 'Gulan St', city: 'Erbil', countryCode: 'iq', phone: '+964 750', email: 'ops@total.example', notes: 'Main client' })
    expect(c).toMatchObject({ name: `${PREFIX}Total`, legalName: 'Total EP Iraq', taxId: 'T-1', address: 'Gulan St', city: 'Erbil', countryCode: 'IQ', phone: '+964 750', email: 'ops@total.example', notes: 'Main client', isActive: true, projectCount: 0, contactCount: 0, contacts: [] })
    const r = await gql<{ client: C }>('admin', ONE, { id: c.id })
    expect(r.data!.client).toMatchObject({ id: c.id, name: `${PREFIX}Total` })
  })

  it('records who set it up and which company, and writes an audit row', async () => {
    const c = await make('Audited')
    const row = await pool.query(`SELECT created_by, created_by_company_id FROM clients WHERE id=$1`, [c.id])
    expect(row.rows[0]).toEqual({ created_by: userIds.admin, created_by_company_id: companyA })
    const audit = await pool.query(`SELECT action FROM audit_log WHERE table_name='clients' AND record_id=$1`, [c.id])
    expect(audit.rows.map((x: { action: string }) => x.action)).toEqual(['create_client'])
  })

  it('refuses a missing name and a bad value, and stores nothing', async () => {
    expect((await create('admin', {})).error).toContain('The name is required')
    expect((await create('admin', { name: `${PREFIX}Bad`, email: 'nope' })).error).toContain('not a valid email')
    const n = await pool.query(`SELECT COUNT(*) AS n FROM clients WHERE name LIKE $1`, [`${PREFIX}%`])
    expect(Number(n.rows[0].n)).toBe(0)
  })

  it('a malformed or unknown id is "none", never a database error', async () => {
    expect((await gql<{ client: C | null }>('admin', ONE, { id: 'not-a-uuid' })).data!.client).toBeNull()
    expect((await gql<{ client: C | null }>('admin', ONE, { id: '00000000-0000-0000-0000-000000000099' })).data!.client).toBeNull()
  })
})

describe('one client per name', () => {
  it('refuses the same name in other capitals and spacing, naming the existing client', async () => {
    await make('Total Energies')
    for (const variant of [`${PREFIX}total energies`, `  ${PREFIX}TOTAL   ENERGIES `, `${PREFIX}Total\tEnergies`]) {
      const r = await create('admin', { name: variant })
      expect(r.error, variant).toContain(`A client named "${PREFIX}Total Energies" already exists`)
    }
    expect((await create('admin', { name: `${PREFIX}Total Energies Iraq` })).error).toBeUndefined()
  })

  it('a deactivated client does not hold its name', async () => {
    const a = await make('Old Co')
    await gql('admin', UPDATE, { id: a.id, input: { isActive: false } })
    expect((await create('admin', { name: `${PREFIX}old co` })).error).toBeUndefined()
  })

  it('switching a client back on is refused while another active client has its name', async () => {
    const a = await make('Back On')
    await gql('admin', UPDATE, { id: a.id, input: { isActive: false } })
    await make('back on')
    const r = await gql('admin', UPDATE, { id: a.id, input: { isActive: true } })
    expect(r.error).toContain('already exists')
    const row = await pool.query(`SELECT is_active FROM clients WHERE id=$1`, [a.id])
    expect(row.rows[0].is_active).toBe(false)
  })

  it('renaming onto another client name is refused, to its own name in other capitals is fine', async () => {
    const a = await make('Alpha')
    await make('Beta')
    expect((await gql('admin', UPDATE, { id: a.id, input: { name: `${PREFIX}BETA` } })).error).toContain('already exists')
    const ok = await gql<{ updateClient: C }>('admin', UPDATE, { id: a.id, input: { name: `${PREFIX}ALPHA` } })
    expect(ok.error).toBeUndefined()
    expect(ok.data!.updateClient.name).toBe(`${PREFIX}ALPHA`)
  })

  it('two people saving the same name at once leave one client, and the loser is told who has it', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => create('admin', { name: `${PREFIX}Race Co` })))
    expect(results.filter((r) => !r.error)).toHaveLength(1)
    for (const r of results.filter((x) => x.error)) expect(r.error).toContain('already exists')
    const n = await pool.query(`SELECT COUNT(*) AS n FROM clients WHERE name = $1`, [`${PREFIX}Race Co`])
    expect(Number(n.rows[0].n)).toBe(1)
  })

  it('the database itself refuses a second active client with the same name', async () => {
    await make('Index Co')
    await expect(pool.query(`INSERT INTO clients (name) VALUES ($1)`, [`${PREFIX}INDEX   co`])).rejects.toMatchObject({ code: '23505' })
  })
})

describe('updating a client', () => {
  it('changes only the fields given, clears one on an empty text, and refuses a call that changes nothing', async () => {
    const c = await make('Keep', { legalName: 'Keep Ltd', city: 'Erbil', phone: '1' })
    const u = await gql<{ updateClient: C }>('admin', UPDATE, { id: c.id, input: { city: 'Basra', phone: '' } })
    expect(u.error).toBeUndefined()
    expect(u.data!.updateClient).toMatchObject({ name: `${PREFIX}Keep`, legalName: 'Keep Ltd', city: 'Basra', phone: null })
    expect((await gql('admin', UPDATE, { id: c.id, input: {} })).error).toBe('Nothing to change')
    expect((await gql('admin', UPDATE, { id: c.id, input: { name: '  ' } })).error).toContain('The name is required')
    expect((await gql('admin', UPDATE, { id: '00000000-0000-0000-0000-000000000099', input: { city: 'x' } })).error).toBe('Client not found')
    expect((await gql('admin', UPDATE, { id: 'nope', input: { city: 'x' } })).error).toBe('Client not found')
  })

  it('writes an audit row with the old name', async () => {
    const c = await make('Audit Me')
    await gql('admin', UPDATE, { id: c.id, input: { city: 'Mosul' } })
    const audit = await pool.query(`SELECT action, old_values FROM audit_log WHERE table_name='clients' AND record_id=$1 ORDER BY created_at`, [c.id])
    expect(audit.rows.map((x: { action: string }) => x.action)).toEqual(['create_client', 'update_client'])
  })
})

describe('who may use the list', () => {
  it('reading needs projects.clients.view, writing needs projects.clients.edit, administrators pass', async () => {
    const c = await make('Perm Co')
    expect((await gql('viewer', LIST)).error).toBeUndefined()
    expect((await gql('editor', LIST)).error).toBeUndefined()
    expect((await gql('outsider', LIST)).error).toContain("Requires 'view' access to 'projects.clients.view'")
    expect((await gql('outsider', ONE, { id: c.id })).error).toContain("Requires 'view'")
    expect((await create('viewer', { name: `${PREFIX}Viewer Made` })).error).toContain("Requires 'edit' access to 'projects.clients.edit'")
    expect((await create('outsider', { name: `${PREFIX}Outsider Made` })).error).toContain("Requires 'edit'")
    expect((await gql('viewer', UPDATE, { id: c.id, input: { city: 'x' } })).error).toContain("Requires 'edit'")
    expect((await gql('viewer', ADD_CONTACT, { clientId: c.id, input: { name: 'x' } })).error).toContain("Requires 'edit'")
    expect((await create('editor', { name: `${PREFIX}Editor Made` })).error).toBeUndefined()
    const n = await pool.query(`SELECT COUNT(*) AS n FROM clients WHERE name IN ($1,$2)`, [`${PREFIX}Viewer Made`, `${PREFIX}Outsider Made`])
    expect(Number(n.rows[0].n)).toBe(0)
  })

  it('the list is shared: a client made in one company is read and edited from another', async () => {
    const c = await make('Shared Co')
    const fromB = await gql<{ clients: C[] }>('otherAdmin', LIST, { search: 'Shared Co' })
    expect(fromB.data!.clients.map((x) => x.id)).toEqual([c.id])
    const edited = await gql<{ updateClient: C }>('otherAdmin', UPDATE, { id: c.id, input: { city: 'Baghdad' } })
    expect(edited.data!.updateClient.city).toBe('Baghdad')
  })
})

describe('the list', () => {
  it('searches by name, legal name, city and contact, hides the inactive unless asked, and sorts by name', async () => {
    const a = await make('Zeta', { city: 'Mosul' })
    const b = await make('Alpha', { legalName: 'Beacon Holdings' })
    await contact(a.id, 'Layla Hassan')
    const off = await make('Dormant')
    await gql('admin', UPDATE, { id: off.id, input: { isActive: false } })
    const all = await gql<{ clients: C[] }>('admin', LIST, { search: PREFIX.trim() })
    expect(all.data!.clients.map((x) => x.name)).toEqual([`${PREFIX}Alpha`, `${PREFIX}Zeta`])
    const withOff = await gql<{ clients: C[] }>('admin', LIST, { includeInactive: true, search: PREFIX.trim() })
    expect(withOff.data!.clients).toHaveLength(3)
    const names = async (search: string) => (await gql<{ clients: C[] }>('admin', LIST, { search })).data!.clients.map((x) => x.id)
    expect(await names('mosul')).toEqual([a.id])
    expect(await names('beacon')).toEqual([b.id])
    expect(await names('layla')).toEqual([a.id])
    expect(await names('%')).toEqual([])
    expect(await names('_')).toEqual([])
  })

  it('counts projects of the CALLER company only, and active contacts', async () => {
    const c = await make('Counted')
    await contact(c.id, 'One')
    const two = await contact(c.id, 'Two')
    await gql('admin', SET_CONTACT, { id: two.id, input: { isActive: false } })
    await pool.query(`UPDATE projects SET client_id=$1 WHERE id=$2`, [c.id, projectA])
    await pool.query(`UPDATE projects SET client_id=$1 WHERE id=$2`, [c.id, projectB])
    await pool.query(`INSERT INTO projects (company_id, code, name, status, created_by, client_id) VALUES ($1,'GCLT-A2',$2,'ongoing',$3,$4)`, [companyA, `${PREFIX}second A`, userIds.admin, c.id])
    const fromA = (await gql<{ client: C }>('admin', ONE, { id: c.id })).data!.client
    const fromB = (await gql<{ client: C }>('otherAdmin', ONE, { id: c.id })).data!.client
    expect(fromA).toMatchObject({ projectCount: 2, contactCount: 1 })
    expect(fromB).toMatchObject({ projectCount: 1, contactCount: 1 })
    expect(fromA.contacts.map((x) => x.name)).toEqual(['One', 'Two'])
    expect(fromA.contacts.find((x) => x.name === 'Two')!.isActive).toBe(false)
  })
})

describe('contacts', () => {
  it('adds, edits and deactivates a contact of a client, and refuses bad input', async () => {
    const c = await make('With People')
    const k = await contact(c.id, ' Farah Kamil ', { role: 'Buyer', email: 'farah@x.example', phone: '1' })
    expect(k).toMatchObject({ clientId: c.id, name: 'Farah Kamil', role: 'Buyer', email: 'farah@x.example', phone: '1', isActive: true })
    const u = await gql<{ updateClientContact: Contact }>('admin', SET_CONTACT, { id: k.id, input: { phone: '2', role: '' } })
    expect(u.data!.updateClientContact).toMatchObject({ name: 'Farah Kamil', phone: '2', role: null })
    expect((await gql('admin', SET_CONTACT, { id: k.id, input: {} })).error).toBe('Nothing to change')
    expect((await gql('admin', SET_CONTACT, { id: k.id, input: { email: 'x' } })).error).toContain('not a valid email')
    expect((await gql('admin', SET_CONTACT, { id: k.id, input: { name: '' } })).error).toContain('required')
    expect((await gql('admin', ADD_CONTACT, { clientId: c.id, input: { role: 'x' } })).error).toContain('required')
    expect((await gql('admin', ADD_CONTACT, { clientId: '00000000-0000-0000-0000-000000000099', input: { name: 'x' } })).error).toBe('Client not found')
    expect((await gql('admin', ADD_CONTACT, { clientId: 'nope', input: { name: 'x' } })).error).toBe('Client not found')
    expect((await gql('admin', SET_CONTACT, { id: '00000000-0000-0000-0000-000000000099', input: { name: 'x' } })).error).toBe('Contact not found')
  })

  it('the same name may be a contact of two clients', async () => {
    const a = await make('Co One')
    const b = await make('Co Two')
    await contact(a.id, 'Same Person')
    await contact(b.id, 'Same Person')
  })
})

describe('linking a project when it is created', () => {
  let client: C
  let farah: Contact
  beforeEach(async () => {
    client = await make('Total Link', { legalName: 'Total Legal' })
    farah = await contact(client.id, 'Farah Kamil')
  })
  const rfq = (who: Who, input: Record<string, unknown>) =>
    gql<{ createRFQ: { id: string; clientId: string | null; clientContactId: string | null } }>(who, RFQ, { input: { name: `${PREFIX}new ${Math.random().toString(36).slice(2, 7)}`, ...input } })

  it('fills the saved client name and contact from the client, ignoring what was typed', async () => {
    const r = await rfq('admin', { clientId: client.id, clientContactId: farah.id, clientName: 'Something Else', clientContact: 'Someone Else' })
    expect(r.error).toBeUndefined()
    expect(r.data!.createRFQ).toMatchObject({ clientId: client.id, clientContactId: farah.id })
    expect(await projectRow(r.data!.createRFQ.id)).toEqual({ client_id: client.id, client_contact_id: farah.id, client_name: `${PREFIX}Total Link`, client_contact: 'Farah Kamil' })
  })

  it('a client with no contact chosen saves the name and an empty contact', async () => {
    const r = await rfq('admin', { clientId: client.id, clientContact: 'typed' })
    expect(await projectRow(r.data!.createRFQ.id)).toEqual({ client_id: client.id, client_contact_id: null, client_name: `${PREFIX}Total Link`, client_contact: null })
  })

  it('without a client it is the typed text as before, unlinked', async () => {
    const r = await rfq('admin', { clientName: 'Typed Co', clientContact: 'Typed Person' })
    expect(await projectRow(r.data!.createRFQ.id)).toEqual({ client_id: null, client_contact_id: null, client_name: 'Typed Co', client_contact: 'Typed Person' })
  })

  it('refuses an unknown client, a contact of another client and a deactivated client or contact, creating nothing', async () => {
    const other = await make('Other Link')
    const stranger = await contact(other.id, 'Stranger')
    const before = Number((await pool.query(`SELECT COUNT(*) AS n FROM projects WHERE company_id=$1`, [companyA])).rows[0].n)
    expect((await rfq('admin', { clientId: '00000000-0000-0000-0000-000000000099' })).error).toBe('Client not found')
    expect((await rfq('admin', { clientId: 'nope' })).error).toBe('Client not found')
    expect((await rfq('admin', { clientId: client.id, clientContactId: stranger.id })).error).toBe('Contact not found for this client')
    expect((await rfq('admin', { clientContactId: farah.id })).error).toBe('Choose a client first, then its contact')
    await gql('admin', SET_CONTACT, { id: farah.id, input: { isActive: false } })
    expect((await rfq('admin', { clientId: client.id, clientContactId: farah.id })).error).toContain('is deactivated')
    await gql('admin', UPDATE, { id: client.id, input: { isActive: false } })
    expect((await rfq('admin', { clientId: client.id })).error).toContain('is deactivated')
    const after = Number((await pool.query(`SELECT COUNT(*) AS n FROM projects WHERE company_id=$1`, [companyA])).rows[0].n)
    expect(after).toBe(before)
  })

  it('needs the right to see the Clients list, although the person may create projects', async () => {
    const r = await rfq('creator', { clientId: client.id })
    expect(r.error).toContain("Requires 'view' access to 'projects.clients.view'")
    const typed = await rfq('creator', { clientName: 'Typed By Creator' })
    expect(typed.error).toBeUndefined()
  })
})

describe('linking and unlinking an existing project', () => {
  let client: C
  let other: C
  let farah: Contact
  let noof: Contact
  beforeEach(async () => {
    client = await make('Edit Link')
    other = await make('Other Edit')
    farah = await contact(client.id, 'Farah')
    noof = await contact(client.id, 'Noof')
  })
  const edit = (who: Who, input: Record<string, unknown>, id = projectA) =>
    gql<{ updateProject: { clientId: string | null; clientContactId: string | null } }>(who, UPDATE_PROJECT, { id, input })

  it('linking an unlinked project replaces its typed name and contact with the client and the contact', async () => {
    const r = await edit('admin', { clientId: client.id, clientContactId: farah.id })
    expect(r.data!.updateProject).toMatchObject({ clientId: client.id, clientContactId: farah.id })
    expect(await projectRow(projectA)).toEqual({ client_id: client.id, client_contact_id: farah.id, client_name: `${PREFIX}Edit Link`, client_contact: 'Farah' })
  })

  it('a call that does not mention the client leaves the link and the text alone', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await edit('admin', { description: 'just a description' })
    expect(await projectRow(projectA)).toEqual({ client_id: client.id, client_contact_id: farah.id, client_name: `${PREFIX}Edit Link`, client_contact: 'Farah' })
    await pool.query(`UPDATE projects SET client_id=NULL, client_contact_id=NULL, client_name='Typed Name', client_contact='Typed Contact' WHERE id=$1`, [projectA])
    await edit('admin', { description: 'again' })
    expect(await projectRow(projectA)).toEqual({ client_id: null, client_contact_id: null, client_name: 'Typed Name', client_contact: 'Typed Contact' })
  })

  it('changing only the contact keeps the client, and needs a contact of that client', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await edit('admin', { clientContactId: noof.id })
    expect(await projectRow(projectA)).toMatchObject({ client_id: client.id, client_contact_id: noof.id, client_contact: 'Noof' })
    const stranger = await contact(other.id, 'Stranger')
    expect((await edit('admin', { clientContactId: stranger.id })).error).toBe('Contact not found for this client')
    await edit('admin', { clientContactId: null })
    expect(await projectRow(projectA)).toMatchObject({ client_id: client.id, client_contact_id: null, client_contact: null })
    await pool.query(`UPDATE projects SET client_id=NULL WHERE id=$1`, [projectA])
    expect((await edit('admin', { clientContactId: farah.id })).error).toBe('Choose a client first, then its contact')
  })

  it('switching to another client takes the new name and drops the old contact', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await edit('admin', { clientId: other.id })
    expect(await projectRow(projectA)).toEqual({ client_id: other.id, client_contact_id: null, client_name: `${PREFIX}Other Edit`, client_contact: null })
  })

  it('unlinking (an explicit null) keeps the saved text', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    const r = await edit('admin', { clientId: null })
    expect(r.data!.updateProject).toMatchObject({ clientId: null, clientContactId: null })
    expect(await projectRow(projectA)).toEqual({ client_id: null, client_contact_id: null, client_name: `${PREFIX}Edit Link`, client_contact: 'Farah' })
  })

  it('an older form that types the name: a different name drops the link, the same name keeps it', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await edit('admin', { clientName: `  ${PREFIX}edit   LINK `, clientContact: 'farah' })
    expect(await projectRow(projectA)).toMatchObject({ client_id: client.id, client_contact_id: farah.id })
    await edit('admin', { clientName: 'A Different Client' })
    expect(await projectRow(projectA)).toEqual({ client_id: null, client_contact_id: null, client_name: 'A Different Client', client_contact: 'farah' })
  })

  it('a typed contact that is not the linked contact drops only the contact', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await edit('admin', { clientContact: 'Somebody New' })
    expect(await projectRow(projectA)).toEqual({ client_id: client.id, client_contact_id: null, client_name: `${PREFIX}Edit Link`, client_contact: 'Somebody New' })
  })

  it('a project already linked to a client that was deactivated since can still be saved, but nobody can newly pick it', async () => {
    await edit('admin', { clientId: client.id, clientContactId: farah.id })
    await gql('admin', UPDATE, { id: client.id, input: { isActive: false } })
    await gql('admin', SET_CONTACT, { id: farah.id, input: { isActive: false } })
    expect((await edit('admin', { clientId: client.id, clientContactId: farah.id })).error).toBeUndefined()
    expect((await edit('admin', { clientId: client.id, clientContactId: noof.id })).error).toBeUndefined()
    await edit('admin', { clientId: null })
    expect((await edit('admin', { clientId: client.id })).error).toContain('is deactivated')
  })

  it('linking needs the right to see the Clients list; a project may be edited without it', async () => {
    expect((await edit('creator', { clientId: client.id })).error).toContain("Requires 'view' access to 'projects.clients.view'")
    expect(await projectRow(projectA)).toMatchObject({ client_id: null })
    expect((await edit('creator', { description: 'fine' })).error).toBeUndefined()
  })

  it("another company's project cannot be linked, and is not touched", async () => {
    const r = await edit('admin', { clientId: client.id }, projectB)
    expect(r.error).toBe('Project not found')
    expect(await projectRow(projectB)).toMatchObject({ client_id: null })
  })

  it('records the change in the project activity', async () => {
    await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectA])
    await edit('admin', { clientId: client.id })
    // one line per field that changed, with old and new (playbook #194): the link and the saved name text
    const rows = await pool.query(`SELECT summary FROM project_activity_log WHERE project_id=$1 AND summary LIKE 'Updated client%'`, [projectA])
    const lines = rows.rows.map((r: { summary: string }) => r.summary)
    expect(lines.filter((l: string) => l.startsWith('Updated client: (empty) → '))).toHaveLength(1)
    expect(lines.filter((l: string) => l.startsWith('Updated client name: '))).toHaveLength(1)
  })
})

describe('Bill To on a new invoice', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    client_name: 'Contract Client', project_client_name: 'Typed Co', project_client_contact: 'Typed Person', project_location: 'Basra', ...over,
  })

  it('without a linked client it is built from the typed text, as before', () => {
    const h = deriveInvoiceHeaderDefaults(row())
    expect(h.billToAddress).toBe('Contract Client\nAttention: Typed Person')
    expect(h.deliverToAddress).toBe('Contract Client\nBasra')
  })

  it('with a linked client it carries the legal name, address, city, tax ID and the linked contact', () => {
    const h = deriveInvoiceHeaderDefaults(
      row({ linked_client_name: 'TotalEnergies', linked_client_legal_name: 'TotalEnergies EP Iraq', linked_client_address: 'Gulan Street', linked_client_city: 'Erbil', linked_client_tax_id: '100234', linked_contact_name: 'Farah Kamil' }),
    )
    expect(h.billToAddress).toBe('TotalEnergies EP Iraq\nGulan Street\nErbil\nTax ID: 100234\nAttention: Farah Kamil')
    expect(h.deliverToAddress).toBe('TotalEnergies\nBasra')
  })

  it('a linked client with few details prints only what it has, and falls back to the name and the typed contact', () => {
    const h = deriveInvoiceHeaderDefaults(row({ linked_client_name: 'DNO' }))
    expect(h.billToAddress).toBe('DNO\nAttention: Typed Person')
  })

  it('the lookup a new invoice and the prefill use joins the client; the read-time columns do not', async () => {
    const c = await make('Bill Co', { legalName: 'Bill Legal', address: 'Main Rd', taxId: 'TX-9' })
    const k = await contact(c.id, 'Sana')
    const contractId = await one(
      `INSERT INTO project_contracts (company_id, project_id, contract_number, contract_name, client_name, contract_value, currency_code, contract_date, created_by)
       VALUES ($1,$2,'GCLT-C1','Bill contract','Contract Client',1000,'USD',CURRENT_DATE,$3) RETURNING id`,
      [companyA, projectA, userIds.admin],
    )
    await pool.query(`UPDATE projects SET client_id=$1, client_contact_id=$2 WHERE id=$3`, [c.id, k.id, projectA])
    const r = await gql<{ projectInvoiceDefaults: { billToAddress: string | null } }>(
      'admin',
      `query($contractId: ID!) { projectInvoiceDefaults(contractId: $contractId) { billToAddress } }`,
      { contractId },
    )
    expect(r.error).toBeUndefined()
    expect(r.data!.projectInvoiceDefaults.billToAddress).toBe('Bill Legal\nMain Rd\nTax ID: TX-9\nAttention: Sana')
  })
})
