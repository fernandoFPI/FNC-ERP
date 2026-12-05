// The expense claim page and "Assign to department" (migration 339, playbook #143): at Submitted an expense approver hands the claim to one
// employee, who approves it first or rejects it outright; the approver's own Approve waits until then. The server decides who may do what
// (can_assign_department, can_decide_department, department_review); the page draws them and keeps no rule of its own.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'

const h = vi.hoisted(() => ({ addToast: vi.fn() }))
const apiGet = vi.fn()
const apiPost = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: {
    get: (...a: unknown[]): unknown => apiGet(...a),
    post: (...a: unknown[]): unknown => apiPost(...a),
  },
}))
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof h.addToast }) => unknown) =>
    selector({ addToast: h.addToast }),
}))

let perms: Record<string, boolean> = {}
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({
    can: (key: string) => !!perms[key],
    canAny: () => false,
    isSystemLevel: false,
  }),
}))
vi.mock('../../../../hooks/useCompany', () => ({
  useCompany: () => ({ activeCompany: { name: 'Test Co' } }),
}))
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: () => null,
}))

// The picker reads the employees through Apollo; one stable result for every render.
const employeesResult = vi.hoisted(() => ({
  data: {
    employees: [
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
    ],
  },
  loading: false,
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useQuery: () => employeesResult }
})

const PENDING = {
  employee_id: 'e1',
  employee_name: 'Sara Ali',
  status: 'pending',
  assigned_by_name: 'Adam Admin',
  assigned_at: '2026-03-05T08:00:00.000Z',
  decided_at: null,
  note: null,
}
const APPROVED = {
  ...PENDING,
  status: 'approved',
  decided_at: '2026-03-06T09:00:00.000Z',
  note: 'Receipts match',
}

function line(n: number) {
  return {
    id: `l${n}`,
    line_number: n,
    expense_date: `2026-03-0${n}`,
    category_id: 'cat-1',
    category_name: 'Fuel',
    account_code: '5700',
    account_name: 'Fuel expense',
    description: `Item ${n}`,
    amount: 1000 * n,
    currency_code: 'IQD',
    flag_reason: null,
    flagged_by_name: null,
    flag_addressed_at: null,
    flag_resolved_at: null,
  }
}

function claim(over: Record<string, unknown> = {}) {
  return {
    id: 'claim-1',
    claim_number: 'EXP-2026-0043',
    employee_id: 'emp-1',
    employee_name: 'Nadia',
    description: null,
    total_amount: 6000,
    currency_code: 'IQD',
    status: 'submitted',
    notes: null,
    submitted_at: '2026-03-04T00:00:00Z',
    approved_at: null,
    approved_by_name: null,
    rejected_at: null,
    rejected_by_name: null,
    rejection_reason: null,
    audited_at: null,
    audited_by_name: null,
    audit_fail_reason: null,
    paid_at: null,
    paid_by_name: null,
    created_by_name: 'Nadia',
    journal_entry_id: null,
    created_at: '2026-03-04T00:00:00Z',
    reimbursement_account_id: null,
    project_id: null,
    project_code: null,
    project_name: null,
    funding_source: null,
    petty_cash_float_name: null,
    settlement_number: null,
    advance_number: null,
    receipt_pending: false,
    has_receipt: true,
    can_revise: false,
    department_review: null,
    can_assign_department: false,
    can_decide_department: false,
    lines: [line(1), line(2), line(3)],
    ...over,
  }
}

const APPROVER = { can_assign_department: true }
const ASSIGNEE = { can_decide_department: true, department_review: PENDING }

