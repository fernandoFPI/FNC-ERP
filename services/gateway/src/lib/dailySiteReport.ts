// Daily Site Report rules (playbook #182): what a report may hold, and what has to be true before it can be submitted. Pure functions,
// so the resolvers and the tests read one definition. The report's sections are JSON on one row (migration 356); the database does
// not judge their shape, so everything that reaches it comes through `normaliseDailyReport` first.
import { randomUUID } from 'node:crypto'

// The stoppage reasons the site engineer chooses from. Stored as these keys (never the translated words), so the list can be shown in
// any language and a comparison never depends on a label.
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

// More rows than a real day has: a guard against a runaway client, not a business limit.
export const MAX_ROWS_PER_SECTION = 100
const MAX_TEXT = 500
const MAX_SHORT_TEXT = 255
const MAX_UNIT = 20

export interface ReportActivity {
  id: string
  name: string
  qty: number | null
  unit: string
  progress: number | null
}
export interface ReportWorkerRow {
  trade: string
  number: number | null
  hours: number | null
}
export interface ReportEquipmentRow {
  name: string
  plateNo: string
  qty: number | null
  unit: string
  worked: number | null
  idle: number | null
  ownership: '' | (typeof EQUIPMENT_OWNERSHIPS)[number]
}
export interface ReportStoppage {
  reason: StoppageReason
  from: string
  to: string
  hours: number | null
  activity: string
  remarks: string
}
export interface ReportProblem {
  problem: string
  actionBy: string
}
export interface ReportIncomplete {
  activity: string
  reason: string
  newDate: string
}
export interface ReportTomorrowRow {
  activity: string
  qty: number | null
  unit: string
  workersNeeded: number | null
  equipment: string
}

// What a save changes. A field that is LEFT OUT of the input is undefined and stays as it is on an update (a client that sends only
// what it changed can never wipe a section, or the photos that hang off its activities); a field that is sent, even empty, replaces it.
export interface NormalisedDailyReport {
  reportDate?: string | null | undefined
  preparedBy?: string | null | undefined
  weatherConditions?: string | null | undefined
  siteLocation?: string | null | undefined
  shift?: string | null | undefined
  siteSupervisor?: string | null | undefined
  clientRepresentative?: string | null | undefined
  activities?: ReportActivity[] | undefined
  companyWorkers?: ReportWorkerRow[] | undefined
  dailyPaidWorkers?: ReportWorkerRow[] | undefined
  equipment?: ReportEquipmentRow[] | undefined
  stoppages?: ReportStoppage[] | undefined
  problems?: ReportProblem[] | undefined
  incompleteActivities?: ReportIncomplete[] | undefined
  tomorrowPlan?: ReportTomorrowRow[] | undefined
}

type Raw = Record<string, unknown>

function isRecord(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// ── primitive readers ─────────────────────────────────────────────────────────

function text(v: unknown, max: number, where: string): string {
  if (v === null || v === undefined) return ''
  if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`${where} must be text`)
  const s = String(v).trim()
  if (s.length > max) throw new Error(`${where} is ${s.length} characters, the limit is ${max}`)
  return s
}

// Empty or missing is "not filled in" (null); anything else has to be a plain finite number inside the range.
function num(v: unknown, where: string, min: number, max: number, integer = false): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'string') {
    if (v.trim() === '') return null
    if (!/^-?\d+(\.\d+)?$/.test(v.trim())) throw new Error(`${where} must be a number`)
  } else if (typeof v !== 'number') {
    throw new Error(`${where} must be a number`)
  }
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`${where} must be a number`)
  if (n < min || n > max) throw new Error(`${where} must be between ${min} and ${max}`)
  if (integer && !Number.isInteger(n)) throw new Error(`${where} must be a whole number`)
  // two decimals are plenty for a site report and keep what is stored equal to what was typed
  return Math.round(n * 100) / 100
}

function isoDate(v: unknown, where: string): string {
  const s = text(v, 10, where)
  if (s === '') return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`${where} must be a date`)
  const d = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`${where} is not a real date`)
  return s
}

