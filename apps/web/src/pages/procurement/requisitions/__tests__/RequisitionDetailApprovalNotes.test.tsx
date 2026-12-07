// Approval notes on the requisition page (migration 348, playbook #157): the organizer's Confirm and the approver's Approve each open a
// dialog with an optional note, the note goes to the server with the approval, and the notes already left are shown with the
// requisition. The server decides who may confirm or approve and what is saved; the page asks for the note and draws what it is given.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

interface MutationOptions {
  onCompleted?: (d?: unknown) => void
  onError?: (e: Error) => void
}
const h = vi.hoisted(() => ({
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
  options: new Map<string, unknown>(),
  addToast: vi.fn(),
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
    // one stable mock per mutation, so a test can read what the page sent and finish it the way Apollo would
    useMutation: (doc: unknown, options: unknown) => {
      const name = opName(doc)
      h.options.set(name, options)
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
  useToastStore: (selector?: (s: { addToast: typeof h.addToast }) => unknown) =>
    selector ? selector({ addToast: h.addToast }) : vi.fn(),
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

const NOTES = [
  {
    id: 'n1',
    step: 'organizer_check',
    note: 'Prices checked against the quote',
    created_at: '2026-12-03T13:37:23+00:00',
    author_name: 'Olivia Organizer',
  },
  {
    id: 'n2',
    step: 'approve',
    note: 'Approved within budget',
    created_at: '2026-12-04T09:15:00+00:00',
    author_name: 'Adam Admin',
  },
]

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
  organizerCheck?: { caller_can_act: boolean } | null
  callerCanApprove?: boolean
  /** undefined leaves the field out, as an older server would */
  notes?: typeof NOTES | null | undefined
}
function mockReq(opts: Opts = {}) {
  const { status = 'pending_approval', organizerCheck = null, callerCanApprove = true } = opts
  // a default of [] would also fill in an explicit undefined, which is the "older server" case
  const notes = 'notes' in opts ? opts.notes : []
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
            purpose: 'stock',
            delivery_destination: 'inventory',
            project_id: null,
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
            ...(notes === undefined ? {} : { approval_notes: notes }),
            currencyTotals: [{ currency_code: 'USD', subtotal: '250', line_count: 2 }],
            lines: [line('line-1', 1, 'Pipe 2in'), line('line-2', 2, 'Valve 1in')],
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

const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const mutation = (name: string) => h.mutations.get(name)
const dialog = () => screen.getByRole('dialog')
const noteBox = (): HTMLTextAreaElement =>
  screen.getByPlaceholderText(/approved, the receipt will follow/i)
function finish(name: string) {
  const o = h.options.get(name) as MutationOptions | undefined
  if (!o?.onCompleted) throw new Error(`${name} was never set up`)
  o.onCompleted()
}
function fail(name: string, message: string) {
  const o = h.options.get(name) as MutationOptions | undefined
  if (!o?.onError) throw new Error(`${name} was never set up`)
  o.onError(new Error(message))
}
const CONFIRM = 'Confirm and send for approval'

beforeEach(() => {
  vi.clearAllMocks()
  h.mutations.clear()
  h.options.clear()
  localStorage.clear()
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('the organizer confirming the check', () => {
  const atCheck = {
    status: 'organizer_review',
    organizerCheck: { caller_can_act: true },
    callerCanApprove: false,
  }

  it('opens a dialog named for the requisition instead of confirming at once', async () => {
    await open(atCheck)
    fireEvent.click(getButton(CONFIRM))
    expect(screen.getByRole('dialog', { name: 'Confirm REQ-2026-001' })).toBeInTheDocument()
    expect(mutation('ConfirmOrganizerCheck')).not.toHaveBeenCalled()
  })

  it('sends the note typed (trimmed) with the confirmation', async () => {
    await open(atCheck)
    fireEvent.click(getButton(CONFIRM))
    fireEvent.change(noteBox(), { target: { value: '  Prices checked against the quote  ' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: CONFIRM }))
    expect(mutation('ConfirmOrganizerCheck')).toHaveBeenCalledTimes(1)
    expect(mutation('ConfirmOrganizerCheck')).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1', note: 'Prices checked against the quote' },
    })
  })

  it('sends no note key at all when none was typed, and a blank one counts as none', async () => {
    await open(atCheck)
    fireEvent.click(getButton(CONFIRM))
    fireEvent.change(noteBox(), { target: { value: '     ' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: CONFIRM }))
    const sent = (
      mutation('ConfirmOrganizerCheck')?.mock.calls[0] as [{ variables: Record<string, unknown> }]
    )[0]
    expect(sent.variables).toEqual({ requisitionId: 'req-1' })
    expect('note' in sent.variables).toBe(false)
  })

  it('closes only when the call went through; a refusal keeps the dialog and the note, and shows the reason', async () => {
    await open(atCheck)
    fireEvent.click(getButton(CONFIRM))
    fireEvent.change(noteBox(), { target: { value: 'Keep me' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: CONFIRM }))
    act(() => {
      fail(
        'ConfirmOrganizerCheck',
        'The note is 1,001 characters, the limit is 1,000. Please shorten it.',
      )
    })
    expect(h.addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'The note is 1,001 characters, the limit is 1,000. Please shorten it.',
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(noteBox().value).toBe('Keep me')
    act(() => {
      finish('ConfirmOrganizerCheck')
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Cancel confirms nothing, and the next opening starts empty', async () => {
    await open(atCheck)
    fireEvent.click(getButton(CONFIRM))
    fireEvent.change(noteBox(), { target: { value: 'first time' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mutation('ConfirmOrganizerCheck')).not.toHaveBeenCalled()
    fireEvent.click(getButton(CONFIRM))
    expect(noteBox().value).toBe('')
  })

  it('someone who may not confirm gets no button, so no dialog', async () => {
    await open({ ...atCheck, organizerCheck: { caller_can_act: false } })
    expect(screen.queryByRole('button', { name: CONFIRM })).toBeNull()
  })
})

describe('the approver approving', () => {
  it('opens its own dialog, and sends the note with the approval', async () => {
    await open()
    fireEvent.click(getButton('Approve'))
    expect(screen.getByRole('dialog', { name: 'Approve REQ-2026-001' })).toBeInTheDocument()
    expect(mutation('ApproveRequisition')).not.toHaveBeenCalled()
    fireEvent.change(noteBox(), { target: { value: 'Approved within budget' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    expect(mutation('ApproveRequisition')).toHaveBeenCalledWith({
      variables: { id: 'req-1', note: 'Approved within budget' },
    })
  })

  it('with no note typed the call is exactly the old one', async () => {
    await open()
    fireEvent.click(getButton('Approve'))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    expect(mutation('ApproveRequisition')).toHaveBeenCalledWith({ variables: { id: 'req-1' } })
  })

  it('closes when the approval went through, and keeps the note when it was refused', async () => {
    await open()
    fireEvent.click(getButton('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'Keep this text' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    act(() => {
      fail('ApproveRequisition', 'Not authorized to approve this requisition')
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(noteBox().value).toBe('Keep this text')
    act(() => {
      finish('ApproveRequisition')
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the confirmation and the approval do not share what was typed', async () => {
    await open()
    fireEvent.click(getButton('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'for the approval' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(getButton('Approve'))
    expect(noteBox().value).toBe('')
  })
})

describe('the notes already left', () => {
  it('shows them with the requisition, oldest first, with who wrote them and at which step', async () => {
    await open({ status: 'approved', callerCanApprove: false, notes: NOTES })
    const card = screen.getByRole('region', { name: 'Approval notes' })
    const items = within(card).getAllByTestId('approval-note')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Olivia Organizer')).toBeInTheDocument()
    expect(within(items[0]).getByText('Organizer check')).toBeInTheDocument()
    expect(within(items[0]).getByText('Prices checked against the quote')).toBeInTheDocument()
    expect(within(items[1]).getByText('Adam Admin')).toBeInTheDocument()
    expect(within(items[1]).getByText('Approved')).toBeInTheDocument()
    expect(within(items[1]).getByText('Approved within budget')).toBeInTheDocument()
  })

  it('keeps showing them in every later status', async () => {
    for (const status of [
      'pending_approval',
      'approved',
      'items_bought',
      'sourcing',
      'completed',
    ]) {
      cleanup()
      await open({ status, callerCanApprove: false, notes: NOTES })
      expect(screen.getAllByTestId('approval-note')).toHaveLength(2)
    }
  })

  it('draws no card when there are none, or when an older server sends none', async () => {
    await open({ notes: [] })
    expect(screen.queryByTestId('approval-notes')).toBeNull()
    cleanup()
    await open({ notes: undefined })
    expect(screen.queryByTestId('approval-notes')).toBeNull()
    cleanup()
    await open({ notes: null })
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })

  it('has no way to edit or remove a note', async () => {
    await open({ status: 'approved', callerCanApprove: false, notes: NOTES })
    const card = screen.getByRole('region', { name: 'Approval notes' })
    expect(within(card).queryAllByRole('button')).toHaveLength(0)
  })

  it('reads in Arabic with no raw key in the card or the dialog', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await open({ notes: NOTES })
    expect(screen.getByRole('region', { name: 'ملاحظات الاعتماد' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('req.detail.approve') }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('ملاحظة (اختيارية)')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/approvalNotes\./)
  })
})
