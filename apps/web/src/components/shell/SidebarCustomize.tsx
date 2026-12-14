// The pieces the sidebar draws so a person can arrange it (playbook #183): the small pin, hide and move buttons beside a row, and the bar at the
// top of the list (Pinned | All pages, Customize, Done, Reset). They hold no rule: what a click changes is worked out in lib/sidebarPrefs.ts and
// saved by hooks/useSidebarPrefs.ts; this file only draws and reports the click.
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useFocusRing } from '../ui/keyboardFocus'
import { shellFocusRing } from './shellParts'

type PrefIconName =
  | 'star'
  | 'star-filled'
  | 'eye'
  | 'eye-off'
  | 'sliders'
  | 'chevron-up'
  | 'chevron-down'
  | 'check'

function PrefIcon({ name }: { name: PrefIconName }) {
  const common = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  } as const
  switch (name) {
    case 'star':
      return (
        <svg {...common}>
          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
        </svg>
      )
    case 'star-filled':
      return (
        <svg {...common} fill="currentColor">
          <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
        </svg>
      )
    case 'eye':
      return (
        <svg {...common}>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      )
    case 'eye-off':
      return (
        <svg {...common}>
          <path d="M3 3l18 18" />
          <path d="M10.6 5.1A10.6 10.6 0 0112 5c6.4 0 10 7 10 7a17 17 0 01-3.2 4.1M6.5 6.6A17 17 0 002 12s3.6 7 10 7a10 10 0 004.4-1" />
          <path d="M9.9 9.9a3 3 0 004.2 4.2" />
        </svg>
      )
    case 'sliders':
      return (
        <svg {...common}>
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
      )
    case 'chevron-up':
      return (
        <svg {...common}>
          <path d="M6 15l6-6 6 6" />
        </svg>
      )
    case 'chevron-down':
      return (
        <svg {...common}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      )
    case 'check':
      return (
        <svg {...common}>
          <path d="M5 12l5 5 9-10" />
        </svg>
      )
  }
}

interface PrefButtonProps {
  icon: PrefIconName
  label: string
  // a toggle (pin, hide): says whether it is on. Left out for a plain action (move).
  pressed?: boolean
  disabled?: boolean
  // a larger target for a finger
  touch?: boolean
  // an exact size in pixels (the header button matches the collapse arrow beside it)
  size?: number
  onClick: () => void
}

// A small icon button beside a row. It is named for what it does to THAT row ("Pin Accounts Receivable"), so a screen reader hears the page.
export function PrefButton({
  icon,
  label,
  pressed,
  disabled = false,
  touch = false,
  size: exactSize,
  onClick,
}: PrefButtonProps) {
  const { theme } = useTheme()
  const { ring, handlers } = useFocusRing()
  const [hover, setHover] = useState(false)
  const size = exactSize ?? (touch ? 40 : 28)
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      disabled={disabled}
      onClick={onClick}
      {...handlers}
      onMouseEnter={() => {
        setHover(true)
      }}
      onMouseLeave={() => {
        setHover(false)
      }}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        border: 'none',
        borderRadius: '8px',
        background: pressed
          ? theme.accentBg
          : hover && !disabled
            ? theme.bgSurfaceHover
            : 'transparent',
        // the solid accent on its tint is the readable pair (the pale accent is under 4.5:1 there)
        color: pressed
          ? theme.accentSolid
          : disabled
            ? theme.textMuted
            : hover
              ? theme.textPrimary
              : theme.textSecondary,
        boxShadow: ring ? shellFocusRing(theme) : 'none',
        outline: 'none',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        WebkitTapHighlightColor: 'transparent',
        touchAction: 'manipulation',
      }}
    >
      <PrefIcon name={icon} />
    </button>
  )
}

// A text button for the bar (Done, Reset, and the two views).
function BarButton({
  children,
  onClick,
  variant = 'ghost',
  pressed,
  touch,
}: {
  children: React.ReactNode
  onClick: () => void
  variant?: 'ghost' | 'solid' | 'segment'
  pressed?: boolean
  touch?: boolean
}) {
  const { theme } = useTheme()
  const { ring, handlers } = useFocusRing()
  const [hover, setHover] = useState(false)
  const solid = variant === 'solid'
  const segment = variant === 'segment'
  return (
    <button
      type="button"
      onClick={onClick}
      {...(pressed === undefined ? {} : { 'aria-pressed': pressed })}
      {...handlers}
      onMouseEnter={() => {
        setHover(true)
      }}
      onMouseLeave={() => {
        setHover(false)
      }}
      style={{
        minHeight: touch ? '40px' : '28px',
        padding: '0 10px',
        border: 'none',
        borderRadius: segment ? '6px' : '8px',
        fontSize: '12px',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        background: solid
          ? theme.accentSolid
          : pressed
            ? theme.bgSurface
            : hover
              ? theme.bgSurfaceHover
              : 'transparent',
        color: solid ? theme.accentSolidText : pressed ? theme.accentSolid : theme.textSecondary,
        boxShadow: ring
          ? shellFocusRing(theme)
          : pressed && segment
            ? `0 0 0 1px ${theme.borderStrong}`
            : 'none',
        outline: 'none',
        WebkitTapHighlightColor: 'transparent',
        touchAction: 'manipulation',
      }}
    >
      {children}
    </button>
  )
}

interface CustomizeBarProps {
  editing: boolean
  // there is at least one pinned page the person can see: only then is there a Pinned view to choose
  hasPins: boolean
  view: 'pinned' | 'all'
  touch: boolean
  onView: (view: 'pinned' | 'all') => void
  onDone: () => void
  onReset: () => void
}

// The bar at the top of the list. Normal use: the two views, and only when something is pinned (otherwise there is no bar at all: Customize is in the
// sidebar header). Arranging: what to do, Reset, Done.
export function CustomizeBar({
  editing,
  hasPins,
  view,
  touch,
  onView,
  onDone,
  onReset,
}: CustomizeBarProps) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  if (editing) {
    return (
      <div
        role="toolbar"
        aria-label={t('shell.customize.toolbar')}
        style={{
          padding: '2px 2px 10px',
          borderBottom: `1px solid ${theme.border}`,
          marginBottom: 6,
        }}
      >
        <div
          style={{
            fontSize: 12,
            color: theme.textSecondary,
            lineHeight: 1.45,
            padding: '0 6px 8px',
          }}
        >
          {t('shell.customize.hint')}
        </div>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <BarButton onClick={onReset} touch={touch}>
            {t('shell.customize.reset')}
          </BarButton>
          <BarButton variant="solid" onClick={onDone} touch={touch}>
            {t('shell.customize.done')}
          </BarButton>
        </div>
      </div>
    )
  }
  if (!hasPins) return null
  return (
    <div role="toolbar" aria-label={t('shell.customize.toolbar')} style={{ padding: '0 2px 8px' }}>
      <div
        role="group"
        aria-label={t('shell.customize.view')}
        style={{
          display: 'flex',
          // hugs its two buttons instead of stretching across the sidebar
          width: 'fit-content',
          gap: 2,
          padding: 2,
          borderRadius: 8,
          background: theme.bgCanvas,
        }}
      >
        <BarButton
          variant="segment"
          pressed={view === 'pinned'}
          touch={touch}
          onClick={() => {
            onView('pinned')
          }}
        >
          {t('shell.customize.viewPinned')}
        </BarButton>
        <BarButton
          variant="segment"
          pressed={view === 'all'}
          touch={touch}
          onClick={() => {
            onView('all')
          }}
        >
          {t('shell.customize.viewAll')}
        </BarButton>
      </div>
    </div>
  )
}