function clock(v: unknown, where: string): string {
  const s = text(v, 5, where)
  if (s === '') return ''
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error(`${where} must be a time like 08:30`)
  return s
}

function rows(v: unknown, where: string): Raw[] {
  if (v === null || v === undefined) return []
  if (!Array.isArray(v)) throw new Error(`${where} must be a list`)
  if (v.length > MAX_ROWS_PER_SECTION) throw new Error(`${where} has ${v.length} rows, the limit is ${MAX_ROWS_PER_SECTION}`)
  return v.map((r, i) => {
    if (!isRecord(r)) throw new Error(`${where}, row ${i + 1} is not a record`)
    return r
  })
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))

// Hours between two clock times on the same day, two decimals; null when either is empty.
export function stoppageHours(from: string, to: string): number | null {
  if (from === '' || to === '') return null
  return Math.round(((minutes(to) - minutes(from)) / 60) * 100) / 100
}

// ── sections ──────────────────────────────────────────────────────────────────
// A row nobody filled in (the empty line a form starts with) is dropped, so it never counts as an activity or blocks a submission.

export function normaliseActivities(v: unknown): ReportActivity[] {
  const out: ReportActivity[] = []
  const seen = new Set<string>()
  rows(v, 'Activities').forEach((r, i) => {
    const where = `Activity ${i + 1}`
    const name = text(r.name, MAX_TEXT, `${where}: description`)
    const qty = num(r.qty, `${where}: quantity`, 0, 1_000_000_000)
    const unit = text(r.unit, MAX_UNIT, `${where}: unit`)
    const progress = num(r.progress, `${where}: progress`, 0, 100)
    if (name === '' && qty === null && unit === '' && progress === null) return
    let id = r.id === undefined || r.id === null || r.id === '' ? randomUUID() : text(r.id, 64, `${where}: id`)
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(`${where}: id is not valid`)
    if (seen.has(id)) throw new Error(`${where}: id is used by another activity`)
    seen.add(id)
    id = id.trim()
    out.push({ id, name, qty, unit, progress })
  })
  return out
}

function normaliseWorkers(v: unknown, label: string): ReportWorkerRow[] {
  const out: ReportWorkerRow[] = []
  rows(v, label).forEach((r, i) => {
    const where = `${label}, row ${i + 1}`
    const trade = text(r.trade, MAX_SHORT_TEXT, `${where}: trade`)
    const number = num(r.number, `${where}: number`, 0, 100_000, true)
    const hours = num(r.hours, `${where}: hours`, 0, 24)
    if (trade === '' && number === null && hours === null) return
    out.push({ trade, number, hours })
  })
  return out
}

export function normaliseEquipment(v: unknown): ReportEquipmentRow[] {
  const out: ReportEquipmentRow[] = []
  rows(v, 'Equipment').forEach((r, i) => {
    const where = `Equipment ${i + 1}`
    const name = text(r.name, MAX_SHORT_TEXT, `${where}: name`)
    const plateNo = text(r.plateNo, 50, `${where}: ID / plate no.`)
    const qty = num(r.qty, `${where}: quantity`, 0, 100_000)
    const unit = text(r.unit, MAX_UNIT, `${where}: unit`)
    const worked = num(r.worked, `${where}: worked hours`, 0, 24)
    const idle = num(r.idle, `${where}: idle hours`, 0, 24)
    const ownershipRaw = text(r.ownership, 20, `${where}: ownership`).toLowerCase()
    if (ownershipRaw !== '' && !(EQUIPMENT_OWNERSHIPS as readonly string[]).includes(ownershipRaw)) {
      throw new Error(`${where}: ownership must be one of ${EQUIPMENT_OWNERSHIPS.join(', ')}`)
    }
    if (name === '' && plateNo === '' && qty === null && unit === '' && worked === null && idle === null && ownershipRaw === '') return
    out.push({ name, plateNo, qty, unit, worked, idle, ownership: ownershipRaw as ReportEquipmentRow['ownership'] })
  })
  return out
}

