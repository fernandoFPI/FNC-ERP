// The Requisitions list, expense claims: an Amount column and a total line that are for the SYSTEM ADMIN only (a company admin and everyone
// else do not get them). The total is one sum per currency (never added across currencies), and rejected and draft claims are not an amount
// anyone is claiming, so they are left out of it (as on the expense dashboard). Requisitions have no total of their own: a dash.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

const REQUISITION = {
  id: 'req-1',
  requisition_number: 'REQ-2026-0001',
  status: 'pending_approval',
  priority: 'low',
  purpose: 'stock',
  delivery_destination: 'inventory',
  project_id: null,
  projectName: null,
  branch_id: null,
  branch_name: null,
  organizer_id: 'u1',
  organizerName: 'Olivia Organizer',
  notes: null,
  created_at: '2026-03-02T10:00:00.000Z',
  updated_at: '2026-03-02T10:00:00.000Z',
  itemSearchText: null,
}
// one stable result for every query on the page
const stable = {
  data: { requisitions: [REQUISITION], myRequisitionApprovalQueue: [], projects: { data: [] } },
  loading: false,
  refetch: vi.fn(),
}
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => stable,
    useSubscription: () => ({ data: undefined, loading: false }),
    gql: actual.gql,
  }
})
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => vi.fn() }
})

const apiGet = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: { get: (...a: unknown[]): unknown => apiGet(...a), post: vi.fn() },
}))
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: () => false, canAny: () => false, isSystemLevel: false }),
}))
let role = 'system_admin'
vi.mock('../../../../store/authStore', () => ({
  useAuthStore: (selector: (s: { user: { id: string; role: string } }) => unknown) =>
    selector({ user: { id: 'user-me', role } }),
}))

const claim = (over: Record<string, unknown>) => ({
  id: 'c-x',
  claim_number: 'EXP-2026-0001',
  employee_name: 'Nadia Saleh',
  employee_id: 'emp-1',
  total_amount: 100,
  currency_code: 'USD',
  status: 'submitted',
  project_code: null,
  project_name: null,
  project_id: null,
  description: null,
  created_at: '2026-03-01T10:00:00.000Z',
  updated_at: null,
  ...over,
})
let claims: unknown[] = []

