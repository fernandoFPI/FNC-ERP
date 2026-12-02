// The Cost Control tab in the shared project-tab frame (playbook #137): a header with the currency switch, the open section's one
// action and four figures; five sections as tabs and four under "More"; the commitments with status chips. Renders the real tab.
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import { CostControlTab } from '../ProjectDetail'

type TabProps = React.ComponentProps<typeof CostControlTab>
type Summary = NonNullable<TabProps['summary']>

const SUMMARY: Summary = {
  totalBudget: 120000,
  totalCommitted: 16000,
  totalActual: 52300,
  totalForecastEAC: 108000,
  totalRemaining: 51700,
  totalVariance: 12000,
  percentConsumed: 57,
  totalBilled: 65000,
  totalCertified: 40000,
  totalPaidByClient: 36000,
  totalRetentionHeld: 6500,
  outstandingReceivable: 4000,
  byCategory: [
    {
      category: 'labor',
      budgetAmount: 30000,
      committedAmount: 1000,
      actualAmount: 14200,
      forecastEAC: 30000,
      variance: 0,
    },
  ],
  currencyCode: 'USD',
  availableCurrencies: ['IQD', 'USD'],
}

const committed = (over: Record<string, unknown>) => ({
  id: 'c-0',
  costCodeId: null,
  costCodeName: null,
  commitmentType: 'purchase_order',
  referenceNumber: 'NY-PO-1',
  description: 'Cable trays',
  vendorName: 'Al Noor',
  committedAmount: 100,
  invoicedAmount: 0,
  paidAmount: 0,
  currencyCode: 'USD',
  commitmentDate: null,
  expectedInvoiceDate: null,
  status: 'open',
  notes: null,
  ...over,
})
const COMMITTED = [
  committed({
    id: 'c-1',
    referenceNumber: 'PO-USD-OPEN',
    description: 'Cable trays',
    committedAmount: 6200,
  }),
  committed({
    id: 'c-2',
    referenceNumber: 'PO-USD-CLOSED',
    description: 'LED panels',
    committedAmount: 9800,
    status: 'closed',
  }),
  committed({
    id: 'c-3',
    referenceNumber: 'PO-USD-GONE',
    description: 'Cancelled item',
    committedAmount: 5000,
    status: 'cancelled',
  }),
  committed({
    id: 'c-4',
    referenceNumber: 'PO-IQD-OPEN',
    description: 'Sand and gravel',
    committedAmount: 2400000,
    currencyCode: 'IQD',
  }),
  committed({
    id: 'c-5',
    referenceNumber: 'PO-IQD-GONE',
    description: 'Cancelled IQD item',
    committedAmount: 100,
    currencyCode: 'IQD',
    status: 'cancelled',
  }),
]
const ENTRIES = [
  { currencyCode: 'USD', budgetAmount: 120000, actualCosts: 52300 },
  { currencyCode: 'IQD', budgetAmount: null, actualCosts: 10131604 },
]
const SUBS = [
  {
    id: 's-1',
    costCodeId: null,
    subcontractNumber: 'SC-1',
    subcontractorName: 'Barzan Electric',
    description: null,
    scopeOfWork: null,
    contractValue: 18000,
    revisedValue: null,
    retentionPercentage: null,
    retentionReleased: null,
    certifiedAmount: 11000,
    paidAmount: 11000,
    currencyCode: 'USD',
    startDate: null,
    endDate: null,
    status: 'active',
  },
]
const LABOR = [
  {
    id: 'l-1',
    costCodeId: null,
    workDate: '2026-11-24',
    trade: 'Electrician',
    workerName: 'S. Ahmed',
    regularHours: 16,
    overtimeHours: 4,
    costPerHour: 20,
    totalCost: 520,
    notes: null,
  },
]
const CODES = [
  {
    id: 'cc-1',
    projectId: 'p-1',
    wbsId: null,
    analyticAccountId: null,
    code: '1010',
    name: 'Site labour',
    category: 'labor',
    budgetAmount: 30000,
    sequence: 0,
    committedAmount: 4200,
    actualAmount: 14200,
    forecastEAC: 0,
    remainingBudget: 11600,
    percentConsumed: 61,
    createdAt: '',
    updatedAt: '',
  },
]

