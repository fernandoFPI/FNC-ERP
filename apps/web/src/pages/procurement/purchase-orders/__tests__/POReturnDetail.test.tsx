// The vendor return page: a submitted return can be cancelled by whoever may edit returns and rejected by whoever may approve them
// (playbook #210). The page keeps no rule of its own about who may; the server decides, the buttons only follow the same two keys.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../../theme/ThemeContext'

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

const toast = vi.fn()
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof toast }) => unknown) =>
    selector({ addToast: toast }),
}))

let granted: string[] = []
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({
    can: (key: string) => granted.includes(key),
    isSystemLevel: false,
  }),
}))
vi.mock('../../../../lib/axios', () => ({ api: { get: vi.fn().mockResolvedValue({ data: [] }) } }))

const refetch = vi.fn().mockResolvedValue(undefined)
const cancelCall = vi.fn()
const rejectCall = vi.fn()

function ret(over: Record<string, unknown> = {}) {
  return {
    id: 'ret-1',
    po_id: 'po-1',
    po_number: 'NF-PO-2026-0323',
    vendor_name: 'Vendor A',
    return_number: 'RTN-NF-PO-2026-0323',
    return_type: 'full_refund',
    status: 'submitted',
    notes: null,
    damage_description: null,
    total_returned_value: '6.0000',
    currency_code: 'USD',
    created_by_email: 'ghandy@npbsco.com',
    approved_by_email: null,
    created_at: '2026-12-24T08:48:44Z',
    submitted_at: '2026-12-24T08:48:51Z',
    approved_at: null,
    credited_at: null,
    credit_note_reference: null,
    cancelled_by_email: null,
    cancelled_at: null,
    cancellation_reason: null,
    rejected_by_email: null,
    rejected_at: null,
    rejection_reason: null,
    responsible_employee_id: null,
    responsible_employee_name: null,
    responsible_employee_number: null,
    deduct_from_salary: false,
    deduction_amount: null,
    deduction_request_id: null,
    deduction_status: null,
    deduction_applied_at: null,
    items: [
      {
        id: 'i1',
        po_line_id: 'l1',
        description: 'Scotch 2.5 inch',
        quantity_returned: '2',
        original_unit_price: '3',
        assessed_unit_price: '3',
        line_total: '6',
        damage_notes: null,
      },
    ],
    ...over,
  }
}

function setReturn(over: Record<string, unknown> = {}) {
  mockUseQuery.mockReturnValue({
    data: { poReturn: ret(over) },
    loading: false,
    error: undefined,
    refetch,
  })
}

