import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

// ── Apollo mock ──────────────────────────────────────────────────────────────
const mockUseQuery = vi.fn()
const mockUseMutation = vi.fn()

vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (...args: unknown[]): unknown => mockUseMutation(...args),
    useSubscription: vi.fn().mockReturnValue({ data: undefined, loading: false }),
    gql: actual.gql,
  }
})

vi.mock('../../../store/toastStore', () => ({
  useToastStore: () => vi.fn(),
}))

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => mockNavigate }
})

function wrap(ui: React.ReactNode, initialPath = '/') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <ThemeProvider>{ui}</ThemeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUseMutation.mockReturnValue([vi.fn().mockResolvedValue({}), { loading: false }])
  mockUseQuery.mockReturnValue({ data: undefined, loading: false, refetch: vi.fn() })
})

// ── StockBalancesPage ────────────────────────────────────────────────────────
describe('StockBalancesPage', () => {
  const snapshotRows = [
    {
      product_id: 'p1',
      sku: 'INK-001',
      product_name: 'Black Ink',
      category: 'Ink',
      location_id: 'loc1',
      location_name: 'Main Warehouse',
      location_type: 'warehouse',
      qty_on_hand: '100',
      qty_reserved: '10',
      available: '90',
      average_cost: '5000',
      total_value: '500000',
      currency_code: 'IQD',
      is_low_stock: false,
    },
    {
      product_id: 'p2',
      sku: 'PAP-001',
      product_name: 'A4 Paper',
      category: 'Paper',
      location_id: 'loc1',
      location_name: 'Main Warehouse',
      location_type: 'warehouse',
      qty_on_hand: '5',
      qty_reserved: '0',
      available: '5',
      average_cost: '2000',
      total_value: '10000',
      currency_code: 'IQD',
      is_low_stock: true,
    },
  ]

  beforeEach(() => {
    mockUseQuery.mockReturnValue({
      data: {
        stockBalanceSnapshot: {
          totals: [{ currency_code: 'IQD', total_value: '510000', row_count: 2 }],
          rows: snapshotRows,
        },
      },
      loading: false,
      refetch: vi.fn(),
    })
  })

  it('renders product SKUs and names', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    expect(screen.getByText('INK-001')).toBeInTheDocument()
    expect(screen.getByText('PAP-001')).toBeInTheDocument()
  })

  it('shows Total Inventory Value KPI card', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    expect(screen.getByText(/total inventory value/i)).toBeInTheDocument()
  })

  it('renders location names', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    expect(screen.getAllByText('Main Warehouse').length).toBeGreaterThan(0)
  })

  it('renders qty_on_hand values', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    // Multiple numeric cells; verify at least one cell with "100" exists
    expect(screen.getAllByText('100').length).toBeGreaterThan(0)
  })

  it('shows Low Stock Alerts KPI card', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    expect(screen.getByText(/low stock alerts/i)).toBeInTheDocument()
  })

  it('filters rows by search text', async () => {
    const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
    wrap(<StockBalancesPage />)
    const inputs = screen.getAllByRole('textbox')
    if (inputs.length > 0) {
      fireEvent.change(inputs[0], { target: { value: 'ink' } })
      await waitFor(() => {
        expect(screen.getByText('INK-001')).toBeInTheDocument()
      })
    }
  })

  // Playbook #67: the page labelled every row IQD and added every row into one total labelled IQD,
  // although a location's last cost has its own currency and nothing here is ever converted.
  describe('currencies', () => {
    const usdRow = {
      ...snapshotRows[0],
      product_id: 'p3',
      sku: 'STEEL-018',
      product_name: 'Steel pipe',
      qty_on_hand: '5',
      average_cost: '35',
      total_value: '175',
      currency_code: 'USD',
    }
    const mixed = [
      { currency_code: 'IQD', total_value: '510000', row_count: 2 },
      { currency_code: 'USD', total_value: '175', row_count: 1 },
    ]

    function show(totals: typeof mixed, rows: unknown[]) {
      mockUseQuery.mockReturnValue({
        data: { stockBalanceSnapshot: { totals, rows } },
        loading: false,
        refetch: vi.fn(),
      })
    }
    const rowOf = (sku: string): HTMLElement => {
      const el = screen.getByText(sku).closest<HTMLElement>('tr')
      if (!el) throw new Error(`no table row for ${sku}`)
      return el
    }
    // Each value card is the box holding its title, its number and its currency.
    const valueCards = (): HTMLElement[] =>
      screen.getAllByText(/total inventory value/i).map((title) => {
        if (!title.parentElement) throw new Error('card has no container')
        return title.parentElement
      })

    it('shows each row in the currency of its own cost, not IQD for every row', async () => {
      show(mixed, [...snapshotRows, usdRow])
      const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
      wrap(<StockBalancesPage />)

      // Last cost and total value of the USD row are USD.
      expect(rowOf('STEEL-018')).toHaveTextContent(/35\s*USD/)
      expect(rowOf('STEEL-018')).toHaveTextContent(/175\s*USD/)
      expect(rowOf('STEEL-018')).not.toHaveTextContent('IQD')
      // And the IQD row stays IQD.
      expect(rowOf('INK-001')).toHaveTextContent(/5,000\s*IQD/)
      expect(rowOf('INK-001')).toHaveTextContent(/500,000\s*IQD/)
      expect(rowOf('INK-001')).not.toHaveTextContent('USD')
    })

    it('shows one Total Inventory Value card per currency and never one summed number', async () => {
      show(mixed, [...snapshotRows, usdRow])
      const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
      wrap(<StockBalancesPage />)

      const cards = valueCards()
      expect(cards).toHaveLength(2)
      expect(cards[0]).toHaveTextContent('510,000')
      expect(cards[0]).toHaveTextContent('IQD')
      expect(cards[0]).not.toHaveTextContent('USD')
      expect(cards[1]).toHaveTextContent('175')
      expect(cards[1]).toHaveTextContent('USD')
      expect(cards[1]).not.toHaveTextContent('IQD')
      // 510,000 IQD and 175 USD are never added into 510,175.
      expect(screen.queryByText('510,175')).not.toBeInTheDocument()
    })

    it('shows a single card for a company that holds one currency', async () => {
      show([mixed[1]], [usdRow])
      const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
      wrap(<StockBalancesPage />)
      expect(valueCards()).toHaveLength(1)
      expect(valueCards()[0]).toHaveTextContent('175')
    })

    it('shows 0 with no currency when nothing is in stock', async () => {
      show([], [])
      const StockBalancesPage = (await import('../balances/StockBalancesPage')).default
      wrap(<StockBalancesPage />)
      const cards = valueCards()
      expect(cards).toHaveLength(1)
      expect(within(cards[0]).getByText('0')).toBeInTheDocument()
      expect(cards[0]).not.toHaveTextContent('IQD')
      expect(cards[0]).not.toHaveTextContent('USD')
    })
  })
})

