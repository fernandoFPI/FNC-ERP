import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getB2Client, getBucket } from './client.js'
import { devUploadsDir } from './buffer-upload.js'
import {
  isConnectivityError,
  markStorageDown,
  storageRecentlyDown,
  StorageUnavailableError,
} from './outage.js'
import { spoolRead } from './spool.js'
import fs from 'fs'
import path from 'path'

function isDevMode(): boolean {
  return process.env['B2_KEY_ID'] === 'dev-placeholder' || !process.env['B2_KEY_ID']
}

// Server-side read of a stored file's bytes. Used to proxy content back through
// the gateway (same-origin) instead of the browser fetching B2 directly, which
// avoids CORS restrictions — the same reason uploads are proxied via uploadBuffer.
//
// A file still waiting in the disk spool is read from there. If the provider cannot
// be reached the error is a StorageUnavailableError (the caller answers 503 with a
// plain message) rather than a raw network error.
export async function downloadBuffer(fileKey: string): Promise<Buffer> {
  if (isDevMode()) {
    return fs.readFileSync(path.join(devUploadsDir(), fileKey))
  }

  const spooled = await spoolRead(fileKey)
  if (spooled) return spooled

  // The provider failed a moment ago: do not make every screen that reads a file wait
  // for the same timeout. A read after the short wait tries the provider again.
  if (storageRecentlyDown()) throw new StorageUnavailableError()

  try {
    const command = new GetObjectCommand({ Bucket: await getBucket(), Key: fileKey })
    const response = await (await getB2Client()).send(command)
    if (!response.Body) throw new Error(`No body returned for file key: ${fileKey}`)
    const bytes = await response.Body.transformToByteArray()
    return Buffer.from(bytes)
  } catch (err) {
    if (isConnectivityError(err)) {
      markStorageDown()
      throw new StorageUnavailableError(err)
    }
    throw err
  }
}
