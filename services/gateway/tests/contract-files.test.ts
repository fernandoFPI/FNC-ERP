// Files on a project contract (playbook #193): several per contract (the signed contract, amendments, letters), attached
// by whoever holds Manage Contracts while the contract is draft or active, listed for whoever holds View Contracts, kept
// from a technical-only team member, and never reachable through the generic attach routes. Real Postgres through the real
// ApolloServer schema, with the selection sets the web sends.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { invalidatePermissionCache } from '@fnc-erp/permissions'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  CONTRACT_FILES_OPEN_STATUSES,
  checkContractFile,
  contractFileTitle,
  contractFilesLockedReason,
} from '../src/lib/contractFiles.js'

vi.mock('../src/lib/projectNotify.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/projectNotify.js')>()),
  notifyProjectEventGW: vi.fn(),
}))

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'contract-files-test-'
const CODE_PREFIX = 'CFILES-'
const FILE_PREFIX = 'cfiles/'

type Who = 'admin' | 'commercial' | 'technical' | 'viewer' | 'noGrant' | 'otherAdmin'
const WHO: Who[] = ['admin', 'commercial', 'technical', 'viewer', 'noGrant', 'otherAdmin']
const userIds = {} as Record<Who, string>
let projectId = ''
let otherProjectId = ''
const contract = {} as Record<'active' | 'draft' | 'completed' | 'cancelled' | 'second' | 'other', string>

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })
const ctxFor = (who: Who): TestCtx => ({
  auth: {
    companyId: who === 'otherAdmin' ? OTHER_COMPANY_ID : COMPANY_ID,
    userId: userIds[who],
    role: who === 'admin' || who === 'otherAdmin' ? 'system_admin' : 'user',
    module: 'all',
    sessionId: 'contract-files-test',
  },
})

const FIELDS = `id fileId filename mimeType sizeBytes title uploadedByName createdAt downloadUrl`
const LIST = `query($contractId: ID!) { contractFiles(contractId: $contractId) { ${FIELDS} } }`
const ATTACH = `mutation($contractId: ID!, $fileId: ID!, $title: String) { attachContractFile(contractId: $contractId, fileId: $fileId, title: $title) { ${FIELDS} } }`
const REMOVE = `mutation($id: ID!) { removeContractFile(id: $id) }`
const GENERIC_ATTACH = `mutation($fileId: ID!, $entityType: String!, $entityId: ID!, $label: String) { attachFile(fileId: $fileId, entityType: $entityType, entityId: $entityId, label: $label) { id } }`
const GENERIC_LIST = `query($entityType: String!, $entityId: ID!) { entityAttachments(entityType: $entityType, entityId: $entityId) { id } }`

interface CF {
  id: string
  fileId: string
  filename: string
  title: string
  sizeBytes: number
  uploadedByName: string | null
  downloadUrl: string | null
}

async function gql<T>(who: Who, query: string, variables: Record<string, unknown>) {
  const res = await server.executeOperation({ query, variables }, { contextValue: ctxFor(who) })
  if (res.body.kind !== 'single') throw new Error('unexpected response kind')
  const { data, errors } = res.body.singleResult
  return { data: data as T | null | undefined, error: errors?.map((e) => e.message).join('; ') }
}
const list = (who: Who, contractId: string) => gql<{ contractFiles: CF[] }>(who, LIST, { contractId })
const attach = (who: Who, contractId: string, fileId: string, title?: string | null) =>
  gql<{ attachContractFile: CF }>(who, ATTACH, { contractId, fileId, ...(title === undefined ? {} : { title }) })
const remove = (who: Who, id: string) => gql<{ removeContractFile: boolean }>(who, REMOVE, { id })

async function attachOk(who: Who, contractId: string, fileId: string, title?: string | null): Promise<CF> {
  const r = await attach(who, contractId, fileId, title)
  expect(r.error).toBeUndefined()
  return r.data!.attachContractFile
}

