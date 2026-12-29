// The action rows of a meeting and of the Action Tracker: description, who, when, priority and status pills; ONE main button (Close) and a menu
// (Start, Edit, Delete behind isAdmin); an action of a closed meeting has no menu but keeps Close while it is open. Buttons only call back: the tab asks first.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import '../../../i18n'
import { MeetingActionRows, type ActionRow } from '../MeetingActionRows'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

const mk = (id: string, over: Partial<ActionRow> = {}): ActionRow => ({
  id,
  actionNumber: Number(id),
  description: `Do thing ${id}`,
  responsiblePerson: 'Omar',
  dueDate: '2026-06-20',
  priority: 'medium',
  status: 'open',
  remarks: null,
  carryOverFrom: null,
  ...over,
})

function show(
  actions: ActionRow[],
  over: Partial<React.ComponentProps<typeof MeetingActionRows<ActionRow>>> = {},
) {
  const h = { onClose: vi.fn(), onStart: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() }
  render(
    <ThemeProvider>
      <MeetingActionRows actions={actions} today="2026-06-15" isAdmin {...h} {...over} />
    </ThemeProvider>,
  )
  return h
}
const row = (id: string) => screen.getByTestId(`mt-act-${id}`)
const menu = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for action ${name}` }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}

beforeEach(() => {
  view.phone = false
})

describe('MeetingActionRows: the row', () => {
  it('shows the number, the description, who is responsible and when it is due', () => {
    show([mk('1')])
    expect(row('1')).toHaveTextContent('#1')
    expect(row('1')).toHaveTextContent('Do thing 1')
    expect(row('1')).toHaveTextContent('Responsible: Omar · Due: 2026-06-20')
  })

  it('shows priority and status pills with their tones', () => {
    show([mk('1', { priority: 'critical', status: 'in_progress' }), mk('2', { priority: 'low' })])
    expect(screen.getByTestId('mt-act-priority-1')).toHaveTextContent('Critical')
    expect(screen.getByTestId('mt-act-priority-1')).toHaveAttribute('data-tone', 'danger')
    expect(screen.getByTestId('mt-act-status-1')).toHaveTextContent('In Progress')
    expect(screen.getByTestId('mt-act-status-1')).toHaveAttribute('data-tone', 'accent')
    expect(screen.getByTestId('mt-act-priority-2')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('mt-act-status-2')).toHaveAttribute('data-tone', 'warning')
  })

  it('marks an open action past its due date as overdue, and only that one', () => {
    show([
      mk('1', { dueDate: '2026-06-01' }),
      mk('2', { dueDate: '2026-06-15' }),
      mk('3', { dueDate: '2026-06-01', status: 'closed' }),
    ])
    expect(screen.getByTestId('mt-act-overdue-1')).toBeInTheDocument()
    expect(row('1')).toHaveAttribute('data-overdue', 'true')
    expect(screen.queryByTestId('mt-act-overdue-2')).not.toBeInTheDocument()
    expect(row('2')).toHaveAttribute('data-overdue', 'false')
    expect(screen.queryByTestId('mt-act-overdue-3')).not.toBeInTheDocument()
  })

  it('leaves out who and when when they are not set, and shows remarks and carried-over', () => {
    show([
      mk('1', {
        responsiblePerson: null,
        dueDate: null,
        remarks: 'Waiting for the vendor',
        carryOverFrom: 'm0',
      }),
    ])
    expect(row('1')).not.toHaveTextContent('Responsible')
    expect(row('1')).not.toHaveTextContent('Due')
    expect(row('1')).toHaveTextContent('Waiting for the vendor')
    expect(row('1')).toHaveTextContent('carried over')
  })

  it('names the meeting under the description in the tracker, and not inside a meeting', () => {
    show([mk('1', { meetingNumber: 'MOM-007', meetingTitle: 'Weekly site' })], {
      showMeeting: true,
    })
    expect(row('1')).toHaveTextContent('MOM-007 · Weekly site')
    expect(row('1')).not.toHaveTextContent('#1')
  })
})

describe('MeetingActionRows: the main button', () => {
  it('gives an open or in-progress action Close, and calls back with it', () => {
    const h = show([mk('1'), mk('2', { status: 'in_progress' })])
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Close' }))
    expect(h.onClose).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    expect(within(row('2')).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('gives a closed action no Close button', () => {
    show([mk('1', { status: 'closed' })])
    expect(within(row('1')).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })
})

describe('MeetingActionRows: the menu', () => {
  it('has Start, Edit and Delete for an open action when the viewer is an admin', () => {
    show([mk('1')])
    expect(menu('#1')).toEqual(['Start', 'Edit', 'Delete'])
  })

  it('has no Start once the action is in progress', () => {
    show([mk('1', { status: 'in_progress' })])
    expect(menu('#1')).toEqual(['Edit', 'Delete'])
  })

  it('has no Delete for someone who is not an admin', () => {
    show([mk('1')], { isAdmin: false })
    expect(menu('#1')).toEqual(['Start', 'Edit'])
  })

  it('names the meeting in the menu button in the tracker', () => {
    show([mk('1', { meetingNumber: 'MOM-007' })], { showMeeting: true })
    expect(
      screen.getByRole('button', { name: 'More actions for action MOM-007 #1' }),
    ).toBeInTheDocument()
  })

  it('calls back for Start, Edit and Delete', () => {
    const h = show([mk('1')])
    menu('#1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Start' }))
    expect(h.onStart).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    menu('#1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    menu('#1')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })
})

describe('MeetingActionRows: an action of a closed meeting', () => {
  it('keeps the Close button on an action that is still open, and calls back with it', () => {
    const h = show([
      mk('1', { readOnly: true }),
      mk('2', { readOnly: true, status: 'in_progress' }),
    ])
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Close' }))
    expect(h.onClose).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    expect(within(row('2')).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('has no menu: no Start, Edit or Delete, even for an admin', () => {
    show([mk('1', { readOnly: true })])
    expect(
      screen.queryByRole('button', { name: /More actions for action/ }),
    ).not.toBeInTheDocument()
    expect(within(row('1')).getAllByRole('button')).toHaveLength(1)
  })

  it('has no button at all once the action is closed, and no "meeting closed" tag on any row', () => {
    show([mk('1', { readOnly: true, status: 'closed' }), mk('2', { readOnly: true })])
    expect(within(row('1')).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('Meeting closed')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mt-act-locked-1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mt-act-locked-2')).not.toBeInTheDocument()
  })

  it('shows the Close button to someone who is not an admin as well (Close was never gated)', () => {
    show([mk('1', { readOnly: true })], { isAdmin: false })
    expect(within(row('1')).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })
})

describe('MeetingActionRows: on a phone', () => {
  it('uses one column', () => {
    view.phone = true
    show([mk('1')])
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr)')
  })

  it('uses description, pills and buttons side by side on a desktop', () => {
    show([mk('1')])
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr) auto auto')
  })
})
