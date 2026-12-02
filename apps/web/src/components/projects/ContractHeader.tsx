// The top of a project's Contract Management tab (the shared project-tab frame, playbook #136): the title, the ONE main action
// (a new contract) and a row of totals for all the project's contracts, per currency. Everything shown is already on the page.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { formatNumber } from '../../lib/format'
import { summariseContracts, type ContractTotalsInput } from '../../lib/contractTotals'

interface Props {
  contracts: readonly ContractTotalsInput[]
  /** Starts a new contract, or null when the caller may not (the button is then not drawn). */
  onNew: (() => void) | null
  isPhone: boolean
}

export function ContractHeader({ contracts, onNew, isPhone }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const totals = summariseContracts(contracts)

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

  const money = (testKey: string, amounts: Record<string, number>, alertWhenPositive = false) => (
    <div data-testid={testKey}>
      {totals.currencies.map((c) => {
        const v = amounts[c] ?? 0
        return (
          <span
            key={c}
            data-testid={`${testKey}-${c}`}
            style={{
              ...big,
              fontSize: totals.currencies.length > 1 ? '14px' : '18px',
              color: alertWhenPositive && v > 0 ? theme.danger : theme.textPrimary,
            }}
          >
            {formatNumber(v)}
            <span style={{ fontSize: '11px', fontWeight: 500, color: theme.textSecondary }}>
              {' '}
              {c}
            </span>
          </span>
        )
      })}
    </div>
  )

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
          {t('proj.detail.contractManagement')}
        </h2>
        {onNew && (
          <span data-testid="contract-header-action">
            <ActionButton variant="solid" onClick={onNew}>
              {t('proj.detail.newContract')}
            </ActionButton>
          </span>
        )}
      </div>

      {totals.count > 0 && (
        <div
          role="group"
          aria-label={t('proj.detail.contractTotalsLabel')}
          data-testid="contract-totals"
          style={{
            display: 'grid',
            gridTemplateColumns: isPhone
              ? 'repeat(2, minmax(0, 1fr))'
              : 'repeat(4, minmax(0, 1fr))',
            gap: '10px',
          }}
        >
          <div style={tile} data-testid="contract-kpi-count">
            <span style={label}>{t('proj.detail.contractsTile')}</span>
            <span style={big}>{totals.count}</span>
            <span style={sub}>{t('proj.detail.contractActiveCount', { n: totals.active })}</span>
          </div>
          <div style={tile} data-testid="contract-kpi-value">
            <span style={label}>{t('proj.detail.contractValue2')}</span>
            {money('contract-value', totals.value)}
          </div>
          <div style={tile} data-testid="contract-kpi-invoiced">
            <span style={label}>{t('proj.detail.totalInvoiced')}</span>
            {money('contract-invoiced', totals.invoiced)}
          </div>
          <div style={tile} data-testid="contract-kpi-outstanding">
            <span style={label}>{t('proj.detail.outstanding')}</span>
            {money('contract-outstanding', totals.outstanding, true)}
          </div>
        </div>
      )}
    </div>
  )
}
