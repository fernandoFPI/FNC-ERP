// The top of a project's Execution tab (the shared project-tab frame, playbook #134): the tab's title, the ONE main action of the
// section that is open, and a row of totals that say what needs attention. The numbers come from lib/executionSummary.ts and from
// lists the tab already has, so nothing is fetched here.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import type { ExecutionSummary } from '../../lib/executionSummary'

export interface ExecutionHeaderAction {
  label: string
  onClick: () => void
}

interface Props {
  summary: ExecutionSummary
  /** The open section's one main action, or null when the caller may not use it (or the section has none). */
  action: ExecutionHeaderAction | null
  isPhone: boolean
}

export function ExecutionHeader({ summary, action, isPhone }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const tile: React.CSSProperties = {
    background: theme.bgSurface,
    border: `1px solid ${theme.border}`,
    borderRadius: '10px',
    padding: '10px 12px',
    minWidth: 0,
  }
  const label: React.CSSProperties = {
    display: 'block',
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: theme.textSecondary,
  }
  const big: React.CSSProperties = {
    display: 'block',
    fontSize: '18px',
    fontWeight: 700,
    color: theme.textPrimary,
    fontVariantNumeric: 'tabular-nums',
    marginTop: '2px',
  }
  const sub: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    color: theme.textSecondary,
    marginTop: '1px',
  }
  const alert: React.CSSProperties = { ...sub, color: theme.danger, fontWeight: 600 }

  const daysAgo = summary.lastReportDaysAgo

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.detail.execution')}
        </h2>
        {action && (
          <span data-testid="exec-header-action">
            <ActionButton variant="solid" onClick={action.onClick}>
              {action.label}
            </ActionButton>
          </span>
        )}
      </div>

      <div
        role="group"
        aria-label={t('proj.detail.execTotalsLabel')}
        data-testid="exec-totals"
        style={{
          display: 'grid',
          gridTemplateColumns: isPhone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
          gap: '10px',
        }}
      >
        <div style={tile} data-testid="exec-kpi-rfis">
          <span style={label}>{t('proj.detail.execKpiOpenRfis')}</span>
          <span style={big}>{summary.openRfis}</span>
          {summary.overdueRfis > 0 ? (
            <span style={alert} data-testid="exec-kpi-rfis-overdue">
              {t('proj.detail.execKpiOverdue', { n: summary.overdueRfis })}
            </span>
          ) : (
            <span style={sub}>{t('proj.detail.execKpiNoneOverdue')}</span>
          )}
        </div>

        <div style={tile} data-testid="exec-kpi-ncrs">
          <span style={label}>{t('proj.detail.execKpiOpenNcrs')}</span>
          <span style={big}>{summary.openNcrs}</span>
          {summary.seriousNcrs > 0 ? (
            <span style={alert} data-testid="exec-kpi-ncrs-serious">
              {t('proj.detail.execKpiSerious', { n: summary.seriousNcrs })}
            </span>
          ) : (
            <span style={sub}>{t('proj.detail.execKpiNoneSerious')}</span>
          )}
        </div>

        <div style={tile} data-testid="exec-kpi-inspections">
          <span style={label}>{t('proj.detail.execKpiInspections')}</span>
          <span style={big}>{summary.pendingInspections}</span>
          <span style={sub}>{t('proj.detail.execKpiInspectionsSub')}</span>
        </div>

        <div style={tile} data-testid="exec-kpi-report">
          <span style={label}>{t('proj.detail.execKpiLastReport')}</span>
          {summary.lastReportDate ? (
            <>
              <span style={big}>{summary.lastReportDate.slice(0, 10)}</span>
              <span style={sub}>
                {daysAgo === null
                  ? ''
                  : daysAgo === 0
                    ? t('proj.detail.execKpiToday')
                    : t('proj.detail.execKpiDaysAgo', { n: daysAgo })}
              </span>
            </>
          ) : (
            <span style={{ ...sub, marginTop: '6px' }}>{t('proj.detail.execKpiNoReports')}</span>
          )}
        </div>
      </div>
    </div>
  )
}
