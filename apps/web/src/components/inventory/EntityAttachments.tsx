import { Trans, useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useMutation, useLazyQuery } from '@apollo/client'
import {
  ENTITY_ATTACHMENTS_QUERY,
  ATTACH_FILE,
  DETACH_FILE,
  FILE_DOWNLOAD_URL_QUERY,
} from '../../graphql/hr'
import { REQUEST_UPLOAD_URL } from '../../graphql/procurement'
import { useTheme } from '../../theme/ThemeContext'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { Input } from '../ui/Input'
import { useToastStore } from '../../store/toastStore'
import { useAuthStore } from '../../store/authStore'
import { distinctByFile } from '../../lib/receiptChoices'
import type { AttachFileMutation, AttachFileMutationVariables, DetachFileMutation, DetachFileMutationVariables, EntityAttachmentsQuery, EntityAttachmentsQueryVariables, FileDownloadUrlQuery, FileDownloadUrlQueryVariables, RequestUploadUrlMutation, RequestUploadUrlMutationVariables } from '../../graphql/generated'

type Attachment = EntityAttachmentsQuery['entityAttachments'][number]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fileIcon(mimeType: string): string {
  if (mimeType === 'application/pdf') return '📄'
  if (mimeType.startsWith('image/')) return '🖼️'
  return '📎'
}

