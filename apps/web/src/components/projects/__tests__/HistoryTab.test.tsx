// The project History tab in the shared frame: four figures worked out from the log, a search box and group chips with counts, events
// grouped by day (newest first), 50 at a time with "Show older", the status-history fallback and Arabic. Renders the real component.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

import { HistoryTab } from '../HistoryTab'

const NOW = new Date(2026, 11, 1, 12, 0).getTime()
const local = (m: number, d: number, h = 10) => new Date(2026, m - 1, d, h, 0).toISOString()

let n = 0
const ev = (over: Record<string, unknown>) => ({
  id: `e${++n}`,
  eventType: 'status_change',
  actorName: 'S. Ali',
  summary: 'Something happened',
  createdAt: local(11, 28),
  ...over,
})

const LOG = [
  ev({ eventType: 'phase_advance', summary: 'Phase advanced to Execution', createdAt: local(11, 28, 14) }),
  ev({ eventType: 'engineering_doc_revised', summary: 'NY-CIV-DRG-001 Rev B sent for check', actorName: 'Omar K.', createdAt: local(11, 28, 11) }),
  ev({ eventType: 'rfi_responded', summary: 'RFI-012 answered', actorName: 'Dana M.', createdAt: local(11, 28, 9) }),
  ev({ eventType: 'client_document_upload', summary: 'Client document CD-0005 uploaded', actorName: 'Layla N.', createdAt: local(11, 27, 16) }),
  ev({ eventType: 'team_add', summary: 'Ali Rashid added as Commercial', createdAt: local(11, 27, 10) }),
  ev({ eventType: 'baseline_created', summary: 'Baseline 2 saved', actorName: 'Layla N.', createdAt: local(11, 26, 15) }),
  ev({ eventType: 'bid_submitted', summary: 'Technical bid package uploaded', actorName: 'Ali R.', createdAt: local(11, 25, 8) }),
  ev({ eventType: 'status_change', summary: 'Status changed from Bidding to Approved', createdAt: local(10, 1) }),
]

function renderTab(props: Parameters<typeof HistoryTab>[0]) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <HistoryTab {...props} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const kpi = (id: string) => screen.getByTestId(`hi-kpi-${id}`)
const rows = () => screen.queryAllByTestId('hi-row')
const chips = () => screen.getByRole('group', { name: 'Filter by kind of event' })

beforeEach(async () => {
  await i18n.changeLanguage('en')
  view.phone = false
  n = 0
})
afterEach(() => {
  cleanup()
})

describe('HistoryTab - header', () => {
  it('has no action (it is read-only) and four figures from the log', () => {
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    expect(screen.queryByTestId('hi-header-action')).not.toBeInTheDocument()
    // 7 events within 30 days of 1 Dec; the 1 Oct one is outside
    expect(within(kpi('events')).getByText('7')).toBeInTheDocument()
    expect(within(kpi('events')).getByText('8 in all')).toBeInTheDocument()
    // phase_advance + status_change (the old one still counts as a phase change)
    expect(within(kpi('phase')).getByText('2')).toBeInTheDocument()
    expect(within(kpi('phase')).getByText('Latest: Phase advanced to Execution')).toBeInTheDocument()
    // S. Ali (team_add, phase_advance), Omar, Dana, Layla, Ali R. = 5 in the last 30 days
    expect(within(kpi('people')).getByText('5')).toBeInTheDocument()
    expect(within(kpi('last')).getByText('2026-11-28')).toBeInTheDocument()
    expect(within(kpi('last')).getByText('Phase advanced to Execution')).toBeInTheDocument()
  })

  it('says None yet when there was no phase change', () => {
    renderTab({
      activityLog: [ev({ eventType: 'rfi_created', summary: 'RFI-1' })],
      statusHistory: [],
      now: NOW,
    })
    expect(within(kpi('phase')).getByText('0')).toBeInTheDocument()
    expect(within(kpi('phase')).getByText('None yet')).toBeInTheDocument()
  })
})

