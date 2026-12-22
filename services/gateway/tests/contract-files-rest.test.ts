// The generic REST attachment routes (POST /files/attach, GET /files/attachments, DELETE /files/attachments/:id) check nothing
// beyond the company, so a contract's files must never go through them: they could add a file to, list, or delete from a contract
// the caller has no right to (playbook #193; the same gap as an invoice's and a message's, #82 and #162). Contract files are
// handled only by the contract resolvers. Real Postgres; only the login is replaced, by headers naming a real user and company.
import { vi } from 'vitest'

vi.mock('@fnc-erp/auth', () => ({
  requireAuth: () => (req: Record<string, unknown> & { headers: Record<string, string> }, _res: unknown, next: () => void) => {
    req['auth'] = {
      userId: req.headers['x-test-user'],
      companyId: req.headers['x-test-company'],
      role: 'system_admin',
      module: 'all',
      sessionId: 'rest-test',
    }
    next()
  },
  requireRole: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: Record<string, unknown>) => {
    if (!req['auth']) throw new Error('Unauthorized')
    return req['auth']
  },
}))

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import express from 'express'
import request from 'supertest'
import { pool } from '@fnc-erp/db'
import { filesRouter } from '../src/routes/files.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL = 'contract-files-rest-test@fnc-erp.local'
const FILE_PREFIX = 'cfrest/'
const CODE = 'CFREST-1'
let userId = ''
let projectId = ''
let contractId = ''
let contractFileId = ''
let attachmentId = ''

const app = express()
app.use(express.json())
app.use('/files', filesRouter)
const as = (r: request.Test) => r.set('x-test-user', userId).set('x-test-company', COMPANY_ID)

async function makeFile(): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,'a.pdf','application/pdf',10,'attachment','uploaded') RETURNING id`,
    [COMPANY_ID, userId, `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`],
  )
  return r.rows[0]!.id
}

async function cleanup() {
  await pool.query(`DELETE FROM document_attachments WHERE file_id IN (SELECT id FROM files WHERE file_key LIKE $1)`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM project_contracts WHERE contract_number=$1`, [CODE])
  await pool.query(`DELETE FROM projects WHERE code=$1`, [CODE])
}

beforeAll(async () => {
  userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') ON CONFLICT (email) DO UPDATE SET is_active=true RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  await cleanup()
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Contract files REST test','approved',$3) RETURNING id`,
      [COMPANY_ID, CODE, userId],
    )
  ).rows[0]!.id
  contractId = (
    await pool.query<{ id: string }>(
      `INSERT INTO project_contracts (company_id, project_id, contract_number, contract_name, client_name, contract_value, currency_code, contract_date, status, created_by)
       VALUES ($1,$2,$3,'c','c',1,'USD',CURRENT_DATE,'active',$4) RETURNING id`,
      [COMPANY_ID, projectId, CODE, userId],
    )
  ).rows[0]!.id
  contractFileId = await makeFile()
  attachmentId = (
    await pool.query<{ id: string }>(
      `INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by) VALUES ($1,'project_contract',$2,$3) RETURNING id`,
      [contractFileId, contractId, userId],
    )
  ).rows[0]!.id
  await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [contractFileId])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

describe('the generic file routes and a contract’s files', () => {
  it('refuse to attach a file to a contract, and attach nothing', async () => {
    const f = await makeFile()
    const res = await as(request(app).post('/files/attach').send({ fileId: f, entityType: 'project_contract', entityId: contractId }))
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('FORBIDDEN')
    const n = await pool.query(`SELECT 1 FROM document_attachments WHERE file_id=$1`, [f])
    expect(n.rows).toHaveLength(0)
  })

  it('list nothing for a contract, although a file is on it', async () => {
    const res = await as(request(app).get(`/files/attachments?entityType=project_contract&entityId=${contractId}`))
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
  })

  it('refuse to delete a contract’s file, and leave it attached', async () => {
    const res = await as(request(app).delete(`/files/attachments/${attachmentId}`))
    expect(res.status).toBe(403)
    const still = await pool.query(`SELECT 1 FROM document_attachments WHERE id=$1`, [attachmentId])
    expect(still.rows).toHaveLength(1)
    expect((await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [contractFileId])).rows[0]!.status).toBe('attached')
  })

  it('still work for another entity type: list the project’s own files', async () => {
    const f = await makeFile()
    const attach = await as(request(app).post('/files/attach').send({ fileId: f, entityType: 'project', entityId: projectId }))
    expect(attach.status).toBe(200)
    const list = await as(request(app).get(`/files/attachments?entityType=project&entityId=${projectId}`))
    expect(list.body.data).toHaveLength(1)
    await pool.query(`DELETE FROM document_attachments WHERE file_id=$1`, [f])
  })
})
