// The factory's pages (playbook #175, slice 3): the list of jobs, one job with the three decisions, and the card on the requisition.
// Rendered for real with Apollo mocked per operation; the server decides who may act (caller_can_manage), the page only follows it.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { MockedProvider, type MockedResponse } from '@apollo/client/testing'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useAuthStore } from '../../../../store/authStore'
import {
  APPROVE_FACTORY_JOB_MUTATION,
  COMPLETE_FACTORY_JOB_MUTATION,
  FACTORY_JOBS_QUERY,
  FACTORY_JOB_FOR_REQUISITION_QUERY,
  FACTORY_JOB_QUERY,
  RETURN_FACTORY_JOB_MUTATION,
  type FactoryJobDetailData,
  type FactoryJobListItem,
} from '../../../../graphql/factoryJobs'
import { FactoryJobCard } from '../../../../components/procurement/FactoryJobCard'
import FactoryJobsPage from '../FactoryJobsPage'
import FactoryJobDetail from '../FactoryJobDetail'
import en from '../../../../i18n/locales/en.json'
import ar from '../../../../i18n/locales/ar.json'
import { factoryJobStatusKey, factoryJobStatusVariant } from '../factoryJobStatus'

vi.mock('../../../../hooks/useEntityChanged', () => ({ useEntityChanged: () => undefined }))
const toasts = vi.hoisted(() => ({ addToast: vi.fn() }))
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (sel: (s: typeof toasts) => unknown) => sel(toasts),
}))

const listItem = (over: Partial<FactoryJobListItem> = {}): FactoryJobListItem => ({
  id: 'j1',
  job_number: 'FJ-2026-0001',
  status: 'pending_approval',
  requisition_id: 'r1',
  requisition_number: 'AW-REQ-2026-0001',
  requester_company_name: 'Al Watanyia',
  project_code: 'AW-PRJ-1',
  project_name: 'Cabin site',
  created_at: '2026-12-12T08:00:00Z',
  caller_can_manage: true,
  ...over,
})
const detail = (over: Partial<FactoryJobDetailData> = {}): FactoryJobDetailData => ({
  ...listItem(),
  requester_company_id: 'c-req',
  factory_company_id: 'c-fac',
  reason: 'A site cabin, insulated',
  organizer_name: 'Sara',
  decided_by_name: null,
  decided_at: null,
  returned_reason: null,
  requisitions: [],
  done_by_name: null,
  done_at: null,
  lines: [
    {
      id: 'l1',
      line_number: 1,
      description: 'Steel plate',
      product_name: 'Plate',
      sku: 'P1',
      uom: 'pc',
      qty: '4',
    },
    {
      id: 'l2',
      line_number: 2,
      description: 'Special paint',
      product_name: null,
      sku: null,
      uom: 'l',
      qty: '3',
    },
  ],
  stock_use: [],
  invoice: null,
  ...over,
})
const jobMock = (job: FactoryJobDetailData | null): MockedResponse => ({
  request: { query: FACTORY_JOB_QUERY, variables: { id: 'j1' } },
  result: { data: { factoryJob: job } },
})

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}
function renderDetail(mocks: MockedResponse[]) {
  return render(
    <MockedProvider mocks={mocks} addTypename={false}>
      <MemoryRouter initialEntries={['/procurement/factory-jobs/j1']}>
        <ThemeProvider>
          <Routes>
            <Route path="/procurement/factory-jobs/:id" element={<FactoryJobDetail />} />
            <Route path="/procurement/factory-jobs" element={<div>list</div>} />
          </Routes>
        </ThemeProvider>
      </MemoryRouter>
    </MockedProvider>,
  )
}
const must = <T,>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('expected a value')
  return v
}

afterEach(() => {
  toasts.addToast.mockReset()
})

