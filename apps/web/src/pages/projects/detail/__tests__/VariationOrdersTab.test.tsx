// The Variation Orders tab in the shared project-tab frame (playbook #138): a header with the new-VO action, the currency switch and four
// figures; Register and Analysis as tabs; one compact line per VO with the next step on it and the rest in a menu; status chips and a
// search. Renders the real tab.
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))
vi.mock('../../../../hooks/useRecordLock', () => {
  const lock = { loading: false, lockedByMe: true, lockedByOther: false, lockedByName: null }
  return { useRecordLock: () => lock }
})

import { VariationOrdersTab } from '../ProjectDetail'

type TabProps = React.ComponentProps<typeof VariationOrdersTab>
type VO = TabProps['variationOrders'][number]

const base = {
  description: null,
  receivedDate: null,
  instructionDate: null,
  scheduleImpactDays: 0,
  approvedValue: null,
  clientRef: null,
  impactAnalysis: null,
  technicalNotes: null,
  submittedAt: null,
  decidedAt: null,
  rejectionReason: null,
  contractId: null,
  appliedValue: null,
  costItems: [],
  correspondence: [],
  drawings: [],
  projectId: 'p-1',
  createdAt: '',
  updatedAt: '',
  changeType: 'additional_work',
  initiatedBy: 'client',
  currencyCode: 'USD',
}
const mk = (over: Partial<VO>): VO => ({ ...base, ...over }) as VO

const VOS: VO[] = [
  mk({
    id: 'v1',
    voNumber: 'VO-001',
    title: 'Additional cable tray',
    status: 'approved',
    voValue: 42000,
    approvedValue: 38500,
    appliedValue: 38500,
    contractId: 'k-1',
    scheduleImpactDays: 7,
    clientRef: 'CL-118',
    receivedDate: '2026-09-14',
    description: 'A second tray run on level 2.',
  }),
  mk({
    id: 'v2',
    voNumber: 'VO-002',
    title: 'Omit car park lighting',
    status: 'under_review',
    voValue: -9800,
    changeType: 'omission',
    initiatedBy: 'engineer',
    scheduleImpactDays: -3,
  }),
  mk({
    id: 'v3',
    voNumber: 'VO-003',
    title: 'Fire alarm panel upgrade',
    status: 'submitted',
    voValue: 15200,
    changeType: 'substitution',
    initiatedBy: 'regulatory',
  }),
  mk({
    id: 'v4',
    voNumber: 'VO-004',
    title: 'Extra site fencing',
    status: 'draft',
    voValue: 3100,
    initiatedBy: 'contractor',
  }),
  mk({
    id: 'v5',
    voNumber: 'VO-005',
    title: 'Acceleration of block C',
    status: 'rejected',
    voValue: 21000,
    changeType: 'acceleration',
    rejectionReason: 'Priced below the overtime cost',
  }),
  mk({
    id: 'v6',
    voNumber: 'VO-006',
    title: 'Gravel base for the road',
    status: 'submitted',
    currencyCode: 'IQD',
    voValue: 12500000,
    initiatedBy: 'contractor',
  }),
]

function Harness(over: Partial<TabProps>) {
  const { theme } = useTheme()
  return (
    <VariationOrdersTab
      projectId="p-1"
      th={theme as unknown as Record<string, string>}
      isAdmin
      variationOrders={VOS}
      contracts={[{ id: 'k-1', contractNumber: 'BA-3437-2021', contractName: 'Main contract' }]}
      onCreateVO={vi.fn()}
      onUpdateVO={vi.fn()}
      onDeleteVO={vi.fn()}
      onSubmitVO={vi.fn()}
      onApproveVO={vi.fn()}
      onRejectVO={vi.fn()}
      onSetVOStatus={vi.fn()}
      onCreateCostItem={vi.fn()}
      onUpdateCostItem={vi.fn()}
      onDeleteCostItem={vi.fn()}
      onCreateCorrespondence={vi.fn()}
      onDeleteCorrespondence={vi.fn()}
      onAddDrawing={vi.fn()}
      onRemoveDrawing={vi.fn()}
      {...over}
    />
  )
}

const renderTab = (over: Partial<TabProps> = {}) =>
  render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness {...over} />
      </ThemeProvider>
    </MemoryRouter>,
  )

