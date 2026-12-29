// The rules of the Meetings tab: the header figures, which button a meeting gets, what locks a meeting, the tones, the list filter, the
// action tracker order and the calendar's weekday names.
import { describe, it, expect } from 'vitest'
import {
  ACTION_STATUS_ORDER,
  MEETING_STATUS_ORDER,
  actionStatusTone,
  canDeleteMeeting,
  filterMeetings,
  isActionOpen,
  isActionOverdue,
  isMeetingLocked,
  meetingNextStep,
  meetingStatusTone,
  priorityTone,
  summariseMeetings,
  trackerActions,
  weekdayLabels,
} from '../projectMeetings'

const act = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  meetingId: 'm1',
  status,
  dueDate: null as string | null,
  priority: 'medium',
  responsiblePerson: null as string | null,
  ...over,
})
const meeting = (
  id: string,
  status: string,
  date: string,
  actions: ReturnType<typeof act>[] = [],
  over: Record<string, unknown> = {},
) => ({
  id,
  meetingNumber: `MOM-00${id}`,
  title: `Meeting ${id}`,
  meetingType: 'site',
  meetingDate: date,
  status,
  actions: actions.map((a) => ({ ...a, meetingId: id })),
  ...over,
})

describe('actions: open and overdue', () => {
  it('counts everything that is not closed as open, in progress included', () => {
    expect(isActionOpen({ status: 'open' })).toBe(true)
    expect(isActionOpen({ status: 'in_progress' })).toBe(true)
    expect(isActionOpen({ status: 'closed' })).toBe(false)
  })

  it('is overdue only when open and due strictly before today', () => {
    expect(isActionOverdue({ status: 'open', dueDate: '2026-06-14' }, '2026-06-15')).toBe(true)
    expect(isActionOverdue({ status: 'in_progress', dueDate: '2026-06-14' }, '2026-06-15')).toBe(
      true,
    )
    expect(isActionOverdue({ status: 'open', dueDate: '2026-06-15' }, '2026-06-15')).toBe(false)
    expect(isActionOverdue({ status: 'closed', dueDate: '2026-06-14' }, '2026-06-15')).toBe(false)
    expect(isActionOverdue({ status: 'open', dueDate: null }, '2026-06-15')).toBe(false)
  })
})

describe('the meeting row buttons', () => {
  it('gives a draft Issue to everyone (that was never gated)', () => {
    expect(meetingNextStep('draft', false)).toBe('issue')
    expect(meetingNextStep('draft', true)).toBe('issue')
  })

  it('gives an issued meeting Close meeting to admins only', () => {
    expect(meetingNextStep('issued', true)).toBe('close')
    expect(meetingNextStep('issued', false)).toBeNull()
  })

  it('gives a closed meeting no button', () => {
    expect(meetingNextStep('closed', true)).toBeNull()
  })

  it('lets only an admin delete, and only a draft', () => {
    expect(canDeleteMeeting('draft', true)).toBe(true)
    expect(canDeleteMeeting('draft', false)).toBe(false)
    expect(canDeleteMeeting('issued', true)).toBe(false)
    expect(canDeleteMeeting('closed', true)).toBe(false)
  })

  it('locks only a closed meeting', () => {
    expect(isMeetingLocked({ status: 'closed' })).toBe(true)
    expect(isMeetingLocked({ status: 'issued' })).toBe(false)
    expect(isMeetingLocked({ status: 'draft' })).toBe(false)
  })
})

describe('tones', () => {
  it('maps each meeting status', () => {
    expect(meetingStatusTone('draft')).toBe('neutral')
    expect(meetingStatusTone('issued')).toBe('accent')
    expect(meetingStatusTone('closed')).toBe('success')
  })

  it('maps each action status', () => {
    expect(actionStatusTone('open')).toBe('warning')
    expect(actionStatusTone('in_progress')).toBe('accent')
    expect(actionStatusTone('closed')).toBe('success')
  })

  it('maps each priority', () => {
    expect(priorityTone('low')).toBe('neutral')
    expect(priorityTone('medium')).toBe('warning')
    expect(priorityTone('high')).toBe('danger')
    expect(priorityTone('critical')).toBe('danger')
  })

  it('keeps the status orders the chips use', () => {
    expect(MEETING_STATUS_ORDER).toEqual(['draft', 'issued', 'closed'])
    expect(ACTION_STATUS_ORDER).toEqual(['open', 'in_progress', 'closed'])
  })
})

