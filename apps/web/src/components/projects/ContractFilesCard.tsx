import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { api } from '../../lib/axios'
import { uploadFailureMessage, uploadMimeType } from '../../lib/uploadMimeType'
import { titleFromFilename } from '../../lib/titleFromFilename'
import { formatDateTime } from '../../lib/dateTime'
import { CONTRACT_FILE_MAX_BYTES, contractFilesOpen } from '../../lib/contractFiles'
import {
  ATTACH_CONTRACT_FILE,
  CONTRACT_FILES_QUERY,
  REMOVE_CONTRACT_FILE,
} from '../../graphql/projects'
import { ActionButton } from '../ui/ActionButton'
import { Modal } from '../ui/Modal'

interface ContractFile {
  id: string
  fileId: string
  filename: string
  mimeType: string
  sizeBytes: number
  title: string
  uploadedByName: string | null
  createdAt: string
  downloadUrl: string | null
}

interface Props {
  contractId: string
  /** The contract's status: a completed or cancelled contract no longer takes or loses files. */
  contractStatus: string
  /** May this person attach and remove files (Manage Contracts); the server checks it again. */
  canEdit: boolean
}

const formatSize = (n: number): string =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`

/**
 * The files on one contract (playbook #193): the signed contract, amendments, the client's letters. Several per
 * contract, any file type up to 50 MB, each titled by its file name. Whoever may manage contracts attaches and
 * removes them while the contract is draft or active; everyone who can see the contract can download.
 */
export function ContractFilesCard({ contractId, contractStatus, canEdit }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const input = useRef<HTMLInputElement>(null)
  const [busyName, setBusyName] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [toRemove, setToRemove] = useState<ContractFile | null>(null)
  const [removing, setRemoving] = useState(false)

  const { data, loading, error, refetch } = useQuery<{ contractFiles: ContractFile[] }>(
    CONTRACT_FILES_QUERY,
    { variables: { contractId }, fetchPolicy: 'cache-and-network' },
  )
  const [attach] = useMutation(ATTACH_CONTRACT_FILE)
  const [remove] = useMutation(REMOVE_CONTRACT_FILE)

  const files = data?.contractFiles ?? []
  const open = contractFilesOpen(contractStatus)
  const mayChange = canEdit && open

  const uploadOne = async (file: File): Promise<void> => {
    if (file.size > CONTRACT_FILE_MAX_BYTES) {
      addToast({
        type: 'error',
        message: t('proj.detail.contractFileTooLarge', { name: file.name }),
      })
      return
    }
    setBusyName(file.name)
    let fileId: string
    try {
      const { data: urlRes } = await api.post<{ fileId: string }>('/files/upload-url', {
        filename: file.name,
        mimeType: uploadMimeType(file),
        sizeBytes: file.size,
        category: 'attachment',
      })
      fileId = urlRes.fileId
      const buf = await file.arrayBuffer()
      await api.post(`/files/${fileId}/content`, buf, {
        headers: { 'Content-Type': uploadMimeType(file) },
        timeout: 120_000,
      })
    } catch (err) {
      addToast({
        type: 'error',
        message: uploadFailureMessage(t('proj.detail.contractFileFailed'), err),
      })
      setBusyName(null)
      return
    }
    try {
      await attach({ variables: { contractId, fileId, title: titleFromFilename(file.name) } })
      addToast({
        type: 'success',
        message: t('proj.detail.contractFileAttached', { name: file.name }),
      })
    } catch (err) {
      // the server's own sentence (a closed contract, no permission, ...)
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyName(null)
    }
  }

  const uploadAll = async (list: File[]) => {
    for (const f of list) await uploadOne(f)
    await refetch()
  }

  const confirmRemove = async () => {
    if (!toRemove) return
    setRemoving(true)
    try {
      await remove({ variables: { id: toRemove.id } })
      addToast({ type: 'success', message: t('proj.detail.contractFileRemoved') })
      setToRemove(null)
      await refetch()
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div
      data-testid="contract-files"
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: 12,
        padding: 20,
        marginBottom: 20,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div>
        <div style={{ fontSize: 15, fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.detail.contractDocuments')}
        </div>
        <div style={{ fontSize: 12, color: theme.textSecondary, marginTop: 2 }}>
          {t('proj.detail.contractFilesHint')}
        </div>
      </div>

      {canEdit && !open && (
        <div data-testid="contract-files-closed" style={{ fontSize: 12, color: theme.warning }}>
          {t('proj.detail.contractFilesClosed')}
        </div>
      )}

      {mayChange && (
        <div
          data-testid="contract-files-drop"
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              input.current?.click()
            }
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => {
            setDragOver(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (busyName) return
            const list = Array.from(e.dataTransfer.files)
            if (list.length > 0) void uploadAll(list)
          }}
          style={{
            border: `2px dashed ${dragOver ? theme.accentSolid : theme.borderField}`,
            borderRadius: 10,
            padding: '18px 16px',
            textAlign: 'center',
            cursor: busyName ? 'not-allowed' : 'pointer',
            color: theme.textSecondary,
            fontSize: 13,
            background: dragOver ? theme.accentBg : 'transparent',
          }}
        >
          {busyName
            ? t('proj.detail.contractFilesUploading', { name: busyName })
            : t('proj.detail.contractFilesDrop')}
          <input
            ref={input}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              const list = Array.from(e.target.files ?? [])
              e.target.value = ''
              if (list.length > 0 && !busyName) void uploadAll(list)
            }}
          />
        </div>
      )}

      {error && !data && (
        <div style={{ fontSize: 13, color: theme.danger }}>
          {t('proj.detail.contractFilesLoadError')}
        </div>
      )}

      {!loading && !error && files.length === 0 && (
        <div
          data-testid="contract-files-empty"
          style={{ textAlign: 'center', padding: '14px 0', color: theme.textMuted, fontSize: 13 }}
        >
          {t('proj.detail.contractFilesEmpty')}
        </div>
      )}

      {files.length > 0 && (
        <ul
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {files.map((f) => (
            <li
              key={f.id}
              data-testid={`contract-file-${f.id}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                border: `1px solid ${theme.border}`,
                borderRadius: 10,
                padding: '10px 14px',
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: theme.textPrimary,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {f.title}
                </div>
                <div style={{ fontSize: 12, color: theme.textSecondary, overflowWrap: 'anywhere' }}>
                  {f.filename} · {formatSize(f.sizeBytes)} · {formatDateTime(f.createdAt)}
                  {f.uploadedByName
                    ? ` · ${t('proj.detail.contractFileBy', { name: f.uploadedByName })}`
                    : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {f.downloadUrl && (
                  <a
                    href={f.downloadUrl}
                    download={f.filename}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        height: 32,
                        padding: '0 12px',
                        borderRadius: 10,
                        border: `1px solid ${theme.borderField}`,
                        color: theme.textPrimary,
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      {t('proj.detail.contractFileDownload')}
                    </span>
                  </a>
                )}
                {mayChange && (
                  <ActionButton
                    variant="danger"
                    size="sm"
                    ariaLabel={`${t('proj.detail.contractFileRemove')}: ${f.title}`}
                    onClick={() => {
                      setToRemove(f)
                    }}
                  >
                    {t('proj.detail.contractFileRemove')}
                  </ActionButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={toRemove !== null}
        onClose={() => {
          if (!removing) setToRemove(null)
        }}
        title={t('proj.detail.contractFileRemoveTitle')}
        size="sm"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 13, color: theme.textSecondary, overflowWrap: 'anywhere' }}>
            {t('proj.detail.contractFileRemoveBody', { name: toRemove?.title ?? '' })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <ActionButton
              variant="outline"
              disabled={removing}
              onClick={() => {
                setToRemove(null)
              }}
            >
              {t('proj.detail.cancel')}
            </ActionButton>
            <ActionButton variant="danger" loading={removing} onClick={() => void confirmRemove()}>
              {t('proj.detail.contractFileRemove')}
            </ActionButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
