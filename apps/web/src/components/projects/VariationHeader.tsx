// The top of a project's Variation Orders tab (the shared project-tab frame, playbook #138): the title, a currency switch (only when the
// VOs are in more than one currency), the one main action and four figures. The figures come from lib/variationOrders.ts; nothing is
// fetched here and nothing is converted between currencies.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { ChipButton } from '../ui/ChipButton'
import { formatNumber } from '../../lib/format'
import type { VOSummary } from '../../lib/variationOrders'

interface Props {
  summary: VOSummary
  currencies: readonly string[]
  currency: string
  onCurrency: (currency: string) => void
  /** Starts a new VO, or null when the caller may not (the button is then not drawn). */
  onNew: (() => void) | null
  isPhone: boolean
}

export function VariationHeader({
  summary,
  currencies,
  currency,
  onCurrency,
  onNew,
  isPhone,
}: Props) {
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
    fontSize: '19px',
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
  const days = summary.scheduleDays

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.detail.variationOrders')}
        </h2>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {currencies.length > 1 && (
            <div
              role="group"
              aria-label={t('proj.detail.voCurrencyLabel')}
              data-testid="vo-currency-switch"
              style={{ display: 'flex', gap: '6px' }}
            >
              {currencies.map((c) => (
                <ChipButton
                  key={c}
                  selected={c === currency}
                  onClick={() => {
                    onCurrency(c)
                  }}
                >
                  {c}
                </ChipButton>
              ))}
            </div>
          )}
          {onNew && (
            <span data-testid="vo-header-action">
              <ActionButton variant="solid" onClick={onNew}>
                {t('proj.detail.newVo')}
              </ActionButton>
            </span>
          )}
        </div>
      </div>

      {summary.total > 0 && (
        <div
          role="group"
          aria-label={t('proj.detail.voTotalsLabel', { currency })}
          data-testid="vo-totals"
          style={{
            display: 'grid',
            gridTemplateColumns: isPhone
              ? 'repeat(2, minmax(0, 1fr))'
              : 'repeat(4, minmax(0, 1fr))',
            gap: '10px',
          }}
        >
          <div style={tile} data-testid="vo-kpi-count">
            <span style={label}>{t('proj.detail.vosTile')}</span>
            <span style={big}>{summary.total}</span>
            <span style={sub}>
              {summary.waiting > 0
                ? t('proj.detail.voWaiting', { n: summary.waiting })
                : t('proj.detail.voNoneWaiting')}
            </span>
          </div>
          <div style={tile} data-testid="vo-kpi-approved">
            <span style={label}>{t('proj.detail.approved')}</span>
            <span style={{ ...big, color: theme.success }}>
              {formatNumber(summary.approved.value)}
            </span>
            <span style={sub}>
              {t('proj.detail.voMoneyHint', { currency, n: summary.approved.count })}
            </span>
          </div>
          <div style={tile} data-testid="vo-kpi-pending">
            <span style={label}>{t('proj.detail.pending')}</span>
            <span style={{ ...big, color: theme.warning }}>
              {formatNumber(summary.pending.value)}
            </span>
            <span style={sub}>
              {t('proj.detail.voMoneyHint', { currency, n: summary.pending.count })}
            </span>
          </div>
          <div style={tile} data-testid="vo-kpi-schedule">
            <span style={label}>{t('proj.detail.scheduleImpact')}</span>
            <span style={{ ...big, color: days > 0 ? theme.warning : theme.textPrimary }}>
              {t('proj.detail.voDays', { n: `${days > 0 ? '+' : ''}${days}` })}
            </span>
            <span style={sub}>{t('proj.detail.voApprovedOnly')}</span>
          </div>
        </div>
      )}
    </div>
  )
}
