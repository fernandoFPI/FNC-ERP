// The Meetings (MOM) tab in the shared project-tab frame: a header with New Meeting and four figures, four sections as tabs, one row per meeting
// with ONE main button (Issue / Close meeting) and a menu, a question before Issue, Close meeting, Close action and every Delete, a closed meeting
// that is read-only, status chips with a search, and the Action Tracker, Calendar and Analysis sections. Renders the real tab with callbacks mocked.
// The open gates stay open: Issue is offered to everyone who sees the tab.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import '../../../../i18n'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

import { MeetingsTab } from '../ProjectDetail'

const action = (
  id: string,
  meetingId: string,
  status: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  meetingId,
  actionNumber: Number(id.replace(/\D/g, '')) || 1,
  description: `Action ${id}`,
  responsiblePerson: null,
  dueDate: null,
  priority: 'medium',
  status,
  closedAt: null,
  remarks: null,
  carryOverFrom: null,
  createdAt: '',
  ...over,
})

const meeting = (
  id: string,
  status: string,
  meetingDate: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  projectId: 'p-1',
  meetingNumber: `MOM-00${id}`,
  meetingType: 'site',
  title: `Meeting ${id}`,
  meetingDate,
  location: null,
  chairperson: null,
  attendees: null,
  agenda: null,
  minutes: null,
  distributionList: null,
  status,
  issuedAt: null,
  actions: [] as ReturnType<typeof action>[],
  createdAt: '',
  updatedAt: '',
  ...over,
})

// 1 is a draft in the future; 2 is issued with three actions (one overdue, one in progress, one closed); 3 is closed with one overdue open action.
const MEETINGS = [
  meeting('1', 'draft', '2099-03-01', { location: 'Site office', chairperson: 'Sara K.' }),
  meeting('2', 'issued', '2099-01-10', {
    attendees: 'Ali\nOmar',
    agenda: 'Review the schedule',
    minutes: 'We agreed to move the pour',
    distributionList: 'team@example.com',
    issuedAt: '2026-05-04T10:00:00Z',
    actions: [
      action('a1', '2', 'open', {
        dueDate: '2000-01-01',
        priority: 'high',
        responsiblePerson: 'Sara',
      }),
      action('a2', '2', 'in_progress', { dueDate: '2099-01-01' }),
      action('a3', '2', 'closed'),
    ],
  }),
  meeting('3', 'closed', '2000-05-01', {
    minutes: 'Old minutes',
    actions: [action('a4', '3', 'open', { dueDate: '2000-05-05', priority: 'critical' })],
  }),
]

const handlers = () => ({
  onCreateMeeting: vi.fn(),
  onUpdateMeeting: vi.fn(),
  onDeleteMeeting: vi.fn(),
  onIssueMeeting: vi.fn(),
  onCloseMeeting: vi.fn(),
  onCreateAction: vi.fn(),
  onUpdateAction: vi.fn(),
  onDeleteAction: vi.fn(),
})
type Handlers = ReturnType<typeof handlers>

function Harness({ isAdmin, meetings, h }: { isAdmin: boolean; meetings: unknown[]; h: Handlers }) {
  const { theme } = useTheme()
  return (
    <MeetingsTab
      projectId="p-1"
      th={theme as unknown as Record<string, string>}
      isAdmin={isAdmin}
      meetings={meetings as never}
      {...h}
    />
  )
}
function renderTab(opts: { isAdmin?: boolean; meetings?: unknown[] } = {}) {
  const h = handlers()
  render(
    <ThemeProvider>
      <Harness isAdmin={opts.isAdmin ?? true} meetings={opts.meetings ?? MEETINGS} h={h} />
    </ThemeProvider>,
  )
  return h
}

const items = () => screen.getAllByTestId(/^mt-item-/)
const row = (id: string) => screen.getByTestId(`mt-row-${id}`)
const dialog = () => screen.getByRole('dialog')
// The dialog has a corner cross named Close and the confirm button named Close: the confirm button is the last one.
const confirmClose = () => {
  const buttons = within(dialog()).getAllByRole('button', { name: 'Close' })
  fireEvent.click(buttons[buttons.length - 1])
}
const sections = () => screen.getByRole('navigation', { name: 'Meeting sections' })
const goTo = (name: RegExp) => fireEvent.click(within(sections()).getByRole('button', { name }))
const statusChip = (name: RegExp) =>
  within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name })
