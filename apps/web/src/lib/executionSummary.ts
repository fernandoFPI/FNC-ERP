// What the totals row of a project's Execution tab says (playbook #134). Everything comes from the lists the tab already loads
// (RFIs, NCRs, inspection requests, daily reports), so nothing is fetched for it. Pure functions, so one test file pins the rules.
//
// The status words are the ones the forms offer: RFI open / responded / closed, NCR open / pending_close / closed,
// inspection request pending / accepted / rejected ... A status this file has never heard of counts as OPEN for an NCR (it is
// "not closed"), so a status added later is shown rather than silently left out of the count (the opposite default from #33).

import { enumLabel } from '../i18n'

export interface ExecutionSummaryInput {
  rfis: readonly { status: string; requiredDate?: string | null }[]
  ncrs: readonly { status: string; severity: string }[]
  inspectionRequests: readonly { status: string }[]
  dailyReports: readonly { reportDate: string }[]
}

export interface ExecutionSummary {
  openRfis: number
  /** Open RFIs whose required date is before today. */
  overdueRfis: number
  /** NCRs not yet closed (open, pending close, anything else that is not closed). */
  openNcrs: number
  /** Of the open NCRs, how many are major or critical. */
  seriousNcrs: number
  /** Inspection requests still waiting to be inspected. */
  pendingInspections: number
  /** The newest daily report's date (as stored), or null when none was filed. */
  lastReportDate: string | null
  /** Whole days between that date and today (0 = today), or null when there is no report or the date cannot be read. */
  lastReportDaysAgo: number | null
}

/** Today as yyyy-mm-dd in the browser's own time zone (dates here are plain dates, never timestamps). */
export function todayIso(now: Date = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${m}-${d}`
}

/** yyyy-mm-dd (a longer timestamp is cut to its date) as a UTC day number, or null when it is not a date. */
function dayNumber(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!m) return null
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000)
}

export function summariseExecution(
  input: ExecutionSummaryInput,
  today: string = todayIso(),
): ExecutionSummary {
  const openRfis = input.rfis.filter((r) => r.status === 'open')
  const todayNo = dayNumber(today)
  const overdueRfis = openRfis.filter((r) => {
    const due = r.requiredDate ? dayNumber(r.requiredDate) : null
    return due !== null && todayNo !== null && due < todayNo
  }).length

  const openNcrs = input.ncrs.filter((n) => n.status !== 'closed')
  const seriousNcrs = openNcrs.filter(
    (n) => n.severity === 'major' || n.severity === 'critical',
  ).length

  const dates = input.dailyReports
    .map((r) => r.reportDate)
    .filter((d) => dayNumber(d) !== null)
    .sort()
  const last = dates.length > 0 ? dates[dates.length - 1] : null
  const lastNo = last ? dayNumber(last) : null

  return {
    openRfis: openRfis.length,
    overdueRfis,
    openNcrs: openNcrs.length,
    seriousNcrs,
    pendingInspections: input.inspectionRequests.filter((i) => i.status === 'pending').length,
    lastReportDate: last,
    lastReportDaysAgo: lastNo !== null && todayNo !== null ? Math.max(0, todayNo - lastNo) : null,
  }
}

/** A status as words: the translated enum value, or (English, where the enum value is the raw word) "Pending close". */
export function execStatusLabel(status: string): string {
  const label = enumLabel(status)
  if (label !== status) return label
  const words = status.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}
