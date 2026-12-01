// A purchase with no receipt photo, in the organizer review (playbook #140): the screen says so on the purchase and gives the person who
// may act an "Attach receipt" button that opens the dialog for exactly that purchase. The server decides who may attach
// (requisition-review-attach-receipt.test.ts); this is what the screen offers, on a desktop and on a phone, and to whom.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ReviewHarness } from './reviewHarness'
import type { ReviewRequisition } from '../OrganizerReviewPanel'

vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => ({ data: undefined, loading: false }),
    useLazyQuery: () => [vi.fn(), { data: undefined, loading: false }],
    useMutation: () => [vi.fn(), { loading: false }],
  }
})
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: () => void }) => unknown) =>
    selector({ addToast: () => undefined }),
}))
vi.mock('../../inventory/EntityAttachments', () => ({
  EntityAttachments: () => <div data-testid="attachments" />,
}))
vi.mock('../AddReviewItemModal', () => ({ AddReviewItemModal: () => null }))
// The dialog itself is tested on its own; here it only shows which purchase it was opened for, and can say it attached.
vi.mock('../AttachReceiptModal', () => ({
  AttachReceiptModal: ({
    purchase,
    replacing,
    others,
    onClose,
    onAttached,
  }: {
    purchase: { id: string; label: string } | null
    replacing?: boolean
    others: { id: string; caption: string }[]
    onClose: () => void
    onAttached: () => void
  }) =>
    purchase ? (
      <div data-testid="attach-dialog">
        <span data-testid="attach-for">{purchase.id}</span>
        <span data-testid="attach-label">{purchase.label}</span>
        <span data-testid="attach-mode">{replacing ? 'replace' : 'attach'}</span>
        <span data-testid="attach-others">
          {others.map((o) => `${o.id}=${o.caption}`).join('|')}
        </span>
        <button type="button" onClick={onAttached}>
          dialog-attached
        </button>
        <button type="button" onClick={onClose}>
          dialog-close
        </button>
      </div>
    ) : null,
}))

const purchase = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  vendor_id: 'v-a',
  vendor_name: 'Al Noor Hardware',
  currency_code: 'USD',
  qty: '4',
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

// Line 1 has lost its photo (vendor A), line 2 has its photo, line 3 has lost its photo too but belongs to vendor B.
const requisition = (
  over: { callerCanEdit?: boolean; status?: string; reopenedVendors?: string[] } = {},
): ReviewRequisition => ({
  id: 'req-1',
  requisition_number: 'REQ-2026-0147',
  status: over.status ?? 'organizer_review',
  organizerName: 'Olivia Organizer',
  review: {
    needs_approval: false,
    approval_reason: null,
    edited_count: 0,
    organizer_bought_count: 0,
    unsigned_tolerance_count: 0,
    added_count: 0,
    removed_count: 0,
    removed_lines: [],
    caller_can_edit: over.callerCanEdit ?? true,
    caller_can_approve: false,
    last_rejection: null,
    totals: [{ currency_code: 'USD', was: '100', now: '100', purchases: 3 }],
    reopened_pos: (over.reopenedVendors ?? []).map((v, i) => ({
      id: `po-${i}`,
      po_number: `NF-PO-2026-020${i}`,
      vendor_id: v,
      vendor_name: v,
      reason: 'Receipts',
      at: null,
    })),
  },
  lines: [
    {
      id: 'l1',
      line_number: 1,
      description: 'Circular Light',
      product_name: null,
      purchases: [purchase({ id: 'p1', receipt_file_id: null })],
    },
    {
      id: 'l2',
      line_number: 2,
      description: 'Valve',
      product_name: null,
      purchases: [purchase({ id: 'p2' })],
    },
    {
      id: 'l3',
      line_number: 3,
      description: 'Elbow',
      product_name: null,
      purchases: [
        purchase({ id: 'p3', vendor_id: 'v-b', vendor_name: 'Dar Steel', receipt_file_id: null }),
      ],
    },
  ],
})

const onChanged = vi.fn()
function show(r: ReviewRequisition = requisition()) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <ReviewHarness requisition={r} onChanged={onChanged} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const row = (text: string) => {
  const r = within(screen.getByRole('table'))
    .getAllByRole('row')
    .find((x) => x.textContent.includes(text))
  if (!r) throw new Error(`no row with ${text}`)
  return r
}
const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
}

