// The Activity tab of an invoice (playbook #199): every kind of entry is a sentence in the viewer's language with its details under
// it. Renders the real component with Apollo's answer fixed; the gateway's answer shape (kind + plain data) is pinned by the
// gateway test.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider, useTheme } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { InvoiceActivity } from '../InvoiceActivity'

const h = vi.hoisted(() => ({
  result: { data: undefined as unknown, loading: false, error: undefined as unknown },
  asked: [] as { variables?: unknown; skip?: boolean }[],
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (_doc: unknown, options?: { variables?: unknown; skip?: boolean }) => {
      h.asked.push({ variables: options?.variables, skip: options?.skip })
      return h.result
    },
  }
})

let themeSeen: ReturnType<typeof useTheme>['theme'] | null = null
function Probe() {
  themeSeen = useTheme().theme
  return null
}
const theme = () => {
  if (!themeSeen) throw new Error('theme not read')
  return themeSeen
}

let n = 0
interface Seed {
  kind: string
  data?: unknown
  at?: string
  user?: string | null
  rawData?: string
}
function show(entries: Seed[], language = 'en') {
  h.result.data = {
    invoiceActivity: entries.map((e) => ({
      __typename: 'InvoiceActivityEntry',
      id: `e${++n}`,
      kind: e.kind,
      at: e.at ?? '2026-12-20T05:52:33.000000Z',
      userName: e.user === undefined ? 'Bashar Kiryo' : e.user,
      data: e.rawData ?? JSON.stringify(e.data ?? {}),
    })),
  }
  return i18n.changeLanguage(language).then(() =>
    render(
      <ThemeProvider>
        <Probe />
        <InvoiceActivity invoiceId="inv-1" />
      </ThemeProvider>,
    ),
  )
}
const item = (kind: string) => {
  const li = document.querySelector(`li[data-kind="${kind}"]`)
  if (!li) throw new Error(`no entry of kind ${kind}`)
  return li as HTMLElement
}