async function mount() {
  const RequisitionsPage = (await import('../RequisitionsPage')).default
  return render(
    <MemoryRouter initialEntries={['/procurement/requisitions']}>
      <ThemeProvider>
        <RequisitionsPage />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing: ${what}`)
  return value
}
const amountHeader = () => screen.queryByRole('columnheader', { name: 'Amount' })
const totalBox = () => screen.queryByTestId('expense-total')

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.clearAllMocks()
  role = 'system_admin'
  claims = [
    claim({
      id: 'c1',
      claim_number: 'EXP-2026-0001',
      total_amount: 1000,
      currency_code: 'USD',
      status: 'submitted',
    }),
    claim({
      id: 'c2',
      claim_number: 'EXP-2026-0002',
      total_amount: 500,
      currency_code: 'USD',
      status: 'approved',
    }),
    // a third currency in the middle of the list, so a total that is merely reversed instead of sorted is noticed
    claim({
      id: 'c7',
      claim_number: 'EXP-2026-0007',
      total_amount: 300,
      currency_code: 'EUR',
      status: 'approved',
    }),
    claim({
      id: 'c3',
      claim_number: 'EXP-2026-0003',
      total_amount: 9999,
      currency_code: 'USD',
      status: 'rejected',
    }),
    claim({
      id: 'c4',
      claim_number: 'EXP-2026-0004',
      total_amount: 200,
      currency_code: 'USD',
      status: 'draft',
    }),
    claim({
      id: 'c5',
      claim_number: 'EXP-2026-0005',
      total_amount: 150000,
      currency_code: 'IQD',
      status: 'paid',
    }),
    claim({
      id: 'c6',
      claim_number: 'EXP-2026-0006',
      total_amount: 50000,
      currency_code: 'IQD',
      status: 'submitted',
    }),
  ]
  apiGet.mockImplementation((url: string) => {
    if (url === '/finance/expense-claims/mine') return Promise.resolve({ data: claims })
    return Promise.resolve({ data: [] })
  })
})

describe('the system admin', () => {
  it('has an Amount column, with each claim in its own currency and a dash for a requisition', async () => {
    await mount()
    await screen.findByText('EXP-2026-0001')
    expect(amountHeader()).toBeInTheDocument()
    const row = (n: string) => screen.getByText(n).closest('tr') as HTMLElement
    expect(within(row('EXP-2026-0001')).getByText(/1,000/)).toBeInTheDocument()
    expect(within(row('EXP-2026-0001')).getByText('USD')).toBeInTheDocument()
    expect(within(row('EXP-2026-0005')).getByText(/150,000/)).toBeInTheDocument()
    expect(within(row('EXP-2026-0005')).getByText('IQD')).toBeInTheDocument()
    // a requisition has no total of its own: a dash in the Amount cell (the same column as the heading)
    const headers = screen.getAllByRole('columnheader')
    const at = headers.indexOf(must(amountHeader(), 'the Amount heading'))
    expect(at).toBeGreaterThan(-1)
    expect(within(row('REQ-2026-0001')).getAllByRole('cell')[at]).toHaveTextContent('—')
    expect(within(row('EXP-2026-0001')).getAllByRole('cell')[at]).toHaveTextContent(/1,000\s*USD/)
  })

  it('sees one total per currency, leaving out rejected and draft claims and never adding across currencies', async () => {
    await mount()
    await screen.findByText('EXP-2026-0001')
    const box = totalBox()
    expect(box).not.toBeNull()
    expect(box).toHaveTextContent('Expense total (rejected and draft claims left out):')
    // USD: 1,000 + 500 (the rejected 9,999 and the draft 200 are left out), IQD: 150,000 + 50,000, EUR: 300
    expect(box).toHaveTextContent(/1,500\s*USD/)
    expect(box).toHaveTextContent(/200,000\s*IQD/)
    expect(box).not.toHaveTextContent('9,999')
    expect(box).not.toHaveTextContent('11,699')
    // sorted by currency, so the line never reorders
    const text = must(box?.textContent, 'the total text')
    expect(text.indexOf('EUR')).toBeGreaterThan(-1)
    expect(text.indexOf('EUR')).toBeLessThan(text.indexOf('IQD'))
    expect(text.indexOf('IQD')).toBeLessThan(text.indexOf('USD'))
  })

  it('the total follows the filtered list: a search that leaves only IQD claims leaves only the IQD total', async () => {
    await mount()
    await screen.findByText('EXP-2026-0001')
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'EXP-2026-0005' } })
    await waitFor(() => {
      expect(screen.queryByText('EXP-2026-0001')).toBeNull()
    })
    expect(totalBox()).toHaveTextContent(/150,000\s*IQD/)
    expect(totalBox()).not.toHaveTextContent('USD')
  })

  it('has no total line when the list holds no counted claim', async () => {
    claims = [claim({ id: 'c3', claim_number: 'EXP-2026-0003', status: 'rejected' })]
    await mount()
    await screen.findByText('EXP-2026-0003')
    expect(totalBox()).toBeNull()
  })
})

describe('everyone who is not the system admin', () => {
  it.each(['company_admin', 'user'])(
    'a %s gets neither the Amount column nor the total',
    async (r) => {
      role = r
      await mount()
      await screen.findByText('EXP-2026-0001')
      expect(amountHeader()).toBeNull()
      expect(totalBox()).toBeNull()
    },
  )
})

describe('in Arabic', () => {
  it('the column heading and the total line are translated', async () => {
    await i18n.changeLanguage('ar')
    try {
      await mount()
      await screen.findByText('EXP-2026-0001')
      expect(totalBox()).not.toBeNull()
      expect(totalBox()).not.toHaveTextContent('Expense total')
      expect(totalBox()).not.toHaveTextContent('req.list')
      expect(screen.queryByRole('columnheader', { name: 'Amount' })).toBeNull()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
