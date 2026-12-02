// The top of a project's Procurement tab (the shared project-tab frame, playbook #132): the tab's title, its ONE main action and a
// row of totals. Everything shown is already on the page: the project's purchase orders (`recentPos`) and its requisitions, so
// nothing is fetched here. Money is per currency, never added across currencies.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { formatNumber } from '../../lib/format'
import {
  currenciesWithMoney,
  isOpenPo,
  summarisePosByStatus,
  type ProjectPoLike,
} from '../../lib/projectPoSummary'

export interface ProcurementHeaderAction {
  label: string
  onClick: () => void
}

interface Props {
  pos: readonly ProjectPoLike[]
  /** Null when the caller may not see requisitions: the tile is left out. */
  requisitions: readonly { status: string }[] | null
  /** The one main action of the section being shown, or null when the caller may not use it. */
  action: ProcurementHeaderAction | null
  isPhone: boolean
}

const statusOf = (po: ProjectPoLike): string => (typeof po.status === 'string' ? po.status : '')

export function ProcurementHeader({ pos, requisitions, action, isPhone }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const summary = summarisePosByStatus(pos)
  // a finished PO (closed, cancelled, deleted) is not open, so cancelled orders never reach these two counts
  const open = pos.filter(isOpenPo).length
  const awaitingPayment = pos.filter((po) => statusOf(po) === 'payment_pending').length
  const currencies = currenciesWithMoney(summary.totals)
  const waiting = requisitions
    ? requisitions.filter((r) => r.status === 'pending_approval').length
    : 0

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

  const tileCount = requisitions ? 4 : 3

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
          {t('proj.detail.procurement')}
        </h2>
        {action && (
          <span data-testid="proc-header-action">
            <ActionButton variant="solid" onClick={action.onClick}>
              {action.label}
            </ActionButton>
          </span>
        )}
      </div>

      <div
        role="group"
        aria-label={t('proj.detail.procTotalsLabel')}
        data-testid="proc-totals"
        style={{
          display: 'grid',
          gridTemplateColumns: isPhone
            ? 'repeat(2, minmax(0, 1fr))'
            : `repeat(${tileCount}, minmax(0, 1fr))`,
          gap: '10px',
        }}
      >
        <div style={tile} data-testid="proc-kpi-pos">
          <span style={label}>{t('proj.detail.purchaseOrders')}</span>
          <span style={big}>{summary.total}</span>
          <span style={sub}>{t('proj.detail.procKpiOpen', { n: open })}</span>
        </div>

        <div style={tile} data-testid="proc-kpi-ordered">
          <span style={label}>{t('proj.detail.procKpiOrdered')}</span>
          {currencies.length === 0 ? (
            <span style={{ ...sub, marginTop: '6px' }}>
              {t('proj.detail.procKpiNothingOrdered')}
            </span>
          ) : (
            currencies.map((c) => (
              <span
                key={c}
                data-testid={`proc-ordered-${c}`}
                style={{ ...big, fontSize: currencies.length > 1 ? '14px' : '18px' }}
              >
                {formatNumber(summary.totals[c] ?? 0)}
                <span style={{ fontSize: '11px', fontWeight: 500, color: theme.textSecondary }}>
                  {' '}
                  {c}
                </span>
              </span>
            ))
          )}
        </div>

        <div style={tile} data-testid="proc-kpi-payment">
          <span style={label}>{t('proj.detail.procKpiPayment')}</span>
          <span style={big}>{awaitingPayment}</span>
          <span style={sub}>{t('proj.detail.procKpiPaymentSub')}</span>
        </div>

        {requisitions && (
          <div style={tile} data-testid="proc-kpi-reqs">
            <span style={label}>{t('proj.detail.requisitions')}</span>
            <span style={big}>{requisitions.length}</span>
            <span style={sub}>{t('proj.detail.procKpiWaiting', { n: waiting })}</span>
          </div>
        )}
      </div>
    </div>
  )
}