let seq = 0
async function makeFile(
  by: Who,
  over: { name?: string; size?: number; status?: string; category?: string; company?: string } = {},
): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,$4,'application/pdf',$5,$6,$7) RETURNING id`,
    [
      over.company ?? COMPANY_ID,
      userIds[by],
      `${FILE_PREFIX}${Date.now()}-${++seq}-${Math.random().toString(36).slice(2, 7)}`,
      over.name ?? `Signed contract ${seq}.pdf`,
      over.size ?? 120_000,
      over.category ?? 'attachment',
      over.status ?? 'uploaded',
    ],
  )
  return r.rows[0]!.id
}
const fileStatus = async (id: string) =>
  (await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [id])).rows[0]?.status
const attachmentRows = async (contractId: string) =>
  Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM document_attachments WHERE entity_type='project_contract' AND entity_id=$1`, [contractId])).rows[0]!.n)
const auditRows = async (contractId: string) =>
  Number((await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM audit_log WHERE table_name='project_contracts' AND record_id=$1`, [contractId])).rows[0]!.n)
const activity = async (like: string) =>
  (await pool.query<{ event_type: string; summary: string }>(`SELECT event_type, summary FROM project_activity_log WHERE project_id=$1 AND summary LIKE $2`, [projectId, like])).rows

const one = async (sql: string, params: unknown[]): Promise<string> => (await pool.query<{ id: string }>(sql, params)).rows[0]!.id

async function cleanup(): Promise<void> {
  await pool.query(`DELETE FROM document_attachments WHERE file_id IN (SELECT id FROM files WHERE file_key LIKE $1)`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM document_attachments WHERE entity_type='project_contract' AND entity_id IN (SELECT id FROM project_contracts WHERE contract_number LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM audit_log WHERE table_name='project_contracts' AND record_id IN (SELECT id FROM project_contracts WHERE contract_number LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_contracts WHERE contract_number LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM employees WHERE company_id=$1 AND first_name LIKE 'CFILES%'`, [COMPANY_ID])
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
const VIEW = [{ key: 'projects.view', level: 'view' }, { key: 'projects.contracts.view', level: 'view' }] as const
const EDIT = [...VIEW, { key: 'projects.contracts.edit', level: 'edit' }] as const

async function makeContract(project: string, company: string, no: string, status: string): Promise<string> {
  return one(
    `INSERT INTO project_contracts (company_id, project_id, contract_number, contract_name, client_name, contract_value, currency_code, contract_date, status, created_by)
     VALUES ($1,$2,$3,'Test contract','Test client',1000,'USD',CURRENT_DATE,$4,$5) RETURNING id`,
    [company, project, `${CODE_PREFIX}${no}`, status, userIds.admin],
  )
}
async function makeMember(who: Who, type: 'commercial' | 'technical'): Promise<void> {
  const emp = await one(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date) VALUES ($1,$2,$3,'Member',CURRENT_DATE) RETURNING id`,
    [COMPANY_ID, userIds[who], `CFILES-${who}`],
  )
  await pool.query(`INSERT INTO project_members (project_id, employee_id, member_type, is_active) VALUES ($1,$2,$3,true)`, [projectId, emp, type])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'test-hash-not-used',$2,'Tester')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, first_name = EXCLUDED.first_name RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`, `CF${who}`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  projectId = await one(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Contract files test','approved',$3) RETURNING id`,
    [COMPANY_ID, `${CODE_PREFIX}P`, userIds.admin],
  )
  otherProjectId = await one(
    `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Contract files other company','approved',$3) RETURNING id`,
    [OTHER_COMPANY_ID, `${CODE_PREFIX}Q`, userIds.admin],
  )
  contract.active = await makeContract(projectId, COMPANY_ID, 'A', 'active')
  contract.draft = await makeContract(projectId, COMPANY_ID, 'D', 'draft')
  contract.completed = await makeContract(projectId, COMPANY_ID, 'C', 'completed')
  contract.cancelled = await makeContract(projectId, COMPANY_ID, 'X', 'cancelled')
  contract.second = await makeContract(projectId, COMPANY_ID, 'S', 'active')
  contract.other = await makeContract(otherProjectId, OTHER_COMPANY_ID, 'O', 'active')
  await makeMember('commercial', 'commercial')
  await makeMember('technical', 'technical')
  await makeMember('viewer', 'commercial')
  await makeMember('noGrant', 'commercial')
  await grant('commercial', EDIT)
  // the technical member holds the SAME global grants: only the commercial-files rule keeps the contract from them
  await grant('technical', EDIT)
  await grant('viewer', VIEW)
  // noGrant holds nothing
})

