import { useState } from 'react'
import { ReviewReasonField } from './ReviewReasonField'
import { useMutation } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { Modal } from '../ui/Modal'
import { ActionButton } from '../ui/ActionButton'
import { ChipButton } from '../ui/ChipButton'
import { ReceiptDropZone } from './ReceiptDropZone'
import {
  ATTACH_REVIEW_PURCHASE_RECEIPT,
  REPLACE_REVIEW_PURCHASE_RECEIPT,
} from '../../graphql/requisitions'
import { useReceiptUpload } from '../../hooks/useReceiptUpload'
import { useRequisitionReceiptPhotos } from '../../hooks/useRequisitionReceiptPhotos'
import { uploadErrorDetail } from '../../lib/uploadMimeType'

// Playbook #140. A purchase with no receipt photo cannot pass the review's receipt check, and the review's receipts window is
// read-only, so this is the one way to give such a purchase its receipt: the organizer or an admin, in Organizer Review. Either a new
// file, or a photo the requisition already has on another purchase (one bill often covers several items). The server checks
// everything again (who, the stage, that the purchase has none, the file or the photo); this dialog only asks.

interface Props {
  /** The purchase to give a receipt, or null while the dialog is closed. */
  purchase: { id: string; label: string } | null
  /** True when the purchase already has a receipt and this one replaces it (migration 338, playbook #141). */
  replacing?: boolean
  /** The requisition's other purchases, whose photos can be reused. */
  others: readonly { id: string; caption: string }[]
  onClose: () => void
  /** Called after the receipt was attached, so the page reads the requisition again. */
  onAttached: () => void
}

type Mode = 'upload' | 'reuse'

export function AttachReceiptModal({
  purchase,
  replacing = false,
  others,
  onClose,
  onAttached,
}: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const upload = useReceiptUpload()
  const [attach] = useMutation(
    replacing ? REPLACE_REVIEW_PURCHASE_RECEIPT : ATTACH_REVIEW_PURCHASE_RECEIPT,
  )
  const [mode, setMode] = useState<Mode>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  // Why the receipt is changed: required for a replacement (the approver reads it), not asked when a missing one is attached
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setFile(null)
    setPicked(null)
    setReason('')
    setMode('upload')
  }
  const close = () => {
    if (busy) return
    reset()
    onClose()
  }

  const finish = () => {
    setBusy(false)
    addToast({
      message: t(replacing ? 'req.review.toastReceiptChanged' : 'req.review.toastReceiptAttached'),
      type: 'success',
    })
    reset()
    onAttached()
    onClose()
  }
  const refused = (e: unknown) => {
    setBusy(false)
    addToast({ message: e instanceof Error ? e.message : String(e), type: 'error' })
  }

  async function save() {
    if (!purchase) return
    const why = replacing ? { reason: reason.trim() } : {}
    if (replacing && reason.trim() === '') {
      addToast({ message: t('req.review.changeReasonRequired'), type: 'error' })
      return
    }
    if (mode === 'reuse') {
      if (!picked) {
        addToast({ message: t('req.review.attachPickPhoto'), type: 'error' })
        return
      }
      setBusy(true)
      try {
        await attach({ variables: { purchaseId: purchase.id, reuseAttachmentId: picked, ...why } })
      } catch (e) {
        refused(e)
        return
      }
      finish()
      return
    }
    if (!file) {
      addToast({ message: t('req.review.addErrReceipt'), type: 'error' })
      return
    }
    setBusy(true)
    let fileId: string
    try {
      fileId = await upload(file)
    } catch (e) {
      setBusy(false)
      addToast({
        message: t('req.review.addErrUpload', {
          reason: uploadErrorDetail(e) ?? (e instanceof Error ? e.message : String(e)),
        }),
        type: 'error',
      })
      return
    }
    try {
      await attach({ variables: { purchaseId: purchase.id, fileId, ...why } })
    } catch (e) {
      refused(e)
      return
    }
    finish()
  }

  return (
    <Modal
      open={purchase !== null}
      onClose={close}
      title={t(replacing ? 'req.review.changeReceiptTitle' : 'req.review.attachReceiptTitle')}
      size="md"
      footer={
        <>
          <ActionButton variant="outline" onClick={close} disabled={busy}>
            {t('req.review.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            loading={busy}
            onClick={() => {
              void save()
            }}
          >
            {mode === 'reuse'
              ? t('req.review.attachReuseSave')
              : t(replacing ? 'req.review.changeReceiptSave' : 'req.review.attachReceiptSave')}
          </ActionButton>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ fontSize: '13px', color: theme.textSecondary }}>
          {t(replacing ? 'req.review.changeReceiptIntro' : 'req.review.attachReceiptIntro', {
            purchase: purchase?.label ?? '',
          })}
        </div>
        {others.length > 0 && (
          <div
            role="group"
            aria-label={t('req.review.attachModeLabel')}
            style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
          >
            <ChipButton
              selected={mode === 'upload'}
              onClick={() => {
                if (!busy) setMode('upload')
              }}
            >
              {t('req.review.attachModeUpload')}
            </ChipButton>
            <ChipButton
              selected={mode === 'reuse'}
              onClick={() => {
                if (!busy) setMode('reuse')
              }}
            >
              {t('req.review.attachModeReuse')}
            </ChipButton>
          </div>
        )}
        {mode === 'upload' ? (
          <ReceiptDropZone
            files={file ? [file] : []}
            // One receipt per purchase: a file picked or dropped later replaces the first.
            onAdd={(added) => {
              setFile(added.at(-1) ?? null)
            }}
            onRemove={() => {
              setFile(null)
            }}
            onClear={() => {
              setFile(null)
            }}
            browseLabel={t('req.review.addBrowse')}
            addMoreLabel={t('req.review.addMore')}
            hint={t('req.review.addReceiptHint')}
            clearLabel={t('req.review.addClear')}
            removeLabel={(name) => t('req.review.addRemoveFile', { name })}
            disabled={busy}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '13px', color: theme.textSecondary }}>
              {t('req.review.attachReuseIntro')}
            </div>
            <ExistingPhotos
              others={others.filter((o) => o.id !== purchase?.id)}
              picked={picked}
              onPick={setPicked}
              busy={busy}
            />
          </div>
        )}
        {replacing && <ReviewReasonField value={reason} onChange={setReason} disabled={busy} />}
      </div>
    </Modal>
  )
}

