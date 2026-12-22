// The project's History tab in the shared project-tab frame: read-only, so a header with four figures and no action; a search box and one
// row of group chips; then the log grouped by day, newest first, 50 at a time. Every event type is mapped to a group and a label in
// lib/projectHistory.ts (a test fails when a type the backend writes is not mapped). A project with no activity log yet falls back to
// its status history, as the tab always did.

import React from 'react'
import { useTranslation } from 'react-i18next'
import { tl } from '../../i18n'
import {
  HISTORY_GROUPS,
  HISTORY_PAGE_SIZE,
  dayKey,
  describeEventType,
  groupByDay,
  groupCounts,
  matchesHistorySearch,
  sortNewestFirst,
  summariseHistory,
  toHistoryEvents,
  type HistoryEvent,
  type HistoryGroup,
  type HistoryTone,
} from '../../lib/projectHistory'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'
import { Badge, type BadgeVariant } from '../ui/Badge'
import { ChipButton } from '../ui/ChipButton'
import { SearchBox } from '../procurement/ListKit'
import { TabTotalsHeader } from './TabTotalsHeader'

interface Props {
  /** The project's activity log (`project.activityLog`), any order. */
  activityLog: Record<string, unknown>[]
  /** The project's status history, used only while the activity log is empty. */
  statusHistory: Record<string, unknown>[]
  /** The current time (tests pin it); the real clock when left out. */
  now?: number
}

const TONE_VARIANT: Record<HistoryTone, BadgeVariant> = {
  accent: 'accent',
  info: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  neutral: 'neutral',
}

const statusWord = (s: unknown): string => {
  const v = String(s ?? '')
  return tl('proj.detail.statusOpts', v, v.replace(/_/g, ' '))
}

