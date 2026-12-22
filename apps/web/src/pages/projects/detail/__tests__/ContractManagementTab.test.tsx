// The project Contract Management tab in the shared frame (playbook #136): a header with the one main action and totals for all the
// contracts, a picker that names each contract, the chosen contract's card (four figure tiles, as before), and its Milestones,
// Invoices and Revisions as tabs. Renders the real tab with fixtures.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import { themes } from '../../../../theme/tokens'
import { ContractManagementTab } from '../ProjectDetail'

type Props = React.ComponentProps<typeof ContractManagementTab>
type Contract = Props['contracts'][number]

const inv = (id: string, no: string, status: string, gross: number, ret: number) => ({
  id,
  invoiceNumber: no,
  billingMethod: 'milestone',
  grossTotal: gross,
  retentionAmount: ret,
  netPayable: gross - ret,
  status,
  invoiceDate: '2026-10-03',
  dueDate: '2026-10-17',
})
const ms = (
  id: string,
  name: string,
  seq: number,
  amount: number,
  status: string,
  ccy = 'USD',
) => ({
  id,
  name,
  sequence: seq,
  billableAmount: amount,
  currencyCode: ccy,
  status,
  reachedAt: status === 'reached' ? '2026-09-30T00:00:00Z' : null,
})
const rev = (n: number, summary: string, value: number) => ({
  id: `r${n}`,
  revision: n,
  contractValue: value,
  currencyCode: 'USD',
  endDate: null,
  changeSummary: summary,
  effectiveDate: null,
  createdByName: 'Sara Karim',
  createdAt: '2026-10-02T00:00:00Z',
})

const invoicesOne = [
  inv('i1', 'INV-0007', 'paid', 187500, 18750),
  inv('i2', 'INV-0011', 'paid', 312500, 31250),
  inv('i3', 'INV-0014', 'overdue', 250000, 25000),
]
const c1: Contract = {
  id: 'c1',
  contractNumber: 'CT-2026-014',
  contractName: 'Main works',
  clientName: 'Rebwar Real Estate',
  contractValue: 1250000,
  currencyCode: 'USD',
  defaultBillingMethod: 'milestone',
  status: 'active',
  revision: 2,
  totalInvoiced: 750000,
  totalPaid: 450000,
  outstanding: 225000,
  milestones: [
    ms('m1', 'Mobilisation', 1, 187500, 'reached'),
    ms('m2', 'Foundations complete', 2, 312500, 'reached'),
    ms('m3', 'Envelope complete', 3, 250000, 'pending'),
  ],
  invoices: invoicesOne.map((i) => ({ ...i })),
  revisions: [rev(2, 'Added variation VO-02', 1250000), rev(1, 'Original contract', 1200000)],
}
const c2: Contract = {
  id: 'c2',
  contractNumber: 'CT-2026-021',
  contractName: 'Site access road',
  clientName: 'Rebwar Real Estate',
  contractValue: 450000000,
  currencyCode: 'IQD',
  defaultBillingMethod: 'progress',
  status: 'draft',
  revision: 1,
  totalInvoiced: 0,
  totalPaid: 0,
  outstanding: 0,
  milestones: [ms('m9', 'Clearing and base', 1, 135000000, 'pending', 'IQD')],
  invoices: [],
  revisions: [],
}
const c3: Contract = {
  ...c2,
  id: 'c3',
  contractNumber: 'CT-2026-022',
  contractName: 'Old plan',
  status: 'cancelled',
  currencyCode: 'EUR',
  contractValue: 99999,
  outstanding: 999,
}

const LocationProbe = () => <div data-testid="location">{useLocation().pathname}</div>

