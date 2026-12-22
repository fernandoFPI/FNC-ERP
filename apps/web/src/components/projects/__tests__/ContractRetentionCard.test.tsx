// The retention of one contract (playbook #196): what is held, when it falls due, what was billed, and the button that bills it.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { CONTRACT_RETENTION_QUERY, CREATE_RETENTION_INVOICES } from '../../../graphql/projects'

interface Retention {
  contractId: string
  dueDays: number | null
  projectClosedOn: string | null
  dueDate: string | null
  isDue: boolean
  held: { currencyCode: string; amount: number; invoiceCount: number }[]
  billed: {
    id: string
    invoiceNumber: string
    status: string
    currencyCode: string
    amount: number
  }[]
}
const base: Retention = {
  contractId: 'c1',
  dueDays: 365,
  projectClosedOn: '2026-06-10',
  dueDate: '2027-06-10',
  isDue: false,
  held: [{ currencyCode: 'USD', amount: 1500, invoiceCount: 3 }],
  billed: [],
}

const h = vi.hoisted(() => ({
  state: { data: null as unknown, loading: false, error: undefined as unknown },
  refetch: vi.fn(),
  create: vi.fn(),
  creating: { v: false },
  toast: vi.fn(),
  queries: [] as unknown[],
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (doc: unknown, opts: unknown) => {
      h.queries.push([doc, opts])
      return { ...h.state, refetch: h.refetch }
    },
    useMutation: () => [h.create, { loading: h.creating.v }],
  }
})
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (sel: (s: { addToast: typeof h.toast }) => unknown) => sel({ addToast: h.toast }),
}))

import { ContractRetentionCard } from '../ContractRetentionCard'

