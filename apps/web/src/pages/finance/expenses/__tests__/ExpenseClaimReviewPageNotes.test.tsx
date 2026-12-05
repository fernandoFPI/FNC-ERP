// The page of the employee a claim was handed to for a first approval shows the notes approvers already left on it
// (migration 348, playbook #157), read only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'

const apiGet = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: {
    get: (...a: unknown[]): unknown => apiGet(...a),
    post: vi.fn().mockResolvedValue({ data: {} }),
  },
}))
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: () => void }) => unknown) =>
    selector({ addToast: vi.fn() }),
}))
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="receipts-panel" />,
}))

function claim(over: Record<string, unknown> = {}) {
  return {
    id: 'claim-1',
    claim_number: 'EXP-2026-0043',
    employee_name: 'Nadia Owner',
    description: 'Site visit to Basra',
    total_amount: 30000,
    currency_code: 'IQD',
    status: 'submitted',
    notes: null,
    project_code: null,
    project_name: null,
    department_review: {
      employee_id: 'e1',
      employee_name: 'Sara Ali',
      status: 'pending',
      assigned_by_name: 'Adam Admin',
      assigned_at: '2026-03-05T08:00:00.000Z',
      decided_at: null,
      note: null,
    },
    can_decide_department: true,
    lines: [
      {
        id: 'l1',
        line_number: 1,
        expense_date: '2026-03-01',
        category_name: 'Fuel',
        description: 'Diesel',
        amount: 30000,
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
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  apiGet.mockReset()
})

describe('ExpenseClaimReviewPage: the approval notes', () => {
  it('shows the notes already left, with who wrote them, read only', async () => {
    apiGet.mockResolvedValue({
      data: claim({
        approval_notes: [
          {
            id: 'n1',
            step: 'approve',
            note: 'Checked the amounts',
            created_at: '2026-03-04T09:00:00+00:00',
            author_name: 'Omar Hassan',
          },
        ],
      }),
    })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    const card = screen.getByRole('region', { name: 'Approval notes' })
    expect(within(card).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(card).getByText('Checked the amounts')).toBeInTheDocument()
    expect(within(card).queryAllByRole('button')).toHaveLength(0)
  })

  it('draws no card when there are none', async () => {
    apiGet.mockResolvedValue({ data: claim({ approval_notes: [] }) })
    await open()
    await screen.findByText('Review EXP-2026-0043')
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })
})