const rowMenu = (no: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for meeting ${no}` }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}

beforeEach(() => {
  sessionStorage.clear()
  view.phone = false
})

describe('Meetings tab: the header', () => {
  it('shows the four figures', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Meeting Register' })).toBeInTheDocument()
    expect(screen.getByTestId('mt-fig-meetings')).toHaveTextContent('3')
    expect(screen.getByTestId('mt-fig-meetings')).toHaveTextContent('1 in draft')
    // open actions: a1, a2 and the one of the closed meeting
    expect(screen.getByTestId('mt-fig-open')).toHaveTextContent('3')
    // overdue: a1 and a4
    expect(screen.getByTestId('mt-fig-overdue')).toHaveTextContent('2')
    // the soonest meeting that is not closed: 2 (10 January 2099), not the draft in March
    expect(screen.getByTestId('mt-fig-next')).toHaveTextContent('2099-01-10')
    expect(screen.getByTestId('mt-fig-next')).toHaveTextContent('MOM-002 · Meeting 2')
  })

  it('has exactly four figures', () => {
    renderTab()
    expect(screen.getByTestId('mt-figures').children).toHaveLength(4)
  })

  it('says none is scheduled when no meeting is ahead', () => {
    renderTab({ meetings: [MEETINGS[2]] })
    expect(screen.getByTestId('mt-fig-next')).toHaveTextContent('None scheduled')
  })

  it('shows zeroes and no overdue colour for an empty project', () => {
    renderTab({ meetings: [] })
    expect(screen.getByTestId('mt-fig-meetings')).toHaveTextContent('0')
    expect(screen.getByTestId('mt-fig-overdue')).toHaveTextContent('0')
  })
})

describe('Meetings tab: the main action', () => {
  it('opens the new-meeting form from the header, for everyone who sees the tab (as before)', () => {
    renderTab({ isAdmin: false })
    fireEvent.click(
      within(screen.getByTestId('mt-action')).getByRole('button', { name: '+ New Meeting' }),
    )
    expect(screen.getByText('New Meeting (MOM)')).toBeInTheDocument()
  })

  it('is drawn on the Register, the Calendar and the Analysis, and not on the Action Tracker', () => {
    renderTab()
    expect(screen.getByTestId('mt-action')).toBeInTheDocument()
    goTo(/^Action Tracker/)
    expect(screen.queryByTestId('mt-action')).not.toBeInTheDocument()
    goTo(/^Calendar/)
    expect(screen.getByTestId('mt-action')).toBeInTheDocument()
    goTo(/^Analysis/)
    expect(screen.getByTestId('mt-action')).toBeInTheDocument()
  })

  it('creates a meeting with the typed fields', () => {
    const h = renderTab()
    fireEvent.click(
      within(screen.getByTestId('mt-action')).getByRole('button', { name: '+ New Meeting' }),
    )
    fireEvent.change(screen.getByPlaceholderText('e.g. Weekly Site Meeting #12'), {
      target: { value: 'Kick-off' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(h.onCreateMeeting).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p-1', title: 'Kick-off', meetingType: 'site' }),
    )
  })
})

describe('Meetings tab: the sections', () => {
  it('has four tabs, the register with its count and the tracker with its open actions', () => {
    renderTab()
    const names = within(sections())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names).toEqual(['Register (3)', 'Action Tracker(3)', 'Calendar', 'Analysis'])
  })

  it('opens on the Register', () => {
    renderTab()
    expect(items()).toHaveLength(3)
  })
})

describe('Meetings tab: the register', () => {
  it('has one row per meeting with its status and open actions', () => {
    renderTab()
    expect(items()).toHaveLength(3)
    expect(row('2')).toHaveTextContent('MOM-002')
    expect(screen.getByTestId('mt-status-2')).toHaveTextContent('Issued')
    expect(screen.getByTestId('mt-open-2')).toHaveTextContent('2 open')
    expect(screen.getByTestId('mt-overdue-2')).toHaveTextContent('1 overdue')
  })

  it('says so when there is no meeting yet, and draws no chips', () => {
    renderTab({ meetings: [] })
    expect(screen.getByText(/No meetings recorded yet/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Filter by status' })).not.toBeInTheDocument()
  })

  it('opens one meeting at a time, and closes it on a second click', () => {
    renderTab()
    fireEvent.click(row('2'))
    expect(screen.getByTestId('mt-details-2')).toBeInTheDocument()
    fireEvent.click(row('1'))
    expect(screen.queryByTestId('mt-details-2')).not.toBeInTheDocument()
    expect(screen.getByTestId('mt-details-1')).toBeInTheDocument()
    fireEvent.click(row('1'))
    expect(screen.queryByTestId('mt-details-1')).not.toBeInTheDocument()
  })
})

describe('Meetings tab: Issue asks first', () => {
  it('shows a question and issues only after the confirm button', () => {
    const h = renderTab()
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    expect(h.onIssueMeeting).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Issue this meeting?')).toBeInTheDocument()
    expect(dialog()).toHaveTextContent('MOM-001 will be issued and leave draft.')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Issue' }))
    expect(h.onIssueMeeting).toHaveBeenCalledWith('1')
  })

  it('does nothing on Cancel', () => {
    const h = renderTab()
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(h.onIssueMeeting).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('is open to someone who is not an admin (the gate was never there)', () => {
    const h = renderTab({ isAdmin: false })
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Issue' }))
    expect(h.onIssueMeeting).toHaveBeenCalledWith('1')
  })
})

describe('Meetings tab: Close meeting asks first', () => {
  it('shows a question that names the open actions and closes only after the confirm button', () => {
    const h = renderTab()
    fireEvent.click(within(row('2')).getByRole('button', { name: 'Close meeting' }))
    expect(h.onCloseMeeting).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Close this meeting?')).toBeInTheDocument()
    expect(dialog()).toHaveTextContent('MOM-002 will be closed and can no longer be edited.')
    expect(dialog()).toHaveTextContent('Open actions: 2.')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close meeting' }))
    expect(h.onCloseMeeting).toHaveBeenCalledWith('2')
  })

  it('does not mention open actions when there are none', () => {
    renderTab({
      meetings: [meeting('5', 'issued', '2099-01-01', { actions: [action('a9', '5', 'closed')] })],
    })
    fireEvent.click(within(row('5')).getByRole('button', { name: 'Close meeting' }))
    expect(dialog()).not.toHaveTextContent('Open actions')
  })

  it('is not offered to someone who is not an admin', () => {
    renderTab({ isAdmin: false })
    expect(
      within(row('2')).queryByRole('button', { name: 'Close meeting' }),
    ).not.toBeInTheDocument()
  })
})

describe('Meetings tab: Edit and Delete', () => {
  it('opens the edit form from the menu and saves it', () => {
    const h = renderTab()
    expect(rowMenu('MOM-001')).toEqual(['Edit', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByText('Edit Meeting — MOM-001')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(h.onUpdateMeeting).toHaveBeenCalledWith(
      expect.objectContaining({ id: '1', title: 'Meeting 1' }),
    )
  })

  it('asks before deleting a draft, and deletes only after the confirm button', () => {
    const h = renderTab()
    rowMenu('MOM-001')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDeleteMeeting).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Delete this meeting?')).toBeInTheDocument()
    expect(dialog()).toHaveTextContent('Delete MOM-001?')
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(h.onDeleteMeeting).toHaveBeenCalledWith('1')
  })

  it('has no Delete for someone who is not an admin, and none for an issued meeting', () => {
    renderTab({ isAdmin: false })
    expect(rowMenu('MOM-001')).toEqual(['Edit'])
  })

  it('has no Delete for an issued meeting even for an admin', () => {
    renderTab()
    expect(rowMenu('MOM-002')).toEqual(['Edit'])
  })

  it('has no menu on a closed meeting', () => {
    renderTab()
    expect(
      screen.queryByRole('button', { name: 'More actions for meeting MOM-003' }),
    ).not.toBeInTheDocument()
  })
})

describe('Meetings tab: an opened meeting', () => {
  it('shows attendees, agenda, distribution, minutes and its actions', () => {
    renderTab()
    fireEvent.click(row('2'))
    const d = screen.getByTestId('mt-details-2')
    expect(within(d).getByTestId('mt-info-attendees-2')).toHaveTextContent('Ali')
    expect(within(d).getByTestId('mt-info-agenda-2')).toHaveTextContent('Review the schedule')
    expect(within(d).getByTestId('mt-info-distribution-2')).toHaveTextContent('team@example.com')
    expect(d).toHaveTextContent('We agreed to move the pour')
    expect(d).toHaveTextContent('Action Items (3)')
    expect(within(d).getByTestId('mt-act-a1')).toHaveTextContent('Action a1')
    expect(d).toHaveTextContent('Issued: 2026-05-04')
    expect(screen.queryByTestId('mt-locked-note')).not.toBeInTheDocument()
  })

  it('leaves out the blocks that are empty', () => {
    renderTab()
    fireEvent.click(row('1'))
    const d = screen.getByTestId('mt-details-1')
    expect(within(d).queryByTestId('mt-info-attendees-1')).not.toBeInTheDocument()
    expect(d).toHaveTextContent('No minutes recorded. Click Edit to add.')
    expect(d).toHaveTextContent('No action items. Click "+ Action" to add one.')
  })

  it('edits the minutes in place and saves them', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    const d = within(screen.getByTestId('mt-details-2'))
    fireEvent.click(d.getByRole('button', { name: 'Edit' }))
    const box = d.getByPlaceholderText('Record meeting minutes, decisions, and key points…')
    fireEvent.change(box, { target: { value: 'New minutes' } })
    fireEvent.click(d.getByRole('button', { name: 'Save' }))
    expect(h.onUpdateMeeting).toHaveBeenCalledWith({ id: '2', minutes: 'New minutes' })
    expect(
      d.queryByPlaceholderText('Record meeting minutes, decisions, and key points…'),
    ).not.toBeInTheDocument()
  })

  it('drops the edit of the minutes on Cancel without saving', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    const d = within(screen.getByTestId('mt-details-2'))
    fireEvent.click(d.getByRole('button', { name: 'Edit' }))
    fireEvent.click(d.getByRole('button', { name: 'Cancel' }))
    expect(h.onUpdateMeeting).not.toHaveBeenCalled()
  })

  it('adds an action to the meeting', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    fireEvent.click(
      within(screen.getByTestId('mt-details-2')).getByRole('button', { name: '+ Action' }),
    )
    expect(screen.getByText('Add Action Item')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('What needs to be done?'), {
      target: { value: 'Order rebar' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(h.onCreateAction).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: '2', description: 'Order rebar', priority: 'medium' }),
    )
  })
})

describe('Meetings tab: a closed meeting is read-only', () => {
  it('says it is closed, and offers no new action and no edit of the minutes', () => {
    renderTab()
    fireEvent.click(row('3'))
    const d = within(screen.getByTestId('mt-details-3'))
    expect(d.getByTestId('mt-locked-note')).toHaveTextContent(
      'This meeting is closed and can no longer be edited.',
    )
    expect(d.queryByRole('button', { name: '+ Action' })).not.toBeInTheDocument()
    expect(d.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.getByTestId('mt-details-3')).toHaveTextContent('Old minutes')
  })

  it('says that its open actions can still be closed', () => {
    renderTab()
    fireEvent.click(row('3'))
    expect(screen.getByTestId('mt-locked-note')).toHaveTextContent(
      'Its open actions can still be closed.',
    )
  })

  it('shows an open action with only the Close button: no menu, and no "meeting closed" tag', () => {
    renderTab()
    fireEvent.click(row('3'))
    const a = screen.getByTestId('mt-act-a4')
    expect(within(a).getAllByRole('button')).toHaveLength(1)
    expect(within(a).getByRole('button', { name: 'Close' })).toBeInTheDocument()
    expect(screen.queryByText('Meeting closed')).not.toBeInTheDocument()
  })

  it('closes an open action of a closed meeting after the same question, and calls the same update', () => {
    const h = renderTab()
    fireEvent.click(row('3'))
    fireEvent.click(within(screen.getByTestId('mt-act-a4')).getByRole('button', { name: 'Close' }))
    expect(h.onUpdateAction).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Close this action?')).toBeInTheDocument()
    expect(dialog()).toHaveTextContent('Action MOM-003 #4 will be marked as closed.')
    confirmClose()
    expect(h.onUpdateAction).toHaveBeenCalledWith({ id: 'a4', status: 'closed' })
  })

  it('does nothing when the question is cancelled', () => {
    const h = renderTab()
    fireEvent.click(row('3'))
    fireEvent.click(within(screen.getByTestId('mt-act-a4')).getByRole('button', { name: 'Close' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(h.onUpdateAction).not.toHaveBeenCalled()
  })

  it('offers Close to someone who is not an admin too (the gate is unchanged)', () => {
    renderTab({ isAdmin: false })
    fireEvent.click(row('3'))
    expect(
      within(screen.getByTestId('mt-act-a4')).getByRole('button', { name: 'Close' }),
    ).toBeInTheDocument()
  })

  it('shows an already closed action of a closed meeting without any button', () => {
    renderTab({
      meetings: [meeting('8', 'closed', '2000-01-01', { actions: [action('a8', '8', 'closed')] })],
    })
    fireEvent.click(row('8'))
    expect(within(screen.getByTestId('mt-act-a8')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows "no minutes" instead of an invitation to add them', () => {
    renderTab({ meetings: [meeting('7', 'closed', '2000-01-01')] })
    fireEvent.click(row('7'))
    expect(screen.getByTestId('mt-details-7')).toHaveTextContent('No minutes recorded.')
    expect(screen.getByTestId('mt-details-7')).not.toHaveTextContent('Click Edit')
  })
})

describe('Meetings tab: actions inside a meeting', () => {
  it('asks before closing an action', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    fireEvent.click(within(screen.getByTestId('mt-act-a1')).getByRole('button', { name: 'Close' }))
    expect(h.onUpdateAction).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Close this action?')).toBeInTheDocument()
    expect(dialog()).toHaveTextContent('Action MOM-002 #1 will be marked as closed.')
    confirmClose()
    expect(h.onUpdateAction).toHaveBeenCalledWith({ id: 'a1', status: 'closed' })
  })

  it('starts an open action from the menu without asking', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    fireEvent.click(
      within(screen.getByTestId('mt-act-a1')).getByRole('button', {
        name: /More actions for action/,
      }),
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start' }))
    expect(h.onUpdateAction).toHaveBeenCalledWith({ id: 'a1', status: 'in_progress' })
  })

  it('asks before deleting an action, for an admin only', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    fireEvent.click(
      within(screen.getByTestId('mt-act-a1')).getByRole('button', {
        name: /More actions for action/,
      }),
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDeleteAction).not.toHaveBeenCalled()
    expect(within(dialog()).getByText('Delete this action?')).toBeInTheDocument()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(h.onDeleteAction).toHaveBeenCalledWith('a1')
  })

  it('has no Delete in the action menu for someone who is not an admin', () => {
    renderTab({ isAdmin: false })
    fireEvent.click(row('2'))
    fireEvent.click(
      within(screen.getByTestId('mt-act-a1')).getByRole('button', {
        name: /More actions for action/,
      }),
    )
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
  })

  it('opens the edit form of an action and saves it', () => {
    const h = renderTab()
    fireEvent.click(row('2'))
    fireEvent.click(
      within(screen.getByTestId('mt-act-a1')).getByRole('button', {
        name: /More actions for action/,
      }),
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByText('Edit Action Item')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(h.onUpdateAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a1', description: 'Action a1' }),
    )
  })
})

describe('Meetings tab: status chips and search', () => {
  it('draws a chip for each status that occurs, with its count', () => {
    renderTab()
    expect(statusChip(/^Draft/)).toHaveTextContent('1')
    expect(statusChip(/^Issued/)).toHaveTextContent('1')
    expect(statusChip(/^Closed/)).toHaveTextContent('1')
  })

  it('shows only the ticked status, and remembers it for this project', () => {
    renderTab()
    fireEvent.click(statusChip(/^Issued/))
    expect(items()).toHaveLength(1)
    expect(row('2')).toBeInTheDocument()
    expect(sessionStorage.getItem('project-meetings:p-1')).toBe(JSON.stringify(['issued']))
  })

  it('starts from the remembered status', () => {
    sessionStorage.setItem('project-meetings:p-1', JSON.stringify(['closed']))
    renderTab()
    expect(items()).toHaveLength(1)
    expect(row('3')).toBeInTheDocument()
  })

  it('ignores a remembered status that no meeting has any more', () => {
    sessionStorage.setItem('project-meetings:p-1', JSON.stringify(['cancelled']))
    renderTab()
    expect(items()).toHaveLength(3)
  })

  it('does not share the memory with another project', () => {
    sessionStorage.setItem('project-meetings:other', JSON.stringify(['closed']))
    renderTab()
    expect(items()).toHaveLength(3)
  })

  it('searches the number and the title', () => {
    renderTab()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'mom-003' },
    })
    expect(items()).toHaveLength(1)
    expect(row('3')).toBeInTheDocument()
  })

  it('says when nothing matches', () => {
    renderTab()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'zzz' },
    })
    expect(screen.getByTestId('exec-no-matches')).toBeInTheDocument()
    expect(screen.queryAllByTestId(/^mt-item-/)).toHaveLength(0)
  })
})

describe('Meetings tab: the Action Tracker', () => {
  it('lists the open actions of every meeting, overdue first, then by priority', () => {
    renderTab()
    goTo(/^Action Tracker/)
    const rows = screen.getAllByTestId(/^mt-act-a\d$/).map((r) => r.getAttribute('data-testid'))
    // a4 (critical, overdue) and a1 (high, overdue) before a2; a3 is closed and a closed action is not listed
    expect(rows).toEqual(['mt-act-a4', 'mt-act-a1', 'mt-act-a2'])
    expect(screen.getByText('Open actions: 3')).toBeInTheDocument()
  })

  it('names the meeting on each row', () => {
    renderTab()
    goTo(/^Action Tracker/)
    expect(screen.getByTestId('mt-act-a1')).toHaveTextContent('MOM-002 · Meeting 2')
  })

  it('asks before closing, and then closes', () => {
    const h = renderTab()
    goTo(/^Action Tracker/)
    fireEvent.click(within(screen.getByTestId('mt-act-a1')).getByRole('button', { name: 'Close' }))
    expect(h.onUpdateAction).not.toHaveBeenCalled()
    confirmClose()
    expect(h.onUpdateAction).toHaveBeenCalledWith({ id: 'a1', status: 'closed' })
  })

  it('lets an open action of a closed meeting be closed, with the same question, and nothing else', () => {
    const h = renderTab()
    goTo(/^Action Tracker/)
    const a = screen.getByTestId('mt-act-a4')
    expect(within(a).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(within(a).getByRole('button', { name: 'Close' }))
    expect(h.onUpdateAction).not.toHaveBeenCalled()
    confirmClose()
    expect(h.onUpdateAction).toHaveBeenCalledWith({ id: 'a4', status: 'closed' })
  })

  it('says so when every action is closed', () => {
    renderTab({
      meetings: [meeting('5', 'issued', '2099-01-01', { actions: [action('a9', '5', 'closed')] })],
    })
    goTo(/^Action Tracker/)
    expect(screen.getByText('All action items are closed.')).toBeInTheDocument()
  })
})

describe('Meetings tab: the Calendar', () => {
  it('names the weekdays in the language shown, Sunday first', () => {
    renderTab()
    goTo(/^Calendar/)
    const heads = screen.getAllByText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/i)
    expect(heads).toHaveLength(7)
    expect(heads[0].textContent).toMatch(/sun/i)
  })

  it('has named buttons for the previous and the next month', () => {
    renderTab()
    goTo(/^Calendar/)
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next month' })).toBeInTheDocument()
  })

  it('moves to the register and opens the meeting when its chip is clicked', () => {
    renderTab({ meetings: [meeting('9', 'issued', new Date().toISOString().slice(0, 10))] })
    goTo(/^Calendar/)
    fireEvent.click(screen.getByTitle('MOM-009 — Meeting 9'))
    expect(screen.getByTestId('mt-details-9')).toBeInTheDocument()
  })
})

describe('Meetings tab: the Analysis', () => {
  it('counts meetings and actions with theme colours, not fixed hex values', () => {
    renderTab()
    goTo(/^Analysis/)
    expect(screen.getByText('Meetings by Type')).toBeInTheDocument()
    expect(screen.getByText('Actions by Responsible')).toBeInTheDocument()
    expect(screen.getByText('Sara')).toBeInTheDocument()
  })
})

describe('Meetings tab: on a phone', () => {
  it('uses the one-column layout for the figures and the rows', () => {
    view.phone = true
    renderTab()
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr)')
    expect(screen.getByTestId('mt-figures').style.gridTemplateColumns).toContain('repeat(2')
  })
})
