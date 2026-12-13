// The invoice card on a factory job (playbook #171, slice 4): factory finance sets the markup and issues it, the requester's
// finance accepts or rejects it. The server decides who may (caller_can_edit, caller_can_decide) and does the money; the page only
// follows. Rendered for real with Apollo mocked per operation.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MockedProvider, type MockedResponse } from '@apollo/client/testing'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import {
  ACCEPT_FACTORY_JOB_INVOICE_MUTATION,
  ISSUE_FACTORY_JOB_INVOICE_MUTATION,
  REJECT_FACTORY_JOB_INVOICE_MUTATION,
  SET_FACTORY_JOB_INVOICE_MARKUP_MUTATION,
  SET_FACTORY_JOB_INVOICE_TOTALS_MUTATION,
  type FactoryJobInvoiceData,
} from '../../../../graphql/factoryJobs'
import { FactoryJobInvoiceCard, markupProblem } from '../FactoryJobInvoiceCard'
import en from '../../../../i18n/locales/en.json'
import ar from '../../../../i18n/locales/ar.json'

const toasts = vi.hoisted(() => ({ addToast: vi.fn() }))
vi.mock('../../../../store/toastStore', () => ({
  useToastStore: (sel: (s: typeof toasts) => unknown) => sel(toasts),
}))

const invoice = (over: Partial<FactoryJobInvoiceData> = {}): FactoryJobInvoiceData => ({
  id: 'i1',
  invoice_number: 'FJI-2026-0001',
  status: 'draft',
  job_id: 'j1',
  job_number: 'FJ-2026-0001',
  markup_pct: null,
  markup_mode: 'percent',
  markup_set: false,
  rejected_reason: null,
  rejected_at: null,
  issued_at: null,
  accepted_at: null,
  caller_can_edit: true,
  caller_can_decide: false,
  lines: [
    {
      id: 'l1',
      kind: 'stock',
      description: 'Steel plate',
      uom: 'pc',
      qty: '2',
      unit_cost: '5',
      cost_amount: '10',
      currency_code: 'USD',
    },
    {
      id: 'l2',
      kind: 'purchase',
      description: 'Special paint',
      uom: 'l',
      qty: '3',
      unit_cost: '50',
      cost_amount: '149.99',
      currency_code: 'USD',
    },
    {
      id: 'l3',
      kind: 'purchase',
      description: 'Customer product',
      uom: 'pc',
      qty: '1',
      unit_cost: '1000',
      cost_amount: '1000',
      currency_code: 'IQD',
    },
  ],
  totals: [
    {
      currency_code: 'IQD',
      cost: '1000',
      markup: '0',
      total: '1000',
      markup_pct: null,
      set_total: null,
    },
    {
      currency_code: 'USD',
      cost: '159.99',
      markup: '0',
      total: '159.99',
      markup_pct: null,
      set_total: null,
    },
  ],
  transactions: [],
  ...over,
})

function renderCard(inv: FactoryJobInvoiceData, mocks: MockedResponse[] = [], onChanged = vi.fn()) {
  render(
    <MockedProvider mocks={mocks} addTypename={false}>
      <MemoryRouter>
        <ThemeProvider>
          <FactoryJobInvoiceCard invoice={inv} onChanged={onChanged} />
        </ThemeProvider>
      </MemoryRouter>
    </MockedProvider>,
  )
  return onChanged
}
const must = <T,>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('expected a value')
  return v
}
const markupBox = () =>
  must(screen.getByText('Markup (%) on the whole invoice').closest('div')?.querySelector('input'))

afterEach(() => {
  toasts.addToast.mockReset()
})

describe('the markup rule', () => {
  it('accepts 0 to 100 with at most four decimals, like the server', () => {
    for (const ok of ['0', '5', '10.5', '100', '99.9999', '0.0001'])
      expect(markupProblem(ok)).toBe(false)
    for (const bad of ['', 'abc', '-1', '100.1', '10.12345', '1e2', '101', ' '])
      expect(markupProblem(bad)).toBe(true)
  })

  it('has every key the card uses, in English and Arabic', () => {
    const enG = (en as unknown as { factoryJob: Record<string, string> }).factoryJob
    const arG = (ar as unknown as { factoryJob: Record<string, string> }).factoryJob
    expect(Object.keys(arG).sort()).toEqual(Object.keys(enG).sort())
    for (const k of [
      'invoiceTitle',
      'invoiceStatus_draft',
      'invoiceStatus_issued',
      'invoiceStatus_accepted',
      'kind_stock',
      'kind_purchase',
      'markupSave',
      'invoiceIssue',
      'invoiceAccept',
      'invoiceReject',
      'toastMarkup',
      'toastIssued',
      'toastAccepted',
      'toastRejected',
    ])
      expect(enG[k]).toBeTruthy()
  })
})

