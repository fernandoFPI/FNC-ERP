// The requisition page and "Assign to department" (migration 339, playbook #143): at Pending approval a PO Admin or an administrator hands the
// requisition to one employee, who approves it first (or rejects it outright); the administrator's own Approve waits until then. The server
// decides who may do what and sends it as three fields (callerCanAssignDepartment, callerCanDecideDepartmentReview, department_review); the
// page draws them and keeps no rule of its own.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, within, cleanup } from '@testing-library/react'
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

const EMPLOYEES = [
  {
    id: 'e1',
    first_name: 'Sara',
    last_name: 'Ali',
    job_title: 'Store clerk',
    department_name: 'Stores',
    user_id: 'u1',
  },
  {
    id: 'e2',
    first_name: 'Omar',
    last_name: 'Hassan',
    job_title: 'Engineer',
    department_name: 'Projects',
    user_id: 'u2',
  },
  {
    id: 'e3',
    first_name: 'Nora',
    last_name: 'Nologin',
    job_title: 'Clerk',
    department_name: 'Stores',
    user_id: null,
  },
]

const PENDING = {
  employee_id: 'e1',
  employee_name: 'Sara Ali',
  status: 'pending',
  assigned_by_name: 'Adam Admin',
  assigned_at: '2026-12-01T08:00:00.000Z',
  decided_at: null,
  note: null,
}
const APPROVED = {
  ...PENDING,
  status: 'approved',
  decided_at: '2026-12-02T09:00:00.000Z',
  note: 'Checked with the store',
}

interface Caller {
  callerCanApprove: boolean
  callerCanAssignDepartment: boolean
  callerCanDecideDepartmentReview: boolean
  department_review: unknown
}
const APPROVER: Caller = {
  callerCanApprove: true,
  callerCanAssignDepartment: true,
  callerCanDecideDepartmentReview: false,
  department_review: null,
}
const ASSIGNEE: Caller = {
  callerCanApprove: false,
  callerCanAssignDepartment: false,
  callerCanDecideDepartmentReview: true,
  department_review: PENDING,
}
const STRANGER: Caller = {
  callerCanApprove: false,
  callerCanAssignDepartment: false,
  callerCanDecideDepartmentReview: false,
  department_review: null,
}

