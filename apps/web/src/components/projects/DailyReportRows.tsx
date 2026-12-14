// One repeating table of the Daily Site Report (activities, workers, equipment, stoppages, problems, ...): a titled card, a row of boxes per
// entry, an add button, an optional totals line. Every section of the report is one of these, so they look and behave the same (playbook
// #182). The boxes are the dense form look; nothing here knows what a section means.
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { denseFormStyles } from '../ui/fieldStyles'
import { ActionButton } from '../ui/ActionButton'

export type RowKind = 'text' | 'number' | 'time' | 'date' | 'unit' | 'select'

export interface RowColumn<T> {
  key: keyof T & string
  label: string
  kind?: RowKind
  width?: number | string
  options?: { value: string; label: string }[]
  // a box the person cannot type in for this row (shows `show(row)` instead)
  readOnlyWhen?: (row: T) => boolean
  show?: (row: T) => string
  // number boxes
  min?: number
  max?: number
  step?: number
  maxLength?: number
}

interface RowsSectionProps<T> {
  title: string
  hint?: React.ReactNode
  // shown at the end of the title row (a "photo required" note)
  badge?: React.ReactNode
  rows: T[]
  onChange: (rows: T[]) => void
  columns: RowColumn<T>[]
  makeRow: () => T
  addLabel: string
  disabled: boolean
  // the table is never narrower than this (it scrolls sideways in a narrow window instead of squeezing the boxes)
  minWidth: number
  // an extra cell at the end of each row (the photos of an activity)
  extra?: {
    label: string
    width: number | string
    render: (row: T, index: number) => React.ReactNode
  }
  // a totals line: `cells` are the texts under the columns, in order; `label` spans the first `labelSpan` columns
  totals?: { label: string; labelSpan: number; cells: React.ReactNode[] }
  testId?: string
}

export const UNITS_LIST_ID = 'dsr-units'

