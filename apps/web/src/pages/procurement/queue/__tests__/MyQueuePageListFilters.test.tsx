// My Queue has the same filters as the Requisitions list: Status, Purpose, Organizer and Project dropdowns, a More Filters
// panel (Priority) and a chip for every filter that is applied. Each dropdown offers only what is in the queue right now, and
// an item with no value for a filter (an advance settlement has no purpose or project) drops out while that filter is set.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import type * as ApolloClientModule from '@apollo/client'

const h = vi.hoisted(() => ({
  get: vi.fn<[string, { params?: { status?: string } }?], Promise<unknown>>(),
  queue: { current: undefined as unknown },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => h.queue.current,
    useSubscription: vi.fn().mockReturnValue({ data: undefined, loading: false }),
  }
})
vi.mock('../../../../lib/axios', () => ({ api: { get: h.get } }))
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: () => true, canAny: () => false, isSystemLevel: false }),
}))
vi.mock('../../../../hooks/useEntityChanged', () => ({ useEntityChanged: vi.fn() }))

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

const req = (id: string, number: string, over: Record<string, unknown>) => ({
  id,
  requisition_number: number,
  status: 'pending_approval',
  priority: 'low',
  purpose: 'stock',
  project_id: null,
  projectCode: null,
  projectName: null,
  branch_id: 'b1',
  branch_name: 'Basra Office',
  organizer_id: 'u-other',
  organizerName: 'Jane Doe',
  dept_review_status: null,
  in_organizer_check: false,
  created_at: daysAgo(2),
  updated_at: daysAgo(1),
  ...over,
})
const po = (id: string, number: string, over: Record<string, unknown>) => ({
  id,
  po_number: number,
  requisitionNumber: null,
  priority: 'high',
  projectCode: 'PRJ-1',
  projectName: 'Tower',
  organizerName: 'Sam Lee',
  status: 'bought',
  currency_code: 'IQD',
  total_amount: '100',
  created_at: daysAgo(4),
  updated_at: daysAgo(3),
  organizer_id: 'u-other',
  project_id: 'pr-1',
  vendor_id: 'v1',
  vendor_name: 'Acme Supplies',
  delivery_destination: null,
  ...over,
})

const queue = {
  data: {
    myRequisitionApprovalQueue: [
      req('r1', 'REQ-STOCK', {}),
      req('r2', 'REQ-PROJ', {
        status: 'items_bought',
        purpose: 'project',
        priority: 'emergency',
        project_id: 'pr-1',
        projectCode: 'PRJ-1',
        projectName: 'Tower',
        organizerName: 'Sam Lee',
      }),
    ],
    myPOQueue: [po('p1', 'PO-1', {})],
  },
  loading: false,
  refetch: () => Promise.resolve({}),
}

function finance() {
  h.get.mockImplementation((url: string, opts?: { params?: { status?: string } }) => {
    const s = opts?.params?.status
    if (url === '/finance/expense-claims' && s === 'submitted')
      return Promise.resolve({
        data: [
          {
            id: 'c1',
            claim_number: 'EXP-1',
            employee_name: 'Nadia Owner',
            status: 'submitted',
            created_at: daysAgo(2),
            project_id: 'pr-1',
          },
        ],
      })
    if (url === '/finance/advances' && s === 'pending_approval')
      return Promise.resolve({
        data: [
          {
            id: 'a1',
            advance_number: 'ADV-1',
            employee_name: 'Omar Field',
            status: 'pending_approval',
            created_at: daysAgo(3),
          },
        ],
      })
    if (url === '/finance/advances/settlements')
      return Promise.resolve({
        data: [
          {
            id: 's1',
            settlement_number: 'SET-1',
            employee_name: 'Omar Field',
            advance_id: 'adv-x',
            status: 'submitted',
            created_at: daysAgo(4),
          },
        ],
      })
    return Promise.resolve({ data: [] })
  })
}

