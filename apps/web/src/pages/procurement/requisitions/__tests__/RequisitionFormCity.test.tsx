// Purpose: Expense on the New Requisition form carries an optional City: one of the company's branches (migration 340,
// playbook #146). Only an expense has the box; it lists the company's ACTIVE branches; the request goes to
// POST /finance/expense-claims/request-self with branch_id when a city was chosen and without the key when not.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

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

const apiPost = vi.fn()
const apiGet = vi.fn()
vi.mock('../../../../lib/axios', () => ({
  api: {
    post: (...a: unknown[]): unknown => apiPost(...a),
    get: (...a: unknown[]): unknown => apiGet(...a),
  },
}))

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => vi.fn() }
})

const t = (key: string) => i18n.t(key)

let FormLazy: React.ComponentType = () => null
function mount() {
  return render(
    <MemoryRouter initialEntries={['/procurement/requisitions/new']}>
      <ThemeProvider>
        <FormLazy />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

interface Branch {
  id: string
  name: string
  city?: string | null
  isActive: boolean
}
let branches: Branch[] = []
const emptyResult = { data: undefined, loading: false }
const projectsResult = {
  data: { projects: { data: [{ id: 'proj-1', code: 'PRJ-001', name: 'Erbil Tower' }] } },
  loading: false,
}

beforeEach(async () => {
  vi.clearAllMocks()
  useToastStore.setState({ toasts: [] })
  branches = [
    { id: 'br-erbil', name: 'Erbil', city: 'Erbil', isActive: true },
    { id: 'br-main', name: 'Main office', city: 'Basra', isActive: true },
    { id: 'br-old', name: 'Closed office', city: 'Mosul', isActive: false },
  ]
  mockUseQuery.mockImplementation(
    (doc: { definitions?: { kind?: string; name?: { value?: string } }[] }) => {
      const op = doc.definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
      if (op === 'Projects') return projectsResult
      if (op === 'CompanyBranches') return { data: { companyBranches: branches }, loading: false }
      return emptyResult
    },
  )
  mockUseMutation.mockReturnValue([vi.fn(), { loading: false }])
  apiPost.mockResolvedValue({ data: { id: 'claim-1', lines: [{ id: 'line-1' }] } })
  apiGet.mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/finance/expense-claims/categories/mine' ? [{ id: 'cat-1', name: 'Fuel' }] : [],
    }),
  )
  FormLazy = (await import('../RequisitionForm')).default
})

const choose = (name: string) => {
  fireEvent.click(screen.getByRole('radio', { name }))
}
// The city box is the shared searchable picker, not a native select: it shows its current choice (the empty choice reads
// "Select city…"), opens when that text is clicked and takes a choice on mouse down.
const cityBoxText = () => screen.queryByText(t('req.form.selectCity'))
const openCity = () => {
  const shown = cityBoxText()
  if (!shown) throw new Error('no City box on the form')
  fireEvent.click(shown)
}
const pickCity = (label: string) => {
  openCity()
  fireEvent.mouseDown(screen.getByText(label))
}

async function fillOneExpenseLine(container: HTMLElement) {
  // The categories arrive from the mocked self-service list; the line's box shows "— Category —" until one is chosen.
  fireEvent.click(screen.getByText(t('req.form.category2')))
  fireEvent.mouseDown(await screen.findByText('Fuel'))
  const amount = container.querySelector<HTMLInputElement>('input[type="number"]')
  if (!amount) throw new Error('no amount box')
  fireEvent.change(amount, { target: { value: '15000' } })
}
const create = () => {
  fireEvent.click(screen.getByRole('button', { name: /create requisition/i }))
}
const requestSelfBody = (): Record<string, unknown> => {
  const call = (apiPost.mock.calls as [string, Record<string, unknown>][]).find(
    ([url]) => url === '/finance/expense-claims/request-self',
  )
  if (!call) throw new Error('request-self was not called')
  return call[1]
}

describe('RequisitionForm: City on an expense', () => {
  it('has a City box in Requisition Details for an expense, with no city chosen to begin with', () => {
    mount()
    choose(t('req.form.expense'))
    expect(screen.getByText(t('req.form.city'))).toBeInTheDocument()
    expect(cityBoxText()).toBeInTheDocument()
  })

  it("lists the company's active branches only", () => {
    mount()
    choose(t('req.form.expense'))
    openCity()
    expect(screen.getByText('Erbil')).toBeInTheDocument()
    // a branch named differently from its city shows both
    expect(screen.getByText('Main office — Basra')).toBeInTheDocument()
    expect(screen.queryByText(/Closed office/)).not.toBeInTheDocument()
  })

  it('is not asked for any other purpose', () => {
    mount()
    expect(cityBoxText()).not.toBeInTheDocument()
    choose(t('req.form.advance'))
    expect(screen.queryByText(t('req.form.city'))).not.toBeInTheDocument()
    expect(cityBoxText()).not.toBeInTheDocument()
    choose(t('req.form.generalStock'))
    expect(screen.queryByText(t('req.form.city'))).not.toBeInTheDocument()
    expect(cityBoxText()).not.toBeInTheDocument()
  })

  it('is not drawn when the company has no branches', () => {
    branches = []
    mount()
    choose(t('req.form.expense'))
    expect(screen.queryByText(t('req.form.city'))).not.toBeInTheDocument()
    expect(cityBoxText()).not.toBeInTheDocument()
  })

  it('shows the chosen city in the box', () => {
    mount()
    choose(t('req.form.expense'))
    pickCity('Main office — Basra')
    expect(cityBoxText()).not.toBeInTheDocument()
    expect(screen.getByText('Main office — Basra')).toBeInTheDocument()
  })

  it('sends the chosen branch as branch_id', async () => {
    const { container } = mount()
    choose(t('req.form.expense'))
    await fillOneExpenseLine(container)
    pickCity('Main office — Basra')
    create()
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalled()
    })
    expect(requestSelfBody().branch_id).toBe('br-main')
  })

  it('sends no branch when no city was chosen (the claim is still created)', async () => {
    const { container } = mount()
    choose(t('req.form.expense'))
    await fillOneExpenseLine(container)
    create()
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalled()
    })
    expect(requestSelfBody().branch_id).toBeUndefined()
  })

  it('can be put back to no city before creating', async () => {
    const { container } = mount()
    choose(t('req.form.expense'))
    await fillOneExpenseLine(container)
    pickCity('Erbil')
    // reopen and choose the empty choice again
    fireEvent.click(screen.getByText('Erbil'))
    fireEvent.mouseDown(screen.getByRole('option', { name: t('req.form.selectCity') }))
    expect(cityBoxText()).toBeInTheDocument()
    create()
    await waitFor(() => {
      expect(apiPost).toHaveBeenCalled()
    })
    expect(requestSelfBody().branch_id).toBeUndefined()
  })
})
