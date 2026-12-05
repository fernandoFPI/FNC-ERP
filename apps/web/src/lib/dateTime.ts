// Dates and times shown to people (playbook #155).
//
// The database stores every moment in UTC and the API hands it over as text ("2026-12-03 13:37:23.011172+00"). People in
// Baghdad (UTC+3, no daylight saving) read it as Baghdad time, in 12 hours with AM / PM, whatever time zone their device
// is set to, so a log entry made at 4:37 PM reads 4:37 PM for everyone. Showing the first 16 characters of the stored
// text, as the Approval Log did, shows UTC: three hours behind, and after 9 PM it even shows the wrong day.
//
// The text is read by hand, not by `new Date(text)`: browsers disagree about "+00" (no minutes) and a space instead of
// "T", and Safari / Firefox can answer Invalid Date for what Postgres sends. Nothing here depends on the device's own
// time zone.
import i18n from '../i18n'

export const COMPANY_TIME_ZONE = 'Asia/Baghdad'

const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The moment a stored timestamp stands for, or null when the text is not a timestamp. A timestamp with no zone at all is
 * taken as UTC, because that is what the database session uses. A date with no time (a DATE column) is not a moment, so it
 * is null too: it has no time zone to convert.
 */
export function parseDbTimestamp(value: string | Date | null | undefined): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value !== 'string') return null
  const m = TIMESTAMP.exec(value.trim())
  if (!m) return null
  const [, y, mo, d, h, mi, s = '0', frac = '', zone = 'Z'] = m
  const month = Number(mo)
  const day = Number(d)
  const hour = Number(h)
  const minute = Number(mi)
  const second = Number(s)
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null
  // a day that does not exist (31 November) would roll into the next month and show another date: refuse it
  if (new Date(Date.UTC(Number(y), month - 1, day)).getUTCMonth() !== month - 1) return null
  let offsetMinutes = 0
  if (zone.toUpperCase() !== 'Z') {
    const digits = zone.slice(1).replace(':', '')
    const oh = Number(digits.slice(0, 2))
    const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (oh * 60 + om)
  }
  const ms = Number(`${frac}00`.slice(0, 3))
  const utc = Date.UTC(Number(y), month - 1, day, hour, minute, second, ms) - offsetMinutes * 60_000
  const out = new Date(utc)
  return Number.isNaN(out.getTime()) ? null : out
}

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: COMPANY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

/**
 * "2026-12-03 4:37 PM" in Baghdad time (Arabic: "2026-12-03 4:37 م"). Digits stay Latin like every other date in the app. A
 * value that is only a date is returned as it is, and text that is not a date at all is returned untouched, never hidden.
 */
export function formatDateTime(
  value: string | Date | null | undefined,
  language: string | undefined = i18n.resolvedLanguage,
): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'string' && DATE_ONLY.test(value.trim())) return value.trim()
  const moment = parseDbTimestamp(value)
  if (!moment) return String(value)
  const p = new Map(parts.formatToParts(moment).map((x) => [x.type, x.value]))
  const arabic = language?.startsWith('ar') === true
  const isAm = (p.get('dayPeriod') ?? '').toUpperCase() === 'AM'
  const period = isAm ? (arabic ? 'ص' : 'AM') : arabic ? 'م' : 'PM'
  return `${p.get('year')}-${p.get('month')}-${p.get('day')} ${p.get('hour')}:${p.get('minute')} ${period}`
}

/** The machine-readable form for a <time dateTime>: the real moment in UTC, or the text as it came when it is not one. */
export function dateTimeAttr(value: string | Date | null | undefined): string | undefined {
  const moment = parseDbTimestamp(value)
  if (moment) return moment.toISOString()
  return typeof value === 'string' && value !== '' ? value : undefined
}
