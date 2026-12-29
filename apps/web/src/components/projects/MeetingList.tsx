// The meetings of the Meetings tab's Register as compact rows (the shared project-tab frame): number, title, type, date, place and chair, the
// status and how many actions are open. ONE main button per row (Issue on a draft, Close meeting on an issued one) and a menu (Edit, Delete).
// A click opens the details, which the tab draws (`renderExpanded`). The gates are the tab's old ones and are passed in, not decided here:
// Issue has never been gated and still is not; Close meeting and Delete need `isAdmin`. A closed meeting is read-only, so it has no Edit.
// Every button only calls back: the tab asks first (Issue, Close meeting, Delete) in the shared dialog.

import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu } from '../procurement/ListKit'
import { TonePill } from './TonePill'
import { execStatusLabel } from '../../lib/executionSummary'
import {
  canDeleteMeeting,
  isActionOpen,
  isActionOverdue,
  isMeetingLocked,
  meetingNextStep,
  meetingStatusTone,
} from '../../lib/projectMeetings'

export interface MeetingRow {
  id: string
  meetingNumber: string
  title: string
  meetingType: string
  meetingDate: string
  location: string | null
  chairperson: string | null
  status: string
  issuedAt: string | null
  actions: readonly {
    status: string
    dueDate: string | null
    priority: string
    id: string
    responsiblePerson: string | null
  }[]
}

interface Props<M extends MeetingRow> {
  meetings: readonly M[]
  expandedId: string | null
  onToggle: (id: string) => void
  renderExpanded: (meeting: M) => React.ReactNode
  isAdmin: boolean
  today: string
  typeLabel: (type: string) => string
  onIssue: (meeting: M) => void
  onCloseMeeting: (meeting: M) => void
  onEdit: (meeting: M) => void
  onDelete: (meeting: M) => void
}

export function MeetingList<M extends MeetingRow>({
  meetings,
  expandedId,
  onToggle,
  renderExpanded,
  isAdmin,
  today,
  typeLabel,
  onIssue,
  onCloseMeeting,
  onEdit,
  onDelete,
}: Props<M>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {meetings.map((m) => {
        const open = expandedId === m.id
        const openCnt = m.actions.filter(isActionOpen).length
        const overdueCnt = m.actions.filter((a) => isActionOverdue(a, today)).length
        const step = meetingNextStep(m.status, isAdmin)
        const items = [
          ...(isMeetingLocked(m)
            ? []
            : [
                {
                  label: t('proj.detail.edit'),
                  onClick: () => {
                    onEdit(m)
                  },
                },
              ]),
          ...(canDeleteMeeting(m.status, isAdmin)
            ? [
                {
                  label: t('proj.detail.delete'),
                  tone: 'danger' as const,
                  onClick: () => {
                    onDelete(m)
                  },
                },
              ]
            : []),
        ]
        const meta = [
          typeLabel(m.meetingType),
          m.meetingDate,
          m.location,
          m.chairperson ? t('proj.detail.chair', { chairperson: m.chairperson }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
        const pills = (
          <>
            <TonePill tone={meetingStatusTone(m.status)} testId={`mt-status-${m.id}`}>
              {execStatusLabel(m.status)}
            </TonePill>
            {m.actions.length > 0 && (
              <TonePill tone={openCnt > 0 ? 'warning' : 'success'} testId={`mt-open-${m.id}`}>
                {t('proj.detail.open4', { openCnt })}
              </TonePill>
            )}
            {overdueCnt > 0 && (
              <TonePill tone="danger" testId={`mt-overdue-${m.id}`}>
                {t('proj.detail.overdue4', { length: overdueCnt })}
              </TonePill>
            )}
          </>
        )
        const buttons = (
          <span
            style={{
              display: 'flex',
              gap: '6px',
              alignItems: 'center',
              justifyContent: 'flex-end',
            }}
            onClick={(e) => {
              e.stopPropagation()
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
            }}
          >
            {step === 'issue' && (
              <ActionButton
                size="sm"
                variant="soft"
                onClick={() => {
                  onIssue(m)
                }}
              >
                {t('proj.detail.issue')}
              </ActionButton>
            )}
            {step === 'close' && (
              <ActionButton
                size="sm"
                variant="soft"
                onClick={() => {
                  onCloseMeeting(m)
                }}
              >
                {t('proj.detail.mtCloseMeetingButton')}
              </ActionButton>
            )}
            {items.length > 0 && (
              <RowMenu
                ariaLabel={t('proj.detail.mtRowActions', { name: m.meetingNumber })}
                items={items}
              />
            )}
          </span>
        )
        return (
          <div
            key={m.id}
            data-testid={`mt-item-${m.id}`}
            style={{
              border: `1px solid ${theme.border}`,
              borderRadius: '10px',
              overflow: 'hidden',
              background: theme.bgSurface,
            }}
          >
            <div
              role="button"
              tabIndex={0}
              aria-expanded={open}
              data-testid={`mt-row-${m.id}`}
              onClick={() => {
                onToggle(m.id)
              }}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  onToggle(m.id)
                }
              }}
              style={{
                display: 'grid',
                gridTemplateColumns: isPhone
                  ? 'minmax(0, 1fr)'
                  : '84px minmax(0, 1fr) minmax(0, 250px) auto',
                gap: '10px',
                alignItems: 'center',
                padding: '11px 14px',
                cursor: 'pointer',
              }}
            >
              {!isPhone && (
                <span
                  style={{ fontFamily: 'monospace', fontSize: '12px', color: theme.accentSolid }}
                >
                  {m.meetingNumber}
                </span>
              )}
              <span style={{ minWidth: 0 }}>
                <span
                  style={{
                    display: 'block',
                    fontSize: '14px',
                    fontWeight: 600,
                    color: theme.textPrimary,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {isPhone && (
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '12px',
                        color: theme.accentSolid,
                        marginInlineEnd: '8px',
                      }}
                    >
                      {m.meetingNumber}
                    </span>
                  )}
                  {m.title}
                </span>
                <span style={{ display: 'block', fontSize: '12px', color: theme.textSecondary }}>
                  {meta}
                </span>
              </span>
              <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                {pills}
              </span>
              {buttons}
            </div>
            {open && (
              <div
                data-testid={`mt-details-${m.id}`}
                style={{
                  borderTop: `1px solid ${theme.border}`,
                  padding: '14px 16px',
                  background: theme.bgCanvas,
                }}
              >
                {renderExpanded(m)}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