/**
 * The photos the requisition's other purchases already carry, to choose one from. It reads them when it appears, so a closed dialog or
 * the upload choice reads nothing and needs no Apollo client.
 */
function ExistingPhotos({
  others,
  picked,
  onPick,
  busy,
}: {
  others: readonly { id: string; caption: string }[]
  picked: string | null
  onPick: (attachmentId: string) => void
  busy: boolean
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { photos, loading } = useRequisitionReceiptPhotos(others, true)

  if (loading && photos.length === 0) {
    return (
      <div style={{ fontSize: '13px', color: theme.textSecondary }}>
        {t('req.review.attachLoadingPhotos')}
      </div>
    )
  }
  if (photos.length === 0) {
    return (
      <div data-testid="attach-no-photos" style={{ fontSize: '13px', color: theme.textSecondary }}>
        {t('req.review.attachNoPhotos')}
      </div>
    )
  }
  return (
    <div
      role="radiogroup"
      aria-label={t('req.review.attachPhotosLabel')}
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
        gap: '10px',
      }}
    >
      {photos.map((p) => {
        const on = picked === p.attachmentId
        return (
          <button
            key={p.attachmentId}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={p.caption}
            data-testid="existing-photo"
            disabled={busy}
            onClick={() => {
              onPick(p.attachmentId)
            }}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              padding: '8px',
              textAlign: 'start',
              cursor: busy ? 'not-allowed' : 'pointer',
              background: on ? theme.accentBg : theme.bgSurface,
              border: `2px solid ${on ? theme.accentSolid : theme.borderField}`,
              borderRadius: '10px',
              color: theme.textPrimary,
            }}
          >
            {p.url && p.mimeType.startsWith('image/') ? (
              <img
                src={p.url}
                alt=""
                style={{ width: '100%', height: '96px', objectFit: 'cover', borderRadius: '6px' }}
              />
            ) : (
              <div style={{ fontSize: '12px', fontWeight: 600, wordBreak: 'break-all' }}>
                {p.filename}
              </div>
            )}
            <div style={{ fontSize: '12px', color: theme.textSecondary }}>{p.caption}</div>
          </button>
        )
      })}
    </div>
  )
}
