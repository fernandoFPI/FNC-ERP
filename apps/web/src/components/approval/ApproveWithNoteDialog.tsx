import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../ui/Modal'
import { ActionButton } from '../ui/ActionButton'
import { ApprovalNoteField } from './ApprovalNoteField'

// "Approve, and leave a note" (migration 348, playbook #157). Every approve button that can carry a note opens this one dialog:
// an optional note, then the approval. The note is optional on purpose: leaving it empty and pressing the button approves exactly
// as the one-click button did. The server is the authority on the limit and on who may approve; this only asks.

interface Props {
  open: boolean
  /** Names what is being approved: "Approve EXP-2026-0042". */
  title: string
  /** One line under the title, when the step needs one. */
  description?: string
  /** The words on the confirm button: "Approve", "Pass audit", "Confirm". */
  confirmLabel: string
  busy?: boolean
  /** Called with what was typed, untrimmed: use `noteToSend` for the request. */
  onConfirm: (typed: string) => void
  onClose: () => void
}

// Mounted only while open, so every opening starts with an empty box and nothing typed for one document leaks into the next.
export function ApproveWithNoteDialog(props: Props) {
  if (!props.open) return null
  return <ApproveWithNoteForm {...props} />
}

function ApproveWithNoteForm({
  open,
  title,
  description,
  confirmLabel,
  busy = false,
  onConfirm,
  onClose,
}: Props) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose()
      }}
      title={title}
      description={description}
      size="md"
      footer={
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
          <ActionButton variant="outline" onClick={onClose} disabled={busy}>
            {t('approvalNotes.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            loading={busy}
            disabled={busy}
            onClick={() => {
              onConfirm(typed)
            }}
          >
            {confirmLabel}
          </ActionButton>
        </div>
      }
    >
      <ApprovalNoteField value={typed} onChange={setTyped} disabled={busy} autoFocus />
    </Modal>
  )
}
