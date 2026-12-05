// Dates and times shown to people: Baghdad time, 12 hours with AM / PM (playbook #155).
//
// The device's own time zone must not matter, so this file asks Node to run in Los Angeles time (UTC-8, the furthest from
// Baghdad that still has daylight saving): a formatter that quietly used the device's zone would pass on a PC set to
// Baghdad and fail here. Node honours that on Linux and macOS (CI) but NOT on Windows, where the PC's own zone stays; so
// the guard below runs only where the zone really changed, and a second test pins the formatter's zone setting directly,
// which holds on every machine.
process.env.TZ = 'America/Los_Angeles'

import { describe, it, expect, vi } from 'vitest'
import { COMPANY_TIME_ZONE, dateTimeAttr, formatDateTime, parseDbTimestamp } from '../dateTime'

// 2026-01-01 00:00 UTC is 4 PM on 31 December in Los Angeles
const zoneChanged = new Date('2026-01-01T00:00:00Z').getHours() === 16

describe('the formatter does not use the device zone', () => {
  it.skipIf(!zoneChanged)(
    'runs in Los Angeles time, so a device-zone formatter would be caught',
    () => {
      expect(new Date('2026-01-01T00:00:00Z').getHours()).toBe(16)
      expect(formatDateTime('2026-12-03 13:37:23+00', 'en')).toBe('2026-12-03 4:37 PM')
    },
  )

  it('builds its formatter with the company time zone and 12 hours, on every machine', async () => {
    vi.resetModules()
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    await import('../dateTime')
    expect(spy).toHaveBeenCalledWith(
      'en-US',
      expect.objectContaining({ timeZone: 'Asia/Baghdad', hour12: true }),
    )
    spy.mockRestore()
  })
})

describe('parseDbTimestamp', () => {
  const iso = (v: string) => parseDbTimestamp(v)?.toISOString()

  it('reads what Postgres sends: a space, microseconds and an offset with no minutes', () => {
    expect(iso('2026-12-03 13:37:23.011172+00')).toBe('2026-12-03T13:37:23.011Z')
    expect(iso('2026-12-03 13:37:23+00')).toBe('2026-12-03T13:37:23.000Z')
  })

  it('reads ISO text, with and without milliseconds', () => {
    expect(iso('2026-01-16T09:30:00.000Z')).toBe('2026-01-16T09:30:00.000Z')
    expect(iso('2026-01-16T09:30:00Z')).toBe('2026-01-16T09:30:00.000Z')
    expect(iso('2026-01-16T09:30')).toBe('2026-01-16T09:30:00.000Z')
  })

  it('applies an offset the text carries, with or without a colon', () => {
    expect(iso('2026-12-03 16:37:23+03')).toBe('2026-12-03T13:37:23.000Z')
    expect(iso('2026-12-03T16:37:23+03:00')).toBe('2026-12-03T13:37:23.000Z')
    expect(iso('2026-12-03T16:37:23+0300')).toBe('2026-12-03T13:37:23.000Z')
    expect(iso('2026-12-03T08:37:23-05:00')).toBe('2026-12-03T13:37:23.000Z')
    expect(iso('2026-12-03T22:07:23+08:30')).toBe('2026-12-03T13:37:23.000Z')
  })

  it('takes text with no zone as UTC, which is what the database session uses', () => {
    expect(iso('2026-12-03 13:37:23')).toBe('2026-12-03T13:37:23.000Z')
  })

  it('keeps only milliseconds of a long fraction and pads a short one', () => {
    expect(iso('2026-12-03 13:37:23.9+00')).toBe('2026-12-03T13:37:23.900Z')
    expect(iso('2026-12-03 13:37:23.123999+00')).toBe('2026-12-03T13:37:23.123Z')
  })

  it('refuses what is not a timestamp: a date alone, a day that does not exist, nonsense, nothing', () => {
    expect(parseDbTimestamp('2026-12-03')).toBeNull()
    expect(parseDbTimestamp('2026-11-31 10:00:00+00')).toBeNull()
    expect(parseDbTimestamp('2026-13-01 10:00:00+00')).toBeNull()
    expect(parseDbTimestamp('2026-12-03 25:00:00+00')).toBeNull()
    expect(parseDbTimestamp('last week')).toBeNull()
    expect(parseDbTimestamp('')).toBeNull()
    expect(parseDbTimestamp(null)).toBeNull()
    expect(parseDbTimestamp(undefined)).toBeNull()
  })

  it('accepts a Date as it is, unless it is invalid', () => {
    const d = new Date('2026-12-03T13:37:23Z')
    expect(parseDbTimestamp(d)).toBe(d)
    expect(parseDbTimestamp(new Date('nope'))).toBeNull()
  })
})

