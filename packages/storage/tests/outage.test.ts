import { afterEach, describe, expect, it } from 'vitest'
import {
  isConnectivityError,
  markStorageDown,
  markStorageUp,
  storageRecentlyDown,
  StorageUnavailableError,
} from '../src/outage.js'

function withCode(code: string): Error {
  return Object.assign(new Error('boom'), { code })
}

function withStatus(name: string, httpStatusCode: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode } })
}

describe('isConnectivityError: what counts as "the provider cannot be reached"', () => {
  it.each([
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'EPIPE',
    'UND_ERR_CONNECT_TIMEOUT',
  ])('network code %s is an outage', (code) => {
    expect(isConnectivityError(withCode(code))).toBe(true)
  })

  it('the SDK TimeoutError is an outage', () => {
    const e = new Error('Connection timed out after 5000 ms')
    e.name = 'TimeoutError'
    expect(isConnectivityError(e)).toBe(true)
  })

  it('a 503 from the provider (their maintenance) is an outage', () => {
    expect(isConnectivityError(withStatus('ServiceUnavailable', 503))).toBe(true)
    expect(isConnectivityError(withStatus('UnknownError', 500))).toBe(true)
  })

  it('finds the cause inside a wrapped error', () => {
    const outer = Object.assign(new Error('request failed'), { cause: withCode('ETIMEDOUT') })
    expect(isConnectivityError(outer)).toBe(true)
  })

  it('finds a member of an AggregateError (one connect attempt per address)', () => {
    const agg = Object.assign(new Error('all failed'), {
      errors: [new Error('nothing'), withCode('ECONNREFUSED')],
    })
    expect(isConnectivityError(agg)).toBe(true)
  })

  it('a wrong key, missing bucket or bad signature is NOT an outage (it must stay an error)', () => {
    expect(isConnectivityError(withStatus('InvalidAccessKeyId', 403))).toBe(false)
    expect(isConnectivityError(withStatus('AccessDenied', 403))).toBe(false)
    expect(isConnectivityError(withStatus('NoSuchBucket', 404))).toBe(false)
    expect(isConnectivityError(withStatus('SignatureDoesNotMatch', 403))).toBe(false)
  })

  it('ordinary errors and non-errors are not outages', () => {
    expect(isConnectivityError(new Error('something else'))).toBe(false)
    expect(isConnectivityError('ETIMEDOUT')).toBe(false)
    expect(isConnectivityError(null)).toBe(false)
    expect(isConnectivityError(undefined)).toBe(false)
  })

  it('does not loop on an error that is its own cause', () => {
    const e: Error & { cause?: unknown } = new Error('loop')
    e.cause = e
    expect(isConnectivityError(e)).toBe(false)
  })
})

describe('the short memory of an outage', () => {
  afterEach(() => {
    markStorageUp()
    delete process.env['STORAGE_DOWN_COOLDOWN_MS']
  })

  it('is down for a minute after a failure, then tries again', () => {
    const t0 = 1_000_000
    markStorageDown(t0)
    expect(storageRecentlyDown(t0 + 1)).toBe(true)
    expect(storageRecentlyDown(t0 + 59_999)).toBe(true)
    expect(storageRecentlyDown(t0 + 60_000)).toBe(false)
  })

  it('a success clears it at once', () => {
    markStorageDown()
    expect(storageRecentlyDown()).toBe(true)
    markStorageUp()
    expect(storageRecentlyDown()).toBe(false)
  })

  it('the length can be set in the environment (and a bad value falls back to a minute)', () => {
    const t0 = 5_000_000
    process.env['STORAGE_DOWN_COOLDOWN_MS'] = '1000'
    markStorageDown(t0)
    expect(storageRecentlyDown(t0 + 999)).toBe(true)
    expect(storageRecentlyDown(t0 + 1000)).toBe(false)

    process.env['STORAGE_DOWN_COOLDOWN_MS'] = 'nonsense'
    markStorageDown(t0)
    expect(storageRecentlyDown(t0 + 59_999)).toBe(true)
    expect(storageRecentlyDown(t0 + 60_000)).toBe(false)
  })
})

describe('StorageUnavailableError', () => {
  it('has a message a person can act on and keeps the original error', () => {
    const original = withCode('ETIMEDOUT')
    const e = new StorageUnavailableError(original)
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('StorageUnavailableError')
    expect(e.message).toMatch(/temporarily unavailable/i)
    expect(e.message).toMatch(/try again/i)
    expect(e.original).toBe(original)
  })
})
