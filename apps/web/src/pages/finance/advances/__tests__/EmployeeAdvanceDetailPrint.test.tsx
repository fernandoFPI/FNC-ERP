// The Print button on the Finance advance page: a printed form of the advance with its dates, cashbox, cost center and
// balance, available to anyone who can open the page (printing changes nothing).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useCompanyStore } from '../../../../store/companyStore'

const apiGet = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: { get: (...a: unknown[]): unknown => apiGet(...a), post: vi.fn() },
}))
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: () => false, canAny: () => false, isSystemLevel: false }),
}))

const advance = {
  id: 'adv-1',
  advance_number: 'ADV-0007',
  employee_name: 'Nadia Saleh',
  purpose: 'Site fuel',
  project_id: 'p1',
  cost_center_id: 'cc1',
  amount: 200000,
  settled_amount: 50000,
  returned_amount: 0,
  outstanding_amount: 150000,
  currency_code: 'IQD',
  status: 'approved',
  cash_account_id: 'cash-1',
  advance_account_id: 'adv-acc-1',
  notes: null,
  rejection_reason: null,
  void_reason: null,
  journal_entry_id: null,
  created_at: '2026-03-01T00:00:00Z',
  submitted_at: '2026-03-01T01:00:00Z',
  approved_at: '2026-03-02T00:00:00Z',
  issued_at: '2026-03-03T00:00:00Z',
  cashbox_name: 'Erbil cashbox',
  cost_center_code: 'CC1',
  cost_center_name: 'Site office',
  project_code: 'PRJ-1',
  project_name: 'Tower',
  can_revise: false,
  settlements: [],
  returns: [],
}

beforeEach(() => {
  apiGet.mockReset()
  apiGet.mockImplementation((url: string) =>
    Promise.resolve({ data: url === '/finance/advances/adv-1' ? advance : [] }),
  )
  useCompanyStore.setState({ activeCompany: { id: 'c1', name: 'Nishtimani Yakam' } })
})

async function openPage() {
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

describe('EmployeeAdvanceDetail: Print', () => {
  it('offers Print without any edit, approve or issue right', async () => {
    await openPage()
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
  })

  it('opens the printed form with the advance, its project, cost center, cashbox and balance', async () => {
    await openPage()
    expect(screen.queryByTitle('ADV-0007')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    const html = screen.getByTitle('ADV-0007').getAttribute('srcdoc') ?? ''
    expect(html).toContain('ADV-0007')
    expect(html).toContain('Nadia Saleh')
    expect(html).toContain('Nishtimani Yakam')
    expect(html).toContain('200,000.00 IQD')
    expect(html).toContain('PRJ-1 — Tower')
    expect(html).toContain('CC1 · Site office')
    expect(html).toContain('Erbil cashbox')
    expect(html).toContain('Outstanding')
    expect(html).toContain('150,000.00 IQD')
    expect(html).toContain('Issued')
  })

  it('closes the print window with Cancel', async () => {
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTitle('ADV-0007')).not.toBeInTheDocument()
  })
})
