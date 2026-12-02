import { useState } from 'react'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'

interface PercentFieldProps {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  invalid?: boolean
  disabled?: boolean
}

/**
 * A percentage box: a number with a "%" after it, drawn like MoneyField (same height, edge and focus ring) so the two sit
 * side by side on one row. It only holds text; what the number means (and whether it is valid) is the caller's.
 */
export function PercentField({
  value,
  onChange,
  ariaLabel,
  invalid = false,
  disabled = false,
}: PercentFieldProps) {
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()
  const [focused, setFocused] = useState(false)
  const edge = invalid ? theme.danger : focused ? theme.accent : theme.borderField

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        height: `${isPhone ? 44 : 40}px`,
        boxSizing: 'border-box',
        padding: '0 12px',
        border: `1px solid ${edge}`,
        borderRadius: '10px',
        background: theme.bgSurface,
        boxShadow: focused ? `0 0 0 3px ${theme.accent}47` : 'none',
        opacity: disabled ? 0.6 : 1,
      }}
    >
      <input
        type="number"
        inputMode="decimal"
        min="0"
        max="100"
        step="any"
        aria-label={ariaLabel}
        aria-invalid={invalid ? true : undefined}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value)
        }}
        onFocus={() => {
          setFocused(true)
        }}
        onBlur={() => {
          setFocused(false)
        }}
        style={{
          flex: 1,
          minWidth: 0,
          height: '100%',
          border: 'none',
          outline: 'none',
          background: 'transparent',
          // 16px on a phone stops the browser zooming the page in when the box gets focus
          fontSize: isPhone ? '16px' : '14px',
          fontFamily: 'inherit',
          fontVariantNumeric: 'tabular-nums',
          color: theme.textPrimary,
          padding: 0,
        }}
      />
      <span
        aria-hidden="true"
        style={{ fontSize: '14px', fontWeight: 600, color: theme.textSecondary, flexShrink: 0 }}
      >
        %
      </span>
    </div>
  )
}
