// A folder on the server's own disk that holds files the storage provider could
// not take. Nothing here is a second storage system: a file sits here only until
// flushSpool (flush.ts) has copied it to the bucket and checked the copy.
//
// The folder is the same for every process (gateway, worker) because it is derived
// from where this package lives, unless FILE_SPOOL_DIR says otherwise. It is
// git-ignored, so a deploy (git reset --hard) leaves it alone.

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const PART_MARK = '.part-'

export function spoolDir(): string {
  const fromEnv = process.env['FILE_SPOOL_DIR']
  if (fromEnv) return path.resolve(fromEnv)
  // packages/storage/{src|dist}/spool.* -> repository root
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(here, '..', '..', '..', 'storage-spool')
}

// A file key is made by the server (company/category/year/month/id-name), but
// anything that reaches the disk is checked once more: it must stay inside the folder.
export function resolveSpoolPath(fileKey: string): string {
  const root = spoolDir()
  const full = path.resolve(root, fileKey)
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Invalid file key')
  }
  if (full === root) throw new Error('Invalid file key')
  return full
}

export async function spoolWrite(fileKey: string, buffer: Buffer): Promise<void> {
  const dest = resolveSpoolPath(fileKey)
  await fs.promises.mkdir(path.dirname(dest), { recursive: true })
  // Written under a temporary name and renamed, so a reader never sees half a file
  // and a crash never leaves one that looks complete.
  const tmp = `${dest}${PART_MARK}${process.pid}-${Date.now()}`
  await fs.promises.writeFile(tmp, buffer)
  await fs.promises.rename(tmp, dest)
}

export async function spoolRead(fileKey: string): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(resolveSpoolPath(fileKey))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

export async function spoolHas(fileKey: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(resolveSpoolPath(fileKey))
    return stat.isFile()
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw err
  }
}

export async function spoolRemove(fileKey: string): Promise<boolean> {
  try {
    await fs.promises.unlink(resolveSpoolPath(fileKey))
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

// Every complete file in the folder, as keys (forward slashes), oldest first.
export async function spoolList(): Promise<string[]> {
  const root = spoolDir()
  const found: { key: string; mtimeMs: number }[] = []

  async function walk(dir: string): Promise<void> {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
      throw err
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile() && !entry.name.includes(PART_MARK)) {
        const stat = await fs.promises.stat(full)
        found.push({
          key: path.relative(root, full).split(path.sep).join('/'),
          mtimeMs: stat.mtimeMs,
        })
      }
    }
  }

  await walk(root)
  return found.sort((a, b) => a.mtimeMs - b.mtimeMs).map((f) => f.key)
}

export async function spoolStats(): Promise<{ files: number; bytes: number }> {
  const keys = await spoolList()
  let bytes = 0
  for (const key of keys) {
    try {
      bytes += (await fs.promises.stat(resolveSpoolPath(key))).size
    } catch {
      // removed while counting
    }
  }
  return { files: keys.length, bytes }
}
