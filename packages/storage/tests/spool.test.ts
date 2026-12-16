import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  resolveSpoolPath,
  spoolDir,
  spoolHas,
  spoolList,
  spoolRead,
  spoolRemove,
  spoolStats,
  spoolWrite,
} from '../src/spool.js'
import { buildSpoolDownloadUrl, verifySpoolLink } from '../src/spool-links.js'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnc-spool-test-'))
  process.env['FILE_SPOOL_DIR'] = dir
})

afterEach(() => {
  delete process.env['FILE_SPOOL_DIR']
  fs.rmSync(dir, { recursive: true, force: true })
})

const KEY = 'company-1/attachment/2026/12/abc-receipt.pdf'

describe('the disk spool', () => {
  it('writes a file under its key and reads the same bytes back', async () => {
    const bytes = Buffer.from([0, 1, 2, 250, 255])
    await spoolWrite(KEY, bytes)
    expect(await spoolHas(KEY)).toBe(true)
    expect((await spoolRead(KEY))?.equals(bytes)).toBe(true)
    expect(fs.existsSync(path.join(dir, ...KEY.split('/')))).toBe(true)
  })

  it('answers "not there" for a file that is not spooled', async () => {
    expect(await spoolHas(KEY)).toBe(false)
    expect(await spoolRead(KEY)).toBeNull()
    expect(await spoolRemove(KEY)).toBe(false)
  })

  it('removes a file and says whether there was one', async () => {
    await spoolWrite(KEY, Buffer.from('x'))
    expect(await spoolRemove(KEY)).toBe(true)
    expect(await spoolHas(KEY)).toBe(false)
  })

  it('leaves no temporary file behind after a write', async () => {
    await spoolWrite(KEY, Buffer.from('hello'))
    const names = fs.readdirSync(path.dirname(path.join(dir, ...KEY.split('/'))))
    expect(names).toEqual(['abc-receipt.pdf'])
  })

  it('overwrites a key written twice', async () => {
    await spoolWrite(KEY, Buffer.from('first'))
    await spoolWrite(KEY, Buffer.from('second'))
    expect((await spoolRead(KEY))?.toString()).toBe('second')
  })

  it('lists complete files only, oldest first, with forward-slash keys', async () => {
    await spoolWrite('c/a/2026/12/one.pdf', Buffer.from('1'))
    await spoolWrite('c/a/2026/12/two.pdf', Buffer.from('2'))
    // a half-written file from a crashed process must not be offered for copying
    fs.writeFileSync(path.join(dir, 'c', 'a', '2026', '12', 'three.pdf.part-99-1'), 'half')
    const old = new Date(Date.now() - 60_000)
    fs.utimesSync(path.join(dir, 'c', 'a', '2026', '12', 'two.pdf'), old, old)

    expect(await spoolList()).toEqual(['c/a/2026/12/two.pdf', 'c/a/2026/12/one.pdf'])
  })

  it('lists nothing when the folder does not exist yet', async () => {
    fs.rmSync(dir, { recursive: true, force: true })
    expect(await spoolList()).toEqual([])
    expect(await spoolStats()).toEqual({ files: 0, bytes: 0 })
  })

  it('counts files and bytes', async () => {
    await spoolWrite('c/a/one', Buffer.alloc(10))
    await spoolWrite('c/a/two', Buffer.alloc(32))
    expect(await spoolStats()).toEqual({ files: 2, bytes: 42 })
  })

  it('refuses a key that would leave the folder', async () => {
    for (const bad of ['../outside.txt', 'a/../../outside.txt', '..', '.', '']) {
      expect(() => resolveSpoolPath(bad), bad).toThrow(/invalid file key/i)
    }
    await expect(spoolWrite('../escape.txt', Buffer.from('x'))).rejects.toThrow(/invalid file key/i)
    expect(fs.existsSync(path.join(dir, '..', 'escape.txt'))).toBe(false)
  })

  it('is next to the repository root by default, and FILE_SPOOL_DIR overrides it', () => {
    expect(spoolDir()).toBe(path.resolve(dir))
    delete process.env['FILE_SPOOL_DIR']
    expect(path.basename(spoolDir())).toBe('storage-spool')
  })
})

