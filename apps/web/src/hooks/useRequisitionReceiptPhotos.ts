// The receipt photos a requisition already has on its purchases, one entry per attachment, with a signed link to show it. Used by the
// organizer review's "attach a receipt" dialog so a purchase can reuse the bill that covers several items (playbook #140). Read one
// purchase at a time (a few per requisition), only while `enabled`; a purchase or a link that cannot be read is skipped, never an error.

import { useEffect, useState } from 'react'
import { useApolloClient } from '@apollo/client'
import { ENTITY_ATTACHMENTS_QUERY, FILE_DOWNLOAD_URL_QUERY } from '../graphql/hr'

export interface ExistingReceiptPhoto {
  /** The attachment's id: what the server is asked to reuse. */
  attachmentId: string
  fileId: string
  purchaseId: string
  /** Where the photo is now: the purchase's line and vendor. */
  caption: string
  filename: string
  mimeType: string
  /** A signed link to show it, or null when none could be made. */
  url: string | null
}

interface AttachmentRow {
  id: string
  file: { id: string; originalFilename: string; mimeType: string }
}

export function useRequisitionReceiptPhotos(
  purchases: readonly { id: string; caption: string }[],
  enabled: boolean,
): { photos: ExistingReceiptPhoto[]; loading: boolean } {
  const client = useApolloClient()
  const [photos, setPhotos] = useState<ExistingReceiptPhoto[]>([])
  const [loading, setLoading] = useState(false)
  // the purchases are rebuilt on every render of the page: depend on what they say, not on the array
  const key = purchases.map((p) => `${p.id}|${p.caption}`).join('\n')

  useEffect(() => {
    if (!enabled) return
    const run = { cancelled: false }
    setLoading(true)
    void (async () => {
      const lists = await Promise.all(
        purchases.map(async (p) => {
          try {
            const res = await client.query<{ entityAttachments: AttachmentRow[] }>({
              query: ENTITY_ATTACHMENTS_QUERY,
              variables: { entityType: 'po_line_purchase', entityId: p.id },
              fetchPolicy: 'network-only',
            })
            return res.data.entityAttachments.map((a) => ({ a, p }))
          } catch {
            return []
          }
        }),
      )
      const found = await Promise.all(
        lists.flat().map(async ({ a, p }): Promise<ExistingReceiptPhoto> => {
          let url: string | null = null
          try {
            const res = await client.query<{ fileDownloadUrl: { downloadUrl: string } }>({
              query: FILE_DOWNLOAD_URL_QUERY,
              variables: { fileId: a.file.id },
              fetchPolicy: 'network-only',
            })
            url = res.data.fileDownloadUrl.downloadUrl
          } catch {
            url = null
          }
          return {
            attachmentId: a.id,
            fileId: a.file.id,
            purchaseId: p.id,
            caption: p.caption,
            filename: a.file.originalFilename,
            mimeType: a.file.mimeType,
            url,
          }
        }),
      )
      if (!run.cancelled) {
        setPhotos(found)
        setLoading(false)
      }
    })()
    return () => {
      run.cancelled = true
    }
  }, [client, enabled, key])

  return { photos, loading }
}
