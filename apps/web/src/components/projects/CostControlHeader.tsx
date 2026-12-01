// The top of a project's Cost Control tab (the shared project-tab frame, playbook #137): the title, a currency switch (only when the
// project has cost in more than one currency), the open section's one main action, four figures (Budget, Committed, Actual, Remaining)
// in the chosen currency and a bar of how much of the budget they use. The figures come from lib/costControlFrame.ts; nothing is fetched
// here and nothing is converted between currencies.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { ChipButton } from '../ui/ChipButton'
import { formatNumber } from '../../lib/format'
import type { CostHeaderFigures } from '../../lib/costControlFrame'

export interface CostHeaderAction {
  label: string
  onClick: () => void
}

interface Props {
  /** Null while there is no cost summary yet (then only the title and the actions are drawn). */
  figures: CostHeaderFigures | null
  currencies: readonly string[]
  currency: string
  onCurrency: (currency: string) => void
  /** The open section's one main action, or null when the caller may not use it (or the section has none). */
  action: CostHeaderAction | null
  /** A quieter action beside it (Sync POs). */
  secondary: CostHeaderAction | null
  isPhone: boolean
}

export function CostControlHeader({
  figures,
  currencies,
  currency,
  onCurrency,
  action,
  secondary,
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
  const dash = '—'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '4px' }}>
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
          {t('proj.detail.costControl')}
        </h2>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {currencies.length > 1 && (
            <div
              role="group"
              aria-label={t('proj.detail.ccCurrencyLabel')}
              data-testid="cc-currency-switch"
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
          {secondary && (
            <span data-testid="cc-header-secondary">
              <ActionButton variant="outline" onClick={secondary.onClick}>
                {secondary.label}
              </ActionButton>
            </span>
          )}
          {action && (
            <span data-testid="cc-header-action">
              <ActionButton variant="solid" onClick={action.onClick}>
                {action.label}
              </ActionButton>
            </span>
          )}
        </div>
      </div>

      {figures && (
        <>
          <div
            role="group"
            aria-label={t('proj.detail.ccTotalsLabel', { currency: figures.currency })}
            data-testid="cc-totals"
            style={{
              display: 'grid',
              gridTemplateColumns: isPhone
                ? 'repeat(2, minmax(0, 1fr))'
                : 'repeat(4, minmax(0, 1fr))',
              gap: '10px',
            }}
          >
            <div style={tile} data-testid="cc-kpi-budget">
              <span style={label}>{t('proj.detail.budget')}</span>
              <span style={big}>
                {figures.budget === null ? dash : formatNumber(figures.budget)}
              </span>
              <span style={sub}>
                {figures.budget === null ? t('proj.detail.noBudgetSet') : figures.currency}
              </span>
            </div>
            <div style={tile} data-testid="cc-kpi-committed">
              <span style={label}>{t('proj.detail.committed')}</span>
              <span style={{ ...big, color: theme.warning }}>
                {formatNumber(figures.committed)}
              </span>
              <span style={sub}>{t('proj.detail.ccCommittedHint')}</span>
            </div>
            <div style={tile} data-testid="cc-kpi-actual">
              <span style={label}>{t('proj.detail.actual')}</span>
              <span style={{ ...big, color: theme.accentSolid }}>
                {formatNumber(figures.actual)}
              </span>
              <span style={sub}>{t('proj.detail.ccActualHint')}</span>
            </div>
            <div style={tile} data-testid="cc-kpi-remaining">
              <span style={label}>{t('proj.detail.remaining')}</span>
              <span
                style={{
                  ...big,
                  color:
                    figures.remaining !== null && figures.remaining < 0
                      ? theme.danger
                      : theme.textPrimary,
                }}
              >
                {figures.remaining === null ? dash : formatNumber(figures.remaining)}
              </span>
              <span style={sub}>
                {figures.usedPct === null
                  ? t('proj.detail.ccNeedsBudget')
                  : t('proj.detail.ccUsedPct', { n: Math.round(figures.usedPct) })}
              </span>
            </div>
          </div>
          {figures.budget !== null && (
            <div>
              <div
                aria-hidden="true"
                data-testid="cc-bar"
                style={{
                  display: 'flex',
                  height: '10px',
                  borderRadius: '5px',
                  overflow: 'hidden',
                  background: theme.border,
                }}
              >
                <div
                  data-testid="cc-bar-actual"
                  style={{ width: `${figures.actualPct}%`, background: theme.accentSolid }}
                />
                <div
                  data-testid="cc-bar-committed"
                  style={{ width: `${figures.committedPct}%`, background: theme.warning }}
                />
              </div>
              <div
                style={{
                  display: 'flex',
                  gap: '14px',
                  marginTop: '6px',
                  fontSize: '11.5px',
                  color: theme.textSecondary,
                }}
              >
                <span>
                  <span style={swatch(theme.accentSolid)} />
                  {t('proj.detail.actual')}
                </span>
                <span>
                  <span style={swatch(theme.warning)} />
                  {t('proj.detail.committed')}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

const swatch = (color: string): React.CSSProperties => ({
  display: 'inline-block',
  width: '9px',
  height: '9px',
  borderRadius: '2px',
  background: color,
  marginInlineEnd: '5px',
})