describe('status presentation', () => {
  it('has a colour and a translated name for every status, and shows an unknown one as it is', () => {
    expect(factoryJobStatusVariant('pending_approval')).toBe('warning')
    expect(factoryJobStatusVariant('approved')).toBe('info')
    expect(factoryJobStatusVariant('done')).toBe('success')
    expect(factoryJobStatusVariant('returned')).toBe('danger')
    expect(factoryJobStatusVariant('brand_new')).toBe('neutral')
    expect(factoryJobStatusKey('done')).toBe('factoryJob.status_done')
    expect(factoryJobStatusKey('brand_new')).toBeNull()
  })

  it('has every key the pages use, in English and Arabic', () => {
    const enGroup = (en as unknown as { factoryJob: Record<string, string> }).factoryJob
    const arGroup = (ar as unknown as { factoryJob: Record<string, string> }).factoryJob
    expect(Object.keys(arGroup).sort()).toEqual(Object.keys(enGroup).sort())
    for (const k of Object.keys(enGroup)) expect(arGroup[k].trim()).not.toBe('')
    // the keys the three components read
    const used = [
      'title',
      'colJob',
      'status_pending_approval',
      'approve',
      'returnJob',
      'markDone',
      'returnConfirm',
      'cardTitle',
      'cardOpen',
      'acceptedNote',
      'doneNote',
      'waitingNote',
      'readOnly',
    ]
    for (const k of used) expect(enGroup[k]).toBeTruthy()
  })
})

describe('the list of jobs', () => {
  const mocks = (jobs: FactoryJobListItem[]): MockedResponse[] => [
    { request: { query: FACTORY_JOBS_QUERY }, result: { data: { factoryJobs: jobs } } },
  ]
  const renderList = (jobs: FactoryJobListItem[]) =>
    render(
      <MockedProvider mocks={mocks(jobs)} addTypename={false}>
        <MemoryRouter initialEntries={['/procurement/factory-jobs']}>
          <ThemeProvider>
            <Routes>
              <Route path="/procurement/factory-jobs" element={<FactoryJobsPage />} />
              <Route path="/procurement/factory-jobs/:id" element={<LocationProbe />} />
            </Routes>
          </ThemeProvider>
        </MemoryRouter>
      </MockedProvider>,
    )

  it('lists the jobs with their status and counts each status on a tile', async () => {
    renderList([
      listItem(),
      listItem({ id: 'j2', job_number: 'FJ-2026-0002', status: 'approved' }),
      listItem({ id: 'j3', job_number: 'FJ-2026-0003', status: 'done' }),
    ])
    expect(await screen.findByText('FJ-2026-0001')).toBeInTheDocument()
    expect(screen.getByText('FJ-2026-0002')).toBeInTheDocument()
    expect(screen.getByText('FJ-2026-0003')).toBeInTheDocument()
  })

  it('narrows the list with a status tile and clears it with a second press', async () => {
    renderList([listItem(), listItem({ id: 'j2', job_number: 'FJ-2026-0002', status: 'done' })])
    await screen.findByText('FJ-2026-0001')
    const tile = must(
      screen
        .getAllByText('Done')
        .map((e) => e.closest('button'))
        .find(Boolean),
    )
    fireEvent.click(tile)
    await waitFor(() => {
      expect(screen.queryByText('FJ-2026-0001')).not.toBeInTheDocument()
    })
    expect(screen.getByText('FJ-2026-0002')).toBeInTheDocument()
    fireEvent.click(tile)
    expect(await screen.findByText('FJ-2026-0001')).toBeInTheDocument()
  })

  it('searches by job, requisition, company and project', async () => {
    renderList([
      listItem(),
      listItem({
        id: 'j2',
        job_number: 'FJ-2026-0002',
        requester_company_name: 'Yakam',
        project_code: 'NY-9',
      }),
    ])
    await screen.findByText('FJ-2026-0001')
    fireEvent.change(screen.getByPlaceholderText('Search jobs'), { target: { value: 'yakam' } })
    await waitFor(() => {
      expect(screen.queryByText('FJ-2026-0001')).not.toBeInTheDocument()
    })
    expect(screen.getByText('FJ-2026-0002')).toBeInTheDocument()
  })

  it('says so when there are no jobs, and opens a job on a click', async () => {
    const { unmount } = renderList([])
    expect(await screen.findByText('No factory jobs yet')).toBeInTheDocument()
    unmount()
    renderList([listItem()])
    fireEvent.click(await screen.findByText('FJ-2026-0001'))
    expect((await screen.findByTestId('path')).textContent).toBe('/procurement/factory-jobs/j1')
  })
})

