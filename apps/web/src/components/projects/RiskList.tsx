// The risks of the Risk Register tab as compact rows (the shared project-tab frame): number, title, category, owner and review date, the status and
// the level with its score; one menu per row (Edit, Review, the status moves, Delete). A click opens the details, which the tab draws
// (`renderExpanded`, same shape as the old table's). Gates are the tab's old ones and are passed in, not decided here: Edit and Delete need
// `canEdit`; Review and the status moves have never been gated and still are not. A status move only calls back; the tab asks first.

import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { RowMenu } from '../procurement/ListKit'
import { TonePill } from './TonePill'
import { execStatusLabel } from '../../lib/executionSummary'
import {
  RISK_STATUS_ORDER,
  effectiveRiskLevel,
  riskLevelTone,
  riskScore,
  riskStatusTone,
} from '../../lib/riskRegister'

export interface RiskRow {
  id: string
  riskNo: string
  title: string
  category: string
  owner: string | null
  probability: number
  impact: number
  /** The server level of the risk; a missing or unknown one falls back to the computed level for this row. */
  riskLevel?: string | null
  status: string
  reviewDate: string | null
}

interface Props<R extends RiskRow> {
  risks: readonly R[]
  expandedId: string | null
  onToggle: (id: string) => void
  renderExpanded: (risk: R) => React.ReactNode
  canEdit: boolean
  today: string
  onEdit: (risk: R) => void
  onReview: (risk: R) => void
  onMoveStatus: (risk: R, status: string) => void
  onDelete: (risk: R) => void
}

export function RiskList<R extends RiskRow>({
  risks,
  expandedId,
  onToggle,
  renderExpanded,
  canEdit,
  today,
  onEdit,
  onReview,
  onMoveStatus,
  onDelete,
}: Props<R>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  const moveLabel: Record<string, string> = {
    open: t('proj.detail.rkMoveOpen'),
    mitigated: t('proj.detail.rkMoveMitigated'),
    accepted: t('proj.detail.rkMoveAccepted'),
    closed: t('proj.detail.rkMoveClosed'),
    transferred: t('proj.detail.rkMoveTransferred'),
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {risks.map((r) => {
        const open = expandedId === r.id
        const score = riskScore(r.probability, r.impact)
        const level = effectiveRiskLevel(r)
        const due = r.status === 'open' && !!r.reviewDate && r.reviewDate < today
        const meta = [
          execStatusLabel(r.category),
          r.owner,
          r.reviewDate ? t('proj.detail.rkReviewOn', { date: r.reviewDate }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
        const items = [
          ...(canEdit
            ? [
                {
                  label: t('proj.detail.edit'),
                  onClick: () => {
                    onEdit(r)
                  },
                },
              ]
            : []),
          {
            label: t('proj.detail.review'),
            onClick: () => {
              onReview(r)
            },
          },
          ...RISK_STATUS_ORDER.filter((s) => s !== r.status).map((s) => ({
            label: moveLabel[s] ?? s,
            onClick: () => {
              onMoveStatus(r, s)
            },
          })),
          ...(canEdit
            ? [
                {
                  label: t('proj.detail.delete'),
                  tone: 'danger' as const,
                  onClick: () => {
                    onDelete(r)
                  },
                },
              ]
            : []),
        ]
        const levelPill = (
          <TonePill tone={riskLevelTone(level)}>{`${execStatusLabel(level)} ${score}`}</TonePill>
        )
        const statusPills = (
          <>
            <TonePill tone={riskStatusTone(r.status)}>{execStatusLabel(r.status)}</TonePill>
            {due && <TonePill tone="warning">{t('proj.detail.rkReviewDue')}</TonePill>}
          </>
        )
        return (
          <div
            key={r.id}
            data-testid={`risk-item-${r.id}`}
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
              data-testid={`risk-row-${r.id}`}
              onClick={() => {
                onToggle(r.id)
              }}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  onToggle(r.id)
                }
              }}
              style={{
                display: 'grid',
                gridTemplateColumns: isPhone
                  ? 'minmax(0, 1fr) auto'
                  : '64px minmax(0, 1fr) 190px 120px auto',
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
                  {r.riskNo}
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
                      {r.riskNo}
                    </span>
                  )}
                  {r.title}
                </span>
                {meta && (
                  <span style={{ display: 'block', fontSize: '12px', color: theme.textSecondary }}>
                    {meta}
                  </span>
                )}
              </span>
              {!isPhone && (
                <span style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>{statusPills}</span>
              )}
              {!isPhone && <span>{levelPill}</span>}
              <span
                style={{ display: 'flex', justifyContent: 'flex-end' }}
                onClick={(e) => {
                  e.stopPropagation()
                }}
                onKeyDown={(e) => {
                  e.stopPropagation()
                }}
              >
                <RowMenu
                  ariaLabel={t('proj.detail.rkRowActions', { name: r.riskNo })}
                  items={items}
                />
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
                  {statusPills}
                  {levelPill}
                </span>
              )}
            </div>
            {open && (
              <div
                data-testid={`risk-details-${r.id}`}
                style={{
                  borderTop: `1px solid ${theme.border}`,
                  padding: '14px 16px',
                  background: theme.bgCanvas,
                }}
              >
                {renderExpanded(r)}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
