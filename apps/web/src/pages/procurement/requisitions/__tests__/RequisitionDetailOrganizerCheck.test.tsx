// The requisition page at "Organizer review" BEFORE the approval (playbook #144): after Price verification (and on the shortcuts) the organizer
// confirms the requisition, which sends it for approval, or sends it back to an earlier step with flagged lines. The server decides who may
// (`organizer_check.caller_can_act`) and sends it only for a requisition that was never approved; the page draws it and keeps no rule of its own.
// The same status is also the reopened review for a purchase order Finance returned, which has `review` and no `organizer_check`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

const h = vi.hoisted(() => ({ mutations: new Map<string, ReturnType<typeof vi.fn>>() }))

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
    // one stable mock per mutation, so a test can read what the page sent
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
  useAuthStore: (selector: (s: { user: { id: string; role: string } }) => unknown) =>
    selector({ user: { id: 'user-someone', role: 'user' } }),
}))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => vi.fn(), useParams: () => ({ id: 'req-1' }) }
})
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="attachments" />,
}))

function line(id: string, n: number, description: string) {
  return {
    id,
    line_number: n,
    description,
    product_id: null,
    product_name: null,
    sku: null,
    qty: '10',
    uom: 'pc',
    currency_code: 'USD',
    unit_price: '12.5',
    qty_from_stock: '0',
    store_price: null,
    market_price: '12.5',
    market_price_currency: 'USD',
    verified_price: '12.5',
    verified_price_currency: 'USD',
    total: '125',
    owner_handles: false,
    purchases: [],
  }
}