beforeEach(async () => {
  await pool.query(`DELETE FROM document_attachments WHERE entity_type='project_contract' AND entity_id IN (SELECT id FROM project_contracts WHERE contract_number LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM project_activity_log WHERE project_id=$1`, [projectId])
  await pool.query(`DELETE FROM audit_log WHERE table_name='project_contracts' AND record_id IN (SELECT id FROM project_contracts WHERE contract_number LIKE $1)`, [`${CODE_PREFIX}%`])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the rules alone', () => {
  it('a draft or active contract takes files; every other status is closed, with a reason', () => {
    expect(contractFilesLockedReason('draft')).toBeNull()
    expect(contractFilesLockedReason('active')).toBeNull()
    expect(contractFilesLockedReason('completed')).toContain('completed')
    expect(contractFilesLockedReason('cancelled')).toContain('cancelled')
    expect(contractFilesLockedReason('something_new')).toContain('closed')
  })

  it('every status the contracts table allows is classified: open ones are listed, the rest are closed by default', async () => {
    const r = await pool.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='project_contracts'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%draft%'`,
    )
    const statuses = [...(r.rows[0]?.def ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!)
    expect(statuses.length).toBeGreaterThan(0)
    // open ones are listed in CONTRACT_FILES_OPEN_STATUSES; the closed ones are named here, so a new status fails until classified
    const closed = ['completed', 'cancelled']
    const unclassified = statuses.filter((s) => !(CONTRACT_FILES_OPEN_STATUSES as readonly string[]).includes(s) && !closed.includes(s))
    expect(unclassified, 'a new contract status must be classified for files').toEqual([])
    for (const s of statuses) expect(contractFilesLockedReason(s) === null, s).toBe((CONTRACT_FILES_OPEN_STATUSES as readonly string[]).includes(s))
    expect([...CONTRACT_FILES_OPEN_STATUSES]).toEqual(['draft', 'active'])
  })

  it('judges the file: size, state, who uploaded it and what it was uploaded for', () => {
    const ok = { size_bytes: 1000, status: 'uploaded', uploaded_by: 'u1', category: 'attachment' }
    expect(checkContractFile(ok, 'u1')).toBeNull()
    expect(checkContractFile({ ...ok, size_bytes: 50 * 1024 * 1024 }, 'u1')).toBeNull()
    expect(checkContractFile({ ...ok, size_bytes: 50 * 1024 * 1024 + 1 }, 'u1')).toContain('50 MB')
    expect(checkContractFile({ ...ok, size_bytes: String(60 * 1024 * 1024) }, 'u1')).toContain('50 MB')
    expect(checkContractFile({ ...ok, status: 'pending' }, 'u1')).toContain('not available')
    expect(checkContractFile({ ...ok, status: 'attached' }, 'u1')).toContain('not available')
    expect(checkContractFile(ok, 'someone-else')).toContain('you uploaded yourself')
    expect(checkContractFile({ ...ok, category: 'contract' }, 'u1')).toContain('uploaded for something else')
  })

  it('titles a file by what was typed, else by its own name without the extension', () => {
    expect(contractFileTitle(undefined, 'Signed contract.pdf')).toBe('Signed contract')
    expect(contractFileTitle(null, 'a.b.final.docx')).toBe('a.b.final')
    expect(contractFileTitle('   ', 'Annex 1.pdf')).toBe('Annex 1')
    expect(contractFileTitle('  Amendment 2  ', 'x.pdf')).toBe('Amendment 2')
    expect(contractFileTitle(undefined, '.config')).toBe('.config')
    expect(contractFileTitle('😀'.repeat(200), 'x.pdf')).toBe('😀'.repeat(200))
    expect(() => contractFileTitle('😀'.repeat(201), 'x.pdf')).toThrow('201 characters')
    expect(() => contractFileTitle(12, 'x.pdf')).toThrow('must be text')
  })
})