function Harness(over: Partial<TabProps>) {
  const { theme } = useTheme()
  const noop = vi.fn()
  return (
    <CostControlTab
      projectId="p-1"
      th={theme as unknown as Record<string, string>}
      isEditable
      isAdmin
      costCodes={CODES}
      summary={SUMMARY}
      currencyEntries={ENTRIES}
      projectAnalyticAccountId={null}
      projectAnalyticAccountName={null}
      onCreateCostCode={noop}
      onUpdateCostCode={noop}
      onDeleteCostCode={noop}
      committedCosts={COMMITTED}
      subcontracts={SUBS}
      laborEntries={LABOR}
      equipmentLog={[]}
      cashFlow={[]}
      costForecast={[]}
      clientBillings={[]}
      onCreateCommitted={noop}
      onUpdateCommitted={noop}
      onDeleteCommitted={noop}
      onSyncPO={noop}
      onCreateSub={noop}
      onUpdateSub={noop}
      onDeleteSub={noop}
      onCreateLabor={noop}
      onUpdateLabor={noop}
      onDeleteLabor={noop}
      onCreateEquip={noop}
      onUpdateEquip={noop}
      onDeleteEquip={noop}
      onUpsertCash={noop}
      onUpsertForecast={noop}
      onCreateBilling={noop}
      onUpdateBilling={noop}
      onDeleteBilling={noop}
      {...over}
    />
  )
}

const renderTab = (over: Partial<TabProps> = {}) =>
  render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness {...over} />
      </ThemeProvider>
    </MemoryRouter>,
  )

const nav = () => screen.getByRole('navigation', { name: 'Cost control sections' })
const tab = (name: RegExp | string) => within(nav()).getByRole('button', { name })
const goTo = (name: RegExp | string) => {
  fireEvent.click(tab(name))
}
const goToMore = (item: RegExp | string) => {
  fireEvent.click(within(nav()).getByRole('button', { name: /^More/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}
const pickCurrency = (c: string) => {
  fireEvent.click(within(screen.getByTestId('cc-currency-switch')).getByRole('button', { name: c }))
}

beforeEach(() => {
  sessionStorage.clear()
})

describe('Cost Control tab: the header', () => {
  it('shows the four figures of the main currency from the cost summary', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Cost Control' })).toBeInTheDocument()
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('120,000.00')
    expect(screen.getByTestId('cc-kpi-committed')).toHaveTextContent('16,000.00')
    expect(screen.getByTestId('cc-kpi-actual')).toHaveTextContent('52,300.00')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('51,700.00')
  })

  it('keeps the six old Overview tiles out of the Overview: they live in the header', () => {
    renderTab()
    // the Overview keeps the forecast and the variance only
    expect(screen.getByText('Forecast (EAC)')).toBeInTheDocument()
    expect(screen.getByText('Variance')).toBeInTheDocument()
    expect(screen.queryByText('Total Budget')).not.toBeInTheDocument()
    expect(screen.queryByText('Budget Consumption')).not.toBeInTheDocument()
  })

  it('shows what is missing instead of forecast and variance when there is no budget', () => {
    renderTab({
      summary: { ...SUMMARY, totalBudget: 0 },
      costCodes: [],
    })
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('No budget set')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('Needs a budget')
    expect(screen.queryByText('Forecast (EAC)')).not.toBeInTheDocument()
    expect(screen.getByText(/No budget is set in USD/)).toBeInTheDocument()
  })

  it('draws no figures and the old empty message when there is no cost summary yet', () => {
    renderTab({ summary: null })
    expect(screen.queryByTestId('cc-totals')).not.toBeInTheDocument()
    expect(screen.getByText(/No cost data yet/)).toBeInTheDocument()
  })

  it('has the shared look: no plain row of buttons above the lists any more', () => {
    renderTab()
    expect(screen.queryByTestId('slot')).not.toBeInTheDocument()
    // five tabs and the More tab
    expect(within(nav()).getAllByRole('button')).toHaveLength(6)
  })
})

describe('Cost Control tab: the sections', () => {
  it('has Overview, Budget, Committed, Subcontracts and Client Billing as tabs, in that order, with counts', () => {
    renderTab()
    const names = within(nav())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names[0]).toBe('Overview')
    expect(names[1]).toMatch(/^Budget\s*\(1\)$/)
    expect(names[2]).toMatch(/^Committed\s*\(3\)$/)
    expect(names[3]).toMatch(/^Subcontracts\s*\(1\)$/)
    expect(names[4]).toBe('Client Billing')
    expect(names[5]).toMatch(/^More/)
  })

  it('keeps Labor, Equipment, Cash Flow and Forecast under More, and names the open one on the More tab', () => {
    renderTab()
    fireEvent.click(within(nav()).getByRole('button', { name: /^More/ }))
    for (const n of ['Labor', 'Equipment', 'Cash Flow', 'Forecast'])
      expect(screen.getByRole('menuitem', { name: new RegExp(`^${n}`) })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Labor/ }))
    expect(screen.getByText('Electrician')).toBeInTheDocument()
    const more = within(nav()).getByRole('button', { name: 'More sections' })
    expect(more).toHaveTextContent('Labor')
    expect(more).toHaveStyle({ fontWeight: '600' })
  })

  it('opens one section at a time', () => {
    renderTab()
    goTo(/^Subcontracts/)
    expect(screen.getByText('Barzan Electric')).toBeInTheDocument()
    expect(screen.queryByText('Cable trays')).not.toBeInTheDocument()
    goTo(/^Committed/)
    expect(screen.getByText('Cable trays')).toBeInTheDocument()
    expect(screen.queryByText('Barzan Electric')).not.toBeInTheDocument()
  })

  it('opens the edit dialog of a row, as before', () => {
    renderTab()
    goTo(/^Committed/)
    fireEvent.click(screen.getByText('Cable trays'))
    expect(screen.getByText(/^Edit /)).toBeInTheDocument()
  })
})

