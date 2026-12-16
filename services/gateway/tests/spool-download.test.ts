import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// downloadBuffer is wrapped so a test can make it fail the way the real one does;
// by default it is the real function, which reads the disk spool first.
const mocks = vi.hoisted(() => ({
  downloadBuffer: vi.fn(),
  realDownloadBuffer: null as unknown as (key: string) => Promise<Buffer>,
  query: vi.fn(),
}))

vi.mock('@fnc-erp/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fnc-erp/storage')>()
  mocks.realDownloadBuffer = actual.downloadBuffer
  mocks.downloadBuffer.mockImplementation(actual.downloadBuffer)
  return { ...actual, downloadBuffer: mocks.downloadBuffer }
})
vi.mock('@fnc-erp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fnc-erp/db')>()
  return { ...actual, query: mocks.query }
})

import { buildSpoolDownloadUrl, StorageUnavailableError } from '@fnc-erp/storage'
import { spoolDownloadRouter } from '../src/routes/spool-download.js'

const KEY = 'company-1/attachment/2026/12/abc-receipt.pdf'
const BYTES = Buffer.from('%PDF-1.4 the receipt')

let dir: string
const saved: Record<string, string | undefined> = {}

function app(): express.Application {
  const a = express()
  a.use('/api/v1/files/spool', spoolDownloadRouter)
  return a
}

function linkFor(
  key = KEY,
  name = 'Receipt.pdf',
  disposition: 'inline' | 'attachment' = 'attachment',
  ttl = 900,
  now = Date.now(),
): string {
  return buildSpoolDownloadUrl(key, name, disposition, ttl, now)
}

beforeAll(() => {
  for (const k of ['FILE_SPOOL_DIR', 'B2_KEY_ID', 'ENCRYPTION_KEY']) saved[k] = process.env[k]
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnc-gw-spool-'))
  process.env['FILE_SPOOL_DIR'] = dir
  process.env['B2_KEY_ID'] = 'a-real-looking-key' // not dev mode, so the spool is read
  process.env['ENCRYPTION_KEY'] = 'd'.repeat(64)
})

afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

beforeEach(() => {
  mocks.downloadBuffer.mockReset()
  mocks.downloadBuffer.mockImplementation(mocks.realDownloadBuffer)
  mocks.query.mockReset()
  mocks.query.mockResolvedValue({ rows: [{ mime_type: 'application/pdf' }] })
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, ...path.dirname(KEY).split('/')), { recursive: true })
  fs.writeFileSync(path.join(dir, ...KEY.split('/')), BYTES)
})

describe('GET /api/v1/files/spool (a file waiting in the disk spool)', () => {
  it('serves the file to a plain request with no login header, when the link is genuine', async () => {
    const res = await request(app()).get(linkFor()).buffer(true)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(BYTES)
    expect(res.headers['content-type']).toMatch(/application\/pdf/)
    expect(res.headers['content-disposition']).toContain('attachment; filename="Receipt.pdf"')
    expect(res.headers['cache-control']).toBe('private, no-store')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
  })

  it('shows a PDF or picture inline when the link asks for it', async () => {
    const res = await request(app()).get(linkFor(KEY, 'Receipt.pdf', 'inline'))
    expect(res.headers['content-disposition']).toMatch(/^inline;/)
  })

  it('never shows anything but a PDF or a picture inline (an uploaded page cannot run as ours)', async () => {
    mocks.query.mockResolvedValue({ rows: [{ mime_type: 'text/html' }] })
    const res = await request(app()).get(linkFor(KEY, 'page.html', 'inline'))
    expect(res.status).toBe(200)
    expect(res.headers['content-disposition']).toMatch(/^attachment;/)
  })

  it('keeps a hostile file name from breaking the header', async () => {
    const res = await request(app()).get(linkFor(KEY, 'a"b\r\nSet-Cookie: x=1.pdf'))
    expect(res.status).toBe(200)
    expect(res.headers['content-disposition']).not.toMatch(/[\r\n]/)
    expect(res.headers['set-cookie']).toBeUndefined()
    expect(res.headers['content-disposition']).toContain('filename="a_b__Set-Cookie: x=1.pdf"')
  })

  it('falls back to a plain download type when the file has no row in the files table', async () => {
    mocks.query.mockResolvedValue({ rows: [] })
    const res = await request(app()).get(linkFor(KEY, 'x.bin', 'inline'))
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/application\/octet-stream/)
    expect(res.headers['content-disposition']).toMatch(/^attachment;/)
  })

  describe('refuses anything that is not a genuine, current link', () => {
    it.each([
      ['no parameters at all', '/api/v1/files/spool'],
      ['a different file name', (u: string) => u.replace('Receipt.pdf', 'Other.pdf')],
      ['a different file', (u: string) => u.replace('abc-receipt', 'secret-payroll')],
      ['a tampered signature', (u: string) => u.replace(/s=[0-9a-f]{4}/, 's=0000')],
      ['a later expiry', (u: string) => u.replace(/e=\d+/, 'e=99999999999')],
    ])('403 for %s', async (_label, change) => {
      const url = typeof change === 'string' ? change : change(linkFor())
      const res = await request(app()).get(url)
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('LINK_INVALID')
      expect(mocks.downloadBuffer).not.toHaveBeenCalled() // no file was even looked for
    })

    it('403 once the link has expired', async () => {
      const res = await request(app()).get(linkFor(KEY, 'Receipt.pdf', 'attachment', 900, Date.now() - 2_000_000))
      expect(res.status).toBe(403)
      expect(mocks.downloadBuffer).not.toHaveBeenCalled()
    })

    it('403 for a link signed with another server secret', async () => {
      const url = linkFor()
      process.env['ENCRYPTION_KEY'] = 'e'.repeat(64)
      const res = await request(app()).get(url)
      process.env['ENCRYPTION_KEY'] = 'd'.repeat(64)
      expect(res.status).toBe(403)
    })

    it('does not let a signed link reach a file outside the spool folder', async () => {
      const url = linkFor('../../etc/passwd', 'passwd')
      const res = await request(app()).get(url)
      // the link is genuine, the key is not: the read is refused, nothing is served
      expect(res.status).toBe(404)
      expect(res.body).not.toEqual(expect.any(Buffer))
    })
  })

  it('503 with a plain message when the provider is unreachable and the file is not in the spool', async () => {
    mocks.downloadBuffer.mockRejectedValue(new StorageUnavailableError(new Error('ETIMEDOUT')))
    const res = await request(app()).get(linkFor())
    expect(res.status).toBe(503)
    expect(res.body.error.code).toBe('STORAGE_UNAVAILABLE')
    expect(res.body.error.message).toMatch(/temporarily unavailable/i)
  })

  it('404 when the file is gone (copied to the bucket and removed, or never existed)', async () => {
    mocks.downloadBuffer.mockRejectedValue(new Error('NoSuchKey'))
    const res = await request(app()).get(linkFor())
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('FILE_NOT_FOUND')
  })
})
