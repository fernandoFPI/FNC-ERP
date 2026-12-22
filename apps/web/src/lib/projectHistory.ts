// The pure rules of the project History tab (shared project-tab frame, playbook #29 / #33 pattern). The log is `project_activity_log`:
// every event has a type string written by the gateway (`logActivity(...)`), the file routes and the projects service. This file maps
// EVERY one of those types to a group (for the filter chips) and a label (for the pill), and a test reads the source and fails when a
// type is written that is not mapped here, so a new type is never silently shown as a generic "Event". An unknown type still shows
// (as "Event", in the Everything view only). Nothing here is fetched.

export type HistoryGroup = 'status' | 'docs' | 'eng' | 'site' | 'team' | 'sched' | 'bids'

/** The filter chips after "Everything", in order. */
export const HISTORY_GROUPS: readonly HistoryGroup[] = [
  'status',
  'docs',
  'eng',
  'site',
  'team',
  'sched',
  'bids',
]

/** The words of the pill; each is a key `proj.detail.hiLabel_<label>` in both locale files. */
export type HistoryLabel =
  | 'status'
  | 'phase'
  | 'phaseOverride'
  | 'edit'
  | 'document'
  | 'drawing'
  | 'engineering'
  | 'preliminary'
  | 'rfi'
  | 'instruction'
  | 'inspection'
  | 'ncr'
  | 'hse'
  | 'itp'
  | 'report'
  | 'team'
  | 'stage'
  | 'baseline'
  | 'schedule'
  | 'progress'
  | 'resources'
  | 'bid'

export type HistoryTone = 'accent' | 'info' | 'success' | 'warning' | 'danger' | 'neutral'

interface EventInfo {
  group: HistoryGroup
  label: HistoryLabel
  /** Only where it differs from the group's colour (a removal or a rejection reads red). */
  tone?: HistoryTone
}

const e = (group: HistoryGroup, label: HistoryLabel, tone?: HistoryTone): EventInfo => ({
  group,
  label,
  tone,
})

