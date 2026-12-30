// A factory job's page on the REQUESTER's side (playbook #180): Draft, then Approval, by the owner. There is no inventory check and no pricing
// step, so the page offers "Submit for approval" (not "Submit for inventory check"), draws no price column and no total, has no Price phase in the
// progress bar, and sends the job back to draft only. The server decides who may (`callerCanApprove`); the page keeps no rule of its own.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

const h = vi.hoisted(() => ({
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
  session: { userId: 'user-organizer', role: 'user', companyId: 'co-req' },
}))

const mockUseQuery = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  const opName = (doc: unknown): string =>
    (doc as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
      (d) => d.kind === 'OperationDefinition',
    )?.name?.value ?? ''
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useLazyQuery: () => [vi.fn(), { data: undefined, loading: false }],
    useMutation: (doc: unknown) => {
      const name = opName(doc)
      let fn = h.mutations.get(name)
      if (!fn) {
        fn = vi.fn().mockResolvedValue({})
        h.mutations.set(name, fn)
      }
      return [fn, { loading: false }]
    },
    useSubscription: vi.fn().mockReturnValue({ data: undefined, loading: false }),
    gql: actual.gql,
  }
})
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (selector?: (s: { addToast: () => void }) => unknown) =>
    selector ? selector({ addToast: vi.fn() }) : vi.fn(),
}))
vi.mock('../../../../store/authStore', () => ({
  useAuthStore: (
    selector: (s: { user: { id: string; role: string; companyId: string } }) => unknown,
  ) =>
    selector({
      user: { id: h.session.userId, role: h.session.role, companyId: h.session.companyId },
    }),
}))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => vi.fn(), useParams: () => ({ id: 'req-1' }) }
})
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="attachments" />,
}))
vi.mock('../../../../components/procurement/FactoryJobCard', () => ({
  FactoryJobCard: () => null,
}))
vi.mock('../../../../components/procurement/ConversationTab', () => ({
  ConversationTab: () => <div data-testid="conversation" />,
}))

const line = (id: string, n: number, description: string) => ({
  id,
  line_number: n,
  description,
  product_id: null,
  product_name: null,
  sku: null,
  qty: '10',
  uom: 'pc',
  currency_code: 'IQD',
  unit_price: '0',
  qty_from_stock: '0',
  store_price: null,
  market_price: null,
  verified_price: null,
  total: '0',
  owner_handles: false,
  purchases: [],
})

interface Opts {
  status?: string
  purpose?: string
  callerCanApprove?: boolean
  factoryJob?: { id: string; job_number: string; status: string } | null
  noLines?: boolean
}
function mockReq({
  status = 'draft',
  purpose = 'factory_job',
  callerCanApprove = false,
  factoryJob = null,
  noLines = false,
}: Opts = {}) {
  mockUseQuery.mockImplementation((doc: unknown) => {
    const op = (
      doc as { definitions?: { kind?: string; name?: { value?: string } }[] }
    ).definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
    if (op === 'POLineComments') return { data: { poLineComments: [] }, loading: false, refetch: vi.fn() }
    if (op === 'RequisitionChildPurchaseOrders')
      return { data: { requisitionChildPurchaseOrders: [] }, loading: false, refetch: vi.fn() }
    if (op === 'MaterialIssues') return { data: { materialIssues: [] }, loading: false, refetch: vi.fn() }
    if (op === 'RequisitionStockAvailability')
      return { data: { requisitionStockAvailability: [] }, loading: false, refetch: vi.fn() }
    if (op === 'StockLocations') return { data: { stockLocations: [] }, loading: false, refetch: vi.fn() }
    return {
      data: {
        requisition: {
          id: 'req-1',
          requisition_number: 'REQ-2026-0061',
          status,
          priority: 'low',
          purpose,
          delivery_destination: null,
          project_id: 'proj-1',
          projectCode: 'PRJ-2026-0001',
          projectName: 'Farage Holding',
          branch_id: null,
          branch_name: null,
          organizer_id: 'user-organizer',
          organizerName: 'Olivia Organizer',
          notes: null,
          created_at: '2026-01-15T10:00:00.000Z',
          updated_at: '2026-01-15T10:00:00.000Z',
          callerHasStoreKeeperPosition: false,
          callerHasStorePricingPosition: false,
          callerHasMarketPricingPosition: false,
          callerHasPriceVerificationPosition: false,
          callerHasBuyerPosition: false,
          callerCanApprove,
          callerCanAssignDepartment: false,
          callerCanDecideDepartmentReview: false,
          department_review: null,
          factory_job: factoryJob,
          organizer_check: null,
          currencyTotals: [],
          lines: noLines
            ? []
            : [line('line-1', 1, 'Steel frame'), line('line-2', 2, 'Special paint')],
          approval_log: [],
          edit_requests: [],
          review: null,
        },
      },
      loading: false,
      refetch: vi.fn(),
    }
  })
}

