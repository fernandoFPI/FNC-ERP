// The totals row of the Execution tab (playbook #134): what counts as open, overdue, serious and how old the last report is.
import { describe, it, expect } from 'vitest'
import i18n from '../../i18n'
import { execStatusLabel, summariseExecution, todayIso } from '../executionSummary'

const empty = { rfis: [], ncrs: [], inspectionRequests: [], dailyReports: [] }
const TODAY = '2026-11-14'

describe('summariseExecution', () => {
  it('counts only open RFIs, and as overdue only the ones whose required date has passed', () => {
    const s = summariseExecution(
      {
        ...empty,
        rfis: [
          { status: 'open', requiredDate: '2026-11-12' }, // overdue
          { status: 'open', requiredDate: '2026-11-14' }, // due today: not overdue
          { status: 'open', requiredDate: '2026-11-20' },
          { status: 'open', requiredDate: null }, // no date: never overdue
          { status: 'responded', requiredDate: '2026-10-01' }, // answered: not open
          { status: 'closed', requiredDate: '2026-10-01' },
        ],
      },
      TODAY,
    )
    expect(s.openRfis).toBe(4)
    expect(s.overdueRfis).toBe(1)
  })

  it('reads a timestamp as its date', () => {
    const s = summariseExecution(
      { ...empty, rfis: [{ status: 'open', requiredDate: '2026-11-13T09:00:00.000Z' }] },
      TODAY,
    )
    expect(s.overdueRfis).toBe(1)
  })

  it('ignores a required date it cannot read instead of calling it overdue', () => {
    const s = summariseExecution(
      { ...empty, rfis: [{ status: 'open', requiredDate: 'soon' }] },
      TODAY,
    )
    expect(s.openRfis).toBe(1)
    expect(s.overdueRfis).toBe(0)
  })

  it('counts every NCR that is not closed as open, and a status nobody has heard of too', () => {
    const s = summariseExecution(
      {
        ...empty,
        ncrs: [
          { status: 'open', severity: 'major' },
          { status: 'pending_close', severity: 'minor' },
          { status: 'something_new', severity: 'critical' },
          { status: 'closed', severity: 'critical' },
        ],
      },
      TODAY,
    )
    expect(s.openNcrs).toBe(3)
  })

  it('counts as serious only the OPEN NCRs that are major or critical', () => {
    const s = summariseExecution(
      {
        ...empty,
        ncrs: [
          { status: 'open', severity: 'major' },
          { status: 'open', severity: 'critical' },
          { status: 'open', severity: 'minor' },
          { status: 'closed', severity: 'major' },
        ],
      },
      TODAY,
    )
    expect(s.seriousNcrs).toBe(2)
  })

  it('counts the inspection requests that are still pending', () => {
    const s = summariseExecution(
      {
        ...empty,
        inspectionRequests: [
          { status: 'pending' },
          { status: 'pending' },
          { status: 'accepted' },
          { status: 'rejected' },
        ],
      },
      TODAY,
    )
    expect(s.pendingInspections).toBe(2)
  })

  it('finds the newest daily report whatever order they come in, and how many days ago it was', () => {
    const s = summariseExecution(
      {
        ...empty,
        dailyReports: [
          { reportDate: '2026-11-09' },
          { reportDate: '2026-11-12' },
          { reportDate: '2026-11-10' },
        ],
      },
      TODAY,
    )
    expect(s.lastReportDate).toBe('2026-11-12')
    expect(s.lastReportDaysAgo).toBe(2)
  })

  it('says 0 days when the last report is today, and never a negative number for a report dated ahead', () => {
    expect(
      summariseExecution({ ...empty, dailyReports: [{ reportDate: TODAY }] }, TODAY)
        .lastReportDaysAgo,
    ).toBe(0)
    expect(
      summariseExecution({ ...empty, dailyReports: [{ reportDate: '2026-11-20' }] }, TODAY)
        .lastReportDaysAgo,
    ).toBe(0)
  })

  it('has no last report when none was filed, or none has a readable date', () => {
    const none = summariseExecution(empty, TODAY)
    expect(none.lastReportDate).toBeNull()
    expect(none.lastReportDaysAgo).toBeNull()
    const bad = summariseExecution({ ...empty, dailyReports: [{ reportDate: 'n/a' }] }, TODAY)
    expect(bad.lastReportDate).toBeNull()
  })

  it('counts days across a month end', () => {
    expect(
      summariseExecution({ ...empty, dailyReports: [{ reportDate: '2026-10-30' }] }, '2026-11-02')
        .lastReportDaysAgo,
    ).toBe(3)
  })
})

describe('todayIso', () => {
  it('is the local date as yyyy-mm-dd', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(todayIso(new Date(2026, 10, 14, 0, 1))).toBe('2026-11-14')
  })
})

describe('execStatusLabel', () => {
  it('writes an English status as words', () => {
    expect(execStatusLabel('pending_close')).toBe('Pending close')
    expect(execStatusLabel('open')).toBe('Open')
  })

  it('uses the translated word in Arabic', async () => {
    await i18n.changeLanguage('ar')
    try {
      expect(execStatusLabel('closed')).toBe('مغلق')
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('shows a status it has no translation for as words rather than as the raw key', () => {
    expect(execStatusLabel('brand_new_status')).toBe('Brand new status')
  })
})
