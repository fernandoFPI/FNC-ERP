import { DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getB2Client, getBucket } from './client.js'
import { isConnectivityError } from './outage.js'
import { spoolRemove } from './spool.js'
import { logger } from '@fnc-erp/logger'

export async function deleteFile(fileKey: string): Promise<void> {
  // A file that is still in the disk spool is removed from it first. If it never
  // reached the bucket there is nothing there to delete.
  const wasSpooled = await spoolRemove(fileKey)

  try {
    const command = new DeleteObjectCommand({ Bucket: await getBucket(), Key: fileKey })
    await (await getB2Client()).send(command)
    logger.info({ fileKey }, 'file deleted from B2')
  } catch (err) {
    if (wasSpooled && isConnectivityError(err)) {
      logger.info({ fileKey }, 'spooled file removed; storage unreachable, nothing to delete there')
      return
    }
    logger.error({ err, fileKey }, 'failed to delete file from B2')
    throw err
  }
}
