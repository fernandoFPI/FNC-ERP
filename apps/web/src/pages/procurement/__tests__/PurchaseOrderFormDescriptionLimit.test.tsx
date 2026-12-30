// A purchase order line's description box stops at the limit the server enforces and says how much is left once the text is long, so a pasted
// specification no longer fails at Create with the database's own "value too long" (playbook #211).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'
import { PO_LINE_DESCRIPTION_MAX_LENGTH } from '../../../lib/poLineDescription'

const mockUseQuery = vi.fn()
const mockUseMutation = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (...args: unknown[]): unknown => mockUseMutation(...args),
    gql: actual.gql,
  }
})
vi.mock('../../../store/toastStore', () => ({ useToastStore: () => vi.fn() }))
vi.mock('../../../store/authStore', () => ({
  useAuthStore: (selector: (s: { user: { companyId: string } }) => unknown) =>
    selector({ user: { companyId: 'company-1' } }),
}))
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => vi.fn() }
})

beforeEach(() => {
  vi.clearAllMocks()
  mockUseQuery.mockReturnValue({ data: undefined, loading: false })
  mockUseMutation.mockReturnValue([vi.fn().mockResolvedValue({}), { loading: false }])
})

async function open() {
  const PurchaseOrderForm = (await import('../purchase-orders/PurchaseOrderForm')).default
  render(
    <MemoryRouter initialEntries={['/procurement/purchase-orders/new']}>
      <ThemeProvider>
        <PurchaseOrderForm />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const descriptionBox = () => screen.getByPlaceholderText('Description')

describe('the description box of a purchase order line', () => {
  it('refuses more characters than the server accepts', async () => {
    await open()
    expect(descriptionBox()).toHaveAttribute('maxlength', String(PO_LINE_DESCRIPTION_MAX_LENGTH))
  })

  it('shows no counter under a short description', async () => {
    await open()
    fireEvent.change(descriptionBox(), { target: { value: 'Steel pipe' } })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the counter once the text is long, and says when the limit is reached', async () => {
    await open()
    fireEvent.change(descriptionBox(), { target: { value: 'x'.repeat(1700) } })
    expect(screen.getByRole('status')).toHaveTextContent('1,700 / 2,000 characters')
    fireEvent.change(descriptionBox(), { target: { value: 'x'.repeat(2000) } })
    expect(screen.getByRole('status')).toHaveTextContent('The limit of 2,000 characters is reached')
  })
})
