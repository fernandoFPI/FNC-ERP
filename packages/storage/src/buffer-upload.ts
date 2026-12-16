import { PutObjectCommand } from '@aws-sdk/client-s3'
import { getB2Client, getBucket } from './client.js'
import { logger } from '@fnc-erp/logger'
import { isConnectivityError, markStorageDown, storageRecentlyDown } from './outage.js'
import { spoolWrite } from './spool.js'
import fs from 'fs'
import path from 'path'

function isDevMode(): boolean {
  return process.env['B2_KEY_ID'] === 'dev-placeholder' || !process.env['B2_KEY_ID']
}

export function devUploadsDir(): string {
  return path.resolve(process.cwd(), 'dev-uploads')
}

// Stores a file. If the storage provider cannot be reached (timeout, refused
// connection, 5xx during their maintenance) the file is kept in the server's disk
// spool instead and the call succeeds, so the person's work is not blocked; the
// worker copies it to the bucket when the provider is back (flush.ts). Anything
// else (bad key, missing bucket) is a real error and is thrown as before.
export async function uploadBuffer(
  buffer: Buffer,
  fileKey: string,
  contentType: string,
): Promise<void> {
  if (isDevMode()) {
    const dest = path.join(devUploadsDir(), fileKey)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, buffer)
    logger.info({ fileKey, bytes: buffer.length }, 'dev-mode: buffer saved to local disk')
    return
  }

  // The provider failed a moment ago: do not make this person wait for the same
  // timeout, go straight to the spool. A later upload tries the provider again.
  if (storageRecentlyDown()) {
    await spoolWrite(fileKey, buffer)
    logger.warn(
      { fileKey, bytes: buffer.length },
      'file storage is down: file kept in the disk spool',
    )
    return
  }

  const command = new PutObjectCommand({
    Bucket: await getBucket(),
    Key: fileKey,
    Body: buffer,
    ContentType: contentType,
    ContentLength: buffer.length,
  })

  try {
    await (await getB2Client()).send(command)
    logger.info({ fileKey, bytes: buffer.length }, 'buffer uploaded to B2')
  } catch (err) {
    if (isConnectivityError(err)) {
      markStorageDown()
      await spoolWrite(fileKey, buffer)
      logger.warn(
        { err, fileKey, bytes: buffer.length },
        'file storage unreachable: file kept in the disk spool',
      )
      return
    }
    logger.error({ err, fileKey }, 'failed to upload buffer to B2')
    throw err
  }
}