function Harness({ over }: { over: Partial<Props> }) {
  const { theme } = useTheme()
  const props: Props = {
    projectId: 'p-1',
    projectName: 'Mr. Rizgar House',
    projectClientName: 'Rebwar',
    projectCurrency: 'USD',
    contracts: [c1, c2],
    invoices: invoicesOne,
    theme,
    isAdmin: true,
    canOpenInvoices: true,
    onReachMilestone: vi.fn(),
    onCreateMilestone: vi.fn(),
    onUpdateMilestone: vi.fn(),
    onDeleteMilestone: vi.fn(),
    onCreateContract: vi.fn(),
    onUpdateContract: vi.fn(),
    onReviseContract: vi.fn(),
    ...over,
  }
  return <ContractManagementTab {...props} />
}
function show(over: Partial<Props> = {}) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/projects/p-1']}>
        <Routes>
          <Route path="/projects/p-1" element={<Harness over={over} />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const sections = () => screen.getByRole('navigation', { name: 'Contract sections' })
const goTo = (name: RegExp) => fireEvent.click(within(sections()).getByRole('button', { name }))
const picker = () => screen.getByRole('group', { name: 'Contracts' })
const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error('missing element')
  return v
}

beforeEach(() => {
  window.sessionStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  window.sessionStorage.clear()
})

describe('the header and the totals', () => {
  it('names the tab and carries the one main action for an administrator', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Contract Management' })).toBeInTheDocument()
    expect(
      within(screen.getByTestId('contract-header-action')).getByRole('button'),
    ).toHaveTextContent('+ New Contract')
  })

  it('draws no main action for someone who is not an administrator, and no button left in the picker', () => {
    show({ isAdmin: false })
    expect(screen.queryByTestId('contract-header-action')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ New Contract' })).not.toBeInTheDocument()
  })

  it('opens the new contract form from the header', () => {
    show()
    fireEvent.click(within(screen.getByTestId('contract-header-action')).getByRole('button'))
    expect(
      screen.getByRole('button', { name: i18n.t('proj.detail.createContract') }),
    ).toBeInTheDocument()
  })

  it('has exactly one New Contract button, the one in the header', () => {
    show()
    expect(screen.getAllByRole('button', { name: '+ New Contract' })).toHaveLength(1)
  })

  it('counts the contracts and how many are active', () => {
    show()
    expect(screen.getByTestId('contract-kpi-count')).toHaveTextContent('2')
    expect(screen.getByTestId('contract-kpi-count')).toHaveTextContent('Active: 1')
  })

  it('shows value, invoiced and outstanding per currency, never added together', () => {
    show()
    expect(screen.getByTestId('contract-value-USD')).toHaveTextContent('1,250,000')
    expect(screen.getByTestId('contract-value-IQD')).toHaveTextContent('450,000,000')
    expect(screen.getByTestId('contract-invoiced-USD')).toHaveTextContent('750,000')
    expect(screen.getByTestId('contract-outstanding-USD')).toHaveTextContent('225,000')
    expect(screen.getByTestId('contract-value').textContent).not.toContain('451,250,000')
  })

  it('leaves a cancelled contract out of the totals but still lists it', () => {
    show({ contracts: [c1, c3] })
    expect(screen.getByTestId('contract-kpi-count')).toHaveTextContent('1')
    expect(screen.queryByTestId('contract-value-EUR')).not.toBeInTheDocument()
    expect(within(picker()).getByRole('button', { name: /CT-2026-022/ })).toBeInTheDocument()
  })

  it('warns in red about what is still to be paid only while something is', () => {
    show()
    expect(screen.getByTestId('contract-outstanding-USD')).toHaveStyle({
      color: themes['light-flat'].danger,
    })
  })

  it('keeps the existing empty state for a project with no contracts: a message, and the action for an administrator', () => {
    const { unmount } = show({ contracts: [] })
    expect(screen.getByText('No Contracts')).toBeInTheDocument()
    expect(screen.queryByTestId('contract-totals')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '+ New Contract' }))
    expect(
      screen.getByRole('button', { name: i18n.t('proj.detail.createContract') }),
    ).toBeInTheDocument()
    unmount()
    show({ contracts: [], isAdmin: false })
    expect(screen.queryByRole('button', { name: '+ New Contract' })).not.toBeInTheDocument()
  })

  it('draws no totals when every contract is cancelled', () => {
    show({ contracts: [c3] })
    expect(screen.queryByTestId('contract-totals')).not.toBeInTheDocument()
  })
})

