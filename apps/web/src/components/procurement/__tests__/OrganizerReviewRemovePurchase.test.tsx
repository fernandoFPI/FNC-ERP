// Removing ONE purchase of an item that has several, in a review reopened for a purchase order Finance sent back (playbook #172).
// Whether a purchase qualifies comes from the server (`review_can_remove`); the screen adds who may edit and that the purchase's order
// was sent back. These tests pin when the button is offered, what the dialog asks and sends, what happens when it works or is refused,
// and how the approver reads what was removed. The server enforces the rest (review-remove-purchase.test.ts in the gateway).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ReviewHarness } from './reviewHarness'
import type { ReviewData, ReviewRequisition } from '../OrganizerReviewPanel'

const mutationFns: Record<string, ReturnType<typeof vi.fn>> = {}
interface MutationOptions {
  onCompleted?: (d?: unknown) => void
  onError?: (e: { message: string }) => void
}
const mutationOptions: Record<string, MutationOptions | undefined> = {}
const complete = (op: string) => {
  const f = mutationOptions[op]?.onCompleted
  if (!f) throw new Error(`${op} was never set up`)
  f()
}
const fail = (op: string, e: { message: string }) => {
  const f = mutationOptions[op]?.onError
  if (!f) throw new Error(`${op} was never set up`)
  f(e)
}
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => ({ data: undefined, loading: false }),
    useLazyQuery: () => [vi.fn(), { data: undefined, loading: false }],
    useMutation: (doc: unknown, options: MutationOptions) => {
      const name =
        (doc as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
          (d) => d.kind === 'OperationDefinition',
        )?.name?.value ?? 'unknown'
      mutationOptions[name] = options
      mutationFns[name] ??= vi.fn()
      return [mutationFns[name], { loading: false }]
    },
  }
})

const addToast = vi.fn()
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))
vi.mock('../../inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="attachments" />,
}))
vi.mock('../AddReviewItemModal', () => ({ AddReviewItemModal: () => null }))

const purchase = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  vendor_id: 'v-a',
  vendor_name: 'Al Noor Hardware',
  currency_code: 'USD',
  qty: '7',
  actual_unit_price: '40',
  bought_by: 'u-buyer',
  bought_by_name: 'Bassam Buyer',
  over_tolerance: false,
  tolerance_approved_by: null,
  receipt_file_id: 'f1',
  review_original_qty: null,
  review_original_price: null,
  review_can_remove: false,
  ...over,
})

const reviewData = (over: Partial<ReviewData> = {}): ReviewData => ({
  needs_approval: false,
  approval_reason: null,
  edited_count: 0,
  organizer_bought_count: 0,
  unsigned_tolerance_count: 0,
  added_count: 0,
  removed_count: 0,
  removed_lines: [],
  caller_can_edit: true,
  caller_can_approve: false,
  last_rejection: null,
  totals: [{ currency_code: 'USD', was: '400', now: '400', purchases: 3 }],
  reopened_pos: [
    {
      id: 'po-a',
      po_number: 'NF-PO-2026-0201',
      vendor_id: 'v-a',
      vendor_name: 'Al Noor Hardware',
      reason: 'Invoice shows 7 only',
      at: '2026-11-27T08:00:00Z',
    },
  ],
  ...over,
})

// Line 1 is bought twice from vendor A (7 @ 40 and 3 @ 41): the second can be removed on its own. Line 2 is bought once from vendor A,
// line 3 from vendor B, whose order did not come back (the server flag says true there, to show the screen does not trust it alone).
const requisition = (over: Partial<ReviewRequisition> = {}): ReviewRequisition => ({
  id: 'req-1',
  requisition_number: 'REQ-2026-0101',
  status: 'organizer_review',
  organizerName: 'Olivia Organizer',
  review: reviewData(),
  lines: [
    {
      id: 'l1',
      line_number: 1,
      description: 'Split item',
      product_name: null,
      purchases: [
        purchase({ id: 'p1', qty: '7', actual_unit_price: '40' }),
        purchase({ id: 'p2', qty: '3', actual_unit_price: '41', review_can_remove: true }),
      ],
    },
    {
      id: 'l2',
      line_number: 2,
      description: 'Single item',
      product_name: null,
      purchases: [purchase({ id: 'p3', qty: '5' })],
    },
    {
      id: 'l3',
      line_number: 3,
      description: 'Other vendor item',
      product_name: null,
      purchases: [
        purchase({
          id: 'p4',
          vendor_id: 'v-b',
          vendor_name: 'Dar Steel',
          qty: '5',
          review_can_remove: true,
        }),
      ],
    },
  ],
  ...over,
})