export function normaliseStoppages(v: unknown): ReportStoppage[] {
  const out: ReportStoppage[] = []
  rows(v, 'Stoppages').forEach((r, i) => {
    const where = `Stoppage ${i + 1}`
    const reasonRaw = text(r.reason, 40, `${where}: reason`)
    const from = clock(r.from, `${where}: from`)
    const to = clock(r.to, `${where}: to`)
    const activity = text(r.activity, MAX_TEXT, `${where}: affected activity`)
    const remarks = text(r.remarks, MAX_TEXT, `${where}: remarks`)
    let hours = num(r.hours, `${where}: hours`, 0, 24)
    if (reasonRaw === '' && from === '' && to === '' && hours === null && activity === '' && remarks === '') return
    if (!(STOPPAGE_REASONS as readonly string[]).includes(reasonRaw)) {
      throw new Error(`${where}: choose a reason from the list`)
    }
    if (from !== '' && to !== '') {
      const computed = stoppageHours(from, to)
      if (computed === null || computed <= 0) throw new Error(`${where}: the end time must be after the start time`)
      // the times are the truth: hours typed beside them cannot disagree
      hours = computed
    }
    out.push({ reason: reasonRaw as StoppageReason, from, to, hours, activity, remarks })
  })
  return out
}

function normaliseProblems(v: unknown): ReportProblem[] {
  const out: ReportProblem[] = []
  rows(v, 'Problems').forEach((r, i) => {
    const where = `Problem ${i + 1}`
    const problem = text(r.problem, MAX_TEXT, `${where}: problem`)
    const actionBy = text(r.actionBy, MAX_SHORT_TEXT, `${where}: action needed from`)
    if (problem === '' && actionBy === '') return
    out.push({ problem, actionBy })
  })
  return out
}

function normaliseIncomplete(v: unknown): ReportIncomplete[] {
  const out: ReportIncomplete[] = []
  rows(v, 'Activities not completed').forEach((r, i) => {
    const where = `Activity not completed ${i + 1}`
    const activity = text(r.activity, MAX_TEXT, `${where}: activity`)
    const reason = text(r.reason, MAX_TEXT, `${where}: reason`)
    const newDate = isoDate(r.newDate, `${where}: new date`)
    if (activity === '' && reason === '' && newDate === '') return
    out.push({ activity, reason, newDate })
  })
  return out
}

function normaliseTomorrow(v: unknown): ReportTomorrowRow[] {
  const out: ReportTomorrowRow[] = []
  rows(v, "Tomorrow's activities").forEach((r, i) => {
    const where = `Planned activity ${i + 1}`
    const activity = text(r.activity, MAX_TEXT, `${where}: activity`)
    const qty = num(r.qty, `${where}: quantity`, 0, 1_000_000_000)
    const unit = text(r.unit, MAX_UNIT, `${where}: unit`)
    const workersNeeded = num(r.workersNeeded, `${where}: workers needed`, 0, 100_000, true)
    const equipment = text(r.equipment, MAX_TEXT, `${where}: equipment needed`)
    if (activity === '' && qty === null && unit === '' && workersNeeded === null && equipment === '') return
    out.push({ activity, qty, unit, workersNeeded, equipment })
  })
  return out
}

const optional = (s: string): string | null => (s === '' ? null : s)