export function HistoryTab({ activityLog, statusHistory, now }: Props) {
  const { t, i18n } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()
  const [group, setGroup] = React.useState<HistoryGroup | 'all'>('all')
  const [query, setQuery] = React.useState('')
  const [shown, setShown] = React.useState(HISTORY_PAGE_SIZE)

  const events = React.useMemo<HistoryEvent[]>(() => {
    if (activityLog.length > 0) return toHistoryEvents(activityLog)
    return toHistoryEvents(
      statusHistory.map((h) => ({
        eventType: 'status_change',
        actorName: h.changed_by_name ?? 'System',
        summary: h.from_status
          ? t('proj.detail.statusChangedFromTo', {
              from: statusWord(h.from_status),
              to: statusWord(h.to_status),
            }) + (h.reason ? t('proj.detail.reasonSuffix', { reason: String(h.reason) }) : '')
          : t('proj.detail.projectCreatedWithStatus', { status: statusWord(h.to_status) }),
        createdAt: h.created_at,
      })),
    )
    // t changes with the language: the fallback summaries are translated text
  }, [activityLog, statusHistory, t])

  const summary = summariseHistory(events, now ?? Date.now())
  const counts = groupCounts(events)
  const activeGroup: HistoryGroup | 'all' =
    group === 'all' || (counts.byGroup.get(group) ?? 0) > 0 ? group : 'all'
  const labelOf = (type: string): string => {
    const d = describeEventType(type)
    return t(`proj.detail.hiLabel_${d.label}`)
  }

  const matching = sortNewestFirst(
    events.filter(
      (ev) =>
        (activeGroup === 'all' || describeEventType(ev.type).group === activeGroup) &&
        matchesHistorySearch(ev, query, labelOf(ev.type)),
    ),
  )
  const visible = matching.slice(0, shown)
  const older = Math.max(0, matching.length - visible.length)
  const days = groupByDay(visible)
  const lang = i18n.language

  const dayHeading = (day: string): string => {
    if (!day) return t('proj.detail.hiUndated')
    const [y, m, d] = day.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(lang, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  }

  const showChips = counts.byGroup.size >= 2

  return (
    <div>
      <TabTotalsHeader
        title={t('proj.detail.hiTitle')}
        totalsLabel={t('proj.detail.hiTotalsLabel')}
        testIdPrefix="hi"
        isPhone={isPhone}
        action={null}
        totals={[
          {
            id: 'events',
            label: t('proj.detail.hiKpiEvents'),
            value: summary.recent,
            sub: t('proj.detail.hiKpiEventsSub', { n: summary.total }),
          },
          {
            id: 'phase',
            label: t('proj.detail.hiKpiPhase'),
            value: summary.phaseChanges,
            sub: summary.latestPhaseChange
              ? t('proj.detail.hiKpiPhaseSub', { text: summary.latestPhaseChange })
              : t('proj.detail.hiKpiPhaseNone'),
          },
          {
            id: 'people',
            label: t('proj.detail.hiKpiPeople'),
            value: summary.peopleActive,
            sub: t('proj.detail.hiKpiPeopleSub'),
          },
          {
            id: 'last',
            label: t('proj.detail.hiKpiLast'),
            value: summary.last && summary.last.time !== null ? dayKey(summary.last.time) : '—',
            sub: summary.last ? summary.last.summary : t('proj.detail.hiKpiLastNone'),
          },
        ]}
      />

      {events.length === 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '56px 0',
            gap: 8,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '14px', fontWeight: 600, color: theme.textPrimary }}>
            {t('proj.detail.noActivityYet')}
          </div>
          <div style={{ fontSize: '13px', color: theme.textSecondary }}>
            {t('proj.detail.projectEventsWillAppearHereAs')}
          </div>
        </div>
      ) : (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px 14px',
              marginBottom: '12px',
            }}
          >
            {showChips ? (
              <div
                role="group"
                aria-label={t('proj.detail.hiFilterGroups')}
                style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', flex: '1 1 auto' }}
              >
                <ChipButton
                  selected={activeGroup === 'all'}
                  onClick={() => {
                    setGroup('all')
                    setShown(HISTORY_PAGE_SIZE)
                  }}
                >
                  {t('proj.detail.hiGroup_all')}{' '}
                  <span style={{ fontSize: '12px', fontWeight: 500, color: theme.textSecondary }}>
                    {counts.all}
                  </span>
                </ChipButton>
                {HISTORY_GROUPS.filter((g) => (counts.byGroup.get(g) ?? 0) > 0).map((g) => (
                  <ChipButton
                    key={g}
                    selected={activeGroup === g}
                    onClick={() => {
                      setGroup(g)
                      setShown(HISTORY_PAGE_SIZE)
                    }}
                  >
                    {t(`proj.detail.hiGroup_${g}`)}{' '}
                    <span style={{ fontSize: '12px', fontWeight: 500, color: theme.textSecondary }}>
                      {counts.byGroup.get(g)}
                    </span>
                  </ChipButton>
                ))}
              </div>
            ) : (
              <span style={{ flex: '1 1 auto' }} />
            )}
            <SearchBox
              value={query}
              onChange={(v) => {
                setQuery(v)
                setShown(HISTORY_PAGE_SIZE)
              }}
              placeholder={t('proj.detail.hiSearchPlaceholder')}
            />
          </div>

          {matching.length === 0 ? (
            <div
              role="status"
              style={{ textAlign: 'center', padding: '32px 16px', color: theme.textSecondary }}
            >
              <div
                style={{ fontSize: '14px', fontWeight: 600, color: theme.textPrimary, marginBottom: 4 }}
              >
                {t('proj.detail.hiNoMatch')}
              </div>
              <div style={{ fontSize: '13px' }}>{t('proj.detail.hiNoMatchSub')}</div>
            </div>
          ) : (
            <div>
              {days.map((d) => (
                <section key={d.day || 'undated'} aria-label={dayHeading(d.day)}>
                  <h3
                    data-testid="hi-day"
                    style={{
                      margin: '14px 0 8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: theme.textSecondary,
                      letterSpacing: '0.04em',
                    }}
                  >
                    {dayHeading(d.day)}
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {d.events.map((ev) => {
                      const desc = describeEventType(ev.type)
                      return (
                        <div
                          key={ev.key}
                          data-testid="hi-row"
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '12px',
                            padding: '10px 14px',
                            background: theme.bgSurface,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '8px',
                          }}
                        >
                          <span style={{ flexShrink: 0, minWidth: isPhone ? 0 : 96, paddingTop: 1 }}>
                            <Badge variant={TONE_VARIANT[desc.tone]} size="sm">
                              {t(`proj.detail.hiLabel_${desc.label}`)}
                            </Badge>
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: '13px',
                                color: theme.textPrimary,
                                fontWeight: 500,
                                overflowWrap: 'anywhere',
                              }}
                            >
                              {ev.summary}
                            </div>
                            <div style={{ fontSize: '11.5px', color: theme.textSecondary, marginTop: 2 }}>
                              {ev.actor ? t('proj.detail.hiBy', { name: ev.actor }) : ''}
                              {isPhone && ev.time !== null
                                ? `${ev.actor ? ' · ' : ''}${new Date(ev.time).toLocaleTimeString(lang, {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''}
                            </div>
                          </div>
                          {!isPhone && ev.time !== null && (
                            <div
                              style={{
                                flexShrink: 0,
                                fontSize: '12px',
                                color: theme.textSecondary,
                                fontVariantNumeric: 'tabular-nums',
                                paddingTop: 2,
                              }}
                            >
                              {new Date(ev.time).toLocaleTimeString(lang, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              ))}
              {older > 0 && (
                <div style={{ textAlign: 'center', marginTop: '14px' }}>
                  <ActionButton
                    onClick={() => {
                      setShown((n) => n + HISTORY_PAGE_SIZE)
                    }}
                  >
                    {t('proj.detail.hiShowOlder', { n: older })}
                  </ActionButton>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