describe('the picker and the contract card', () => {
  it('names each contract by number, name and status, and marks the chosen one', () => {
    show()
    const first = within(picker()).getByRole('button', { name: /CT-2026-014/ })
    expect(first).toHaveTextContent('Main works')
    expect(first).toHaveTextContent('Active')
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(within(picker()).getByRole('button', { name: /CT-2026-021/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('shows the chosen contract with its four figure tiles, and changes when another is picked', () => {
    show()
    expect(screen.getByText('Total Paid')).toBeInTheDocument()
    expect(screen.getAllByText('Outstanding').length).toBeGreaterThan(0)
    fireEvent.click(within(picker()).getByRole('button', { name: /CT-2026-021/ }))
    expect(screen.getByText('450,000,000.00 IQD')).toBeInTheDocument()
    expect(within(picker()).getByRole('button', { name: /CT-2026-021/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('keeps Revise and Edit on the card for an administrator only', () => {
    const { unmount } = show()
    expect(screen.getByRole('button', { name: 'Revise' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    unmount()
    show({ isAdmin: false })
    expect(screen.queryByRole('button', { name: 'Revise' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })
})

describe('retention is not a contract setting any more (playbook #195)', () => {
  // The Invoices table keeps its own Retention column header (an invoice's retention): everything else must be free of it.
  const retentionTexts = () =>
    screen
      .queryAllByText(/retention/i)
      .filter((el) => el.tagName !== 'TH')
      // the form's own "Retention due (days after the project closes)" box is not a retention percentage (playbook #196)
      .filter((el) => !/retention due|billed at any time/i.test(el.textContent ?? ''))
      .map((el) => el.textContent)

  it('shows no retention on the contract card', () => {
    show()
    expect(retentionTexts()).toEqual([])
  })

  it('has no retention box in the Edit, New Contract or Revise forms', () => {
    const { unmount } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(retentionTexts()).toEqual([])
    unmount()
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Revise' }))
    expect(retentionTexts()).toEqual([])
  })
})

describe('the contract sections', () => {
  it('lists Milestones, Invoices and Revisions with their counts, Milestones first', () => {
    show()
    expect(within(sections()).getByRole('button', { name: /^Milestones/ })).toHaveTextContent('(3)')
    expect(within(sections()).getByRole('button', { name: /^Invoices/ })).toHaveTextContent('(3)')
    expect(within(sections()).getByRole('button', { name: /^Revisions/ })).toHaveTextContent('(2)')
    expect(within(sections()).getByRole('button', { name: /^Milestones/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('shows one section at a time', () => {
    show()
    expect(screen.getByText('Mobilisation')).toBeVisible()
    expect(screen.getByText('INV-0014')).not.toBeVisible()
    goTo(/^Invoices/)
    expect(screen.getByText('INV-0014')).toBeVisible()
    expect(screen.getByText('Mobilisation')).not.toBeVisible()
    goTo(/^Revisions/)
    expect(screen.getByText('Added variation VO-02')).toBeVisible()
    expect(screen.getByText('INV-0014')).not.toBeVisible()
  })

  it('says there are no revisions instead of a section that is simply absent', () => {
    show()
    fireEvent.click(within(picker()).getByRole('button', { name: /CT-2026-021/ }))
    goTo(/^Revisions/)
    expect(screen.getByTestId('no-revisions')).toHaveTextContent('No revisions yet')
  })
})

describe('milestones', () => {
  it('offers Reach only on a milestone that is not reached, and asks before reaching it', () => {
    const onReachMilestone = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    show({ onReachMilestone })
    expect(screen.getAllByRole('button', { name: 'Reach' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Reach' }))
    expect(onReachMilestone).toHaveBeenCalledWith('c1', 'm3')
  })

  it('does not reach it when the question is answered no', () => {
    const onReachMilestone = vi.fn()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    show({ onReachMilestone })
    fireEvent.click(screen.getByRole('button', { name: 'Reach' }))
    expect(onReachMilestone).not.toHaveBeenCalled()
  })

  it('puts Edit and Delete in a menu on each row, named for the milestone', () => {
    show()
    expect(screen.queryByRole('button', { name: /^Edit$/, hidden: false })?.textContent).toBe(
      'Edit',
    ) // the card's own Edit
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Envelope complete' }))
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
  })

  it('opens the milestone form from the menu', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Mobilisation' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByText(i18n.t('proj.detail.editMilestone'))).toBeInTheDocument()
  })

  it('has no Sequence box when adding a milestone: it goes to the end, after the highest number', () => {
    const onCreateMilestone = vi.fn()
    show({ onCreateMilestone })
    fireEvent.click(screen.getByRole('button', { name: '+ Add Milestone' }))
    expect(screen.getByRole('heading', { name: 'Add Milestone' })).toBeInTheDocument()
    expect(screen.queryByText(/^sequence$/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1) // only the billable amount
    fireEvent.change(screen.getByPlaceholderText(/design approval/i), { target: { value: 'Handover' } })
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5000' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Milestone' }).at(-1) as HTMLElement)
    expect(onCreateMilestone).toHaveBeenCalledTimes(1)
    expect(onCreateMilestone).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ name: 'Handover', sequence: 4, currencyCode: 'USD' }),
    )
  })

  it('picks the currency of a new milestone from a list, starting on the contract\'s own', () => {
    const onCreateMilestone = vi.fn()
    show({ onCreateMilestone })
    fireEvent.click(screen.getByRole('button', { name: '+ Add Milestone' }))
    const box = screen.getByRole<HTMLSelectElement>('combobox')
    expect(box.value).toBe('USD')
    expect([...box.options].map((o) => o.value)).toEqual(expect.arrayContaining(['IQD', 'USD', 'EUR']))
    expect(box.options[0].value).toBe('IQD')
    fireEvent.change(box, { target: { value: 'IQD' } })
    fireEvent.change(screen.getByPlaceholderText(/design approval/i), { target: { value: 'Handover' } })
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5000' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Milestone' }).at(-1) as HTMLElement)
    expect(onCreateMilestone).toHaveBeenCalledWith('c1', expect.objectContaining({ currencyCode: 'IQD' }))
  })

  it('numbers a new milestone after the highest one, even when an earlier one was deleted', () => {
    const gap: Contract = { ...c1, milestones: [ms('m1', 'First', 1, 100, 'pending'), ms('m7', 'Seventh', 7, 100, 'pending')] }
    const onCreateMilestone = vi.fn()
    show({ contracts: [gap], onCreateMilestone })
    fireEvent.click(screen.getByRole('button', { name: '+ Add Milestone' }))
    fireEvent.change(screen.getByPlaceholderText(/design approval/i), { target: { value: 'Next' } })
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '10' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Milestone' }).at(-1) as HTMLElement)
    expect(onCreateMilestone).toHaveBeenCalledWith('c1', expect.objectContaining({ sequence: 8 }))
  })

  it('a milestone saved in a currency that is not in the list keeps it when edited', () => {
    const odd: Contract = { ...c1, milestones: [ms('m5', 'Odd currency', 1, 100, 'pending', 'JOD')] }
    show({ contracts: [odd] })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Odd currency' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    const box = screen.getByRole<HTMLSelectElement>('combobox')
    expect(box.value).toBe('JOD')
    expect([...box.options].map((o) => o.value)).toContain('JOD')
  })

  it('a milestone of an IQD contract starts on IQD', () => {
    show()
    fireEvent.click(within(picker()).getByRole('button', { name: /CT-2026-021/ }))
    fireEvent.click(screen.getByRole('button', { name: '+ Add Milestone' }))
    expect(screen.getByRole<HTMLSelectElement>('combobox').value).toBe('IQD')
  })

  it('editing a milestone keeps its own sequence, with no box for it either', () => {
    const onUpdateMilestone = vi.fn()
    show({ onUpdateMilestone })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Foundations complete' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.queryByText(/^sequence$/i)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(onUpdateMilestone).toHaveBeenCalledWith('m2', expect.objectContaining({ sequence: 2 }))
  })

  it('deletes a milestone only after the question is answered yes', () => {
    const onDeleteMilestone = vi.fn()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    show({ onDeleteMilestone })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Mobilisation' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDeleteMilestone).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Mobilisation' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDeleteMilestone).toHaveBeenCalledWith('m1')
  })

  it('draws no actions at all for someone who is not an administrator', () => {
    show({ isAdmin: false })
    expect(screen.queryByRole('button', { name: 'Reach' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^More actions for/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add Milestone|\+ Add/i })).not.toBeInTheDocument()
  })
})

describe('invoices', () => {
  const chips = () => screen.getByRole('group', { name: 'Filter by status' })

  it('draws a chip for each status with its count and filters on a tick', () => {
    show()
    goTo(/^Invoices/)
    expect(within(chips()).getByRole('button', { name: /^All 3/ })).toBeInTheDocument()
    expect(within(chips()).getByRole('button', { name: /^Paid 2/ })).toBeInTheDocument()
    expect(within(chips()).getByRole('button', { name: /^Overdue 1/ })).toBeInTheDocument()
    fireEvent.click(within(chips()).getByRole('button', { name: /^Overdue/ }))
    expect(screen.getByText('INV-0014')).toBeInTheDocument()
    expect(screen.queryByText('INV-0007')).not.toBeInTheDocument()
    fireEvent.click(within(chips()).getByRole('button', { name: /^All/ }))
    expect(screen.getByText('INV-0007')).toBeInTheDocument()
  })

  it('remembers the ticked statuses for the browser tab, per project and contract', () => {
    show()
    goTo(/^Invoices/)
    fireEvent.click(within(chips()).getByRole('button', { name: /^Paid/ }))
    expect(
      JSON.parse(window.sessionStorage.getItem('project-contract-inv:p-1:c1') ?? 'null'),
    ).toEqual(['paid'])
    expect(window.sessionStorage.getItem('project-contract-inv:p-1:c2')).toBeNull()
  })

  it('drops a remembered status that no invoice carries any more, instead of hiding everything', () => {
    window.sessionStorage.setItem('project-contract-inv:p-1:c1', JSON.stringify(['void']))
    show()
    goTo(/^Invoices/)
    expect(screen.getByText('INV-0007')).toBeInTheDocument()
    expect(screen.getByText('INV-0014')).toBeInTheDocument()
  })

  it('opens the invoice when its row is pressed', () => {
    show()
    goTo(/^Invoices/)
    fireEvent.click(screen.getByText('INV-0011'))
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/invoices/i2')
  })

  it('does not make the rows links for someone who may not open invoices', () => {
    show({ canOpenInvoices: false })
    goTo(/^Invoices/)
    fireEvent.click(screen.getByText('INV-0011'))
    expect(screen.queryByTestId('location')).not.toBeInTheDocument()
  })

  it('treats the right to open invoices as absent unless it is given', () => {
    show({ canOpenInvoices: undefined })
    goTo(/^Invoices/)
    fireEvent.click(screen.getByText('INV-0011'))
    expect(screen.queryByTestId('location')).not.toBeInTheDocument()
  })

  it('says there are no invoices for a contract that has none', () => {
    show()
    fireEvent.click(within(picker()).getByRole('button', { name: /CT-2026-021/ }))
    goTo(/^Invoices/)
    expect(screen.getByText(i18n.t('proj.detail.noInvoicesForThisContract'))).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('reads with no raw key and no unfilled placeholder', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
      fireEvent.click(within(screen.getByRole('navigation')).getAllByRole('button')[1])
      expect(container.textContent).not.toMatch(/proj\.detail\./)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

void must