describe('signed links to spooled files', () => {
  const SECRET = 'a'.repeat(64)
  const NOW = 1_800_000_000_000

  beforeEach(() => {
    process.env['ENCRYPTION_KEY'] = SECRET
  })
  afterEach(() => {
    delete process.env['ENCRYPTION_KEY']
    delete process.env['JWT_SECRET']
  })

  function parse(url: string): Record<string, string> {
    const q = new URL(url, 'http://app.test').searchParams
    return Object.fromEntries(q.entries())
  }

  it('is a relative link to the gateway that carries the key, name and expiry', () => {
    const url = buildSpoolDownloadUrl(KEY, 'Vendor receipt.pdf', 'attachment', 900, NOW)
    expect(url.startsWith('/api/v1/files/spool?')).toBe(true)
    const q = parse(url)
    expect(q['k']).toBe(KEY)
    expect(q['n']).toBe('Vendor receipt.pdf')
    expect(q['d']).toBe('attachment')
    expect(q['e']).toBe(String(NOW / 1000 + 900))
  })

  it('verifies a genuine link and returns what it was made for', () => {
    const q = parse(buildSpoolDownloadUrl(KEY, 'a b&c.pdf', 'inline', 900, NOW))
    expect(verifySpoolLink(q, NOW + 1000)).toEqual({
      fileKey: KEY,
      filename: 'a b&c.pdf',
      disposition: 'inline',
    })
  })

  it('stops working after it expires', () => {
    const q = parse(buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW))
    expect(verifySpoolLink(q, NOW + 899_000)).not.toBeNull()
    expect(verifySpoolLink(q, NOW + 901_000)).toBeNull()
  })

  it.each([
    ['another file', { k: 'company-2/attachment/2026/12/other.pdf' }],
    ['another name', { n: 'passwords.pdf' }],
    ['another disposition', { d: 'inline' }],
    ['a later expiry', { e: String(NOW / 1000 + 999_999) }],
    ['a different signature', { s: 'f'.repeat(64) }],
    ['a short signature', { s: 'ab' }],
    ['a non-hex signature', { s: 'zz'.repeat(32) }],
  ])('refuses a link with %s', (_label, change) => {
    const q = { ...parse(buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW)), ...change }
    expect(verifySpoolLink(q, NOW + 1000)).toBeNull()
  })

  it('refuses a link with a missing or malformed part', () => {
    const good = parse(buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW))
    for (const name of ['k', 'n', 'd', 'e', 's']) {
      const q: Record<string, unknown> = { ...good }
      delete q[name]
      expect(verifySpoolLink(q, NOW + 1000), `without ${name}`).toBeNull()
    }
    expect(verifySpoolLink({ ...good, e: 'soon' }, NOW + 1000)).toBeNull()
    expect(verifySpoolLink({ ...good, d: 'execute' }, NOW + 1000)).toBeNull()
    expect(verifySpoolLink({ ...good, k: ['a', 'b'] }, NOW + 1000)).toBeNull()
  })

  it('a link signed on one server does not work on a server with another secret', () => {
    const q = parse(buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW))
    process.env['ENCRYPTION_KEY'] = 'b'.repeat(64)
    expect(verifySpoolLink(q, NOW + 1000)).toBeNull()
  })

  it('falls back to JWT_SECRET when there is no encryption key, and refuses to sign with neither', () => {
    delete process.env['ENCRYPTION_KEY']
    process.env['JWT_SECRET'] = 'j'.repeat(40)
    const q = parse(buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW))
    expect(verifySpoolLink(q, NOW + 1000)).not.toBeNull()

    delete process.env['JWT_SECRET']
    expect(() => buildSpoolDownloadUrl(KEY, 'a.pdf', 'attachment', 900, NOW)).toThrow(/secret/i)
  })
})
