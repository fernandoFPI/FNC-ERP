// The top of a project's Bidding Stage tab (the shared project-tab frame, playbook #139): the title, the one Upload action of the open
// file area and four figures. The figures come from lib/bidFiles.ts; nothing is fetched here.

import type React from 'react'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { formatBidBytes, type BidFileSummary } from '../../lib/bidFiles'

export interface BiddingHeaderAction {
  label: string
  onClick: () => void
}

interface Props {
  summary: BidFileSummary
  /** The names of the areas that hold no file yet, in the order of `summary.emptyKinds`. */
  emptyNames: readonly string[]
  /** The open area's Upload, or null when the caller may not (or the area is not a file area). */
  action: BiddingHeaderAction | null
  isPhone: boolean
}

const shortDate = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

export function BiddingHeader({ summary, emptyNames, action, isPhone }: Props) {
  const { t } = useTranslation()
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
    fontSize: '19px',
    fontWeight: 700,
    color: theme.textPrimary,
    fontVariantNumeric: 'tabular-nums',
    marginTop: '2px',
  }
  const sub: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    color: theme.textSecondary,
    marginTop: '1px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }
  const emptyCount = summary.emptyKinds.length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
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
          {t('proj.detail.biddingStage')}
        </h2>
        {action && (
          <span data-testid="bid-header-action">
            <ActionButton variant="solid" onClick={action.onClick}>
              {action.label}
            </ActionButton>
          </span>
        )}
      </div>
      <div
        role="group"
        aria-label={t('proj.detail.bidTotalsLabel')}
        data-testid="bid-totals"
        style={{
          display: 'grid',
          gridTemplateColumns: isPhone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(4, minmax(0, 1fr))',
          gap: '10px',
        }}
      >
        <div style={tile} data-testid="bid-kpi-files">
          <span style={label}>{t('proj.detail.bidFilesTile')}</span>
          <span style={big}>{summary.count}</span>
          <span style={sub}>{t('proj.detail.bidFilesHint', { n: summary.areas })}</span>
        </div>
        <div style={tile} data-testid="bid-kpi-size">
          <span style={label}>{t('proj.detail.bidSizeTile')}</span>
          <span style={big}>{formatBidBytes(summary.sizeBytes)}</span>
          <span style={sub}>{t('proj.detail.bidSizeHint')}</span>
        </div>
        <div style={tile} data-testid="bid-kpi-last">
          <span style={label}>{t('proj.detail.bidLastTile')}</span>
          <span style={big}>{summary.last ? shortDate(summary.last.createdAt) : '—'}</span>
          <span style={sub} title={summary.last?.name}>
            {summary.last ? summary.last.name : t('proj.detail.bidLastNone')}
          </span>
        </div>
        <div style={tile} data-testid="bid-kpi-empty">
          <span style={label}>{t('proj.detail.bidEmptyTile')}</span>
          <span style={{ ...big, color: emptyCount > 0 ? theme.warning : theme.success }}>
            {emptyCount}
          </span>
          <span style={sub} title={emptyNames.join(', ')}>
            {emptyCount > 0 ? emptyNames.join(', ') : t('proj.detail.bidEmptyNone')}
          </span>
        </div>
      </div>
    </div>
  )
}