// ── TransferForm ─────────────────────────────────────────────────────────────
describe('TransferForm', () => {
  const locations = [
    { id: 'loc1', name: 'Main Warehouse', code: 'WH-001', type: 'warehouse', is_active: true },
    { id: 'loc2', name: 'Site A', code: 'SITE-A', type: 'site', is_active: true },
  ]
  const products = [
    {
      id: 'p1',
      sku: 'INK-001',
      name: 'Black Ink',
      uom: 'litre',
      is_active: true,
      qty_on_hand: '100',
    },
  ]

  beforeEach(() => {
    mockUseQuery.mockImplementation((query) => {
      const q = String(query)
      if (q.includes('StockLocations') || q.includes('stockLocations')) {
        return { data: { stockLocations: locations }, loading: false }
      }
      return { data: { products }, loading: false }
    })
  })

  it('renders From Location and To Location selects', async () => {
    const TransferForm = (await import('../moves/TransferForm')).default
    wrap(<TransferForm />)
    expect(screen.getByText(/from location/i)).toBeInTheDocument()
    expect(screen.getByText(/to location/i)).toBeInTheDocument()
  })

  it('renders Add Line button', async () => {
    const TransferForm = (await import('../moves/TransferForm')).default
    wrap(<TransferForm />)
    expect(screen.getByRole('button', { name: /\+ add line/i })).toBeInTheDocument()
  })

  it('adds a transfer line on Add Line click', async () => {
    const TransferForm = (await import('../moves/TransferForm')).default
    wrap(<TransferForm />)
    const removeButtons = screen.getAllByText('×')
    const countBefore = removeButtons.length
    fireEvent.click(screen.getByRole('button', { name: /\+ add line/i }))
    await waitFor(() => {
      const removeButtonsAfter = screen.getAllByText('×')
      expect(removeButtonsAfter.length).toBeGreaterThan(countBefore)
    })
  })

  it('shows Transfer Date and Reference fields', async () => {
    const TransferForm = (await import('../moves/TransferForm')).default
    wrap(<TransferForm />)
    expect(screen.getByText(/transfer date/i)).toBeInTheDocument()
    expect(screen.getByText(/reference/i)).toBeInTheDocument()
  })

  it('shows Create Transfer submit button', async () => {
    const TransferForm = (await import('../moves/TransferForm')).default
    wrap(<TransferForm />)
    expect(screen.getByRole('button', { name: /create transfer/i })).toBeInTheDocument()
  })
})

