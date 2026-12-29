// The action items of a meeting (inside the opened meeting) and of the Action Tracker (across meetings) as compact rows: the description, who is
// responsible, when it is due, the priority and the status; ONE main button (Close) and a menu (Start, Edit, Delete). Gates are the tab's old
// ones: Delete needs `isAdmin`, everything else was always open. An action of a CLOSED meeting (`readOnly`) has no Start, Edit or Delete, but while it is
// still open it keeps the Close button, under the same rules and the same question as in an open meeting. Every button only calls back; the tab asks
// first before Close and Delete.

import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu } from '../procurement/ListKit'
import { TonePill } from './TonePill'
import {
  actionStatusTone,
  isActionOpen,
  isActionOverdue,
  priorityTone,
} from '../../lib/projectMeetings'

export interface ActionRow {
  id: string
  actionNumber: number
  description: string
  responsiblePerson: string | null
  dueDate: string | null
  priority: string
  status: string
  remarks: string | null
  carryOverFrom: string | null
  /** The tracker shows which meeting an action belongs to. */
  meetingNumber?: string
  meetingTitle?: string
  /** The meeting is closed: the row can only be closed (no Start, Edit or Delete), if it is still open. */
  readOnly?: boolean
}

interface Props<A extends ActionRow> {
  actions: readonly A[]
  today: string
  isAdmin: boolean
  /** Draw the meeting number and title under the description (the tracker). */
  showMeeting?: boolean
  onClose: (action: A) => void
  onStart: (action: A) => void
  onEdit: (action: A) => void
  onDelete: (action: A) => void
}

export function MeetingActionRows<A extends ActionRow>({
  actions,
  today,
  isAdmin,
  showMeeting = false,
  onClose,
  onStart,
  onEdit,
  onDelete,
}: Props<A>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  const priorityLabel: Record<string, string> = {
    low: t('proj.detail.low'),
    medium: t('proj.detail.medium2'),
    high: t('proj.detail.high2'),
    critical: t('proj.detail.critical'),
  }
  const statusLabel: Record<string, string> = {
    open: t('proj.detail.open'),
    in_progress: t('proj.detail.inProgress'),
    closed: t('proj.detail.closed'),
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {actions.map((a) => {
        const overdue = isActionOverdue(a, today)
        // A closed meeting is read-only, but its open actions can still be closed (same button, same question as in an open meeting).
        const canClose = isActionOpen(a)
        const items = a.readOnly
          ? []
          : [
              ...(a.status === 'open'
                ? [
                    {
                      label: t('proj.detail.start2'),
                      onClick: () => {
                        onStart(a)
                      },
                    },
                  ]
                : []),
              {
                label: t('proj.detail.edit'),
                onClick: () => {
                  onEdit(a)
                },
              },
              ...(isAdmin
                ? [
                    {
                      label: t('proj.detail.delete'),
                      tone: 'danger' as const,
                      onClick: () => {
                        onDelete(a)
                      },
                    },
                  ]
                : []),
            ]
        const buttons = (
          <span
            style={{
              display: 'flex',
              gap: '6px',
              alignItems: 'center',
              justifyContent: 'flex-end',
            }}
          >
            {canClose && (
              <ActionButton
                size="sm"
                variant="soft"
                onClick={() => {
                  onClose(a)
                }}
              >
                {t('proj.detail.close')}
              </ActionButton>
            )}
            {items.length > 0 && (
              <RowMenu
                ariaLabel={t('proj.detail.mtActionRowActions', {
                  name:
                    showMeeting && a.meetingNumber
                      ? `${a.meetingNumber} #${a.actionNumber}`
                      : `#${a.actionNumber}`,
                })}
                items={items}
              />
            )}
          </span>
        )
        const pills = (
          <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            <TonePill tone={priorityTone(a.priority)} testId={`mt-act-priority-${a.id}`}>
              {priorityLabel[a.priority] ?? a.priority}
            </TonePill>
            <TonePill tone={actionStatusTone(a.status)} testId={`mt-act-status-${a.id}`}>
              {statusLabel[a.status] ?? a.status}
            </TonePill>
            {overdue && (
              <TonePill tone="danger" testId={`mt-act-overdue-${a.id}`}>
                {t('proj.detail.overdue')}
              </TonePill>
            )}
          </span>
        )
        const meta = [
          a.responsiblePerson
            ? t('proj.detail.mtResponsibleIs', { name: a.responsiblePerson })
            : null,
          a.dueDate ? t('proj.detail.due3', { dueDate: a.dueDate }) : null,
        ].filter(Boolean)
        return (
          <div
            key={a.id}
            data-testid={`mt-act-${a.id}`}
            data-overdue={overdue ? 'true' : 'false'}
            style={{
              display: 'grid',
              gridTemplateColumns: isPhone ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) auto auto',
              gap: '10px',
              alignItems: 'center',
              padding: '10px 12px',
              background: theme.bgSurface,
              border: `1px solid ${overdue ? theme.dangerBorder : theme.border}`,
              borderRadius: '8px',
            }}
          >
            <span style={{ minWidth: 0 }}>
              {showMeeting && a.meetingNumber && (
                <span
                  style={{
                    display: 'block',
                    fontSize: '11.5px',
                    color: theme.accentSolid,
                    fontFamily: 'monospace',
                  }}
                >
                  {a.meetingNumber}
                  {a.meetingTitle ? ` · ${a.meetingTitle}` : ''}
                </span>
              )}
              <span
                style={{
                  display: 'block',
                  fontSize: '13px',
                  color: theme.textPrimary,
                  overflowWrap: 'anywhere',
                }}
              >
                {!showMeeting && (
                  <span style={{ color: theme.textSecondary, marginInlineEnd: '6px' }}>
                    #{a.actionNumber}
                  </span>
                )}
                {a.description}
              </span>
              {meta.length > 0 && (
                <span
                  style={{
                    display: 'block',
                    fontSize: '12px',
                    color: overdue ? theme.danger : theme.textSecondary,
                  }}
                >
                  {meta.join(' · ')}
                </span>
              )}
              {a.carryOverFrom && (
                <span style={{ display: 'block', fontSize: '11.5px', color: theme.textSecondary }}>
                  {t('proj.detail.carriedOver')}
                </span>
              )}
              {a.remarks && (
                <span style={{ display: 'block', fontSize: '11.5px', color: theme.textSecondary }}>
                  {a.remarks}
                </span>
              )}
            </span>
            {pills}
            {buttons}
          </div>
        )
      })}
    </div>
  )
}