interface Opts {
  status?: string
  purpose?: string
  organizerCheck?: { caller_can_act: boolean } | null
  callerCanApprove?: boolean
  /** Line 1 carries an open flag raised in this step (null/undefined: no flag) */
  flagFrom?: string | null
}
function mockReq({
  status = 'organizer_review',
  purpose = 'stock',
  organizerCheck = { caller_can_act: true },
  callerCanApprove = false,
  flagFrom = null,
}: Opts = {}) {
  mockUseQuery.mockImplementation(
    (doc: unknown, opts?: { variables?: Record<string, unknown> }) => {
      const op = (
        doc as { definitions?: { kind?: string; name?: { value?: string } }[] }
      ).definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
      if (op === 'POLineComments')
        return { data: { poLineComments: [] }, loading: false, refetch: vi.fn() }
      if (op === 'RequisitionChildPurchaseOrders')
        return { data: { requisitionChildPurchaseOrders: [] }, loading: false, refetch: vi.fn() }
      if (op === 'MaterialIssues')
        return { data: { materialIssues: [] }, loading: false, refetch: vi.fn() }
      if (op === 'RequisitionStockAvailability')
        return { data: { requisitionStockAvailability: [] }, loading: false, refetch: vi.fn() }
      if (opts?.variables && 'isActive' in opts.variables)
        return { data: { stockLocations: [] }, loading: false, refetch: vi.fn() }
      return {
        data: {
          requisition: {
            id: 'req-1',
            requisition_number: 'REQ-2026-001',
            status,
            priority: 'low',
            purpose,
            delivery_destination: purpose === 'direct_supply' ? 'jobsite' : 'inventory',
            project_id: purpose === 'direct_supply' ? 'proj-1' : null,
            projectCode: null,
            projectName: null,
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
            organizer_check: organizerCheck,
            currencyTotals: [{ currency_code: 'USD', subtotal: '250', line_count: 2 }],
            lines: [
              {
                ...line('line-1', 1, 'Pipe 2in'),
                ...(flagFrom === null
                  ? {}
                  : {
                      flag_reason: 'wrong',
                      flagged_at: '2026-01-16T10:00:00.000Z',
                      flagged_from_status: flagFrom,
                      flagged_by_name: 'Fernando Kakony',
                      flag_addressed_at: null,
                      flag_resolved_at: null,
                    }),
              },
              line('line-2', 2, 'Valve 1in'),
            ],
            approval_log: [],
            edit_requests: [],
            review: null,
          },
        },
        loading: false,
        refetch: vi.fn(),
      }
    },
  )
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

const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const mutation = (name: string) => h.mutations.get(name)
// helpers that throw (instead of a non-null assertion) when what a test needs is not there
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing: ${what}`)
  return value
}
const flagBox = (n: number): HTMLElement =>
  must(screen.getAllByRole('checkbox', { name: /flag this line/i }).at(n), `flag box ${n}`)
const sentVariables = (): Record<string, unknown> => {
  const call = must(mutation('SendBackOrganizerCheck'), 'the send back mutation').mock.calls.at(
    0,
  ) as [{ variables: Record<string, unknown> }] | undefined
  return must(call, 'a send back call')[0].variables
}
const CONFIRM = 'Confirm and send for approval'
const TITLE = 'Next step: organizer review'
const ONLY_ORGANIZER = 'Waiting for the organizer (or an admin) to review it'

beforeEach(() => {
  vi.clearAllMocks()
  h.mutations.clear()
  localStorage.clear()
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('the organizer at the check before the approval', () => {
  it('sees the step, Confirm and Send back, and no approval buttons', async () => {
    await open()
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(button(CONFIRM)).toBeEnabled()
    expect(button('Send back')).toBeInTheDocument()
    expect(button('Approve')).toBeNull()
  })

  it('Confirm sends the requisition id to confirmOrganizerCheck, and nothing else', async () => {
    await open()
    fireEvent.click(getButton(CONFIRM))
    // the note dialog comes first (migration 348); with no note typed the call carries only the requisition id
    expect(mutation('ConfirmOrganizerCheck')).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: CONFIRM }))
    expect(mutation('ConfirmOrganizerCheck')).toHaveBeenCalledTimes(1)
    expect(mutation('ConfirmOrganizerCheck')).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1' },
    })
    expect(mutation('SendBackOrganizerCheck')).not.toHaveBeenCalled()
  })

  it('Send back stays disabled until a line is flagged with its reason', async () => {
    await open()
    expect(getButton('Send back')).toBeDisabled()
    fireEvent.click(flagBox(0))
    // flagged, but no reason yet
    expect(getButton('Send back')).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText(/what.s wrong with this line/i), {
      target: { value: 'Too many pipes' },
    })
    expect(getButton('Send back')).toBeEnabled()
  })

  it('sends it back to the place chosen with the flagged line and the reasons', async () => {
    await open()
    fireEvent.click(flagBox(0))
    fireEvent.change(screen.getByPlaceholderText(/what.s wrong with this line/i), {
      target: { value: 'Too many pipes' },
    })
    fireEvent.click(getButton('Send back'))
    const dialog = screen.getByRole('dialog', { hidden: true })
    // the places an ordinary requisition can go back to from here
    fireEvent.click(within(dialog).getByText('Market pricing'))
    fireEvent.click(within(dialog).getByRole('button', { name: /send back to market pricing/i }))
    expect(mutation('SendBackOrganizerCheck')).toHaveBeenCalledTimes(1)
    const sent = sentVariables()
    expect(sent).toMatchObject({
      requisitionId: 'req-1',
      destination: 'market_pricing',
      lineFlags: [{ lineId: 'line-1', reason: 'Too many pipes' }],
    })
    expect(String(sent.reason)).toMatch(/Too many pipes/)
    expect(mutation('ConfirmOrganizerCheck')).not.toHaveBeenCalled()
  })

  it('sends a direct supply back to Draft with its flagged line', async () => {
    await open({ purpose: 'direct_supply' })
    fireEvent.click(flagBox(1))
    fireEvent.change(screen.getByPlaceholderText(/what.s wrong with this line/i), {
      target: { value: 'Wrong valve' },
    })
    fireEvent.click(getButton('Send back'))
    const dialog = screen.getByRole('dialog', { hidden: true })
    fireEvent.click(within(dialog).getByText('Draft'))
    fireEvent.click(within(dialog).getByRole('button', { name: /send back to draft/i }))
    expect(mutation('SendBackOrganizerCheck')).toHaveBeenCalledTimes(1)
    const sent = sentVariables()
    expect(sent).toMatchObject({
      requisitionId: 'req-1',
      destination: 'draft',
      lineFlags: [{ lineId: 'line-2', reason: 'Wrong valve' }],
    })
  })

  it('offers Market pricing, Inventory check and Draft for a stock requisition', async () => {
    await open()
    fireEvent.click(flagBox(0))
    fireEvent.change(screen.getByPlaceholderText(/what.s wrong with this line/i), {
      target: { value: 'x' },
    })
    fireEvent.click(getButton('Send back'))
    const dialog = screen.getByRole('dialog', { hidden: true })
    expect(within(dialog).getByText('Market pricing')).toBeInTheDocument()
    expect(within(dialog).getByText('Inventory check')).toBeInTheDocument()
    expect(within(dialog).getByText('Draft')).toBeInTheDocument()
  })

  it('offers only Draft for a direct supply, which never had a pricing step or an inventory check', async () => {
    await open({ purpose: 'direct_supply' })
    fireEvent.click(flagBox(0))
    fireEvent.change(screen.getByPlaceholderText(/what.s wrong with this line/i), {
      target: { value: 'x' },
    })
    fireEvent.click(getButton('Send back'))
    const dialog = screen.getByRole('dialog', { hidden: true })
    expect(within(dialog).getByText('Draft')).toBeInTheDocument()
    expect(within(dialog).queryByText('Market pricing')).toBeNull()
    expect(within(dialog).queryByText('Inventory check')).toBeNull()
  })
})

describe('someone who may not act at the check', () => {
  it('sees the step and who it waits for, with no buttons and no flag boxes', async () => {
    await open({ organizerCheck: { caller_can_act: false } })
    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(screen.getByText(ONLY_ORGANIZER)).toBeInTheDocument()
    expect(button(CONFIRM)).toBeNull()
    expect(button('Send back')).toBeNull()
    expect(screen.queryAllByRole('checkbox', { name: /flag this line/i })).toHaveLength(0)
  })

  it('an approver is not offered Approve at the check either: the organizer has to confirm first', async () => {
    await open({ organizerCheck: { caller_can_act: false }, callerCanApprove: true })
    expect(button('Approve')).toBeNull()
  })
})

describe('what is NOT the check', () => {
  it('a requisition in the status with no organizer_check (a Finance return or an older review) shows no check bar', async () => {
    await open({ organizerCheck: null })
    expect(screen.queryByText(TITLE)).toBeNull()
    expect(button(CONFIRM)).toBeNull()
  })

  it('Pending approval still shows the ordinary approval and no check bar', async () => {
    await open({ status: 'pending_approval', organizerCheck: null, callerCanApprove: true })
    expect(screen.queryByText(TITLE)).toBeNull()
    expect(button(CONFIRM)).toBeNull()
    expect(button('Approve')).toBeInTheDocument()
  })

  it('the stage is called Organizer review on the page', async () => {
    await open()
    expect(screen.getAllByText('Organizer review').length).toBeGreaterThan(0)
  })
})

// A flag says which step raised it. It used to say "Pending approval" for every flag except price verification, so a line flagged by
// the organizer and sent back to Draft read "by Fernando during Pending approval" although it was flagged in Organizer review.
describe('the step a flag was raised in is named on the flagged line', () => {
  const flagNote = () => screen.getByText(/^by Fernando Kakony during /)
  it.each([
    ['organizer_review', 'Organizer review'],
    ['price_verification', 'Price verification'],
    ['pending_approval', 'Pending approval'],
    ['review_approval', 'Re-approval'],
  ])('a flag raised in %s reads "during %s"', async (from, label) => {
    await open({ status: 'draft', organizerCheck: null, flagFrom: from })
    expect(flagNote()).toHaveTextContent(`by Fernando Kakony during ${label}`)
  })
})
