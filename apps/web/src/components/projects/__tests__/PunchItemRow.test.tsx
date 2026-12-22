// One row of the Punch List: category, number, title and meta, status, ONE sign-off button and the menu. Every action is open to everyone.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { PunchItemRow, type PunchRow } from '../PunchItemRow'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

const base: PunchRow = {
  id: 'p1',
  punchNo: 'P-014',
  category: 'A',
  title: 'Fire door closer not fitted',
  area: 'Block A',
  subcontractor: 'Alpha Doors',
  responsible: 'Ali R.',
  targetDate: '2026-12-01',
  status: 'open',
  photoCount: 2,
  isOverdue: false,
}

function show(over: Partial<PunchRow> = {}, open = false) {
  const h = {
    onToggle: vi.fn(),
    onSignOff: vi.fn(),
    onEdit: vi.fn(),
    onMarkInProgress: vi.fn(),
    onReopen: vi.fn(),
    onDelete: vi.fn(),
  }
  render(
    <ThemeProvider>
      <PunchItemRow item={{ ...base, ...over }} open={open} {...h} />
    </ThemeProvider>,
  )
  return h
}
const row = () => screen.getByTestId('punch-row-p1')
const menu = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Actions for P-014' }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}

beforeEach(() => {
  view.phone = false
})

describe('PunchItemRow', () => {
  it('shows the category, number, title, meta line and status', () => {
    show()
    expect(row()).toHaveTextContent('A')
    expect(row()).toHaveTextContent('P-014')
    expect(row()).toHaveTextContent('Fire door closer not fitted')
    expect(row()).toHaveTextContent('Block A · Sub: Alpha Doors · Ali R. · Due 2026-12-01 · Photos: 2')
    expect(row()).toHaveTextContent('Open')
  })

  it('leaves out the parts that are missing', () => {
    show({ area: null, subcontractor: null, responsible: null, targetDate: null, photoCount: 0 })
    expect(row()).not.toHaveTextContent('Due')
    expect(row()).not.toHaveTextContent('Photos')
    expect(row()).not.toHaveTextContent('Sub:')
  })

  it('tags an overdue item', () => {
    show({ isOverdue: true })
    expect(row()).toHaveTextContent('Overdue')
  })

  it('does not tag an item that is not overdue', () => {
    show()
    expect(row()).not.toHaveTextContent('Overdue')
  })

  it('opens by click and by the keyboard, not by a key on its own button', () => {
    const h = show()
    fireEvent.click(row())
    expect(h.onToggle).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(row(), { key: 'Enter' })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(within(row()).getByRole('button', { name: 'Supervisor Sign-Off' }), { key: 'Enter' })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
  })

  it('reports its open state', () => {
    show({}, true)
    expect(row()).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('PunchItemRow: the one sign-off button', () => {
  it('is the supervisor sign-off for an open item, with no permission needed', () => {
    const h = show()
    fireEvent.click(within(row()).getByRole('button', { name: 'Supervisor Sign-Off' }))
    expect(h.onSignOff).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'supervisor')
    expect(h.onToggle).not.toHaveBeenCalled()
  })

  it('is the supervisor sign-off for an item in progress', () => {
    show({ status: 'in_progress' })
    expect(within(row()).getByRole('button', { name: 'Supervisor Sign-Off' })).toBeInTheDocument()
  })

  it('is the PM counter-sign once the supervisor has signed', () => {
    const h = show({ status: 'supervisor_signed' })
    expect(within(row()).queryByRole('button', { name: 'Supervisor Sign-Off' })).not.toBeInTheDocument()
    fireEvent.click(within(row()).getByRole('button', { name: 'PM Counter-Sign' }))
    expect(h.onSignOff).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'pm')
  })

  it('is absent on a closed item', () => {
    show({ status: 'closed' })
    expect(within(row()).queryByRole('button', { name: 'Supervisor Sign-Off' })).not.toBeInTheDocument()
    expect(within(row()).queryByRole('button', { name: 'PM Counter-Sign' })).not.toBeInTheDocument()
  })
})

describe('PunchItemRow: the menu', () => {
  it('has Edit, Mark in progress and Delete on an open item', () => {
    const h = show()
    expect(menu()).toEqual(['Edit', 'Mark In Progress', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark In Progress' }))
    expect(h.onMarkInProgress).toHaveBeenCalledTimes(1)
  })

  it('has Reopen instead of Mark in progress on any other status', () => {
    const h = show({ status: 'supervisor_signed' })
    expect(menu()).toEqual(['Edit', 'Reopen', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen' }))
    expect(h.onReopen).toHaveBeenCalledTimes(1)
  })

  it('calls Edit and Delete with the item', () => {
    const h = show()
    menu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Actions for P-014' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
  })
})

describe('PunchItemRow: on a phone', () => {
  it('shows the number inside the title and the status below', () => {
    view.phone = true
    show({ isOverdue: true })
    expect(row().style.gridTemplateColumns).toBe('minmax(0, 1fr) auto')
    expect(row()).toHaveTextContent('P-014')
    expect(row()).toHaveTextContent('Open')
    expect(row()).toHaveTextContent('Overdue')
  })
})