/** Every event type that is written to the project log. Keep in step with the writers: the test fails when it is not. */
export const EVENT_TYPES: Record<string, EventInfo> = {
  // status and phase
  status_change: e('status', 'status'),
  phase_advance: e('status', 'phase'),
  admin_phase_override: e('status', 'phaseOverride', 'warning'),
  field_update: e('status', 'edit'),
  // documents (the client's documents)
  client_document_upload: e('docs', 'document'),
  client_document_update: e('docs', 'document'),
  client_document_revision: e('docs', 'document'),
  client_document_status: e('docs', 'document'),
  client_document_delete: e('docs', 'document', 'danger'),
  // the signed contract's files (Contract Management)
  contract_file_added: e('docs', 'document'),
  contract_file_removed: e('docs', 'document', 'danger'),
  // engineering (the project's own documents, drawings and the preliminary-engineering phases)
  engineering_doc_added: e('eng', 'engineering'),
  engineering_doc_deleted: e('eng', 'engineering', 'danger'),
  engineering_doc_revised: e('eng', 'engineering'),
  engineering_doc_status: e('eng', 'engineering'),
  engineering_doc_workflow: e('eng', 'engineering'),
  engineering_revision_issued: e('eng', 'engineering'),
  drawing_added: e('eng', 'drawing'),
  drawing_deleted: e('eng', 'drawing', 'danger'),
  drawing_revised: e('eng', 'drawing'),
  drawing_status: e('eng', 'drawing'),
  rfq_phase_status: e('eng', 'preliminary'),
  rfq_phase_notes: e('eng', 'preliminary'),
  rfq_phase_file: e('eng', 'preliminary'),
  rfq_phase_file_delete: e('eng', 'preliminary', 'danger'),
  // site (execution)
  rfi_created: e('site', 'rfi'),
  rfi_updated: e('site', 'rfi'),
  rfi_responded: e('site', 'rfi', 'success'),
  rfi_file: e('site', 'rfi'),
  rfi_deleted: e('site', 'rfi', 'danger'),
  si_created: e('site', 'instruction'),
  si_updated: e('site', 'instruction'),
  si_file: e('site', 'instruction'),
  si_deleted: e('site', 'instruction', 'danger'),
  ir_created: e('site', 'inspection'),
  ir_updated: e('site', 'inspection'),
  ir_file: e('site', 'inspection'),
  ir_deleted: e('site', 'inspection', 'danger'),
  ncr_created: e('site', 'ncr'),
  ncr_updated: e('site', 'ncr'),
  ncr_file: e('site', 'ncr'),
  ncr_deleted: e('site', 'ncr', 'danger'),
  hse_created: e('site', 'hse'),
  hse_updated: e('site', 'hse'),
  hse_file: e('site', 'hse'),
  hse_deleted: e('site', 'hse', 'danger'),
  itp_created: e('site', 'itp'),
  itp_items_saved: e('site', 'itp'),
  itp_deleted: e('site', 'itp', 'danger'),
  daily_report_created: e('site', 'report'),
  daily_report_updated: e('site', 'report'),
  daily_report_submitted: e('site', 'report'),
  daily_report_reopened: e('site', 'report', 'warning'),
  daily_report_deleted: e('site', 'report', 'danger'),
  // team
  team_add: e('team', 'team'),
  team_remove: e('team', 'team', 'danger'),
  // schedule
  stage_create: e('sched', 'stage'),
  stage_update: e('sched', 'stage'),
  baseline_created: e('sched', 'baseline'),
  schedule_imported: e('sched', 'schedule'),
  resources_leveled: e('sched', 'resources'),
  activity_progress: e('sched', 'progress'),
  // bids
  bid_package_file: e('bids', 'bid'),
  bid_deliverable_added: e('bids', 'bid'),
  bid_deliverable_status: e('bids', 'bid'),
  bid_deliverable_file: e('bids', 'bid'),
  bid_deliverable_deleted: e('bids', 'bid', 'danger'),
  bid_quotation_added: e('bids', 'bid'),
  bid_cost_updated: e('bids', 'bid'),
  bid_submitted: e('bids', 'bid'),
  bid_approved: e('bids', 'bid', 'success'),
  bid_rejected: e('bids', 'bid', 'danger'),
  bid_revised: e('bids', 'bid'),
}

/** The types that count as a phase change for the header (the project moved between statuses or phases). */
export const PHASE_CHANGE_TYPES: readonly string[] = [
  'status_change',
  'phase_advance',
  'admin_phase_override',
]

const GROUP_TONE: Record<HistoryGroup, HistoryTone> = {
  status: 'accent',
  docs: 'neutral',
  eng: 'info',
  site: 'warning',
  team: 'success',
  sched: 'info',
  bids: 'accent',
}

export interface DescribedEvent {
  /** The filter group, or null for a type nobody mapped (shown under Everything only). */
  group: HistoryGroup | null
  /** The pill's word; 'event' is the generic fallback for an unknown type. */
  label: HistoryLabel | 'event'
  tone: HistoryTone
  known: boolean
}

export function describeEventType(type: string): DescribedEvent {
  const info = Object.prototype.hasOwnProperty.call(EVENT_TYPES, type) ? EVENT_TYPES[type] : undefined
  if (!info) return { group: null, label: 'event', tone: 'neutral', known: false }
  return { group: info.group, label: info.label, tone: info.tone ?? GROUP_TONE[info.group], known: true }
}

export interface HistoryEvent {
  key: string
  type: string
  actor: string | null
  summary: string
  /** The time as the server sent it, or null when it has none. */
  at: string | null
  /** The time in milliseconds, or null when missing or not a date. */
  time: number | null
}

