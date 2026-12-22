// The Handover tab in the shared project-tab frame: a header with the open section's one action and four figures; Certificates and Punch List
// as tabs; one row per certificate and per punch item with ONE main button and the rest in a menu; Issue and every delete ask first in the
// shared dialog; the Punch List keeps its open gates (nothing is permission-checked there). Renders the real tab with the server's data
// mocked per operation.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { DocumentNode } from 'graphql'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import '../../../../i18n'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

// One stable result object per operation (a fresh object each render would re-run the tab's effects for ever).
const server = vi.hoisted(() => ({
  queries: new Map<string, unknown>(),
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@apollo/client')>()
  const opName = (doc: DocumentNode) => {
    const def = doc.definitions.find((d) => d.kind === 'OperationDefinition')
    return def && 'name' in def && def.name ? def.name.value : ''
  }
  return {
    ...actual,
    useQuery: (doc: DocumentNode) =>
      server.queries.get(opName(doc)) ?? { data: undefined, loading: false, refetch: vi.fn() },
    useMutation: (doc: DocumentNode) => {
      const name = opName(doc)
      if (!server.mutations.has(name)) {
        server.mutations.set(name, vi.fn().mockResolvedValue({ data: {} }))
      }
      return [server.mutations.get(name), { loading: false }]
    },
  }
})

import { HandoverTab } from '../ProjectDetail'

const mutation = (name: string) => {
  const fn = server.mutations.get(name)
  if (!fn) throw new Error(`mutation ${name} was never registered`)
  return fn
}

const item = (id: string, status: string) => ({
  id,
  certificateId: 'c1',
  sequence: 1,
  category: 'documentation',
  description: `Checklist ${id}`,
  status,
  verifiedBy: null,
  verifiedAt: null,
  notes: null,
  createdAt: '',
})
const cert = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  projectId: 'p-1',
  certificateNo: `HC-00${id}`,
  title: `Certificate ${id}`,
  areaZone: 'Block A',
  handoverDate: '2026-05-01',
  acceptedDate: null,
  contractorRep: 'S. Ali',
  clientRep: null,
  status,
  defectLiabilityStart: null,
  defectLiabilityEnd: null,
  notes: null,
  createdAt: '',
  updatedAt: '',
  items: [item(`${id}a`, 'completed'), item(`${id}b`, 'pending')],
  completedItemCount: 1,
  totalItemCount: 2,
  files: [],
  ...over,
})
const punch = (id: string, category: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  projectId: 'p-1',
  punchNo: `P-0${id}`,
  category,
  discipline: null,
  area: null,
  title: `Defect ${id}`,
  description: null,
  subcontractor: null,
  responsible: null,
  raisedBy: null,
  raisedDate: null,
  targetDate: null,
  status,
  supervisorSignedBy: null,
  supervisorSignedAt: null,
  pmSignedBy: null,
  pmSignedAt: null,
  closedAt: null,
  photos: [],
  photoCount: 0,
  createdAt: '',
  updatedAt: '',
  isOverdue: false,
  ...over,
})

const CERTS = [
  cert('1', 'draft'),
  cert('2', 'issued'),
  cert('3', 'accepted', { defectLiabilityEnd: '2099-01-01', acceptedDate: '2026-06-01' }),
  cert('4', 'accepted', { defectLiabilityEnd: '2000-01-01' }),
  cert('5', 'pending_acceptance'),
]
const PUNCH = [
  punch('1', 'A', 'open', { isOverdue: true, area: 'Block A' }),
  punch('2', 'B', 'in_progress'),
  punch('3', 'B', 'supervisor_signed'),
  punch('4', 'C', 'closed'),
  punch('5', 'A', 'closed'),
]

function seed(certs = CERTS, punches = PUNCH) {
  server.queries.set('ProjectHandover', {
    data: { projectHandoverCertificates: certs },
    loading: false,
    refetch: vi.fn(),
  })
  server.queries.set('ProjectPunchItems', {
    data: { projectPunchItems: punches },
    loading: false,
    refetch: vi.fn().mockResolvedValue({}),
  })
}

function Harness({ isAdmin }: { isAdmin?: boolean }) {
  const { theme } = useTheme()
  return <HandoverTab projectId="p-1" theme={theme} isAdmin={isAdmin} />
}
const renderTab = (isAdmin = true) =>
  render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness isAdmin={isAdmin} />
      </ThemeProvider>
    </MemoryRouter>,
  )