function line() {
  return {
    id: 'line-1',
    line_number: 1,
    description: 'Pipe 2in',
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

function mockReq(status: string, caller: Caller) {
  mockUseQuery.mockImplementation(
    (doc: unknown, opts?: { variables?: Record<string, unknown> }) => {
      const op = (
        doc as { definitions?: { kind?: string; name?: { value?: string } }[] }
      ).definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
      if (op === 'DepartmentReviewEmployees')
        return { data: { employees: EMPLOYEES }, loading: false }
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
            ...caller,
            currencyTotals: [{ currency_code: 'USD', subtotal: '125', line_count: 1 }],
            lines: [line()],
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

async function open(status = 'pending_approval', caller: Caller = APPROVER) {
  mockReq(status, caller)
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
// the same lookup, but it throws when the button is not there (a test that presses it needs it to exist)
const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const mutation = (name: string) => h.mutations.get(name)

// the picker: open it, choose a person on mouseDown (the searchable select chooses on mouse down, not click)
function choose(name: string) {
  fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
  fireEvent.mouseDown(screen.getByText(name))
}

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

describe('an approver at Pending approval, nobody assigned', () => {
  it('sees Assign to department beside Send back and Approve, and no review notice', async () => {
    await open()
    expect(button('Assign to department')).toBeInTheDocument()
    expect(button('Approve')).toBeEnabled()
    expect(screen.queryByTestId('department-review-notice')).toBeNull()
  })

  it('opens the picker, lists only people with a login, and assigns the one chosen', async () => {
    await open()
    fireEvent.click(getButton('Assign to department'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Assign REQ-2026-001 to department')).toBeInTheDocument()
    // Assign is disabled until somebody is chosen
    expect(within(dialog).getByRole('button', { name: 'Assign' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
    expect(screen.getByText('Sara Ali')).toBeInTheDocument()
    expect(screen.getByText('Omar Hassan')).toBeInTheDocument()
    // an employee with no login could never open it
    expect(screen.queryByText('Nora Nologin')).toBeNull()
    fireEvent.mouseDown(screen.getByText('Omar Hassan'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }))
    expect(mutation('AssignRequisitionToDepartment')).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1', employeeId: 'e2' },
    })
  })

  it('finds a person by job title or department, not only by name', async () => {
    await open()
    fireEvent.click(getButton('Assign to department'))
    fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'engineer' } })
    expect(screen.getByText('Omar Hassan')).toBeInTheDocument()
    expect(screen.queryByText('Sara Ali')).toBeNull()
  })

  it('does not ask for the employees until the picker is opened (no query while it is closed)', async () => {
    await open()
    const askedFor = (n: string) =>
      mockUseQuery.mock.calls.some(
        (c: unknown[]) =>
          (c[0] as { definitions?: { name?: { value?: string } }[] }).definitions?.some(
            (d) => d.name?.value === n,
          ) ?? false,
      )
    expect(askedFor('DepartmentReviewEmployees')).toBe(false)
    fireEvent.click(getButton('Assign to department'))
    expect(askedFor('DepartmentReviewEmployees')).toBe(true)
  })

  it('Cancel closes the picker and sends nothing', async () => {
    await open()
    fireEvent.click(getButton('Assign to department'))
    choose('Sara Ali')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mutation('AssignRequisitionToDepartment')).not.toHaveBeenCalled()
  })

  it('every opening of the picker starts with no one chosen', async () => {
    await open()
    fireEvent.click(getButton('Assign to department'))
    choose('Sara Ali')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(getButton('Assign to department'))
    expect(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign' }),
    ).toBeDisabled()
  })
})

describe('an approver while the review is pending', () => {
  const pending: Caller = { ...APPROVER, department_review: PENDING }

  it('says who has it and who assigned it', async () => {
    await open('pending_approval', pending)
    const notice = screen.getByTestId('department-review-notice')
    expect(notice).toHaveTextContent(
      'Assigned to Sara Ali by Adam Admin. The final approval waits for their review.',
    )
  })

  it('holds the final Approve back and says why in the bar', async () => {
    await open('pending_approval', pending)
    expect(button('Approve')).toBeDisabled()
    expect(
      screen.getByText('Assigned to Sara Ali: the final approval waits for their review'),
    ).toBeInTheDocument()
  })

  it('offers Reassign (not Assign) and Withdraw, and withdrawing sends the right call', async () => {
    await open('pending_approval', pending)
    expect(button('Assign to department')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Reassign' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    expect(mutation('WithdrawRequisitionDepartmentAssignment')).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1' },
    })
  })

  it('reassigning offers everyone except the person who has it now', async () => {
    await open('pending_approval', pending)
    fireEvent.click(screen.getAllByRole('button', { name: 'Reassign' }).at(0) ?? document.body)
    fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
    expect(screen.getByText('Omar Hassan')).toBeInTheDocument()
    expect(screen.queryByText('Sara Ali')).toBeNull()
  })

  it('an approver who is not the assignee gets no review buttons of their own', async () => {
    await open('pending_approval', pending)
    expect(button('Approve review')).toBeNull()
  })
})

describe('after the employee approved', () => {
  const done: Caller = { ...APPROVER, department_review: APPROVED }

  it('says so, with their note, and the final Approve is open again', async () => {
    await open('pending_approval', done)
    const notice = screen.getByTestId('department-review-notice')
    expect(notice).toHaveTextContent('Sara Ali approved this on')
    expect(notice).toHaveTextContent('Their note: Checked with the store')
    expect(button('Approve')).toBeEnabled()
  })

  it('has nothing left to withdraw or reassign', async () => {
    await open('pending_approval', done)
    expect(button('Withdraw')).toBeNull()
    expect(button('Reassign')).toBeNull()
  })

  it('approving sends the ordinary approve call', async () => {
    await open('pending_approval', done)
    fireEvent.click(getButton('Approve'))
    // the note dialog comes first (migration 348); with no note typed the call is exactly the old one
    expect(mutation('ApproveRequisition')).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }))
    expect(mutation('ApproveRequisition')).toHaveBeenCalledWith({ variables: { id: 'req-1' } })
  })
})

