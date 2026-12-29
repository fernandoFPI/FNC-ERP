// The rules of the Meetings (MOM) tab in the shared project-tab frame: the four header figures, which button a meeting or an action gets next,
// which statuses lock a meeting, the colours (as tones, so the theme decides the real colour), the list filter, the cross-meeting action tracker
// order and the weekday names of the calendar. Pure, so one test file pins them. The permissions are NOT decided here: the tab passes in
// `isAdmin` exactly as it always did (Issue has never been gated and still is not; Close meeting and Delete need `isAdmin`).

import { matchesQuery } from './executionRecords'
import type { Tone } from './frameTone'

export interface ActionLike {
  id: string
  status: string
  dueDate: string | null
  priority: string
  responsiblePerson: string | null
}

export interface MeetingLike<A extends ActionLike = ActionLike> {
  id: string
  meetingNumber: string
  title: string
  meetingType: string
  meetingDate: string
  status: string
  actions: readonly A[]
}

export const MEETING_STATUS_ORDER = ['draft', 'issued', 'closed']
export const ACTION_STATUS_ORDER = ['open', 'in_progress', 'closed']
const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }

/** An action counts as open until it is closed (so "in progress" is open). */
export function isActionOpen(a: Pick<ActionLike, 'status'>): boolean {
  return a.status !== 'closed'
}

/** Open and past its due date (strictly before today). An action with no due date is never overdue. */
export function isActionOverdue(a: Pick<ActionLike, 'status' | 'dueDate'>, today: string): boolean {
  return isActionOpen(a) && !!a.dueDate && a.dueDate < today
}

/** A closed meeting can no longer be changed: no Edit, no new action, no action edits. */
export function isMeetingLocked(m: Pick<MeetingLike, 'status'>): boolean {
  return m.status === 'closed'
}

export type MeetingStep = 'issue' | 'close' | null

/** The one main button of a meeting row: Issue on a draft (open to everyone who sees the tab), Close meeting on an issued one (admins only). */
export function meetingNextStep(status: string, isAdmin: boolean): MeetingStep {
  if (status === 'draft') return 'issue'
  if (status === 'issued' && isAdmin) return 'close'
  return null
}

/** Only an admin deletes a meeting, and only while it is a draft. */
export function canDeleteMeeting(status: string, isAdmin: boolean): boolean {
  return isAdmin && status === 'draft'
}

export function meetingStatusTone(status: string): Tone {
  if (status === 'issued') return 'accent'
  if (status === 'closed') return 'success'
  return 'neutral'
}

export function actionStatusTone(status: string): Tone {
  if (status === 'closed') return 'success'
  if (status === 'in_progress') return 'accent'
  return 'warning'
}

export function priorityTone(priority: string): Tone {
  if (priority === 'critical' || priority === 'high') return 'danger'
  if (priority === 'medium') return 'warning'
  return 'neutral'
}

export interface MeetingSummary {
  total: number
  drafts: number
  openActions: number
  overdueActions: number
  /** The soonest meeting dated today or later that is not closed yet, or null. */
  next: { id: string; date: string; title: string; meetingNumber: string } | null
}

export function summariseMeetings(meetings: readonly MeetingLike[], today: string): MeetingSummary {
  const actions = meetings.flatMap((m) => m.actions)
  const upcoming = meetings
    .filter((m) => m.status !== 'closed' && m.meetingDate.slice(0, 10) >= today)
    .sort((a, b) => a.meetingDate.slice(0, 10).localeCompare(b.meetingDate.slice(0, 10)))
  const first = upcoming.at(0)
  return {
    total: meetings.length,
    drafts: meetings.filter((m) => m.status === 'draft').length,
    openActions: actions.filter(isActionOpen).length,
    overdueActions: actions.filter((a) => isActionOverdue(a, today)).length,
    next: first
      ? {
          id: first.id,
          date: first.meetingDate.slice(0, 10),
          title: first.title,
          meetingNumber: first.meetingNumber,
        }
      : null,
  }
}

export function filterMeetings<T extends MeetingLike>(
  meetings: readonly T[],
  f: { statuses: readonly string[]; query: string },
): T[] {
  return meetings.filter(
    (m) =>
      (f.statuses.length === 0 || f.statuses.includes(m.status)) &&
      matchesQuery(f.query, m.meetingNumber, m.title),
  )
}

export type TrackerAction<A extends ActionLike> = A & {
  meetingId: string
  meetingNumber: string
  meetingTitle: string
  /** The meeting is closed, so the action is shown but cannot be changed. */
  readOnly: boolean
}

/** Every open action of every meeting: the overdue ones first, then by priority (critical first). The order inside a tie is the register's. */
export function trackerActions<A extends ActionLike & { meetingId: string }>(
  meetings: readonly MeetingLike<A>[],
  today: string,
): TrackerAction<A>[] {
  const rows = meetings.flatMap((m) =>
    m.actions.filter(isActionOpen).map((a) => ({
      ...a,
      meetingNumber: m.meetingNumber,
      meetingTitle: m.title,
      readOnly: isMeetingLocked(m),
    })),
  )
  return rows
    .map((r, i) => ({ r, i }))
    .sort((x, y) => {
      const ox = isActionOverdue(x.r, today)
      const oy = isActionOverdue(y.r, today)
      if (ox !== oy) return ox ? -1 : 1
      const d = (PRIORITY_RANK[x.r.priority] ?? 2) - (PRIORITY_RANK[y.r.priority] ?? 2)
      return d !== 0 ? d : x.i - y.i
    })
    .map((x) => x.r)
}

/** The seven weekday names, Sunday first, in the language shown (the calendar grid starts on Sunday). Falls back to English names. */
export function weekdayLabels(locale: string): string[] {
  const english = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  try {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    // 1 Jan 2023 was a Sunday.
    return english.map((_, i) => fmt.format(new Date(Date.UTC(2023, 0, 1 + i))))
  } catch {
    return english
  }
}
