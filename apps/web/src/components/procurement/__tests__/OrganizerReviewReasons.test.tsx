// Why the organizer made each change in the review (migration 341, playbook #147): the Change form asks for a reason before it
// saves, and the approver reads each reason next to the change, in the purchase's own cell and in the line's opened details.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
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

// The add-an-item dialog has its own test; here it is only drawn as nothing.
vi.mock('../AddReviewItemModal', () => ({ AddReviewItemModal: () => null }))

const purchase = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  vendor_name: 'Al Noor Hardware',
  currency_code: 'USD',
  qty: '10',
  actual_unit_price: '12.5',
  bought_by: 'u-buyer',
  bought_by_name: 'Bassam Buyer',
  over_tolerance: false,
  tolerance_approved_by: null,
  receipt_file_id: 'f1',
  review_original_qty: null,
  review_original_price: null,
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
  totals: [{ currency_code: 'USD', was: '250', now: '250', purchases: 2 }],
  ...over,
})

type Req = ReviewRequisition
const requisition = (over: Partial<Req> = {}): Req => ({
  id: 'req-1',
  requisition_number: 'REQ-2026-0101',
  status: 'organizer_review',
  organizerName: 'Olivia Organizer',
  review: reviewData(),
  lines: [
    {
      id: 'l1',
      line_number: 1,
      description: 'Copper pipe',
      product_name: 'Pipe 20mm',
      purchases: [purchase()],
    },
    {
      id: 'l2',
      line_number: 2,
      description: 'Valve',
      product_name: null,
      purchases: [purchase({ id: 'p2', vendor_name: 'Dar Steel', bought_by_name: 'Carl' })],
    },
  ],
  ...over,
})