describe('HistoryTab - the log', () => {
  it('groups events by day under a heading, newest first', () => {
    renderTab({ activityLog: [...LOG].reverse(), statusHistory: [], now: NOW })
    const headings = screen.getAllByTestId('hi-day').map((h) => h.textContent)
    expect(headings).toHaveLength(5)
    // the newest day first
    expect(headings[0]).toMatch(/28/)
    expect(headings[0]).toMatch(/November/)
    const first = rows()[0]
    expect(within(first).getByText('Phase advanced to Execution')).toBeInTheDocument()
    expect(within(rows()[2]).getByText('RFI-12 answered'.replace('RFI-12', 'RFI-012'))).toBeInTheDocument()
  })

  it('labels each event by what it is, not "Event", and shows who did it', () => {
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    const rfi = rows().find((r) => within(r).queryByText('RFI-012 answered'))
    if (!rfi) throw new Error('no RFI row')
    expect(within(rfi).getByText('RFI')).toBeInTheDocument()
    expect(within(rfi).getByText('by Dana M.')).toBeInTheDocument()
    const team = rows().find((r) => within(r).queryByText('Ali Rashid added as Commercial'))
    if (!team) throw new Error('no team row')
    expect(within(team).getByText('Team')).toBeInTheDocument()
  })

  it('does not name "System" as a person', () => {
    renderTab({
      activityLog: [ev({ actorName: 'System', summary: 'Auto thing' }), ev({ eventType: 'rfi_created' })],
      statusHistory: [],
      now: NOW,
    })
    const row = rows().find((r) => within(r).queryByText('Auto thing'))
    if (!row) throw new Error('no row')
    expect(within(row).queryByText(/^by /)).not.toBeInTheDocument()
  })

  it('shows an unknown type as a generic Event and only under Everything', () => {
    renderTab({
      activityLog: [
        ev({ eventType: 'brand_new_thing', summary: 'Mystery' }),
        ev({ eventType: 'rfi_created', summary: 'RFI-1' }),
        ev({ eventType: 'team_add', summary: 'Added' }),
      ],
      statusHistory: [],
      now: NOW,
    })
    const mystery = rows().find((r) => within(r).queryByText('Mystery'))
    if (!mystery) throw new Error('no row')
    expect(within(mystery).getByText('Event')).toBeInTheDocument()
    // the header's "Latest" figure may name the newest event too, so look at the rows only
    const inRows = (text: string) => rows().some((row) => within(row).queryByText(text) !== null)
    fireEvent.click(within(chips()).getByRole('button', { name: /^Site/ }))
    expect(inRows('Mystery')).toBe(false)
    fireEvent.click(within(chips()).getByRole('button', { name: /^Everything/ }))
    expect(inRows('Mystery')).toBe(true)
  })

  it('says there is no activity yet for an empty log', () => {
    renderTab({ activityLog: [], statusHistory: [], now: NOW })
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
    expect(rows()).toHaveLength(0)
    expect(within(kpi('last')).getByText('No events yet')).toBeInTheDocument()
  })

  it('falls back to the status history while the activity log is empty', () => {
    renderTab({
      activityLog: [],
      statusHistory: [
        { from_status: null, to_status: 'rfq', changed_by_name: 'S. Ali', created_at: local(11, 20), reason: null },
        { from_status: 'rfq', to_status: 'approved', changed_by_name: null, created_at: local(11, 25), reason: 'contract signed' },
      ],
      now: NOW,
    })
    expect(rows()).toHaveLength(2)
    // the sentence is the one the Overview uses: "Status changed: rfq → approved", then the reason
    expect(
      rows().some((row) => /Status changed: .*→.*contract signed/i.test(row.textContent ?? '')),
    ).toBe(true)
    // a null actor is "System" and names nobody
    expect(within(kpi('phase')).getByText('2')).toBeInTheDocument()
  })

  it('does not use the status history when there is an activity log', () => {
    renderTab({
      activityLog: [ev({ eventType: 'rfi_created', summary: 'RFI-1' })],
      statusHistory: [{ from_status: 'a', to_status: 'b', changed_by_name: 'X', created_at: local(11, 1) }],
      now: NOW,
    })
    expect(rows()).toHaveLength(1)
  })
})

describe('HistoryTab - groups and search', () => {
  it('shows group chips with counts, only for groups that have events', () => {
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    const g = chips()
    expect(within(g).getByRole('button', { name: 'Everything 8' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Status and phase 2' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Documents 1' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Engineering 1' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Site 1' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Team 1' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Schedule 1' })).toBeInTheDocument()
    expect(within(g).getByRole('button', { name: 'Bids 1' })).toBeInTheDocument()
  })

  it('has no chips when only one group has events', () => {
    renderTab({
      activityLog: [ev({ eventType: 'rfi_created' }), ev({ eventType: 'ncr_created' })],
      statusHistory: [],
      now: NOW,
    })
    expect(screen.queryByRole('group', { name: 'Filter by kind of event' })).not.toBeInTheDocument()
  })

  it('narrows to one group', () => {
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    fireEvent.click(within(chips()).getByRole('button', { name: /^Status and phase/ }))
    expect(rows()).toHaveLength(2)
    expect(screen.queryByText('RFI-012 answered')).not.toBeInTheDocument()
  })

  it('searches the summary, the person and the label, and says when nothing matches', () => {
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    const box = screen.getByPlaceholderText('Search the log')
    fireEvent.change(box, { target: { value: 'omar' } })
    expect(rows()).toHaveLength(1)
    fireEvent.change(box, { target: { value: 'baseline' } })
    expect(rows()).toHaveLength(1)
    fireEvent.change(box, { target: { value: 'zzzz' } })
    expect(screen.getByText('No events match')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: '' } })
    expect(rows()).toHaveLength(8)
  })
})

describe('HistoryTab - paging', () => {
  const many = Array.from({ length: 55 }, (_, i) =>
    ev({
      eventType: 'rfi_created',
      summary: `RFI-${String(i + 1).padStart(3, '0')}`,
      createdAt: new Date(2026, 10, 1 + (i % 28), 10, i).toISOString(),
    }),
  )

  it('shows the newest 50 and adds the rest with Show older', () => {
    renderTab({ activityLog: many, statusHistory: [], now: NOW })
    expect(rows()).toHaveLength(50)
    fireEvent.click(screen.getByRole('button', { name: 'Show older (5)' }))
    expect(rows()).toHaveLength(55)
    expect(screen.queryByRole('button', { name: /Show older/ })).not.toBeInTheDocument()
  })

  it('starts the paging again when the search changes', () => {
    renderTab({ activityLog: many, statusHistory: [], now: NOW })
    fireEvent.click(screen.getByRole('button', { name: 'Show older (5)' }))
    fireEvent.change(screen.getByPlaceholderText('Search the log'), { target: { value: 'rfi' } })
    expect(rows()).toHaveLength(50)
  })
})

describe('HistoryTab - phone and Arabic', () => {
  it('draws the same rows on a phone', () => {
    view.phone = true
    renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
    expect(rows()).toHaveLength(8)
  })

  it('writes the labels, groups and "by" in Arabic without a raw key', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderTab({ activityLog: LOG, statusHistory: [], now: NOW })
      expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      expect(screen.getByText('بواسطة Dana M.')).toBeInTheDocument()
      // the group is named in Arabic too, so find it by its translated name
      const arabicChips = screen.getByRole('group', { name: i18n.t('proj.detail.hiFilterGroups') })
      expect(within(arabicChips).getByRole('button', { name: /^الكل/ })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
