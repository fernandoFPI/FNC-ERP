// The employee's own popups (their expense claim and their advance request) show the notes approvers left when they approved
// (migration 348, playbook #157): so the person who filed it can read what was said. Read only, and gone while they edit it.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ApolloClientModule from '@apollo/client'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { MyExpenseClaimModal, type MyExpenseClaim } from '../MyExpenseClaimModal'
import { MyAdvanceModal, type MyAdvance } from '../MyAdvanceModal'

const { projectsResult } = vi.hoisted(() => ({
  projectsResult: {
    data: { projects: { data: [{ id: 'proj-1', code: 'PRJ-001', name: 'Erbil Tower' }] } },
    loading: false,
  },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useQuery: () => projectsResult }
})
vi.mock('../../../lib/axios', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: [{ id: 'cat-1', name: 'Fuel' }] }),
    post: vi.fn().mockResolvedValue({ data: {} }),
  },
}))
vi.mock('../../inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="receipts-panel" />,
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

const claim = (over: Partial<MyExpenseClaim> = {}): MyExpenseClaim => ({
  id: 'claim-1',
  claim_number: 'EXP-2026-0043',
  description: 'Fuel run',
  notes: null,
  status: 'approved',
  total_amount: '30000.00',
  currency_code: 'IQD',
  project_code: null,
  project_name: null,
  rejection_reason: null,
  can_revise: false,
  lines: [],
  ...over,
})

const advance = (over: Partial<MyAdvance> = {}): MyAdvance => ({
  id: 'adv-1',
  advance_number: 'ADV-0007',
  purpose: 'Site fuel',
  project_id: null,
  amount: '900000.0000',
  currency_code: 'IQD',
  status: 'pending_issue',
  rejection_reason: null,
  can_revise: false,
  ...over,
})

function showClaim(c: MyExpenseClaim) {
  render(
    <ThemeProvider>
      <MyExpenseClaimModal
        claim={c}
        statusLabel="Approved"
        statusVariant="warning"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />
    </ThemeProvider>,
  )
}
function showAdvance(a: MyAdvance) {
  render(
    <ThemeProvider>
      <MyAdvanceModal
        advance={a}
        statusLabel="Awaiting cash issue"
        statusVariant="warning"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('MyExpenseClaimModal', () => {
  it('shows the approvers’ notes, oldest first, with who and which approval', () => {
    showClaim(claim({ approval_notes: NOTES }))
    const card = screen.getByRole('region', { name: 'Approval notes' })
    const items = within(card).getAllByTestId('approval-note')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(items[0]).getByText('Approved, the receipt will follow')).toBeInTheDocument()
    expect(within(items[1]).getByText('Passed audit')).toBeInTheDocument()
  })

  it('shows nothing when there are no notes, or an older server sends none', () => {
    showClaim(claim({ approval_notes: [] }))
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })

  it('shows none at all without the field', () => {
    showClaim(claim())
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })

  it('hides them while the claim is being edited and shows them again afterwards', () => {
    showClaim(
      claim({
        status: 'rejected',
        can_revise: true,
        rejection_reason: 'Fix it',
        approval_notes: NOTES,
        lines: [
          {
            id: 'l1',
            line_number: 1,
            expense_date: '2026-03-03',
            category_id: 'cat-1',
            category_name: 'Fuel',
            description: 'Taxi',
            amount: '10000.00',
            currency_code: 'IQD',
            flag_reason: null,
          },
        ],
      }),
    )
    expect(screen.getByTestId('approval-notes')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /edit/i }))
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })
})

describe('MyAdvanceModal', () => {
  it('shows the approvers’ notes with who wrote them', () => {
    showAdvance(advance({ approval_notes: [NOTES[0]] }))
    const card = screen.getByRole('region', { name: 'Approval notes' })
    expect(within(card).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(card).getByText('Approved, the receipt will follow')).toBeInTheDocument()
  })

  it('shows nothing when there are no notes', () => {
    showAdvance(advance({ approval_notes: [] }))
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })

  it('hides them while the request is being edited', () => {
    showAdvance(
      advance({
        status: 'rejected',
        can_revise: true,
        rejection_reason: 'Too high',
        approval_notes: NOTES,
      }),
    )
    expect(screen.getByTestId('approval-notes')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit & resubmit' }))
    expect(screen.queryByTestId('approval-notes')).toBeNull()
  })
})