describe('Cost Control tab: the one action of the open section', () => {
  it('has none on the Overview and Client Billing is an Add', () => {
    renderTab()
    expect(screen.queryByTestId('cc-header-action')).not.toBeInTheDocument()
    goTo(/^Client Billing/)
    expect(within(screen.getByTestId('cc-header-action')).getByRole('button')).toHaveTextContent(
      '+ Add',
    )
  })

  it('is + Cost Code on the Budget section and opens the cost code dialog', () => {
    renderTab()
    goTo(/^Budget/)
    fireEvent.click(within(screen.getByTestId('cc-header-action')).getByRole('button'))
    expect(screen.getByText('Add Cost Code')).toBeInTheDocument()
  })

  it("is + Add on a list and opens that list's own form", () => {
    renderTab()
    goTo(/^Committed/)
    fireEvent.click(within(screen.getByTestId('cc-header-action')).getByRole('button'))
    expect(screen.getByText(/^Add /)).toBeInTheDocument()
    expect(screen.getByText(/Committed Amount/)).toBeInTheDocument()
  })

  it('has Sync POs beside it on Committed only, and calls the sync with the project', () => {
    const onSyncPO = vi.fn()
    renderTab({ onSyncPO })
    onSyncPO.mockClear() // the tab syncs once when it opens
    expect(screen.queryByTestId('cc-header-secondary')).not.toBeInTheDocument()
    goTo(/^Committed/)
    fireEvent.click(within(screen.getByTestId('cc-header-secondary')).getByRole('button'))
    expect(onSyncPO).toHaveBeenCalledWith({ projectId: 'p-1' })
    goTo(/^Subcontracts/)
    expect(screen.queryByTestId('cc-header-secondary')).not.toBeInTheDocument()
  })

  it('is not drawn for someone who may not edit cost control', () => {
    renderTab({ isEditable: false })
    goTo(/^Committed/)
    expect(screen.queryByTestId('cc-header-action')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cc-header-secondary')).not.toBeInTheDocument()
    goTo(/^Budget/)
    expect(screen.queryByTestId('cc-header-action')).not.toBeInTheDocument()
  })
})

describe('Cost Control tab: the budget slot', () => {
  it('draws the slot at the top of the Budget section and nowhere else', () => {
    renderTab({ budgetSlot: <div data-testid="slot">Other Currency Budgets card</div> })
    expect(screen.queryByTestId('slot')).not.toBeInTheDocument()
    goTo(/^Budget/)
    const slot = screen.getByTestId('slot')
    expect(slot.parentElement?.firstElementChild).toBe(slot)
    goTo(/^Committed/)
    expect(screen.queryByTestId('slot')).not.toBeInTheDocument()
  })

  it('draws nothing extra when there is no slot', () => {
    renderTab()
    goTo(/^Budget/)
    expect(screen.queryByTestId('slot')).not.toBeInTheDocument()
  })
})

describe('Cost Control tab: the commitments', () => {
  it('lists the commitments of the main currency with a chip per status that occurs', () => {
    renderTab()
    goTo(/^Committed/)
    expect(screen.getByText('PO-USD-OPEN')).toBeInTheDocument()
    expect(screen.getByText('PO-USD-CLOSED')).toBeInTheDocument()
    expect(screen.getByText('PO-USD-GONE')).toBeInTheDocument()
    expect(screen.queryByText('PO-IQD-OPEN')).not.toBeInTheDocument()
    const chips = screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'))
    const names = chips.map((b) => b.textContent.replace(/\s+/g, ' ').trim())
    expect(names.some((n) => /^All 3$/.test(n))).toBe(true)
    expect(names.some((n) => /^Open 1$/.test(n))).toBe(true)
    expect(names.some((n) => /^Closed 1$/.test(n))).toBe(true)
    expect(names.some((n) => /^Cancelled 1$/.test(n))).toBe(true)
  })

  it('shows only the ticked statuses, and keeps them for the browser tab', () => {
    const first = renderTab()
    goTo(/^Committed/)
    fireEvent.click(screen.getByRole('button', { name: /^Closed/ }))
    expect(screen.getByText('PO-USD-CLOSED')).toBeInTheDocument()
    expect(screen.queryByText('PO-USD-OPEN')).not.toBeInTheDocument()
    first.unmount()
    renderTab()
    goTo(/^Committed/)
    expect(screen.queryByText('PO-USD-OPEN')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Closed/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('drops a remembered status that no commitment carries any more', () => {
    sessionStorage.setItem('project-cc-committed:p-1:USD', JSON.stringify(['partial']))
    renderTab()
    goTo(/^Committed/)
    expect(screen.getByText('PO-USD-OPEN')).toBeInTheDocument()
    expect(screen.getByText('PO-USD-CLOSED')).toBeInTheDocument()
  })

  it('remembers the filter of each currency on its own', () => {
    renderTab()
    goTo(/^Committed/)
    fireEvent.click(screen.getByRole('button', { name: /^Open/ }))
    expect(screen.queryByText('PO-USD-CLOSED')).not.toBeInTheDocument()
    pickCurrency('IQD')
    // IQD was never filtered: its cancelled row shows although USD has Open ticked
    expect(screen.getByText('PO-IQD-OPEN')).toBeInTheDocument()
    expect(screen.getByText('PO-IQD-GONE')).toBeInTheDocument()
    pickCurrency('USD')
    expect(screen.getByText('PO-USD-OPEN')).toBeInTheDocument()
    expect(screen.queryByText('PO-USD-CLOSED')).not.toBeInTheDocument()
  })
})

describe('Cost Control tab: the currency switch', () => {
  it('is drawn when there is cost in more than one currency, on the main one to begin with', () => {
    renderTab()
    const group = screen.getByTestId('cc-currency-switch')
    expect(within(group).getByRole('button', { name: 'USD' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'IQD' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('takes the main currency from the cost summary, whatever it is', () => {
    renderTab({
      summary: {
        ...SUMMARY,
        currencyCode: 'IQD',
        totalBudget: 0,
        totalCommitted: 0,
        totalActual: 777,
      },
      currencyEntries: [{ currencyCode: 'USD', budgetAmount: 5, actualCosts: 52300 }],
    })
    const group = screen.getByTestId('cc-currency-switch')
    expect(within(group).getByRole('button', { name: 'IQD' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByTestId('cc-kpi-actual')).toHaveTextContent('777.00')
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['IQD', 'USD'])
  })

  it('is not drawn for a project with cost in one currency only', () => {
    renderTab({
      summary: { ...SUMMARY, availableCurrencies: ['USD'] },
      currencyEntries: [{ currencyCode: 'USD', budgetAmount: 120000, actualCosts: 52300 }],
    })
    expect(screen.queryByTestId('cc-currency-switch')).not.toBeInTheDocument()
  })

  it('shows the figures of another currency: its own budget, ledger cost and commitments', () => {
    renderTab({
      currencyEntries: [
        { currencyCode: 'USD', budgetAmount: 120000, actualCosts: 52300 },
        { currencyCode: 'IQD', budgetAmount: 20000000, actualCosts: 10131604 },
      ],
    })
    pickCurrency('IQD')
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('20,000,000.00')
    expect(screen.getByTestId('cc-kpi-committed')).toHaveTextContent('2,400,000.00')
    expect(screen.getByTestId('cc-kpi-actual')).toHaveTextContent('10,131,604.00')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent(
      (20000000 - 2400000 - 10131604).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    )
    expect(screen.getByRole('group', { name: 'Cost totals in IQD' })).toBeInTheDocument()
  })

  it('says there is no budget in a currency that has none, and does not borrow the main one', () => {
    renderTab()
    pickCurrency('IQD')
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('No budget set')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('Needs a budget')
    expect(screen.getByTestId('cc-kpi-actual')).not.toHaveTextContent('52,300')
  })

  it('shows only the commitments of that currency', () => {
    renderTab()
    pickCurrency('IQD')
    goTo(/^Committed/)
    expect(screen.getByText('PO-IQD-OPEN')).toBeInTheDocument()
    expect(screen.queryByText('PO-USD-OPEN')).not.toBeInTheDocument()
    // the amounts are labelled with the chosen currency, not the main one
    expect(screen.getByText('IQD 2.40M')).toBeInTheDocument()
    pickCurrency('USD')
    expect(screen.getByText('USD 6.2K')).toBeInTheDocument()
  })

  it('says what is recorded in the main currency only, instead of drawing it under the wrong label', () => {
    renderTab()
    pickCurrency('IQD')
    // the Overview
    expect(screen.getByTestId('cc-main-only-note')).toHaveTextContent(
      'Costs by category, forecast and client billing: recorded in USD only. Switch to USD to see it.',
    )
    expect(screen.queryByText('Forecast (EAC)')).not.toBeInTheDocument()
    // a list
    goTo(/^Subcontracts/)
    expect(screen.getByTestId('cc-main-only-note')).toHaveTextContent(
      'Subcontracts: recorded in USD only',
    )
    expect(screen.queryByText('Barzan Electric')).not.toBeInTheDocument()
    goToMore(/^Labor/)
    expect(screen.getByTestId('cc-main-only-note')).toHaveTextContent('Labor: recorded in USD only')
    expect(screen.queryByText('Electrician')).not.toBeInTheDocument()
  })

  it('keeps the budget slot on the Budget section of another currency, with a note instead of the cost codes', () => {
    renderTab({ budgetSlot: <div data-testid="slot">card</div> })
    pickCurrency('IQD')
    goTo(/^Budget/)
    expect(screen.getByTestId('slot')).toBeInTheDocument()
    expect(screen.getByTestId('cc-main-only-note')).toHaveTextContent(
      'Cost codes and their budgets',
    )
    expect(screen.queryByText('Site labour')).not.toBeInTheDocument()
  })

  it('offers no action in another currency, because a new row would be filed under the main one', () => {
    renderTab()
    goTo(/^Committed/)
    expect(screen.getByTestId('cc-header-action')).toBeInTheDocument()
    pickCurrency('IQD')
    expect(screen.queryByTestId('cc-header-action')).not.toBeInTheDocument()
  })

  it('counts only what exists in that currency on the tabs', () => {
    renderTab()
    pickCurrency('IQD')
    const names = within(nav())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names[1]).toBe('Budget')
    expect(names[2]).toMatch(/^Committed\s*\(2\)$/)
    expect(names[3]).toBe('Subcontracts')
  })

  it('goes back to the main currency when the chosen one is no longer on offer', () => {
    const view = renderTab()
    pickCurrency('IQD')
    view.rerender(
      <MemoryRouter>
        <ThemeProvider>
          <Harness
            summary={{ ...SUMMARY, availableCurrencies: ['USD'] }}
            currencyEntries={[{ currencyCode: 'USD', budgetAmount: 120000, actualCosts: 52300 }]}
          />
        </ThemeProvider>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('cc-kpi-actual')).toHaveTextContent('52,300.00')
    expect(screen.queryByTestId('cc-currency-switch')).not.toBeInTheDocument()
  })
})

describe('Cost Control tab in Arabic', () => {
  it('has no raw key on screen, on the Overview or after switching currency', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = renderTab()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      pickCurrency('IQD')
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

// The page itself (a 36k-line file with no harness): pin how it hands the data to the tab.
describe('the project page hands the cost data to the Cost Control tab', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')

  it("uses the Other Currency Budgets card once, as the tab's budget slot, and no longer as a top slot", () => {
    expect(source.match(/<OtherCurrencyBudgets/g)).toHaveLength(1)
    expect(/<CostControlTab[\s\S]*?budgetSlot=\{\s*<OtherCurrencyBudgets/.test(source)).toBe(true)
    expect(source.includes('topSlot')).toBe(false)
    expect(source.includes("t('proj.detail.otherCurrencyBudgets')")).toBe(false)
  })

  it('keeps the same administrator rule as before, not the Cost Control edit right', () => {
    expect(/<OtherCurrencyBudgets\s+isAdmin=\{isAdmin\}/.test(source)).toBe(true)
  })

  it("gives the tab the header's per-currency cost summary for the currencies other than the main one", () => {
    expect(/<CostControlTab[\s\S]*?currencyEntries=\{costSummaryArr\}/.test(source)).toBe(true)
  })
})
