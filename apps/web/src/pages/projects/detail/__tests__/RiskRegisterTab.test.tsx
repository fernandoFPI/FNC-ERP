// The Risk Register tab in the shared project-tab frame: a header with Add Risk and four figures, a 5 x 5 probability-by-impact map that filters the
// list, status chips and a search, rows with a menu (Edit and Delete gated as before, Review and the status moves open), and a question before any
// status move out of "open" and before Delete. Renders the real tab with the server's data mocked per operation.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { DocumentNode } from 'graphql'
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

// One stable result object per operation (a fresh object each render would re-run the tab's effects for ever).
const server = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@apollo/client')>()
  const opName = (doc: DocumentNode) => {
    const def = doc.definitions.find((d) => d.kind === 'OperationDefinition')
    return def && 'name' in def && def.name ? def.name.value : ''
  }
  return {
    ...actual,
    useQuery: (doc: DocumentNode) =>
      server.queries.get(opName(doc)) ?? { data: undefined, loading: false, refetch: vi.fn() },
    useMutation: (doc: DocumentNode) => {
      const name = opName(doc)
      if (!server.mutations.has(name)) {
        server.mutations.set(name, vi.fn().mockResolvedValue({ data: {} }))
      }
      return [server.mutations.get(name), { loading: false }]
    },
  }
})

import { RiskRegisterTab } from '../ProjectDetail'

const mutation = (name: string) => {
  const fn = server.mutations.get(name)
  if (!fn) throw new Error(`mutation ${name} was never registered`)
  return fn
}

const risk = (id: string, probability: number, impact: number, status: string, over: Record<string, unknown> = {}) => ({
  id,
  projectId: 'p-1',
  riskNo: `R-0${id}`,
  category: 'schedule',
  title: `Risk ${id}`,
  description: 'Described',
  cause: null,
  consequence: null,
  owner: 'Ali R.',
  probability,
  impact,
  riskScore: probability * impact,
  riskLevel: 'medium',
  mitigationPlan: 'Order early',
  contingencyPlan: null,
  residualProbability: null,
  residualImpact: null,
  residualScore: null,
  residualLevel: null,
  status,
  raisedBy: null,
  raisedDate: null,
  reviewDate: null,
  createdAt: '',
  updatedAt: '',
  reviews: [],
  ...over,
})

const RISKS = [
  risk('1', 4, 4, 'open', { reviewDate: '2000-01-01' }), // critical 16, review long past
  risk('2', 3, 4, 'open', { category: 'cost', reviewDate: '2099-01-01' }), // high 12
  risk('3', 2, 5, 'open', { category: 'technical' }), // high 10
  risk('4', 1, 5, 'mitigated', { category: 'hse' }), // medium 5
  risk('5', 4, 3, 'open'), // high 12 (4,3)
  risk('6', 3, 3, 'accepted'), // high 9
  risk('7', 1, 2, 'open'), // low 2
]

function seed(risks = RISKS) {
  server.queries.set('ProjectRisks', {
    data: { projectRisks: risks },
    loading: false,
    refetch: vi.fn().mockResolvedValue({}),
  })
}

function Harness({ isAdmin }: { isAdmin?: boolean }) {
  const { theme } = useTheme()
  return <RiskRegisterTab projectId="p-1" theme={theme} isAdmin={isAdmin} />
}
const renderTab = (isAdmin = true) =>
  render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness isAdmin={isAdmin} />
      </ThemeProvider>
    </MemoryRouter>,
  )

