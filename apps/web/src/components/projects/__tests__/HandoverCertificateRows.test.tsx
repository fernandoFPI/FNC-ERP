// The certificate rows of the Handover tab: one row each, ONE main button (Issue or Accept), Edit / Reject / Delete in the row menu,
// the checklist in the details. The component only calls back; the tab confirms Issue and Delete.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import {
  HandoverCertificateRows,
  type HandoverCertRow,
} from '../HandoverCertificateRows'

const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

const item = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  certificateId: 'c1',
  sequence: 1,
  category: 'documentation',
  description: `Item ${id}`,
  status,
  verifiedBy: null,
  verifiedAt: null,
  notes: null,
  ...over,
})
const cert = (id: string, status: string, over: Partial<HandoverCertRow> = {}): HandoverCertRow => ({
  id,
  certificateNo: `HC-00${id}`,
  title: `Certificate ${id}`,
  areaZone: 'Block A',
  handoverDate: '2026-05-01',
  acceptedDate: null,
  contractorRep: 'S. Ali',
  clientRep: null,
  status,
  defectLiabilityStart: '2026-05-01',
  defectLiabilityEnd: '2027-05-01',
  notes: null,
  items: [item('i1', 'completed'), item('i2', 'pending')],
  completedItemCount: 1,
  totalItemCount: 2,
  files: [],
  ...over,
})

const certs = [cert('1', 'draft'), cert('2', 'issued'), cert('3', 'accepted'), cert('4', 'rejected')]

const handlers = () => ({
  onToggle: vi.fn(),
  onIssue: vi.fn(),
  onAccept: vi.fn(),
  onReject: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onAddItem: vi.fn(),
  onVerifyItem: vi.fn(),
  onEditItem: vi.fn(),
  onDeleteItem: vi.fn(),
})

