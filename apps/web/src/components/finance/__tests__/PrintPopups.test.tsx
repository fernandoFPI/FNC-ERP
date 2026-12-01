// The Print button on the requester's popups (their own advance request and their own expense claim), and the shared
// preview window behind it. These people hold no Finance permission, so the popup is the only place they can print from.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useCompanyStore } from '../../../store/companyStore'
import { MyAdvanceModal, type MyAdvance } from '../MyAdvanceModal'
import { MyExpenseClaimModal, type MyExpenseClaim } from '../MyExpenseClaimModal'
import { PrintPreviewModal } from '../PrintPreviewModal'
import type * as ApolloClientModule from '@apollo/client'

// The editors (opened by Edit & resubmit) load their pick lists on mount.
vi.mock('../../../lib/axios', () => ({
  api: { post: vi.fn(), get: vi.fn().mockResolvedValue({ data: [] }) },
}))
vi.mock('../../inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="receipts-panel" />,
}))
const projectsResult = { data: { projects: { data: [] } }, loading: false }
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useQuery: () => projectsResult }
})

const advance: MyAdvance = {
  id: 'adv-1',
  advance_number: 'ADV-0007',
  employee_name: 'Nadia Saleh',
  purpose: 'Site fuel',
  project_id: 'p1',
  project_code: 'PRJ-1',
  project_name: 'Tower',
  amount: '900000.0000',
  currency_code: 'IQD',
  status: 'approved',
  can_revise: false,
  created_at: '2026-03-01T00:00:00Z',
  issued_at: '2026-03-03T00:00:00Z',
  settled_amount: '0.00',
  returned_amount: '0.00',
  outstanding_amount: '900000.00',
}

const claim: MyExpenseClaim = {
  id: 'claim-1',
  claim_number: 'EXP-2026-0043',
  employee_name: 'Sadeer Babaka',
  description: 'Fuel run',
  status: 'submitted',
  total_amount: '30000.00',
  currency_code: 'IQD',
  project_code: null,
  project_name: null,
  can_revise: false,
  created_at: '2026-03-01T00:00:00Z',
  lines: [
    {
      id: 'l1',
      line_number: 1,
      expense_date: '2026-03-03',
      category_name: 'Fuel',
      description: 'Taxi',
      amount: '10000.00',
      currency_code: 'IQD',
      flag_reason: null,
    },
    {
      id: 'l2',
      line_number: 2,
      expense_date: '2026-03-02',
      category_name: 'Fuel',
      description: 'Diesel',
      amount: '20000.00',
      currency_code: 'IQD',
      flag_reason: null,
    },
  ],
}

const noop = () => undefined
const srcDocOf = (title: string): string => {
  const frame = screen.getByTitle(title)
  return frame.getAttribute('srcdoc') ?? ''
}

beforeEach(() => {
  useCompanyStore.setState({ activeCompany: { id: 'c1', name: 'Al Watanyia' } })
})

describe('MyAdvanceModal: Print', () => {
  const mount = (a: MyAdvance | null = advance) =>
    render(
      <ThemeProvider>
        <MyAdvanceModal
          advance={a}
          statusLabel="Issued"
          statusVariant="success"
          onClose={noop}
          onChanged={noop}
        />
      </ThemeProvider>,
    )

  it('offers Print on any request, and opens the printed form with its details', () => {
    mount()
    expect(screen.queryByTitle('ADV-0007')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    const html = srcDocOf('ADV-0007')
    expect(html).toContain('ADV-0007')
    expect(html).toContain('Nadia Saleh')
    expect(html).toContain('Al Watanyia')
    expect(html).toContain('900,000.00 IQD')
    expect(html).toContain('PRJ-1 — Tower')
    expect(html).toContain('Issued')
  })

  it('offers Print on a request that cannot be edited (no edit right is needed to print)', () => {
    mount({ ...advance, status: 'pending_approval', can_revise: false })
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument()
  })

  it('shows Print beside Edit & resubmit for a rejected request', () => {
    mount({ ...advance, status: 'rejected', can_revise: true, rejection_reason: 'No' })
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument()
  })

  it('hides Print while the correction form is open', () => {
    mount({ ...advance, status: 'rejected', can_revise: true, rejection_reason: 'No' })
    fireEvent.click(screen.getByRole('button', { name: /edit/i }))
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument()
  })

  it('closes the print window with Cancel, leaving the popup open', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    expect(screen.getByTitle('ADV-0007')).toBeInTheDocument()
    const cancels = screen.getAllByRole('button', { name: 'Cancel' })
    fireEvent.click(cancels[cancels.length - 1])
    expect(screen.queryByTitle('ADV-0007')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
  })

  it('does not reopen the print window for a different request', () => {
    const view = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    view.rerender(
      <ThemeProvider>
        <MyAdvanceModal
          advance={{ ...advance, id: 'adv-2', advance_number: 'ADV-0008' }}
          statusLabel="Issued"
          statusVariant="success"
          onClose={noop}
          onChanged={noop}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByTitle('ADV-0007')).not.toBeInTheDocument()
    expect(screen.queryByTitle('ADV-0008')).not.toBeInTheDocument()
  })
})

describe('MyExpenseClaimModal: Print', () => {
  const mount = (c: MyExpenseClaim | null = claim) =>
    render(
      <ThemeProvider>
        <MyExpenseClaimModal
          claim={c}
          statusLabel="Submitted"
          statusVariant="warning"
          onClose={noop}
          onChanged={noop}
        />
      </ThemeProvider>,
    )

  it('offers Print on a claim the person cannot edit, and prints its lines and total', () => {
    mount()
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    const html = srcDocOf('EXP-2026-0043')
    expect(html).toContain('EXP-2026-0043')
    expect(html).toContain('Sadeer Babaka')
    expect(html).toContain('Al Watanyia')
    expect(html).toContain('Taxi')
    expect(html).toContain('Diesel')
    expect(html).toContain('30,000.00 IQD')
  })

  it('hides Print while the editor is open', () => {
    mount({ ...claim, status: 'rejected', can_revise: true, rejection_reason: 'No' })
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /edit/i }))
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument()
  })

  it('closes the print window with Cancel', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'Print' }))
    const cancels = screen.getAllByRole('button', { name: 'Cancel' })
    fireEvent.click(cancels[cancels.length - 1])
    expect(screen.queryByTitle('EXP-2026-0043')).not.toBeInTheDocument()
  })
})

describe('PrintPreviewModal', () => {
  it('shows the document in a frame and prints that frame', () => {
    const print = vi.fn()
    render(
      <ThemeProvider>
        <PrintPreviewModal
          open
          onClose={noop}
          title="Print thing"
          iframeTitle="the-doc"
          html="<html><body>HELLO</body></html>"
        />
      </ThemeProvider>,
    )
    const frame = screen.getByTitle('the-doc')
    expect(frame.getAttribute('srcdoc')).toContain('HELLO')
    Object.defineProperty(frame, 'contentWindow', { value: { print }, configurable: true })
    fireEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('draws nothing while closed, and Cancel closes it', () => {
    const onClose = vi.fn()
    const view = render(
      <ThemeProvider>
        <PrintPreviewModal
          open={false}
          onClose={onClose}
          title="t"
          iframeTitle="the-doc"
          html="x"
        />
      </ThemeProvider>,
    )
    expect(screen.queryByTitle('the-doc')).not.toBeInTheDocument()
    view.rerender(
      <ThemeProvider>
        <PrintPreviewModal open onClose={onClose} title="t" iframeTitle="the-doc" html="x" />
      </ThemeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