async function renderPage() {
  const MyQueuePage = (await import('../MyQueuePage')).default
  render(
    <MemoryRouter initialEntries={['/procurement/queue']}>
      <ThemeProvider>
        <MyQueuePage />
      </ThemeProvider>
    </MemoryRouter>,
  )
  await act(() => Promise.resolve())
}
const shown = (n: string) => screen.queryByText(n) !== null
const ALL_ROWS = ['REQ-STOCK', 'REQ-PROJ', 'PO-1', 'EXP-1', 'ADV-1', 'SET-1']
const rowsShown = () => ALL_ROWS.filter(shown)
const pick = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
const optionValues = (label: string) =>
  [...screen.getByLabelText<HTMLSelectElement>(label).options].map((o) => o.value)
const openMore = () => {
  fireEvent.click(screen.getByRole('button', { name: /more filters/i }))
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  h.queue.current = queue
  finance()
})

describe('My Queue: the Requisitions list filters', () => {
  it('has Status, Purpose, Organizer and Project dropdowns and a More Filters button, all unset', async () => {
    await renderPage()
    for (const label of ['Status', 'Purpose', 'Organizer', 'Project']) {
      expect(screen.getByLabelText<HTMLSelectElement>(label).value).toBe('')
    }
    expect(screen.getByRole('button', { name: /more filters/i })).toBeInTheDocument()
    expect(rowsShown()).toEqual(ALL_ROWS)
  })

  it('offers only what is in the queue right now', async () => {
    await renderPage()
    expect(optionValues('Status')).toEqual(
      expect.arrayContaining(['', 'pending_approval', 'items_bought', 'bought', 'submitted']),
    )
    expect(optionValues('Status')).not.toContain('completed')
    // the options read as words, not as the stored codes
    expect(
      within(screen.getByLabelText('Status')).getAllByText(/pending approval/i).length,
    ).toBeGreaterThan(0)
    expect(within(screen.getByLabelText('Status')).queryByText('pending_approval')).toBeNull()
    expect(optionValues('Purpose').sort()).toEqual(['', 'advance', 'expense', 'project', 'stock'])
    expect(optionValues('Organizer')).toEqual(
      expect.arrayContaining(['', 'Jane Doe', 'Sam Lee', 'Nadia Owner', 'Omar Field']),
    )
    // a project is listed once, by code and name, even though three rows carry it
    expect(optionValues('Project')).toEqual(['', 'pr-1'])
    expect(within(screen.getByLabelText('Project')).getByText('PRJ-1 — Tower')).toBeInTheDocument()
  })

  it('Status keeps the rows in that status, whatever kind they are', async () => {
    await renderPage()
    pick('Status', 'pending_approval')
    // a requisition and an advance request are both "pending approval"
    expect(rowsShown()).toEqual(['REQ-STOCK', 'ADV-1'])
  })

  it('Purpose keeps the rows with that purpose and leaves out rows that have none', async () => {
    await renderPage()
    pick('Purpose', 'project')
    expect(rowsShown()).toEqual(['REQ-PROJ'])
    // a purchase order has no purpose here, so it is in neither list (it is not guessed to be stock or project)
    pick('Purpose', 'stock')
    expect(rowsShown()).toEqual(['REQ-STOCK'])
    pick('Purpose', 'expense')
    expect(rowsShown()).toEqual(['EXP-1'])
    pick('Purpose', 'advance')
    expect(rowsShown()).toEqual(['ADV-1'])
  })

  it('Organizer keeps that person’s rows, the person who filed a claim included', async () => {
    await renderPage()
    pick('Organizer', 'Sam Lee')
    expect(rowsShown()).toEqual(['REQ-PROJ', 'PO-1'])
    pick('Organizer', 'Nadia Owner')
    expect(rowsShown()).toEqual(['EXP-1'])
  })

  it('Project keeps the rows of that project, claims and orders included', async () => {
    await renderPage()
    pick('Project', 'pr-1')
    expect(rowsShown()).toEqual(['REQ-PROJ', 'PO-1', 'EXP-1'])
  })

  it('Priority (in More Filters) keeps the rows with that priority', async () => {
    await renderPage()
    openMore()
    pick('Priority', 'emergency')
    expect(rowsShown()).toEqual(['REQ-PROJ'])
  })

  it('filters combine', async () => {
    await renderPage()
    pick('Project', 'pr-1')
    pick('Organizer', 'Sam Lee')
    pick('Status', 'bought')
    expect(rowsShown()).toEqual(['PO-1'])
  })

  it('says so when nothing matches, and Clear filters brings everything back', async () => {
    await renderPage()
    pick('Purpose', 'project')
    pick('Organizer', 'Jane Doe')
    expect(rowsShown()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(rowsShown()).toEqual(ALL_ROWS)
  })
})

describe('My Queue: the applied filters as chips', () => {
  it('shows a chip for each applied filter, and removing one takes just that filter off', async () => {
    await renderPage()
    pick('Status', 'bought')
    pick('Organizer', 'Sam Lee')
    expect(rowsShown()).toEqual(['PO-1'])
    expect(screen.getByRole('button', { name: /remove.*organizer/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /remove.*status/i }))
    expect(rowsShown()).toEqual(['REQ-PROJ', 'PO-1'])
  })

  it('names Priority, which no visible box shows, and a tile’s quick filter', async () => {
    await renderPage()
    openMore()
    pick('Priority', 'emergency')
    expect(screen.getByRole('button', { name: /remove.*priority/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^needs my approval/i }))
    expect(screen.getByRole('button', { name: /remove.*needs my approval/i })).toBeInTheDocument()
  })

  it('the More Filters count follows Priority and the tile filter', async () => {
    await renderPage()
    expect(screen.getByRole('button', { name: /more filters/i })).not.toHaveTextContent(/\d/)
    openMore()
    pick('Priority', 'high')
    expect(screen.getByRole('button', { name: /more filters/i })).toHaveTextContent('1')
  })

  it('the My Queue tile clears every filter, the new ones included', async () => {
    await renderPage()
    pick('Status', 'bought')
    pick('Purpose', 'project')
    pick('Organizer', 'Sam Lee')
    pick('Project', 'pr-1')
    fireEvent.click(screen.getByRole('button', { name: /^my queue/i }))
    for (const label of ['Status', 'Purpose', 'Organizer', 'Project']) {
      expect(screen.getByLabelText<HTMLSelectElement>(label).value).toBe('')
    }
    expect(rowsShown()).toEqual(ALL_ROWS)
  })
})

describe('My Queue remembers the new filters when an item is opened and the person comes back', () => {
  const KEY = 'my-queue-filters'
  const saved = () => JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, unknown>

  it('writes them to the browser tab’s storage', async () => {
    await renderPage()
    pick('Status', 'bought')
    pick('Purpose', 'project')
    pick('Organizer', 'Sam Lee')
    pick('Project', 'pr-1')
    openMore()
    pick('Priority', 'high')
    expect(saved()).toMatchObject({
      statusFilter: 'bought',
      purposeFilter: 'project',
      organizerFilter: 'Sam Lee',
      projectFilter: 'pr-1',
      priorityFilter: 'high',
    })
  })

  it('applies what was remembered when the page opens', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({
        statusFilter: 'bought',
        organizerFilter: 'Sam Lee',
        projectFilter: 'pr-1',
        priorityFilter: 'high',
      }),
    )
    await renderPage()
    expect(screen.getByLabelText<HTMLSelectElement>('Status').value).toBe('bought')
    expect(screen.getByLabelText<HTMLSelectElement>('Organizer').value).toBe('Sam Lee')
    expect(rowsShown()).toEqual(['PO-1'])
  })

  it('ignores values of the wrong type and an unknown priority', async () => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ statusFilter: 7, purposeFilter: null, priorityFilter: 'urgent!' }),
    )
    await renderPage()
    expect(rowsShown()).toEqual(ALL_ROWS)
    expect(saved()).toMatchObject({ statusFilter: '', purposeFilter: '', priorityFilter: '' })
  })

  it('goes back to page 1 when one of the new filters changes (the stored page is reset)', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ page: 3 }))
    await renderPage()
    pick('Status', 'bought')
    expect(saved().page).toBe(1)
  })
})