async function open() {
  const POReturnDetail = (await import('../POReturnDetail')).default
  return render(
    <MemoryRouter initialEntries={['/procurement/purchase-orders/po-1/returns/ret-1']}>
      <ThemeProvider>
        <Routes>
          <Route
            path="/procurement/purchase-orders/:id/returns/:returnId"
            element={<POReturnDetail />}
          />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const buttonNames = () => screen.queryAllByRole('button').map((b) => b.textContent)
const dialog = () => {
  const title = screen.getByText(/^(Cancel|Reject) this return\?$/)
  const el = title.closest('[role="dialog"]')
  if (!el) throw new Error('no dialog')
  return within(el as HTMLElement)
}

beforeEach(() => {
  vi.clearAllMocks()
  granted = ['procurement.po.edit', 'procurement.po.approve']
  refetch.mockResolvedValue(undefined)
  cancelCall.mockResolvedValue({ data: {} })
  rejectCall.mockResolvedValue({ data: {} })
  mockUseMutation.mockImplementation((doc: unknown) => {
    const op = (
      doc as { definitions?: { kind?: string; name?: { value?: string } }[] }
    ).definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
    if (op === 'CancelPOReturn') return [cancelCall, { loading: false }]
    if (op === 'RejectPOReturn') return [rejectCall, { loading: false }]
    return [vi.fn().mockResolvedValue({ data: {} }), { loading: false }]
  })
  setReturn()
})

describe('which buttons a submitted return has', () => {
  it('shows Cancel Return, Reject and Approve Return to someone who may edit and approve', async () => {
    await open()
    expect(screen.getByRole('button', { name: 'Cancel Return' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve Return' })).toBeInTheDocument()
  })

  it('someone who may only edit can cancel but not reject or approve', async () => {
    granted = ['procurement.po.edit']
    await open()
    expect(screen.getByRole('button', { name: 'Cancel Return' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve Return' })).toBeNull()
  })

  it('someone who may only approve can reject and approve but not cancel', async () => {
    granted = ['procurement.po.approve']
    await open()
    expect(screen.queryByRole('button', { name: 'Cancel Return' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Approve Return' })).toBeInTheDocument()
  })

  it('someone with neither has no action at all', async () => {
    granted = []
    await open()
    expect(
      screen.queryByRole('button', { name: /cancel return|reject|approve return/i }),
    ).toBeNull()
  })

  it.each(['draft', 'approved', 'credited', 'cancelled', 'rejected'])(
    'a %s return has neither Cancel Return nor Reject',
    async (status) => {
      setReturn({ status })
      await open()
      expect(screen.queryByRole('button', { name: 'Cancel Return' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
      expect(buttonNames().join('|')).not.toMatch(/Cancel Return|^Reject$/)
    },
  )
})

describe('cancelling', () => {
  it('opens a dialog that says what it does, and Keep return closes it without sending anything', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    expect(screen.getByText('Cancel this return?')).toBeInTheDocument()
    fireEvent.click(dialog().getByRole('button', { name: 'Keep return' }))
    await waitFor(() => {
      expect(screen.queryByText('Cancel this return?')).toBeNull()
    })
    expect(cancelCall).not.toHaveBeenCalled()
  })

  it('needs no reason, and sends none when none is typed', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel return' }))
    await waitFor(() => {
      expect(cancelCall).toHaveBeenCalledTimes(1)
    })
    expect(cancelCall).toHaveBeenCalledWith({ variables: { id: 'ret-1', reason: undefined } })
    await waitFor(() => {
      expect(refetch).toHaveBeenCalled()
    })
    expect(toast).toHaveBeenCalledWith({ type: 'success', message: 'Return cancelled' })
    expect(screen.queryByText('Cancel this return?')).toBeNull()
  })

  it('sends the reason that was typed, trimmed', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    fireEvent.change(dialog().getByPlaceholderText('Why is it being cancelled?'), {
      target: { value: '  Raised by mistake  ' },
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel return' }))
    await waitFor(() => {
      expect(cancelCall).toHaveBeenCalledWith({
        variables: { id: 'ret-1', reason: 'Raised by mistake' },
      })
    })
  })

  it('a refusal from the server shows its message and keeps the dialog and what was typed', async () => {
    cancelCall.mockRejectedValue(
      new Error('Return RTN-1 is already approved: its value was taken off the project'),
    )
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    fireEvent.change(dialog().getByPlaceholderText('Why is it being cancelled?'), {
      target: { value: 'oops' },
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel return' }))
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          message: expect.stringContaining('already approved') as unknown as string,
        }),
      )
    })
    expect(screen.getByText('Cancel this return?')).toBeInTheDocument()
    expect(dialog().getByPlaceholderText('Why is it being cancelled?')).toHaveValue('oops')
    expect(refetch).not.toHaveBeenCalled()
  })

  it('the box takes at most 500 characters', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    const box = dialog().getByPlaceholderText('Why is it being cancelled?')
    fireEvent.change(box, { target: { value: 'x'.repeat(600) } })
    expect(box).toHaveValue('x'.repeat(500))
  })

  it('a dialog opened again starts empty', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    fireEvent.change(dialog().getByPlaceholderText('Why is it being cancelled?'), {
      target: { value: 'first' },
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Keep return' }))
    await waitFor(() => {
      expect(screen.queryByText('Cancel this return?')).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Return' }))
    expect(dialog().getByPlaceholderText('Why is it being cancelled?')).toHaveValue('')
  })
})

describe('rejecting', () => {
  it('cannot be confirmed without a reason, and a reason of only spaces does not count', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(screen.getByText('Reject this return?')).toBeInTheDocument()
    const confirm = dialog().getByRole('button', { name: 'Reject return' })
    expect(confirm).toBeDisabled()
    fireEvent.change(dialog().getByPlaceholderText('Why is this return refused?'), {
      target: { value: '   ' },
    })
    expect(confirm).toBeDisabled()
    expect(rejectCall).not.toHaveBeenCalled()
  })

  it('sends the trimmed reason, then closes the dialog and reloads the return', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.change(dialog().getByPlaceholderText('Why is this return refused?'), {
      target: { value: ' Goods were never sent back ' },
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Reject return' }))
    await waitFor(() => {
      expect(rejectCall).toHaveBeenCalledWith({
        variables: { id: 'ret-1', reason: 'Goods were never sent back' },
      })
    })
    await waitFor(() => {
      expect(refetch).toHaveBeenCalled()
    })
    expect(toast).toHaveBeenCalledWith({ type: 'success', message: 'Return rejected' })
    expect(screen.queryByText('Reject this return?')).toBeNull()
    expect(cancelCall).not.toHaveBeenCalled()
  })

  it('a refusal from the server keeps the dialog open with the reason', async () => {
    rejectCall.mockRejectedValue(new Error('Return RTN-1 is already cancelled'))
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.change(dialog().getByPlaceholderText('Why is this return refused?'), {
      target: { value: 'no' },
    })
    fireEvent.click(dialog().getByRole('button', { name: 'Reject return' }))
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          message: expect.stringContaining('already cancelled') as unknown as string,
        }),
      )
    })
    expect(dialog().getByPlaceholderText('Why is this return refused?')).toHaveValue('no')
  })
})

describe('a return that was cancelled or rejected', () => {
  it('says so with who, when and why, and nothing else can be done to it', async () => {
    setReturn({
      status: 'rejected',
      rejected_at: '2026-12-30T09:00:00Z',
      rejected_by_email: 'approver@npbsco.com',
      rejection_reason: 'Goods were never sent back',
    })
    await open()
    const note = screen.getByTestId('return-closed-note')
    expect(note).toHaveTextContent('Rejected')
    expect(note).toHaveTextContent('approver@npbsco.com')
    expect(note).toHaveTextContent('Goods were never sent back')
    expect(screen.getAllByText('Rejected').length).toBeGreaterThan(0)
  })

  it('a cancelled one shows the cancelling person and says when no reason was given', async () => {
    setReturn({
      status: 'cancelled',
      cancelled_at: '2026-12-30T09:00:00Z',
      cancelled_by_email: 'ghandy@npbsco.com',
      cancellation_reason: null,
    })
    await open()
    const note = screen.getByTestId('return-closed-note')
    expect(note).toHaveTextContent('Cancelled')
    expect(note).toHaveTextContent('ghandy@npbsco.com')
    expect(note).toHaveTextContent('No reason was given.')
  })

  it('no closing note on a return that is still alive', async () => {
    await open()
    expect(screen.queryByTestId('return-closed-note')).toBeNull()
  })
})