const nav = () => screen.getByRole('navigation', { name: 'Variation order sections' })
const row = (id: string) => screen.getByTestId(`vo-row-${id}`)
const pickCurrency = (c: string) => {
  fireEvent.click(within(screen.getByTestId('vo-currency-switch')).getByRole('button', { name: c }))
}
const openMenu = (voNumber: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${voNumber}` }))
}
const menuLabels = () => screen.getAllByRole('menuitem').map((i) => i.textContent)

beforeEach(() => {
  sessionStorage.clear()
  view.phone = false
})

describe('Variation Orders tab: the header', () => {
  it('shows the four figures of the currency most VOs are in', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Variation Orders' })).toBeInTheDocument()
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('6')
    // submitted and under review, in every currency: VO-002, VO-003 and VO-006
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('3 waiting for a decision')
    // the approved VO counts at the approved value, not the asked value
    expect(screen.getByTestId('vo-kpi-approved')).toHaveTextContent('38,500.00')
    expect(screen.getByTestId('vo-kpi-pending')).toHaveTextContent('5,400.00')
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('+7 days')
  })

  it('has the new-VO action on the Register and not on the Analysis', () => {
    renderTab()
    expect(screen.getByRole('button', { name: '+ New VO' })).toBeInTheDocument()
    fireEvent.click(within(nav()).getByRole('button', { name: 'Analysis' }))
    expect(screen.queryByRole('button', { name: '+ New VO' })).not.toBeInTheDocument()
  })

  it('opens the new variation order dialog from the header', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: '+ New VO' }))
    expect(screen.getByText('New Variation Order')).toBeInTheDocument()
  })

  it('has no new-VO action for someone who may not edit', () => {
    renderTab({ isAdmin: false })
    expect(screen.queryByTestId('vo-header-action')).not.toBeInTheDocument()
  })

  it('keeps the title and the action, and no figures, for a project with no VOs', () => {
    renderTab({ variationOrders: [] })
    expect(screen.queryByTestId('vo-totals')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ New VO' })).toBeInTheDocument()
    expect(screen.getByText(/No variation orders yet/)).toBeInTheDocument()
  })
})

describe('Variation Orders tab: the currency switch', () => {
  it('is drawn when the VOs are in more than one currency, on the commonest one to begin with', () => {
    renderTab()
    const group = screen.getByTestId('vo-currency-switch')
    expect(within(group).getByRole('button', { name: 'USD' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'IQD' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('is not drawn when every VO is in one currency', () => {
    renderTab({ variationOrders: VOS.filter((v) => v.currencyCode === 'USD') })
    expect(screen.queryByTestId('vo-currency-switch')).not.toBeInTheDocument()
  })

  it('changes the money figures, not the count or the schedule', () => {
    renderTab()
    pickCurrency('IQD')
    expect(screen.getByTestId('vo-kpi-approved')).toHaveTextContent('0.00')
    expect(screen.getByTestId('vo-kpi-pending')).toHaveTextContent('12,500,000.00')
    expect(screen.getByTestId('vo-kpi-pending')).toHaveTextContent('IQD · VOs: 1')
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('6')
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('+7 days')
  })

  it('does not filter the register: every VO stays listed in its own currency', () => {
    renderTab()
    pickCurrency('IQD')
    expect(screen.getByText('Additional cable tray')).toBeInTheDocument()
    expect(screen.getByText('Gravel base for the road')).toBeInTheDocument()
    expect(row('v6')).toHaveTextContent('IQD 12.50M')
    expect(row('v3')).toHaveTextContent('USD 15.2K')
  })
})

describe('Variation Orders tab: the register', () => {
  it('has Register with its count and Analysis as tabs', () => {
    renderTab()
    const names = within(nav())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names[0]).toMatch(/^Register\s*\(6\)$/)
    expect(names[1]).toBe('Analysis')
    expect(within(nav()).getByRole('button', { name: /^Register/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('draws one line per VO with its number, title, status and value', () => {
    renderTab()
    for (const v of VOS) expect(row(v.id)).toHaveTextContent(v.voNumber)
    expect(row('v1')).toHaveTextContent('Additional cable tray')
    expect(row('v1')).toHaveTextContent('Approved')
    expect(row('v2')).toHaveTextContent('Under review')
    expect(row('v1')).toHaveTextContent('USD 42.0K')
    // the approved value is shown when it differs from the asked one
    expect(row('v1')).toHaveTextContent('Approved USD 38.5K')
    expect(row('v1')).toHaveTextContent('+7d')
    expect(row('v4')).toHaveTextContent('—')
  })

  it('says who raised it and what kind of change it is under the title', () => {
    renderTab()
    expect(row('v3')).toHaveTextContent('Substitution · Regulatory')
    expect(row('v1')).toHaveTextContent('CL-118')
  })

  it('shows the reason on a rejected VO, in the line itself', () => {
    renderTab()
    expect(row('v5')).toHaveTextContent('Rejection reason: Priced below the overtime cost')
  })

  it('keeps the details closed until the line is clicked, then shows them', () => {
    renderTab()
    expect(screen.queryByText('A second tray run on level 2.')).not.toBeInTheDocument()
    expect(row('v1')).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(row('v1'))
    expect(row('v1')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('A second tray run on level 2.')).toBeInTheDocument()
    fireEvent.click(row('v1'))
    expect(screen.queryByText('A second tray run on level 2.')).not.toBeInTheDocument()
  })

  it('opens and closes from the keyboard on the line itself', () => {
    renderTab()
    fireEvent.keyDown(row('v1'), { key: 'Enter' })
    expect(row('v1')).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(row('v1'), { key: ' ' })
    expect(row('v1')).toHaveAttribute('aria-expanded', 'false')
    fireEvent.keyDown(row('v1'), { key: 'a' })
    expect(row('v1')).toHaveAttribute('aria-expanded', 'false')
  })

  it('does not open a line when a key is pressed on a button inside it', () => {
    renderTab()
    fireEvent.keyDown(within(row('v4')).getByRole('button', { name: 'Submit' }), { key: 'Enter' })
    expect(row('v4')).toHaveAttribute('aria-expanded', 'false')
    // nor from anything else inside it: only the line itself takes the key
    fireEvent.keyDown(within(row('v4')).getByText('Extra site fencing'), { key: 'Enter' })
    expect(row('v4')).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows the facts that used to sit on every card when a VO is opened', () => {
    renderTab()
    fireEvent.click(row('v1'))
    const facts = screen.getByTestId('vo-facts-v1')
    expect(facts).toHaveTextContent('Approved')
    expect(facts).toHaveTextContent('USD 38.5K')
    expect(facts).toHaveTextContent('Contract')
    expect(facts).toHaveTextContent('BA-3437-2021')
    expect(facts).toHaveTextContent('Client')
    expect(facts).toHaveTextContent('CL-118')
    expect(facts).toHaveTextContent('2026-09-14')
    expect(facts).toHaveTextContent('+7d')
  })

  it('keeps the cost, correspondence and drawings sub-tabs inside an opened VO', () => {
    renderTab()
    fireEvent.click(row('v1'))
    expect(screen.getByRole('button', { name: /^Cost/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Correspondence \(0\)/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Drawings \(0\)/ })).toBeInTheDocument()
  })
})

describe('Variation Orders tab: the buttons on a line', () => {
  it('has Submit on a draft, and Edit and Delete in its menu', () => {
    renderTab()
    expect(within(row('v4')).getByRole('button', { name: 'Submit' })).toBeInTheDocument()
    openMenu('VO-004')
    expect(menuLabels()).toEqual(['Edit', 'Delete'])
  })

  it('has Under Review and Approve on a submitted VO, and Edit and Reject in its menu', () => {
    renderTab()
    expect(within(row('v3')).getByRole('button', { name: 'Under Review' })).toBeInTheDocument()
    expect(within(row('v3')).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(within(row('v3')).queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument()
    openMenu('VO-003')
    expect(menuLabels()).toEqual(['Edit', 'Reject'])
  })

  it('has Approve only on a VO under review', () => {
    renderTab()
    expect(within(row('v2')).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(
      within(row('v2')).queryByRole('button', { name: 'Under Review' }),
    ).not.toBeInTheDocument()
    openMenu('VO-002')
    expect(menuLabels()).toEqual(['Edit', 'Reject'])
  })

  it('has only Edit on an approved or a rejected VO', () => {
    renderTab()
    for (const [id, no] of [
      ['v1', 'VO-001'],
      ['v5', 'VO-005'],
    ]) {
      expect(
        within(row(id)).queryByRole('button', { name: /^(Submit|Approve|Under Review)$/ }),
      ).toBeNull()
      openMenu(no)
      expect(menuLabels()).toEqual(['Edit'])
      fireEvent.mouseDown(document.body)
    }
  })

  it('has none of it for someone who may not edit', () => {
    renderTab({ isAdmin: false })
    expect(within(row('v4')).queryByRole('button')).not.toBeInTheDocument()
    expect(within(row('v3')).queryByRole('button')).not.toBeInTheDocument()
  })

  it('submits a draft, and starts the review of a submitted VO, without opening the line', () => {
    const onSubmitVO = vi.fn()
    const onSetVOStatus = vi.fn()
    renderTab({ onSubmitVO, onSetVOStatus })
    fireEvent.click(within(row('v4')).getByRole('button', { name: 'Submit' }))
    expect(onSubmitVO).toHaveBeenCalledWith('v4')
    fireEvent.click(within(row('v3')).getByRole('button', { name: 'Under Review' }))
    expect(onSetVOStatus).toHaveBeenCalledWith('v3', 'under_review')
    expect(row('v4')).toHaveAttribute('aria-expanded', 'false')
    expect(row('v3')).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens the edit dialog from the menu', () => {
    renderTab()
    openMenu('VO-004')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(screen.getByText(/^Edit VO-004/)).toBeInTheDocument()
  })

  it('rejects from the menu: asks for a reason first, then calls the rejection', () => {
    const onRejectVO = vi.fn()
    renderTab({ onRejectVO })
    openMenu('VO-003')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reject' }))
    expect(screen.getByText('Reject VO-003')).toBeInTheDocument()
    expect(onRejectVO).not.toHaveBeenCalled()
  })

  it('deletes a draft from the menu only after a confirmation', () => {
    const onDeleteVO = vi.fn()
    renderTab({ onDeleteVO })
    openMenu('VO-004')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDeleteVO).not.toHaveBeenCalled()
    expect(screen.getByText('Delete VO-004?')).toBeInTheDocument()
  })
})

describe("Variation Orders tab: the approve dialog names the VO's own currency", () => {
  it('shows a USD VO in USD', () => {
    renderTab()
    fireEvent.click(within(row('v3')).getByRole('button', { name: 'Approve' }))
    expect(screen.getByText('Approve VO-003')).toBeInTheDocument()
    // the dialog is drawn after the page, so its value is the last one on screen
    expect(screen.getAllByText('USD 15.2K').at(-1)?.tagName).toBe('STRONG')
  })

  it('shows an IQD VO in IQD, not in USD', () => {
    renderTab()
    fireEvent.click(within(row('v6')).getByRole('button', { name: 'Approve' }))
    expect(screen.getByText('Approve VO-006')).toBeInTheDocument()
    expect(screen.getAllByText('IQD 12.50M').at(-1)?.tagName).toBe('STRONG')
    expect(screen.queryAllByText('USD 12.50M')).toHaveLength(0)
  })
})

describe('Variation Orders tab: status chips and search', () => {
  it('draws a chip for every status that occurs, with its count', () => {
    renderTab()
    const chips = screen
      .getAllByRole('button')
      .filter((b) => b.hasAttribute('aria-pressed'))
      .map((b) => b.textContent.replace(/\s+/g, ' ').trim())
    expect(chips).toContain('All 6')
    expect(chips).toContain('Draft 1')
    expect(chips).toContain('Submitted 2')
    expect(chips).toContain('Under review 1')
    expect(chips).toContain('Approved 1')
    expect(chips).toContain('Rejected 1')
  })

  it('shows only the ticked statuses', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /^Submitted/ }))
    expect(screen.getByText('Fire alarm panel upgrade')).toBeInTheDocument()
    expect(screen.getByText('Gravel base for the road')).toBeInTheDocument()
    expect(screen.queryByText('Extra site fencing')).not.toBeInTheDocument()
  })

  it('remembers the ticked statuses for the browser tab, and drops one no VO carries any more', () => {
    const first = renderTab()
    fireEvent.click(screen.getByRole('button', { name: /^Approved/ }))
    first.unmount()
    renderTab()
    expect(screen.queryByText('Extra site fencing')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Approved/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    first.unmount()
    sessionStorage.setItem('project-vo-register:p-1', JSON.stringify(['on_hold']))
    document.body.innerHTML = ''
    renderTab()
    expect(screen.getByText('Extra site fencing')).toBeInTheDocument()
  })

  it('searches the number, the title and the client reference', () => {
    renderTab()
    const box = screen.getByPlaceholderText('Search number or title')
    fireEvent.change(box, { target: { value: 'vo-004' } })
    expect(screen.getByText('Extra site fencing')).toBeInTheDocument()
    expect(screen.queryByText('Fire alarm panel upgrade')).not.toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'cable tray' } })
    expect(screen.getByText('Additional cable tray')).toBeInTheDocument()
    expect(screen.queryByText('Extra site fencing')).not.toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'cl-118' } })
    expect(screen.getByText('Additional cable tray')).toBeInTheDocument()
  })

  it('says so when the search and the chips leave nothing', () => {
    renderTab()
    fireEvent.change(screen.getByPlaceholderText('Search number or title'), {
      target: { value: 'zzzz' },
    })
    expect(screen.getByText('Nothing matches the filter.')).toBeInTheDocument()
  })
})

describe('Variation Orders tab: the analysis', () => {
  const open = () => fireEvent.click(within(nav()).getByRole('button', { name: 'Analysis' }))

  it('says which currency it shows and that the others are on the switch', () => {
    renderTab()
    open()
    expect(screen.getByTestId('vo-scope-note')).toHaveTextContent(
      'Showing USD only. Use the switch above for another currency. Nothing is converted.',
    )
  })

  it('has no switch hint when every VO is in one currency', () => {
    renderTab({ variationOrders: VOS.filter((v) => v.currencyCode === 'USD') })
    open()
    expect(screen.getByTestId('vo-scope-note')).toHaveTextContent(/^Showing USD only\.$/)
  })

  it('breaks the status down in the chosen currency', () => {
    renderTab()
    open()
    expect(screen.getByText('Approved (1)')).toBeInTheDocument()
    expect(screen.getByText('Pending (2)')).toBeInTheDocument()
    expect(screen.getByText('Draft (1)')).toBeInTheDocument()
    expect(screen.getByText('Rejected (1)')).toBeInTheDocument()
    expect(screen.getByText('USD 38.5K')).toBeInTheDocument()
    pickCurrency('IQD')
    expect(screen.getByText('Approved (0)')).toBeInTheDocument()
    expect(screen.getByText('Pending (1)')).toBeInTheDocument()
    expect(screen.getAllByText('IQD 12.50M').length).toBeGreaterThan(0)
    expect(screen.getByTestId('vo-scope-note')).toHaveTextContent('Showing IQD only')
  })

  it('groups by change type and by who raised it', () => {
    renderTab()
    open()
    expect(screen.getByText('By Change Type')).toBeInTheDocument()
    expect(screen.getByText('Additional Work')).toBeInTheDocument()
    expect(screen.getByText('Omission')).toBeInTheDocument()
    expect(screen.getByText('Client')).toBeInTheDocument()
    expect(screen.getByText('Engineer')).toBeInTheDocument()
  })

  it('never draws a bar past the end of its track, even when more was approved than was asked for', () => {
    renderTab({
      variationOrders: [
        mk({
          id: 'x1',
          voNumber: 'VO-100',
          title: 'Generous',
          status: 'approved',
          voValue: 100,
          approvedValue: 150,
        }),
      ],
    })
    open()
    expect(screen.getAllByTestId('vo-status-bar')[0].style.width).toBe('100%')
  })

  it('draws a bar for every status row, none wider than the whole', () => {
    renderTab()
    open()
    const bars = screen.getAllByTestId('vo-status-bar')
    expect(bars).toHaveLength(4)
    for (const b of bars) {
      const w = parseFloat(b.style.width)
      expect(w).toBeGreaterThanOrEqual(0)
      expect(w).toBeLessThanOrEqual(100)
    }
  })
})

describe('Variation Orders tab on a phone', () => {
  beforeEach(() => {
    view.phone = true
  })

  it('keeps the figures two to a row', () => {
    renderTab()
    expect(screen.getByTestId('vo-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
  })

  it('draws a short card per VO with the number in front of the title and the status and value under it', () => {
    renderTab()
    expect(row('v3')).toHaveTextContent('VO-003')
    expect(row('v3')).toHaveTextContent('Fire alarm panel upgrade')
    expect(row('v3')).toHaveTextContent('Submitted')
    expect(row('v3')).toHaveTextContent('USD 15.2K')
    expect(row('v3')).toHaveStyle({ gridTemplateColumns: 'minmax(0, 1fr) auto' })
  })

  it('keeps the next step and the menu on the card', () => {
    renderTab()
    expect(within(row('v3')).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions for VO-003' })).toBeInTheDocument()
  })
})

describe('Variation Orders tab in Arabic', () => {
  it('has no raw key on screen, on the register or the analysis', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = renderTab()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      fireEvent.click(screen.getAllByRole('button').filter((b) => b.closest('nav'))[1])
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

// The page itself (a 36k-line file with no harness): pin how it hands the data to the tab.
describe('the project page and the Variation Orders tab', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')

  it('hands the tab its edit right once', () => {
    expect(source.match(/<VariationOrdersTab/g)).toHaveLength(1)
    expect(/<VariationOrdersTab[\s\S]*?isAdmin=\{canEdit\.variation\}/.test(source)).toBe(true)
  })

  it("names the approve dialog's value in the VO's own currency, never the default", () => {
    expect(source.includes('fmt(approveModal.voValue, approveModal.currencyCode)')).toBe(true)
    expect(source.includes('fmt(approveModal.voValue)')).toBe(false)
  })
})