async function openClaim(c: Record<string, unknown>) {
  apiGet.mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith('/categories/mine') ? [] : c }),
  )
  const { default: ExpenseClaimDetail } = await import('../ExpenseClaimDetail')
  render(
    <MemoryRouter initialEntries={['/finance/expense-claims/claim-1']}>
      <ThemeProvider>
        <Routes>
          <Route path="/finance/expense-claims/:id" element={<ExpenseClaimDetail />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
  await screen.findAllByText('EXP-2026-0043')
}

const button = (name: string | RegExp) => screen.queryByRole('button', { name })
// the same lookup, but it throws when the button is not there (a test that presses it needs it to exist)
const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const loads = () =>
  apiGet.mock.calls.filter((c: unknown[]) => c[0] === '/finance/expense-claims/claim-1').length

function choose(name: string) {
  fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
  fireEvent.mouseDown(screen.getByText(name))
}

beforeEach(() => {
  apiGet.mockReset()
  apiPost.mockReset().mockResolvedValue({ data: {} })
  h.addToast.mockReset()
  perms = { 'finance.expenses.view': true, 'finance.expenses.approve': true }
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('an approver on a submitted claim, nobody assigned', () => {
  it('sees Assign to department beside Reject and Approve, and no review notice', async () => {
    await openClaim(claim(APPROVER))
    expect(button('Assign to department')).toBeInTheDocument()
    expect(button('Approve')).toBeEnabled()
    expect(screen.queryByTestId('department-review-notice')).toBeNull()
  })

  it('assigns the person chosen: the right call, a confirmation, and the claim is read again', async () => {
    await openClaim(claim(APPROVER))
    const before = loads()
    fireEvent.click(getButton('Assign to department'))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Assign EXP-2026-0043 to department')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Assign' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
    // an employee with no login could never open it
    expect(screen.queryByText('Nora Nologin')).toBeNull()
    fireEvent.mouseDown(screen.getByText('Omar Hassan'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Assign' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/assign-department', {
        employee_id: 'e2',
      })
    })
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Assigned to Omar Hassan',
      })
    })
    await waitFor(() => {
      expect(loads()).toBeGreaterThan(before)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("shows the server's own sentence when the assignment is refused, and keeps the picker open", async () => {
    apiPost.mockRejectedValue({
      response: {
        data: { error: { message: 'That employee has no login, so they cannot review it' } },
      },
    })
    await openClaim(claim(APPROVER))
    fireEvent.click(getButton('Assign to department'))
    choose('Sara Ali')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign' }))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'That employee has no login, so they cannot review it',
      })
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('an approver while the review is pending', () => {
  const pending = { ...APPROVER, department_review: PENDING }

  it('says who has it, and holds the final Approve back', async () => {
    await openClaim(claim(pending))
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent(
      'Assigned to Sara Ali by Adam Admin. The final approval waits for their review.',
    )
    expect(button('Approve')).toBeDisabled()
  })

  it('offers Reassign (not Assign) and Withdraw; withdrawing sends the right call', async () => {
    await openClaim(claim(pending))
    expect(button('Assign to department')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Reassign' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/finance/expense-claims/claim-1/withdraw-department',
        {},
      )
    })
  })

  it('reassigning offers everyone except the person who has it now', async () => {
    await openClaim(claim(pending))
    fireEvent.click(screen.getAllByRole('button', { name: 'Reassign' }).at(0) ?? document.body)
    fireEvent.click(screen.getByRole('button', { name: /search by name/i }))
    expect(screen.getByText('Omar Hassan')).toBeInTheDocument()
    expect(screen.queryByText('Sara Ali')).toBeNull()
  })

  it('gets no review buttons of their own when they are not the assignee', async () => {
    await openClaim(claim(pending))
    expect(button('Approve review')).toBeNull()
  })
})

describe('after the employee approved', () => {
  it('says so with their note, the final Approve is open again, and there is nothing to withdraw', async () => {
    await openClaim(
      claim({ ...APPROVER, department_review: APPROVED, can_assign_department: true }),
    )
    const notice = screen.getByTestId('department-review-notice')
    expect(notice).toHaveTextContent('Sara Ali approved this on')
    expect(notice).toHaveTextContent('Their note: Receipts match')
    expect(button('Approve')).toBeEnabled()
    expect(button('Withdraw')).toBeNull()
  })

  it('approving sends the ordinary approve call', async () => {
    await openClaim(claim({ department_review: APPROVED }))
    fireEvent.click(getButton('Approve'))
    // the note dialog comes first (migration 348); with no note typed the call is exactly the old one
    expect(apiPost).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/approve', {})
    })
  })
})