// Lets a printable document (Store Out, Store In, ...) get printed, physically
// signed, then the scanned/photographed copy uploaded back onto the record —
// reuses the same generic document_attachments mechanism as
// EmployeeDocumentsTab, just pointed at whichever entityType/entityId owns it.
// entityType must be handled in verifyAttachmentEntityOwnershipGW (gateway
// resolvers.ts) or attachment writes for it are unscoped.
export function EntityAttachments({
  entityType,
  entityId,
  recordLabel = 'this record',
  title,
  description,
  uploadButtonLabel,
  category = 'attachment',
  readOnly = false,
  groupBy,
  emptyMessage,
}: {
  entityType: string
  entityId: string
  recordLabel?: string
  title?: string
  description?: string
  uploadButtonLabel?: string
  // Passed through to requestUploadUrl's mime-type allowlist — defaults to
  // the generic 'attachment' category every existing caller relies on.
  category?: string
  // Hides the upload control and each row's Remove button — for showing
  // someone else's attachments (e.g. a buyer's receipt, to a store keeper)
  // without letting the viewer manage files that aren't theirs to manage.
  readOnly?: boolean
  // Splits one merged list into labeled sub-sections by each row's
  // sourceEntityType — for a union list (today, only
  // entityAttachments('purchase_order', ...), which quietly folds in each
  // po_line_purchase's own buyer receipt) so it reads as what it actually
  // is instead of one undifferentiated pile. Upload still always creates a
  // "direct" attachment (this component's own entityType/entityId) — there's
  // no way to upload straight into a po_line_purchase from here. Omit for
  // the normal single-source case (every other caller).
  groupBy?: { match: string; title: string; description?: string }[]
  emptyMessage?: string
}) {
  const { t } = useTranslation()
  const titleText = title ?? t('attach.signedDocuments')
  const uploadButtonText = uploadButtonLabel ?? t('attach.uploadSignedCopy')
  const emptyText = emptyMessage ?? t('attach.noSignedDocumentsYet')
  // Callers pass an English noun phrase ("this PO"); translate it when a key exists.
  const recordText = t(`attach.record.${recordLabel}`, { defaultValue: recordLabel })
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const accessToken = useAuthStore((s) => s.accessToken)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [uploading, setUploading] = useState(false)
  const [uploadLabel, setUploadLabel] = useState('')
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null)
  const [previewTarget, setPreviewTarget] = useState<Attachment | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const { data, loading, refetch } = useQuery<EntityAttachmentsQuery, EntityAttachmentsQueryVariables>(ENTITY_ATTACHMENTS_QUERY, {
    variables: { entityType, entityId },
    fetchPolicy: 'cache-and-network',
  })

  const [requestUploadUrl] = useMutation<RequestUploadUrlMutation, RequestUploadUrlMutationVariables>(REQUEST_UPLOAD_URL)
  const [attachFile] = useMutation<AttachFileMutation, AttachFileMutationVariables>(ATTACH_FILE)
  const [detachFile, { loading: detaching }] = useMutation<DetachFileMutation, DetachFileMutationVariables>(DETACH_FILE)
  const [getDownloadUrl] = useLazyQuery<FileDownloadUrlQuery, FileDownloadUrlQueryVariables>(FILE_DOWNLOAD_URL_QUERY)

  const allAttachments: Attachment[] = data?.entityAttachments ?? []
  // A buyer's receipt is one link per PURCHASE, so one bill used for 20 items is 20 links to ONE file (playbook #209). In the grouped
  // (purchase order) list those fold into one entry that says how many items it covers; every other kind of row is left as it is.
  const folded = groupBy
    ? distinctByFile(allAttachments, (a) =>
        a.sourceEntityType === 'po_line_purchase' ? a.file.id : null,
      )
    : null
  const attachments: Attachment[] = folded ? folded.map((f) => f.row) : allAttachments
  const copiesOf = new Map<string, number>(folded?.map((f) => [f.row.id, f.copies]) ?? [])

  // Image thumbnails — fetched lazily per file since the signed download URL
  // (unlike the file list) isn't returned by ENTITY_ATTACHMENTS_QUERY.
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({})
  const [thumbFailed, setThumbFailed] = useState<Record<string, boolean>>({})

  // A transient failure here (one slow/flaky signed-URL request among a
  // batch fetched in parallel) used to leave that file's thumbnail stuck
  // blank for the rest of the session — the catch block returned null
  // without ever setting thumbFailed, so the file matched neither
  // "has a thumbnail" nor "failed", and nothing ever retried it since this
  // effect only reruns when `data` itself changes. Retrying a few times
  // before giving up on it is what's actually shown as "receipt sometimes
  // not showing" — this fixes the flaky case and still falls back to the
  // file icon for a genuinely missing/broken file.
  async function fetchDownloadUrlWithRetry(
    fileId: string,
    disposition: 'inline' | 'attachment' = 'attachment',
    attempts = 3,
  ): Promise<string | null> {
    for (let i = 0; i < attempts; i++) {
      try {
        const { data: dlData } = await getDownloadUrl({ variables: { fileId, disposition } })
        const url = dlData?.fileDownloadUrl.downloadUrl
        if (url) return url
      } catch {
        // fall through to retry
      }
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)))
    }
    return null
  }

  useEffect(() => {
    const toFetch = attachments.filter(
      (a) => a.file.mimeType.startsWith('image/') && !thumbnails[a.file.id] && !thumbFailed[a.file.id],
    )
    if (toFetch.length === 0) return
    let cancelled = false
    void Promise.all(
      toFetch.map(async (att) => {
        const url = await fetchDownloadUrlWithRetry(att.file.id, 'inline')
        return [att.file.id, url] as const
      }),
    ).then((results) => {
      if (cancelled) return
      const next: Record<string, string> = {}
      const failed: Record<string, boolean> = {}
      for (const [fileId, url] of results) {
        if (url) next[fileId] = url
        else failed[fileId] = true
      }
      if (Object.keys(next).length) setThumbnails((prev) => ({ ...prev, ...next }))
      if (Object.keys(failed).length) setThumbFailed((prev) => ({ ...prev, ...failed }))
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  function openFilePicker() {
    fileInputRef.current?.click()
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setPendingFile(file)
    setUploadLabel('')
    setUploadModalOpen(true)
    e.target.value = ''
  }

  async function handleUpload() {
    if (!pendingFile) return
    setUploading(true)
    try {
      const { data: urlData } = await requestUploadUrl({
        variables: {
          filename: pendingFile.name,
          mimeType: pendingFile.type || 'application/octet-stream',
          sizeBytes: pendingFile.size,
          category,
        },
      })
      if (!urlData) throw new Error(t('attach.failedToRequestUploadUrl'))
      const { fileId } = urlData.requestUploadUrl

      const apiBase = import.meta.env.VITE_API_URL
      const proxyRes = await fetch(`${apiBase}/api/v1/files/${fileId}/content`, {
        method: 'POST',
        body: pendingFile,
        headers: {
          'Content-Type': pendingFile.type || 'application/octet-stream',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
      })
      if (!proxyRes.ok) {
        const errJson = (await proxyRes.json().catch(() => ({}))) as {
          error?: { message?: string }
        }
        throw new Error(errJson.error?.message ?? t('attach.uploadFailed', { reason: proxyRes.statusText }))
      }

      await attachFile({
        variables: {
          fileId,
          entityType,
          entityId,
          label: uploadLabel || `Signed ${recordLabel}`,
        },
      })

      addToast({ type: 'success', message: t('attach.signedDocumentUploaded') })
      setUploadModalOpen(false)
      setPendingFile(null)
      void refetch()
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    } finally {
      setUploading(false)
    }
  }

  // Previewable inline (image shown directly, PDF via an embedded viewer)
  // vs. falling back to Download in the modal for anything else (zip,
  // spreadsheets, ...) that a browser can't render in place.
  function isPreviewable(mimeType: string): boolean {
    return mimeType.startsWith('image/') || mimeType === 'application/pdf'
  }

  async function handlePreview(att: Attachment) {
    setPreviewTarget(att)
    setPreviewUrl(thumbnails[att.file.id] ?? null)
    if (thumbnails[att.file.id]) return
    setPreviewLoading(true)
    try {
      const url = await fetchDownloadUrlWithRetry(att.file.id, 'inline')
      if (!url) throw new Error(t('attach.couldNotLoadFile'))
      setPreviewUrl(url)
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
      setPreviewTarget(null)
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleDownload(fileId: string, filename: string) {
    try {
      const { data: dlData } = await getDownloadUrl({ variables: { fileId } })
      const url = dlData?.fileDownloadUrl.downloadUrl
      if (!url) throw new Error(t('attach.noDownloadUrl'))
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.target = '_blank'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    }
  }

  async function handleDetach() {
    if (!deleteTarget) return
    try {
      // A row listed here isn't necessarily stored under this component's
      // own entityType/entityId — entityAttachments('purchase_order', ...)
      // also unions in each po_line_purchase's own receipt for display.
      // detachFile requires an exact (id, entity_type, entity_id) match, so
      // sending the component's props for one of those always missed —
      // every such row 404'd as "not found" no matter which one you picked.
      const res = await detachFile({
        variables: {
          attachmentId: deleteTarget.id,
          entityType: deleteTarget.sourceEntityType ?? entityType,
          entityId: deleteTarget.sourceEntityId ?? entityId,
        },
      })
      if (res.data?.detachFile) {
        addToast({ type: 'success', message: t('attach.documentRemoved') })
      } else {
        addToast({ type: 'error', message: t('attach.documentWasAlreadyRemoved') })
      }
      setDeleteTarget(null)
      void refetch()
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    }
  }

  function renderRow(att: Attachment, isLast: boolean) {
    // how many purchases this one entry stands for (1 for every ordinary row)
    const sharedBy = copiesOf.get(att.id) ?? 1
    return (
      <div
        key={att.id}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          padding: '12px 16px',
          borderBottom: isLast ? undefined : `1px solid ${theme.border}`,
        }}
      >
        {thumbnails[att.file.id] ? (
          <img
            src={thumbnails[att.file.id]}
            alt=""
            onError={() => {
              setThumbFailed((prev) => ({ ...prev, [att.file.id]: true }))
              setThumbnails((prev) => {
                const next = { ...prev }
                Reflect.deleteProperty(next, att.file.id)
                return next
              })
            }}
            style={{
              width: '40px',
              height: '40px',
              objectFit: 'cover',
              borderRadius: '6px',
              border: `1px solid ${theme.border}`,
              flexShrink: 0,
            }}
          />
        ) : (
          <span
            style={{
              fontSize: '22px',
              width: '40px',
              textAlign: 'center',
              flexShrink: 0,
            }}
          >
            {fileIcon(att.file.mimeType)}
          </span>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '13px',
              fontWeight: 500,
              color: theme.textPrimary,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {att.label ?? att.file.originalFilename}
          </div>
          <div
            style={{
              fontSize: '11px',
              color: theme.textMuted,
              marginTop: '2px',
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <span>{att.file.originalFilename}</span>
            <span>·</span>
            <span>{formatBytes(att.file.sizeBytes)}</span>
            {sharedBy > 1 && (
              <>
                <span>·</span>
                <span style={{ fontWeight: 600 }}>
                  {t('req.bought.receiptUsedForItems', { n: sharedBy })}
                </span>
              </>
            )}
            {att.createdAt && (
              <>
                <span>·</span>
                <span>{att.createdAt.slice(0, 10)}</span>
              </>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
          {isPreviewable(att.file.mimeType) && (
            <Button variant="ghost" size="sm" onClick={() => void handlePreview(att)}>
              {t('attach.preview')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleDownload(att.file.id, att.file.originalFilename)}
          >
            {t('attach.download')}
          </Button>
          {!readOnly && sharedBy === 1 && (
            <Button
              variant="ghost"
              size="sm"
              style={{ color: theme.danger }}
              onClick={() => {
                setDeleteTarget(att)
              }}
            >
              {t('attach.remove')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {!readOnly && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf"
          style={{ display: 'none' }}
          onChange={handleFileChosen}
        />
      )}

      <Card>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 16px',
            borderBottom: `1px solid ${theme.border}`,
          }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: '13px', color: theme.textPrimary }}>
              {titleText} ({attachments.length})
            </div>
            <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '2px' }}>
              {description ??
                t('attach.printHint', { record: recordText })}
            </div>
          </div>
          {!readOnly && (
            <Button variant="primary" size="sm" onClick={openFilePicker}>
              {uploadButtonText}
            </Button>
          )}
        </div>

        {loading && (
          <div
            style={{
              padding: '32px',
              textAlign: 'center',
              color: theme.textMuted,
              fontSize: '13px',
            }}
          >
            {t('attach.loading')}
          </div>
        )}

        {!loading && attachments.length === 0 && (
          <div
            style={{
              padding: '40px',
              textAlign: 'center',
              color: theme.textMuted,
              fontSize: '13px',
            }}
          >
            {emptyText}
          </div>
        )}

        {!loading && attachments.length > 0 && groupBy && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {groupBy.map((g) => {
              const rows = attachments.filter((att) => att.sourceEntityType === g.match)
              if (rows.length === 0) return null
              return (
                <div key={g.match} style={{ borderBottom: `1px solid ${theme.border}` }}>
                  <div style={{ padding: '10px 16px 0' }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: theme.textPrimary }}>
                      {g.title} ({rows.length})
                    </div>
                    {g.description && (
                      <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '1px' }}>
                        {g.description}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {rows.map((att, i) => renderRow(att, i === rows.length - 1))}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!loading && attachments.length > 0 && !groupBy && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {attachments.map((att, i) => renderRow(att, i === attachments.length - 1))}
          </div>
        )}
      </Card>

      {/* Upload modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => {
          setUploadModalOpen(false)
          setPendingFile(null)
        }}
        title={t('attach.uploadSignedDocument')}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setUploadModalOpen(false)
                setPendingFile(null)
              }}
            >
              {t('attach.cancel')}
            </Button>
            <Button variant="primary" onClick={(...args: Parameters<typeof handleUpload>) => void handleUpload(...args)} loading={uploading}>
              {t('attach.upload')}
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {pendingFile && (
            <div
              style={{
                background: theme.bgSurface,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '12px',
                fontSize: '13px',
                color: theme.textSecondary,
              }}
            >
              {fileIcon(pendingFile.type)} <strong>{pendingFile.name}</strong> —{' '}
              {formatBytes(pendingFile.size)}
            </div>
          )}
          <Input field
            label={t('attach.labelOptional')}
            value={uploadLabel}
            onChange={(e) => {
              setUploadLabel(e.target.value)
            }}
            placeholder={t('attach.eGSignedBySiteForeman')}
          />
        </div>
      </Modal>

      {/* Remove confirm */}
      <Modal
        open={!!deleteTarget}
        onClose={() => {
          setDeleteTarget(null)
        }}
        title={t('attach.removeDocument')}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setDeleteTarget(null)
              }}
            >
              {t('attach.cancel')}
            </Button>
            <Button variant="danger" onClick={(...args: Parameters<typeof handleDetach>) => void handleDetach(...args)} loading={detaching}>
              {t('attach.remove')}
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, color: theme.textPrimary, fontSize: '13px' }}>
          <Trans
            i18nKey="attach.removeConfirm"
            values={{
              name: deleteTarget?.label ?? deleteTarget?.file.originalFilename ?? '',
              record: recordText,
            }}
            components={{ strong: <strong /> }}
            defaults="Remove <strong>{{name}}</strong> from {{record}}? The file will be detached but not permanently deleted."
          />
        </p>
      </Modal>

      {/* Preview */}
      <Modal
        open={!!previewTarget}
        onClose={() => {
          setPreviewTarget(null)
          setPreviewUrl(null)
        }}
        title={previewTarget?.label ?? previewTarget?.file.originalFilename ?? ''}
        size="lg"
      >
        {previewLoading && (
          <div style={{ padding: '48px', textAlign: 'center', color: theme.textMuted, fontSize: '13px' }}>
            {t('attach.loading')}
          </div>
        )}
        {!previewLoading && previewUrl && previewTarget && (
          previewTarget.file.mimeType.startsWith('image/') ? (
            <img
              src={previewUrl}
              alt={previewTarget.file.originalFilename}
              style={{ width: '100%', maxHeight: '75vh', objectFit: 'contain', borderRadius: '8px' }}
            />
          ) : (
            <iframe
              src={previewUrl}
              title={previewTarget.file.originalFilename}
              style={{ width: '100%', height: '75vh', border: 'none', borderRadius: '8px' }}
            />
          )
        )}
      </Modal>
    </div>
  )
}