// The whole input of createDailyReport / updateDailyReport, checked. Throws a sentence the engineer can act on; writes nothing.
export function normaliseDailyReport(input: unknown): NormalisedDailyReport {
  const i: Raw = isRecord(input) ? input : {}
  const has = (k: string) => i[k] !== undefined
  const header = (k: string, max: number, label: string): string | null | undefined =>
    has(k) ? optional(text(i[k], max, label)) : undefined
  const out: NormalisedDailyReport = {}
  if (has('reportDate')) {
    // a date that is sent empty means "no date given", which a save reads as today (create) or as unchanged (update)
    out.reportDate = i.reportDate === null ? null : optional(isoDate(i.reportDate, 'Date'))
  }
  out.preparedBy = header('preparedBy', MAX_SHORT_TEXT, 'Prepared by')
  out.weatherConditions = header('weatherConditions', MAX_SHORT_TEXT, 'Weather')
  out.siteLocation = header('siteLocation', MAX_SHORT_TEXT, 'Site / location')
  out.shift = header('shift', 100, 'Shift')
  out.siteSupervisor = header('siteSupervisor', MAX_SHORT_TEXT, 'Site supervisor')
  out.clientRepresentative = header('clientRepresentative', MAX_SHORT_TEXT, 'Client / consultant representative')
  if (has('activities')) out.activities = normaliseActivities(i.activities)
  if (has('companyWorkers')) out.companyWorkers = normaliseWorkers(i.companyWorkers, 'Company workers')
  if (has('dailyPaidWorkers')) out.dailyPaidWorkers = normaliseWorkers(i.dailyPaidWorkers, 'Daily-paid workers')
  if (has('equipment')) out.equipment = normaliseEquipment(i.equipment)
  if (has('stoppages')) out.stoppages = normaliseStoppages(i.stoppages)
  if (has('problems')) out.problems = normaliseProblems(i.problems)
  if (has('incompleteActivities')) out.incompleteActivities = normaliseIncomplete(i.incompleteActivities)
  if (has('tomorrowPlan')) out.tomorrowPlan = normaliseTomorrow(i.tomorrowPlan)
  return out
}

// ── photos and the submission check ───────────────────────────────────────────

const PHOTO_LABEL_PREFIX = 'activity:'
export const activityPhotoLabel = (activityId: string): string => `${PHOTO_LABEL_PREFIX}${activityId}`
export function activityIdFromLabel(label: string | null | undefined): string | null {
  return typeof label === 'string' && label.startsWith(PHOTO_LABEL_PREFIX) ? label.slice(PHOTO_LABEL_PREFIX.length) : null
}

// A photo is a picture: the proof of an activity is looked at, not downloaded and opened in another program.
export const PHOTO_MIME_PREFIX = 'image/'
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024

export interface PhotoFileRow {
  original_filename: string
  mime_type: string
  size_bytes: number | string
  status: string
  uploaded_by: string | null
  category: string | null
}
// null when the file may be attached as an activity photo, else the sentence that says why not (checked before anything is written).
export function checkActivityPhoto(file: PhotoFileRow, callerId: string): string | null {
  if (!String(file.mime_type ?? '').toLowerCase().startsWith(PHOTO_MIME_PREFIX)) {
    return `"${file.original_filename}" is not a picture (photos must be image files)`
  }
  if (Number(file.size_bytes) > PHOTO_MAX_BYTES) {
    return `"${file.original_filename}" is larger than ${PHOTO_MAX_BYTES / 1024 / 1024} MB`
  }
  // 'uploaded' = confirmed and not used by anything yet: a pending file, or one another document already holds, cannot be borrowed
  if (file.status !== 'uploaded') return `"${file.original_filename}" is not available to attach (upload it again)`
  if (file.uploaded_by !== callerId) return 'You can only attach a file you uploaded yourself'
  if (file.category !== 'attachment') return `"${file.original_filename}" was uploaded for something else`
  return null
}

// Why the report cannot be submitted yet: an empty list means it can. The server runs this at Submit, so the rule cannot be skipped by
// calling the API; the page runs the same rule on what it holds to say what is missing before the button is pressed.
export function submissionProblems(
  activities: readonly Pick<ReportActivity, 'id' | 'name'>[],
  photosByActivity: ReadonlyMap<string, number>,
): string[] {
  const problems: string[] = []
  if (activities.length === 0) problems.push('Add at least one activity')
  activities.forEach((a, i) => {
    const label = a.name === '' ? `Activity ${i + 1}` : `Activity ${i + 1} (${a.name})`
    if (a.name === '') problems.push(`${label} has no description`)
    if ((photosByActivity.get(a.id) ?? 0) < 1) problems.push(`${label} has no photo`)
  })
  return problems
}

// Only the administrators of the company may reopen a submitted report or delete one (an engineer's own draft they may delete).
export function canReopenReport(role: string | null | undefined): boolean {
  return role === 'system_admin' || role === 'company_admin'
}

// "Today" for a site in Baghdad, not for the server's clock: between midnight and 3 AM the UTC date is still yesterday (playbook #155).
export function baghdadToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}
