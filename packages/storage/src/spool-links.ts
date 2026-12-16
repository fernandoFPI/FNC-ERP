// Download links for files that are waiting in the disk spool. A file in the
// bucket is opened through a presigned URL; a spooled file needs the equivalent:
// a link that works without a login header (it is opened in a new tab or an
// <img>), proves it was issued by the server, and stops working after a while.
//
// The link is HMAC-signed with a key derived from the server's own secret, covers
// the file key, name, disposition and expiry, and is only issued by code that has
// already checked the caller's access to the file (the same place that would have
// made a presigned URL). It is relative, so it follows whatever address the app
// is opened from.

import crypto from 'crypto'

export type SpoolDisposition = 'attachment' | 'inline'

function signingKey(): Buffer {
  const encryptionKey = process.env['ENCRYPTION_KEY']
  const secret =
    encryptionKey !== undefined && encryptionKey !== '' ? encryptionKey : process.env['JWT_SECRET']
  if (secret === undefined || secret === '')
    throw new Error('No server secret is configured to sign file links')
  return crypto.createHash('sha256').update(`fnc-spool-link:${secret}`).digest()
}

function sign(fileKey: string, filename: string, disposition: string, expires: number): string {
  return crypto
    .createHmac('sha256', signingKey())
    .update([fileKey, filename, disposition, String(expires)].join('\n'))
    .digest('hex')
}

export function buildSpoolDownloadUrl(
  fileKey: string,
  filename: string,
  disposition: SpoolDisposition,
  ttlSeconds: number,
  nowMs: number = Date.now(),
): string {
  const expires = Math.floor(nowMs / 1000) + ttlSeconds
  const query = new URLSearchParams({
    k: fileKey,
    n: filename,
    d: disposition,
    e: String(expires),
    s: sign(fileKey, filename, disposition, expires),
  })
  return `/api/v1/files/spool?${query.toString()}`
}

export interface VerifiedSpoolLink {
  fileKey: string
  filename: string
  disposition: SpoolDisposition
}

// Returns the link's contents when it is genuine and not expired, otherwise null.
export function verifySpoolLink(
  query: Record<string, unknown>,
  nowMs: number = Date.now(),
): VerifiedSpoolLink | null {
  const { k, n, d, e, s } = query
  if (
    typeof k !== 'string' ||
    typeof n !== 'string' ||
    typeof d !== 'string' ||
    typeof e !== 'string' ||
    typeof s !== 'string'
  ) {
    return null
  }
  if (d !== 'attachment' && d !== 'inline') return null
  if (!/^\d{1,12}$/.test(e)) return null
  const expires = Number(e)
  if (expires * 1000 < nowMs) return null

  const expected = Buffer.from(sign(k, n, d, expires), 'hex')
  let given: Buffer
  try {
    given = Buffer.from(s, 'hex')
  } catch {
    return null
  }
  if (given.length !== expected.length) return null
  if (!crypto.timingSafeEqual(given, expected)) return null

  return { fileKey: k, filename: n, disposition: d }
}