async function open(o: Opts = {}) {
  mockReq(o)
  const RequisitionDetail = (await import('../RequisitionDetail')).default
  return render(
    <MemoryRouter initialEntries={['/procurement/requisitions/req-1']}>
      <ThemeProvider>
        <RequisitionDetail />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const headers = () => [...document.querySelectorAll('th')].map((x) => x.textContent?.trim().toLowerCase())

beforeEach(() => {
  vi.clearAllMocks()
  h.mutations.clear()
  localStorage.clear()
  h.session = { userId: 'user-organizer', role: 'user', companyId: 'co-req' }
})

describe('a factory job in draft', () => {
  it('offers Submit for approval to its owner, and sends only the id', async () => {
    await open()
    expect(screen.getByText('Next step: submit for approval')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /submit for inventory check/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(h.mutations.get('SubmitRequisitionFactoryJob')).toHaveBeenCalledTimes(1)
    expect(h.mutations.get('SubmitRequisitionFactoryJob')).toHaveBeenCalledWith({ variables: { id: 'req-1' } })
    expect(h.mutations.get('SubmitRequisitionToInventoryCheck')).not.toHaveBeenCalled()
  })

  it('offers it to an administrator, and to nobody else', async () => {
    h.session = { userId: 'user-stranger', role: 'user', companyId: 'co-req' }
    const view = await open()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    view.unmount()
    h.session = { userId: 'user-admin', role: 'system_admin', companyId: 'co-req' }
    await open()
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeEnabled()
  })

  it('says what happens next in the factory job words', async () => {
    await open()
    expect(screen.getByText(/the factory then takes the job over/i)).toBeInTheDocument()
  })

  it('leaves every other purpose on its own first step', async () => {
    await open({ purpose: 'project' })
    expect(screen.getByRole('button', { name: /submit for inventory check/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect(h.mutations.get('SubmitRequisitionFactoryJob')).not.toHaveBeenCalled()
  })
})

describe('what a factory job shows on the requester\'s side', () => {
  it('draws no price, stock or total column: nothing is priced here', async () => {
    await open()
    const cols = headers()
    expect(cols).toContain('item')
    expect(cols).toContain('qty')
    for (const gone of ['store', 'market', 'verified', 'inventory cost', 'total', 'from stock', 'handled by'])
      expect(cols.some((c) => c?.includes(gone)), gone).toBe(false)
  })

  it('draws the same columns for an ordinary requisition as before', async () => {
    await open({ purpose: 'project' })
    const cols = headers()
    expect(cols.some((c) => c?.includes('total'))).toBe(true)
  })

  it('hides the Total figure of the summary, which would only ever read zero', async () => {
    await open()
    const total = screen.getAllByText('Total').find((el) => el.closest('div')?.parentElement)
    expect(total).toBeDefined()
    const holder = total!.parentElement as HTMLElement
    expect(holder.style.display).toBe('none')
  })

  it('has no Price phase in the progress bar', async () => {
    await open()
    const bar = screen.getByText('Prepare', { exact: false }).closest('div')?.parentElement as HTMLElement
    expect(within(bar).queryByText('Price')).toBeNull()
    expect(within(bar).getByText('Approve')).toBeInTheDocument()
  })
})

describe('a factory job waiting for approval', () => {
  it('lets whoever the server says may approve it do so', async () => {
    await open({ status: 'pending_approval', callerCanApprove: true })
    expect(screen.getByRole('button', { name: /^approve$/i })).toBeInTheDocument()
  })

  it('shows no approve button to someone the server says may not', async () => {
    await open({ status: 'pending_approval', callerCanApprove: false })
    expect(screen.queryByRole('button', { name: /^approve$/i })).toBeNull()
  })

  it('can only be sent back to draft: no inventory check or pricing step to return to', async () => {
    await open({ status: 'pending_approval', callerCanApprove: true })
    fireEvent.click(screen.getAllByRole('checkbox', { name: /flag this line/i })[0])
    fireEvent.change(screen.getByPlaceholderText(/what's wrong with this line/i), {
      target: { value: 'wrong size' },
    })
    const bar = screen.getByRole('region', { name: /next step: approve or reject/i })
    fireEvent.click(within(bar).getByRole('button', { name: /^send back$/i }))
    // draft is the only place: the server refuses the other two for a factory job
    expect(screen.getAllByRole('radio')).toHaveLength(1)
    expect(screen.getByRole('radio', { name: /^Draft/ })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /market pricing/i })).toBeNull()
    expect(screen.queryByRole('radio', { name: /inventory check/i })).toBeNull()
  })
})

// The factory's own requisition says which job it was raised for, with a link back to the job (playbook #212).
describe('a requisition raised for a factory job', () => {
  it('links back to the job', async () => {
    await open({
      purpose: 'stock',
      factoryJob: { id: 'job-9', job_number: 'FJ-2026-0009', status: 'approved' },
    })
    const badge = screen.getByTestId('for-factory-job-badge')
    expect(badge).toHaveTextContent('For factory job FJ-2026-0009')
    expect(badge).toHaveAttribute('href', '/procurement/factory-jobs/job-9')
  })

  it('shows nothing on a requisition that was not raised for one', async () => {
    await open({ purpose: 'stock' })
    expect(screen.queryByTestId('for-factory-job-badge')).toBeNull()
  })
})

describe('a factory job with no lines (playbook #213)', () => {
  const tabButtons = () => screen.queryAllByRole('button', { name: /^(lines|conversation|edit requests)/i }).map((b) => b.textContent)

  it('has no Lines tab and opens on the conversation', async () => {
    await open({ noLines: true })
    expect(screen.queryByRole('button', { name: /^lines$/i })).toBeNull()
    expect(screen.getByRole('button', { name: /^conversation/i })).toBeInTheDocument()
    expect(screen.getByTestId('conversation')).toBeInTheDocument()
    // no table of lines, no empty one
    expect(document.querySelector('table')).toBeNull()
    expect(tabButtons().length).toBeGreaterThan(0)
  })

  it('still offers Submit for approval to its owner', async () => {
    await open({ noLines: true })
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(h.mutations.get('SubmitRequisitionFactoryJob')).toHaveBeenCalledTimes(1)
  })

  it('keeps the Lines tab for an older job that has lines', async () => {
    await open()
    expect(screen.getByRole('button', { name: /^lines$/i })).toBeInTheDocument()
    expect(document.querySelector('table')).not.toBeNull()
    expect(screen.queryByTestId('conversation')).toBeNull()
  })

  it('keeps the Lines tab for an ordinary requisition', async () => {
    await open({ purpose: 'project' })
    expect(screen.getByRole('button', { name: /^lines$/i })).toBeInTheDocument()
  })

  it('does not hide the Lines tab of an ordinary requisition that has none', async () => {
    await open({ purpose: 'project', noLines: true })
    expect(screen.getByRole('button', { name: /^lines$/i })).toBeInTheDocument()
  })
})
