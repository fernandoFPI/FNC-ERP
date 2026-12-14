// The Daily Site Report's page-side rules (playbook #182): the form <-> row conversion, the totals, the submission check, and the pins that keep
// the lists and limits the page shares with the server equal to the server's own, and every translation the report uses present in both languages.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  EQUIPMENT_OWNERSHIPS,
  PHOTOS_PER_ACTIVITY,
  PHOTO_MAX_MB,
  STOPPAGE_REASONS,
  baghdadToday,
  emptyReportForm,
  formSignature,
  formToInput,
  newActivityId,
  photosByActivity,
  reportToForm,
  stoppageHoursFromTimes,
  stoppageRowHours,
  stoppageTotal,
  submissionCheck,
  workerTotal,
  type ActivityForm,
  type DailyReportRow,
  type ReportPhoto,
} from '../dailySiteReport'
import en from '../../i18n/locales/en.json'
import ar from '../../i18n/locales/ar.json'

const here = (p: string) => path.resolve(__dirname, p)
const serverLib = fs.readFileSync(
  here('../../../../../services/gateway/src/lib/dailySiteReport.ts'),
  'utf8',
)
const serverResolvers = fs.readFileSync(
  here('../../../../../services/gateway/src/graphql/resolvers.ts'),
  'utf8',
)

const act = (id: string, name = '', extra: Partial<ActivityForm> = {}): ActivityForm => ({
  id,
  name,
  qty: '',
  unit: '',
  progress: '',
  ...extra,
})
const ph = (activityId: string, id = `p-${activityId}`): ReportPhoto => ({
  id,
  fileId: `f-${id}`,
  activityId,
  filename: `${id}.jpg`,
  mimeType: 'image/jpeg',
  sizeBytes: 10,
  createdAt: '2026-12-13T00:00:00Z',
})

describe('a new form', () => {
  it('starts with a row in each section people always fill, the preparer and the date of Baghdad today', () => {
    const f = emptyReportForm('Sara', '2026-12-13')
    expect(f.reportDate).toBe('2026-12-13')
    expect(f.preparedBy).toBe('Sara')
    expect(
      [f.activities, f.companyWorkers, f.dailyPaidWorkers, f.equipment, f.tomorrowPlan].map(
        (s) => s.length,
      ),
    ).toEqual([1, 1, 1, 1, 1])
    expect([f.stoppages, f.problems, f.incompleteActivities].map((s) => s.length)).toEqual([
      0, 0, 0,
    ])
  })
  it('gives every activity an id of its own, the id its photos are tagged with', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newActivityId()))
    expect(ids.size).toBe(50)
    expect(emptyReportForm().activities[0].id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  })
  it("uses Baghdad's today, not the device's: after 9 PM UTC it is already tomorrow there", () => {
    expect(baghdadToday(new Date('2026-12-13T20:59:00Z'))).toBe('2026-12-13')
    expect(baghdadToday(new Date('2026-12-13T21:00:00Z'))).toBe('2026-12-14')
  })
})