beforeEach(() => {
  document.body.innerHTML = ''
  setWidth(1440)
  onChanged.mockClear()
})
afterEach(async () => {
  setWidth(1440)
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('on a desktop', () => {
  it('says "No receipt" on the purchase that has none, with the button, and not on the one that has', () => {
    show()
    const circular = row('Circular Light')
    expect(within(circular).getByTestId('review-no-receipt')).toHaveTextContent('No receipt')
    expect(within(circular).getByRole('button', { name: 'Attach receipt' })).toBeInTheDocument()
    const valve = row('Valve')
    expect(within(valve).queryByTestId('review-no-receipt')).toBeNull()
    expect(within(valve).queryByRole('button', { name: 'Attach receipt' })).toBeNull()
  })

  it('opens the dialog for THAT purchase, named by its item, quantity and price', () => {
    show()
    fireEvent.click(within(row('Circular Light')).getByRole('button', { name: 'Attach receipt' }))
    expect(screen.getByTestId('attach-for')).toHaveTextContent('p1')
    expect(screen.getByTestId('attach-label')).toHaveTextContent('Circular Light: 4 @ 12.5 USD')
  })

  it('gives the dialog every purchase of the requisition, named by its item and vendor, so their photos can be reused', () => {
    show()
    fireEvent.click(within(row('Circular Light')).getByRole('button', { name: 'Attach receipt' }))
    expect(screen.getByTestId('attach-others')).toHaveTextContent(
      'p1=Circular Light · Al Noor Hardware|p2=Valve · Al Noor Hardware|p3=Elbow · Dar Steel',
    )
  })

  it('closes the dialog, and reads the requisition again once a receipt was attached', () => {
    show()
    fireEvent.click(within(row('Circular Light')).getByRole('button', { name: 'Attach receipt' }))
    fireEvent.click(screen.getByRole('button', { name: 'dialog-attached' }))
    expect(onChanged).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'dialog-close' }))
    expect(screen.queryByTestId('attach-dialog')).toBeNull()
  })

  it('offers the button for each purchase without a photo, each opening its own', () => {
    show()
    fireEvent.click(within(row('Elbow')).getByRole('button', { name: 'Attach receipt' }))
    expect(screen.getByTestId('attach-for')).toHaveTextContent('p3')
  })

  it('does not offer it to someone who may not act on the review, but still says the receipt is missing', () => {
    show(requisition({ callerCanEdit: false }))
    expect(within(row('Circular Light')).getByTestId('review-no-receipt')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Attach receipt' })).toBeNull()
  })

  it('does not offer it once the review waits for approval', () => {
    show(requisition({ status: 'review_approval' }))
    expect(screen.queryByRole('button', { name: 'Attach receipt' })).toBeNull()
  })
})

describe('in a review reopened for a purchase order Finance sent back', () => {
  it("offers it only for purchases of the returned order's vendor", () => {
    show(requisition({ reopenedVendors: ['v-a'] }))
    expect(
      within(row('Circular Light')).getByRole('button', { name: 'Attach receipt' }),
    ).toBeInTheDocument()
    // vendor B's order was not sent back: its missing receipt is said, and nothing is offered
    expect(within(row('Elbow')).getByTestId('review-no-receipt')).toBeInTheDocument()
    expect(within(row('Elbow')).queryByRole('button', { name: 'Attach receipt' })).toBeNull()
  })
})

describe('on a phone', () => {
  it("has the button in the line's sheet, full width, for the purchase without a photo", () => {
    setWidth(390)
    show()
    const card = screen
      .getAllByTestId('review-line-card')
      .find((c) => c.textContent.includes('Circular Light'))
    if (!card) throw new Error('no card')
    fireEvent.click(card)
    const sheet = screen.getByTestId('review-purchase-sheet')
    expect(within(sheet).getByTestId('review-no-receipt')).toHaveTextContent('No receipt')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Attach receipt' }))
    expect(screen.getByTestId('attach-for')).toHaveTextContent('p1')
  })

  it('has none in the sheet of a purchase that has its photo', () => {
    setWidth(390)
    show()
    const card = screen
      .getAllByTestId('review-line-card')
      .find((c) => c.textContent.includes('Valve'))
    if (!card) throw new Error('no card')
    fireEvent.click(card)
    expect(screen.queryByRole('button', { name: 'Attach receipt' })).toBeNull()
  })
})

describe('in Arabic', () => {
  it('reads in Arabic with no raw key', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    show()
    expect(document.body.textContent).not.toMatch(/req\.review\./)
    expect(document.body.textContent).toContain('إرفاق إيصال')
  })
})

// Puts a purchase into line `i` of the fixture (the lines and their purchases are optional in the type).
const putPurchase = (r: ReviewRequisition, i: number, p: ReturnType<typeof purchase>) => {
  const line = r.lines.at(i)
  if (!line?.purchases) throw new Error(`no line ${i}`)
  line.purchases = [p]
}

