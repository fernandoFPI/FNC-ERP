// The employee's own claim popup names the claim's city (migration 340) when it has one, and nothing when it has not.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { MyExpenseClaimModal, type MyExpenseClaim } from '../MyExpenseClaimModal'

vi.mock('../../../lib/axios', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn() },
}))
vi.mock('../../inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="receipts-panel" />,
}))

const base: MyExpenseClaim = {
  id: 'claim-1',
  claim_number: 'EXP-2026-0044',
  description: 'Fuel run',
  status: 'submitted',
  total_amount: '30000.00',
  currency_code: 'IQD',
  project_code: null,
  project_name: null,
  can_revise: false,
  lines: [],
}

function renderModal(claim: MyExpenseClaim) {
  render(
    <ThemeProvider>
      <MyExpenseClaimModal
        claim={claim}
        statusLabel="Submitted"
        statusVariant="neutral"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />
    </ThemeProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('MyExpenseClaimModal: city', () => {
  it('shows the city of the claim', () => {
    renderModal({ ...base, branch_id: 'br-1', branch_name: 'Erbil', branch_city: 'Erbil' })
    expect(screen.getByText('City: Erbil')).toBeInTheDocument()
  })

  it('shows the branch name and its city when they differ', () => {
    renderModal({ ...base, branch_id: 'br-2', branch_name: 'Main office', branch_city: 'Basra' })
    expect(screen.getByText('City: Main office — Basra')).toBeInTheDocument()
  })

  it('shows no city line for a claim made without one', () => {
    renderModal({ ...base, branch_id: null, branch_name: null, branch_city: null })
    expect(screen.queryByText(/^City:/)).not.toBeInTheDocument()
  })

  it('shows no city line when the popup was given no city fields at all', () => {
    renderModal(base)
    expect(screen.queryByText(/^City:/)).not.toBeInTheDocument()
  })
})
