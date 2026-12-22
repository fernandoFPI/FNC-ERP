// The top of a project tab in the shared frame (playbook #133 to #139): the tab's title, the ONE main action (null when the
// caller may not use it, or the tab has none) and a row of four totals. Used by the Attachments, Team and History tabs; the
// numbers are worked out by the caller (lib/projectAttachments.ts, lib/projectTeam.ts, lib/projectHistory.ts), nothing is
// fetched here.

import type React from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'

export interface TabTotal {
  /** Stable id (used for the test id). */
  id: string
  label: string
  value: React.ReactNode
  sub?: string
  /** The sub-line is a warning (red). */
  alert?: boolean
}

export interface TabHeaderAction {
  label: string
  onClick: () => void
}

interface Props {
  title: string
  /** Names the row of totals for a screen reader. */
  totalsLabel: string
  action: TabHeaderAction | null
  totals: TabTotal[]
  isPhone: boolean
  /** Prefix of the test ids (`<prefix>-header-action`, `<prefix>-totals`, `<prefix>-kpi-<id>`). */
  testIdPrefix: string
}

export function TabTotalsHeader({
  title,
  totalsLabel,
  action,
  totals,
  isPhone,
  testIdPrefix,
}: Props) {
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
    overflowWrap: 'anywhere',
  }
  const sub: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    color: theme.textSecondary,
    marginTop: '1px',
  }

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
          {title}
        </h2>
        {action && (
          <span data-testid={`${testIdPrefix}-header-action`}>
            <ActionButton variant="solid" onClick={action.onClick}>
              {action.label}
            </ActionButton>
          </span>
        )}
      </div>
      <div
        role="group"
        aria-label={totalsLabel}
        data-testid={`${testIdPrefix}-totals`}
        style={{
          display: 'grid',
          gridTemplateColumns: isPhone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
          gap: '10px',
        }}
      >
        {totals.map((k) => (
          <div key={k.id} style={tile} data-testid={`${testIdPrefix}-kpi-${k.id}`}>
            <span style={label}>{k.label}</span>
            <span style={big}>{k.value}</span>
            {k.sub ? (
              <span style={k.alert ? { ...sub, color: theme.danger, fontWeight: 600 } : sub}>
                {k.sub}
              </span>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
