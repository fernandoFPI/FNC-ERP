// A status word as a small rounded pill, coloured from the theme by tone (the shared project-tab frame). Used by the Handover, Risk Register
// and Meetings tabs for certificate, punch, risk and meeting statuses, priorities and the "open actions" count.

import type React from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { toneColors, type Tone } from '../../lib/frameTone'

interface Props {
  tone: Tone
  children: React.ReactNode
  /** Stable hook for tests and for the row that wants to say which tone it drew. */
  testId?: string
}

export function TonePill({ tone, children, testId }: Props) {
  const { theme } = useTheme()
  const c = toneColors(theme, tone)
  return (
    <span
      data-testid={testId}
      data-tone={tone}
      style={{
        display: 'inline-block',
        fontSize: '11.5px',
        fontWeight: 600,
        lineHeight: 1.4,
        padding: '2px 9px',
        borderRadius: '999px',
        background: c.bg,
        color: c.fg,
        border: `1px solid ${c.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  )
}
