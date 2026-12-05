// Approval notes on the expense claim page (migration 348, playbook #157): Approve and Pass Audit each open a dialog with an optional
// note, the note is sent with the approval, and the notes already left are shown with the claim. The server decides who may approve
// or audit and what is saved; the page asks for the note and draws what it is given.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react'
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

const NOTES = [
  {
    id: 'n1',
    step: 'approve',
    note: 'Approved, the receipt will follow',
    created_at: '2026-12-03T13:37:23+00:00',
    author_name: 'Omar Hassan',
  },
  {
    id: 'n2',
    step: 'pass_audit',
    note: 'Audit is clean',
    created_at: '2026-12-04T09:15:00+00:00',
    author_name: 'Sara Ali',
  },
]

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
    approval_notes: [],
    lines: [
      {
        id: 'l1',
        line_number: 1,
        expense_date: '2026-03-01',
        category_id: 'cat-1',
        category_name: 'Fuel',
        account_code: '5700',
        account_name: 'Fuel expense',
        description: 'Item 1',
        amount: 6000,
        currency_code: 'IQD',
        flag_reason: null,
        flagged_by_name: null,
        flag_addressed_at: null,
        flag_resolved_at: null,
      },
    ],
    ...over,
  }
}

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

const getButton = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog')
const noteBox = (): HTMLTextAreaElement =>
  screen.getByPlaceholderText(/approved, the receipt will follow/i)
const loads = () =>
  apiGet.mock.calls.filter((c: unknown[]) => c[0] === '/finance/expense-claims/claim-1').length

beforeEach(() => {
  apiGet.mockReset()
  apiPost.mockReset().mockResolvedValue({ data: {} })
  h.addToast.mockReset()
  perms = {
    'finance.expenses.view': true,
    'finance.expenses.approve': true,
    'finance.expenses.audit': true,
  }
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('Approve', () => {
  it('opens a dialog named for the claim instead of approving at once', async () => {
    await openClaim(claim())
    fireEvent.click(getButton('Approve'))
    expect(screen.getByRole('dialog', { name: 'Approve EXP-2026-0043' })).toBeInTheDocument()
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('sends the note typed (trimmed) with the approval, reads the claim again and closes the dialog', async () => {
    await openClaim(claim())
    const before = loads()
    fireEvent.click(getButton('Approve'))
    fireEvent.change(noteBox(), { target: { value: '  Approved, the receipt will follow  ' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/approve', {
        note: 'Approved, the receipt will follow',
      })
    })
    await waitFor(() => {
      expect(loads()).toBeGreaterThan(before)
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('with no note typed the call is exactly the old one, with no note key', async () => {
    await openClaim(claim())
    fireEvent.click(getButton('Approve'))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/approve', {})
    })
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it('a refused approval keeps the dialog open with the note, and shows the server sentence', async () => {
    apiPost.mockRejectedValue({
      response: {
        data: {
          error: {
            message: 'The note is 1,001 characters, the limit is 1,000. Please shorten it.',
          },
        },
      },
    })
    await openClaim(claim())
    fireEvent.click(getButton('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'Keep me' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(h.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'The note is 1,001 characters, the limit is 1,000. Please shorten it.',
      })
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(noteBox().value).toBe('Keep me')
  })

  it('Cancel approves nothing, and the next opening starts with an empty box', async () => {
    await openClaim(claim())
    fireEvent.click(getButton('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'first time' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(apiPost).not.toHaveBeenCalled()
    fireEvent.click(getButton('Approve'))
    expect(noteBox().value).toBe('')
  })

  it('stays held back while the claim is waiting for a department review, as before', async () => {
    await openClaim(
      claim({
        can_assign_department: true,
        department_review: { employee_id: 'e1', employee_name: 'Sara Ali', status: 'pending' },
      }),
    )
    expect(getButton('Approve')).toBeDisabled()
  })
})

describe('Pass Audit', () => {
  it('opens its own dialog, and sends the note to pass-audit', async () => {
    await openClaim(claim({ status: 'approved' }))
    fireEvent.click(getButton('Pass Audit'))
    expect(screen.getByRole('dialog', { name: 'Pass audit for EXP-2026-0043' })).toBeInTheDocument()
    fireEvent.change(noteBox(), { target: { value: 'Audit is clean' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Pass Audit' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/pass-audit', {
        note: 'Audit is clean',
      })
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('with no note it sends the old empty call', async () => {
    await openClaim(claim({ status: 'approved' }))
    fireEvent.click(getButton('Pass Audit'))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Pass Audit' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/expense-claims/claim-1/pass-audit', {})
    })
  })

  it('stays disabled, and opens nothing, while the receipt that was promised has not been attached', async () => {
    await openClaim(claim({ status: 'approved', receipt_pending: true, has_receipt: false }))
    expect(getButton('Pass Audit')).toBeDisabled()
    fireEvent.click(getButton('Pass Audit'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Fail Audit is unchanged: its own reason dialog, with no note box', async () => {
    await openClaim(claim({ status: 'approved' }))
    fireEvent.click(getButton('Fail Audit'))
    expect(screen.queryByPlaceholderText(/approved, the receipt will follow/i)).toBeNull()
  })
})

describe('the notes already left', () => {
  it('shows them with the claim, oldest first, with who wrote them and at which approval', async () => {
    await openClaim(claim({ status: 'audited', approval_notes: NOTES }))
    const card = screen.getByRole('region', { name: 'Approval notes' })
    const items = within(card).getAllByTestId('approval-note')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(items[0]).getByText('Approved')).toBeInTheDocument()
    expect(within(items[0]).getByText('Approved, the receipt will follow')).toBeInTheDocument()
    expect(within(items[1]).getByText('Sara Ali')).toBeInTheDocument()
    expect(within(items[1]).getByText('Passed audit')).toBeInTheDocument()
    expect(within(items[1]).getByText('Audit is clean')).toBeInTheDocument()
  })

  it('keeps showing them after the claim moves on, in every later status', async () => {
    for (const status of ['approved', 'audited', 'posted', 'paid']) {
      cleanup()
      await openClaim(claim({ status, approval_notes: NOTES }))
      expect(screen.getAllByTestId('approval-note')).toHaveLength(2)
    }
  })

  it('draws no card at all when there are none, or when an older server sends none', async () => {
    await openClaim(claim({ approval_notes: [] }))
    expect(screen.queryByTestId('approval-notes')).toBeNull()
    cleanup()
    const { approval_notes: omitted, ...withoutField } = claim()
    expect(omitted).toEqual([])
    await openClaim(withoutField)
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })

  it('has no way to edit or remove a note', async () => {
    await openClaim(claim({ approval_notes: NOTES }))
    const card = screen.getByRole('region', { name: 'Approval notes' })
    expect(within(card).queryAllByRole('button')).toHaveLength(0)
  })

  it('reads in Arabic with no raw key, in the dialog and in the card', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await openClaim(claim({ approval_notes: NOTES }))
    expect(screen.getByRole('region', { name: 'ملاحظات الاعتماد' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('fin.expDetail.approve') }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('ملاحظة (اختيارية)')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/approvalNotes\.|fin\.expDetail\./)
  })
})
