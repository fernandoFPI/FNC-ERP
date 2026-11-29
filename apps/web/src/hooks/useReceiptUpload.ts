// Uploads one receipt file (ask for an upload URL, send the bytes) and gives back its file id, ready to attach to a purchase. Shared by
// the organizer review's "add an item" form and its "attach a receipt" dialog so the two cannot drift (playbook #140). It throws with
// the server's own message when the upload is refused; callers turn that into a toast.

import { useMutation } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../store/authStore'
import { REQUEST_UPLOAD_URL } from '../graphql/procurement'
import { uploadMimeType } from '../lib/uploadMimeType'

export function useReceiptUpload(): (file: File) => Promise<string> {
  const { t } = useTranslation()
  const accessToken = useAuthStore((s) => s.accessToken)
  const [requestUploadUrl] = useMutation<{ requestUploadUrl: { fileId: string } }>(
    REQUEST_UPLOAD_URL,
  )

  return async function upload(file: File): Promise<string> {
    const { data } = await requestUploadUrl({
      variables: {
        filename: file.name,
        mimeType: uploadMimeType(file),
        sizeBytes: file.size,
        category: 'attachment',
      },
    })
    const fileId = data?.requestUploadUrl.fileId
    if (!fileId) throw new Error(t('req.bought.couldNotPrepareUpload'))
    const apiBase = import.meta.env.VITE_API_URL
    const res = await fetch(`${apiBase}/api/v1/files/${fileId}/content`, {
      method: 'POST',
      body: file,
      headers: {
        'Content-Type': uploadMimeType(file),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      throw new Error(body.error?.message ?? res.statusText)
    }
    return fileId
  }
}