describe('summariseMeetings', () => {
  const today = '2026-06-15'

  it('counts meetings, drafts, open actions and overdue actions across every meeting', () => {
    const s = summariseMeetings(
      [
        meeting('1', 'draft', '2026-06-20', [
          act('a', 'open', { dueDate: '2026-06-01' }),
          act('b', 'closed', { dueDate: '2026-06-01' }),
        ]),
        meeting('2', 'issued', '2026-06-10', [
          act('c', 'in_progress', { dueDate: '2026-06-16' }),
          act('d', 'open', { dueDate: '2026-06-10' }),
        ]),
        meeting('3', 'closed', '2026-05-01', [act('e', 'open', { dueDate: '2026-05-05' })]),
      ],
      today,
    )
    expect(s.total).toBe(3)
    expect(s.drafts).toBe(1)
    // open: a, c, d, e (b is closed); overdue: a, d, e (c is due tomorrow)
    expect(s.openActions).toBe(4)
    expect(s.overdueActions).toBe(3)
  })

  it('picks the soonest meeting dated today or later that is not closed', () => {
    const s = summariseMeetings(
      [
        meeting('1', 'issued', '2026-07-01'),
        meeting('2', 'draft', '2026-06-15'),
        meeting('3', 'issued', '2026-06-01'),
        meeting('4', 'closed', '2026-06-16'),
      ],
      today,
    )
    expect(s.next).toEqual({
      id: '2',
      date: '2026-06-15',
      title: 'Meeting 2',
      meetingNumber: 'MOM-002',
    })
  })

  it('has no next meeting when every meeting is past or closed', () => {
    expect(
      summariseMeetings(
        [meeting('1', 'issued', '2026-06-14'), meeting('2', 'closed', '2026-09-01')],
        today,
      ).next,
    ).toBeNull()
    expect(summariseMeetings([], today)).toEqual({
      total: 0,
      drafts: 0,
      openActions: 0,
      overdueActions: 0,
      next: null,
    })
  })

  it('reads a date that carries a time as its day', () => {
    const s = summariseMeetings([meeting('1', 'issued', '2026-06-15T09:30:00Z')], today)
    expect(s.next?.date).toBe('2026-06-15')
  })
})

describe('filterMeetings', () => {
  const list = [
    meeting('1', 'draft', '2026-06-20'),
    meeting('2', 'issued', '2026-06-21'),
    meeting('3', 'closed', '2026-06-22'),
  ]

  it('shows everything when nothing is ticked and nothing is typed', () => {
    expect(filterMeetings(list, { statuses: [], query: '' })).toHaveLength(3)
  })

  it('filters by the ticked statuses', () => {
    expect(
      filterMeetings(list, { statuses: ['draft', 'closed'], query: '' }).map((m) => m.id),
    ).toEqual(['1', '3'])
  })

  it('searches the number and the title, in any order', () => {
    expect(filterMeetings(list, { statuses: [], query: 'mom-002' }).map((m) => m.id)).toEqual(['2'])
    expect(filterMeetings(list, { statuses: [], query: '3 meeting' }).map((m) => m.id)).toEqual([
      '3',
    ])
    expect(filterMeetings(list, { statuses: [], query: 'nothing' })).toHaveLength(0)
  })

  it('applies both together', () => {
    expect(filterMeetings(list, { statuses: ['draft'], query: 'meeting 2' })).toHaveLength(0)
  })
})

describe('trackerActions', () => {
  const today = '2026-06-15'

  it('lists open actions only, overdue ones first, then critical before low', () => {
    const rows = trackerActions(
      [
        meeting('1', 'issued', '2026-06-01', [
          act('low', 'open', { priority: 'low' }),
          act('crit', 'open', { priority: 'critical' }),
          act('late-low', 'open', { priority: 'low', dueDate: '2026-06-01' }),
          act('done', 'closed'),
        ]),
        meeting('2', 'issued', '2026-06-02', [act('high', 'in_progress', { priority: 'high' })]),
      ],
      today,
    )
    expect(rows.map((r) => r.id)).toEqual(['late-low', 'crit', 'high', 'low'])
  })

  it('keeps the register order inside a tie', () => {
    const rows = trackerActions(
      [
        meeting('1', 'issued', '2026-06-01', [
          act('x', 'open'),
          act('y', 'open'),
          act('z', 'open'),
        ]),
      ],
      today,
    )
    expect(rows.map((r) => r.id)).toEqual(['x', 'y', 'z'])
  })

  it('names the meeting on every row and marks the actions of a closed meeting read-only', () => {
    const rows = trackerActions(
      [
        meeting('1', 'issued', '2026-06-01', [act('a', 'open')]),
        meeting('2', 'closed', '2026-06-02', [act('b', 'open')]),
      ],
      today,
    )
    const a = rows.find((r) => r.id === 'a')
    const b = rows.find((r) => r.id === 'b')
    expect(a).toMatchObject({
      meetingNumber: 'MOM-001',
      meetingTitle: 'Meeting 1',
      readOnly: false,
    })
    expect(b).toMatchObject({ meetingNumber: 'MOM-002', meetingTitle: 'Meeting 2', readOnly: true })
  })

  it('is empty when every action is closed', () => {
    expect(
      trackerActions([meeting('1', 'issued', '2026-06-01', [act('a', 'closed')])], today),
    ).toEqual([])
  })
})

describe('weekdayLabels', () => {
  it('gives seven names, Sunday first, in English', () => {
    const d = weekdayLabels('en')
    expect(d).toHaveLength(7)
    expect(d[0]).toMatch(/sun/i)
    expect(d[6]).toMatch(/sat/i)
  })

  it('translates them (Arabic names are not the English ones)', () => {
    const ar = weekdayLabels('ar')
    expect(ar).toHaveLength(7)
    expect(ar[0]).not.toMatch(/sun/i)
    expect(new Set(ar).size).toBe(7)
  })

  it('falls back to the English names for a language the browser rejects', () => {
    expect(weekdayLabels('not a locale!!')).toEqual([
      'Sun',
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
    ])
  })
})
