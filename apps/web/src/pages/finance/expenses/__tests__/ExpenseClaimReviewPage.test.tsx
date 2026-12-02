// The page of the employee an expense claim was handed to for a first approval ("Assign to department", migration 339, playbook #143).
// They usually hold no finance permission and /finance needs finance.accounts.view, so this page lives at /expense-review/:id and the
// server's assignment is the only gate: the claim is readable by them only while their review is pending.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'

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

// The receipts panel talks to Apollo; what matters here is what the page asks it to show (read only, for this claim).
const attachmentProps = vi.hoisted(() => ({
  last: undefined as Record<string, unknown> | undefined,
  renders: 0,
}))
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: (props: Record<string, unknown>) => {
    attachmentProps.last = props
    attachmentProps.renders += 1
    return <div data-testid="receipts-panel" />
  },
}))

const PENDING = {
  employee_id: 'e1',
  employee_name: 'Sara Ali',
  status: 'pending',
  assigned_by_name: 'Adam Admin',
  assigned_at: '2026-03-05T08:00:00.000Z',
  decided_at: null,
  note: null,
}

function claim(over: Record<string, unknown> = {}) {
  return {
    id: 'claim-1',
    claim_number: 'EXP-2026-0043',
    employee_name: 'Nadia Owner',
    description: 'Site visit to Basra',
    total_amount: 30000,
    currency_code: 'IQD',
    status: 'submitted',
    notes: 'Paid in cash',
    project_code: 'PRJ-7',
    project_name: 'Bridge',
    department_review: PENDING,
    can_decide_department: true,
    lines: [
      {
        id: 'l1',
        line_number: 1,
        expense_date: '2026-03-01',
        category_name: 'Fuel',
        description: 'Diesel',
        amount: 20000,
        currency_code: 'IQD',
      },
      {
        id: 'l2',
        line_number: 2,
        expense_date: '2026-03-02',
        category_name: 'Meals',
        description: 'Lunch for the crew',
        amount: 10000,
        currency_code: 'IQD',
      },
    ],
    ...over,
  }
}

async function open() {
  const { default: ExpenseClaimReviewPage } = await import('../ExpenseClaimReviewPage')
  return render(
    <MemoryRouter initialEntries={['/expense-review/claim-1']}>
      <ThemeProvider>
        <Routes>
          <Route path="/expense-review/:id" element={<ExpenseClaimReviewPage />} />
          <Route path="/dashboard" element={<div>THE DASHBOARD</div>} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
// the same lookup, but it throws when the button is not there (a test that presses it needs it to exist)
const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
// the shared Textarea does not tie its label to the box, so it is found by its placeholder
const reasonBox = () => screen.getByPlaceholderText('Say what is wrong so they can fix it')

beforeEach(() => {
  attachmentProps.last = undefined
  attachmentProps.renders = 0
  apiGet.mockReset().mockResolvedValue({ data: claim() })
  apiPost.mockReset().mockResolvedValue({ data: {} })
  h.addToast.mockReset()
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('the claim city (migration 340)', () => {
  it('names the city beside the project when the claim has one', async () => {
    apiGet.mockResolvedValue({ data: claim({ branch_name: 'Main office', branch_city: 'Basra' }) })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(screen.getByText('City')).toBeInTheDocument()
    expect(screen.getByText('Main office — Basra')).toBeInTheDocument()
  })

  it('has no city block for a claim without one', async () => {
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(screen.queryByText('City')).not.toBeInTheDocument()
  })
})

describe('the claim assigned to me', () => {
  it('asks the server for this claim and shows who filed it, the total, the project and every line', async () => {
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(apiGet).toHaveBeenCalledWith('/finance/expense-claims/claim-1')
    expect(screen.getByText('Nadia Owner · IQD')).toBeInTheDocument()
    expect(screen.getByText('PRJ-7 · Bridge')).toBeInTheDocument()
    expect(screen.getByText('Site visit to Basra')).toBeInTheDocument()
    expect(screen.getByText('Diesel')).toBeInTheDocument()
    expect(screen.getByText('Lunch for the crew')).toBeInTheDocument()
    expect(screen.getByText('Fuel')).toBeInTheDocument()
  })

  it('says who asked them, and offers Approve review and Reject', async () => {
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(screen.getByTestId('department-review-notice')).toHaveTextContent(
      'Adam Admin asked you to review this before the final approval.',
    )
    expect(button('Approve review')).toBeEnabled()
    expect(button('Reject')).toBeInTheDocument()
    // nothing of the approvers' controls
    for (const name of ['Assign to department', 'Reassign', 'Withdraw', 'Approve'])
      expect(button(name)).toBeNull()
  })

  it("shows the claim's receipts, read only, so they can check them without any finance permission", async () => {
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(screen.getByTestId('receipts-panel')).toBeInTheDocument()
    expect(attachmentProps.last).toMatchObject({
      entityType: 'expense_claim',
      entityId: 'claim-1',
      readOnly: true,
    })
  })

  it('draws no receipts panel for a claim that is not theirs', async () => {
    apiGet.mockRejectedValue({ response: { status: 403 } })
    await open()
    await screen.findByText(
      'This claim is not waiting for your review, or you have already reviewed it.',
    )
    expect(screen.queryByTestId('receipts-panel')).toBeNull()
    expect(attachmentProps.renders).toBe(0)
  })

  it('shows no buttons when the server says they may not decide (already approved, say)', async () => {
    apiGet.mockResolvedValue({
      data: claim({
        can_decide_department: false,
        department_review: { ...PENDING, status: 'approved' },
      }),
    })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(button('Approve review')).toBeNull()
    expect(button('Reject')).toBeNull()
  })

  it('shows no buttons when the claim is no longer submitted, whatever the flag says', async () => {
    apiGet.mockResolvedValue({ data: claim({ status: 'approved' }) })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(button('Approve review')).toBeNull()
  })
})

describe('approving', () => {
  it('sends the review call, confirms, and says what happens next', async () => {
    await open()
    await screen.findByText('Review EXP-2026-0043')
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
    await screen.findByText(
      'You approved it. The claim is back with the approvers for the final approval.',
    )
    expect(h.addToast).toHaveBeenCalledWith({
      type: 'success',
      message: 'Approved. It is back with the approvers',
    })
    // the claim is no longer theirs to open: no buttons, and a way out
    expect(button('Approve review')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to the dashboard' }))
    expect(screen.getByText('THE DASHBOARD')).toBeInTheDocument()
  })

  it("shows the server's sentence when it is refused, and keeps the claim and its buttons", async () => {
    apiPost.mockRejectedValue({
      response: {
        data: { error: { message: 'This claim is not waiting for your department review' } },
      },
    })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    fireEvent.click(getButton('Approve review'))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'This claim is not waiting for your department review',
      })
    })
    expect(button('Approve review')).toBeEnabled()
    expect(screen.getByText('Diesel')).toBeInTheDocument()
  })

  it('falls back to a plain sentence when the server gave none', async () => {
    apiPost.mockRejectedValue(new Error('network'))
    await open()
    await screen.findByText('Review EXP-2026-0043')
    fireEvent.click(getButton('Approve review'))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'The action could not be completed',
      })
    })
  })
})

