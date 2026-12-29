// The probability-by-impact map of the Risk Register tab: a 5 x 5 grid (rows probability 5 down to 1, columns impact 1 to 5), each cell coloured
// by the level of its position's score (lib/riskRegister.ts `riskLevel`, with the server's cut-offs; a cell is a POSITION, so it never reads a saved
// risk's level) and showing how many risks sit in it.
// A click on a cell filters the list to it; a click on the chosen cell lets go. It only draws; the tab keeps the chosen cell.

import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { riskLevel, riskScore } from '../../lib/riskRegister'

interface Props {
  /** Risks per cell, keyed "probability,impact". */
  counts: Record<string, number>
  /** The chosen cell, keyed the same way, or null. */
  selected: string | null
  onSelect: (cell: string) => void
}

const AXIS = [1, 2, 3, 4, 5]

export function RiskHeatMap({ counts, selected, onSelect }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()

  const cellColours = (score: number) => {
    switch (riskLevel(score)) {
      case 'critical':
        return { bg: theme.danger, fg: theme.bgSurface, border: theme.danger }
      case 'high':
        return { bg: theme.dangerBg, fg: theme.danger, border: theme.dangerBorder }
      case 'medium':
        return { bg: theme.warningBg, fg: theme.warning, border: theme.warningBorder }
      default:
        return { bg: theme.successBg, fg: theme.success, border: theme.successBorder }
    }
  }

  return (
    <div
      data-testid="risk-heatmap"
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: '10px',
        padding: '12px 14px',
      }}
    >
      <h3
        style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700, color: theme.textPrimary }}
      >
        {t('proj.detail.rkMapTitle')}
      </h3>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '22px repeat(5, minmax(0, 1fr))',
          gap: '4px',
          alignItems: 'stretch',
        }}
      >
        {[5, 4, 3, 2, 1].map((p) => (
          <div key={p} style={{ display: 'contents' }}>
            <span
              style={{
                alignSelf: 'center',
                textAlign: 'center',
                fontSize: '11px',
                color: theme.textSecondary,
              }}
            >
              {p}
            </span>
            {AXIS.map((i) => {
              const key = `${p},${i}`
              const n = counts[key] ?? 0
              const c = cellColours(riskScore(p, i))
              const on = selected === key
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`risk-cell-${p}-${i}`}
                  data-level={riskLevel(riskScore(p, i))}
                  aria-pressed={on}
                  aria-label={t('proj.detail.rkCellLabel', { p, i, n })}
                  onClick={() => {
                    onSelect(key)
                  }}
                  style={{
                    height: '38px',
                    minWidth: 0,
                    borderRadius: '6px',
                    border: on ? `2px solid ${theme.textPrimary}` : `1px solid ${c.border}`,
                    background: c.bg,
                    color: c.fg,
                    fontSize: '13px',
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    cursor: 'pointer',
                  }}
                >
                  {n > 0 ? n : ''}
                </button>
              )
            })}
          </div>
        ))}
        <span />
        {AXIS.map((i) => (
          <span
            key={i}
            style={{ textAlign: 'center', fontSize: '11px', color: theme.textSecondary }}
          >
            {i}
          </span>
        ))}
      </div>
      <div style={{ fontSize: '11px', color: theme.textSecondary, marginTop: '6px' }}>
        {t('proj.detail.rkMapHint')}
      </div>
    </div>
  )
}