/** A raw log row (the page's `activityLog`, or a status-history row turned into one). */
export function toHistoryEvents(rows: readonly Record<string, unknown>[]): HistoryEvent[] {
  return rows.map((row, i) => {
    const at = row.createdAt == null || row.createdAt === '' ? null : String(row.createdAt)
    const parsed = at === null ? NaN : Date.parse(at)
    const actor = row.actorName == null ? '' : String(row.actorName).trim()
    return {
      key: row.id != null ? String(row.id) : `i${i}`,
      type: String(row.eventType ?? 'status_change'),
      // "System" is what the server writes for an event with no person: it names nobody
      actor: actor === '' || actor === 'System' ? null : actor,
      summary: String(row.summary ?? ''),
      at,
      time: Number.isNaN(parsed) ? null : parsed,
    }
  })
}

/** Newest first; an event with no usable time goes last, in the order it came. Does not change its input. */
export function sortNewestFirst(events: readonly HistoryEvent[]): HistoryEvent[] {
  return events
    .map((ev, i) => ({ ev, i }))
    .sort((a, b) => {
      const at = a.ev.time
      const bt = b.ev.time
      if (at === null && bt === null) return a.i - b.i
      if (at === null) return 1
      if (bt === null) return -1
      return bt - at || a.i - b.i
    })
    .map((x) => x.ev)
}

export interface HistorySummary {
  total: number
  /** Events in the 30 days before `now`. */
  recent: number
  /** Phase changes over the whole log (see PHASE_CHANGE_TYPES). */
  phaseChanges: number
  /** The summary text of the newest phase change, or null. */
  latestPhaseChange: string | null
  /** Different people (named actors) with an event in the 30 days before `now`. */
  peopleActive: number
  /** The newest event, or null for an empty log. */
  last: HistoryEvent | null
}

export const RECENT_DAYS = 30

export function summariseHistory(events: readonly HistoryEvent[], now: number): HistorySummary {
  const sorted = sortNewestFirst(events)
  const since = now - RECENT_DAYS * 24 * 60 * 60 * 1000
  const recentEvents = sorted.filter((ev) => ev.time !== null && ev.time >= since && ev.time <= now + 24 * 60 * 60 * 1000)
  const phase = sorted.filter((ev) => PHASE_CHANGE_TYPES.includes(ev.type))
  return {
    total: events.length,
    recent: recentEvents.length,
    phaseChanges: phase.length,
    latestPhaseChange: phase.length > 0 ? phase[0].summary : null,
    peopleActive: new Set(recentEvents.map((ev) => ev.actor).filter((a): a is string => !!a)).size,
    last: sorted.length > 0 ? sorted[0] : null,
  }
}

/** How many events each group has (for the chips). Unmapped types count only in `all`. */
export function groupCounts(events: readonly HistoryEvent[]): {
  all: number
  byGroup: Map<HistoryGroup, number>
} {
  const byGroup = new Map<HistoryGroup, number>()
  for (const ev of events) {
    const g = describeEventType(ev.type).group
    if (g) byGroup.set(g, (byGroup.get(g) ?? 0) + 1)
  }
  return { all: events.length, byGroup }
}

/** Every word typed must be found in the summary, the actor or the pill's words, in any order. Empty = everything. */
export function matchesHistorySearch(ev: HistoryEvent, query: string, labelText: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${ev.summary} ${ev.actor ?? ''} ${labelText}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** The calendar day of an event in the viewer's time zone, "YYYY-MM-DD", or "" for an event with no time. */
export function dayKey(time: number | null): string {
  if (time === null) return ''
  const d = new Date(time)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

export interface DayGroup {
  /** "YYYY-MM-DD", or "" for the events with no date. */
  day: string
  events: HistoryEvent[]
}

/** Consecutive events of the same day under one heading (the list is already newest first). */
export function groupByDay(events: readonly HistoryEvent[]): DayGroup[] {
  const out: DayGroup[] = []
  for (const ev of events) {
    const day = dayKey(ev.time)
    const last = out.at(-1)
    if (last && last.day === day) last.events.push(ev)
    else out.push({ day, events: [ev] })
  }
  return out
}

/** Events shown at first, and added by each "Show older". */
export const HISTORY_PAGE_SIZE = 50
