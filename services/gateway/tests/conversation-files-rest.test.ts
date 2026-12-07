// The generic REST attachment routes (POST /files/attach, GET /files/attachments, DELETE /files/attachments/:id) check nothing
// beyond the company, so a message's files must never go through them: they could add a file to somebody else's message, list
// a conversation's files without its access rule, or delete a file from a message that "cannot be changed after it is sent"
// (playbook #162). Real Postgres; only the login is replaced, by headers naming a real user and company.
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
const EMAIL = 'conv-files-rest-test@fnc-erp.local'
const FILE_PREFIX = 'convrest/'
let userId = ''
let poId = ''
let messageId = ''
let messageFileId = ''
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
  await pool.query(`DELETE FROM document_messages WHERE author_id IN (SELECT id FROM users WHERE email=$1)`, [EMAIL])
  await pool.query(`DELETE FROM purchase_orders WHERE po_number LIKE 'CONVREST-PO-%'`)
}

beforeAll(async () => {
  userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') ON CONFLICT (email) DO UPDATE SET is_active=true RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  await cleanup()
  poId = (
    await pool.query<{ id: string }>(
      `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
       VALUES ($1,$2,$3,$3,'draft','IQD','IQD','stock') RETURNING id`,
      [COMPANY_ID, `CONVREST-PO-${Date.now()}`, userId],
    )
  ).rows[0]!.id
  messageId = (
    await pool.query<{ id: string }>(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body) VALUES ($1,'purchase_order',$2,'message',$3,'hello') RETURNING id`,
      [COMPANY_ID, poId, userId],
    )
  ).rows[0]!.id
  messageFileId = await makeFile()
  attachmentId = (
    await pool.query<{ id: string }>(
      `INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by) VALUES ($1,'document_message',$2,$3) RETURNING id`,
      [messageFileId, messageId, userId],
    )
  ).rows[0]!.id
  await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [messageFileId])
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

describe('the generic file routes and a message’s files', () => {
  it('refuse to attach a file to a message, and attach nothing', async () => {
    const f = await makeFile()
    const res = await as(request(app).post('/files/attach').send({ fileId: f, entityType: 'document_message', entityId: messageId }))
    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('FORBIDDEN')
    const n = await pool.query(`SELECT 1 FROM document_attachments WHERE file_id=$1`, [f])
    expect(n.rows).toHaveLength(0)
  })

  it('list nothing for a message, although the file is there', async () => {
    const res = await as(request(app).get(`/files/attachments?entityType=document_message&entityId=${messageId}`))
    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([])
  })

  it('refuse to delete a message’s file, and leave it attached', async () => {
    const res = await as(request(app).delete(`/files/attachments/${attachmentId}`))
    expect(res.status).toBe(403)
    const still = await pool.query(`SELECT 1 FROM document_attachments WHERE id=$1`, [attachmentId])
    expect(still.rows).toHaveLength(1)
    expect((await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [messageFileId])).rows[0]!.status).toBe('attached')
  })

  it('still work for another entity type: list and attach a purchase order file', async () => {
    const f = await makeFile()
    const attach = await as(request(app).post('/files/attach').send({ fileId: f, entityType: 'purchase_order', entityId: poId }))
    expect(attach.status).toBe(200)
    const list = await as(request(app).get(`/files/attachments?entityType=purchase_order&entityId=${poId}`))
    expect(list.body.data).toHaveLength(1)
    await pool.query(`DELETE FROM document_attachments WHERE file_id=$1`, [f])
  })
})
