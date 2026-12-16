// GET /files/:fileId/content (the in-app read of a file's bytes) while the storage provider is down: a plain
// "temporarily unavailable" (503) instead of a raw network error (playbook #186). Real Postgres; the login is replaced
// by headers naming a real user and company, and downloadBuffer is replaced so a test can make it fail the way it does.
import { vi } from 'vitest'

const mocks = vi.hoisted(() => ({ downloadBuffer: vi.fn() }))

vi.mock('@fnc-erp/auth', () => ({
  requireAuth: () => (req: Record<string, unknown> & { headers: Record<string, string> }, _res: unknown, next: () => void) => {
    req['auth'] = {
      userId: req.headers['x-test-user'],
      companyId: req.headers['x-test-company'],
      role: 'system_admin',
      module: 'all',
      sessionId: 'outage-test',
    }
    next()
  },
  requireRole: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  getAuth: (req: Record<string, unknown>) => {
    if (!req['auth']) throw new Error('Unauthorized')
    return req['auth']
  },
}))
vi.mock('@fnc-erp/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fnc-erp/storage')>()
  return { ...actual, downloadBuffer: mocks.downloadBuffer }
})

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import { pool } from '@fnc-erp/db'
import { StorageUnavailableError } from '@fnc-erp/storage'
import { filesRouter } from '../src/routes/files.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000008'
const EMAIL = 'files-outage-test@fnc-erp.local'
const FILE_PREFIX = 'filesoutage/'
let userId = ''
let fileId = ''

const app = express()
app.use(express.json())
app.use('/files', filesRouter)
const as = (r: request.Test, companyId = COMPANY_ID) =>
  r.set('x-test-user', userId).set('x-test-company', companyId)

async function cleanup() {
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
}

beforeAll(async () => {
  userId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'x') ON CONFLICT (email) DO UPDATE SET is_active=true RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  await cleanup()
  fileId = (
    await pool.query<{ id: string }>(
      `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
       VALUES ($1,$2,$3,'a.pdf','application/pdf',10,'attachment','uploaded') RETURNING id`,
      [COMPANY_ID, userId, `${FILE_PREFIX}${Date.now()}-a.pdf`],
    )
  ).rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
})

beforeEach(() => {
  mocks.downloadBuffer.mockReset()
})

describe('GET /files/:fileId/content when the storage provider is unreachable', () => {
  it('answers 503 with a plain message the screen can show', async () => {
    mocks.downloadBuffer.mockRejectedValue(new StorageUnavailableError(new Error('ETIMEDOUT')))
    const res = await as(request(app).get(`/files/${fileId}/content`))
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('STORAGE_UNAVAILABLE')
    expect(res.body.error.message).toMatch(/temporarily unavailable/i)
  })

  it('any other failure is still a 500 DOWNLOAD_FAILED (not reported as an outage)', async () => {
    mocks.downloadBuffer.mockRejectedValue(new Error('NoSuchKey'))
    const res = await as(request(app).get(`/files/${fileId}/content`))
    expect(res.status).toBe(500)
    expect(res.body.error.code).toBe('DOWNLOAD_FAILED')
  })

  it('serves the bytes when the file can be read (from the bucket or from the disk spool)', async () => {
    mocks.downloadBuffer.mockResolvedValue(Buffer.from('%PDF-1.4'))
    const res = await as(request(app).get(`/files/${fileId}/content`)).buffer(true)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/application\/pdf/)
    expect(res.body.toString()).toBe('%PDF-1.4')
  })

  it('does not read anything for a file of another company', async () => {
    const res = await as(request(app).get(`/files/${fileId}/content`), OTHER_COMPANY_ID)
    expect(res.status).toBe(404)
    expect(mocks.downloadBuffer).not.toHaveBeenCalled()
  })
})