// A purchase that HAS a receipt can have it replaced (playbook #141): the same people, the same stage, and the screen says what changed.
describe('changing the receipt of a purchase that has one', () => {
  it('offers Change receipt on a purchase that has its photo, and not on one that has none (that one gets Attach)', () => {
    show()
    const valve = row('Valve')
    expect(within(valve).getByRole('button', { name: 'Change receipt' })).toBeInTheDocument()
    expect(within(valve).queryByRole('button', { name: 'Attach receipt' })).toBeNull()
    const circular = row('Circular Light')
    expect(within(circular).queryByRole('button', { name: 'Change receipt' })).toBeNull()
    expect(within(circular).getByRole('button', { name: 'Attach receipt' })).toBeInTheDocument()
  })

  it('opens the dialog for THAT purchase in its replacing form', () => {
    show()
    fireEvent.click(within(row('Valve')).getByRole('button', { name: 'Change receipt' }))
    expect(screen.getByTestId('attach-for')).toHaveTextContent('p2')
    expect(screen.getByTestId('attach-label')).toHaveTextContent('Valve: 4 @ 12.5 USD')
    expect(screen.getByTestId('attach-mode')).toHaveTextContent('replace')
  })

  it('opens the attaching form for a purchase without a photo (the two are not mixed up)', () => {
    show()
    fireEvent.click(within(row('Circular Light')).getByRole('button', { name: 'Attach receipt' }))
    expect(screen.getByTestId('attach-mode')).toHaveTextContent('attach')
  })

  it('reads the requisition again once the receipt was changed', () => {
    show()
    fireEvent.click(within(row('Valve')).getByRole('button', { name: 'Change receipt' }))
    fireEvent.click(screen.getByRole('button', { name: 'dialog-attached' }))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('does not offer it to someone who may not act on the review, nor once the review waits for approval', () => {
    show(requisition({ callerCanEdit: false }))
    expect(screen.queryByRole('button', { name: 'Change receipt' })).toBeNull()
    document.body.innerHTML = ''
    show(requisition({ status: 'review_approval' }))
    expect(screen.queryByRole('button', { name: 'Change receipt' })).toBeNull()
  })

  it("in a reopened review offers it only on the returned order's vendor", () => {
    const r = requisition({ reopenedVendors: ['v-a'] })
    putPurchase(r, 2, purchase({ id: 'p3', vendor_id: 'v-b', vendor_name: 'Dar Steel' }))
    show(r)
    expect(within(row('Valve')).getByRole('button', { name: 'Change receipt' })).toBeInTheDocument()
    expect(within(row('Elbow')).queryByRole('button', { name: 'Change receipt' })).toBeNull()
  })

  it('marks a line whose receipt was replaced as Changed, and the details say what the receipt was', () => {
    const r = requisition()
    putPurchase(
      r,
      1,
      purchase({
        id: 'p2',
        review_receipt_changed_at: '2026-11-29T10:00:00Z',
        review_receipt_was: 'old-bill.jpg',
      }),
    )
    show(r)
    expect(within(row('Valve')).getByText('Changed')).toBeInTheDocument()
    // a line nothing happened to carries no such chip
    expect(within(row('Circular Light')).queryByText('Changed')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show details for Valve' }))
    expect(screen.getByTestId('review-receipt-was')).toHaveTextContent('Receipt: was old-bill.jpg')
  })

  it('says it when the old file name is not known', () => {
    const r = requisition()
    putPurchase(
      r,
      1,
      purchase({
        id: 'p2',
        review_receipt_changed_at: '2026-11-29T10:00:00Z',
        review_receipt_was: null,
      }),
    )
    show(r)
    fireEvent.click(screen.getByRole('button', { name: 'Show details for Valve' }))
    expect(screen.getByTestId('review-receipt-was')).toHaveTextContent('Receipt: was —')
  })

  it('has the button in the sheet of a purchase that has its photo, on a phone', () => {
    setWidth(390)
    show()
    const card = screen
      .getAllByTestId('review-line-card')
      .find((c) => c.textContent.includes('Valve'))
    if (!card) throw new Error('no card')
    fireEvent.click(card)
    const sheet = screen.getByTestId('review-purchase-sheet')
    fireEvent.click(within(sheet).getByRole('button', { name: 'Change receipt' }))
    expect(screen.getByTestId('attach-for')).toHaveTextContent('p2')
    expect(screen.getByTestId('attach-mode')).toHaveTextContent('replace')
  })

  it('reads in Arabic with no raw key', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    show()
    expect(document.body.textContent).not.toMatch(/req.review./)
    expect(document.body.textContent).toContain('تغيير الإيصال')
  })
})