const onChanged = vi.fn()
function show(req: ReviewRequisition = requisition()) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <ReviewHarness requisition={req} onChanged={onChanged} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
function must<T>(value: T | undefined | null, what = 'value'): T {
  if (value === undefined || value === null) throw new Error(`missing ${what}`)
  return value
}
const purchaseBlocks = () => screen.getAllByTestId('review-purchase')
const blockAt = (i: number) => must(purchaseBlocks().at(i), `purchase block ${i}`)
const removeButtons = () => screen.queryAllByRole('button', { name: 'Remove purchase' })
const openDialog = () => {
  const btn = removeButtons().at(0)
  if (!btn) throw new Error('no Remove purchase button')
  fireEvent.click(btn)
}
const reasonBox = () => screen.getByPlaceholderText(/bought by mistake/i)
const confirm = () => {
  const all = screen.getAllByRole('button', { name: 'Remove purchase' })
  const last = all.at(-1)
  if (!last) throw new Error('no confirm button')
  return last
}

beforeEach(() => {
  document.body.innerHTML = ''
  addToast.mockClear()
  onChanged.mockClear()
  for (const fn of Object.values(mutationFns)) fn.mockClear()
})
afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true })
})

describe('when the button is offered', () => {
  it('only on a purchase the server says can be removed, on an order that came back', () => {
    show()
    // p1 (the item\'s first purchase), p2 (the removable one), p3 (the item bought once), p4 (an order that did not come back)
    expect(purchaseBlocks()).toHaveLength(4)
    expect(removeButtons()).toHaveLength(1)
    expect(within(blockAt(1)).getByRole('button', { name: 'Remove purchase' })).toBeInTheDocument()
    expect(within(blockAt(0)).queryByRole('button', { name: 'Remove purchase' })).toBeNull()
    expect(within(blockAt(2)).queryByRole('button', { name: 'Remove purchase' })).toBeNull()
  })

  it('not on a purchase of an order that was not sent back, even when the server flag says true (p4)', () => {
    show()
    expect(within(blockAt(3)).queryByRole('button', { name: 'Remove purchase' })).toBeNull()
  })

  it('not in an ordinary review, where the buyers are sent the item back instead', () => {
    show(requisition({ review: reviewData({ reopened_pos: [] }) }))
    expect(removeButtons()).toHaveLength(0)
  })

  it('not for somebody who may not change the review', () => {
    show(requisition({ review: reviewData({ caller_can_edit: false }) }))
    expect(removeButtons()).toHaveLength(0)
  })

  it('not once the review is waiting for approval', () => {
    show(requisition({ status: 'pending_approval' }))
    expect(removeButtons()).toHaveLength(0)
  })

  it('not when the server flag is missing (an older server)', () => {
    const req = requisition()
    const p2 = must(must(req.lines.at(0)).purchases?.at(1), 'the second purchase')
    delete (p2 as { review_can_remove?: boolean | null }).review_can_remove
    show(req)
    expect(removeButtons()).toHaveLength(0)
  })

  it('is in the phone sheet too, beside Change and the receipt buttons', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true, writable: true })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Open Split item' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByRole('button', { name: 'Remove purchase' })).toHaveLength(1)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove purchase' }))
    expect(screen.getByText('Remove this purchase of Split item?')).toBeInTheDocument()
  })
})