describe('from the server row to the form and back', () => {
  const row = {
    reportDate: '2026-12-13',
    preparedBy: null,
    weatherConditions: 'Clear',
    siteLocation: null,
    shift: null,
    siteSupervisor: 'Rebin',
    clientRepresentative: null,
    activities: [{ id: 'a1', name: 'Excavation', qty: 48, unit: 'm³', progress: 60 }],
    companyWorkers: [{ trade: 'Foreman', number: 2, hours: 10 }],
    dailyPaidWorkers: [],
    equipment: [
      {
        name: 'Excavator',
        plateNo: 'EX-04',
        qty: 1,
        unit: 'Hour',
        worked: 7.5,
        idle: 1.5,
        ownership: 'company',
      },
    ],
    stoppages: [
      {
        reason: 'rain',
        from: '14:00',
        to: '15:00',
        hours: 1,
        activity: 'Excavation',
        remarks: 'wet',
      },
    ],
    problems: [{ problem: 'Late truck', actionBy: 'Procurement' }],
    incompleteActivities: [{ activity: 'Rebar', reason: 'Genset', newDate: '2026-12-14' }],
    tomorrowPlan: [{ activity: 'Pour', qty: 1.2, unit: 'm³', workersNeeded: 8, equipment: 'Pump' }],
  } as unknown as DailyReportRow

  it('keeps numbers as the text a box shows, and a missing value as an empty box', () => {
    const f = reportToForm(row)
    expect(f.activities).toEqual([
      { id: 'a1', name: 'Excavation', qty: '48', unit: 'm³', progress: '60' },
    ])
    expect(f.preparedBy).toBe('')
    expect(f.equipment[0]).toMatchObject({ worked: '7.5', idle: '1.5', ownership: 'company' })
    expect(f.tomorrowPlan[0]).toMatchObject({ qty: '1.2', workersNeeded: '8' })
    expect(f.stoppages[0]).toMatchObject({ reason: 'rain', from: '14:00', hours: '1' })
  })
  it('leaves an empty row where a section has none, except the ones people only add when needed', () => {
    const f = reportToForm({
      ...row,
      companyWorkers: [],
      activities: [],
      problems: [],
    } as unknown as DailyReportRow)
    expect(f.companyWorkers).toHaveLength(1)
    expect(f.activities).toHaveLength(1)
    expect(f.problems).toHaveLength(0)
  })
  it('survives a section that is not a list, or rows that are not records', () => {
    const f = reportToForm({
      ...row,
      activities: 'nope',
      problems: [1, null, { problem: 'x' }],
    } as unknown as DailyReportRow)
    expect(f.activities).toHaveLength(1)
    expect(f.problems).toEqual([{ problem: 'x', actionBy: '' }])
  })
  it('sends the whole form, and tells an untouched form from a changed one', () => {
    const f = reportToForm(row)
    const sig = formSignature(f)
    expect(formSignature(reportToForm(row))).toBe(sig)
    expect(formToInput(f)).toMatchObject({ siteSupervisor: 'Rebin', activities: f.activities })
    expect(formSignature({ ...f, siteLocation: 'Yard' })).not.toBe(sig)
  })
})

describe('the totals', () => {
  it('adds up workers, ignoring boxes that are empty or not numbers', () => {
    expect(
      workerTotal([
        { trade: 'a', number: '2', hours: '' },
        { trade: 'b', number: '', hours: '' },
        { trade: 'c', number: 'x', hours: '' },
        { trade: 'd', number: '6', hours: '' },
      ]),
    ).toBe(8)
  })
  it('works the stoppage hours out from the times, and only when the end is after the start', () => {
    expect(stoppageHoursFromTimes('10:00', '12:30')).toBe(2.5)
    expect(stoppageHoursFromTimes('09:15', '09:45')).toBe(0.5)
    expect(stoppageHoursFromTimes('12:00', '10:00')).toBeNull()
    expect(stoppageHoursFromTimes('10:00', '10:00')).toBeNull()
    expect(stoppageHoursFromTimes('10:00', '')).toBeNull()
    expect(stoppageHoursFromTimes('25:00', '26:00')).toBeNull()
  })
  it('takes the typed hours only when the times cannot give them, and adds the rows up', () => {
    const base = { reason: 'rain', activity: '', remarks: '' }
    expect(stoppageRowHours({ from: '10:00', to: '12:00', hours: '9' })).toBe(2)
    expect(stoppageRowHours({ from: '', to: '', hours: '1.5' })).toBe(1.5)
    expect(
      stoppageTotal([
        { ...base, from: '10:00', to: '12:30', hours: '' },
        { ...base, from: '', to: '', hours: '1.25' },
      ]),
    ).toBe(3.75)
    expect(stoppageTotal([])).toBe(0)
  })
})

describe('the submission check', () => {
  it('counts photos per activity', () => {
    expect([...photosByActivity([ph('a'), ph('a', 'p2'), ph('b')])]).toEqual([
      ['a', 2],
      ['b', 1],
    ])
  })
  it('is not ok for a report with nothing in it, and an empty row is not an activity', () => {
    expect(submissionCheck([act('a')], [])).toEqual({
      noActivities: true,
      unnamed: 0,
      missingPhotos: 0,
      ok: false,
    })
  })
  it('counts the activities that have no photo and the ones with no description', () => {
    const acts = [act('a', 'Excavation'), act('b', 'Rebar'), act('c', '', { qty: '5' })]
    expect(submissionCheck(acts, [ph('a')])).toEqual({
      noActivities: false,
      unnamed: 1,
      missingPhotos: 2,
      ok: false,
    })
  })
  it('is ok only when every filled activity has a description and a photo', () => {
    const acts = [act('a', 'Excavation'), act('b', 'Rebar'), act('empty')]
    expect(submissionCheck(acts, [ph('a'), ph('b')]).ok).toBe(true)
    expect(submissionCheck(acts, [ph('a')]).ok).toBe(false)
  })
  it('is not ok for an activity that has details but no description, even with a photo on it', () => {
    expect(submissionCheck([act('c', '', { qty: '5' })], [ph('c')])).toEqual({
      noActivities: false,
      unnamed: 1,
      missingPhotos: 0,
      ok: false,
    })
  })
  it('does not count a photo of another activity', () => {
    expect(submissionCheck([act('a', 'Excavation')], [ph('zzz')]).ok).toBe(false)
  })
})

