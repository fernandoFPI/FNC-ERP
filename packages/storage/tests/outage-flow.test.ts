import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeBucket, timeoutError, httpError, type FakeBucket } from './fakeBucket.js'

const state = vi.hoisted(() => ({ bucket: null as unknown as FakeBucket }))

vi.mock('../src/client.js', () => ({
  getB2Client: async () => ({ send: (c: unknown) => state.bucket.send(c) }),
  getBucket: async () => 'test-bucket',
}))
vi.mock('@fnc-erp/logger', () => {
  const noop = () => undefined
  return { logger: { info: noop, warn: noop, error: noop, debug: noop } }
})

import { uploadBuffer } from '../src/buffer-upload.js'
import { downloadBuffer } from '../src/buffer-download.js'
import { generateDownloadUrl } from '../src/download.js'
import { deleteFile } from '../src/delete.js'
import { markStorageUp, storageRecentlyDown, StorageUnavailableError } from '../src/outage.js'
import { spoolHas, spoolRead, spoolWrite } from '../src/spool.js'
import { verifySpoolLink } from '../src/spool-links.js'

let dir: string
const KEY = 'company-1/attachment/2026/12/abc-receipt.pdf'
const BYTES = Buffer.from('%PDF-1.4 receipt')

beforeEach(() => {
  state.bucket = makeFakeBucket()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnc-flow-test-'))
  process.env['FILE_SPOOL_DIR'] = dir
  process.env['B2_KEY_ID'] = 'a-real-looking-key' // not dev mode
  process.env['ENCRYPTION_KEY'] = 'c'.repeat(64)
  markStorageUp()
})

