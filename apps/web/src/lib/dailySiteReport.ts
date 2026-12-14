// Daily Site Report, the page's side (playbook #182). The server (services/gateway/src/lib/dailySiteReport.ts) is the authority for
// what a report may hold and when it can be submitted; this file holds what the form needs to draw and to say what is missing before
// the button is pressed: the empty form, the form <-> row conversions, the totals, the submission check. The lists and limits that the
// server also holds are pinned to its file by a test, so the two cannot drift.

export const STOPPAGE_REASONS = [
  'rain',
  'wind_dust',
  'genset_damaged',
  'equipment_breakdown',
  'power_cut',
  'material_shortage',
  'permit_delay',
  'client_instruction',
  'security',
  'other',
] as const
export type StoppageReason = (typeof STOPPAGE_REASONS)[number]

export const EQUIPMENT_OWNERSHIPS = ['company', 'rented'] as const

// Offered beside every unit box; a unit is free text up to 20 characters, so this is a convenience, not a limit.
export const UNIT_OPTIONS = ['m³', 'm²', 'm', 'ton', 'kg', 'Nos', 'Day', 'Hour'] as const

export const PHOTOS_PER_ACTIVITY = 10
export const PHOTO_MAX_MB = 15

export interface ReportPhoto {
  id: string
  fileId: string
  activityId: string
  filename: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

// A report as the list query returns it. The sections arrive as JSON.
export interface DailyReportRow {
  id: string
  projectId: string
  reportNumber: string
  reportDate: string
  preparedBy: string | null
  weatherConditions: string | null
  siteLocation: string | null
  shift: string | null
  siteSupervisor: string | null
  clientRepresentative: string | null
  status: 'draft' | 'submitted'
  submittedAt: string | null
  submittedByName: string | null
  activities: unknown
  companyWorkers: unknown
  dailyPaidWorkers: unknown
  equipment: unknown
  stoppages: unknown
  problems: unknown
  incompleteActivities: unknown
  tomorrowPlan: unknown
  createdByName: string | null
  callerCanReopen: boolean
  photos: ReportPhoto[]
  createdAt: string
  updatedAt: string
}

// The form keeps every number as the text typed, exactly what the server accepts (it reads a numeric string and drops an empty one).
export interface ActivityForm {
  id: string
  name: string
  qty: string
  unit: string
  progress: string
}
export interface WorkerForm {
  trade: string
  number: string
  hours: string
}
export interface EquipmentForm {
  name: string
  plateNo: string
  qty: string
  unit: string
  worked: string
  idle: string
  ownership: string
}
export interface StoppageForm {
  reason: string
  from: string
  to: string
  hours: string
  activity: string
  remarks: string
}
export interface ProblemForm {
  problem: string
  actionBy: string
}
export interface IncompleteForm {
  activity: string
  reason: string
  newDate: string
}
export interface TomorrowForm {
  activity: string
  qty: string
  unit: string
  workersNeeded: string
  equipment: string
}

export interface DailyReportForm {
  reportDate: string
  preparedBy: string
  weatherConditions: string
  siteLocation: string
  shift: string
  siteSupervisor: string
  clientRepresentative: string
  activities: ActivityForm[]
  companyWorkers: WorkerForm[]
  dailyPaidWorkers: WorkerForm[]
  equipment: EquipmentForm[]
  stoppages: StoppageForm[]
  problems: ProblemForm[]
  incompleteActivities: IncompleteForm[]
  tomorrowPlan: TomorrowForm[]
}

// "Today" for a site in Baghdad, not for the device's clock (playbook #155).
export function baghdadToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

// The id an activity keeps for good: the photos on it are tagged with it.
export function newActivityId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

export const emptyActivity = (): ActivityForm => ({
  id: newActivityId(),
  name: '',
  qty: '',
  unit: '',
  progress: '',
})
export const emptyWorker = (): WorkerForm => ({ trade: '', number: '', hours: '' })
export const emptyEquipment = (): EquipmentForm => ({
  name: '',
  plateNo: '',
  qty: '',
  unit: '',
  worked: '',
  idle: '',
  ownership: '',
})
export const emptyStoppage = (): StoppageForm => ({
  reason: '',
  from: '',
  to: '',
  hours: '',
  activity: '',
  remarks: '',
})
export const emptyProblem = (): ProblemForm => ({ problem: '', actionBy: '' })
export const emptyIncomplete = (): IncompleteForm => ({ activity: '', reason: '', newDate: '' })
export const emptyTomorrow = (): TomorrowForm => ({
  activity: '',
  qty: '',
  unit: '',
  workersNeeded: '',
  equipment: '',
})

// A new report starts with one empty row in the sections people always fill (the proposal's layout), so the form is never blank.
export function emptyReportForm(preparedBy = '', today: string = baghdadToday()): DailyReportForm {
  return {
    reportDate: today,
    preparedBy,
    weatherConditions: '',
    siteLocation: '',
    shift: '',
    siteSupervisor: '',
    clientRepresentative: '',
    activities: [emptyActivity()],
    companyWorkers: [emptyWorker()],
    dailyPaidWorkers: [emptyWorker()],
    equipment: [emptyEquipment()],
    stoppages: [],
    problems: [],
    incompleteActivities: [],
    tomorrowPlan: [emptyTomorrow()],
  }
}

// ── row <-> form ──────────────────────────────────────────────────────────────

type Raw = Record<string, unknown>
const list = (v: unknown): Raw[] =>
  Array.isArray(v) ? v.filter((r): r is Raw => typeof r === 'object' && r !== null) : []
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))