// ── LotsPage ─────────────────────────────────────────────────────────────────
describe('LotsPage', () => {
  const lots = [
    {
      id: 'lot1',
      lot_number: 'LOT-2026-001',
      product_id: 'p1',
      product_name: 'Black Ink',
      // far in the future on purpose: the page calls anything within 30 days of today "expiring", so a near date
      // turns the "OK" badge into "Expiring" as the calendar moves (this fixture was '2027-01-01' and failed on 2026-12-02)
      expiry_date: '2099-01-01',
      created_at: '2026-01-15T10:00:00Z',
      current_qty: '50',
      current_location_name: 'Main Warehouse',
    },
    {
      id: 'lot2',
      lot_number: 'LOT-2026-002',
      product_id: 'p2',
      product_name: 'A4 Paper',
      expiry_date: '2026-05-01',
      created_at: '2026-02-01T10:00:00Z',
      current_qty: '200',
      current_location_name: 'Site A',
    },
  ]

  beforeEach(() => {
    mockUseQuery.mockReturnValue({ data: { stockLots: lots }, loading: false, refetch: vi.fn() })
  })

  it('renders lot numbers', async () => {
    const LotsPage = (await import('../lots/LotsPage')).default
    wrap(<LotsPage />)
    expect(screen.getByText('LOT-2026-001')).toBeInTheDocument()
    expect(screen.getByText('LOT-2026-002')).toBeInTheDocument()
  })

  it('renders product names', async () => {
    const LotsPage = (await import('../lots/LotsPage')).default
    wrap(<LotsPage />)
    expect(screen.getByText('Black Ink')).toBeInTheDocument()
    expect(screen.getByText('A4 Paper')).toBeInTheDocument()
  })

  it('shows expiry status badges', async () => {
    const LotsPage = (await import('../lots/LotsPage')).default
    wrap(<LotsPage />)
    // LOT-2026-002 has past expiry date, should show Expired badge (may appear multiple times)
    expect(screen.getAllByText('Expired').length).toBeGreaterThan(0)
    expect(screen.getAllByText('OK').length).toBeGreaterThan(0)
  })

  it('navigates to lot detail on row click', async () => {
    const LotsPage = (await import('../lots/LotsPage')).default
    wrap(<LotsPage />)
    const lotRow = screen.getByText('LOT-2026-001').closest('tr')
    if (!lotRow) throw new Error('Expected a <tr> ancestor for LOT-2026-001')
    fireEvent.click(lotRow)
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/lots/lot1')
  })

  it('renders the FilterBar with result count', async () => {
    const LotsPage = (await import('../lots/LotsPage')).default
    wrap(<LotsPage />)
    // FilterBar shows "2 results" for the 2 lots
    expect(screen.getByText(/results?/i)).toBeInTheDocument()
  })
})

