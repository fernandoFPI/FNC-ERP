// A stand-in for the S3 client used by the storage tests: it keeps objects in a
// Map and can be told to fail the way the real provider fails.

export interface FakeBucket {
  objects: Map<string, { body: Buffer; contentType: string | undefined }>
  calls: string[]
  // When set, every command throws this error (the provider is down or refusing).
  failWith: unknown
  // Fails only the commands for which this returns an error.
  failWhen: ((commandName: string, key: string | undefined) => unknown) | null
  // Makes a HeadObject report the wrong size (a half-finished copy).
  headLengthOffset: number
  send: (command: unknown) => Promise<unknown>
}

interface CommandInput {
  Key?: string
  Body?: Buffer
  ContentType?: string
}

export function makeFakeBucket(): FakeBucket {
  const bucket: FakeBucket = {
    objects: new Map(),
    calls: [],
    failWith: null,
    failWhen: null,
    headLengthOffset: 0,
    async send(command: unknown) {
      const c = command as { constructor: { name: string }; input: CommandInput }
      const name = c.constructor.name
      const key = c.input.Key
      bucket.calls.push(key ? `${name}:${key}` : name)

      if (bucket.failWith) throw bucket.failWith
      const conditional = bucket.failWhen?.(name, key)
      if (conditional) throw conditional

      switch (name) {
        case 'HeadBucketCommand':
          return {}
        case 'PutObjectCommand':
          bucket.objects.set(key as string, {
            body: Buffer.from(c.input.Body as Buffer),
            contentType: c.input.ContentType,
          })
          return {}
        case 'HeadObjectCommand': {
          const o = bucket.objects.get(key as string)
          if (!o) throw Object.assign(new Error('NotFound'), { name: 'NotFound' })
          return { ContentLength: o.body.length + bucket.headLengthOffset }
        }
        case 'GetObjectCommand': {
          const o = bucket.objects.get(key as string)
          if (!o) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
          return { Body: { transformToByteArray: async () => new Uint8Array(o.body) } }
        }
        case 'DeleteObjectCommand':
          bucket.objects.delete(key as string)
          return {}
        default:
          throw new Error(`fake bucket: unexpected command ${name}`)
      }
    },
  }
  return bucket
}

export function timeoutError(): Error {
  return Object.assign(new Error('connect ETIMEDOUT 162.43.149.67:443'), { code: 'ETIMEDOUT' })
}

export function httpError(name: string, status: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } })
}
