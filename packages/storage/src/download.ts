import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { getB2Client, getBucket } from './client.js'
import { spoolHas } from './spool.js'
import { buildSpoolDownloadUrl } from './spool-links.js'

function isDevMode(): boolean {
  return process.env['B2_KEY_ID'] === 'dev-placeholder' || !process.env['B2_KEY_ID']
}

export interface DownloadUrlResponse {
  downloadUrl: string
  expiresInSeconds: number
  filename: string
}

export async function generateDownloadUrl(
  fileKey: string,
  originalFilename: string,
  disposition: 'attachment' | 'inline' = 'attachment',
): Promise<DownloadUrlResponse> {
  if (isDevMode()) {
    const gatewayUrl = process.env['GATEWAY_PUBLIC_URL'] ?? 'http://localhost:3000'
    const suffix = disposition === 'inline' ? '?disposition=inline' : ''
    return {
      downloadUrl: `${gatewayUrl}/api/v1/files/dev-uploads/${fileKey}${suffix}`,
      expiresInSeconds: 86400,
      filename: originalFilename,
    }
  }

  const ttl = parseInt(process.env['PRESIGNED_URL_TTL_SECONDS'] ?? '900')

  // A file that is still waiting in the server's disk spool is not in the bucket
  // yet, so a presigned URL would point at nothing. Hand out a signed link to the
  // gateway instead (see spool-links.ts); it is made under the same access check
  // the caller already passed to get here.
  if (await spoolHas(fileKey)) {
    return {
      downloadUrl: buildSpoolDownloadUrl(fileKey, originalFilename, disposition, ttl),
      expiresInSeconds: ttl,
      filename: originalFilename,
    }
  }

  const command = new GetObjectCommand({
    Bucket: await getBucket(),
    Key: fileKey,
    ResponseContentDisposition: `${disposition}; filename="${originalFilename}"`,
  })

  const downloadUrl = await getSignedUrl(await getB2Client(), command, { expiresIn: ttl })

  return { downloadUrl, expiresInSeconds: ttl, filename: originalFilename }
}