describe('the assigned employee', () => {
  it('is asked to review: Approve review and Reject, and no final Approve and no Assign', async () => {
    await open('pending_approval', ASSIGNEE)
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent(
      'Adam Admin asked you to review this before the final approval.',
    )
    expect(button('Approve review')).toBeEnabled()
    expect(button('Reject')).toBeInTheDocument()
    expect(button('Approve')).toBeNull()
    expect(button('Assign to department')).toBeNull()
    expect(button('Reassign')).toBeNull()
    expect(button('Withdraw')).toBeNull()
  })

  it('says what they can do in the bar', async () => {
    await open('pending_approval', ASSIGNEE)
    expect(
      screen.getByText(
        'Your review: approve it, or tick the lines that are wrong and send it back',
      ),
    ).toBeInTheDocument()
  })

  it('approving the review sends the review call (not the final approve)', async () => {
    await open('pending_approval', ASSIGNEE)
    fireEvent.click(getButton('Approve review'))
    expect(mutation('ApproveRequisitionDepartmentReview')).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1' },
    })
    expect(mutation('ApproveRequisition')).not.toHaveBeenCalled()
  })

  it('cannot reject until a line is ticked and has a reason, like every approver', async () => {
    await open('pending_approval', ASSIGNEE)
    expect(button('Reject')).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /flag this line/i }))
    // ticked, but no reason yet
    expect(button('Reject')).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText("What's wrong with this line?"), {
      target: { value: 'Too expensive' },
    })
    expect(button('Reject')).toBeEnabled()
  })

  it('can only reject back to Draft: the earlier steps stay with the approvers', async () => {
    await open('pending_approval', ASSIGNEE)
    fireEvent.click(screen.getByRole('checkbox', { name: /flag this line/i }))
    fireEvent.change(screen.getByPlaceholderText("What's wrong with this line?"), {
      target: { value: 'Too expensive' },
    })
    fireEvent.click(getButton('Reject'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByText('Draft').length).toBeGreaterThan(0)
    expect(within(dialog).queryByText('Market pricing')).toBeNull()
    expect(within(dialog).queryByText('Inventory check')).toBeNull()
  })

  it('an administrator who is also the assignee gets both: the review buttons and the (held) final Approve', async () => {
    await open('pending_approval', {
      ...APPROVER,
      callerCanDecideDepartmentReview: true,
      department_review: PENDING,
    })
    expect(button('Approve review')).toBeEnabled()
    expect(button('Approve')).toBeDisabled()
    // their rejection is the ordinary Send back with every destination
    expect(button('Send back')).toBeInTheDocument()
    expect(button('Reject')).toBeNull()
  })
})

describe('everyone else, and every other status', () => {
  it('a viewer who may do nothing sees no review controls at all', async () => {
    await open('pending_approval', STRANGER)
    for (const name of [
      'Assign to department',
      'Reassign',
      'Withdraw',
      'Approve review',
      'Approve',
    ])
      expect(button(name)).toBeNull()
    expect(screen.queryByTestId('department-review-notice')).toBeNull()
  })

  it.each(['draft', 'approved', 'items_bought', 'sourcing', 'completed'])(
    'does not draw the review or the button in %s, even if the server sent a review',
    async (status) => {
      await open(status, { ...APPROVER, department_review: PENDING })
      expect(screen.queryByTestId('department-review-notice')).toBeNull()
      expect(button('Assign to department')).toBeNull()
      expect(button('Reassign')).toBeNull()
    },
  )

  it('reads in Arabic with no raw key on the page', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await open('pending_approval', { ...APPROVER, department_review: PENDING })
    expect(document.body.textContent).not.toMatch(/deptReview\./)
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent('مراجعة القسم')
    cleanup()
    await open('pending_approval', ASSIGNEE)
    expect(document.body.textContent).not.toMatch(/deptReview\./)
  })
})
