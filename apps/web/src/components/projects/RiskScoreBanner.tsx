// The coloured score strip of the risk form and the review form: the words come from the caller, the colour from the level of the score
// (lib/riskRegister.ts, the same function the map and the rows use) in the current theme.

import type React from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { toneColors } from '../../lib/frameTone'
import { riskLevel, riskLevelTone } from '../../lib/riskRegister'

export function RiskScoreBanner({ score, children }: { score: number; children: React.ReactNode }) {
  const { theme } = useTheme()
  const level = riskLevel(score)
  const c = toneColors(theme, riskLevelTone(level))
  return (
    <div
      data-testid="risk-score-banner"
      data-level={level}
      style={{
        marginBottom: '12px',
        padding: '10px',
        borderRadius: '8px',
        background: c.bg,
        border: `1px solid ${c.border}`,
        textAlign: 'center',
        fontWeight: 700,
        color: c.fg,
      }}
    >
      {children}
    </div>
  )
}