function show(
  r: Partial<Retention> | null,
  props: { canIssue?: boolean; canOpenInvoices?: boolean } = {},
) {
  h.state = {
    data: r === null ? null : { contractRetention: { ...base, ...r } },
    loading: false,
    error: undefined,
  }
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <ContractRetentionCard
          contractId="c1"
          canIssue={props.canIssue ?? true}
          canOpenInvoices={props.canOpenInvoices ?? true}
        />
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const issueButton = () => screen.getByRole('button', { name: 'Issue retention invoice' })

beforeEach(() => {
  h.refetch.mockReset().mockResolvedValue({})
  h.create.mockReset()
  h.creating.v = false
  h.toast.mockReset()
  h.queries.length = 0
})

describe('what it shows', () => {
  it('asks for this contract by its id', () => {
    show({})
    expect(h.queries[0]).toEqual([
      CONTRACT_RETENTION_QUERY,
      expect.objectContaining({ variables: { contractId: 'c1' } }),
    ])
  })

  it('shows the amount held per currency and how many invoices hold it', () => {
    show({
      held: [
        { currencyCode: 'IQD', amount: 5000000, invoiceCount: 2 },
        { currencyCode: 'USD', amount: 1500, invoiceCount: 3 },
      ],
    })
    expect(screen.getByText('5,000,000.00 IQD')).toBeInTheDocument()
    expect(screen.getByText('1,500.00 USD')).toBeInTheDocument()
    expect(screen.getByText('On 5 issued invoices')).toBeInTheDocument()
  })

  it('says None when nothing is held', () => {
    show({ held: [] })
    expect(screen.getByText('None')).toBeInTheDocument()
  })

  it('shows the due date with "Not due yet" or "Due", and the day the project closed', () => {
    const { unmount } = show({ isDue: false })
    expect(screen.getByText('2027-06-10')).toBeInTheDocument()
    expect(screen.getByText('Not due yet')).toBeInTheDocument()
    expect(screen.getByText('Project closed on 2026-06-10')).toBeInTheDocument()
    unmount()
    show({ isDue: true, dueDate: '2026-07-10' })
    expect(screen.getByText('Due')).toBeInTheDocument()
    expect(screen.queryByText('Not due yet')).not.toBeInTheDocument()
  })

  it('before the project closes it says when it will fall due; with no days it says none is set', () => {
    const { unmount } = show({ dueDate: null, projectClosedOn: null, dueDays: 90 })
    expect(screen.getByText('90 days after the project closes')).toBeInTheDocument()
    expect(screen.getByText('The project is not closed yet')).toBeInTheDocument()
    unmount()
    show({ dueDate: null, projectClosedOn: null, dueDays: null })
    expect(screen.getByText('No due date set')).toBeInTheDocument()
  })

  it('lists what was billed, as links only for someone who may open invoices', () => {
    const billed = [
      {
        id: 'i9',
        invoiceNumber: 'INV-2026-0009',
        status: 'draft',
        currencyCode: 'USD',
        amount: 1500,
      },
    ]
    const { unmount } = show({ billed })
    expect(screen.getByRole('link', { name: 'INV-2026-0009' })).toHaveAttribute(
      'href',
      '/projects/invoices/i9',
    )
    expect(screen.getByText('draft')).toBeInTheDocument()
    unmount()
    show({ billed }, { canOpenInvoices: false })
    expect(screen.queryByRole('link', { name: 'INV-2026-0009' })).not.toBeInTheDocument()
    expect(screen.getByText('INV-2026-0009')).toBeInTheDocument()
  })

  it('says nothing has been billed when so', () => {
    show({ billed: [] })
    expect(screen.getByText('Nothing has been billed yet')).toBeInTheDocument()
  })

  it('a failed load says so instead of showing zeros', () => {
    h.state = { data: null, loading: false, error: new Error('boom') }
    render(
      <ThemeProvider>
        <MemoryRouter>
          <ContractRetentionCard contractId="c1" canIssue canOpenInvoices />
        </MemoryRouter>
      </ThemeProvider>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the retention')
  })
})

describe('the Issue retention invoice button', () => {
  it('is not drawn for someone who may not issue invoices', () => {
    show({}, { canIssue: false })
    expect(
      screen.queryByRole('button', { name: 'Issue retention invoice' }),
    ).not.toBeInTheDocument()
  })

  it('is held back, with the reason, while nothing is held', () => {
    show({ held: [] })
    expect(issueButton()).toBeDisabled()
    expect(screen.getByText('No retention is held to bill')).toBeInTheDocument()
  })

  it('works before the due date (the date is a reminder): it opens a question naming the amounts', () => {
    show({
      isDue: false,
      held: [
        { currencyCode: 'USD', amount: 100, invoiceCount: 1 },
        { currencyCode: 'IQD', amount: 200, invoiceCount: 1 },
      ],
    })
    expect(issueButton()).toBeEnabled()
    fireEvent.click(issueButton())
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/100\.00 USD \+ 200\.00 IQD/)).toBeInTheDocument()
    expect(within(dialog).getByText(/review and edit it before it is issued/i)).toBeInTheDocument()
    expect(h.create).not.toHaveBeenCalled() // nothing is made until it is confirmed
  })

  it('Cancel makes nothing', () => {
    show({})
    fireEvent.click(issueButton())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(h.create).not.toHaveBeenCalled()
  })

  it('cannot be dismissed while the invoices are being made', () => {
    h.creating.v = true
    show({})
    fireEvent.click(issueButton())
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('confirming creates the invoices for this contract, says their numbers and reloads', async () => {
    h.create.mockResolvedValue({
      data: {
        createRetentionInvoices: [
          { id: 'a', invoiceNumber: 'INV-1' },
          { id: 'b', invoiceNumber: 'INV-2' },
        ],
      },
    })
    show({})
    fireEvent.click(issueButton())
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Create draft invoice' }),
    )
    await waitFor(() => {
      expect(h.create).toHaveBeenCalledTimes(1)
    })
    expect(h.create).toHaveBeenCalledWith({ variables: { contractId: 'c1' } })
    await waitFor(() => {
      expect(h.toast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Retention invoice INV-1, INV-2 created as a draft',
      })
    })
    expect(h.refetch).toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it("a refusal shows the server's own sentence, closes the question and reloads", async () => {
    h.create.mockRejectedValue(
      new Error('There is no retention to bill: it has all been billed already.'),
    )
    show({})
    fireEvent.click(issueButton())
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Create draft invoice' }),
    )
    await waitFor(() => {
      expect(h.toast).toHaveBeenCalledWith({
        type: 'error',
        message: 'There is no retention to bill: it has all been billed already.',
      })
    })
    expect(h.refetch).toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})

describe('in Arabic', () => {
  it('speaks Arabic and has none of its keys left raw', async () => {
    await i18n.changeLanguage('ar')
    try {
      show({})
      expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      expect(
        screen.getByRole('button', { name: 'إصدار فاتورة المبالغ المحتجزة' }),
      ).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

// keeps the mutation document in use so a rename of it fails here
describe('documents', () => {
  it('uses the retention mutation', () => {
    expect(CREATE_RETENTION_INVOICES).toBeTruthy()
  })
})