describe('attachContractFile', () => {
  it('attaches a file, titled by its own name, and returns it', async () => {
    const fileId = await makeFile('commercial', { name: 'Signed contract.pdf', size: 2048 })
    const f = await attachOk('commercial', contract.active, fileId)
    expect(f).toMatchObject({ fileId, filename: 'Signed contract.pdf', title: 'Signed contract', sizeBytes: 2048, uploadedByName: 'CFcommercial Tester' })
    expect(await fileStatus(fileId)).toBe('attached')
    expect(await attachmentRows(contract.active)).toBe(1)
  })

  it('a typed title wins, trimmed', async () => {
    const f = await attachOk('commercial', contract.active, await makeFile('commercial'), '  Amendment 1  ')
    expect(f.title).toBe('Amendment 1')
  })

  it('takes several files on one contract and lists them newest first', async () => {
    const a = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'First.pdf' }))
    const b = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Second.pdf' }))
    const c = await attachOk('admin', contract.active, await makeFile('admin', { name: 'Third.pdf' }))
    const r = await list('commercial', contract.active)
    expect(r.error).toBeUndefined()
    expect(r.data!.contractFiles.map((x) => x.title)).toEqual(['Third', 'Second', 'First'])
    expect(new Set(r.data!.contractFiles.map((x) => x.id))).toEqual(new Set([a.id, b.id, c.id]))
  })

  it('works on a draft contract', async () => {
    const f = await attachOk('commercial', contract.draft, await makeFile('commercial'))
    expect(f.id).toBeTruthy()
  })

  it('writes an audit row and a project activity line', async () => {
    await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Signed contract.pdf' }))
    expect(await auditRows(contract.active)).toBe(1)
    expect(await activity('Contract CFILES-A: file "Signed contract" added')).toEqual([
      { event_type: 'contract_file_added', summary: 'Contract CFILES-A: file "Signed contract" added' },
    ])
  })

  it('refuses a contract that is completed or cancelled, leaving the file unused', async () => {
    for (const c of ['completed', 'cancelled'] as const) {
      const fileId = await makeFile('commercial')
      const r = await attach('commercial', contract[c], fileId)
      expect(r.error, c).toContain(c)
      expect(await fileStatus(fileId), c).toBe('uploaded')
      expect(await attachmentRows(contract[c]), c).toBe(0)
    }
  })

  it('needs Manage Contracts: a viewer, someone with no grant and a stranger are refused, nothing written', async () => {
    for (const who of ['viewer', 'noGrant'] as const) {
      const fileId = await makeFile(who)
      const r = await attach(who, contract.active, fileId)
      expect(r.error, who).toContain('projects.contracts.edit')
      expect(await fileStatus(fileId), who).toBe('uploaded')
    }
    expect(await attachmentRows(contract.active)).toBe(0)
    expect(await auditRows(contract.active)).toBe(0)
  })

  it('keeps a contract from a technical-only team member even when they hold the same grants', async () => {
    const fileId = await makeFile('technical')
    const r = await attach('technical', contract.active, fileId)
    expect(r.error).toContain('Contract not found')
    expect(await fileStatus(fileId)).toBe('uploaded')
    expect((await list('technical', contract.active)).error).toContain('Contract not found')
  })

  it("does not find another company's contract, and its administrator cannot reach ours", async () => {
    const mine = await makeFile('admin')
    expect((await attach('admin', contract.other, mine)).error).toContain('Contract not found')
    expect(await fileStatus(mine)).toBe('uploaded')
    const theirs = await makeFile('otherAdmin', { company: OTHER_COMPANY_ID })
    expect((await attach('otherAdmin', contract.active, theirs)).error).toContain('Contract not found')
    expect(await fileStatus(theirs)).toBe('uploaded')
    // and the other company's own administrator can use its own contract
    expect((await attach('otherAdmin', contract.other, theirs)).error).toBeUndefined()
  })

  it('refuses a file that is not the caller\'s own fresh upload, naming why', async () => {
    const someoneElses = await makeFile('admin')
    expect((await attach('commercial', contract.active, someoneElses)).error).toContain('you uploaded yourself')
    const pending = await makeFile('commercial', { status: 'pending' })
    expect((await attach('commercial', contract.active, pending)).error).toContain('not available')
    const used = await makeFile('commercial', { status: 'attached' })
    expect((await attach('commercial', contract.active, used)).error).toContain('not available')
    const wrongKind = await makeFile('commercial', { category: 'contract' })
    expect((await attach('commercial', contract.active, wrongKind)).error).toContain('uploaded for something else')
    const huge = await makeFile('commercial', { size: 60 * 1024 * 1024 })
    expect((await attach('commercial', contract.active, huge)).error).toContain('50 MB')
    const foreign = await makeFile('commercial', { company: OTHER_COMPANY_ID })
    expect((await attach('commercial', contract.active, foreign)).error).toContain('File not found')
    expect((await attach('commercial', contract.active, '00000000-0000-0000-0000-00000000dead')).error).toContain('File not found')
    expect((await attach('commercial', contract.active, 'not-a-uuid')).error).toContain('File not found')
    expect(await attachmentRows(contract.active)).toBe(0)
  })

  it('refuses a malformed contract id as "not found", never a database error', async () => {
    const r = await attach('commercial', 'nope', await makeFile('commercial'))
    expect(r.error).toBe('Contract not found')
  })

  it('refuses a title over 200 characters, naming the numbers, and leaves the file unused', async () => {
    const fileId = await makeFile('commercial')
    const r = await attach('commercial', contract.active, fileId, 'x'.repeat(201))
    expect(r.error).toContain('201 characters')
    expect(await fileStatus(fileId)).toBe('uploaded')
    expect(await attachmentRows(contract.active)).toBe(0)
  })

  it('stops at 100 files on one contract', async () => {
    await pool.query(
      `WITH f AS (
         INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
         SELECT $1, $2, $3 || g, 'seed.pdf', 'application/pdf', 1, 'attachment', 'attached' FROM generate_series(1, 100) g
         RETURNING id)
       INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by, label)
       SELECT id, 'project_contract', $4, $2, 'seed' FROM f`,
      [COMPANY_ID, userIds.admin, `${FILE_PREFIX}seed-${Date.now()}-`, contract.active],
    )
    const fileId = await makeFile('commercial')
    const r = await attach('commercial', contract.active, fileId)
    expect(r.error).toContain('at most 100 files')
    expect(await fileStatus(fileId)).toBe('uploaded')
  })

  it('one file cannot be attached twice (the second call finds it used)', async () => {
    const fileId = await makeFile('commercial')
    await attachOk('commercial', contract.active, fileId)
    expect((await attach('commercial', contract.second, fileId)).error).toContain('not available')
    expect(await attachmentRows(contract.second)).toBe(0)
  })
})

