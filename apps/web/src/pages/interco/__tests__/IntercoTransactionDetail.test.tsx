// The Post button of an inter-company transaction follows the server's rule: BOTH companies must have approved
// and both posting accounts must be chosen (playbook #168). It used to need only one company's approval.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MockedProvider } from '@apollo/client/testing'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useAuthStore } from '../../../store/authStore'
import { INTERCO_TRANSACTION_QUERY } from '../../../graphql/interco'
import IntercoTransactionDetail from '../transactions/IntercoTransactionDetail'

const base = {
  id: 'tx-1',
  reference: 'IT-0001',
  transactionType: 'service_charge',
  fromCompanyId: 'co-a',
  fromCompanyName: 'Factory',
  toCompanyId: 'co-b',
  toCompanyName: 'Watanyia',
  amount: 1000,
  currencyCode: 'IQD',
  description: null,
  fromAccountId: 'acc-a',
  fromAccountName: 'Revenue',
  toAccountId: 'acc-b',
  toAccountName: 'Expense',
  status: 'pending',
  postedAt: null,
  postedBy: null,
  fromJournalId: null,
  toJournalId: null,
  createdAt: '2026-12-10T08:00:00Z',
  fromCompanyApprovedBy: null,
  fromCompanyApprovedAt: null,
  toCompanyApprovedBy: null,
  toCompanyApprovedAt: null,
}

function show(over: Record<string, unknown>) {
  useAuthStore.setState({
    isAuthenticated: true,
    user: {
      id: 'u1',
      email: 'u1@test.com',
      mfaEnabled: false,
      role: 'system_admin',
      companyId: 'co-a',
      permissions: {},
      profileCompleted: true,
    } as never,
  })
  const mock = {
    request: { query: INTERCO_TRANSACTION_QUERY, variables: { id: 'tx-1' } },
    result: { data: { intercoTransaction: { ...base, ...over } } },
  }
  return render(
    <MockedProvider mocks={[mock] as never} addTypename={false}>
      <MemoryRouter initialEntries={['/interco/transactions/tx-1']}>
        <ThemeProvider>
          <Routes>
            <Route path="/interco/transactions/:id" element={<IntercoTransactionDetail />} />
          </Routes>
        </ThemeProvider>
      </MemoryRouter>
    </MockedProvider>,
  )
}

afterEach(() => {
  useAuthStore.setState({ user: null, isAuthenticated: false })
})

const approved = { fromCompanyApprovedBy: 'u1', fromCompanyApprovedAt: '2026-12-10T09:00:00Z' }
const approvedTo = { toCompanyApprovedBy: 'u2', toCompanyApprovedAt: '2026-12-10T10:00:00Z' }

describe('Post on an inter-company transaction', () => {
  it('waits for both companies: with only the from-company approved there is no Post button, and it says why', async () => {
    show({ ...approved })
    expect(await screen.findByText('Awaiting approval from both companies')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^post$/i })).not.toBeInTheDocument()
  })

  it('waits for both companies: with only the to-company approved there is no Post button either', async () => {
    show({ ...approvedTo })
    expect(await screen.findByText('Awaiting approval from both companies')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^post$/i })).not.toBeInTheDocument()
  })

  it('offers Post once both companies have approved and both accounts are chosen', async () => {
    show({ ...approved, ...approvedTo })
    expect(await screen.findByRole('button', { name: /^post$/i })).toBeInTheDocument()
    expect(screen.queryByText('Awaiting approval from both companies')).not.toBeInTheDocument()
  })

  it('still asks for the posting accounts after both approvals', async () => {
    show({ ...approved, ...approvedTo, toAccountId: null, toAccountName: null })
    expect(
      await screen.findByText('Awaiting posting account selection from both companies'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^post$/i })).not.toBeInTheDocument()
  })
})
