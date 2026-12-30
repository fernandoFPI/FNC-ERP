// A requisition the factory raises FOR a factory job (playbook #212): the job page opens the form with ?factoryJobId=. It is General
// Stock and nothing else, it says which job it is for, and what it sends names the job. The server checks the job again.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { FACTORY_JOB_QUERY } from '../../../../graphql/factoryJobs'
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
vi.mock('../../../../store/toastStore', () => ({ useToastStore: () => vi.fn() }))
vi.mock('../../../../store/authStore', () => ({
  useAuthStore: (selector: (s: { user: { companyId: string } }) => unknown) =>
    selector({ user: { companyId: 'company-fac' } }),
}))
const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => mockNavigate }
})

const job = (over: Record<string, unknown> = {}) => ({
  id: 'job-1',
  job_number: 'FJ-2026-0001',
  status: 'approved',
  requester_company_name: 'Al Watanyia',
  project_code: 'AW-PRJ-2026-0118',
  ...over,
})

function setJob(value: Record<string, unknown> | null) {
  mockUseQuery.mockImplementation((doc: unknown) =>
    doc === FACTORY_JOB_QUERY
      ? { data: { factoryJob: value }, loading: false }
      : { data: undefined, loading: false },
  )
}

async function open(path: string) {
  const RequisitionForm = (await import('../RequisitionForm')).default
  render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <RequisitionForm />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  setJob(job())
  mockUseMutation.mockReturnValue([
    vi.fn().mockResolvedValue({ data: { createRequisition: { id: 'req-new-1' } } }),
    { loading: false },
  ])
})

describe('the form opened from a factory job', () => {
  it('says which job it is for, who asked and for which project', async () => {
    await open('/procurement/requisitions/new?factoryJobId=job-1')
    const banner = screen.getByTestId('for-factory-job')
    expect(banner).toHaveTextContent('For factory job FJ-2026-0001')
    expect(banner).toHaveTextContent('Requested by Al Watanyia for AW-PRJ-2026-0118')
  })

  it('offers General Stock only', async () => {
    await open('/procurement/requisitions/new?factoryJobId=job-1')
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(1)
    expect(radios[0]).toHaveAccessibleName('General Stock')
    expect(radios[0]).toBeChecked()
  })

  it('warns when the job is not accepted (done, returned or still waiting)', async () => {
    setJob(job({ status: 'done' }))
    await open('/procurement/requisitions/new?factoryJobId=job-1')
    expect(screen.getByTestId('for-factory-job')).toHaveTextContent(
      'This job is done: requisitions can be raised only for an accepted job.',
    )
  })

  it('sends the job with the requisition', async () => {
    const createMock = vi
      .fn()
      .mockResolvedValue({ data: { createRequisition: { id: 'req-new-1' } } })
    mockUseMutation.mockReturnValue([createMock, { loading: false }])
    await open('/procurement/requisitions/new?factoryJobId=job-1')
    fireEvent.change(screen.getByPlaceholderText('Description'), {
      target: { value: 'Steel plate' },
    })
    fireEvent.change(screen.getByPlaceholderText('Why is this needed?'), {
      target: { value: 'Materials for the cabin' },
    })
    fireEvent.click(screen.getByRole('button', { name: /create requisition/i }))
    await vi.waitFor(() => {
      expect(createMock).toHaveBeenCalled()
    })
    const input = (
      createMock.mock.calls as { variables: { input: Record<string, unknown> } }[][]
    )[0]?.[0]?.variables.input
    expect(input).toMatchObject({ purpose: 'stock', factory_job_id: 'job-1' })
  })
})

describe('the ordinary form', () => {
  it('has no job banner, every purpose card and sends no job', async () => {
    const createMock = vi
      .fn()
      .mockResolvedValue({ data: { createRequisition: { id: 'req-new-1' } } })
    mockUseMutation.mockReturnValue([createMock, { loading: false }])
    await open('/procurement/requisitions/new')
    expect(screen.queryByTestId('for-factory-job')).toBeNull()
    expect(screen.getAllByRole('radio').length).toBeGreaterThan(1)
    fireEvent.change(screen.getByPlaceholderText('Description'), {
      target: { value: 'Cement bags' },
    })
    fireEvent.change(screen.getByPlaceholderText('Why is this needed?'), {
      target: { value: 'Site stock' },
    })
    fireEvent.click(screen.getByRole('button', { name: /create requisition/i }))
    await vi.waitFor(() => {
      expect(createMock).toHaveBeenCalled()
    })
    const input = (
      createMock.mock.calls as { variables: { input: Record<string, unknown> } }[][]
    )[0]?.[0]?.variables.input
    expect(input.factory_job_id).toBeUndefined()
  })
})
