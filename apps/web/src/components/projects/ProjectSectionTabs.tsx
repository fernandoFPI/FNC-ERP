// The sections of a project tab as tabs (the shared project-tab frame, playbook #133 and #134). The keys in `primaryKeys` are tabs;
// any other item is folded under a "More" tab that opens a short menu, and that tab shows the name of the section while one of them
// is open. Procurement folds Manufacturing Requests and Store Out; Execution has no More tab (all six sections are tabs). Counts are
// the totals, as before.

import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { OverflowMenu } from '../procurement/OverflowMenu'

export interface ProjectSectionTab<K extends string> {
  key: K
  label: string
  count: number
}

interface Props<K extends string> {
  /** Every section the caller may see, in order. */
  items: readonly ProjectSectionTab<K>[]
  /** The keys that are tabs of their own; every other item goes under "More". */
  primaryKeys: readonly K[]
  active: K
  onChange: (key: K) => void
  /** Names the row for a screen reader; the Procurement tab's name when left out. */
  ariaLabel?: string
}

export function ProjectSectionTabs<K extends string>({
  items,
  primaryKeys,
  active,
  onChange,
  ariaLabel,
}: Props<K>) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const primary = items.filter((i) => primaryKeys.includes(i.key))
  const more = items.filter((i) => !primaryKeys.includes(i.key))
  const activeMore = more.find((i) => i.key === active)

  const withCount = (i: ProjectSectionTab<K>) => (i.count > 0 ? `${i.label} (${i.count})` : i.label)

  return (
    <nav
      aria-label={ariaLabel ?? t('proj.detail.procurement')}
      style={{
        display: 'flex',
        borderBottom: `1px solid ${theme.border}`,
        marginBottom: '20px',
        overflowX: 'auto',
      }}
    >
      {primary.map((s) => {
        const on = active === s.key
        return (
          <button
            key={s.key}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => {
              onChange(s.key)
            }}
            style={{
              padding: '8px 20px',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: on ? 600 : 400,
              color: on ? theme.accentSolid : theme.textSecondary,
              borderBottom: `2px solid ${on ? theme.accentSolid : 'transparent'}`,
              marginBottom: '-1px',
              whiteSpace: 'nowrap',
            }}
          >
            {s.label}
            {s.count > 0 && (
              <span style={{ marginInlineStart: '5px', fontSize: '11px', opacity: 0.8 }}>
                ({s.count})
              </span>
            )}
          </button>
        )
      })}
      {more.length > 0 && (
        <OverflowMenu
          label={t('proj.detail.procMoreLabel')}
          tab={{
            text: activeMore ? withCount(activeMore) : t('proj.detail.procMore'),
            active: activeMore !== undefined,
          }}
          items={more.map((i) => ({
            key: i.key,
            label: withCount(i),
            onSelect: () => {
              onChange(i.key)
            },
          }))}
        />
      )}
    </nav>
  )
}
