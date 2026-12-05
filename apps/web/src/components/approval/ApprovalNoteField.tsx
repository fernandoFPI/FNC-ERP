import { useTranslation } from 'react-i18next'
import { Textarea } from '../ui/Textarea'
import { useTheme } from '../../theme/ThemeContext'
import { APPROVAL_NOTE_MAX_LENGTH } from '../../lib/approvalNote'

// The note box of an approval (migration 348, playbook #157): optional, stops at the limit the server enforces, says how much room
// is left and that the note stays with the document. Used by the shared dialog and by the approve dialogs that already existed
// (the advance page), so every approval asks for a note the same way.
export function ApprovalNoteField({
  value,
  onChange,
  disabled = false,
  autoFocus = false,
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  autoFocus?: boolean
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <Textarea
        field
        autoFocus={autoFocus}
        label={t('approvalNotes.noteLabel')}
        placeholder={t('approvalNotes.notePlaceholder')}
        value={value}
        rows={4}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value.slice(0, APPROVAL_NOTE_MAX_LENGTH))
        }}
      />
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
          fontSize: '12px',
          color: theme.textSecondary,
        }}
      >
        <span>{t('approvalNotes.noteHint')}</span>
        <span style={{ whiteSpace: 'nowrap' }} data-testid="approval-note-count">
          {t('approvalNotes.characters', { n: value.length, max: APPROVAL_NOTE_MAX_LENGTH })}
        </span>
      </div>
    </div>
  )
}