// ── LotTraceability ───────────────────────────────────────────────────────────
describe('LotTraceability', () => {
  const lotDetail = {
    id: 'lot1',
    lot_number: 'LOT-2026-001',
    product_id: 'p1',
    product_name: 'Black Ink',
    sku: 'INK-001',
    expiry_date: '2027-01-01',
    created_at: '2026-01-15T10:00:00Z',
    current_qty: '50',
    current_location_name: 'Main Warehouse',
    moves: [
      {
        id: 'm1',
        move_date: '2026-01-15T10:00:00Z',
        direction: 'in',
        from_location_name: null,
        to_location_name: 'Main Warehouse',
        qty: '100',
        source_type: 'po_receipt',
        reference: 'PO-001',
        moved_by_email: 'user@fnc.com',
      },
      {
        id: 'm2',
        move_date: '2026-03-01T10:00:00Z',
        direction: 'out',
        from_location_name: 'Main Warehouse',
        to_location_name: 'Site A',
        qty: '50',
        source_type: 'manual',
        reference: null,
        moved_by_email: 'manager@fnc.com',
      },
    ],
  }

  beforeEach(() => {
    mockUseQuery.mockReturnValue({ data: { stockLot: lotDetail }, loading: false })
  })

  it('shows lot number in the header', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText('LOT-2026-001')).toBeInTheDocument()
  })

  it('shows product name in the subtitle', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText(/black ink/i)).toBeInTheDocument()
  })

  it('shows current qty at top', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText('50')).toBeInTheDocument()
    expect(screen.getByText(/current qty/i)).toBeInTheDocument()
  })

  it('shows current location', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText('Main Warehouse')).toBeInTheDocument()
  })

  it('renders movement history timeline with both moves', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText(/movement history/i)).toBeInTheDocument()
    expect(screen.getByText(/2 moves/i)).toBeInTheDocument()
  })

  it('renders in/out direction labels in timeline', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText(/↓ in/i)).toBeInTheDocument()
    expect(screen.getByText(/↑ out/i)).toBeInTheDocument()
  })

  it('shows expiry date section when expiry is set', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    expect(screen.getByText(/expiry date/i)).toBeInTheDocument()
    expect(screen.getByText('2027-01-01')).toBeInTheDocument()
  })

  it('navigates back to lots list', async () => {
    const LotTraceability = (await import('../lots/LotTraceability')).default
    wrap(<LotTraceability />, '/inventory/lots/lot1')
    fireEvent.click(screen.getByText(/lots/i))
    expect(mockNavigate).toHaveBeenCalledWith('/inventory/lots')
  })
})

