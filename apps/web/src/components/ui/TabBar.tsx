import React, { useState } from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { ScrollFadeRow } from './ScrollFadeRow'
import { isKeyboardFocus } from './keyboardFocus'

interface Tab {
  key: string
  label: string
  badge?: number
  group?: string
}

interface TabBarProps {
  tabs: Tab[]
  active: string
  onChange: (key: string) => void
  /** Shorter labels shown on phone, keyed by tab key — falls back to `label`. */
  phoneLabels?: Partial<Record<string, string>>
  /** Background this strip sits on, for the ScrollFadeRow edge fade. Defaults to page canvas. */
  fadeColor?: string
  /**
   * Opt-in: inactive tabs in the readable secondary grey (the default pale grey is 2.6:1 on white, text needs 4.5:1), the
   * active tab in the solid accent and semibold, slightly larger, and a ring for keyboard focus. Off, nothing changes.
   */
  readable?: boolean
  /**
   * Opt-in: every tab gets a small "open in a window" icon at its end. It is drawn while the pointer is over the tab, while
   * the icon has keyboard focus and on the active tab (on a phone, which has no hover, on the active tab only), and it is a
   * sibling of the tab button, never inside it. Pressing it calls this with the tab's key and does not switch tabs.
   * Off, the bar is exactly as it was.
   */
  onPopOut?: (key: string) => void
  /** Names the icon for a screen reader and as its tooltip, from the tab's label ("Open Execution in a window"). */
  popOutLabel?: (tabLabel: string) => string
}

export function TabBar({
  tabs,
  active,
  onChange,
  phoneLabels,
  fadeColor,
  readable = false,
  onPopOut,
  popOutLabel,
}: TabBarProps) {
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()
  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)

  return (
    <ScrollFadeRow
      fadeColor={fadeColor}
      style={{
        borderBottom: `1px solid ${theme.border}`,
      }}
    >
      {tabs.map((tab, i) => {
        const isActive = tab.key === active
        const prevGroup = i > 0 ? tabs[i - 1].group : undefined
        const newGroup = tab.group && tab.group !== prevGroup
        const tabButton = (
          <button
            onClick={() => {
              onChange(tab.key)
            }}
            style={{
              background: 'transparent',
              border: 'none',
              borderBottom: isActive
                ? `2px solid ${readable ? theme.accentSolid : theme.accent}`
                : '2px solid transparent',
              padding: isPhone
                ? readable
                  ? '11px 12px'
                  : '9px 12px'
                : readable
                  ? '12px 16px'
                  : '10px 16px',
              // room for the icon at the end of the tab, so it never sits on the label
              ...(onPopOut ? { paddingInlineEnd: isPhone ? '28px' : '30px' } : {}),
              fontSize: isPhone ? (readable ? '13px' : '12px') : readable ? '14px' : '13px',
              fontWeight: isActive ? (readable ? 600 : 500) : 400,
              color: isActive
                ? readable
                  ? theme.accentSolid
                  : theme.accent
                : readable
                  ? theme.textSecondary
                  : theme.textMuted,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'color 0.15s, border-color 0.15s',
              fontFamily: 'inherit',
              marginBottom: '-1px',
              flexShrink: 0,
            }}
            onMouseEnter={(e) => {
              if (!isActive)
                e.currentTarget.style.color = readable ? theme.textPrimary : theme.textSecondary
            }}
            onMouseLeave={(e) => {
              if (!isActive)
                e.currentTarget.style.color = readable ? theme.textSecondary : theme.textMuted
            }}
            onFocus={(e) => {
              if (readable && isKeyboardFocus(e.currentTarget))
                e.currentTarget.style.boxShadow = `inset 0 0 0 2px ${theme.accentSolid}`
            }}
            onBlur={(e) => {
              if (readable) e.currentTarget.style.boxShadow = 'none'
            }}
          >
            {isPhone ? (phoneLabels?.[tab.key] ?? tab.label) : tab.label}
            {tab.badge !== undefined && tab.badge > 0 && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '1px 5px',
                  borderRadius: '10px',
                  background: theme.accentBg,
                  color: readable ? theme.accentSolid : theme.accent,
                  border: `1px solid ${theme.accentBorder}`,
                }}
              >
                {tab.badge}
              </span>
            )}
          </button>
        )
        const popVisible = isActive || (!isPhone && (hoverKey === tab.key || focusKey === tab.key))
        const popName = popOutLabel ? popOutLabel(tab.label) : tab.label
        return (
          <React.Fragment key={tab.key}>
            {newGroup && i > 0 && (
              <div
                aria-hidden
                style={{
                  flexShrink: 0,
                  alignSelf: 'center',
                  width: '1px',
                  height: '18px',
                  background: theme.border,
                  margin: '0 12px',
                }}
              />
            )}
            {onPopOut ? (
              <div
                data-tab-cell={tab.key}
                style={{ position: 'relative', display: 'flex', flexShrink: 0 }}
                onMouseEnter={() => {
                  setHoverKey(tab.key)
                }}
                onMouseLeave={() => {
                  setHoverKey((k) => (k === tab.key ? null : k))
                }}
              >
                {tabButton}
                <button
                  type="button"
                  data-tab-popout={tab.key}
                  aria-label={popName}
                  title={popName}
                  onClick={() => {
                    onPopOut(tab.key)
                  }}
                  onFocus={(e) => {
                    if (isKeyboardFocus(e.currentTarget)) setFocusKey(tab.key)
                  }}
                  onBlur={() => {
                    setFocusKey((k) => (k === tab.key ? null : k))
                  }}
                  style={{
                    position: 'absolute',
                    insetInlineEnd: '6px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: '22px',
                    height: '22px',
                    padding: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: 'none',
                    borderRadius: '6px',
                    background: focusKey === tab.key ? theme.accentBg : 'transparent',
                    color: focusKey === tab.key ? theme.accentSolid : theme.textSecondary,
                    boxShadow: focusKey === tab.key ? `0 0 0 2px ${theme.accentSolid}` : 'none',
                    cursor: 'pointer',
                    opacity: popVisible ? 1 : 0,
                    // an icon nobody can see must not catch a click meant for the tab
                    pointerEvents: popVisible ? 'auto' : 'none',
                    transition: 'opacity 0.12s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = theme.accentBg
                    e.currentTarget.style.color = theme.accentSolid
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background =
                      focusKey === tab.key ? theme.accentBg : 'transparent'
                    e.currentTarget.style.color =
                      focusKey === tab.key ? theme.accentSolid : theme.textSecondary
                  }}
                >
                  <svg
                    aria-hidden="true"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M15 3h6v6" />
                    <path d="M10 14 21 3" />
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  </svg>
                </button>
              </div>
            ) : (
              tabButton
            )}
          </React.Fragment>
        )
      })}
    </ScrollFadeRow>
  )
}
