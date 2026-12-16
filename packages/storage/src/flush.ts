// Copies the files waiting in the disk spool (spool.ts) to the bucket once the
// storage provider answers again. A spooled file is deleted from disk only after
// the bucket has confirmed it holds the same number of bytes, so a failed or
// half-finished copy leaves the file where it is for the next run.

import { HeadBucketCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { logger } from '@fnc-erp/logger'
import { getB2Client, getBucket } from './client.js'
import { isConnectivityError, markStorageDown, markStorageUp } from './outage.js'
import { spoolList, spoolRead, spoolRemove } from './spool.js'

export interface FlushResult {
  // Files found in the spool when the run started.
  waiting: number
  // Copied, verified and removed from disk during this run.
  moved: number
  // Left in the spool because they could not be copied (will be tried again).
  failed: number
  // False when the provider could not be reached at all; nothing was attempted.
  reachable: boolean
}

export interface FlushOptions {
  // At most this many files per run, oldest first. Keeps one run short.
  limit?: number
  // The content type to store each file with. The gateway keeps it in the files
  // table; the spool itself only holds bytes.
  contentTypeFor?: (fileKey: string) => Promise<string | null | undefined>
}

const EXTENSION_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.zip': 'application/zip',
}

function guessContentType(fileKey: string): string {
  const dot = fileKey.lastIndexOf('.')
  const ext = dot >= 0 ? fileKey.slice(dot).toLowerCase() : ''
  return EXTENSION_TYPES[ext] ?? 'application/octet-stream'
}

export async function flushSpool(options: FlushOptions = {}): Promise<FlushResult> {
  const keys = await spoolList()
  const result: FlushResult = { waiting: keys.length, moved: 0, failed: 0, reachable: true }
  if (keys.length === 0) return result

  const client = await getB2Client()
  const bucket = await getBucket()

  // One cheap request first: if the provider is still down there is no point
  // trying every file (each would wait for its own timeout).
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }))
  } catch (err) {
    if (isConnectivityError(err)) {
      markStorageDown()
      result.reachable = false
      return result
    }
    // A configuration problem (bad key, wrong bucket): not an outage, and not
    // something a retry will fix, so say so loudly and leave the files alone.
    logger.error({ err }, 'disk spool cannot be flushed: the bucket refused the request')
    result.failed = keys.length
    return result
  }
  markStorageUp()

  const limit = options.limit ?? 25
  for (const fileKey of keys.slice(0, limit)) {
    try {
      const buffer = await spoolRead(fileKey)
      if (!buffer) continue // removed meanwhile (the file was deleted)

      const contentType = (await options.contentTypeFor?.(fileKey)) ?? guessContentType(fileKey)

      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: fileKey,
          Body: buffer,
          ContentType: contentType,
          ContentLength: buffer.length,
        }),
      )

      const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: fileKey }))
      if (head.ContentLength !== buffer.length) {
        throw new Error(
          `bucket holds ${head.ContentLength ?? 'no'} bytes for ${fileKey}, expected ${buffer.length}`,
        )
      }

      await spoolRemove(fileKey)
      result.moved += 1
      logger.info({ fileKey, bytes: buffer.length }, 'spooled file copied to the bucket')
    } catch (err) {
      if (isConnectivityError(err)) {
        // The provider went away again mid-run: stop, the rest waits.
        markStorageDown()
        result.reachable = false
        result.failed += keys.length - result.moved - result.failed
        return result
      }
      result.failed += 1
      logger.error({ err, fileKey }, 'could not copy a spooled file to the bucket')
    }
  }

  return result
}