describe('what is shown', () => {
  it('lists every line with its own currency and the totals per currency, never added across', () => {
    renderCard(invoice())
    expect(screen.getByText('Steel plate')).toBeInTheDocument()
    expect(screen.getByText('149.99 USD')).toBeInTheDocument()
    expect(screen.getAllByText('1000 IQD').length).toBe(2)
    expect(screen.getAllByText('Stock').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Purchase').length).toBeGreaterThan(0)
    expect(screen.getByText('Totals by currency')).toBeInTheDocument()
    expect(screen.getAllByText('159.99').length).toBe(2)
  })

  it('shows factory finance a markup box and a disabled Issue until a markup is saved', () => {
    renderCard(invoice())
    expect(screen.getByText('Draft')).toBeInTheDocument()
    expect(markupBox()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save markup' })).toBeDisabled()
  })

  it('shows the requester only the markup as text and the two decisions on an issued invoice', () => {
    renderCard(
      invoice({
        status: 'issued',
        markup_pct: '10.0000',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: true,
      }),
    )
    expect(
      screen.queryByText('Markup (%) on the whole invoice')?.closest('div')?.querySelector('input'),
    ).toBeFalsy()
    expect(screen.getByText(/Markup \(%\) on the whole invoice: 10%/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept the invoice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject it' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Issue to the requester' })).not.toBeInTheDocument()
  })

  it('shows a waiting note to someone who cannot decide an issued invoice, and no buttons', () => {
    renderCard(
      invoice({
        status: 'issued',
        markup_pct: '10',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: false,
      }),
    )
    expect(
      screen.getByText('Waiting for the requester to accept or reject it.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept the invoice' })).not.toBeInTheDocument()
  })

  it('shows the reason a rejected draft came back with', () => {
    renderCard(
      invoice({
        rejected_reason: 'The paint was not part of the order',
        markup_pct: '5',
        markup_set: true,
      }),
    )
    expect(
      screen.getByText('The requester rejected it: The paint was not part of the order'),
    ).toBeInTheDocument()
  })

  it('links the inter-company transactions of an accepted invoice', () => {
    renderCard(
      invoice({
        status: 'accepted',
        markup_pct: '10',
        markup_set: true,
        caller_can_edit: false,
        transactions: [
          {
            id: 't1',
            reference: 'FJI-2026-0001-USD',
            currency_code: 'USD',
            amount: '175.989',
            status: 'pending',
          },
        ],
      }),
    )
    expect(must(screen.getByText('FJI-2026-0001-USD').closest('a')).getAttribute('href')).toBe(
      '/interco/transactions/t1',
    )
    expect(screen.getByText(/175.989 USD/)).toBeInTheDocument()
  })
})