describe('the assigned employee', () => {
  beforeEach(() => {
    // usually no finance permission at all
    perms = {}
  })

  it('is asked to review: Approve review and Reject; no final Approve, no Assign', async () => {
    await openClaim(claim(ASSIGNEE))
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent(
      'Adam Admin asked you to review this before the final approval.',
    )
    expect(button('Approve review')).toBeEnabled()
    expect(button('Reject')).toBeInTheDocument()
    expect(button('Approve')).toBeNull()
    expect(button('Assign to department')).toBeNull()
    expect(button('Withdraw')).toBeNull()
  })

  it('approving the review sends the review call, not the final approve', async () => {
    await openClaim(claim(ASSIGNEE))
    fireEvent.click(getButton('Approve review'))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith(
        '/finance/expense-claims/claim-1/department-review/approve',
        {},
      )
    })
    expect(apiPost).not.toHaveBeenCalledWith(
      '/finance/expense-claims/claim-1/approve',
      expect.anything(),
    )
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Approved. It is back with the approvers',
      })
    })
  })

  it('rejects outright with a reason: the ordinary reject call', async () => {
    await openClaim(claim(ASSIGNEE))
    fireEvent.click(getButton('Reject'))
    const send = screen.getByRole('button', { name: 'Reject Claim' })
    expect(send).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText('Reason for rejection...'), {
      target: { value: 'Receipt is for another trip' },
    })
    fireEvent.click(send)
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/reject', {
        reason: 'Receipt is for another trip',
        lineFlags: [],
      })
    })
  })

  it("shows the server's sentence when the review is refused", async () => {
    apiPost.mockRejectedValue({
      response: {
        data: { error: { message: 'This claim is not waiting for your department review' } },
      },
    })
    await openClaim(claim(ASSIGNEE))
    fireEvent.click(getButton('Approve review'))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'This claim is not waiting for your department review',
      })
    })
  })
})

describe('everyone else, and every other status', () => {
  it('a viewer who may do nothing sees no review controls at all', async () => {
    perms = { 'finance.expenses.view': true }
    await openClaim(claim())
    for (const name of [
      'Assign to department',
      'Reassign',
      'Withdraw',
      'Approve review',
      'Approve',
      'Reject',
    ])
      expect(button(name)).toBeNull()
    expect(screen.queryByTestId('department-review-notice')).toBeNull()
  })

  it.each(['draft', 'approved', 'rejected', 'audited', 'posted', 'paid'])(
    'does not draw the review or the button on a %s claim, even if the server sent one',
    async (status) => {
      await openClaim(claim({ ...APPROVER, ...ASSIGNEE, status, can_assign_department: true }))
      expect(screen.queryByTestId('department-review-notice')).toBeNull()
      expect(button('Assign to department')).toBeNull()
      expect(button('Reassign')).toBeNull()
      expect(button('Approve review')).toBeNull()
    },
  )

  it('a refused plain approve now says why instead of looking like a dead button', async () => {
    apiPost.mockRejectedValue({
      response: {
        data: {
          error: {
            code: 'DEPT_REVIEW_PENDING',
            message: 'This is assigned to Sara Ali for a department review.',
          },
        },
      },
    })
    await openClaim(claim({ department_review: APPROVED }))
    fireEvent.click(getButton('Approve'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'This is assigned to Sara Ali for a department review.',
      })
    })
    // a refused approval keeps the dialog (and the note typed in it) open
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('reads in Arabic with no raw key on the page', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await openClaim(claim({ ...APPROVER, department_review: PENDING }))
    expect(document.body.textContent).not.toMatch(/deptReview\./)
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent('مراجعة القسم')
  })
})
