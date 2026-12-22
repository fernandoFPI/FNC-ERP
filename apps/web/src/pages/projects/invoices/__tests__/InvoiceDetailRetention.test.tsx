// Retention on the invoice page (migration 360, playbook #195): the card says the percentage, Edit has a Retention %
// box filled from the invoice, and the save sends it only when it changed (so a line edit never rewrites it).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import type * as ApolloClientModule from '@apollo/client'
import { PROJECT_INVOICE_QUERY, UPDATE_PROJECT_INVOICE } from '../../../../graphql/projects'

vi.mock('../../../../lib/axios', () => ({
  api: {
    post: vi.fn().mockResolvedValue({ data: {} }),
    get: vi.fn().mockResolvedValue({ data: [] }),
  },
}))

vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: () => true, canAny: () => false, isSystemLevel: false }),
}))

let retentionPctForTest = 0.1
// Fields a test adds to the invoice the page loads (the retention billing fields of playbook #196).
let extraInvoice: Record<string, unknown> = {}
let currentInvoice: Record<string, unknown> = {}
const updateInvoice = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (doc: unknown) =>
      doc === PROJECT_INVOICE_QUERY
        ? { data: { projectInvoice: currentInvoice }, loading: false, refetch: vi.fn() }
        : { data: { bankAccounts: [] }, loading: false, refetch: vi.fn() },
    useMutation: (doc: unknown) => [
      doc === UPDATE_PROJECT_INVOICE ? updateInvoice : vi.fn(),
      { loading: false },
    ],
  }
})

function line(n: number, uom: string | null) {
  return {
    id: `l${n}`,
    lineNumber: n,
    description: ['Cement', 'Steel bars', 'Labour'][n - 1],
    sourceType: 'manual',
    qty: n,
    uom,
    unitCost: 100 * n,
    subtotal: 100 * n * n,
    marginPct: 0,
    marginAmount: 0,
    taxPct: 0,
    taxAmount: 0,
    lineTotal: 100 * n * n,
    moComponents: null,
    flagReason: null,
    flaggedAt: null,
    flaggedByName: null,
    flagAddressedAt: null,
    flagResolvedAt: null,
  }
}

const invoice = () => ({
  id: 'inv-1',
  invoiceNumber: 'NY-INV-2026-0005',
  billingMethod: 'fixed',
  displayMode: 'detailed',
  grossTotal: 1400,
  discountPct: 0,
  discountAmount: 0,
  retentionAmount: retentionPctForTest * 1400,
  netPayable: 1400 - retentionPctForTest * 1400,
  whtApplies: false,
  whtScenario: null,
  whtRate: 0,
  whtAmount: 0,
  status: 'draft',
  invoiceDate: '2026-03-01',
  dueDate: '2026-04-01',
  currencyCode: 'USD',
  bankAccountId: null,
  paymentType: 'wire_transfer',
  projectCode: 'P-1',
  projectName: 'Tower',
  contractNumber: 'C-1',
  clientName: 'Acme',
  retentionPct: retentionPctForTest,
  companyName: 'Co',
  paymentTermsDays: 30,
  verificationToken: null,
  clientContractNo: 'RFQ-1',
  billToAddress: 'Acme',
  deliverToAddress: 'Acme',
  deliveryDate: null,
  periodOfPerformance: null,
  rejectionReason: null,
  rejectedAt: null,
  rejectedByName: null,
  headerFlags: [],
  // Ea, Box, and a line made before the Unit column existed.
  lines: [line(1, 'Ea'), line(2, 'Box'), line(3, null)],
  payments: [],
  ...extraInvoice,
})

