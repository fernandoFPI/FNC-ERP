import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { Card } from '../ui/Card'
import { dateTimeAttr, formatDateTime } from '../../lib/dateTime'

// Approval notes (migration 348, playbook #157): the notes approvers left when they approved a document, shown with it for good.
// One card for every document that has them (expense claim, advance request, requisition). Nothing here edits or removes a note:
// the server has no way to either, and neither does this card.

/** A note as the server sends it (the `approval_notes` field of an expense claim, an advance and a requisition). */
export interface ApprovalNote {
  id: string
  /** Which approval it was left at: approve, pass_audit, organizer_check, review_approval. */
  step: string
  note: string
  created_at: string
  author_name?: string | null
}

// "pass_audit" -> "Pass audit", for a step this page has no sentence for yet (a new approve button added on the server).
function humanise(step: string): string {
  const words = step.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function ApprovalNotesCard({
  notes,
  style,
}: {
  notes: readonly ApprovalNote[] | null | undefined
  style?: React.CSSProperties
}) {
  const { t, i18n } = useTranslation()
  const { theme } = useTheme()
  if (!notes || notes.length === 0) return null

  return (
    <Card padding="md" style={style}>
      <section aria-label={t('approvalNotes.title')} data-testid="approval-notes">
        <h3
          style={{
            margin: '0 0 12px',
            fontSize: '12px',
            fontWeight: 600,
            letterSpacing: '0.04em',
            textTransform: 'uppercase',
            color: theme.textSecondary,
          }}
        >
          {t('approvalNotes.title')}
        </h3>
        <ul
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          {notes.map((n) => (
            <li
              key={n.id}
              data-testid="approval-note"
              style={{
                borderInlineStart: `3px solid ${theme.accentSolid}`,
                paddingInlineStart: '12px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                  gap: '4px 8px',
                  fontSize: '12px',
                  color: theme.textSecondary,
                }}
              >
                <span style={{ fontWeight: 600, color: theme.textPrimary }}>
                  {n.author_name?.trim() ? n.author_name : t('approvalNotes.anonymous')}
                </span>
                <span data-testid="approval-note-step">
                  {t(`approvalNotes.step.${n.step}`, { defaultValue: humanise(n.step) })}
                </span>
                <time dateTime={dateTimeAttr(n.created_at)}>
                  {formatDateTime(n.created_at, i18n.resolvedLanguage)}
                </time>
              </div>
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '14px',
                  lineHeight: 1.5,
                  color: theme.textPrimary,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {n.note}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </Card>
  )
}