describe('what can be done', () => {
  it('saves a markup after checking it, and enables Issue once it is saved', async () => {
    const saved = vi.fn(() => ({
      data: { setFactoryJobInvoiceMarkup: { id: 'i1', status: 'draft' } },
    }))
    const onChanged = renderCard(invoice(), [
      {
        request: {
          query: SET_FACTORY_JOB_INVOICE_MARKUP_MUTATION,
          variables: { id: 'i1', markupPct: '12.5' },
        },
        result: saved,
      },
    ])
    fireEvent.change(markupBox(), { target: { value: '120' } })
    expect(screen.getByText('Enter a percentage from 0 to 100')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save markup' })).toBeDisabled()
    fireEvent.change(markupBox(), { target: { value: '12.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save markup' }))
    await waitFor(() => {
      expect(saved).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled()
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Markup saved' }),
    )
  })

  it('treats a saved percentage the server sends as 10.0000 as saved: no preview, and Issue is available at once', () => {
    renderCard(invoice({ markup_pct: '15.0000', markup_set: true }))
    expect(markupBox().value).toBe('15')
    expect(screen.queryByText('Preview, not saved yet')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Save markup' })).toBeDisabled()
  })

  it('issues only after a confirmation, and not while the typed markup differs from the saved one', async () => {
    const issued = vi.fn(() => ({
      data: { issueFactoryJobInvoice: { id: 'i1', status: 'issued' } },
    }))
    const onChanged = renderCard(invoice({ markup_pct: '10.0000', markup_set: true }), [
      {
        request: { query: ISSUE_FACTORY_JOB_INVOICE_MUTATION, variables: { id: 'i1' } },
        result: issued,
      },
    ])
    fireEvent.change(markupBox(), { target: { value: '11' } })
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeDisabled()
    fireEvent.change(markupBox(), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Issue to the requester' }))
    expect(issued).not.toHaveBeenCalled()
    expect(await screen.findByText('Issue this invoice?')).toBeInTheDocument()
    fireEvent.click(must(screen.getAllByRole('button', { name: 'Issue to the requester' }).at(-1)))
    await waitFor(() => {
      expect(issued).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled()
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invoice issued' }),
    )
  })

  it('accepts after a confirmation', async () => {
    const accepted = vi.fn(() => ({
      data: { acceptFactoryJobInvoice: { id: 'i1', status: 'accepted' } },
    }))
    renderCard(
      invoice({
        status: 'issued',
        markup_pct: '10',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: true,
      }),
      [
        {
          request: { query: ACCEPT_FACTORY_JOB_INVOICE_MUTATION, variables: { id: 'i1' } },
          result: accepted,
        },
      ],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Accept the invoice' }))
    expect(accepted).not.toHaveBeenCalled()
    expect(await screen.findByText('Accept this invoice?')).toBeInTheDocument()
    fireEvent.click(must(screen.getAllByRole('button', { name: 'Accept the invoice' }).at(-1)))
    await waitFor(() => {
      expect(accepted).toHaveBeenCalledTimes(1)
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invoice accepted' }),
    )
  })

  it('rejects only with a reason, sent trimmed', async () => {
    const rejected = vi.fn(() => ({
      data: { rejectFactoryJobInvoice: { id: 'i1', status: 'draft' } },
    }))
    renderCard(
      invoice({
        status: 'issued',
        markup_pct: '10',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: true,
      }),
      [
        {
          request: {
            query: REJECT_FACTORY_JOB_INVOICE_MUTATION,
            variables: { id: 'i1', reason: 'Wrong paint' },
          },
          result: rejected,
        },
      ],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reject it' }))
    const confirm = await screen.findByRole('button', { name: 'Reject the invoice' })
    expect(confirm).toBeDisabled()
    const box = screen.getByPlaceholderText('For example: the paint was not part of the order')
    fireEvent.change(box, { target: { value: '   ' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(box, { target: { value: '  Wrong paint ' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => {
      expect(rejected).toHaveBeenCalledTimes(1)
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invoice rejected' }),
    )
  })

  it('shows the server message when a decision is refused', async () => {
    renderCard(
      invoice({
        status: 'issued',
        markup_pct: '10',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: true,
      }),
      [
        {
          request: { query: ACCEPT_FACTORY_JOB_INVOICE_MUTATION, variables: { id: 'i1' } },
          error: new Error('Only an issued invoice can be accepted'),
        },
      ],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Accept the invoice' }))
    fireEvent.click(
      must((await screen.findAllByRole('button', { name: 'Accept the invoice' })).at(-1)),
    )
    await waitFor(() => {
      expect(toasts.addToast).toHaveBeenCalled()
    })
    const first = toasts.addToast.mock.calls.at(0) as unknown[] | undefined
    const toast = first?.[0] as { type?: string; message?: string } | undefined
    expect(toast?.type).toBe('error')
    expect(toast?.message).toContain('Only an issued invoice')
  })
})

describe('the total after markup and the final-total option (playbook #175)', () => {
  const totalBox = (currency: string) =>
    must(
      screen
        .getByText(new RegExp(`^Final total in ${currency} \\(cost`))
        .closest('div')
        ?.querySelector('input'),
    )

  it('names the last column "Total after markup"', () => {
    renderCard(invoice({ markup_pct: '10', markup_set: true }))
    expect(screen.getByText('Total after markup')).toBeInTheDocument()
  })

  it('shows no preview for a saved markup, and no percentage beside a currency with no markup', () => {
    renderCard(
      invoice({
        markup_pct: '10',
        markup_set: true,
        totals: [
          {
            currency_code: 'IQD',
            cost: '1000',
            markup: '0',
            total: '1000',
            markup_pct: '0',
            set_total: null,
          },
          {
            currency_code: 'USD',
            cost: '100',
            markup: '10',
            total: '110',
            markup_pct: '10',
            set_total: null,
          },
        ],
      }),
    )
    // what is typed equals what is saved, so nothing is a preview
    expect(screen.queryByText('Preview, not saved yet')).not.toBeInTheDocument()
    expect(screen.getAllByText('10% on the cost').length).toBe(1)
    expect(screen.queryByText('0% on the cost')).not.toBeInTheDocument()
  })

  it('previews the total while a percentage is typed, marked as not saved, and shows the saved figures otherwise', () => {
    renderCard(invoice())
    expect(screen.queryByText('Preview, not saved yet')).not.toBeInTheDocument()
    fireEvent.change(markupBox(), { target: { value: '10' } })
    // 10 % of 1000 IQD and of 159.99 USD; the preview is flagged on both currencies
    expect(screen.getAllByText('Preview, not saved yet').length).toBe(2)
    expect(screen.getByText('1100')).toBeInTheDocument()
    expect(screen.getByText('175.989')).toBeInTheDocument()
    expect(screen.getAllByText('10% on the cost').length).toBe(2)
    // an invalid percentage previews nothing
    fireEvent.change(markupBox(), { target: { value: '120' } })
    expect(screen.queryByText('Preview, not saved yet')).not.toBeInTheDocument()
  })

  it('offers a final total per currency, and refuses one below its cost before anything is sent', () => {
    renderCard(invoice())
    fireEvent.click(screen.getByRole('button', { name: 'Final total' }))
    expect(screen.queryByText('Markup (%) on the whole invoice')).not.toBeInTheDocument()
    expect(screen.getByText('Final total in IQD (cost 1000)')).toBeInTheDocument()
    expect(screen.getByText('Final total in USD (cost 159.99)')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save totals' })
    expect(save).toBeDisabled()
    fireEvent.change(totalBox('IQD'), { target: { value: '1500' } })
    fireEvent.change(totalBox('USD'), { target: { value: '100' } })
    expect(screen.getByText('Cannot be below the cost of 159.99')).toBeInTheDocument()
    expect(save).toBeDisabled()
    // equal to the cost is allowed
    fireEvent.change(totalBox('USD'), { target: { value: '159.99' } })
    expect(save).toBeEnabled()
    // the typed total is the total shown, the markup its difference
    expect(screen.getByText('1500')).toBeInTheDocument()
    expect(screen.getAllByText('Preview, not saved yet').length).toBe(2)
  })

  it('sends one total per currency, in the order of the invoice, and reports it saved', async () => {
    const saved = vi.fn(() => ({
      data: { setFactoryJobInvoiceTotals: { id: 'i1', status: 'draft' } },
    }))
    const onChanged = renderCard(invoice(), [
      {
        request: {
          query: SET_FACTORY_JOB_INVOICE_TOTALS_MUTATION,
          variables: {
            id: 'i1',
            totals: [
              { currencyCode: 'IQD', total: '1500' },
              { currencyCode: 'USD', total: '200.5' },
            ],
          },
        },
        result: saved,
      },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Final total' }))
    fireEvent.change(totalBox('IQD'), { target: { value: '1500' } })
    fireEvent.change(totalBox('USD'), { target: { value: '200.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save totals' }))
    await waitFor(() => {
      expect(saved).toHaveBeenCalledTimes(1)
    })
    await waitFor(() => {
      expect(onChanged).toHaveBeenCalled()
    })
    expect(toasts.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Markup saved' }),
    )
  })

  it('starts in the mode the invoice already uses, filled with the saved totals, and holds Issue back until they are saved', () => {
    renderCard(
      invoice({
        markup_mode: 'total',
        markup_set: true,
        totals: [
          {
            currency_code: 'IQD',
            cost: '1000',
            markup: '500',
            total: '1500',
            markup_pct: '50',
            set_total: '1500',
          },
          {
            currency_code: 'USD',
            cost: '159.99',
            markup: '40.01',
            total: '200',
            markup_pct: '25.0078',
            set_total: '200',
          },
        ],
      }),
    )
    expect(totalBox('IQD').value).toBe('1500')
    expect(totalBox('USD').value).toBe('200')
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeEnabled()
    expect(screen.getByText('50% on the cost')).toBeInTheDocument()
    fireEvent.change(totalBox('USD'), { target: { value: '210' } })
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeDisabled()
    // switching to a percentage on an invoice set by totals is a change too, so Issue stays held back
    fireEvent.click(screen.getByRole('button', { name: 'Percentage' }))
    expect(screen.getByRole('button', { name: 'Issue to the requester' })).toBeDisabled()
  })

  it('tells the requester an invoice was set by final totals, and shows them what it comes to', () => {
    renderCard(
      invoice({
        status: 'issued',
        markup_mode: 'total',
        markup_set: true,
        caller_can_edit: false,
        caller_can_decide: true,
        totals: [
          {
            currency_code: 'IQD',
            cost: '1000',
            markup: '500',
            total: '1500',
            markup_pct: '50',
            set_total: '1500',
          },
        ],
      }),
    )
    expect(screen.getByText('Markup: final total set per currency')).toBeInTheDocument()
    expect(screen.queryByText('Preview, not saved yet')).not.toBeInTheDocument()
    expect(screen.getByText('1500')).toBeInTheDocument()
  })
})
