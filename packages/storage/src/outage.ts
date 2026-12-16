// What counts as "the storage provider cannot be reached", and a short memory of
// it. When the provider is down every request would otherwise wait for its own
// connection timeout before failing, so after one failure the process remembers
// it for a minute and sends new uploads straight to the disk spool (spool.ts).

export class StorageUnavailableError extends Error {
  override readonly name = 'StorageUnavailableError'
  readonly original: unknown

  constructor(original?: unknown) {
    super('File storage is temporarily unavailable. Please try again in a few minutes.')
    this.original = original
  }
}

// Network-level failures: the request never got an answer.
const NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
])

// Errors the S3 protocol itself uses for "the service is not available".
const SERVICE_NAMES = new Set([
  'TimeoutError',
  'ServiceUnavailable',
  'InternalError',
  'SlowDown',
  'RequestTimeout',
])

interface ErrorLike {
  code?: unknown
  name?: unknown
  cause?: unknown
  errors?: unknown
  $metadata?: { httpStatusCode?: unknown }
}

// Walks the error, its `cause` and the members of an AggregateError (a connect
// attempt to several addresses reports one member per address), a few levels deep.
export function isConnectivityError(err: unknown, depth = 0): boolean {
  if (err === null || typeof err !== 'object' || depth > 4) return false
  const e = err as ErrorLike

  if (typeof e.code === 'string' && NETWORK_CODES.has(e.code)) return true
  if (typeof e.name === 'string' && SERVICE_NAMES.has(e.name)) return true

  // 5xx from the provider = maintenance or an outage on their side. 4xx (bad key,
  // missing bucket, signature) is a configuration problem and must stay an error.
  const status = e.$metadata?.httpStatusCode
  if (typeof status === 'number' && status >= 500) return true

  if (isConnectivityError(e.cause, depth + 1)) return true
  if (Array.isArray(e.errors)) {
    return e.errors.some((member: unknown) => isConnectivityError(member, depth + 1))
  }
  return false
}

function cooldownMs(): number {
  const raw = Number(process.env['STORAGE_DOWN_COOLDOWN_MS'])
  return Number.isFinite(raw) && raw >= 0 && process.env['STORAGE_DOWN_COOLDOWN_MS'] !== undefined
    ? raw
    : 60_000
}

let downUntil = 0

export function markStorageDown(now: number = Date.now()): void {
  downUntil = now + cooldownMs()
}

export function markStorageUp(): void {
  downUntil = 0
}

export function storageRecentlyDown(now: number = Date.now()): boolean {
  return now < downUntil
}