async function openInvoice() {
  currentInvoice = invoice()
  const { default: InvoiceDetail } = await import('../InvoiceDetail')
  render(
    <MemoryRouter initialEntries={['/projects/invoices/inv-1']}>
      <ThemeProvider>
        <Routes>
          <Route path="/projects/invoices/:id" element={<InvoiceDetail />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
  await screen.findAllByText('Cement')
}

async function startEdit() {
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  await screen.findByText('Save Changes')
}

const retentionBox = () => screen.getByLabelText<HTMLInputElement>('Retention %')

async function save() {
  fireEvent.click(screen.getByText('Save Changes'))
  await waitFor(() => {
    expect(updateInvoice).toHaveBeenCalledTimes(1)
  })
  return (updateInvoice.mock.calls[0] as [{ variables: Record<string, unknown> }])[0].variables
}

beforeEach(() => {
  retentionPctForTest = 0.1
  extraInvoice = {}
  updateInvoice.mockReset().mockResolvedValue({ data: {} })
})

describe('InvoiceDetail: retention', () => {
  it('names the percentage on the totals card', async () => {
    await openInvoice()
    expect(screen.getByText('Retention (10%)')).toBeTruthy()
  })

  it('says just Retention when there is none', async () => {
    retentionPctForTest = 0
    await openInvoice()
    expect(screen.queryByText(/^Retention \(/)).toBeNull()
    expect(screen.getByText('Retention')).toBeTruthy()
  })

  it('fills the edit box from the invoice, two decimals kept', async () => {
    retentionPctForTest = 0.0333
    await openInvoice()
    await startEdit()
    expect(retentionBox().value).toBe('3.33')
  })

  it('sends no retention when it was not changed', async () => {
    await openInvoice()
    await startEdit()
    expect(retentionBox().value).toBe('10')
    const vars = await save()
    expect('retentionPct' in vars).toBe(false)
  })

  it('sends the new percentage as a fraction when it changed', async () => {
    await openInvoice()
    await startEdit()
    fireEvent.change(retentionBox(), { target: { value: '5' } })
    expect((await save()).retentionPct).toBe(0.05)
  })

  it('sends 0 when the retention was taken off', async () => {
    await openInvoice()
    await startEdit()
    fireEvent.change(retentionBox(), { target: { value: '0' } })
    expect((await save()).retentionPct).toBe(0)
  })

  it('refuses an impossible figure on the page and sends nothing', async () => {
    await openInvoice()
    await startEdit()
    fireEvent.change(retentionBox(), { target: { value: '150' } })
    fireEvent.click(screen.getByText('Save Changes'))
    await new Promise((r) => setTimeout(r, 20))
    expect(updateInvoice).not.toHaveBeenCalled()
  })
})
describe('InvoiceDetail: retention billed later (playbook #196)', () => {
  const note = () => screen.queryByTestId('invoice-retention-note')

  it('a source invoice says when its retention falls due', async () => {
    extraInvoice = { retentionDueDate: '2026-07-10', retentionDueDays: 30 }
    await openInvoice()
    expect(note()).toHaveTextContent('Retention due 2026-07-10')
  })

  it('before the project closes it says how the date will be counted', async () => {
    extraInvoice = { retentionDueDate: null, retentionDueDays: 30 }
    await openInvoice()
    expect(note()).toHaveTextContent('Retention due 30 days after the project closes')
  })

  it('has no note when the contract has no days and nothing was billed', async () => {
    extraInvoice = { retentionDueDate: null, retentionDueDays: null }
    await openInvoice()
    expect(note()).toBeNull()
  })

  it('has no note on an invoice with no retention', async () => {
    retentionPctForTest = 0
    extraInvoice = { retentionDueDate: '2026-07-10', retentionDueDays: 30 }
    await openInvoice()
    expect(note()).toBeNull()
  })

  it('once billed it names the retention invoice, as a link, instead of a due date', async () => {
    extraInvoice = {
      retentionDueDate: '2026-07-10',
      retentionDueDays: 30,
      retentionBilledInvoiceId: 'inv-9',
      retentionBilledInvoiceNumber: 'INV-2026-0009',
    }
    await openInvoice()
    expect(note()).toHaveTextContent('Retention billed on INV-2026-0009')
    expect(note()).not.toHaveTextContent('Retention due')
    expect(screen.getByRole('link', { name: 'INV-2026-0009' })).toHaveAttribute(
      'href',
      '/projects/invoices/inv-9',
    )
  })

  it('a retention invoice says what it is, and shows no due date', async () => {
    retentionPctForTest = 0
    // even with a retention amount on it (as if one were typed in by hand), it shows no due date of its own
    extraInvoice = {
      isRetentionInvoice: true,
      retentionAmount: 100,
      retentionDueDate: '2026-07-10',
      retentionDueDays: 30,
    }
    await openInvoice()
    expect(note()).toHaveTextContent('Retention invoice')
    expect(note()).toHaveTextContent(
      'Bills the retention held on earlier invoices of this contract.',
    )
    expect(note()).not.toHaveTextContent('Retention due')
  })
})
