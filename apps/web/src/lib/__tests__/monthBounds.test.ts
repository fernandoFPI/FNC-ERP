// First and last day of a month for the Journal Entries page (playbook #187). The old version went through
// toISOString(), which converts local midnight to UTC: in Baghdad (UTC+3) "2026-12-01" came out as "2026-11-30".
// These read the local year, month and day, so they hold in every time zone.
import { describe, it, expect } from 'vitest'
import { monthBounds, localIsoDate } from '../monthBounds'

// a mid-day local time, so no zone can move it to another day
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0)

describe('monthBounds', () => {
  it('gives the whole of this month, first day to last day (the case that was off by one day)', () => {
    expect(monthBounds(0, at(2026, 12, 16))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
  })

  it('gives the whole of last month', () => {
    expect(monthBounds(-1, at(2026, 12, 16))).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('crosses the year at both ends', () => {
    expect(monthBounds(-1, at(2027, 1, 5))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthBounds(0, at(2026, 12, 31))).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthBounds(1, at(2026, 12, 20))).toEqual({ from: '2027-01-01', to: '2027-01-31' })
  })

  it('does not depend on which day of the month it is today', () => {
    for (const day of [1, 15, 28, 30, 31]) {
      expect(monthBounds(0, at(2026, 10, day))).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    }
  })

  it('knows the length of every month, leap years included', () => {
    expect(monthBounds(0, at(2026, 2, 10)).to).toBe('2026-02-28')
    expect(monthBounds(0, at(2028, 2, 10)).to).toBe('2028-02-29')
    expect(monthBounds(0, at(2026, 4, 10)).to).toBe('2026-04-30')
    expect(monthBounds(0, at(2026, 7, 10)).to).toBe('2026-07-31')
  })

  it('uses the current time when none is given', () => {
    const now = new Date()
    const { from, to } = monthBounds(0)
    expect(from.slice(0, 8)).toBe(localIsoDate(now).slice(0, 8))
    expect(from.endsWith('-01')).toBe(true)
    expect(to.slice(0, 8)).toBe(localIsoDate(now).slice(0, 8))
  })
})

describe('localIsoDate', () => {
  it('pads month and day and reads the local calendar date, not the UTC one', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05')
    expect(localIsoDate(new Date(2026, 8, 9, 23, 45))).toBe('2026-09-09')
  })

  it('keeps local midnight on its own day (the exact case toISOString got wrong in UTC+3)', () => {
    expect(localIsoDate(new Date(2026, 11, 1, 0, 0, 0))).toBe('2026-12-01')
    expect(localIsoDate(new Date(2026, 11, 31, 0, 0, 0))).toBe('2026-12-31')
  })
})
