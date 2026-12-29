// The meeting rows: number, title, meta, status and open actions; ONE main button (Issue on a draft, Close meeting on an issued one, admins only
// for the second) and a menu (Edit, Delete behind the tab's old gate); a closed meeting has no Edit. Buttons only call back: the tab asks first.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import '../../../i18n'
import { MeetingList, type MeetingRow } from '../MeetingList'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

const action = (id: string, status: string, dueDate: string | null = null) => ({
  id,
  status,
  dueDate,
  priority: 'medium',
  responsiblePerson: null,
})
const mk = (id: string, over: Partial<MeetingRow> = {}): MeetingRow => ({
  id,
  meetingNumber: `MOM-00${id}`,
  title: `Meeting ${id}`,
  meetingType: 'site',
  meetingDate: '2026-06-20',
  location: 'Site office',
  chairperson: 'Sara K.',
  status: 'draft',
  issuedAt: null,
  actions: [],
  ...over,
})

function show(
  meetings: MeetingRow[],
  over: Partial<React.ComponentProps<typeof MeetingList<MeetingRow>>> = {},
) {
  const h = {
    onToggle: vi.fn(),
    onIssue: vi.fn(),
    onCloseMeeting: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  }
  render(
    <ThemeProvider>
      <MeetingList
        meetings={meetings}
        expandedId={null}
        renderExpanded={(m) => <div>details of {m.meetingNumber}</div>}
        isAdmin
        today="2026-06-15"
        typeLabel={(type) => (type === 'site' ? 'Site Meeting' : type)}
        {...h}
        {...over}
      />
    </ThemeProvider>,
  )
  return h
}
const row = (id: string) => screen.getByTestId(`mt-row-${id}`)
const menu = (no: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for meeting ${no}` }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}

beforeEach(() => {
  view.phone = false
})

describe('MeetingList: the row', () => {
  it('shows number, title, type, date, place and chair', () => {
    show([mk('1')])
    expect(row('1')).toHaveTextContent('MOM-001')
    expect(row('1')).toHaveTextContent('Meeting 1')
    expect(row('1')).toHaveTextContent('Site Meeting · 2026-06-20 · Site office · Chair: Sara K.')
  })

  it('leaves out a place and a chair that are not set', () => {
    show([mk('1', { location: null, chairperson: null })])
    expect(row('1')).toHaveTextContent('Site Meeting · 2026-06-20')
    expect(row('1')).not.toHaveTextContent('Chair')
  })

  it('shows the status pill with the tone of the status', () => {
    show([mk('1'), mk('2', { status: 'issued' }), mk('3', { status: 'closed' })])
    expect(screen.getByTestId('mt-status-1')).toHaveAttribute('data-tone', 'neutral')
    expect(screen.getByTestId('mt-status-1')).toHaveTextContent('Draft')
    expect(screen.getByTestId('mt-status-2')).toHaveAttribute('data-tone', 'accent')
    expect(screen.getByTestId('mt-status-3')).toHaveAttribute('data-tone', 'success')
  })

  it('shows how many actions are open, and how many are overdue', () => {
    show([
      mk('1', {
        actions: [
          action('a', 'open', '2026-06-01'),
          action('b', 'in_progress'),
          action('c', 'closed'),
        ],
      }),
      mk('2', { actions: [action('d', 'closed')] }),
      mk('3'),
    ])
    expect(screen.getByTestId('mt-open-1')).toHaveTextContent('2 open')
    expect(screen.getByTestId('mt-open-1')).toHaveAttribute('data-tone', 'warning')
    expect(screen.getByTestId('mt-overdue-1')).toHaveTextContent('1 overdue')
    // all closed: a calm pill, and no overdue pill
    expect(screen.getByTestId('mt-open-2')).toHaveTextContent('0 open')
    expect(screen.getByTestId('mt-open-2')).toHaveAttribute('data-tone', 'success')
    expect(screen.queryByTestId('mt-overdue-2')).not.toBeInTheDocument()
    // no actions at all: no pill
    expect(screen.queryByTestId('mt-open-3')).not.toBeInTheDocument()
  })

  it('toggles by click and by the keyboard, not by a key on a button inside the row', () => {
    const h = show([mk('1')])
    fireEvent.click(row('1'))
    expect(h.onToggle).toHaveBeenLastCalledWith('1')
    fireEvent.keyDown(row('1'), { key: ' ' })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(within(row('1')).getByRole('button', { name: 'Issue' }), { key: 'Enter' })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
  })

  it('does not toggle when a button in the row is clicked', () => {
    const h = show([mk('1')])
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    expect(h.onToggle).not.toHaveBeenCalled()
  })

  it('draws the details the tab gives it only for the open row', () => {
    show([mk('1'), mk('2')], { expandedId: '2' })
    expect(screen.getByTestId('mt-details-2')).toHaveTextContent('details of MOM-002')
    expect(screen.queryByTestId('mt-details-1')).not.toBeInTheDocument()
    expect(row('2')).toHaveAttribute('aria-expanded', 'true')
    expect(row('1')).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('MeetingList: the main button', () => {
  it('gives a draft Issue, for admins and for everyone else (never gated)', () => {
    const h = show([mk('1')], { isAdmin: false })
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    expect(h.onIssue).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })

  it('gives an issued meeting Close meeting to an admin', () => {
    const h = show([mk('1', { status: 'issued' })])
    expect(within(row('1')).queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Close meeting' }))
    expect(h.onCloseMeeting).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })

  it('gives an issued meeting no Close meeting button to someone who is not an admin', () => {
    show([mk('1', { status: 'issued' })], { isAdmin: false })
    expect(
      within(row('1')).queryByRole('button', { name: 'Close meeting' }),
    ).not.toBeInTheDocument()
  })

  it('gives a closed meeting no main button', () => {
    show([mk('1', { status: 'closed' })])
    expect(within(row('1')).queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    expect(
      within(row('1')).queryByRole('button', { name: 'Close meeting' }),
    ).not.toBeInTheDocument()
  })

  it('has only one text button on a row (the rest is in the menu)', () => {
    show([mk('1')])
    const buttons = within(row('1'))
      .getAllByRole('button')
      .filter((b) => b !== row('1'))
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Issue',
      'More actions for meeting MOM-001',
    ])
  })
})

describe('MeetingList: the menu', () => {
  it('has Edit and, for an admin on a draft, Delete', () => {
    show([mk('1')])
    expect(menu('MOM-001')).toEqual(['Edit', 'Delete'])
  })

  it('has no Delete for someone who is not an admin', () => {
    show([mk('1')], { isAdmin: false })
    expect(menu('MOM-001')).toEqual(['Edit'])
  })

  it('has no Delete once the meeting is issued', () => {
    show([mk('1', { status: 'issued' })])
    expect(menu('MOM-001')).toEqual(['Edit'])
  })

  it('has no menu at all on a closed meeting (it is read-only and cannot be deleted)', () => {
    show([mk('1', { status: 'closed' })])
    expect(
      screen.queryByRole('button', { name: 'More actions for meeting MOM-001' }),
    ).not.toBeInTheDocument()
  })

  it('calls back with the meeting for Edit and for Delete', () => {
    const h = show([mk('1')])
    menu('MOM-001')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    menu('MOM-001')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })
})

describe('MeetingList: on a phone', () => {
  it('puts the number beside the title and stacks the row in one column', () => {
    view.phone = true
    show([mk('1')])
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr)')
    expect(row('1')).toHaveTextContent('MOM-001')
    expect(within(row('1')).getByRole('button', { name: 'Issue' })).toBeInTheDocument()
  })

  it('uses the four-column layout on a desktop', () => {
    show([mk('1')])
    expect(row('1').style.gridTemplateColumns).toContain('84px')
  })
})