// ── MaterialReturnsPage ──────────────────────────────────────────────────────
describe('MaterialReturnsPage', () => {
  const purchaseOrders = [
    { id: 'po1', po_number: 'PO-2026-0001', vendor_name: 'Acme Supplies', projectCode: 'PRJ-001', projectName: 'Test Project' },
  ]
  const returnableIssueLines = [
    {
      issueLineId: 'il1',
      issueId: 'i1',
      issueNumber: 'SO-2026-0001',
      issueDate: '2026-01-10',
      poId: 'po1',
      poNumber: 'PO-2026-0001',
      productId: 'p1',
      productName: 'Black Ink',
      sku: 'INK-001',
      uom: 'litre',
      qtyIssued: 10,
      qtyReturnedSoFar: 2,
      qtyReturnable: 8,
      unitCost: 15,
      fromLocationId: 'loc1',
      fromLocationName: 'Site A',
    },
  ]
  const returnableDirectLines = [
    {
      poLineId: 'pl1',
      poId: 'po1',
      poNumber: 'PO-2026-0001',
      productId: 'p2',
      productName: 'Steel Rod',
      sku: 'STL-001',
      uom: 'unit',
      qtyReceived: 20,
      qtyReturnedSoFar: 0,
      qtyVendorReturned: 0,
      qtyReturnable: 20,
      unitCost: 12,
    },
  ]
  const locations = [
    { id: 'loc1', name: 'Main Warehouse', code: 'WH-001', type: 'warehouse', is_active: true },
    { id: 'loc2', name: 'Virtual Consumption', code: null, type: 'virtual_out', is_active: true },
  ]
  const projects = [{ id: 'proj1', code: 'PRJ-001', name: 'Test Project' }]
  const products = [{ id: 'p1', sku: 'INK-001', name: 'Black Ink', name_ar: 'حبر أسود' }]
  const returns = [
    {
      id: 'r1',
      returnNumber: 'MRET-2026-0001',
      returnDate: '2026-01-15',
      poId: 'po1',
      poNumber: 'PO-2026-0001',
      projectId: 'proj1',
      projectCode: 'PRJ-001',
      projectName: 'Test Project',
      notes: null,
      createdByName: 'Jane Doe',
      createdAt: '2026-01-15T10:00:00Z',
      lines: [
        {
          id: 'rl1',
          issueLineId: 'il1',
          poLineId: null,
          productId: 'p1',
          productName: 'Black Ink',
          sku: 'INK-001',
          toLocationId: 'loc1',
          toLocationName: 'Main Warehouse',
          qtyReturned: 2,
          unitCost: 15,
          totalCost: 30,
        },
      ],
    },
  ]

  beforeEach(() => {
    // String(query) on a gql DocumentNode is just "[object Object]" — the
    // operation name lives on the AST itself, not the stringified form.
    mockUseQuery.mockImplementation((query: { definitions?: { kind?: string; name?: { value?: string } }[] }) => {
      // definitions[0] isn't reliably the operation — gql fragment
      // composition (queries built from `${SomeFieldsFragment}`) can put
      // FragmentDefinition nodes before the OperationDefinition in the
      // array, so find it by kind instead of assuming position 0.
      const opDef = query.definitions?.find((d) => d.kind === 'OperationDefinition')
      const opName = opDef?.name?.value ?? ''
      if (opName === 'MaterialReturns')
        return { data: { materialReturns: returns }, loading: false, refetch: vi.fn() }
      if (opName === 'ReturnableMaterialIssueLines')
        return { data: { returnableMaterialIssueLines: returnableIssueLines }, loading: false }
      if (opName === 'ReturnableDirectDeliveryLines')
        return { data: { returnableDirectDeliveryLines: returnableDirectLines }, loading: false }
      if (opName === 'PurchaseOrders') return { data: { purchaseOrders }, loading: false }
      if (opName === 'StockLocations') return { data: { stockLocations: locations }, loading: false }
      if (opName === 'Projects') return { data: { projects: { data: projects } }, loading: false }
      if (opName === 'Products') return { data: { products }, loading: false }
      return { data: undefined, loading: false }
    })
  })

  it('renders the page header and existing returns', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    expect(screen.getByText('Material Returns')).toBeInTheDocument()
    expect(screen.getByText('MRET-2026-0001')).toBeInTheDocument()
  })

  it('shows Project and Item filters alongside Purchase Order', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    expect(screen.getByText('Purchase Order')).toBeInTheDocument()
    expect(screen.getByText('Project')).toBeInTheDocument()
    expect(screen.getByText('Item')).toBeInTheDocument()
    // SearchableSelect renders its placeholder as plain text inside the
    // closed trigger, not an <input placeholder> attribute.
    expect(screen.getByText('All Purchase Orders')).toBeInTheDocument()
    expect(screen.getByText('All Projects')).toBeInTheDocument()
    expect(screen.getByText('All Items')).toBeInTheDocument()
  })

  it('passes the picked project and item through to the MaterialReturns query variables', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)

    const findLatestVariables = () => {
      const calls = (mockUseQuery.mock.calls as unknown[][]).filter(
        (c) =>
          (c[0] as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
            (d) => d.kind === 'OperationDefinition',
          )?.name?.value === 'MaterialReturns',
      )
      return (calls[calls.length - 1]?.[1] as { variables?: Record<string, unknown> })?.variables
    }
    expect(findLatestVariables()).toEqual({ poId: undefined, projectId: undefined, productId: undefined })

    fireEvent.click(screen.getByText('All Projects'))
    fireEvent.mouseDown(screen.getByText('Test Project'))
    expect(findLatestVariables()).toMatchObject({ projectId: 'proj1' })

    fireEvent.click(screen.getByText('All Items'))
    fireEvent.mouseDown(screen.getByText('Black Ink'))
    expect(findLatestVariables()).toMatchObject({ projectId: 'proj1', productId: 'p1' })
  })

  it('opens the New Material Return modal and lists returnable items after picking a purchase order', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    fireEvent.click(screen.getByRole('button', { name: /\+ new material return/i }))
    expect(screen.getByText(/pick a purchase order, or search by item/i)).toBeInTheDocument()
  })

  it('New Material Return modal: searching by item alone shows returnable lines across POs without picking one', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    fireEvent.click(screen.getByRole('button', { name: /\+ new material return/i }))

    fireEvent.click(screen.getByText('Any item…'))
    fireEvent.mouseDown(screen.getByText('Black Ink'))

    // No PO was picked, yet the returnable lines still render, each
    // carrying its own PO badge since results can span multiple POs.
    expect(screen.getByText('Returnable Items')).toBeInTheDocument()
    expect(screen.getAllByText('Black Ink').length).toBeGreaterThan(0)
    expect(screen.getByText('Steel Rod')).toBeInTheDocument()
    expect(screen.getAllByText('PO-2026-0001').length).toBeGreaterThan(0)
  })

  it('New Material Return modal: narrows the Purchase Order picker by project and item', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    fireEvent.click(screen.getByRole('button', { name: /\+ new material return/i }))

    expect(screen.getByText('Narrow by project (optional)')).toBeInTheDocument()
    expect(screen.getByText('Narrow by item (optional)')).toBeInTheDocument()

    const findLatestPOVariables = () => {
      const calls = (mockUseQuery.mock.calls as unknown[][]).filter(
        (c) =>
          (c[0] as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
            (d) => d.kind === 'OperationDefinition',
          )?.name?.value === 'PurchaseOrders',
      )
      return (calls[calls.length - 1]?.[1] as { variables?: Record<string, unknown> })?.variables
    }

    fireEvent.click(screen.getByText('Any project…'))
    fireEvent.mouseDown(screen.getByText('Test Project'))
    expect(findLatestPOVariables()).toMatchObject({ projectId: 'proj1' })

    fireEvent.click(screen.getByText('Any item…'))
    expect(screen.getByText('حبر أسود')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('Black Ink'))
    expect(findLatestPOVariables()).toMatchObject({ projectId: 'proj1', productId: 'p1' })
  })

  it('groups pending lines by resolved PO and submits one createMaterialReturn call per PO when an item search spans two POs', async () => {
    const createReturnMock = vi.fn().mockResolvedValue({})
    mockUseMutation.mockReturnValue([createReturnMock, { loading: false }])

    const secondPoIssueLine = {
      issueLineId: 'il2',
      issueId: 'i2',
      issueNumber: 'SO-2026-0002',
      issueDate: '2026-01-11',
      poId: 'po2',
      poNumber: 'PO-2026-0002',
      productId: 'p1',
      productName: 'Black Ink',
      sku: 'INK-001',
      uom: 'litre',
      qtyIssued: 5,
      qtyReturnedSoFar: 0,
      qtyReturnable: 5,
      unitCost: 15,
      fromLocationId: 'loc1',
      fromLocationName: 'Site B',
    }
    mockUseQuery.mockImplementation((query: { definitions?: { kind?: string; name?: { value?: string } }[] }) => {
      // definitions[0] isn't reliably the operation — gql fragment
      // composition (queries built from `${SomeFieldsFragment}`) can put
      // FragmentDefinition nodes before the OperationDefinition in the
      // array, so find it by kind instead of assuming position 0.
      const opDef = query.definitions?.find((d) => d.kind === 'OperationDefinition')
      const opName = opDef?.name?.value ?? ''
      if (opName === 'MaterialReturns')
        return { data: { materialReturns: returns }, loading: false, refetch: vi.fn() }
      if (opName === 'ReturnableMaterialIssueLines')
        return { data: { returnableMaterialIssueLines: [...returnableIssueLines, secondPoIssueLine] }, loading: false }
      if (opName === 'ReturnableDirectDeliveryLines')
        return { data: { returnableDirectDeliveryLines: [] }, loading: false }
      if (opName === 'PurchaseOrders') return { data: { purchaseOrders }, loading: false }
      if (opName === 'StockLocations') return { data: { stockLocations: locations }, loading: false }
      if (opName === 'Projects') return { data: { projects: { data: projects } }, loading: false }
      if (opName === 'Products') return { data: { products }, loading: false }
      return { data: undefined, loading: false }
    })

    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    fireEvent.click(screen.getByRole('button', { name: /\+ new material return/i }))
    fireEvent.click(screen.getByText('Any item…'))
    fireEvent.mouseDown(screen.getByText('Black Ink'))

    const qtyInputs = document.body.querySelectorAll('input[type="number"]')
    expect(qtyInputs.length).toBe(2)
    fireEvent.change(qtyInputs[0], { target: { value: '2' } })
    fireEvent.change(qtyInputs[1], { target: { value: '1' } })

    function lastMainWarehouseOption(): HTMLElement {
      const opts = screen.getAllByText('Main Warehouse')
      const last = opts.at(-1)
      if (!last) throw new Error('Expected at least one "Main Warehouse" option')
      return last
    }

    fireEvent.click(screen.getAllByText('Return to…')[0])
    fireEvent.mouseDown(lastMainWarehouseOption())
    fireEvent.click(screen.getByText('Return to…'))
    fireEvent.mouseDown(lastMainWarehouseOption())

    const createButton = screen.getByRole('button', { name: /create return/i })
    expect(createButton).not.toBeDisabled()
    fireEvent.click(createButton)

    await waitFor(() => { expect(createReturnMock).toHaveBeenCalledTimes(2); })
    const returnCalls = createReturnMock.mock.calls as unknown[][]
    const poIdsSubmitted = returnCalls.map((c) => (c[0] as { variables: { input: { poId: string } } }).variables.input.poId)
    expect(poIdsSubmitted.sort()).toEqual(['po1', 'po2'])
    const call1 = returnCalls.find((c) => (c[0] as { variables: { input: { poId: string } } }).variables.input.poId === 'po1')
    const call2 = returnCalls.find((c) => (c[0] as { variables: { input: { poId: string } } }).variables.input.poId === 'po2')
    expect((call1?.[0] as { variables: { input: { lines: { issueLineId: string }[] } } }).variables.input.lines).toEqual([
      { issueLineId: 'il1', toLocationId: 'loc1', qtyReturned: 2 },
    ])
    expect((call2?.[0] as { variables: { input: { lines: { issueLineId: string }[] } } }).variables.input.lines).toEqual([
      { issueLineId: 'il2', toLocationId: 'loc1', qtyReturned: 1 },
    ])
  })

  // A Store Out for a stock-covered requisition line has no PO (since the requisition split), so
  // the dialog used to say "nothing outstanding on any purchase order" for it. It is now offered
  // with its requisition number and returned against the requisition, not a PO.
  it('offers a requisition Store Out and submits it with requisitionId (never poId), one return per parent', async () => {
    const createReturnMock = vi.fn().mockResolvedValue({})
    mockUseMutation.mockReturnValue([createReturnMock, { loading: false }])

    const requisitionIssueLine = {
      issueLineId: 'il3',
      issueId: 'i3',
      issueNumber: 'SO-00014',
      issueDate: '2026-10-27',
      poId: null,
      poNumber: null,
      requisitionId: 'req1',
      requisitionNumber: 'REQ-2026-0052',
      productId: 'p1',
      productName: 'Black Ink',
      sku: 'INK-001',
      uom: 'unit',
      qtyIssued: 4,
      qtyReturnedSoFar: 0,
      qtyReturnable: 4,
      unitCost: 5.5,
      fromLocationId: 'loc2',
      fromLocationName: 'Virtual Consumption',
    }
    mockUseQuery.mockImplementation((query: { definitions?: { kind?: string; name?: { value?: string } }[] }) => {
      const opName = query.definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? ''
      if (opName === 'MaterialReturns')
        return { data: { materialReturns: returns }, loading: false, refetch: vi.fn() }
      if (opName === 'ReturnableMaterialIssueLines')
        return { data: { returnableMaterialIssueLines: [...returnableIssueLines, requisitionIssueLine] }, loading: false }
      if (opName === 'ReturnableDirectDeliveryLines')
        return { data: { returnableDirectDeliveryLines: [] }, loading: false }
      if (opName === 'PurchaseOrders') return { data: { purchaseOrders }, loading: false }
      if (opName === 'StockLocations') return { data: { stockLocations: locations }, loading: false }
      if (opName === 'Projects') return { data: { projects: { data: projects } }, loading: false }
      if (opName === 'Products') return { data: { products }, loading: false }
      return { data: undefined, loading: false }
    })

    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    fireEvent.click(screen.getByRole('button', { name: /\+ new material return/i }))
    fireEvent.click(screen.getByText('Any item…'))
    fireEvent.mouseDown(screen.getByText('Black Ink'))

    // Its parent shows as a badge, like a PO's number does.
    expect(screen.getByText('REQ-2026-0052')).toBeInTheDocument()

    const qtyInputs = document.body.querySelectorAll('input[type="number"]')
    expect(qtyInputs.length).toBe(2)
    fireEvent.change(qtyInputs[0], { target: { value: '2' } })
    fireEvent.change(qtyInputs[1], { target: { value: '4' } })

    const pickMainWarehouse = () => {
      const opts = screen.getAllByText('Main Warehouse')
      const last = opts.at(-1)
      if (!last) throw new Error('Expected at least one "Main Warehouse" option')
      fireEvent.mouseDown(last)
    }
    fireEvent.click(screen.getAllByText('Return to…')[0])
    pickMainWarehouse()
    fireEvent.click(screen.getByText('Return to…'))
    pickMainWarehouse()

    fireEvent.click(screen.getByRole('button', { name: /create return/i }))

    await waitFor(() => { expect(createReturnMock).toHaveBeenCalledTimes(2); })
    interface Input {
      poId?: string
      requisitionId?: string
      lines: { issueLineId: string; qtyReturned: number }[]
    }
    const inputs = (createReturnMock.mock.calls as unknown[][]).map((c) => (c[0] as { variables: { input: Input } }).variables.input)

    const poCall = inputs.find((i) => i.poId === 'po1')
    expect(poCall).toBeDefined()
    expect(poCall).not.toHaveProperty('requisitionId')
    expect(poCall?.lines).toEqual([{ issueLineId: 'il1', toLocationId: 'loc1', qtyReturned: 2 }])

    const reqCall = inputs.find((i) => i.requisitionId === 'req1')
    expect(reqCall).toBeDefined()
    expect(reqCall).not.toHaveProperty('poId')
    expect(reqCall?.lines).toEqual([{ issueLineId: 'il3', toLocationId: 'loc1', qtyReturned: 4 }])
  })

  it('shows the requisition number on a return that has no PO', async () => {
    mockUseQuery.mockImplementation((query: { definitions?: { kind?: string; name?: { value?: string } }[] }) => {
      const opName = query.definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? ''
      if (opName === 'MaterialReturns')
        return {
          data: {
            materialReturns: [
              { ...returns[0], id: 'r2', returnNumber: 'MRET-2026-0002', poId: null, poNumber: null, requisitionId: 'req1', requisitionNumber: 'REQ-2026-0052' },
            ],
          },
          loading: false,
          refetch: vi.fn(),
        }
      if (opName === 'StockLocations') return { data: { stockLocations: locations }, loading: false }
      if (opName === 'Projects') return { data: { projects: { data: projects } }, loading: false }
      return { data: undefined, loading: false }
    })
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    expect(screen.getByText('MRET-2026-0002')).toBeInTheDocument()
    expect(screen.getByText('REQ-2026-0052')).toBeInTheDocument()
  })

  it('excludes virtual locations from the return-to destination options', async () => {
    const MaterialReturnsPage = (await import('../material-returns/MaterialReturnsPage')).default
    wrap(<MaterialReturnsPage />)
    // "Virtual Consumption" must never appear as a return destination —
    // material can't be returned into a virtual consumption location.
    expect(screen.queryByText('Virtual Consumption')).not.toBeInTheDocument()
  })
})
