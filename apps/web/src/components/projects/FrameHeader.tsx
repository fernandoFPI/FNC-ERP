// The top of a project tab in the shared frame (Handover, Risk Register, Meetings): the title, the ONE main action of the open section (null when
// the caller may not use it, so the button is not drawn) and four figures. A figure may carry a tone, which colours its number (red for "open
// checklist items", "overdue"). Nothing is fetched here; the caller works the numbers out (lib/projectHandover.ts, lib/riskRegister.ts,
// lib/projectMeetings.ts).

import type React from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'

export interface FrameFigure {
  /** Stable id (the test id is `<prefix>-fig-<id>`). */
  id: string
  label: string
  value: React.ReactNode
  sub?: string
  /** Colours the number: warning, danger or success; none is the normal text colour. */
  tone?: 'warning' | 'danger' | 'success' | undefined
}

interface Props {
  title: string
  /** Names the row of figures for a screen reader. */
  figuresLabel: string
  action: { label: string; onClick: () => void } | null
  figures: FrameFigure[]
  isPhone: boolean
  /** Prefix of the test ids (`<prefix>-action`, `<prefix>-figures`, `<prefix>-fig-<id>`). */
  testIdPrefix: string
}

export function FrameHeader({ title, figuresLabel, action, figures, isPhone, testIdPrefix }: Props) {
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
  const sub: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    color: theme.textSecondary,
    marginTop: '1px',
    overflowWrap: 'anywhere',
  }
  const colour = (tone: FrameFigure['tone']) =>
    tone === 'danger'
      ? theme.danger
      : tone === 'warning'
        ? theme.warning
        : tone === 'success'
          ? theme.success
          : theme.textPrimary

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}>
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
          {title}
        </h2>
        {action && (
          <span data-testid={`${testIdPrefix}-action`}>
            <ActionButton variant="solid" onClick={action.onClick}>
              {action.label}
            </ActionButton>
          </span>
        )}
      </div>
      <div
        role="group"
        aria-label={figuresLabel}
        data-testid={`${testIdPrefix}-figures`}
        style={{
          display: 'grid',
          gridTemplateColumns: isPhone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
          gap: '10px',
        }}
      >
        {figures.map((f) => (
          <div key={f.id} style={tile} data-testid={`${testIdPrefix}-fig-${f.id}`}>
            <span style={label}>{f.label}</span>
            <span
              data-tone={f.tone ?? 'none'}
              style={{
                display: 'block',
                fontSize: '19px',
                fontWeight: 700,
                color: colour(f.tone),
                fontVariantNumeric: 'tabular-nums',
                marginTop: '2px',
                overflowWrap: 'anywhere',
              }}
            >
              {f.value}
            </span>
            {f.sub && <span style={sub}>{f.sub}</span>}
          </div>
        ))}
      </div>
    </div>
  )
}