describe('contractFiles', () => {
  it('a viewer reads and can download; someone with no grant is refused', async () => {
    await attachOk('commercial', contract.active, await makeFile('commercial'))
    const ok = await list('viewer', contract.active)
    expect(ok.error).toBeUndefined()
    expect(ok.data!.contractFiles).toHaveLength(1)
    expect((await list('noGrant', contract.active)).error).toContain('projects.contracts.view')
  })

  it("shows only this contract's files, and not a deleted one", async () => {
    await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'On A.pdf' }))
    await attachOk('commercial', contract.second, await makeFile('commercial', { name: 'On S.pdf' }))
    const gone = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Gone.pdf' }))
    await pool.query(`UPDATE files SET status='deleted' WHERE id=$1`, [gone.fileId])
    const r = await list('commercial', contract.active)
    expect(r.data!.contractFiles.map((f) => f.title)).toEqual(['On A'])
  })

  it('does not show another company\'s contract', async () => {
    expect((await list('admin', contract.other)).error).toContain('Contract not found')
  })

  it('a malformed id is not found', async () => {
    expect((await list('admin', 'x')).error).toBe('Contract not found')
  })
})

describe('removeContractFile', () => {
  it('removes the file from the contract, with an audit row and an activity line', async () => {
    const f = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Old draft.pdf' }))
    const r = await remove('commercial', f.id)
    expect(r.error).toBeUndefined()
    expect(r.data!.removeContractFile).toBe(true)
    expect(await attachmentRows(contract.active)).toBe(0)
    expect(await auditRows(contract.active)).toBe(2)
    expect(await activity('Contract CFILES-A: file "Old draft" removed')).toEqual([
      { event_type: 'contract_file_removed', summary: 'Contract CFILES-A: file "Old draft" removed' },
    ])
  })

  it('removes only the file asked for', async () => {
    const a = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Keep.pdf' }))
    const b = await attachOk('commercial', contract.active, await makeFile('commercial', { name: 'Drop.pdf' }))
    await remove('commercial', b.id)
    const r = await list('commercial', contract.active)
    expect(r.data!.contractFiles.map((x) => x.id)).toEqual([a.id])
  })

  it('anyone who can attach can remove, and nobody else', async () => {
    const f = await attachOk('commercial', contract.active, await makeFile('commercial'))
    // a different administrator removes a file somebody else attached
    expect((await remove('admin', f.id)).error).toBeUndefined()
    const g = await attachOk('commercial', contract.active, await makeFile('commercial'))
    for (const who of ['viewer', 'noGrant'] as const) {
      expect((await remove(who, g.id)).error, who).toContain('projects.contracts.edit')
    }
    expect((await remove('technical', g.id)).error).toContain('Contract not found')
    expect(await attachmentRows(contract.active)).toBe(1)
  })

  it('is refused once the contract is completed or cancelled, and the file stays', async () => {
    for (const c of ['completed', 'cancelled'] as const) {
      const fileId = await makeFile('commercial')
      const row = await pool.query<{ id: string }>(
        `INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by, label) VALUES ($1,'project_contract',$2,$3,'x') RETURNING id`,
        [fileId, contract[c], userIds.commercial],
      )
      const r = await remove('commercial', row.rows[0]!.id)
      expect(r.error, c).toContain(c)
      expect(await attachmentRows(contract[c]), c).toBe(1)
    }
  })

  it("does not find another company's file, an unknown id or a malformed one", async () => {
    const f = await attachOk('otherAdmin', contract.other, await makeFile('otherAdmin', { company: OTHER_COMPANY_ID }))
    expect((await remove('admin', f.id)).error).toBe('File not found')
    expect(await attachmentRows(contract.other)).toBe(1)
    expect((await remove('admin', '00000000-0000-0000-0000-00000000dead')).error).toBe('File not found')
    expect((await remove('admin', 'zzz')).error).toBe('File not found')
  })

  it("will not remove an attachment of another kind, even by its id", async () => {
    const fileId = await makeFile('admin')
    const row = await pool.query<{ id: string }>(
      `INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by, label) VALUES ($1,'project',$2,$3,'x') RETURNING id`,
      [fileId, projectId, userIds.admin],
    )
    expect((await remove('admin', row.rows[0]!.id)).error).toBe('File not found')
    const still = await pool.query(`SELECT 1 FROM document_attachments WHERE id=$1`, [row.rows[0]!.id])
    expect(still.rows).toHaveLength(1)
  })
})

describe('the generic attachment paths never reach a contract', () => {
  it('attachFile and entityAttachments refuse project_contract', async () => {
    const fileId = await makeFile('admin')
    const a = await gql(`admin`, GENERIC_ATTACH, { fileId, entityType: 'project_contract', entityId: contract.active, label: 'x' })
    expect(a.error).toContain('Entity not found')
    expect(await attachmentRows(contract.active)).toBe(0)
    expect(await fileStatus(fileId)).toBe('uploaded')
    await attachOk('commercial', contract.active, await makeFile('commercial'))
    // the file IS on the contract, yet the generic list answers nothing: it would show it to anyone in the company
    const l = await gql<{ entityAttachments: unknown[] }>('noGrant', GENERIC_LIST, { entityType: 'project_contract', entityId: contract.active })
    expect(l.error).toBeUndefined()
    expect(l.data!.entityAttachments).toEqual([])
    expect(await attachmentRows(contract.active)).toBe(1)
  })
})