describe('formatDateTime', () => {
  it('is Baghdad time', () => {
    expect(COMPANY_TIME_ZONE).toBe('Asia/Baghdad')
  })

  it.each([
    // the real log of NF-REQ-2026-0232, which used to show UTC
    ['2026-12-03 13:37:23.011172+00', '2026-12-03 4:37 PM'],
    ['2026-12-03 13:49:13.691179+00', '2026-12-03 4:49 PM'],
    ['2026-12-03 19:53:24.321713+00', '2026-12-03 10:53 PM'],
    ['2026-12-04 23:00:08.246789+00', '2026-12-05 2:00 AM'],
  ])('%s reads %s', (stored, shown) => {
    expect(formatDateTime(stored, 'en')).toBe(shown)
  })

  it('moves to the next day after 9 PM in Baghdad (21:00 UTC and later)', () => {
    expect(formatDateTime('2026-12-04T20:59:59Z', 'en')).toBe('2026-12-04 11:59 PM')
    expect(formatDateTime('2026-12-04T21:00:00Z', 'en')).toBe('2026-12-05 12:00 AM')
  })

  it('writes midnight as 12:00 AM and noon as 12:00 PM, and never pads the hour', () => {
    expect(formatDateTime('2026-12-05T09:00:00Z', 'en')).toBe('2026-12-05 12:00 PM')
    expect(formatDateTime('2026-12-05T01:05:00Z', 'en')).toBe('2026-12-05 4:05 AM')
  })

  it('does not change with the time of year: Baghdad has no daylight saving', () => {
    expect(formatDateTime('2026-07-01T09:30:00Z', 'en')).toBe('2026-07-01 12:30 PM')
    expect(formatDateTime('2026-01-01T09:30:00Z', 'en')).toBe('2026-01-01 12:30 PM')
  })

  it('does not depend on the zone the stored text names', () => {
    expect(formatDateTime('2026-12-03T16:37:23+03:00', 'en')).toBe('2026-12-03 4:37 PM')
    expect(formatDateTime('2026-12-03T08:37:23-05:00', 'en')).toBe('2026-12-03 4:37 PM')
  })

  it('uses ص and م in Arabic and keeps Latin digits', () => {
    expect(formatDateTime('2026-12-03 13:37:23+00', 'ar')).toBe('2026-12-03 4:37 م')
    expect(formatDateTime('2026-12-04 23:00:08+00', 'ar')).toBe('2026-12-05 2:00 ص')
    expect(formatDateTime('2026-12-03 13:37:23+00', 'ar-IQ')).toBe('2026-12-03 4:37 م')
  })

  it('returns a date with no time as it is: it has no zone to convert', () => {
    expect(formatDateTime('2026-12-03', 'en')).toBe('2026-12-03')
  })

  it('never hides what it cannot read, and shows nothing for nothing', () => {
    expect(formatDateTime('sometime last week', 'en')).toBe('sometime last week')
    expect(formatDateTime('', 'en')).toBe('')
    expect(formatDateTime(null, 'en')).toBe('')
    expect(formatDateTime(undefined, 'en')).toBe('')
  })

  it('formats a Date too', () => {
    expect(formatDateTime(new Date('2026-12-03T13:37:23Z'), 'en')).toBe('2026-12-03 4:37 PM')
  })
})

describe('dateTimeAttr', () => {
  it('is the real moment in UTC for a timestamp', () => {
    expect(dateTimeAttr('2026-12-04 23:00:08.246789+00')).toBe('2026-12-04T23:00:08.246Z')
  })

  it('is the text as it came when it is not a timestamp, and nothing when there is none', () => {
    expect(dateTimeAttr('2026-12-03')).toBe('2026-12-03')
    expect(dateTimeAttr('')).toBeUndefined()
    expect(dateTimeAttr(null)).toBeUndefined()
  })
})
