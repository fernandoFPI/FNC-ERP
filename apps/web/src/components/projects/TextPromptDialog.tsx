// A small form dialog that replaces the browser's own prompt() box (playbook #141): one or two text boxes, a required one, and Cancel /
// confirm buttons. Nothing is sent until the confirm button is pressed with every required box filled; Escape and Cancel just close it.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../ui/Modal'
import { ActionButton } from '../ui/ActionButton'
import { Input } from '../ui/Input'
import { Textarea } from '../ui/Textarea'

export interface PromptField {
  key: string
  label: string
  /** A multi-line box. */
  multiline?: boolean
  required?: boolean
  placeholder?: string
}

interface Props {
  open: boolean
  title: string
  fields: readonly PromptField[]
  confirmLabel: string
  /** The values, trimmed. Called only when every required box has text. */
  onSubmit: (values: Record<string, string>) => void
  onClose: () => void
  loading?: boolean
}

export function TextPromptDialog({
  open,
  title,
  fields,
  confirmLabel,
  onSubmit,
  onClose,
  loading = false,
}: Props) {
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<string, string>>({})
  // a dialog that is closed forgets what was typed
  useEffect(() => {
    if (!open) setValues({})
  }, [open])

  const trimmed = (k: string) => (values[k] ?? '').trim()
  const missing = fields.some((f) => f.required && trimmed(f.key) === '')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <ActionButton variant="outline" onClick={onClose} disabled={loading}>
            {t('ui.confirm.cancel')}
          </ActionButton>
          <ActionButton
            variant="solid"
            disabled={missing}
            loading={loading}
            onClick={() => {
              if (missing) return
              onSubmit(Object.fromEntries(fields.map((f) => [f.key, trimmed(f.key)])))
            }}
          >
            {confirmLabel}
          </ActionButton>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {fields.map((f, i) =>
          f.multiline ? (
            <Textarea
              key={f.key}
              field
              label={f.label}
              ariaLabel={f.label}
              required={f.required}
              placeholder={f.placeholder}
              autoFocus={i === 0}
              rows={3}
              value={values[f.key] ?? ''}
              onChange={(e) => {
                setValues((v) => ({ ...v, [f.key]: e.target.value }))
              }}
            />
          ) : (
            <Input
              key={f.key}
              field
              label={f.label}
              ariaLabel={f.label}
              required={f.required}
              placeholder={f.placeholder}
              value={values[f.key] ?? ''}
              onChange={(e) => {
                setValues((v) => ({ ...v, [f.key]: e.target.value }))
              }}
            />
          ),
        )}
      </div>
    </Modal>
  )
}
