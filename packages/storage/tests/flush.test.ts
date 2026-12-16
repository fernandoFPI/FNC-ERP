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

import { flushSpool } from '../src/flush.js'
import { markStorageDown, markStorageUp, storageRecentlyDown } from '../src/outage.js'
import { spoolHas, spoolList, spoolWrite } from '../src/spool.js'

let dir: string
const A = 'company-1/attachment/2026/12/a-receipt.pdf'
const B = 'company-1/attachment/2026/12/b-photo.jpg'
const C = 'company-2/attachment/2026/12/c-note.bin'

beforeEach(() => {
  state.bucket = makeFakeBucket()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnc-flush-test-'))
  process.env['FILE_SPOOL_DIR'] = dir
  markStorageUp()
})

afterEach(() => {
  markStorageUp()
  delete process.env['FILE_SPOOL_DIR']
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('copying the spool back to the bucket', () => {
  it('does nothing, and does not even ask the provider, when the spool is empty', async () => {
    const r = await flushSpool()
    expect(r).toEqual({ waiting: 0, moved: 0, failed: 0, reachable: true })
    expect(state.bucket.calls).toEqual([])
  })

  it('copies every file, checks each one, and only then removes it from the disk', async () => {
    await spoolWrite(A, Buffer.from('receipt bytes'))
    await spoolWrite(B, Buffer.from('photo bytes'))

    const r = await flushSpool()

    expect(r).toEqual({ waiting: 2, moved: 2, failed: 0, reachable: true })
    expect(state.bucket.objects.get(A)?.body.toString()).toBe('receipt bytes')
    expect(state.bucket.objects.get(B)?.body.toString()).toBe('photo bytes')
    expect(await spoolList()).toEqual([])
    // each file is stored, then its size is checked, in that order
    const own = state.bucket.calls.filter((c) => c.includes(A))
    expect(own).toEqual([`PutObjectCommand:${A}`, `HeadObjectCommand:${A}`])
  })

  it('stores each file with the content type the caller knows, else a guess from its name', async () => {
    await spoolWrite(A, Buffer.from('1'))
    await spoolWrite(B, Buffer.from('2'))
    await spoolWrite(C, Buffer.from('3'))

    await flushSpool({
      contentTypeFor: async (key) => (key === A ? 'application/x-from-the-database' : null),
    })

    expect(state.bucket.objects.get(A)?.contentType).toBe('application/x-from-the-database')
    expect(state.bucket.objects.get(B)?.contentType).toBe('image/jpeg') // guessed from .jpg
    expect(state.bucket.objects.get(C)?.contentType).toBe('application/octet-stream')
  })

  it('copies at most the limit per run, oldest first, and the rest waits for the next run', async () => {
    await spoolWrite(A, Buffer.from('1'))
    await spoolWrite(B, Buffer.from('2'))
    await spoolWrite(C, Buffer.from('3'))
    const t = Date.now()
    fs.utimesSync(path.join(dir, ...C.split('/')), new Date(t - 3000), new Date(t - 3000))
    fs.utimesSync(path.join(dir, ...A.split('/')), new Date(t - 2000), new Date(t - 2000))
    fs.utimesSync(path.join(dir, ...B.split('/')), new Date(t - 1000), new Date(t - 1000))

    const first = await flushSpool({ limit: 2 })
    expect(first).toMatchObject({ waiting: 3, moved: 2, failed: 0 })
    expect([...state.bucket.objects.keys()].sort()).toEqual([A, C].sort()) // the two oldest
    expect(await spoolList()).toEqual([B])

    const second = await flushSpool({ limit: 2 })
    expect(second).toMatchObject({ waiting: 1, moved: 1 })
    expect(await spoolList()).toEqual([])
  })
})

describe('when the provider is still down', () => {
  it('asks once, attempts no files, and leaves every file in the spool', async () => {
    await spoolWrite(A, Buffer.from('1'))
    await spoolWrite(B, Buffer.from('2'))
    state.bucket.failWith = timeoutError()

    const r = await flushSpool()

    expect(r).toEqual({ waiting: 2, moved: 0, failed: 0, reachable: false })
    expect(state.bucket.calls).toEqual(['HeadBucketCommand']) // not one upload was tried
    expect(await spoolList()).toHaveLength(2)
    expect(storageRecentlyDown()).toBe(true)
  })

  it('stops, and keeps what is left, if the provider goes away in the middle of a run', async () => {
    await spoolWrite(A, Buffer.from('1'))
    await spoolWrite(B, Buffer.from('2'))
    await spoolWrite(C, Buffer.from('3'))
    const t = Date.now()
    for (const [k, ago] of [[A, 3000], [B, 2000], [C, 1000]] as const) {
      fs.utimesSync(path.join(dir, ...k.split('/')), new Date(t - ago), new Date(t - ago))
    }
    state.bucket.failWhen = (name, key) => (name === 'PutObjectCommand' && key === B ? timeoutError() : null)

    const r = await flushSpool()

    expect(r.reachable).toBe(false)
    expect(r.moved).toBe(1) // A went
    expect(await spoolList()).toEqual([B, C]) // B and C wait
    expect(state.bucket.objects.has(C)).toBe(false) // C was not even tried
  })
})

describe('a file is never removed unless the bucket proves it has it', () => {
  it('keeps the file when the bucket reports a different size', async () => {
    await spoolWrite(A, Buffer.from('twelve bytes'))
    state.bucket.headLengthOffset = -1

    const r = await flushSpool()

    expect(r).toMatchObject({ moved: 0, failed: 1 })
    expect(await spoolHas(A)).toBe(true)
  })

  it('keeps the file when the upload is refused, and carries on with the next file', async () => {
    await spoolWrite(A, Buffer.from('1'))
    await spoolWrite(B, Buffer.from('2'))
    const t = Date.now()
    fs.utimesSync(path.join(dir, ...A.split('/')), new Date(t - 2000), new Date(t - 2000))
    state.bucket.failWhen = (name, key) =>
      name === 'PutObjectCommand' && key === A ? httpError('AccessDenied', 403) : null

    const r = await flushSpool()

    expect(r).toMatchObject({ moved: 1, failed: 1, reachable: true })
    expect(await spoolHas(A)).toBe(true)
    expect(await spoolHas(B)).toBe(false)
    expect(state.bucket.objects.has(B)).toBe(true)
  })

  it('a bucket that refuses the very first check (bad key, wrong bucket) is reported and nothing is touched', async () => {
    await spoolWrite(A, Buffer.from('1'))
    state.bucket.failWith = httpError('InvalidAccessKeyId', 403)

    const r = await flushSpool()

    expect(r).toEqual({ waiting: 1, moved: 0, failed: 1, reachable: true })
    expect(await spoolHas(A)).toBe(true)
    expect(storageRecentlyDown()).toBe(false) // a configuration error is not an outage
  })

  it('skips a file that was deleted while the run was going', async () => {
    await spoolWrite(A, Buffer.from('1'))
    state.bucket.failWhen = (name) => {
      if (name === 'HeadBucketCommand') {
        fs.rmSync(path.join(dir, ...A.split('/'))) // deleted right after the check
      }
      return null
    }

    const r = await flushSpool()

    expect(r).toMatchObject({ moved: 0, failed: 0 })
    expect(state.bucket.objects.size).toBe(0)
  })
})

describe('recovery', () => {
  it('a successful run clears the "provider is down" memory so new uploads use the bucket again', async () => {
    await spoolWrite(A, Buffer.from('1'))
    markStorageDown()
    expect(storageRecentlyDown()).toBe(true)

    await flushSpool()

    expect(storageRecentlyDown()).toBe(false)
  })
})