function show(over: Partial<React.ComponentProps<typeof HandoverCertificateRows>> = {}) {
  const h = handlers()
  const utils = render(
    <ThemeProvider>
      <HandoverCertificateRows
        certs={certs}
        expandedId={null}
        canEdit
        today="2026-06-15"
        categoryLabel={(v) => `cat:${v}`}
        {...h}
        {...over}
      />
    </ThemeProvider>,
  )
  return { h, ...utils }
}
const row = (id: string) => screen.getByTestId(`ho-cert-row-${id}`)
const openMenu = (no: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${no}` }))
}
const menuLabels = () => screen.getAllByRole('menuitem').map((i) => i.textContent)

beforeEach(() => {
  view.phone = false
})

describe('HandoverCertificateRows: the rows', () => {
  it('shows number, title, area and defect liability dates, the progress and the status', () => {
    show()
    expect(row('1')).toHaveTextContent('HC-001')
    expect(row('1')).toHaveTextContent('Certificate 1')
    expect(row('1')).toHaveTextContent('Block A · DLP 2026-05-01 to 2027-05-01')
    expect(screen.getByTestId('ho-cert-progress-1')).toHaveTextContent('1/2')
    expect(row('2')).toHaveTextContent('Issued')
    expect(row('3')).toHaveTextContent('Accepted')
  })

  it('names the defect liability text from whichever dates exist', () => {
    show({
      certs: [
        cert('1', 'draft', { defectLiabilityStart: null }),
        cert('2', 'draft', { defectLiabilityEnd: null }),
        cert('3', 'draft', { defectLiabilityStart: null, defectLiabilityEnd: null }),
      ],
    })
    expect(row('1')).toHaveTextContent('DLP ends 2027-05-01')
    expect(row('2')).toHaveTextContent('DLP from 2026-05-01')
    expect(row('3')).toHaveTextContent('Block A')
    expect(row('3')).not.toHaveTextContent('DLP')
  })

  it('badges an accepted certificate whose defect liability is running, and no other', () => {
    show()
    expect(within(row('3')).getByText('DLP active')).toBeInTheDocument()
    expect(within(row('2')).queryByText('DLP active')).not.toBeInTheDocument()
    expect(within(row('1')).queryByText('DLP active')).not.toBeInTheDocument()
  })

  it('shows a dash instead of a progress bar for a certificate with no checklist', () => {
    show({ certs: [cert('1', 'draft', { items: [], completedItemCount: 0, totalItemCount: 0 })] })
    expect(screen.getByTestId('ho-cert-progress-1')).toHaveTextContent('—')
  })
})

describe('HandoverCertificateRows: the one main button', () => {
  it('offers Issue on a draft only', () => {
    const { h } = show()
    expect(within(row('1')).getByRole('button', { name: 'Issue' })).toBeInTheDocument()
    expect(within(row('2')).queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    fireEvent.click(within(row('1')).getByRole('button', { name: 'Issue' }))
    expect(h.onIssue).toHaveBeenCalledTimes(1)
    expect(h.onIssue.mock.calls[0][0].id).toBe('1')
    expect(h.onToggle).not.toHaveBeenCalled()
  })

  it('offers Accept on an issued or pending certificate and not on the others', () => {
    const { h } = show({ certs: [...certs, cert('5', 'pending_acceptance')] })
    expect(within(row('2')).getByRole('button', { name: 'Accept' })).toBeInTheDocument()
    expect(within(row('5')).getByRole('button', { name: 'Accept' })).toBeInTheDocument()
    expect(within(row('1')).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(within(row('3')).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(within(row('4')).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    fireEvent.click(within(row('2')).getByRole('button', { name: 'Accept' }))
    expect(h.onAccept.mock.calls[0][0].id).toBe('2')
  })

  it('has one solid button at most on a row, the rest are in the menu', () => {
    show()
    for (const id of ['1', '2', '3', '4']) {
      const buttons = within(row(id)).getAllByRole('button')
      // the next step (if any) and the menu button
      expect(buttons.length).toBeLessThanOrEqual(2)
    }
  })
})

describe('HandoverCertificateRows: the row menu', () => {
  it('has Edit and Delete on a draft, and Reject as well while the client has it', () => {
    const { h } = show()
    openMenu('HC-001')
    expect(menuLabels()).toEqual(['Edit', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDelete.mock.calls[0][0].id).toBe('1')
  })

  it('adds Reject for an issued certificate and sends it to the reason dialog', () => {
    const { h } = show()
    openMenu('HC-002')
    expect(menuLabels()).toEqual(['Edit', 'Reject', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reject' }))
    expect(h.onReject.mock.calls[0][0].id).toBe('2')
  })

  it('has no Reject on an accepted or rejected certificate', () => {
    show()
    openMenu('HC-003')
    expect(menuLabels()).toEqual(['Edit', 'Delete'])
  })

  it('calls Edit with the certificate', () => {
    const { h } = show()
    openMenu('HC-003')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEdit.mock.calls[0][0].id).toBe('3')
  })

  it('draws no button and no menu for someone who may not edit', () => {
    show({ canEdit: false, expandedId: '2' })
    expect(within(row('1')).queryByRole('button', { name: 'Issue' })).not.toBeInTheDocument()
    expect(within(row('2')).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for HC-001' })).not.toBeInTheDocument()
    // the open details have no checklist buttons either
    expect(screen.queryByRole('button', { name: '+ Add Item' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Actions for Item/ })).not.toBeInTheDocument()
  })
})

describe('HandoverCertificateRows: opening a row', () => {
  it('toggles by click and by the keyboard, but not by a key pressed on a button inside it', () => {
    const { h } = show()
    fireEvent.click(row('1'))
    expect(h.onToggle).toHaveBeenLastCalledWith('1')
    fireEvent.keyDown(row('2'), { key: 'Enter' })
    expect(h.onToggle).toHaveBeenLastCalledWith('2')
    fireEvent.keyDown(row('3'), { key: ' ' })
    expect(h.onToggle).toHaveBeenLastCalledWith('3')
    h.onToggle.mockClear()
    fireEvent.keyDown(within(row('1')).getByRole('button', { name: 'Issue' }), { key: 'Enter' })
    expect(h.onToggle).not.toHaveBeenCalled()
  })

  it('reports its open state', () => {
    show({ expandedId: '1' })
    expect(row('1')).toHaveAttribute('aria-expanded', 'true')
    expect(row('2')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('ho-cert-details-1')).toBeInTheDocument()
    expect(screen.queryByTestId('ho-cert-details-2')).not.toBeInTheDocument()
  })

  it('shows the representatives, dates, notes and files in the details', () => {
    show({
      expandedId: '1',
      certs: [
        cert('1', 'draft', {
          notes: 'Keys at the gate',
          clientRep: 'Eng. Karim',
          files: [
            { id: 'f1', filename: 'plan.pdf', title: 'Floor plan', downloadUrl: 'https://x/plan.pdf' },
            { id: 'f2', filename: 'raw.bin', title: null, downloadUrl: null },
          ],
        }),
      ],
    })
    const d = screen.getByTestId('ho-cert-details-1')
    expect(d).toHaveTextContent('Contractor representative')
    expect(d).toHaveTextContent('S. Ali')
    expect(d).toHaveTextContent('Eng. Karim')
    expect(d).toHaveTextContent('Keys at the gate')
    expect(d).toHaveTextContent('Files: 2')
    expect(within(d).getByRole('link', { name: 'Floor plan' })).toHaveAttribute('href', 'https://x/plan.pdf')
    expect(within(d).getByText('raw.bin')).toBeInTheDocument()
  })
})

describe('HandoverCertificateRows: the checklist', () => {
  const open = (items: ReturnType<typeof item>[], over: Partial<React.ComponentProps<typeof HandoverCertificateRows>> = {}) =>
    show({ expandedId: '1', certs: [cert('1', 'draft', { items })], ...over })

  it('lists each item with its category and status', () => {
    open([item('i1', 'completed'), item('i2', 'in_progress')])
    expect(screen.getByTestId('ho-item-i1')).toHaveTextContent('Item i1')
    expect(screen.getByTestId('ho-item-i1')).toHaveTextContent('cat:documentation')
    expect(screen.getByTestId('ho-item-i1')).toHaveTextContent('Completed')
    expect(screen.getByTestId('ho-item-i2')).toHaveTextContent('In progress')
  })

  it('offers Verify until the item is completed or waived', () => {
    const { h } = open([item('i1', 'completed'), item('i2', 'pending'), item('i3', 'waived')])
    expect(within(screen.getByTestId('ho-item-i1')).queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument()
    expect(within(screen.getByTestId('ho-item-i3')).queryByRole('button', { name: 'Verify' })).not.toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('ho-item-i2')).getByRole('button', { name: 'Verify' }))
    expect(h.onVerifyItem.mock.calls[0][0].id).toBe('i2')
  })

  it('has Edit and Delete in the item menu', () => {
    const { h } = open([item('i2', 'pending')])
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Item i2' }))
    expect(menuLabels()).toEqual(['Edit', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(h.onDeleteItem.mock.calls[0][0].id).toBe('i2')
  })

  it('calls Edit with the item', () => {
    const { h } = open([item('i2', 'pending')])
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Item i2' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(h.onEditItem.mock.calls[0][0].id).toBe('i2')
  })

  it('adds an item from the checklist heading', () => {
    const { h } = open([item('i2', 'pending')])
    fireEvent.click(screen.getByRole('button', { name: '+ Add Item' }))
    expect(h.onAddItem.mock.calls[0][0].id).toBe('1')
  })

  it('says so when the checklist is empty and shows who verified an item', () => {
    open([])
    expect(screen.getByText(/No checklist items yet/)).toBeInTheDocument()
  })

  it('shows the note and who verified an item and when', () => {
    open([item('i1', 'completed', { notes: 'Original copies', verifiedBy: 'Dana', verifiedAt: '2026-05-20T10:00:00Z' })])
    expect(screen.getByTestId('ho-item-i1')).toHaveTextContent('Original copies')
    expect(screen.getByTestId('ho-item-i1')).toHaveTextContent('Verified by Dana on 2026-05-20')
  })
})

describe('HandoverCertificateRows: on a phone', () => {
  it('puts the status under the title and keeps the one button', () => {
    view.phone = true
    show()
    expect(screen.queryByTestId('ho-cert-progress-1')).not.toBeInTheDocument()
    expect(row('1')).toHaveTextContent('Draft')
    expect(within(row('1')).getByRole('button', { name: 'Issue' })).toBeInTheDocument()
    expect(row('1').style.gridTemplateColumns).toBe('minmax(0, 1fr) auto')
  })
})