beforeEach(() => {
  h.result.data = undefined
  h.result.loading = false
  h.result.error = undefined
  h.asked.length = 0
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('InvoiceActivity: the sentences', () => {
  it('asks for this invoice, and reads nothing without an id', async () => {
    await show([{ kind: 'approved' }])
    expect(h.asked.at(-1)?.variables).toEqual({ invoiceId: 'inv-1' })
    expect(h.asked.at(-1)?.skip).toBe(false)
  })
  it('words the status moves, never the database word "Update"', async () => {
    await show([
      { kind: 'submitted' },
      { kind: 'approved' },
      { kind: 'issued' },
      { kind: 'cancelled' },
    ])
    for (const w of ['Submitted for review', 'Approved', 'Issued to the client', 'Cancelled'])
      expect(screen.getByText(w)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/Update|status:/)
  })
  it('created: plain, and as a retention invoice naming the invoices it bills', async () => {
    await show([
      {
        kind: 'created',
        data: {
          invoiceNumber: 'INV-0002',
          retentionInvoice: true,
          sourceNumbers: ['INV-0001', 'INV-0003'],
        },
      },
      {
        kind: 'created',
        data: { invoiceNumber: 'INV-0001', retentionInvoice: false, sourceNumbers: [] },
      },
    ])
    expect(screen.getByText('Retention invoice created')).toBeInTheDocument()
    expect(screen.getByText('Bills the retention held on: INV-0001, INV-0003')).toBeInTheDocument()
    expect(screen.getByText('Invoice created')).toBeInTheDocument()
    expect(screen.getAllByText(/Bills the retention/)).toHaveLength(1)
  })
  it('a void keeps its reason as written, line breaks and all', async () => {
    await show([{ kind: 'voided', data: { reason: 'Duplicate of INV-9\nraised twice' } }])
    expect(screen.getByText('Voided')).toBeInTheDocument()
    const reason = screen.getByText(/Duplicate of INV-9/)
    expect(reason.textContent).toBe('Duplicate of INV-9\nraised twice')
    expect(reason).toHaveStyle({ whiteSpace: 'pre-wrap' })
  })
  it('a rejection shows the reason and how many things were flagged, and says nothing about flags when none were', async () => {
    await show([
      {
        kind: 'rejected',
        data: { reason: '• Line 2: wrong qty', linesFlagged: 2, headerFieldsFlagged: 1 },
      },
      {
        kind: 'rejected',
        data: { reason: 'Please redo', linesFlagged: 0, headerFieldsFlagged: 0 },
      },
    ])
    expect(screen.getByText('Flagged: 2 lines, 1 header fields')).toBeInTheDocument()
    expect(screen.getAllByText(/Flagged:/)).toHaveLength(1)
    expect(screen.getByText('• Line 2: wrong qty')).toBeInTheDocument()
    expect(screen.getByText('Please redo')).toBeInTheDocument()
    expect(screen.getAllByText('Sent back from review')).toHaveLength(2)
  })
  it('an approval note is shown under the approval', async () => {
    await show([{ kind: 'approved', data: { note: 'Checked against the BOQ' } }])
    expect(screen.getByText('Note: Checked against the BOQ')).toBeInTheDocument()
  })
})

describe('InvoiceActivity: what an edit changed', () => {
  const edit = {
    currencyCode: 'USD',
    fields: {
      due_date: { from: '2026-12-01', to: '2026-12-31' },
      retention_pct: { from: '0.1', to: '0.05' },
      bill_to_address: { from: 'Old address', to: null },
      currency_code: { from: null, to: 'EUR' },
    },
    totals: { gross_total: { from: '200', to: '320.5' }, net_payable: { from: '180', to: '300' } },
    lines: {
      added: [{ description: 'Gasket', qty: '2', unitCost: '10', unit: 'Ea' }],
      removed: [{ description: 'Valves', qty: '2', unitCost: '50', unit: null }],
      changed: [
        {
          description: 'Pipes',
          from: { description: 'Pipes', qty: '1', unitCost: '100', unit: null },
          to: { description: 'Pipes', qty: '3', unitCost: '100', unit: 'M' },
        },
      ],
      more: { added: 4, removed: 0, changed: 1 },
    },
  }
  it('one line per change, with both values', async () => {
    await show([{ kind: 'edited', data: edit }])
    const li = within(item('edited'))
    expect(li.getByText('Invoice edited')).toBeInTheDocument()
    expect(li.getByText('Due date: 2026-12-01 → 2026-12-31')).toBeInTheDocument()
    expect(li.getByText('Bill To: Old address → (empty)')).toBeInTheDocument()
    expect(li.getByText('Currency: (empty) → EUR')).toBeInTheDocument()
    expect(li.getByText('Added: Gasket (2 × 10)')).toBeInTheDocument()
    expect(li.getByText('Removed: Valves')).toBeInTheDocument()
    expect(li.getByText('Changed: Pipes (quantity 1 → 3; unit (empty) → M)')).toBeInTheDocument()
    expect(li.getByText('4 more added')).toBeInTheDocument()
    expect(li.getByText('1 more changed')).toBeInTheDocument()
    expect(li.queryByText(/more removed/)).not.toBeInTheDocument()
  })
  it('the retention is read as a percentage, and the totals carry the invoice currency', async () => {
    await show([{ kind: 'edited', data: edit }])
    const li = within(item('edited'))
    expect(li.getByText('Retention: 10% → 5%')).toBeInTheDocument()
    expect(li.getByText('Gross total: 200.00 USD → 320.50 USD')).toBeInTheDocument()
    expect(li.getByText('Net payable: 180.00 USD → 300.00 USD')).toBeInTheDocument()
  })
  it('a changed description is named as such', async () => {
    await show([
      {
        kind: 'edited',
        data: {
          currencyCode: 'USD',
          fields: {},
          totals: {},
          lines: {
            added: [],
            removed: [],
            changed: [
              {
                description: 'New name',
                from: { description: 'Old name', qty: '1', unitCost: '5', unit: null },
                to: { description: 'New name', qty: '1', unitCost: '5', unit: null },
              },
            ],
            more: {},
          },
        },
      },
    ])
    expect(
      screen.getByText('Changed: New name (description Old name → New name)'),
    ).toBeInTheDocument()
  })
  it('a very long address is cut in the list', async () => {
    await show([
      {
        kind: 'edited',
        data: {
          currencyCode: 'USD',
          fields: { bill_to_address: { from: 'x'.repeat(300), to: 'short' } },
          totals: {},
          lines: {},
        },
      },
    ])
    const text = screen.getByText(/^Bill To:/).textContent
    expect(text.length).toBeLessThan(160)
    expect(text).toContain('...')
  })
})

describe('InvoiceActivity: payments, bank account, payment type, files, flags', () => {
  it('a payment: the amount in the title, the details under it, and notes as written', async () => {
    await show([
      {
        kind: 'payment',
        data: {
          amount: '250.5000',
          currencyCode: 'USD',
          paymentDate: '2026-12-02',
          method: 'wire',
          reference: 'TT-77',
          notes: 'Second instalment',
        },
      },
      {
        kind: 'payment',
        data: {
          amount: '100',
          currencyCode: 'IQD',
          paymentDate: null,
          method: null,
          reference: null,
          notes: null,
        },
      },
    ])
    expect(screen.getByText('Payment recorded: 250.50 USD')).toBeInTheDocument()
    expect(
      screen.getByText('Paid on 2026-12-02 · Method: wire · Reference: TT-77'),
    ).toBeInTheDocument()
    expect(screen.getByText('Second instalment')).toBeInTheDocument()
    expect(screen.getByText('Payment recorded: 100.00 IQD')).toBeInTheDocument()
    expect(screen.queryByText(/Method: null|Reference: null/)).not.toBeInTheDocument()
  })
  it('the bank account: chosen, changed, removed, and a data correction', async () => {
    await show([
      { kind: 'bank_account', data: { from: null, to: 'Rafidain - Main' } },
      { kind: 'bank_account', data: { from: 'Rafidain - Main', to: 'TBI - USD' } },
      { kind: 'bank_account', data: { from: 'TBI - USD', to: null } },
      {
        kind: 'bank_account',
        data: { from: null, to: null, correction: true, reason: 'Missing on a paid invoice' },
      },
    ])
    expect(screen.getByText('Bank account chosen')).toBeInTheDocument()
    expect(screen.getByText('Bank account changed')).toBeInTheDocument()
    expect(screen.getByText('Bank account removed')).toBeInTheDocument()
    expect(screen.getByText('Bank account set by a data correction')).toBeInTheDocument()
    expect(screen.getByText('(none) → Rafidain - Main')).toBeInTheDocument()
    expect(screen.getByText('Rafidain - Main → TBI - USD')).toBeInTheDocument()
    expect(screen.getByText('TBI - USD → (none)')).toBeInTheDocument()
    expect(screen.getByText('Missing on a paid invoice')).toBeInTheDocument()
  })
  it('the payment type is shown by name', async () => {
    await show([{ kind: 'payment_type', data: { from: 'wire_transfer', to: 'cash' } }])
    expect(screen.getByText('Payment type changed')).toBeInTheDocument()
    expect(screen.getByText('Wire transfer → Cash')).toBeInTheDocument()
  })
  it('the print attachment, the retention billed elsewhere and a confirmed fix', async () => {
    await show([
      { kind: 'attachment_set' },
      { kind: 'attachment_removed' },
      {
        kind: 'retention_billed',
        data: { invoiceNumber: 'INV-0007', amount: '500', currencyCode: 'USD' },
      },
      { kind: 'flag_confirmed', data: { target: 'line', lineNumber: 2, description: 'Valves' } },
      { kind: 'flag_confirmed', data: { target: 'header', field: 'due_date' } },
    ])
    expect(screen.getByText('Print attachment added')).toBeInTheDocument()
    expect(screen.getByText('Print attachment removed')).toBeInTheDocument()
    expect(screen.getByText('Retention billed on INV-0007')).toBeInTheDocument()
    expect(screen.getByText('Retention billed: 500.00 USD')).toBeInTheDocument()
    expect(screen.getAllByText('Fix confirmed')).toHaveLength(2)
    expect(screen.getByText('Line 2: Valves')).toBeInTheDocument()
    expect(screen.getByText('Header field: Due date')).toBeInTheDocument()
  })
})

describe('InvoiceActivity: when, who, colour', () => {
  it('shows the time in Baghdad time with AM / PM, and the person', async () => {
    await show([{ kind: 'issued', at: '2026-12-20T05:52:33.000000Z', user: 'Bashar Kiryo' }])
    const li = within(item('issued'))
    expect(li.getByText('2026-12-20 8:52 AM')).toBeInTheDocument()
    expect(li.getByText(/Bashar Kiryo/)).toBeInTheDocument()
    expect(li.getByText('2026-12-20 8:52 AM').getAttribute('datetime')).toBe(
      '2026-12-20T05:52:33.000Z',
    )
  })
  it('after 9 PM UTC the Baghdad day is the next one', async () => {
    await show([{ kind: 'approved', at: '2026-12-19T22:30:00.000000Z' }])
    expect(screen.getByText('2026-12-20 1:30 AM')).toBeInTheDocument()
  })
  it('an entry with no person shows no separator', async () => {
    await show([{ kind: 'approved', user: null }])
    const time = item('approved').querySelector('time')
    if (!time?.parentElement) throw new Error('no time element')
    const meta = time.parentElement
    expect(meta.textContent).toBe('2026-12-20 8:52 AM')
  })
  it('the dot is red for a refusal or a removal, green for a step forward or money, amber for a change', async () => {
    await show([
      { kind: 'rejected' },
      { kind: 'approved' },
      { kind: 'edited', data: {} },
      { kind: 'created' },
    ])
    const dotOf = (k: string) => {
      const dot = item(k).querySelector<HTMLElement>('span[aria-hidden="true"]')
      if (!dot) throw new Error('no dot')
      return dot.style.background
    }
    // jsdom reads a hex colour back as rgb(...): put the expected token through the same normalisation
    const norm = (c: string) => {
      const probe = document.createElement('i')
      probe.style.background = c
      return probe.style.background
    }
    const t = theme()
    expect(dotOf('rejected')).toBe(norm(t.danger))
    expect(dotOf('approved')).toBe(norm(t.success))
    expect(dotOf('edited')).toBe(norm(t.warning))
    expect(dotOf('created')).toBe(norm(t.accent))
  })
})

describe('InvoiceActivity: loading, failing, empty and odd data', () => {
  it('shows a placeholder while loading with nothing yet', () => {
    h.result.loading = true
    h.result.data = undefined
    const { container } = render(
      <ThemeProvider>
        <InvoiceActivity invoiceId="inv-1" />
      </ThemeProvider>,
    )
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })
  it('says out loud when the history could not be loaded, never "no activity"', () => {
    h.result.error = new Error('network')
    h.result.data = undefined
    render(
      <ThemeProvider>
        <InvoiceActivity invoiceId="inv-1" />
      </ThemeProvider>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load the activity/i)
    expect(screen.queryByText(/No activity yet/)).not.toBeInTheDocument()
  })
  it('an invoice with no history says so', async () => {
    await show([])
    expect(screen.getByText(/No activity yet/)).toBeInTheDocument()
  })
  it('a kind it does not know, and data it cannot read, still show a line and do not break the rest', async () => {
    await show([
      { kind: 'something_new', data: { action: 'SOMETHING_NEW' } },
      { kind: 'edited', rawData: 'not json {' },
      { kind: 'approved' },
    ])
    expect(screen.getByText('Update (something new)')).toBeInTheDocument()
    expect(screen.getByText('Invoice edited')).toBeInTheDocument()
    expect(screen.getByText('Approved')).toBeInTheDocument()
  })
  it('no raw translation key is ever printed', async () => {
    await show([
      { kind: 'created', data: { retentionInvoice: true, sourceNumbers: ['A'] } },
      {
        kind: 'edited',
        data: {
          currencyCode: 'USD',
          fields: { due_date: { from: 'a', to: 'b' } },
          totals: { gross_total: { from: '1', to: '2' } },
          lines: { more: { added: 1 } },
        },
      },
      { kind: 'payment_type', data: { from: 'cash', to: 'wire_transfer' } },
      { kind: 'flag_confirmed', data: { target: 'header', field: 'job' } },
    ])
    expect(document.body.textContent).not.toMatch(/proj\.invActivity\./)
  })
})

describe('InvoiceActivity: Arabic', () => {
  it('speaks Arabic, mirrors the arrow and keeps the amounts and numbers readable', async () => {
    await show(
      [
        { kind: 'approved' },
        {
          kind: 'payment',
          data: { amount: '250.5', currencyCode: 'USD', paymentDate: '2026-12-02' },
        },
        {
          kind: 'edited',
          data: {
            currencyCode: 'USD',
            fields: { due_date: { from: '2026-12-01', to: '2026-12-31' } },
            totals: {},
            lines: {},
          },
        },
        { kind: 'created', data: { retentionInvoice: true, sourceNumbers: ['INV-0001'] } },
      ],
      'ar',
    )
    expect(screen.getByText('تمت الموافقة')).toBeInTheDocument()
    expect(screen.getByText('تم تسجيل دفعة: 250.50 USD')).toBeInTheDocument()
    expect(screen.getByText('تاريخ الاستحقاق: 2026-12-01 ← 2026-12-31')).toBeInTheDocument()
    expect(screen.getByText('تم إنشاء فاتورة المبالغ المحتجزة')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/proj\.invActivity\./)
  })
})
