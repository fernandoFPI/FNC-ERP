// Approval notes on the Finance advance page (migration 348, playbook #157): the manager's approve dialog has an optional note, it is
// sent with the approval, and the notes already left are shown with the advance for good. The server decides who may approve and what
// is saved; the page asks for the note and draws what it is given.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'

const apiGet = vi.fn()
const apiPost = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: {
    get: (...a: unknown[]): unknown => apiGet(...a),
    post: (...a: unknown[]): unknown => apiPost(...a),
  },
}))

let perms: Record<string, boolean> = {}
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({
    can: (key: string) => !!perms[key],
    canAny: () => false,
    isSystemLevel: false,
  }),
}))

const NOTES = [
  {
    id: 'n1',
    step: 'approve',
    note: 'OK for the site visit',
    created_at: '2026-12-03T13:37:23+00:00',
    author_name: 'Omar Hassan',
  },
  {
    id: 'n2',
    step: 'approve',
    note: 'Second look after the correction',
    created_at: '2026-12-04T09:15:00+00:00',
    author_name: 'Sara Ali',
  },
]

const advance = (over: Record<string, unknown> = {}) => ({
  id: 'adv-1',
  advance_number: 'ADV-0007',
  employee_name: 'Nadia Saleh',
  purpose: 'Site fuel',
  project_id: null,
  cost_center_id: null,
  amount: 200000,
  settled_amount: 0,
  returned_amount: 0,
  outstanding_amount: 200000,
  currency_code: 'IQD',
  status: 'pending_approval',
  cash_account_id: 'cash-1',
  advance_account_id: 'adv-acc-1',
  notes: null,
  rejection_reason: null,
  void_reason: null,
  journal_entry_id: null,
  created_at: '2026-03-01T00:00:00Z',
  submitted_at: null,
  approved_at: null,
  issued_at: null,
  cashbox_name: null,
  project_code: null,
  project_name: null,
  can_revise: false,
  approval_notes: [],
  settlements: [],
  returns: [],
  ...over,
})

async function openPage(over: Record<string, unknown> = {}) {
  const current = advance(over)
  apiGet.mockImplementation((url: string) => {
    if (url === '/finance/advances/adv-1') return Promise.resolve({ data: current })
    if (url === '/projects') return Promise.resolve({ data: { data: [] } })
    return Promise.resolve({ data: [] })
  })
  const { default: EmployeeAdvanceDetail } = await import('../EmployeeAdvanceDetail')
  render(
    <MemoryRouter initialEntries={['/finance/advances/adv-1']}>
      <ThemeProvider>
        <Routes>
          <Route path="/finance/advances/:id" element={<EmployeeAdvanceDetail />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
  await screen.findAllByText('ADV-0007')
}

function must(name: string | RegExp): HTMLElement {
  return screen.getByRole('button', { name })
}
const noteBox = (): HTMLTextAreaElement =>
  screen.getByPlaceholderText(/approved, the receipt will follow/i)
// The approve dialog on this page is drawn by the page itself (not the shared Modal), so find it by its heading.
const approveDialog = () => {
  const heading = screen.getByText('Approve Advance')
  const card = heading.parentElement
  if (!card) throw new Error('no approve dialog')
  return card
}
const toasts = () => useToastStore.getState().toasts.map((t) => `${t.variant}: ${t.message}`)

beforeEach(() => {
  apiGet.mockReset()
  apiPost.mockReset().mockResolvedValue({ data: {} })
  perms = { 'finance.advances.approve': true }
  useToastStore.setState({ toasts: [] })
})

describe('the approve dialog', () => {
  it('has the optional note box, and says the note stays with the advance', async () => {
    await openPage()
    fireEvent.click(must('Approve'))
    expect(within(approveDialog()).getByText('Note (optional)')).toBeInTheDocument()
    expect(
      within(approveDialog()).getByText(/stays with this document for good/i),
    ).toBeInTheDocument()
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('sends the note typed (trimmed) with the approval, and closes once it went through', async () => {
    await openPage()
    fireEvent.click(must('Approve'))
    fireEvent.change(noteBox(), { target: { value: '  OK for the site visit  ' } })
    fireEvent.click(within(approveDialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/advances/adv-1/approve', {
        note: 'OK for the site visit',
      })
    })
    await waitFor(() => {
      expect(screen.queryByText('Approve Advance')).toBeNull()
    })
  })

  it('with no note typed the call is exactly the old one, with no note key', async () => {
    await openPage()
    fireEvent.click(must('Approve'))
    fireEvent.change(noteBox(), { target: { value: '   ' } })
    fireEvent.click(within(approveDialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalledWith('/finance/advances/adv-1/approve', {})
    })
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it('a refused approval keeps the dialog open with the note typed, and shows the reason', async () => {
    apiPost.mockRejectedValue({
      response: {
        data: {
          error: {
            message: 'The note is 1,001 characters, the limit is 1,000. Please shorten it.',
          },
        },
      },
    })
    await openPage()
    fireEvent.click(must('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'Keep me' } })
    fireEvent.click(within(approveDialog()).getByRole('button', { name: 'Approve' }))
    await waitFor(() => {
      expect(toasts()).toContain(
        'danger: The note is 1,001 characters, the limit is 1,000. Please shorten it.',
      )
    })
    expect(screen.getByText('Approve Advance')).toBeInTheDocument()
    expect(noteBox().value).toBe('Keep me')
  })

  it('Cancel approves nothing, and the next opening starts with an empty box', async () => {
    await openPage()
    fireEvent.click(must('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'first time' } })
    fireEvent.click(within(approveDialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Approve Advance')).toBeNull()
    expect(apiPost).not.toHaveBeenCalled()
    fireEvent.click(must('Approve'))
    expect(noteBox().value).toBe('')
  })

  it('the note box holds at most the limit', async () => {
    await openPage()
    fireEvent.click(must('Approve'))
    fireEvent.change(noteBox(), { target: { value: 'x'.repeat(1200) } })
    expect(noteBox().value).toHaveLength(1000)
  })
})

describe('the notes already left', () => {
  it('shows them with the advance, oldest first, with who wrote them', async () => {
    await openPage({ status: 'pending_issue', approval_notes: NOTES })
    const card = screen.getByRole('region', { name: 'Approval notes' })
    const items = within(card).getAllByTestId('approval-note')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(items[0]).getByText('OK for the site visit')).toBeInTheDocument()
    expect(within(items[1]).getByText('Sara Ali')).toBeInTheDocument()
    expect(within(items[1]).getByText('Second look after the correction')).toBeInTheDocument()
  })

  it('keeps showing them after the advance is issued and settled', async () => {
    for (const status of ['pending_issue', 'approved', 'partially_settled', 'settled']) {
      cleanup()
      await openPage({ status, approval_notes: NOTES })
      expect(screen.getAllByTestId('approval-note')).toHaveLength(2)
    }
  })

  it('draws no card when there are none, or when an older server sends none', async () => {
    await openPage({ approval_notes: [] })
    expect(screen.queryByTestId('approval-notes')).toBeNull()
    cleanup()
    await openPage({ approval_notes: undefined })
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })
})
