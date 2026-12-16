import { Router, type IRouter } from 'express'
import { asyncHandler, query } from '@fnc-erp/db'
import { downloadBuffer, StorageUnavailableError, verifySpoolLink } from '@fnc-erp/storage'
import { logger } from '@fnc-erp/logger'

// GET /api/v1/files/spool?k=&n=&d=&e=&s=
//
// Download of a file that is still waiting in the server's disk spool because the
// storage provider could not be reached when it was uploaded (packages/storage,
// spool.ts). It is mounted BEFORE the login middleware: like a presigned bucket URL
// it is opened by a plain browser request (a new tab, an <img>) that carries no
// Authorization header. What authorises it is the signature: the link was made by
// generateDownloadUrl, which callers only reach after their own company and
// permission checks, and it names the exact file and expires.
export const spoolDownloadRouter: IRouter = Router()

// A browser may show these inline; anything else is always offered as a download,
// so an uploaded file can never run as a page of ours.
const INLINE_TYPES = /^(application\/pdf|image\/(png|jpe?g|gif|webp))$/i

function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
  const plain = filename.replace(/["\\\r\n]/g, '_')
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

spoolDownloadRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const link = verifySpoolLink(req.query)
    if (!link) {
      res.status(403).json({
        success: false,
        error: { code: 'LINK_INVALID', message: 'This download link is not valid or has expired.' },
      })
      return
    }

    let buffer: Buffer
    try {
      buffer = await downloadBuffer(link.fileKey)
    } catch (err) {
      if (err instanceof StorageUnavailableError) {
        res
          .status(503)
          .json({ success: false, error: { code: 'STORAGE_UNAVAILABLE', message: err.message } })
        return
      }
      // The file was copied to the bucket and removed from the spool between the link
      // being made and used, or never existed: both read as "not found" here.
      logger.warn({ err, fileKey: link.fileKey }, 'spool download: file could not be read')
      res
        .status(404)
        .json({ success: false, error: { code: 'FILE_NOT_FOUND', message: 'File not found' } })
      return
    }

    const stored = await query<{ mime_type: string }>(
      `SELECT mime_type FROM files WHERE file_key = $1 AND status <> 'deleted' LIMIT 1`,
      [link.fileKey],
    )
    const mime = stored.rows[0]?.mime_type ?? 'application/octet-stream'
    const kind = link.disposition === 'inline' && INLINE_TYPES.test(mime) ? 'inline' : 'attachment'

    res.setHeader('Content-Type', mime)
    res.setHeader('Content-Disposition', contentDisposition(kind, link.filename))
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(buffer)
  }),
)