const dialog = () => screen.getByRole('dialog')
const cell = (p: number, i: number) => screen.getByTestId(`risk-cell-${p}-${i}`)
const items = () => screen.getAllByTestId(/^risk-item-/)
const menuOf = (no: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${no}` }))
  return screen.getAllByRole('menuitem').map((i) => i.textContent)
}
const statusChip = (name: RegExp) =>
  within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name })

beforeEach(() => {
  sessionStorage.clear()
  view.phone = false
  server.queries.clear()
  server.mutations.clear()
  seed()
})

describe('Risk Register tab: the header', () => {
  it('shows the four figures', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Risk Register' })).toBeInTheDocument()
    expect(screen.getByTestId('rk-fig-open')).toHaveTextContent('5')
    expect(screen.getByTestId('rk-fig-open')).toHaveTextContent('7 in the register')
    // open risks scoring 9 or more: R-01 (16), R-02 (12), R-03 (10), R-05 (12); the accepted 9 is not open
    expect(screen.getByTestId('rk-fig-high')).toHaveTextContent('4')
    expect(screen.getByTestId('rk-fig-mitigated')).toHaveTextContent('1')
    // only R-01 is open with a review date that has passed
    expect(screen.getByTestId('rk-fig-due')).toHaveTextContent('1')
  })

  it('has no separate Critical tile', () => {
    renderTab()
    expect(screen.getByTestId('rk-figures').children).toHaveLength(4)
  })

  it('turns the high figure red while there are some, and green when none', () => {
    const { unmount } = renderTab()
    expect(screen.getByTestId('rk-fig-high').querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('danger')
    unmount()
    seed([risk('1', 1, 1, 'open')])
    renderTab()
    expect(screen.getByTestId('rk-fig-high').querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('success')
  })

  it('has Add Risk for someone who may edit and not for anyone else', () => {
    const { unmount } = renderTab()
    expect(screen.getByRole('button', { name: 'Add Risk' })).toBeInTheDocument()
    unmount()
    renderTab(false)
    expect(screen.queryByRole('button', { name: 'Add Risk' })).not.toBeInTheDocument()
  })

  it('opens the form from Add Risk, with the score banner at the default level', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Add Risk' }))
    expect(within(dialog()).getByRole('heading', { name: 'Add Risk' })).toBeInTheDocument()
    // 3 x 3 = 9 is high
    expect(screen.getByTestId('risk-score-banner')).toHaveAttribute('data-level', 'high')
  })
})

describe('Risk Register tab: the map', () => {
  it('counts the risks in each cell', () => {
    renderTab()
    expect(cell(4, 4)).toHaveTextContent('1')
    expect(cell(3, 4)).toHaveTextContent('1')
    expect(cell(4, 3)).toHaveTextContent('1')
    expect(cell(2, 2)).toHaveTextContent('')
  })

  it('filters the list to a clicked cell and lets go with Clear cell', () => {
    renderTab()
    expect(items()).toHaveLength(7)
    fireEvent.click(cell(3, 4))
    expect(items()).toHaveLength(1)
    expect(screen.getByTestId('risk-item-2')).toBeInTheDocument()
    expect(cell(3, 4)).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: /Clear cell/ }))
    expect(items()).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /Clear cell/ })).not.toBeInTheDocument()
  })

  it('lets go of a cell by clicking it again', () => {
    renderTab()
    fireEvent.click(cell(3, 4))
    fireEvent.click(cell(3, 4))
    expect(items()).toHaveLength(7)
  })

  it('counts only the risks the status filter leaves', () => {
    renderTab()
    fireEvent.click(statusChip(/^Mitigated/))
    expect(cell(1, 5)).toHaveTextContent('1')
    expect(cell(4, 4)).toHaveTextContent('')
  })

  it('keeps the map counts when the search narrows the list', () => {
    renderTab()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), { target: { value: 'risk 1' } })
    expect(items()).toHaveLength(1)
    expect(cell(3, 4)).toHaveTextContent('1')
  })
})

describe('Risk Register tab: the list filters', () => {
  it('has a chip per status that occurs, with its count', () => {
    renderTab()
    const group = screen.getByRole('group', { name: 'Filter by status' })
    expect(within(group).getByRole('button', { name: /^All/ })).toHaveTextContent('7')
    expect(within(group).getByRole('button', { name: /^Open/ })).toHaveTextContent('5')
    expect(within(group).getByRole('button', { name: /^Mitigated/ })).toHaveTextContent('1')
    expect(within(group).getByRole('button', { name: /^Accepted/ })).toHaveTextContent('1')
    expect(within(group).queryByRole('button', { name: /^Closed/ })).not.toBeInTheDocument()
  })

  it('filters by a ticked status and remembers it for the browser tab', () => {
    const { unmount } = renderTab()
    fireEvent.click(statusChip(/^Open/))
    expect(items()).toHaveLength(5)
    unmount()
    renderTab()
    expect(items()).toHaveLength(5)
    expect(statusChip(/^Open/)).toHaveAttribute('aria-pressed', 'true')
  })

  it('filters by category and by level', () => {
    renderTab()
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'cost' } })
    expect(items()).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'critical' } })
    expect(items()).toHaveLength(1)
    expect(screen.getByTestId('risk-item-1')).toBeInTheDocument()
  })

  it('searches the number and the title and says so when nothing matches', () => {
    renderTab()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), { target: { value: 'r-04' } })
    expect(items()).toHaveLength(1)
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), { target: { value: 'zzzz' } })
    expect(screen.getByTestId('exec-no-matches')).toBeInTheDocument()
  })

  it('says so when there are no risks', () => {
    seed([])
    renderTab()
    expect(screen.getByText('No risks recorded')).toBeInTheDocument()
  })

  it('keeps showing its list while the data refetches', () => {
    server.queries.set('ProjectRisks', {
      data: { projectRisks: RISKS },
      loading: true,
      refetch: vi.fn().mockResolvedValue({}),
    })
    renderTab()
    expect(items()).toHaveLength(7)
    expect(screen.queryByText(/Loading risk register/)).not.toBeInTheDocument()
  })
})

describe('Risk Register tab: the row menu', () => {
  it('asks before marking a risk mitigated and moves it only after the answer', () => {
    renderTab()
    menuOf('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark mitigated…' }))
    expect(within(dialog()).getByText('Mark R-01 as Mitigated?')).toBeInTheDocument()
    expect(server.mutations.get('UpdateRiskStatus')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirm' }))
    expect(mutation('UpdateRiskStatus')).toHaveBeenCalledWith({ variables: { id: '1', status: 'mitigated' } })
  })

  it('does nothing when the question is cancelled', () => {
    renderTab()
    menuOf('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close…' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(server.mutations.get('UpdateRiskStatus')).not.toHaveBeenCalled()
  })

  it('asks for accepted, closed and transferred too', () => {
    renderTab()
    for (const [label, status] of [['Mark accepted…', 'accepted'], ['Close…', 'closed'], ['Mark transferred…', 'transferred']]) {
      menuOf('R-01')
      fireEvent.click(screen.getByRole('menuitem', { name: label }))
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirm' }))
      expect(mutation('UpdateRiskStatus')).toHaveBeenLastCalledWith({ variables: { id: '1', status } })
    }
  })

  it('reopens a risk at once, with no question', () => {
    renderTab()
    menuOf('R-04')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mutation('UpdateRiskStatus')).toHaveBeenCalledWith({ variables: { id: '4', status: 'open' } })
  })

  it('asks before deleting', () => {
    renderTab()
    menuOf('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(within(dialog()).getByText('Delete this risk?', { selector: 'p' })).toBeInTheDocument()
    expect(server.mutations.get('DeleteRisk')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(mutation('DeleteRisk')).toHaveBeenCalledWith({ variables: { id: '1' } })
  })

  it('has Edit and Delete only for someone who may edit', () => {
    const { unmount } = renderTab()
    expect(menuOf('R-01')).toContain('Edit')
    unmount()
    renderTab(false)
    const labels = menuOf('R-01')
    expect(labels).not.toContain('Edit')
    expect(labels).not.toContain('Delete')
  })

  it('keeps Review and the status moves open to everyone', () => {
    renderTab(false)
    const labels = menuOf('R-01')
    expect(labels).toContain('Review')
    expect(labels).toContain('Mark mitigated…')
  })

  it('opens the edit form from Edit', () => {
    renderTab()
    menuOf('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(within(dialog()).getByRole('heading', { name: 'Edit Risk' })).toBeInTheDocument()
  })

  it('records a review from the Review item', () => {
    renderTab(false)
    menuOf('R-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Review' }))
    expect(screen.getByText('Record Risk Review')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Review' }))
    expect(mutation('AddRiskReview')).toHaveBeenCalledWith({
      variables: expect.objectContaining({ riskId: '1', probability: 4, impact: 4 }),
    })
  })
})

describe('Risk Register tab: the details', () => {
  it('shows the plans and the review history and no longer has a Change Status select', () => {
    renderTab()
    fireEvent.click(screen.getByTestId('risk-row-1'))
    const d = screen.getByTestId('risk-details-1')
    expect(d).toHaveTextContent('Mitigation Plan')
    expect(d).toHaveTextContent('Order early')
    expect(d).toHaveTextContent('Review History')
    expect(within(d).queryByText('Change Status')).not.toBeInTheDocument()
    expect(within(d).queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('shows the residual risk with its level', () => {
    seed([risk('1', 4, 4, 'open', { residualProbability: 2, residualImpact: 2, residualScore: 4, residualLevel: 'medium' })])
    renderTab()
    fireEvent.click(screen.getByTestId('risk-row-1'))
    expect(screen.getByTestId('risk-details-1')).toHaveTextContent('P=2 × I=2 = 4')
  })
})