describe('what the page shares with the server', () => {
  const serverList = (name: string): string[] => {
    const m = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`).exec(serverLib)
    return [...(m?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1])
  }
  it('offers the stoppage reasons the server accepts, in the same order', () => {
    expect(serverList('STOPPAGE_REASONS').length).toBeGreaterThan(5)
    expect([...STOPPAGE_REASONS]).toEqual(serverList('STOPPAGE_REASONS'))
  })
  it('offers the ownerships the server accepts', () => {
    expect([...EQUIPMENT_OWNERSHIPS]).toEqual(serverList('EQUIPMENT_OWNERSHIPS'))
  })
  it('limits photos the way the server does: how many per activity and how big', () => {
    const perActivity = /DAILY_REPORT_PHOTOS_PER_ACTIVITY = (\d+)/.exec(serverResolvers)
    expect(Number(perActivity?.[1])).toBe(PHOTOS_PER_ACTIVITY)
    const maxBytes = /PHOTO_MAX_BYTES = (\d+) \* 1024 \* 1024/.exec(serverLib)
    expect(Number(maxBytes?.[1])).toBe(PHOTO_MAX_MB)
  })
  it('reads the same tag a photo is filed under: activity:<id>', () => {
    expect(serverLib).toContain('`${PHOTO_LABEL_PREFIX}${activityId}`')
    expect(serverLib).toContain("const PHOTO_LABEL_PREFIX = 'activity:'")
  })
})

// ── translations ──────────────────────────────────────────────────────────────

interface Tree {
  [k: string]: string | Tree
}
const flatten = (t: Tree, prefix = ''): Record<string, string> =>
  Object.entries(t).reduce<Record<string, string>>((acc, [k, v]) => {
    if (typeof v === 'string') acc[`${prefix}${k}`] = v
    else Object.assign(acc, flatten(v, `${prefix}${k}.`))
    return acc
  }, {})
const enKeys = flatten((en as unknown as { dsr: Tree }).dsr)
const arKeys = flatten((ar as unknown as { dsr: Tree }).dsr)

const sources = ['DailyReportWindow.tsx', 'DailyReportRows.tsx', 'DailyReportList.tsx'].map((f) =>
  fs.readFileSync(here(`../../components/projects/${f}`), 'utf8'),
)
const used = new Set<string>()
for (const src of sources)
  for (const m of src.matchAll(/t\('dsr\.([A-Za-z0-9_.]+)'/g)) used.add(m[1])
// the keys built from a list: a reason and an ownership each
for (const r of STOPPAGE_REASONS) used.add(`reason.${r}`)
for (const o of EQUIPMENT_OWNERSHIPS) used.add(`own.${o}`)

describe('translations', () => {
  it('has every key the report uses, in English and in Arabic', () => {
    expect(used.size).toBeGreaterThan(60)
    for (const k of used) {
      expect(enKeys[k], `en dsr.${k}`).toBeTruthy()
      expect(arKeys[k], `ar dsr.${k}`).toBeTruthy()
    }
  })
  it('has no key nobody uses, and the two languages have the same keys', () => {
    for (const k of Object.keys(enKeys)) expect(used.has(k), `dsr.${k} is unused`).toBe(true)
    expect(Object.keys(arKeys).sort()).toEqual(Object.keys(enKeys).sort())
  })
  it('names the same values in both languages: {{n}}, {{name}}, {{date}} ...', () => {
    for (const [k, v] of Object.entries(enKeys)) {
      const vars = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()
      expect(vars(arKeys[k]), `dsr.${k}`).toEqual(vars(v))
    }
  })
})