describe('the dialog', () => {
  it('names the item and the purchase, says what stays, and asks why', () => {
    show()
    openDialog()
    expect(screen.getByText('Remove this purchase of Split item?')).toBeInTheDocument()
    expect(screen.getByText(/Only this purchase is removed: 3 @ 41 USD\./)).toBeInTheDocument()
    expect(screen.getByText(/The item and its other purchases stay/)).toBeInTheDocument()
    expect(screen.getByText(/A PO Admin has to approve this/)).toBeInTheDocument()
    expect(screen.getByText(/deleted together with its receipt link/)).toBeInTheDocument()
    expect(
      screen.getByText(/Anything received against it has to be reversed first/),
    ).toBeInTheDocument()
  })

  it('does nothing until there is a reason, and spaces are not a reason', () => {
    show()
    openDialog()
    expect(confirm()).toBeDisabled()
    fireEvent.change(reasonBox(), { target: { value: '   ' } })
    expect(confirm()).toBeDisabled()
    expect(mutationFns.RemoveReviewPurchase).not.toHaveBeenCalled()
  })

  it('sends the requisition, the PURCHASE pressed on (not its line) and the trimmed reason', () => {
    show()
    openDialog()
    fireEvent.change(reasonBox(), { target: { value: '  Vendor shipped 7 only  ' } })
    fireEvent.click(confirm())
    expect(mutationFns.RemoveReviewPurchase).toHaveBeenCalledTimes(1)
    expect(mutationFns.RemoveReviewPurchase).toHaveBeenCalledWith({
      variables: { requisitionId: 'req-1', purchaseId: 'p2', reason: 'Vendor shipped 7 only' },
    })
    expect(mutationFns.RemoveReviewLine).not.toHaveBeenCalled()
  })

  it('Cancel closes it and sends nothing', () => {
    show()
    openDialog()
    fireEvent.change(reasonBox(), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Remove this purchase of Split item?')).toBeNull()
    expect(mutationFns.RemoveReviewPurchase).not.toHaveBeenCalled()
  })

  it('closes, tells the organizer and reads the requisition again once it is removed', () => {
    show()
    openDialog()
    fireEvent.change(reasonBox(), { target: { value: 'Not delivered' } })
    fireEvent.click(confirm())
    act(() => {
      complete('RemoveReviewPurchase')
    })
    expect(screen.queryByText('Remove this purchase of Split item?')).toBeNull()
    expect(addToast).toHaveBeenCalledWith({
      message: 'Purchase removed. A PO Admin has to approve it.',
      type: 'success',
    })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it("keeps the dialog and the reason, and shows the server's sentence, when it is refused", () => {
    show()
    openDialog()
    fireEvent.change(reasonBox(), { target: { value: 'Not delivered' } })
    fireEvent.click(confirm())
    act(() => {
      fail('RemoveReviewPurchase', {
        message: '"Split item" can\'t leave its purchase order: a confirmed receipt exists.',
      })
    })
    expect(addToast).toHaveBeenCalledWith({
      message: '"Split item" can\'t leave its purchase order: a confirmed receipt exists.',
      type: 'error',
    })
    expect(screen.getByText('Remove this purchase of Split item?')).toBeInTheDocument()
    expect(reasonBox()).toHaveValue('Not delivered')
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('starts each time with an empty reason', () => {
    show()
    openDialog()
    fireEvent.change(reasonBox(), { target: { value: 'first' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    openDialog()
    expect(reasonBox()).toHaveValue('')
  })
})

describe('what the approver reads', () => {
  const part = {
    id: 'rm1',
    line_number: 1,
    description: 'Split item',
    qty_ordered: '3',
    uom: 'pc',
    reason: 'Vendor shipped 7 only',
    removed_by_name: 'Olivia Organizer',
    purchases: [
      {
        vendor: 'Al Noor Hardware',
        qty: '3',
        price: '41',
        currency: 'USD',
        had_receipt: true,
        part: true,
      },
    ],
  }
  const whole = {
    ...part,
    id: 'rm2',
    description: 'Old valve',
    qty_ordered: '10',
    purchases: [{ ...must(part.purchases.at(0)), part: false }],
  }

  const openRemoved = () => {
    fireEvent.click(screen.getByRole('button', { name: /Removed: \d/ }))
    return screen.getByTestId('review-removed-lines')
  }

  it('says one purchase of the item was removed and that the item stays, with the purchase and the reason', () => {
    show(requisition({ review: reviewData({ removed_count: 1, removed_lines: [part] }) }))
    const box = openRemoved()
    expect(box.textContent).toContain('One purchase of Split item (3 pc); the item stays')
    expect(box.textContent).toContain('Al Noor Hardware: 3 × 41 USD')
    expect(box.textContent).toContain('Olivia Organizer: Vendor shipped 7 only')
    expect(box.textContent).not.toContain('Split item (3 pc)Al')
  })

  it('a whole removed item keeps its own wording', () => {
    show(requisition({ review: reviewData({ removed_count: 1, removed_lines: [whole] }) }))
    const box = openRemoved()
    expect(box.textContent).toContain('Old valve (10 pc)')
    expect(box.textContent).not.toContain('the item stays')
  })

  it('an item with two purchases removed whole is not mistaken for one removed purchase', () => {
    const two = {
      ...whole,
      purchases: [
        { vendor: 'A', qty: '5', price: '1', currency: 'USD', part: true },
        { vendor: 'B', qty: '5', price: '1', currency: 'USD', part: true },
      ],
    }
    show(requisition({ review: reviewData({ removed_count: 1, removed_lines: [two] }) }))
    const box = openRemoved()
    expect(box.textContent).toContain('Old valve (10 pc)')
    expect(box.textContent).not.toContain('the item stays')
  })

  it('reads in Arabic too, with no raw keys on the screen', async () => {
    await i18n.changeLanguage('ar')
    show(requisition({ review: reviewData({ removed_count: 1, removed_lines: [part] }) }))
    fireEvent.click(screen.getByRole('button', { name: 'إزالة المشترية' }))
    expect(document.body.textContent).not.toMatch(/req\.review\./)
    expect(screen.getByText('إزالة هذه المشترية من Split item؟')).toBeInTheDocument()
  })
})