const nav = () => screen.getByRole('navigation', { name: 'Handover sections' })
const goPunch = () => {
  fireEvent.click(within(nav()).getByRole('button', { name: /Punch List/ }))
}
const dialog = () => screen.getByRole('dialog')
const certRow = (id: string) => screen.getByTestId(`ho-cert-row-${id}`)
const punchRow = (id: string) => screen.getByTestId(`punch-row-${id}`)
const menuOf = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
}

beforeEach(() => {
  sessionStorage.clear()
  view.phone = false
  server.queries.clear()
  server.mutations.clear()
  seed()
})

describe('Handover tab: header and sections', () => {
  it('shows the four figures', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Handover' })).toBeInTheDocument()
    expect(screen.getByTestId('ho-fig-certs')).toHaveTextContent('5')
    expect(screen.getByTestId('ho-fig-certs')).toHaveTextContent('2 accepted')
    // issued + pending acceptance
    expect(screen.getByTestId('ho-fig-pending')).toHaveTextContent('2')
    // only the accepted certificate whose defect liability has not ended
    expect(screen.getByTestId('ho-fig-dlp')).toHaveTextContent('1')
    // one pending item on each of the five certificates
    expect(screen.getByTestId('ho-fig-open')).toHaveTextContent('5')
  })

  it('turns the open items red while there are some and green when there are none', () => {
    const { unmount } = renderTab()
    expect(
      screen.getByTestId('ho-fig-open').querySelector('[data-tone]')?.getAttribute('data-tone'),
    ).toBe('danger')
    unmount()
    seed([cert('1', 'draft', { items: [item('1a', 'completed')] })])
    renderTab()
    expect(
      screen.getByTestId('ho-fig-open').querySelector('[data-tone]')?.getAttribute('data-tone'),
    ).toBe('success')
  })

  it('has Certificates and Punch List as tabs with their counts', () => {
    renderTab()
    expect(within(nav()).getByRole('button', { name: /Certificates/ })).toHaveTextContent('(5)')
    // the open punch items: everything not closed
    expect(within(nav()).getByRole('button', { name: /Punch List/ })).toHaveTextContent('(3)')
    expect(within(nav()).getByRole('button', { name: /Certificates/ })).toHaveAttribute('aria-current', 'page')
  })

  it('carries New Certificate on Certificates and Raise Punch Item on the Punch List', () => {
    renderTab()
    expect(screen.getByRole('button', { name: 'New Certificate' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Raise Punch Item' })).not.toBeInTheDocument()
    goPunch()
    expect(screen.getByRole('button', { name: 'Raise Punch Item' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New Certificate' })).not.toBeInTheDocument()
  })

  it('has no New Certificate for someone who may not edit, but Raise Punch Item stays open to everyone', () => {
    renderTab(false)
    expect(screen.queryByRole('button', { name: 'New Certificate' })).not.toBeInTheDocument()
    goPunch()
    expect(screen.getByRole('button', { name: 'Raise Punch Item' })).toBeInTheDocument()
  })

  it('opens the certificate form from the header', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'New Certificate' }))
    expect(screen.getByText('New Handover Certificate')).toBeInTheDocument()
  })

  it('opens the punch form from the header button', () => {
    renderTab()
    goPunch()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Raise Punch Item' }))
    expect(within(dialog()).getByRole('heading', { name: 'Raise Punch Item' })).toBeInTheDocument()
  })

  it('opens the punch form again on a second press', () => {
    renderTab()
    goPunch()
    fireEvent.click(screen.getByRole('button', { name: 'Raise Punch Item' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Raise Punch Item' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('says so when there are no certificates', () => {
    seed([], [])
    renderTab()
    expect(screen.getByText('No Handover Certificates')).toBeInTheDocument()
  })
})

describe('Handover tab: certificates', () => {
  it('asks before issuing a draft and issues only after the answer', () => {
    renderTab()
    fireEvent.click(within(certRow('1')).getByRole('button', { name: 'Issue' }))
    expect(within(dialog()).getByText('Issue this certificate to the client?')).toBeInTheDocument()
    expect(server.mutations.get('IssueHandoverCertificate')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Issue' }))
    expect(mutation('IssueHandoverCertificate')).toHaveBeenCalledWith({ variables: { id: '1' } })
  })

  it('does nothing when the Issue question is cancelled', () => {
    renderTab()
    fireEvent.click(within(certRow('1')).getByRole('button', { name: 'Issue' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mutation('IssueHandoverCertificate')).not.toHaveBeenCalled()
  })

  it('opens the existing Accept dialog and accepts with the date and the client representative', () => {
    renderTab()
    fireEvent.click(within(certRow('2')).getByRole('button', { name: 'Accept' }))
    expect(screen.getByText('Accept Certificate')).toBeInTheDocument()
    expect(server.mutations.get('AcceptHandoverCertificate')).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Accept' }).at(-1) as HTMLElement)
    expect(mutation('AcceptHandoverCertificate')).toHaveBeenCalledWith({
      variables: expect.objectContaining({ id: '2' }),
    })
  })

  it('rejects through the reason dialog from the row menu', () => {
    renderTab()
    menuOf('Actions for HC-002')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reject' }))
    expect(screen.getByText('Reject Certificate')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Reason for rejection…'), { target: { value: 'Snags left' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1) as HTMLElement)
    expect(mutation('RejectHandoverCertificate')).toHaveBeenCalledWith({
      variables: { id: '2', notes: 'Snags left' },
    })
  })

  it('asks before deleting a certificate', () => {
    renderTab()
    menuOf('Actions for HC-003')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(within(dialog()).getByText('Delete this certificate and all its items?')).toBeInTheDocument()
    expect(server.mutations.get('DeleteHandoverCertificate')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(mutation('DeleteHandoverCertificate')).toHaveBeenCalledWith({ variables: { id: '3' } })
  })

  it('opens the certificate form from Edit', () => {
    renderTab()
    menuOf('Actions for HC-001')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByText('Edit Certificate')).toBeInTheDocument()
  })

  it('gives someone who may not edit no certificate buttons at all', () => {
    renderTab(false)
    expect(screen.queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Actions for HC-/ })).not.toBeInTheDocument()
  })

  it('opens a row to the checklist and verifies an item with a name', () => {
    renderTab()
    fireEvent.click(certRow('2'))
    const itemRow = screen.getByTestId('ho-item-2b')
    fireEvent.click(within(itemRow).getByRole('button', { name: 'Verify' }))
    expect(screen.getByText('Verify Item')).toBeInTheDocument()
    expect(mutation('VerifyHandoverItem')).not.toHaveBeenCalled()
    fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: 'Dana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark Verified' }))
    expect(mutation('VerifyHandoverItem')).toHaveBeenCalledWith({
      variables: { id: '2b', verifiedBy: 'Dana' },
    })
  })

  it('asks before deleting a checklist item', () => {
    renderTab()
    fireEvent.click(certRow('2'))
    menuOf('Actions for Checklist 2b')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(within(dialog()).getByText('Delete this item?')).toBeInTheDocument()
    expect(server.mutations.get('DeleteHandoverItem')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(mutation('DeleteHandoverItem')).toHaveBeenCalledWith({ variables: { id: '2b' } })
  })

  it('opens the item form from + Add Item', () => {
    renderTab()
    fireEvent.click(certRow('2'))
    fireEvent.click(screen.getByRole('button', { name: '+ Add Item' }))
    expect(screen.getByText('Add Checklist Item')).toBeInTheDocument()
  })
})

describe('Handover tab: the Punch List', () => {
  it('lists every item with its status and counts the categories on chips', () => {
    renderTab()
    goPunch()
    expect(punchRow('1')).toHaveTextContent('Defect 1')
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(5)
    const cats = screen.getByRole('group', { name: 'Punch category' })
    expect(within(cats).getByRole('button', { name: /^All/ })).toHaveTextContent('5')
    expect(within(cats).getByRole('button', { name: /^A critical/ })).toHaveTextContent('2')
    expect(within(cats).getByRole('button', { name: /^B non-critical/ })).toHaveTextContent('2')
    expect(within(cats).getByRole('button', { name: /^C commissioning/ })).toHaveTextContent('1')
  })

  it('filters by category', () => {
    renderTab()
    goPunch()
    fireEvent.click(within(screen.getByRole('group', { name: 'Punch category' })).getByRole('button', { name: /^B non-critical/ }))
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(2)
    expect(screen.queryByTestId('punch-item-1')).not.toBeInTheDocument()
  })

  it('filters by ticked status chips and remembers them for the browser tab', () => {
    const { unmount } = renderTab()
    goPunch()
    const statuses = screen.getByRole('group', { name: 'Filter by status' })
    fireEvent.click(within(statuses).getByRole('button', { name: /^Closed/ }))
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(2)
    unmount()
    renderTab()
    goPunch()
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(2)
    expect(
      within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name: /^Closed/ }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('searches the number, title and area', () => {
    renderTab()
    goPunch()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), { target: { value: 'defect 3' } })
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(1)
    expect(screen.getByTestId('punch-item-3')).toBeInTheDocument()
  })

  it('says so when the filter hides everything', () => {
    renderTab()
    goPunch()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), { target: { value: 'zzzz' } })
    expect(screen.getByTestId('exec-no-matches')).toBeInTheDocument()
  })

  it('has one sign-off button per item, the supervisor first and the PM next, and none once closed', () => {
    renderTab()
    goPunch()
    expect(within(punchRow('1')).getByRole('button', { name: 'Supervisor Sign-Off' })).toBeInTheDocument()
    expect(within(punchRow('3')).getByRole('button', { name: 'PM Counter-Sign' })).toBeInTheDocument()
    expect(within(punchRow('4')).queryByRole('button', { name: /Sign/ })).not.toBeInTheDocument()
  })

  it('signs off the supervisor step through the name dialog', () => {
    renderTab()
    goPunch()
    fireEvent.click(within(punchRow('1')).getByRole('button', { name: 'Supervisor Sign-Off' }))
    fireEvent.change(screen.getByPlaceholderText('Full name (optional)'), { target: { value: 'Omar' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Sign Off' }))
    expect(mutation('SupervisorSignPunch')).toHaveBeenCalledWith({ variables: { id: '1', signedBy: 'Omar' } })
  })

  it('counter-signs the PM step', () => {
    renderTab()
    goPunch()
    fireEvent.click(within(punchRow('3')).getByRole('button', { name: 'PM Counter-Sign' }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Counter-Sign & Close' }))
    expect(mutation('PmSignPunch')).toHaveBeenCalledWith({ variables: { id: '3', signedBy: null } })
  })

  it('has every punch action for someone who may not edit certificates (the punch list was never gated)', () => {
    renderTab(false)
    goPunch()
    expect(within(punchRow('1')).getByRole('button', { name: 'Supervisor Sign-Off' })).toBeInTheDocument()
    menuOf('Actions for P-01')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Edit', 'Mark In Progress', 'Delete'])
  })

  it('marks an open item in progress at once, with no question', () => {
    renderTab()
    goPunch()
    menuOf('Actions for P-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark In Progress' }))
    expect(mutation('UpdatePunchStatus')).toHaveBeenCalledWith({ variables: { id: '1', status: 'in_progress' } })
  })

  it('asks before reopening an item', () => {
    renderTab()
    goPunch()
    menuOf('Actions for P-03')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen' }))
    expect(within(dialog()).getByText('Reopen P-03? Sign-offs will be cleared.')).toBeInTheDocument()
    expect(server.mutations.get('ReopenPunch')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Reopen' }))
    expect(mutation('ReopenPunch')).toHaveBeenCalledWith({ variables: { id: '3' } })
  })

  it('asks before deleting an item', () => {
    renderTab()
    goPunch()
    menuOf('Actions for P-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(within(dialog()).getByText('Delete P-01?')).toBeInTheDocument()
    expect(server.mutations.get('DeletePunchItem')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(mutation('DeletePunchItem')).toHaveBeenCalledWith({ variables: { id: '1' } })
  })

  it('opens the edit form from the menu', () => {
    renderTab()
    goPunch()
    menuOf('Actions for P-01')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(within(dialog()).getByText('Edit P-01')).toBeInTheDocument()
  })

  it('opens an item to the sign-off workflow and the photos, and asks before deleting a photo', () => {
    seed(CERTS, [
      punch('1', 'A', 'open', {
        photos: [{ id: 'ph1', punchId: '1', fileId: null, url: 'https://x/a.jpg', caption: 'door', uploadedBy: null, createdAt: '' }],
        photoCount: 1,
      }),
    ])
    renderTab()
    goPunch()
    fireEvent.click(punchRow('1'))
    const details = screen.getByTestId('punch-details-1')
    expect(details).toHaveTextContent('Sign-Off Workflow')
    expect(details).toHaveTextContent('Photo Evidence (1)')
    fireEvent.click(within(details).getByRole('button', { name: 'Delete photo?' }))
    expect(within(dialog()).getByText('Delete this photo?')).toBeInTheDocument()
    expect(server.mutations.get('DeletePunchPhoto')).not.toHaveBeenCalled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(mutation('DeletePunchPhoto')).toHaveBeenCalledWith({ variables: { id: 'ph1' } })
  })

  it('keeps showing its list while it refetches', () => {
    server.queries.set('ProjectPunchItems', {
      data: { projectPunchItems: PUNCH },
      loading: true,
      refetch: vi.fn().mockResolvedValue({}),
    })
    renderTab()
    goPunch()
    expect(screen.getAllByTestId(/^punch-item-/)).toHaveLength(5)
  })

  it('has Export CSV and the empty state with a way to raise the first item', () => {
    seed(CERTS, [])
    renderTab()
    goPunch()
    expect(screen.getByText('No Punch Items')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Export CSV/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Raise First Punch Item' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('offers Export CSV when there are items', () => {
    renderTab()
    goPunch()
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeInTheDocument()
  })
})
