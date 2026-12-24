import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  readDismissedCount,
  shouldAskTeamReady,
  teamReadyStorageKey,
  tenderScheduleVariables,
  timeBoxValue,
  writeDismissedCount,
  type TeamReadyInput,
} from '../tenderSchedule'

const form = (
  over: Partial<
    Record<'siteVisitDate' | 'siteVisitTime' | 'questionDate' | 'questionTime', string>
  > = {},
) => ({
  siteVisitDate: '',
  siteVisitTime: '',
  questionDate: '',
  questionTime: '',
  ...over,
})

describe('the optional schedule', () => {
  it('sends nothing for an empty form, and nothing for a box of spaces', () => {
    expect(tenderScheduleVariables(form())).toEqual({})
    expect(
      tenderScheduleVariables(
        form({ siteVisitDate: '   ', questionDate: ' ', siteVisitTime: ' ', questionTime: ' ' }),
      ),
    ).toEqual({})
  })

  it('sends only the one day that was typed', () => {
    expect(tenderScheduleVariables(form({ siteVisitDate: '2026-12-20' }))).toEqual({
      siteVisitDate: '2026-12-20',
    })
    expect(tenderScheduleVariables(form({ questionDate: '2026-12-28' }))).toEqual({
      questionDate: '2026-12-28',
    })
  })

  it('sends the days that were typed (trimmed) and a time only when one was typed', () => {
    expect(
      tenderScheduleVariables(form({ siteVisitDate: ' 2026-12-20 ', questionDate: '2026-12-28' })),
    ).toEqual({
      siteVisitDate: '2026-12-20',
      questionDate: '2026-12-28',
    })
    expect(
      tenderScheduleVariables(
        form({
          siteVisitDate: '2026-12-20',
          questionDate: '2026-12-28',
          siteVisitTime: '09:30',
          questionTime: '17:00',
        }),
      ),
    ).toEqual({
      siteVisitDate: '2026-12-20',
      questionDate: '2026-12-28',
      siteVisitTime: '09:30',
      questionTime: '17:00',
    })
    expect(
      tenderScheduleVariables(
        form({ siteVisitDate: '2026-12-20', questionDate: '2026-12-28', siteVisitTime: '  ' }),
      ),
    ).not.toHaveProperty('siteVisitTime')
  })

  it('reads a time column as a time box value', () => {
    expect(timeBoxValue('09:30:00')).toBe('09:30')
    expect(timeBoxValue('09:30')).toBe('09:30')
    expect(timeBoxValue(null)).toBe('')
    expect(timeBoxValue(undefined)).toBe('')
  })
})

describe('when the team question is asked', () => {
  const base: TeamReadyInput = {
    status: 'pending',
    phase: 'enquiry',
    teamCount: 1,
    canAct: true,
    dismissedAtCount: 0,
  }

  it('asks in Client Enquiry once someone is on the team and the viewer may act', () => {
    expect(shouldAskTeamReady(base)).toBe(true)
  })

  it.each([
    ['not pending', { status: 'ongoing' }],
    ['on hold', { status: 'on_hold' }],
    ['not the enquiry phase', { phase: 'scope_review' }],
    ['nobody on the team', { teamCount: 0 }],
    ['the viewer may not act', { canAct: false }],
  ] as const)('does not ask when %s', (_name, over) => {
    expect(shouldAskTeamReady({ ...base, ...over })).toBe(false)
  })

  it('waits after Not yet, and asks again only when the team has grown', () => {
    expect(shouldAskTeamReady({ ...base, teamCount: 2, dismissedAtCount: 2 })).toBe(false)
    expect(shouldAskTeamReady({ ...base, teamCount: 1, dismissedAtCount: 2 })).toBe(false)
    expect(shouldAskTeamReady({ ...base, teamCount: 3, dismissedAtCount: 2 })).toBe(true)
  })
})

describe('remembering Not yet', () => {
  afterEach(() => {
    window.sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('stores the team size per project, for the browser tab', () => {
    expect(readDismissedCount('p-1')).toBe(0)
    writeDismissedCount('p-1', 3)
    expect(readDismissedCount('p-1')).toBe(3)
    expect(readDismissedCount('p-2')).toBe(0)
    expect(window.sessionStorage.getItem(teamReadyStorageKey('p-1'))).toBe('3')
  })

  it('ignores a value that is not a positive number', () => {
    for (const bad of ['abc', '-2', '', 'NaN']) {
      window.sessionStorage.setItem(teamReadyStorageKey('p-1'), bad)
      expect(readDismissedCount('p-1')).toBe(0)
    }
    window.sessionStorage.setItem(teamReadyStorageKey('p-1'), '2.9')
    expect(readDismissedCount('p-1')).toBe(2)
  })

  it('survives blocked storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readDismissedCount('p-1')).toBe(0)
    expect(() => {
      writeDismissedCount('p-1', 2)
    }).not.toThrow()
  })
})