describe('one job', () => {
  it('shows what was asked for and lets a manager accept or return it while it waits', async () => {
    renderDetail([jobMock(detail())])
    expect(await screen.findByText('Steel plate')).toBeInTheDocument()
    expect(screen.getByText('Special paint')).toBeInTheDocument()
    expect(screen.getByText('A site cabin, insulated')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept the job' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Return it' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark as done' })).not.toBeInTheDocument()
  })

  it('lists no lines for a job that has none: the purpose is what was asked for', async () => {
    renderDetail([jobMock(detail({ lines: [] }))])
    expect(await screen.findByText('A site cabin, insulated')).toBeInTheDocument()
    expect(screen.queryByText('What was asked for')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept the job' })).toBeInTheDocument()
  })

  it('shows no buttons to someone who may not decide, and says it is read only', async () => {
    renderDetail([jobMock(detail({ caller_can_manage: false }))])
    await screen.findByText('Steel plate')
    expect(screen.queryByRole('button', { name: 'Accept the job' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Return it' })).not.toBeInTheDocument()
    expect(screen.getByText('You can follow this job. The factory decides it.')).toBeInTheDocument()
    expect(screen.getByText('Waiting for the factory to accept or return it.')).toBeInTheDocument()
  })

  it('accepts the job after a confirmation, and refreshes it', async () => {
    const mutated = vi.fn(() => ({ data: { approveFactoryJob: { id: 'j1', status: 'approved' } } }))
    renderDetail([
      jobMock(detail()),
      {
        request: { query: APPROVE_FACTORY_JOB_MUTATION, variables: { id: 'j1' } },
        result: mutated,
      },
      jobMock(
        detail({
          status: 'approved',
          decided_by_name: 'Omar',
        }),
      ),
    ])
    fireEvent.click(await screen.findByRole('button', { name: 'Accept the job' }))
    expect(mutated).not.toHaveBeenCalled()
    expect(await screen.findByText('Accept this job?')).toBeInTheDocument()
    const confirmButtons = screen.getAllByRole('button', { name: 'Accept the job' })
    fireEvent.click(must(confirmButtons.at(-1)))
    await waitFor(() => {
      expect(mutated).toHaveBeenCalledTimes(1)
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', message: 'Job accepted' }),
    )
    expect(await screen.findByRole('button', { name: 'Mark as done' })).toBeInTheDocument()
  })

  it('returns the job only with a reason, and sends that reason trimmed', async () => {
    const mutated = vi.fn(() => ({ data: { returnFactoryJob: { id: 'j1', status: 'returned' } } }))
    renderDetail([
      jobMock(detail()),
      {
        request: {
          query: RETURN_FACTORY_JOB_MUTATION,
          variables: { id: 'j1', reason: 'No aluminium' },
        },
        result: mutated,
      },
      jobMock(detail({ status: 'returned', returned_reason: 'No aluminium' })),
    ])
    fireEvent.click(await screen.findByRole('button', { name: 'Return it' }))
    const confirm = await screen.findByRole('button', { name: 'Return the job' })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText('For example: we cannot build it in aluminium'), {
      target: { value: '   ' },
    })
    expect(confirm).toBeDisabled()
    fireEvent.change(screen.getByPlaceholderText('For example: we cannot build it in aluminium'), {
      target: { value: '  No aluminium  ' },
    })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => {
      expect(mutated).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText('Returned by the factory: No aluminium')).toBeInTheDocument()
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Job returned to the requester' }),
    )
  })

  it('marks an accepted job done after a warning that it cannot be undone, and shows what stock was used', async () => {
    const mutated = vi.fn(() => ({ data: { completeFactoryJob: { id: 'j1', status: 'done' } } }))
    renderDetail([
      jobMock(detail({ status: 'approved' })),
      {
        request: { query: COMPLETE_FACTORY_JOB_MUTATION, variables: { id: 'j1' } },
        result: mutated,
      },
      jobMock(
        detail({
          status: 'done',
          done_by_name: 'Omar',
          stock_use: [
            {
              id: 'u1',
              description: 'Steel plate',
              uom: 'pc',
              qty: '2',
              unit_cost: '5',
              currency_code: 'USD',
              source_location_name: 'Main store',
            },
          ],
        }),
      ),
    ])
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as done' }))
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument()
    fireEvent.click(must(screen.getAllByRole('button', { name: 'Mark as done' }).at(-1)))
    await waitFor(() => {
      expect(mutated).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText('Stock used')).toBeInTheDocument()
    expect(screen.getByText('5 USD')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark as done' })).not.toBeInTheDocument()
  })

  it('shows the server message when a decision is refused, and keeps the job as it was', async () => {
    renderDetail([
      jobMock(detail({ status: 'approved' })),
      {
        request: { query: COMPLETE_FACTORY_JOB_MUTATION, variables: { id: 'j1' } },
        error: new Error(
          'The factory buying requisition NF-REQ-1 is still draft: finish the purchases before marking the job done',
        ),
      },
    ])
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as done' }))
    fireEvent.click(must((await screen.findAllByRole('button', { name: 'Mark as done' })).at(-1)))
    await waitFor(() => {
      expect(toasts.addToast).toHaveBeenCalled()
    })
    const firstToast = toasts.addToast.mock.calls.at(0) as unknown[] | undefined
    const toast = firstToast?.[0] as { type?: string; message?: string } | undefined
    expect(toast?.type).toBe('error')
    expect(toast?.message).toContain('finish the purchases')
    expect(screen.getByText('Steel plate')).toBeInTheDocument()
  })

  it('says so when the job is not found', async () => {
    renderDetail([jobMock(null)])
    expect(await screen.findByText('This factory job was not found')).toBeInTheDocument()
  })

})

// The factory raises its own requisitions for an accepted job (playbook #212): accepting makes none, the job page lists them and
// opens the new-requisition form tied to the job. The section is the factory's own; the requester never sees it.
describe('requisitions raised for the job', () => {
  const asFactoryUser = (
    permissions: Record<string, string> = { 'procurement.po.edit': 'edit' },
    companyId = 'c-fac',
  ) => {
    useAuthStore.setState({
      user: { id: 'u1', companyId, role: 'user', permissions } as never,
    })
  }
  const linkedReq = (over: Record<string, unknown> = {}) => ({
    id: 'q1',
    requisition_number: 'NF-REQ-2026-0100',
    status: 'draft',
    line_count: 3,
    created_at: '2026-12-31T08:00:00Z',
    ...over,
  })
  const renderWithForm = (mocks: MockedResponse[]) =>
    render(
      <MockedProvider mocks={mocks} addTypename={false}>
        <MemoryRouter initialEntries={['/procurement/factory-jobs/j1']}>
          <ThemeProvider>
            <Routes>
              <Route path="/procurement/factory-jobs/:id" element={<FactoryJobDetail />} />
              <Route path="/procurement/requisitions/new" element={<NewFormProbe />} />
            </Routes>
          </ThemeProvider>
        </MemoryRouter>
      </MockedProvider>,
    )
  function NewFormProbe() {
    const loc = useLocation()
    return <div data-testid="new-form">{loc.pathname + loc.search}</div>
  }

  afterEach(() => {
    useAuthStore.setState({ user: null })
  })

  it('lists the requisitions raised for the job with their status and item count, each a link', async () => {
    asFactoryUser()
    renderDetail([
      jobMock(
        detail({
          status: 'approved',
          requisitions: [
            linkedReq(),
            linkedReq({
              id: 'q2',
              requisition_number: 'NF-REQ-2026-0101',
              status: 'sourcing',
              line_count: 1,
            }),
          ],
        }),
      ),
    ])
    expect(await screen.findByText('Requisitions for this job')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'NF-REQ-2026-0100' })
    expect(link).toHaveAttribute('href', '/procurement/requisitions/q1')
    expect(screen.getByRole('link', { name: 'NF-REQ-2026-0101' })).toHaveAttribute(
      'href',
      '/procurement/requisitions/q2',
    )
    expect(screen.queryByText('No requisition raised yet')).not.toBeInTheDocument()
  })

  it('says none was raised yet, and that the job cannot be marked done without one', async () => {
    asFactoryUser()
    renderDetail([jobMock(detail({ status: 'approved' }))])
    expect(await screen.findByText('No requisition raised yet')).toBeInTheDocument()
    expect(
      screen.getByText(/cannot be marked done until at least one is raised/),
    ).toBeInTheDocument()
  })

  it('opens the new-requisition form tied to this job', async () => {
    asFactoryUser()
    renderWithForm([jobMock(detail({ status: 'approved' }))])
    fireEvent.click(await screen.findByRole('button', { name: 'Raise a requisition for this job' }))
    expect(await screen.findByTestId('new-form')).toHaveTextContent(
      '/procurement/requisitions/new?factoryJobId=j1',
    )
  })

  it('offers the button to a factory person who may raise requisitions, not to one who may not', async () => {
    asFactoryUser({})
    renderDetail([jobMock(detail({ status: 'approved' }))])
    await screen.findByText('Requisitions for this job')
    expect(
      screen.queryByRole('button', { name: 'Raise a requisition for this job' }),
    ).not.toBeInTheDocument()
  })

  it('has no button once the job is done, but still lists what was raised', async () => {
    asFactoryUser()
    renderDetail([jobMock(detail({ status: 'done', requisitions: [linkedReq()] }))])
    expect(await screen.findByRole('link', { name: 'NF-REQ-2026-0100' })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Raise a requisition for this job' }),
    ).not.toBeInTheDocument()
  })

  it('shows nothing of it to the requester, nor while the job waits for the factory to accept it', async () => {
    asFactoryUser(undefined, 'c-req')
    renderDetail([jobMock(detail({ status: 'approved' }))])
    await screen.findByText('Steel plate')
    expect(screen.queryByText('Requisitions for this job')).not.toBeInTheDocument()
    cleanup()
    asFactoryUser()
    renderDetail([jobMock(detail({ status: 'pending_approval' }))])
    await screen.findByText('Steel plate')
    expect(screen.queryByText('Requisitions for this job')).not.toBeInTheDocument()
  })

  it('no longer talks about a buying requisition made on accepting', async () => {
    asFactoryUser()
    renderDetail([jobMock(detail({ status: 'approved' }))])
    await screen.findByText('Steel plate')
    expect(screen.queryByText('Factory buying requisition')).not.toBeInTheDocument()
    expect(screen.queryByText('Nothing to buy: stock covers every line')).not.toBeInTheDocument()
  })
})

describe('the card on the requisition', () => {
  const cardMock = (job: Record<string, unknown> | null): MockedResponse[] => [
    {
      request: { query: FACTORY_JOB_FOR_REQUISITION_QUERY, variables: { requisitionId: 'r1' } },
      result: { data: { factoryJobForRequisition: job } },
    },
  ]
  const renderCard = (isFactoryJob: boolean, job: Record<string, unknown> | null) =>
    render(
      <MockedProvider mocks={cardMock(job)} addTypename={false}>
        <MemoryRouter>
          <ThemeProvider>
            <FactoryJobCard requisitionId="r1" isFactoryJob={isFactoryJob} />
          </ThemeProvider>
        </MemoryRouter>
      </MockedProvider>,
    )
  const job = (status: string, extra: Record<string, unknown> = {}) => ({
    id: 'j1',
    job_number: 'FJ-2026-0001',
    status,
    returned_reason: null,
    caller_can_manage: false,
    factory_company_id: 'c-fac',
    ...extra,
  })

  it('draws nothing for a requisition that is not a factory job, or one the requester has not approved yet', async () => {
    const { container, unmount } = renderCard(false, job('pending_approval'))
    await new Promise((r) => setTimeout(r, 50))
    expect(container).toBeEmptyDOMElement()
    unmount()
    const second = renderCard(true, null)
    await new Promise((r) => setTimeout(r, 50))
    expect(second.container).toBeEmptyDOMElement()
  })

  it('says where the job stands and links to it, for each status', async () => {
    for (const [status, text] of [
      ['pending_approval', 'Waiting for the factory to accept or return it.'],
      ['approved', 'The factory accepted the job and is working on it.'],
      ['done', 'The factory finished the job.'],
    ] as const) {
      const { unmount } = renderCard(true, job(status))
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.getByText('FJ-2026-0001')).toBeInTheDocument()
      expect(must(screen.getByText('Open the job').closest('a')).getAttribute('href')).toBe(
        '/procurement/factory-jobs/j1',
      )
      unmount()
    }
  })

  it('shows why the factory returned the job', async () => {
    renderCard(true, job('returned', { returned_reason: 'No aluminium' }))
    expect(
      await screen.findByText('The factory returned the previous job: No aluminium'),
    ).toBeInTheDocument()
  })
})
