// The row above a list on the Execution tab (playbook #134): status chips with their counts on one side, a search box on the other.
// It only draws; the page keeps the ticked statuses (remembered for the browser tab) and the search text.

import { useTranslation } from 'react-i18next'
import { SearchBox } from '../procurement/ListKit'
import { StatusFilterChips } from './StatusFilterChips'
import type { StatusOption } from '../../lib/projectProcurementFilter'

interface Props {
  options: StatusOption[]
  selected: string[]
  /** How many records there are in all, for the "All" chip. */
  total: number
  /** How many the status filter and the search leave; with records but none shown, a short message says so. */
  shown: number
  onToggle: (value: string) => void
  onClear: () => void
  query: string
  onQuery: (value: string) => void
}

export function ExecutionListBar({
  options,
  selected,
  total,
  shown,
  onToggle,
  onClear,
  query,
  onQuery,
}: Props) {
  const { t } = useTranslation()
  // an empty project already says "none yet" in its own way; this is only for a filter that hides everything
  if (total === 0) return null
  return (
    <div style={{ marginBottom: '14px' }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px 14px',
        }}
      >
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <StatusFilterChips
            options={options}
            selected={selected}
            total={total}
            onToggle={onToggle}
            onClear={onClear}
            flush
          />
        </div>
        <SearchBox
          value={query}
          onChange={onQuery}
          placeholder={t('proj.detail.execSearchPlaceholder')}
        />
      </div>
      {shown === 0 && (
        <div
          role="status"
          data-testid="exec-no-matches"
          style={{
            padding: '24px 0',
            textAlign: 'center',
            fontSize: '13px',
            color: 'inherit',
            opacity: 0.7,
          }}
        >
          {t('proj.detail.execNoMatches')}
        </div>
      )}
    </div>
  )
}