export function reportToForm(r: DailyReportRow): DailyReportForm {
  const rows = <T>(v: unknown, map: (x: Raw) => T, blank: () => T): T[] => {
    const out = list(v).map(map)
    return out.length > 0 ? out : [blank()]
  }
  const worker = (x: Raw): WorkerForm => ({
    trade: str(x.trade),
    number: str(x.number),
    hours: str(x.hours),
  })
  return {
    reportDate: r.reportDate,
    preparedBy: str(r.preparedBy),
    weatherConditions: str(r.weatherConditions),
    siteLocation: str(r.siteLocation),
    shift: str(r.shift),
    siteSupervisor: str(r.siteSupervisor),
    clientRepresentative: str(r.clientRepresentative),
    activities: rows(
      r.activities,
      (x) => ({
        id: str(x.id),
        name: str(x.name),
        qty: str(x.qty),
        unit: str(x.unit),
        progress: str(x.progress),
      }),
      emptyActivity,
    ),
    companyWorkers: rows(r.companyWorkers, worker, emptyWorker),
    dailyPaidWorkers: rows(r.dailyPaidWorkers, worker, emptyWorker),
    equipment: rows(
      r.equipment,
      (x) => ({
        name: str(x.name),
        plateNo: str(x.plateNo),
        qty: str(x.qty),
        unit: str(x.unit),
        worked: str(x.worked),
        idle: str(x.idle),
        ownership: str(x.ownership),
      }),
      emptyEquipment,
    ),
    stoppages: list(r.stoppages).map((x) => ({
      reason: str(x.reason),
      from: str(x.from),
      to: str(x.to),
      hours: str(x.hours),
      activity: str(x.activity),
      remarks: str(x.remarks),
    })),
    problems: list(r.problems).map((x) => ({ problem: str(x.problem), actionBy: str(x.actionBy) })),
    incompleteActivities: list(r.incompleteActivities).map((x) => ({
      activity: str(x.activity),
      reason: str(x.reason),
      newDate: str(x.newDate),
    })),
    tomorrowPlan: rows(
      r.tomorrowPlan,
      (x) => ({
        activity: str(x.activity),
        qty: str(x.qty),
        unit: str(x.unit),
        workersNeeded: str(x.workersNeeded),
        equipment: str(x.equipment),
      }),
      emptyTomorrow,
    ),
  }
}

// What is sent on a save: the whole form. The server drops rows nobody filled in and checks every value.
export function formToInput(f: DailyReportForm): Record<string, unknown> {
  return { ...f }
}

// ── totals ────────────────────────────────────────────────────────────────────

const toNumber = (s: string): number => {
  const n = Number(s.trim())
  return s.trim() !== '' && Number.isFinite(n) ? n : 0
}
const round2 = (n: number) => Math.round(n * 100) / 100

export function workerTotal(rows: readonly WorkerForm[]): number {
  return rows.reduce((sum, r) => sum + toNumber(r.number), 0)
}

const minutes = (hhmm: string): number | null => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

// Hours between two clock times of one day; null while either is missing or the end is not after the start. The server works the same
// figure out from the same times and keeps its own, so what is shown here is what is stored.
export function stoppageHoursFromTimes(from: string, to: string): number | null {
  const a = minutes(from)
  const b = minutes(to)
  if (a === null || b === null || b <= a) return null
  return round2((b - a) / 60)
}

export function stoppageRowHours(r: Pick<StoppageForm, 'from' | 'to' | 'hours'>): number {
  return stoppageHoursFromTimes(r.from, r.to) ?? toNumber(r.hours)
}

export function stoppageTotal(rows: readonly StoppageForm[]): number {
  return round2(rows.reduce((sum, r) => sum + stoppageRowHours(r), 0))
}

// ── photos and the submission check ───────────────────────────────────────────

export function photosByActivity(photos: readonly ReportPhoto[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const p of photos) out.set(p.activityId, (out.get(p.activityId) ?? 0) + 1)
  return out
}

export interface SubmissionCheck {
  // nothing on the report is an activity yet
  noActivities: boolean
  // activities that have some detail but no description (the server refuses them too)
  unnamed: number
  // activities with no photo on the SAVED report
  missingPhotos: number
  // true when the report can be submitted
  ok: boolean
}

// The same rule the server runs at Submit, applied to what the form holds and the photos the saved report has. An activity row nobody
// typed anything in is not an activity (the server drops it), so it neither counts nor blocks.
export function submissionCheck(
  activities: readonly ActivityForm[],
  photos: readonly ReportPhoto[],
): SubmissionCheck {
  const filled = activities.filter(
    (a) =>
      a.name.trim() !== '' ||
      a.qty.trim() !== '' ||
      a.unit.trim() !== '' ||
      a.progress.trim() !== '',
  )
  const counts = photosByActivity(photos)
  const unnamed = filled.filter((a) => a.name.trim() === '').length
  const missingPhotos = filled.filter((a) => (counts.get(a.id) ?? 0) < 1).length
  const noActivities = filled.length === 0
  return {
    noActivities,
    unnamed,
    missingPhotos,
    ok: !noActivities && unnamed === 0 && missingPhotos === 0,
  }
}

// A form with unsaved changes: compared as what would be sent, so an untouched empty row is not a change.
export const formSignature = (f: DailyReportForm): string => JSON.stringify(formToInput(f))
