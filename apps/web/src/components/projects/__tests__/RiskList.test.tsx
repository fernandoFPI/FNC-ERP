// The risk rows: number, title, meta, status and level; one menu per row with Edit and Delete behind the tab's old gate and Review and the
// status moves open to everyone; the details are drawn by the tab. Status moves and Delete only call back (the tab asks first).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import '../../../i18n'
import { RiskList, type RiskRow } from '../RiskList'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

const mk = (id: string, over: Partial<RiskRow> = {}): RiskRow => ({
  id,
  riskNo: `R-0${id}`,
  title: `Risk ${id}`,
  category: 'schedule',
  owner: 'Ali R.',
  probability: 4,
  impact: 4,
  status: 'open',
  reviewDate: '2026-12-01',
  ...over,
})

function show(
  risks: RiskRow[],
  over: Partial<React.ComponentProps<typeof RiskList<RiskRow>>> = {},
) {
  const h = {
    onToggle: vi.fn(),
    onEdit: vi.fn(),
    onReview: vi.fn(),
    onMoveStatus: vi.fn(),
    onDelete: vi.fn(),
  }
  render(
    <ThemeProvider>
      <RiskList
        risks={risks}
        expandedId={null}
        renderExpanded={(r) => <div>details of {r.riskNo}</div>}
        canEdit
        today="2026-06-15"
        {...h}
        {...over}
      />
    </ThemeProvider>,
  )
  return h
}
const row = (id: string) => screen.getByTestId(`risk-row-${id}`)
const menu = (no: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${no}` }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}

beforeEach(() => {
  view.phone = false
})

describe('RiskList: the row', () => {
  it('shows number, title, category, owner and review date', () => {
    show([mk('1')])
    expect(row('1')).toHaveTextContent('R-01')
    expect(row('1')).toHaveTextContent('Risk 1')
    expect(row('1')).toHaveTextContent('Schedule · Ali R. · Review 2026-12-01')
  })

  it('shows the score (probability times impact) with the level worked out from it when the risk has no server level', () => {
    show([
      mk('1', { probability: 4, impact: 4 }),
      mk('2', { probability: 3, impact: 3 }),
      mk('3', { probability: 2, impact: 2 }),
      mk('4', { probability: 1, impact: 2 }),
    ])
    // the server's cut-offs: 17 critical, 10 high, 5 medium
    expect(row('1')).toHaveTextContent('High 16')
    expect(row('2')).toHaveTextContent('Medium 9')
    expect(row('3')).toHaveTextContent('Low 4')
    expect(row('4')).toHaveTextContent('Low 2')
  })

  it("shows the server's level with the computed score when the risk has one", () => {
    show([
      mk('1', { probability: 4, impact: 4, riskLevel: 'critical' }),
      mk('2', { probability: 5, impact: 5, riskLevel: 'low' }),
    ])
    expect(row('1')).toHaveTextContent('Critical 16')
    expect(row('2')).toHaveTextContent('Low 25')
    expect(screen.getAllByText(/^Critical 16$/)[0]).toHaveAttribute('data-tone', 'danger')
    expect(screen.getAllByText(/^Low 25$/)[0]).toHaveAttribute('data-tone', 'success')
  })

  it('falls back to the computed level for a row whose server level is missing or unknown, and only for that row', () => {
    show([
      mk('1', { probability: 3, impact: 4, riskLevel: 'bogus' }),
      mk('2', { probability: 3, impact: 4, riskLevel: null }),
      mk('3', { probability: 3, impact: 4, riskLevel: 'low' }),
    ])
    expect(row('1')).toHaveTextContent('High 12')
    expect(row('2')).toHaveTextContent('High 12')
    expect(row('3')).toHaveTextContent('Low 12')
  })

  it('colours the status pill and tags an open risk whose review date has passed', () => {
    show([
      mk('1', { reviewDate: '2026-06-01' }),
      mk('2', { reviewDate: '2026-12-01' }),
      mk('3', { status: 'mitigated', reviewDate: '2026-06-01' }),
    ])
    expect(row('1')).toHaveTextContent('Review due')
    expect(row('2')).not.toHaveTextContent('Review due')
    // a risk that is not open is never "due"
    expect(row('3')).not.toHaveTextContent('Review due')
    expect(row('3')).toHaveTextContent('Mitigated')
  })

  it('toggles by click and by the keyboard, not by a key on the menu button', () => {
    const h = show([mk('1')])
    fireEvent.click(row('1'))
    expect(h.onToggle).toHaveBeenLastCalledWith('1')
    fireEvent.keyDown(row('1'), { key: 'Enter' })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(within(row('1')).getByRole('button', { name: 'Actions for R-01' }), {
      key: 'Enter',
    })
    expect(h.onToggle).toHaveBeenCalledTimes(2)
  })

  it('draws the details the tab gives it only for the open row', () => {
    show([mk('1'), mk('2')], { expandedId: '2' })
    expect(screen.getByTestId('risk-details-2')).toHaveTextContent('details of R-02')
    expect(screen.queryByTestId('risk-details-1')).not.toBeInTheDocument()
    expect(row('2')).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('RiskList: the menu', () => {
  it('has Edit, Review, the other four statuses and Delete for someone who may edit', () => {
    show([mk('1')])
    expect(menu('R-01')).toEqual([
      'Edit',
      'Review',
      'Mark mitigated…',
      'Mark accepted…',
      'Close…',
      'Mark transferred…',
      'Delete',
    ])
  })

  it('leaves out Edit and Delete without the edit right but keeps Review and the status moves', () => {
    show([mk('1')], { canEdit: false })
    expect(menu('R-01')).toEqual([
      'Review',
      'Mark mitigated…',
      'Mark accepted…',
      'Close…',
      'Mark transferred…',
    ])
  })

  it('offers Reopen instead of Mark open for a risk that is not open, and no move to its own status', () => {
    show([mk('1', { status: 'mitigated' })])
    expect(menu('R-01')).toEqual([
      'Edit',
      'Review',
      'Reopen',
      'Mark accepted…',
      'Close…',
      'Mark transferred…',
      'Delete',
    ])
  })

  it('calls back with the risk for Edit, Review and Delete', () => {
    const h = show([mk('1')])
    menu('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Actions for R-01' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Review' }))
    expect(h.onReview).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Actions for R-01' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
  })

  it('reports the status a move goes to', () => {
    const h = show([mk('1')])
    menu('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark mitigated…' }))
    expect(h.onMoveStatus).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }), 'mitigated')
    fireEvent.click(screen.getByRole('button', { name: 'Actions for R-01' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close…' }))
    expect(h.onMoveStatus).toHaveBeenLastCalledWith(expect.objectContaining({ id: '1' }), 'closed')
  })
})

describe('RiskList: on a phone', () => {
  it('puts the status and level under the title', () => {
    view.phone = true
    show([mk('1')])
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr) auto')
    expect(row('1')).toHaveTextContent('High 16')
    expect(row('1')).toHaveTextContent('Open')
  })
})