describe('rejecting outright', () => {
  async function openReject() {
    await open()
    await screen.findByText('Review EXP-2026-0043')
    fireEvent.click(getButton('Reject'))
  }

  it('asks for a reason first, and cannot send without one', async () => {
    await openReject()
    expect(reasonBox()).toBeInTheDocument()
    expect(screen.getByText('Reason for rejecting')).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Reject claim' })
    expect(send).toBeDisabled()
    fireEvent.change(reasonBox(), { target: { value: '   ' } })
    expect(send).toBeDisabled()
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('sends the ordinary reject call with the reason, then says it went back', async () => {
    await openReject()
    fireEvent.change(reasonBox(), { target: { value: '  Receipt is for another trip ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reject claim' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/reject', {
        reason: 'Receipt is for another trip',
      })
    })
    await screen.findByText('You rejected it. It went back to the person who filed it.')
    expect(h.addToast).toHaveBeenCalledWith({ type: 'success', message: 'Rejected' })
  })

  it('Cancel closes the reason box, forgets the reason and sends nothing', async () => {
    await openReject()
    fireEvent.change(reasonBox(), { target: { value: 'oops' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByPlaceholderText('Say what is wrong so they can fix it')).toBeNull()
    expect(apiPost).not.toHaveBeenCalled()
    fireEvent.click(getButton('Reject'))
    expect(reasonBox()).toHaveValue('')
  })

  it("shows the server's sentence on a refusal and keeps what was typed", async () => {
    apiPost.mockRejectedValue({
      response: { data: { error: { message: 'Claim is not in submitted or approved status' } } },
    })
    await openReject()
    fireEvent.change(reasonBox(), { target: { value: 'Too high' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reject claim' }))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Claim is not in submitted or approved status',
      })
    })
    expect(reasonBox()).toHaveValue('Too high')
  })
})

describe('a claim that is not theirs', () => {
  it('says so (the server refused to show it) and offers the way out', async () => {
    apiGet.mockRejectedValue({ response: { status: 403 } })
    await open()
    await screen.findByText(
      'This claim is not waiting for your review, or you have already reviewed it.',
    )
    expect(button('Approve review')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to the dashboard' }))
    expect(screen.getByText('THE DASHBOARD')).toBeInTheDocument()
  })

  it('shows the same while the claim is loading, not the buttons', async () => {
    let release: (v: unknown) => void = () => undefined
    apiGet.mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    await open()
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(button('Approve review')).toBeNull()
    await act(() => {
      release({ data: claim() })
      return Promise.resolve()
    })
    await screen.findByText('Review EXP-2026-0043')
  })

  it('reads in Arabic with no raw key on the page', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await open()
    await screen.findByText('مراجعة EXP-2026-0043')
    expect(document.body.textContent).not.toMatch(/deptReview\./)
    const lines = within(screen.getByRole('table'))
    expect(lines.getByText('المبلغ')).toBeInTheDocument()
  })
})