export function RowsSection<T extends object>({
  title,
  hint,
  badge,
  rows,
  onChange,
  columns,
  makeRow,
  addLabel,
  disabled,
  minWidth,
  extra,
  totals,
  testId,
}: RowsSectionProps<T>) {
  const { t } = useTranslation()
  const { theme, themeKey } = useTheme()
  const { isPhone } = useBreakpoint()
  const { inputStyle, selectStyle } = denseFormStyles(theme, { dark: themeKey === 'black' })

  const set = (index: number, key: keyof T & string, value: string) => {
    onChange(rows.map((r, i) => (i === index ? { ...r, [key]: value } : r)))
  }
  const head: React.CSSProperties = {
    textAlign: 'start',
    fontSize: 12,
    fontWeight: 600,
    color: theme.textSecondary,
    padding: '8px 8px',
    borderBottom: `1px solid ${theme.border}`,
    whiteSpace: 'nowrap',
  }
  const cell: React.CSSProperties = { padding: '6px 6px', verticalAlign: 'top' }

  // one box of one row: the same in the table and in the phone card
  const control = (row: T, index: number, c: RowColumn<T>) => {
    const readOnly = disabled || (c.readOnlyWhen?.(row) ?? false)
    const raw = c.show && c.readOnlyWhen?.(row) ? c.show(row) : String(row[c.key] ?? '')
    const ariaLabel = `${c.label} ${index + 1}`
    if (c.kind === 'select') {
      return (
        <select
          aria-label={ariaLabel}
          value={raw}
          disabled={readOnly}
          onChange={(e) => {
            set(index, c.key, e.target.value)
          }}
          style={selectStyle}
        >
          <option value="">{t('dsr.choose')}</option>
          {c.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
    }
    const type =
      c.kind === 'number'
        ? 'number'
        : c.kind === 'date'
          ? 'date'
          : c.kind === 'time'
            ? 'time'
            : 'text'
    return (
      <input
        aria-label={ariaLabel}
        type={type}
        value={raw}
        readOnly={readOnly}
        disabled={disabled}
        list={c.kind === 'unit' ? UNITS_LIST_ID : undefined}
        min={c.kind === 'number' ? (c.min ?? 0) : undefined}
        max={c.kind === 'number' ? c.max : undefined}
        step={c.kind === 'number' ? (c.step ?? 'any') : undefined}
        maxLength={c.maxLength}
        onChange={(e) => {
          set(index, c.key, e.target.value)
        }}
        style={{
          ...inputStyle,
          width: '100%',
          ...(readOnly && !disabled ? { background: theme.bgCanvas } : {}),
        }}
      />
    )
  }

  const removeButton = (index: number) =>
    disabled ? null : (
      <button
        type="button"
        aria-label={`${t('dsr.removeRow')} ${index + 1}`}
        title={t('dsr.removeRow')}
        onClick={() => {
          onChange(rows.filter((_, i) => i !== index))
        }}
        style={{
          width: 32,
          height: 32,
          border: `1px solid ${theme.border}`,
          borderRadius: 8,
          background: 'transparent',
          color: theme.textSecondary,
          cursor: 'pointer',
          fontSize: 14,
        }}
      >
        ✕
      </button>
    )

  const totalsLine = totals ? (
    <div
      data-testid={testId ? `${testId}-totals` : undefined}
      style={{
        display: 'flex',
        gap: 14,
        padding: '10px 14px',
        fontWeight: 700,
        color: theme.textPrimary,
      }}
    >
      <span>{totals.label}</span>
      {totals.cells.map((c, i) => (
        <span key={i}>{c}</span>
      ))}
    </div>
  ) : null

  const cardRow = (row: T, index: number) => (
    <li
      key={index}
      style={{
        listStyle: 'none',
        border: `1px solid ${theme.border}`,
        borderRadius: 10,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        {columns.map((c, ci) => {
          // the first text column (the description) takes the whole row
          const wide = ci === 0 && c.kind !== 'number'
          return (
            <div key={c.key} style={{ gridColumn: wide ? '1 / -1' : undefined, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color: theme.textSecondary,
                  marginBottom: 4,
                }}
              >
                {c.label}
              </div>
              {control(row, index, c)}
            </div>
          )
        })}
      </div>
      {extra && (
        <div>
          <div
            style={{ fontSize: 12, fontWeight: 500, color: theme.textSecondary, marginBottom: 4 }}
          >
            {extra.label}
          </div>
          {extra.render(row, index)}
        </div>
      )}
      {!disabled && <div style={{ alignSelf: 'flex-end' }}>{removeButton(index)}</div>}
    </li>
  )

  return (
    <section
      data-testid={testId}
      aria-label={title}
      style={{
        background: theme.bgSurface,
        border: `1px solid ${theme.border}`,
        borderRadius: 12,
        overflow: 'hidden',
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          padding: '12px 16px',
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: theme.textPrimary }}>
          {title}
        </h3>
        {badge}
      </div>
      {hint && (
        <div style={{ padding: '8px 16px 0', fontSize: 12, color: theme.textSecondary }}>
          {hint}
        </div>
      )}
      {isPhone ? (
        // a narrow screen gets one card per row instead of a table that scrolls sideways (the photo button would be off screen)
        <ul style={{ margin: 0, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {rows.map(cardRow)}
          {rows.length === 0 && (
            <li style={{ listStyle: 'none', fontSize: 13, color: theme.textSecondary }}>
              {t('dsr.noRows')}
            </li>
          )}
          {totalsLine && <li style={{ listStyle: 'none' }}>{totalsLine}</li>}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth, borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} style={{ ...head, width: c.width }} scope="col">
                    {c.label}
                  </th>
                ))}
                {extra && (
                  <th style={{ ...head, width: extra.width }} scope="col">
                    {extra.label}
                  </th>
                )}
                <th style={{ ...head, width: 44 }} scope="col">
                  <span
                    style={{
                      position: 'absolute',
                      width: 1,
                      height: 1,
                      overflow: 'hidden',
                      clip: 'rect(0 0 0 0)',
                    }}
                  >
                    {t('dsr.removeRow')}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} style={{ borderBottom: `1px solid ${theme.border}` }}>
                  {columns.map((c) => (
                    <td key={c.key} style={cell}>
                      {control(row, index, c)}
                    </td>
                  ))}
                  {extra && <td style={cell}>{extra.render(row, index)}</td>}
                  <td style={{ ...cell, textAlign: 'center' }}>{removeButton(index)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={columns.length + (extra ? 1 : 0) + 1}
                    style={{ padding: '14px 16px', fontSize: 13, color: theme.textSecondary }}
                  >
                    {t('dsr.noRows')}
                  </td>
                </tr>
              )}
              {totals && (
                <tr data-testid={testId ? `${testId}-totals` : undefined}>
                  <td
                    colSpan={totals.labelSpan}
                    style={{
                      ...cell,
                      padding: '10px 14px',
                      fontWeight: 700,
                      color: theme.textPrimary,
                    }}
                  >
                    {totals.label}
                  </td>
                  {totals.cells.map((c, i) => (
                    <td
                      key={i}
                      style={{
                        ...cell,
                        padding: '10px 14px',
                        fontWeight: 700,
                        color: theme.textPrimary,
                      }}
                    >
                      {c}
                    </td>
                  ))}
                  {/* the columns after the totals, plus the extra and remove cells, stay empty */}
                  <td
                    colSpan={Math.max(
                      1,
                      columns.length - totals.labelSpan - totals.cells.length + (extra ? 1 : 0) + 1,
                    )}
                    style={cell}
                  />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!disabled && (
        <div style={{ padding: '10px 16px' }}>
          <ActionButton
            variant="soft"
            size="sm"
            onClick={() => {
              onChange([...rows, makeRow()])
            }}
          >
            + {addLabel}
          </ActionButton>
        </div>
      )}
    </section>
  )
}
