// The clickable row of one punch item on the Handover tab's Punch List (the shared project-tab frame): category, number, title, who and when, the
// status; ONE sign-off button (the supervisor first, then the PM) and a menu (Edit, Mark in progress, Reopen, Delete). The tab draws the card
// around it and the details below it. The punch actions have never been gated by a permission and still are not: every button is drawn for
// everyone who can see the tab, and Reopen and Delete only ask the tab to confirm first.

import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { ActionButton } from '../ui/ActionButton'
import { RowMenu } from '../procurement/ListKit'
import { TonePill } from './TonePill'
import { execStatusLabel } from '../../lib/executionSummary'
import {
  punchCategoryTone,
  punchNextStep,
  punchStatusTone,
  type PunchStep,
} from '../../lib/projectHandover'

export interface PunchRow {
  id: string
  punchNo: string
  category: string
  title: string
  area: string | null
  subcontractor: string | null
  responsible: string | null
  targetDate: string | null
  status: string
  photoCount: number
  isOverdue: boolean
}

interface Props<T extends PunchRow> {
  item: T
  open: boolean
  onToggle: () => void
  onSignOff: (item: T, step: PunchStep) => void
  onEdit: (item: T) => void
  onMarkInProgress: (item: T) => void
  onReopen: (item: T) => void
  onDelete: (item: T) => void
}

export function PunchItemRow<T extends PunchRow>({
  item,
  open,
  onToggle,
  onSignOff,
  onEdit,
  onMarkInProgress,
  onReopen,
  onDelete,
}: Props<T>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  const step = punchNextStep(item.status)
  const meta = [
    item.area,
    item.subcontractor ? t('proj.detail.hoPunchSub', { name: item.subcontractor }) : null,
    item.responsible,
    item.targetDate ? t('proj.detail.hoDue', { date: item.targetDate }) : null,
    item.photoCount > 0 ? t('proj.detail.hoPhotos', { n: item.photoCount }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const menu = [
    {
      label: t('proj.detail.edit'),
      onClick: () => {
        onEdit(item)
      },
    },
    ...(item.status === 'open'
      ? [
          {
            label: t('proj.detail.markInProgress'),
            onClick: () => {
              onMarkInProgress(item)
            },
          },
        ]
      : [
          {
            label: t('proj.detail.reopen'),
            onClick: () => {
              onReopen(item)
            },
          },
        ]),
    {
      label: t('proj.detail.delete'),
      tone: 'danger' as const,
      onClick: () => {
        onDelete(item)
      },
    },
  ]
  const statusPills = (
    <>
      <TonePill tone={punchStatusTone(item.status)}>{execStatusLabel(item.status)}</TonePill>
      {item.isOverdue && <TonePill tone="danger">{t('proj.detail.hoOverdueTag')}</TonePill>}
    </>
  )

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={open}
      data-testid={`punch-row-${item.id}`}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onToggle()
        }
      }}
      style={{
        display: 'grid',
        gridTemplateColumns: isPhone ? 'minmax(0, 1fr) auto' : '36px 84px minmax(0, 1fr) 160px auto',
        gap: '10px',
        alignItems: 'center',
        padding: '11px 14px',
        cursor: 'pointer',
      }}
    >
      {!isPhone && <TonePill tone={punchCategoryTone(item.category)}>{item.category}</TonePill>}
      {!isPhone && (
        <span style={{ fontFamily: 'monospace', fontSize: '12px', color: theme.accentSolid }}>
          {item.punchNo}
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
              {item.punchNo}
            </span>
          )}
          {item.title}
        </span>
        {meta && (
          <span style={{ display: 'block', fontSize: '12px', color: theme.textSecondary }}>
            {meta}
          </span>
        )}
      </span>
      {!isPhone && <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>{statusPills}</span>}
      <span
        style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end' }}
        onClick={(e) => {
          e.stopPropagation()
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
        }}
      >
        {step && (
          <ActionButton
            size="sm"
            variant="solid"
            onClick={() => {
              onSignOff(item, step)
            }}
          >
            {step === 'supervisor'
              ? t('proj.detail.supervisorSignOff2')
              : t('proj.detail.pmCounterSign')}
          </ActionButton>
        )}
        <RowMenu ariaLabel={t('proj.detail.hoRowActions', { name: item.punchNo })} items={menu} />
      </span>
      {isPhone && (
        <span
          style={{
            gridColumn: '1 / -1',
            display: 'flex',
            gap: '8px',
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <TonePill tone={punchCategoryTone(item.category)}>{item.category}</TonePill>
          {statusPills}
        </span>
      )}
    </div>
  )
}
