// The earned-value numbers of the Planning tab's Overview in two panels (Cost and Time) instead of twelve tiles of one weight. The
// numbers come from lib/planningSummary.ts (evmPanels); this file only draws them. Nothing here calculates earned value.

import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { evmPanels, type PlanEvm, type PlanPanelFigure } from '../../lib/planningSummary'

export function PlanningEvmPanels({
  evm,
  currency,
  isPhone,
}: {
  evm: PlanEvm
  currency: string
  isPhone: boolean
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const panels = evmPanels(evm, currency)

  const colour = (tone: PlanPanelFigure['tone']) =>
    tone === 'good' ? theme.success : tone === 'bad' ? theme.danger : theme.textPrimary

  const panel = (id: 'cost' | 'time', title: string, figures: PlanPanelFigure[]) => (
    <section
      data-testid={`pl-panel-${id}`}
      aria-label={title}
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: 12,
        padding: 16,
        minWidth: 0,
      }}
    >
      <h3
        style={{
          margin: '0 0 8px',
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: theme.textSecondary,
        }}
      >
        {title}
      </h3>
      <dl style={{ margin: 0 }}>
        {figures.map((f) => (
          <div
            key={f.id}
            data-testid={`pl-evm-${f.id}`}
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: 12,
              padding: '6px 0',
              borderTop: `1px solid ${theme.border}`,
            }}
          >
            <dt style={{ fontSize: 13, color: theme.textSecondary, minWidth: 0 }}>
              {t(`proj.detail.plEvmName_${f.id}`)}
              <span style={{ marginInlineStart: 6, fontSize: 11, opacity: 0.8 }}>
                {f.id.toUpperCase()}
              </span>
            </dt>
            <dd
              data-tone={f.tone}
              style={{
                margin: 0,
                fontSize: 15,
                fontWeight: 700,
                color: colour(f.tone),
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
              }}
            >
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: isPhone ? '1fr' : 'repeat(auto-fit, minmax(280px, 1fr))',
        gap: 12,
        marginBottom: 12,
      }}
    >
      {panel('cost', t('proj.detail.plCostPanel'), panels.cost)}
      {panel('time', t('proj.detail.plTimePanel'), panels.time)}
    </div>
  )
}