afterEach(() => {
  markStorageUp()
  delete process.env['FILE_SPOOL_DIR']
  delete process.env['B2_KEY_ID']
  delete process.env['ENCRYPTION_KEY']
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('upload while the provider is healthy', () => {
  it('goes to the bucket and does not touch the spool', async () => {
    await uploadBuffer(BYTES, KEY, 'application/pdf')
    expect(state.bucket.objects.get(KEY)?.body.equals(BYTES)).toBe(true)
    expect(state.bucket.objects.get(KEY)?.contentType).toBe('application/pdf')
    expect(await spoolHas(KEY)).toBe(false)
  })
})

describe('upload while the provider is down', () => {
  it('keeps the file in the spool and succeeds (the person is not blocked)', async () => {
    state.bucket.failWith = timeoutError()
    await expect(uploadBuffer(BYTES, KEY, 'application/pdf')).resolves.toBeUndefined()
    expect((await spoolRead(KEY))?.equals(BYTES)).toBe(true)
    expect(state.bucket.objects.size).toBe(0)
  })

  it('treats a 503 from the provider (their maintenance) the same way', async () => {
    state.bucket.failWith = httpError('ServiceUnavailable', 503)
    await uploadBuffer(BYTES, KEY, 'application/pdf')
    expect(await spoolHas(KEY)).toBe(true)
  })

  it('after one failure the next uploads go straight to the spool without waiting for the provider', async () => {
    state.bucket.failWith = timeoutError()
    await uploadBuffer(BYTES, KEY, 'application/pdf')
    expect(storageRecentlyDown()).toBe(true)
    state.bucket.calls.length = 0

    await uploadBuffer(Buffer.from('second'), 'company-1/attachment/2026/12/two.pdf', 'application/pdf')
    expect(state.bucket.calls).toEqual([]) // the provider was not asked at all
    expect(await spoolHas('company-1/attachment/2026/12/two.pdf')).toBe(true)
  })

  it('tries the provider again once the short wait is over, and uses it when it is back', async () => {
    state.bucket.failWith = timeoutError()
    await uploadBuffer(BYTES, KEY, 'application/pdf')

    state.bucket.failWith = null
    markStorageUp() // what the passing of the cooldown amounts to
    const key2 = 'company-1/attachment/2026/12/two.pdf'
    await uploadBuffer(Buffer.from('second'), key2, 'application/pdf')
    expect(state.bucket.objects.has(key2)).toBe(true)
    expect(await spoolHas(key2)).toBe(false)
  })

  it('a wrong key or a missing bucket is still an error, not a silent spool', async () => {
    state.bucket.failWith = httpError('InvalidAccessKeyId', 403)
    await expect(uploadBuffer(BYTES, KEY, 'application/pdf')).rejects.toThrow()
    expect(await spoolHas(KEY)).toBe(false)
    expect(storageRecentlyDown()).toBe(false)

    state.bucket.failWith = httpError('NoSuchBucket', 404)
    await expect(uploadBuffer(BYTES, KEY, 'application/pdf')).rejects.toThrow()
    expect(await spoolHas(KEY)).toBe(false)
  })
})

describe('reading a file', () => {
  it('a spooled file is read from the disk, without asking the provider', async () => {
    await spoolWrite(KEY, BYTES)
    expect((await downloadBuffer(KEY)).equals(BYTES)).toBe(true)
    expect(state.bucket.calls).toEqual([])
  })

  it('a file in the bucket is read from the bucket', async () => {
    state.bucket.objects.set(KEY, { body: BYTES, contentType: 'application/pdf' })
    expect((await downloadBuffer(KEY)).equals(BYTES)).toBe(true)
  })

  it('an unreachable provider gives a plain "temporarily unavailable", not a raw network error', async () => {
    state.bucket.failWith = timeoutError()
    const err = await downloadBuffer(KEY).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(StorageUnavailableError)
    expect((err as Error).message).toMatch(/temporarily unavailable/i)
    expect(storageRecentlyDown()).toBe(true)
  })

  it('while the provider is known to be down a bucket-only file fails at once, without asking it again', async () => {
    state.bucket.failWith = timeoutError()
    await downloadBuffer(KEY).catch(() => undefined) // the first read finds out
    state.bucket.calls.length = 0

    const err = await downloadBuffer('company-1/attachment/2026/12/other.pdf').catch((e: unknown) => e)

    expect(err).toBeInstanceOf(StorageUnavailableError)
    expect(state.bucket.calls).toEqual([])
  })

  it('a spooled file is still readable while the provider is known to be down', async () => {
    state.bucket.failWith = timeoutError()
    await downloadBuffer(KEY).catch(() => undefined)
    await spoolWrite('company-1/attachment/2026/12/spooled.pdf', BYTES)

    expect((await downloadBuffer('company-1/attachment/2026/12/spooled.pdf')).equals(BYTES)).toBe(true)
  })

  it('a missing file is still just an error (not reported as an outage)', async () => {
    const err = await downloadBuffer('company-1/none').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(StorageUnavailableError)
    expect(storageRecentlyDown()).toBe(false)
  })
})

describe('download links', () => {
  it('a spooled file gets a signed gateway link, not a link to the bucket', async () => {
    await spoolWrite(KEY, BYTES)
    const r = await generateDownloadUrl(KEY, 'Receipt.pdf', 'inline')
    expect(r.downloadUrl.startsWith('/api/v1/files/spool?')).toBe(true)
    expect(r.filename).toBe('Receipt.pdf')

    const q = Object.fromEntries(new URL(r.downloadUrl, 'http://app.test').searchParams.entries())
    expect(verifySpoolLink(q)).toEqual({ fileKey: KEY, filename: 'Receipt.pdf', disposition: 'inline' })
    expect(state.bucket.calls).toEqual([]) // no request to the provider to make it
  })
})

describe('deleting a file', () => {
  it('removes a spooled file from the disk and from the bucket', async () => {
    await spoolWrite(KEY, BYTES)
    state.bucket.objects.set(KEY, { body: BYTES, contentType: 'application/pdf' })
    await deleteFile(KEY)
    expect(await spoolHas(KEY)).toBe(false)
    expect(state.bucket.objects.has(KEY)).toBe(false)
  })

  it('a file that was only ever in the spool can be deleted while the provider is down', async () => {
    await spoolWrite(KEY, BYTES)
    state.bucket.failWith = timeoutError()
    await expect(deleteFile(KEY)).resolves.toBeUndefined()
    expect(await spoolHas(KEY)).toBe(false)
  })

  it('a file that is in the bucket cannot be deleted while the provider is down (the caller must retry)', async () => {
    state.bucket.objects.set(KEY, { body: BYTES, contentType: 'application/pdf' })
    state.bucket.failWith = timeoutError()
    await expect(deleteFile(KEY)).rejects.toThrow()
    expect(state.bucket.objects.has(KEY)).toBe(true)
  })

  it('a real error from the provider is not swallowed even for a spooled file', async () => {
    await spoolWrite(KEY, BYTES)
    state.bucket.failWith = httpError('AccessDenied', 403)
    await expect(deleteFile(KEY)).rejects.toThrow()
  })
})
