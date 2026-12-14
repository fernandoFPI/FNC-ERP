// The project Execution tab in the shared frame (playbook #134): a header with the open section's one main action and four totals, the
// six sections as tabs (QA/QC as one tab with three filters), and records that are one line each until they are opened, with status
// chips and a search box. Renders the real tab with the data and the upload API stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import { ExecutionTab } from '../ProjectDetail'
import { useToastStore } from '../../../../store/toastStore'

vi.mock('../../../../lib/axios', () => ({ api: { post: vi.fn(), get: vi.fn() } }))

// The report window has its own tests (components/projects/__tests__/DailyReportWindow.test.tsx); here only what the tab hands it is looked at.
const windowProps = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }))
vi.mock('../../../../components/projects/DailyReportWindow', () => ({
  DailyReportWindow: (props: Record<string, unknown>) => {
    windowProps.last = props
    return <div data-testid="report-window">{String((props.report as { reportNumber?: string } | null)?.reportNumber ?? 'new report')}</div>
  },
}))

type Props = React.ComponentProps<typeof ExecutionTab>

const PAST = '2000-01-01'
const FUTURE = '2999-01-01'
const file = (id: string) => ({
  id,
  fileId: `f-${id}`,
  filename: `${id}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 100,
  title: null,
  createdAt: '2026-11-01T00:00:00Z',
  downloadUrl: 'https://files.test/x',
})
const base = { projectId: 'p-1', createdAt: '2026-11-01', updatedAt: '2026-11-01' }

const rfis = [
  {
    ...base,
    id: 'rfi-1',
    rfiNumber: '006',
    subject: 'Clarify slab thickness',
    description: 'Drawing says 200, spec says 250',
    drawingRef: 'STR-014',
    specRef: null,
    raisedByName: 'Rebin',
    raisedDate: '2026-11-10',
    requiredDate: PAST,
    respondedDate: null,
    status: 'open',
    response: null,
    respondedByName: null,
    files: [file('a'), file('b')],
  },
  {
    ...base,
    id: 'rfi-2',
    rfiNumber: '005',
    subject: 'Door hardware schedule',
    description: 'Hardware set missing',
    drawingRef: null,
    specRef: null,
    raisedByName: 'Sara',
    raisedDate: '2026-11-08',
    requiredDate: FUTURE,
    respondedDate: null,
    status: 'open',
    response: null,
    respondedByName: null,
    files: [],
  },
  {
    ...base,
    id: 'rfi-3',
    rfiNumber: '004',
    subject: 'Paint colour corridor',
    description: 'Colour missing',
    drawingRef: null,
    specRef: null,
    raisedByName: 'Dilan',
    raisedDate: '2026-11-02',
    requiredDate: PAST,
    respondedDate: '2026-11-04',
    status: 'responded',
    response: 'Use RAL 9010',
    respondedByName: 'Consultant',
    files: [],
  },
  {
    ...base,
    id: 'rfi-4',
    rfiNumber: '003',
    subject: 'Anchor bolt depth',
    description: 'Not dimensioned',
    drawingRef: null,
    specRef: null,
    raisedByName: 'Dilan',
    raisedDate: '2026-10-20',
    requiredDate: PAST,
    respondedDate: '2026-10-22',
    status: 'closed',
    response: 'Detail 4 revised',
    respondedByName: 'Consultant',
    files: [],
  },
]
const siteInstructions = [
  {
    ...base,
    id: 'si-1',
    siNumber: '004',
    subject: 'Relocate pump room door',
    description: 'Move 600 mm east',
    issuedBy: 'Client engineer',
    issuedDate: '2026-11-11',
    acknowledgedByName: null,
    acknowledgedDate: null,
    potentialVo: true,
    voRef: null,
    status: 'open',
    files: [],
  },
  {
    ...base,
    id: 'si-2',
    siNumber: '003',
    subject: 'Extra roof edge fixing',
    description: 'Every 400 mm',
    issuedBy: 'Client engineer',
    issuedDate: '2026-11-07',
    acknowledgedByName: 'Sara',
    acknowledgedDate: '2026-11-08',
    potentialVo: false,
    voRef: null,
    status: 'acknowledged',
    files: [],
  },
]
const itps = [
  {
    ...base,
    id: 'itp-1',
    title: 'Concrete works',
    workPackage: 'WP-1',
    discipline: 'structural',
    revision: 'B',
    status: 'approved',
    createdByName: 'Sara',
    items: [],
  },
  {
    ...base,
    id: 'itp-2',
    title: 'Electrical first fix',
    workPackage: 'WP-4',
    discipline: 'electrical',
    revision: 'A',
    status: 'draft',
    createdByName: 'Sara',
    items: [],
  },
]
const inspectionRequests = [
  {
    ...base,
    id: 'ir-1',
    irNumber: '009',
    title: 'Rebar inspection slab one',
    itpId: null,
    workPackage: null,
    location: 'Level 1',
    requestedDate: '2026-11-12',
    requestedByName: 'Sara',
    inspectorName: null,
    actualDate: null,
    status: 'pending',
    result: null,
    remarks: null,
    files: [],
  },
  {
    ...base,
    id: 'ir-2',
    irNumber: '006',
    title: 'Waterproofing test',
    itpId: null,
    workPackage: null,
    location: 'Roof',
    requestedDate: '2026-11-04',
    requestedByName: 'Sara',
    inspectorName: 'Client',
    actualDate: '2026-11-05',
    status: 'accepted',
    result: 'pass',
    remarks: 'All good',
    files: [],
  },
]
const ncrs = [
  {
    ...base,
    id: 'ncr-1',
    ncrNumber: '003',
    title: 'Honeycombing at column C4',
    description: 'Cast on 5 Nov',
    workPackage: null,
    location: null,
    raisedByName: 'Rebin',
    raisedDate: '2026-11-06',
    severity: 'major',
    rootCause: null,
    correctiveAction: null,
    preventiveAction: null,
    dueDate: null,
    closedDate: null,
    closedByName: null,
    status: 'open',
    files: [],
  },
  {
    ...base,
    id: 'ncr-2',
    ncrNumber: '002',
    title: 'Wrong rebar cover',
    description: 'Measured 25 mm',
    workPackage: null,
    location: null,
    raisedByName: 'Rebin',
    raisedDate: '2026-10-30',
    severity: 'minor',
    rootCause: null,
    correctiveAction: null,
    preventiveAction: null,
    dueDate: null,
    closedDate: null,
    closedByName: null,
    status: 'pending_close',
    files: [],
  },
  {
    ...base,
    id: 'ncr-3',
    ncrNumber: '001',
    title: 'Damaged formwork ties',
    description: 'Replaced',
    workPackage: null,
    location: null,
    raisedByName: 'Rebin',
    raisedDate: '2026-10-18',
    severity: 'minor',
    rootCause: null,
    correctiveAction: 'Returned',
    preventiveAction: null,
    dueDate: null,
    closedDate: '2026-10-20',
    closedByName: 'Rebin',
    status: 'closed',
    files: [],
  },
]
const hse = (
  id: string,
  recordType: string,
  title: string,
  status: string,
  extra: object = {},
) => ({
  ...base,
  id,
  recordType,
  title,
  recordDate: '2026-11-09',
  conductedBy: 'Sara',
  location: 'Site',
  description: `${title} details`,
  attendeeCount: null,
  attendeeNames: null,
  incidentType: null,
  severity: null,
  injuredPerson: null,
  rootCause: null,
  correctiveAction: null,
  correctiveDueDate: null,
  correctiveClosedDate: null,
  observationType: null,
  ptwType: null,
  ptwNumber: null,
  validFrom: null,
  validTo: null,
  approvedBy: null,
  ptwStatus: null,
  status,
  files: [],
  ...extra,
})
const hseRecords = [
  hse('h-1', 'toolbox_talk', 'Working at height', 'closed'),
  hse('h-2', 'observation', 'Unprotected stair edge', 'open'),
  hse('h-3', 'ptw', 'Hot work permit', 'open', { ptwStatus: 'pending', ptwNumber: 'PTW-014' }),
]
const dailyReport = (over: Record<string, unknown> = {}) => ({
  ...base,
  id: 'dr-1',
  reportNumber: 'DR-041',
  reportDate: '2026-11-12',
  preparedBy: 'Sara',
  weatherConditions: null,
  siteLocation: null,
  shift: null,
  siteSupervisor: null,
  clientRepresentative: null,
  status: 'submitted',
  submittedAt: '2026-11-12T10:00:00Z',
  submittedByName: 'Sara',
  activities: [],
  companyWorkers: [],
  dailyPaidWorkers: [],
  equipment: [],
  stoppages: [],
  problems: [],
  incompleteActivities: [],
  tomorrowPlan: [],
  createdByName: 'Sara',
  callerCanReopen: false,
  photos: [],
  ...over,
})
const dailyReports = [dailyReport()]

function Harness({ over }: { over: Partial<Props> }) {
  const { theme } = useTheme()
  const fn = vi.fn()
  const props = {
    projectId: 'p-1',
    theme: theme as unknown as Record<string, string>,
    isEditable: true,
    isAdmin: true,
    rfis,
    siteInstructions,
    itps,
    inspectionRequests,
    ncrs,
    hseRecords,
    drawings: [],
    rfqLines: [],
    team: [],
    dailyReports,
    ifcDocs: [],
    onCreateRFI: fn,
    onUpdateRFI: fn,
    onRespondRFI: fn,
    onDeleteRFI: fn,
    onUploadRFIFile: fn,
    onDeleteRFIFile: fn,
    onCreateSI: fn,
    onUpdateSI: fn,
    onDeleteSI: fn,
    onUploadSIFile: fn,
    onDeleteSIFile: fn,
    onCreateITP: fn,
    onUpdateITP: fn,
    onDeleteITP: fn,
    onUpsertITPItems: fn,
    onRecordITPResult: fn,
    onCreateIR: fn,
    onUpdateIR: fn,
    onDeleteIR: fn,
    onUploadIRFile: fn,
    onDeleteIRFile: fn,
    onCreateNCR: fn,
    onUpdateNCR: fn,
    onDeleteNCR: fn,
    onUploadNCRFile: fn,
    onDeleteNCRFile: fn,
    onCreateHSE: fn,
    onUpdateHSE: fn,
    onDeleteHSE: fn,
    onUploadHSEFile: fn,
    onDeleteHSEFile: fn,
    onDeleteDailyReport: fn,
    onDailyReportsChanged: fn,
    projectName: 'Mr. Rizgar',
    ...over,
  } as unknown as Props
  return <ExecutionTab {...props} />
}

function show(over: Partial<Props> = {}) {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <Harness over={over} />
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const nav = () => screen.getByRole('navigation', { name: 'Execution' })
const tab = (name: RegExp) => within(nav()).getByRole('button', { name })
const go = (name: RegExp) => fireEvent.click(tab(name))
const action = () => screen.queryByTestId('exec-header-action')
const header = (text: string) => screen.getByText(text).closest<HTMLElement>('[role="button"]')
const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error('missing element')
  return v
}

beforeEach(() => {
  window.sessionStorage.clear()
})
afterEach(() => {
  window.sessionStorage.clear()
})

describe('the totals row and the header', () => {
  it('names the tab and answers what needs attention from the lists it already has', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Execution' })).toBeInTheDocument()
    // two RFIs are open, one of them past its required date
    expect(screen.getByTestId('exec-kpi-rfis')).toHaveTextContent('2')
    expect(screen.getByTestId('exec-kpi-rfis-overdue')).toHaveTextContent(
      '1 past their required date',
    )
    // two NCRs are not closed (open and pending close), one of them major
    expect(screen.getByTestId('exec-kpi-ncrs')).toHaveTextContent('2')
    expect(screen.getByTestId('exec-kpi-ncrs-serious')).toHaveTextContent('1 major or critical')
    expect(screen.getByTestId('exec-kpi-inspections')).toHaveTextContent('1')
    expect(screen.getByTestId('exec-kpi-report')).toHaveTextContent('2026-11-12')
  })

  it('has no main action on the read-only drawing register, and one named for the section on every other', () => {
    show()
    expect(action()).not.toBeInTheDocument()
    const expected: [RegExp, string][] = [
      [/^RFIs/, '+ New RFI'],
      [/^Site Instructions/, '+ New Site Instruction'],
      [/^QA\/QC/, '+ New ITP'],
      [/^HSE/, '+ New HSE record'],
      [/^Daily Reports/, '+ New Report'],
    ]
    for (const [name, label] of expected) {
      go(name)
      expect(within(must(action())).getByRole('button')).toHaveTextContent(label)
    }
  })

  it('opens the right form from the header', () => {
    show()
    go(/^RFIs/)
    fireEvent.click(within(must(action())).getByRole('button'))
    expect(screen.getByRole('heading', { name: i18n.t('proj.detail.newRfi') })).toBeInTheDocument()
  })

  it('draws no action for someone who may not edit', () => {
    show({ isEditable: false })
    for (const name of [/^RFIs/, /^Site Instructions/, /^QA\/QC/, /^HSE/, /^Daily Reports/]) {
      go(name)
      expect(action()).not.toBeInTheDocument()
    }
  })

  it('has no second Add button inside a section any more', () => {
    show()
    go(/^HSE/)
    expect(screen.getAllByRole('button', { name: '+ New HSE record' })).toHaveLength(1)
    go(/^Daily Reports/)
    expect(screen.getAllByRole('button', { name: '+ New Report' })).toHaveLength(1)
    go(/^RFIs/)
    expect(screen.queryByRole('button', { name: /^Add$/ })).not.toBeInTheDocument()
  })
})

describe('the tabs', () => {
  it('lists the six sections with their totals, QA/QC adding up its three lists', () => {
    show()
    expect(tab(/^IFC Drawing Register/)).toBeInTheDocument()
    expect(tab(/^RFIs/)).toHaveTextContent('(4)')
    expect(tab(/^Site Instructions/)).toHaveTextContent('(2)')
    expect(tab(/^QA\/QC/)).toHaveTextContent('(7)') // 2 ITPs + 2 requests + 3 NCRs
    expect(tab(/^HSE/)).toHaveTextContent('(3)')
    expect(tab(/^Daily Reports/)).toHaveTextContent('(1)')
  })

  it('marks the current section and starts on the drawing register', () => {
    show()
    expect(tab(/^IFC Drawing Register/)).toHaveAttribute('aria-current', 'page')
    go(/^RFIs/)
    expect(tab(/^RFIs/)).toHaveAttribute('aria-current', 'page')
    expect(tab(/^IFC Drawing Register/)).not.toHaveAttribute('aria-current')
  })

  it('keeps QA/QC as one tab with its three lists as filters', () => {
    show()
    go(/^QA\/QC/)
    const group = screen.getByRole('group', { name: 'Quality records' })
    expect(within(group).getByRole('button', { name: /ITPs/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText('Concrete works')).toBeInTheDocument()
    fireEvent.click(within(group).getByRole('button', { name: /Inspection Requests/ }))
    expect(screen.getByText('Rebar inspection slab one')).toBeInTheDocument()
    expect(screen.queryByText('Concrete works')).not.toBeInTheDocument()
    expect(within(must(action())).getByRole('button')).toHaveTextContent('+ New Inspection Request')
    fireEvent.click(within(group).getByRole('button', { name: /NCRs/ }))
    expect(screen.getByText('Honeycombing at column C4')).toBeInTheDocument()
    expect(within(must(action())).getByRole('button')).toHaveTextContent('+ New NCR')
  })
})

describe('records are one line until they are opened', () => {
  it('shows the number, title, status, answered tick and attachments on the line, and hides the rest', () => {
    show()
    go(/^RFIs/)
    const head = must(header('Clarify slab thickness'))
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(head).toHaveTextContent('RFI')
    expect(within(head).getByLabelText('Attachments: 2')).toBeInTheDocument()
    expect(within(must(header('Paint colour corridor'))).getByText(/Answered/)).toBeInTheDocument()
    expect(within(head).queryByText(/Answered/)).not.toBeInTheDocument()
    expect(screen.getByText('Drawing says 200, spec says 250')).not.toBeVisible()
  })

  it('opens and closes a record with a click', () => {
    show()
    go(/^RFIs/)
    const head = must(header('Clarify slab thickness'))
    fireEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Drawing says 200, spec says 250')).toBeVisible()
    fireEvent.click(head)
    expect(head).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Drawing says 200, spec says 250')).not.toBeVisible()
  })

  it('opens one record without opening the others', () => {
    show()
    go(/^RFIs/)
    fireEvent.click(must(header('Clarify slab thickness')))
    expect(screen.getByText('Hardware set missing')).not.toBeVisible()
  })

  it('answers Enter and Space on the line, and is a tab stop', () => {
    show()
    go(/^RFIs/)
    const head = must(header('Door hardware schedule'))
    expect(head).toHaveAttribute('tabindex', '0')
    fireEvent.keyDown(head, { key: 'Enter' })
    expect(head).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(head, { key: ' ' })
    expect(head).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(head, { key: 'a' })
    expect(head).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves a key pressed on something inside the line to that thing, not to the line', () => {
    show()
    go(/^RFIs/)
    const head = must(header('Clarify slab thickness'))
    fireEvent.keyDown(within(head).getByLabelText('Attachments: 2'), { key: 'Enter' })
    expect(head).toHaveAttribute('aria-expanded', 'false')
  })

  it('draws a line under the header only while the record is open', () => {
    show()
    go(/^RFIs/)
    const head = must(header('Clarify slab thickness'))
    // jsdom may drop a `none` shorthand, so check that the solid line is not there
    expect(head.style.borderBottom).not.toContain('solid')
    fireEvent.click(head)
    expect(head.style.borderBottom).toContain('solid')
  })

  it('shows the Respond, Edit and Delete buttons only once the record is open', () => {
    show()
    go(/^RFIs/)
    const first = must(must(header('Clarify slab thickness')).parentElement)
    const respond = within(first).getByRole('button', { name: 'Respond', hidden: true })
    expect(respond).not.toBeVisible()
    fireEvent.click(must(header('Clarify slab thickness')))
    expect(respond).toBeVisible()
  })

  it('does the same for site instructions, inspection requests, NCRs and HSE records', () => {
    show()
    const cases: [RegExp, string, string][] = [
      [/^Site Instructions/, 'Relocate pump room door', 'Move 600 mm east'],
      [/^HSE/, 'Unprotected stair edge', 'Unprotected stair edge details'],
    ]
    for (const [name, title, detail] of cases) {
      go(name)
      expect(screen.getByText(detail)).not.toBeVisible()
      fireEvent.click(must(header(title)))
      expect(screen.getByText(detail)).toBeVisible()
    }
    go(/^QA\/QC/)
    const group = screen.getByRole('group', { name: 'Quality records' })
    fireEvent.click(within(group).getByRole('button', { name: /Inspection Requests/ }))
    expect(screen.getByText('Level 1', { exact: false })).not.toBeVisible()
    fireEvent.click(must(header('Rebar inspection slab one')))
    expect(screen.getByText('Level 1', { exact: false })).toBeVisible()
    fireEvent.click(within(group).getByRole('button', { name: /NCRs/ }))
    expect(screen.getByText('Cast on 5 Nov')).not.toBeVisible()
    fireEvent.click(must(header('Honeycombing at column C4')))
    expect(screen.getByText('Cast on 5 Nov')).toBeVisible()
  })

  it('does not open a record when the permit status select inside its line is used', () => {
    show()
    go(/^HSE/)
    const head = must(header('Hot work permit'))
    fireEvent.click(within(head).getByRole('combobox'))
    expect(head).toHaveAttribute('aria-expanded', 'false')
  })

  it('keeps a record open while the section is left and come back to', () => {
    show()
    go(/^RFIs/)
    fireEvent.click(must(header('Clarify slab thickness')))
    go(/^Site Instructions/)
    go(/^RFIs/)
    expect(must(header('Clarify slab thickness'))).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('status chips and search', () => {
  it('draws a chip for each status that occurs, with its count, and filters on a tick', () => {
    show()
    go(/^RFIs/)
    const chips = screen.getByRole('group', { name: 'Filter by status' })
    expect(within(chips).getByRole('button', { name: /^All 4/ })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: /^Open 2/ })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: /^Responded 1/ })).toBeInTheDocument()
    expect(within(chips).getByRole('button', { name: /^Closed 1/ })).toBeInTheDocument()
    fireEvent.click(within(chips).getByRole('button', { name: /^Closed 1/ }))
    expect(screen.getByText('Anchor bolt depth')).toBeInTheDocument()
    expect(screen.queryByText('Clarify slab thickness')).not.toBeInTheDocument()
    fireEvent.click(within(chips).getByRole('button', { name: /^All/ }))
    expect(screen.getByText('Clarify slab thickness')).toBeInTheDocument()
  })

  it('writes a status as words, not as the stored word', () => {
    show()
    go(/^QA\/QC/)
    const group = screen.getByRole('group', { name: 'Quality records' })
    fireEvent.click(within(group).getByRole('button', { name: /NCRs/ }))
    expect(
      within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', {
        name: /^Pending close 1/,
      }),
    ).toBeInTheDocument()
  })

  it('remembers the ticked statuses for the browser tab, per project and per list', () => {
    show()
    go(/^RFIs/)
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', {
        name: /^Closed/,
      }),
    )
    expect(JSON.parse(window.sessionStorage.getItem('project-exec-rfis:p-1') ?? 'null')).toEqual([
      'closed',
    ])
    expect(window.sessionStorage.getItem('project-exec-si:p-1')).toBeNull()
  })

  it('applies a remembered filter when the tab is opened again', () => {
    window.sessionStorage.setItem('project-exec-rfis:p-1', JSON.stringify(['responded']))
    show()
    go(/^RFIs/)
    expect(screen.getByText('Paint colour corridor')).toBeInTheDocument()
    expect(screen.queryByText('Clarify slab thickness')).not.toBeInTheDocument()
  })

  it('drops a remembered status that no record carries any more, instead of hiding everything', () => {
    window.sessionStorage.setItem('project-exec-rfis:p-1', JSON.stringify(['gone']))
    show()
    go(/^RFIs/)
    expect(screen.getByText('Clarify slab thickness')).toBeInTheDocument()
    expect(screen.getByText('Anchor bolt depth')).toBeInTheDocument()
  })

  it('searches the number and the title, in any order', () => {
    show()
    go(/^RFIs/)
    const box = screen.getByPlaceholderText('Search number or title')
    fireEvent.change(box, { target: { value: 'thickness slab' } })
    expect(screen.getByText('Clarify slab thickness')).toBeInTheDocument()
    expect(screen.queryByText('Door hardware schedule')).not.toBeInTheDocument()
    fireEvent.change(box, { target: { value: '005' } })
    expect(screen.getByText('Door hardware schedule')).toBeInTheDocument()
    expect(screen.queryByText('Clarify slab thickness')).not.toBeInTheDocument()
  })

  it('says nothing matches when the search finds nothing, and brings the list back when it is cleared', () => {
    show()
    go(/^RFIs/)
    const box = screen.getByPlaceholderText('Search number or title')
    fireEvent.change(box, { target: { value: 'zzzz' } })
    expect(screen.getByTestId('exec-no-matches')).toHaveTextContent('Nothing matches the filter.')
    fireEvent.change(box, { target: { value: '' } })
    expect(screen.queryByTestId('exec-no-matches')).not.toBeInTheDocument()
    expect(screen.getByText('Clarify slab thickness')).toBeInTheDocument()
  })

  it('starts a new search when another section is opened', () => {
    show()
    go(/^RFIs/)
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'slab' },
    })
    go(/^Site Instructions/)
    expect(screen.getByPlaceholderText('Search number or title')).toHaveValue('')
    expect(screen.getByText('Relocate pump room door')).toBeInTheDocument()
  })

  it('combines the HSE type buttons with the status chips and the search', () => {
    show()
    go(/^HSE/)
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', {
        name: /^Open 2/,
      }),
    )
    expect(screen.getByText('Unprotected stair edge')).toBeInTheDocument()
    expect(screen.getByText('Hot work permit')).toBeInTheDocument()
    expect(screen.queryByText('Working at height')).not.toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'hot' },
    })
    expect(screen.queryByText('Unprotected stair edge')).not.toBeInTheDocument()
    expect(screen.getByText('Hot work permit')).toBeInTheDocument()
  })

  it('keeps the HSE tab total when a record type is picked, and says nothing matches when the search finds nothing', () => {
    show()
    go(/^HSE/)
    fireEvent.click(screen.getByRole('button', { name: 'Observation' }))
    expect(tab(/^HSE/)).toHaveTextContent('(3)')
    expect(screen.getByText('Unprotected stair edge')).toBeInTheDocument()
    expect(screen.queryByText('Working at height')).not.toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'zzzz' },
    })
    expect(screen.getByTestId('exec-no-matches')).toBeInTheDocument()
  })

  it('filters the ITPs too', () => {
    show()
    go(/^QA\/QC/)
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'electrical' },
    })
    expect(screen.getByText('Electrical first fix')).toBeInTheDocument()
    expect(screen.queryByText('Concrete works')).not.toBeInTheDocument()
  })

  it('draws no filter bar for a project with no records in that list', () => {
    show({ rfis: [] })
    go(/^RFIs/)
    expect(screen.queryByPlaceholderText('Search number or title')).not.toBeInTheDocument()
    expect(screen.getByText(i18n.t('proj.detail.noRfisRaisedYet'))).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('reads with no raw key and no unfilled placeholder', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
      fireEvent.click(within(screen.getByRole('navigation')).getAllByRole('button')[1])
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('daily reports (playbook #182)', () => {
  const draft = dailyReport({ id: 'dr-2', reportNumber: 'DR-042', reportDate: '2026-11-13', status: 'draft', submittedAt: null, submittedByName: null })

  it('lists the reports as cards, and opens a new report in the window with the project', () => {
    show({ dailyReports: [dailyReport(), draft] as never })
    go(/^Daily Reports/)
    expect(screen.getByTestId('dsr-card-dr-1')).toBeInTheDocument()
    expect(screen.getByTestId('dsr-card-dr-2')).toBeInTheDocument()
    expect(screen.queryByTestId('report-window')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ New Report' }))
    expect(screen.getByTestId('report-window')).toHaveTextContent('new report')
    expect(windowProps.last).toMatchObject({ projectId: 'p-1', projectName: 'Mr. Rizgar', report: null, isEditable: true })
  })

  it('opens an existing report in the window, and closes it again', () => {
    show({ dailyReports: [dailyReport(), draft] as never })
    go(/^Daily Reports/)
    fireEvent.click(within(screen.getByTestId('dsr-card-dr-2')).getByRole('button', { name: 'Continue' }))
    expect(screen.getByTestId('report-window')).toHaveTextContent('DR-042')
    ;(windowProps.last?.onClose as () => void)()
    return waitFor(() => expect(screen.queryByTestId('report-window')).toBeNull())
  })

  it('reloads the list when the window changed something', () => {
    const changed = vi.fn()
    show({ dailyReports: [draft] as never, onDailyReportsChanged: changed })
    go(/^Daily Reports/)
    fireEvent.click(screen.getByRole('button', { name: '+ New Report' }))
    ;(windowProps.last?.onChanged as () => void)()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('deletes a report only after the toast is confirmed, by its id', () => {
    const del = vi.fn()
    show({ dailyReports: [draft] as never, onDeleteDailyReport: del })
    go(/^Daily Reports/)
    fireEvent.click(within(screen.getByTestId('dsr-card-dr-2')).getByRole('button', { name: 'Delete' }))
    expect(del).not.toHaveBeenCalled()
    const toast = useToastStore.getState().toasts.at(-1)
    toast?.actions?.find((a) => a.label === 'Delete')?.onClick()
    expect(del).toHaveBeenCalledWith('dr-2')
  })

  it('counts only a submitted report for the last-report figure: a draft is not filed', () => {
    show({ dailyReports: [draft] as never })
    expect(screen.getByTestId('exec-kpi-report')).not.toHaveTextContent('2026-11-13')
    show({ dailyReports: [dailyReport(), draft] as never })
    expect(screen.getAllByTestId('exec-kpi-report').at(-1)).toHaveTextContent('2026-11-12')
  })

  it('gives someone who cannot edit no button to start a report, and only views a draft', () => {
    show({ dailyReports: [draft] as never, isEditable: false })
    go(/^Daily Reports/)
    expect(screen.queryByRole('button', { name: '+ New Report' })).toBeNull()
    expect(within(screen.getByTestId('dsr-card-dr-2')).getByRole('button', { name: 'View' })).toBeInTheDocument()
  })
})