const onChanged = vi.fn()
function show(req: Req = requisition()) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <ReviewHarness requisition={req} onChanged={onChanged} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const table = () => screen.getByRole('table')
const row = (text: string) => {
  const r = within(table())
    .getAllByRole('row')
    .find((x) => x.textContent.includes(text))
  if (!r) throw new Error(`no row with ${text}`)
  return r
}
const expandLine = (item: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Show details for ${item}` }))
}

const REASON_BOX = 'Reason for changing Pipe 20mm'
const REASONS = [
  {
    id: 'r1',
    kind: 'purchase_edit',
    target_id: 'p1',
    reason: 'The vendor corrected the bill',
    by_name: 'Olivia Organizer',
    at: '2026-12-02T08:00:00Z',
  },
  {
    id: 'r2',
    kind: 'receipt',
    target_id: 'p1',
    reason: 'The first photo was unreadable',
    by_name: 'Olivia Organizer',
    at: '2026-12-02T08:05:00Z',
  },
  {
    id: 'r3',
    kind: 'stock',
    target_id: 'l1',
    reason: 'The shelf has it',
    by_name: 'Olivia Organizer',
    at: '2026-12-02T08:10:00Z',
  },
  {
    id: 'r4',
    kind: 'purchase_edit',
    target_id: 'p2',
    reason: 'Only the valve changed',
    by_name: 'Olivia Organizer',
    at: '2026-12-02T08:15:00Z',
  },
]
const withReasons = () => requisition({ review: reviewData({ change_reasons: REASONS }) })

beforeEach(() => {
  for (const k of Object.keys(mutationFns)) Reflect.deleteProperty(mutationFns, k)
  for (const k of Object.keys(mutationOptions)) Reflect.deleteProperty(mutationOptions, k)
  addToast.mockClear()
  onChanged.mockClear()
})
afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

const openChange = () => {
  fireEvent.click(within(row('Pipe 20mm')).getAllByRole('button', { name: 'Change' })[0])
}
const save = () => {
  fireEvent.click(within(row('Pipe 20mm')).getByRole('button', { name: 'Save' }))
}
const typeReason = (value: string) => {
  fireEvent.change(within(row('Pipe 20mm')).getByLabelText(REASON_BOX), { target: { value } })
}
const changeQty = (value: string) => {
  fireEvent.change(within(row('Pipe 20mm')).getByLabelText(/Quantity: Pipe 20mm/i), {
    target: { value },
  })
}

describe('the Change form asks why', () => {
  it('has a reason box named for the item, empty to begin with', () => {
    show()
    openChange()
    const box = within(row('Pipe 20mm')).getByLabelText<HTMLInputElement>(REASON_BOX)
    expect(box.value).toBe('')
    expect(box).toHaveAttribute('placeholder', 'Say why, so the approver understands')
  })

  it.each([
    ['no reason', null],
    ['a blank reason', '    '],
  ])('with %s: says so, sends nothing and stays open', (_name, reason) => {
    show()
    openChange()
    changeQty('7')
    if (reason !== null) typeReason(reason)
    save()
    expect(addToast).toHaveBeenCalledWith({
      message: 'Write the reason for this change',
      type: 'error',
    })
    expect(mutationFns.EditReviewPurchase).not.toHaveBeenCalled()
    expect(within(row('Pipe 20mm')).getByRole('button', { name: 'Save' })).toBeInTheDocument()
  })

  it('sends the reason, trimmed, with the change', () => {
    show()
    openChange()
    changeQty('7')
    typeReason('  The vendor corrected the bill  ')
    save()
    expect(mutationFns.EditReviewPurchase).toHaveBeenCalledTimes(1)
    expect(mutationFns.EditReviewPurchase).toHaveBeenCalledWith({
      variables: {
        purchaseId: 'p1',
        qty: 7,
        actualUnitPrice: undefined,
        currencyCode: undefined,
        reason: 'The vendor corrected the bill',
      },
    })
  })

  it('a form with nothing changed closes without asking for a reason', () => {
    show()
    openChange()
    save()
    expect(addToast).not.toHaveBeenCalled()
    expect(screen.queryByLabelText(REASON_BOX)).toBeNull()
  })

  it('the box starts empty again when the form is opened a second time', () => {
    show()
    openChange()
    typeReason('Something')
    fireEvent.click(within(row('Pipe 20mm')).getByRole('button', { name: 'Cancel' }))
    openChange()
    expect(within(row('Pipe 20mm')).getByLabelText<HTMLInputElement>(REASON_BOX).value).toBe('')
  })
})

describe('the approver reads the reasons', () => {
  it("shows a purchase's reasons under the purchase, without opening the line", () => {
    show(withReasons())
    const notes = within(row('Pipe 20mm')).getAllByTestId('review-purchase-reason')
    expect(notes).toHaveLength(1)
    expect(notes[0].textContent).toContain('Reason: The vendor corrected the bill')
    expect(notes[0].textContent).toContain('Reason: The first photo was unreadable')
  })

  it("keeps each purchase's reasons on its own line", () => {
    show(withReasons())
    expect(within(row('Valve')).getByTestId('review-purchase-reason').textContent).toBe(
      'Reason: Only the valve changed',
    )
    expect(
      within(row('Pipe 20mm')).getByTestId('review-purchase-reason').textContent,
    ).not.toContain('valve')
  })

  it('draws nothing for a purchase that has no reason', () => {
    show()
    expect(screen.queryByTestId('review-purchase-reason')).toBeNull()
  })

  it('lists every reason of the line when it is opened: what it was for, the words and who wrote them', () => {
    show(withReasons())
    expandLine('Pipe 20mm')
    const why = screen.getByTestId('review-reasons')
    expect(why.textContent).toContain('Why it was changed')
    const text = why.textContent
    // the line's own first (the stock), then its purchases'
    expect(text).toContain('From stock: The shelf has it')
    expect(text).toContain('Change: The vendor corrected the bill')
    expect(text).toContain('Receipt: The first photo was unreadable')
    expect(text).toContain('Olivia Organizer')
    expect(text.indexOf('From stock')).toBeLessThan(text.indexOf('Change:'))
    // nothing of the other line
    expect(text).not.toContain('Only the valve changed')
  })

  it("an added item's reason is shown with the line", () => {
    const req = requisition({
      review: reviewData({
        change_reasons: [
          {
            id: 'r9',
            kind: 'line_added',
            target_id: 'l1',
            reason: 'It was bought and forgotten',
            by_name: 'Olivia Organizer',
            at: null,
          },
        ],
      }),
    })
    show(req)
    expandLine('Pipe 20mm')
    expect(screen.getByTestId('review-reasons').textContent).toContain(
      'Added item: It was bought and forgotten',
    )
  })

  it("does not show one line's own reasons on another line", () => {
    show(withReasons())
    expandLine('Valve')
    const text = screen.getByTestId('review-reasons').textContent
    expect(text).toContain('Change: Only the valve changed')
    expect(text).not.toContain('The shelf has it')
    expect(text).not.toContain('The vendor corrected the bill')
  })

  it('a line with no reason has no "why" block', () => {
    show()
    expandLine('Pipe 20mm')
    expect(screen.queryByTestId('review-reasons')).toBeNull()
  })

  it('a requisition whose server sends no list of reasons shows none and does not break', () => {
    show(requisition({ review: reviewData({ change_reasons: null }) }))
    expandLine('Pipe 20mm')
    expect(screen.queryByTestId('review-reasons')).toBeNull()
  })

  it('reads in Arabic with no raw key on the page', async () => {
    await i18n.changeLanguage('ar')
    show(withReasons())
    fireEvent.click(
      screen.getAllByRole('button', {
        name: i18n.t('req.review.showDetails', { item: 'Pipe 20mm' }),
      })[0],
    )
    expect(screen.getByTestId('review-reasons').textContent).toContain(
      i18n.t('req.review.detailWhy'),
    )
    expect(document.body.textContent).not.toMatch(/req\.review\./)
  })
})

describe('on a phone', () => {
  const setWidth = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  }
  afterEach(() => {
    setWidth(1024)
  })

  it('the sheet of a line shows the reasons: under the purchase and in the details', () => {
    setWidth(390)
    show(withReasons())
    fireEvent.click(screen.getByRole('button', { name: 'Open Pipe 20mm' }))
    const sheet = screen.getByRole('dialog')
    const notes = within(sheet).getAllByTestId('review-purchase-reason')
    expect(notes[0].textContent).toContain('Reason: The vendor corrected the bill')
    expect(within(sheet).getByTestId('review-reasons').textContent).toContain(
      'From stock: The shelf has it',
    )
  })

  it('the sheet has the reason box when a purchase is changed there', () => {
    setWidth(390)
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Open Pipe 20mm' }))
    fireEvent.click(
      within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Change' })[0],
    )
    expect(
      within(screen.getByRole('dialog')).getByLabelText('Reason for changing Pipe 20mm'),
    ).toBeInTheDocument()
  })
})
