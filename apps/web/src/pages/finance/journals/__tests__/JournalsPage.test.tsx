// The Journal Entries list page (playbook #187).
//   - It threw "Rendered more hooks than during the previous render" whenever the number of rows changed (the first
//     load of a month that has entries, a filter that returns a different number of rows), because statusDisplay,
//     called once per row, called the useTranslation hook.
//   - "this month" was Nov 30 to Dec 30 in Baghdad.
//   - The creator's name now comes with each row, so searching by employee works.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import JournalsPage from '../JournalsPage'

interface Result {
  data: unknown
  loading: boolean
}
let current: Result = { data: undefined, loading: true }
const queryVariables: unknown[] = []

vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  // built once: a fresh object per call would loop a component whose effect depends on it
  const lazy = [
    vi.fn(() => Promise.resolve({ data: undefined })),
    { loading: false, data: undefined },
  ]
  const mutation = [vi.fn(), { loading: false }]
  return {
    ...actual,
    useQuery: (_doc: unknown, options?: { variables?: unknown }) => {
      queryVariables.push(options?.variables)
      return { ...current, refetch: vi.fn() }
    },
    useLazyQuery: () => lazy,
    useMutation: () => mutation,
  }
})
vi.mock('../../../../hooks/useEntityChanged', () => ({ useEntityChanged: () => undefined }))
vi.mock('../../../../components/inventory/EntityAttachments', () => ({
  EntityAttachments: () => null,
}))

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  reference: `JE-${id}`,
  entry_date: '2026-12-10',
  status: 'posted',
  description: `entry ${id}`,
  source_type: 'expense_claim',
  source_id: null,
  total_debit: '1000.0000',
  total_credit: '1000.0000',
  payment_currency: 'IQD',
  created_by_email: 'Mina Haddad',
  ...over,
})

const withRows = (rows: unknown[]): Result => ({ data: { journalEntries: rows }, loading: false })

const page = () => (
  <ThemeProvider>
    <MemoryRouter>
      <JournalsPage />
    </MemoryRouter>
  </ThemeProvider>
)

let errorSpy: { mockRestore: () => void }
beforeEach(() => {
  current = { data: undefined, loading: true }
  queryVariables.length = 0
  // React logs a render error before it throws it
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  errorSpy.mockRestore()
  vi.useRealTimers()
})

describe('rows arriving and changing (the page used to crash here)', () => {
  it('shows the rows when they arrive after the page was already drawn empty (the normal first visit)', () => {
    const { rerender } = render(page())
    current = withRows([entry('1'), entry('2')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.getByText('JE-1')).toBeInTheDocument()
    expect(screen.getByText('JE-2')).toBeInTheDocument()
  })

  it('copes with more rows than before (a wider date range)', () => {
    current = withRows([entry('1'), entry('2')])
    const { rerender } = render(page())
    current = withRows([entry('1'), entry('2'), entry('3'), entry('4')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.getByText('JE-4')).toBeInTheDocument()
  })

  it('copes with fewer rows than before', () => {
    current = withRows([entry('1'), entry('2'), entry('3')])
    const { rerender } = render(page())
    current = withRows([entry('1')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.queryByText('JE-3')).not.toBeInTheDocument()
  })

  it('copes with a filter that returns nothing, and with rows coming back after that', () => {
    current = withRows([entry('1'), entry('2')])
    const { rerender } = render(page())
    current = withRows([])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.getByText('No journal entries found')).toBeInTheDocument()
    current = withRows([entry('5')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.getByText('JE-5')).toBeInTheDocument()
  })

  it('survives narrowing the list by typing in the search box (rows change with no new data)', () => {
    current = withRows([entry('1'), entry('2'), entry('3')])
    render(page())
    const box = screen.getByPlaceholderText(/search by reference/i)
    expect(() => {
      fireEvent.change(box, { target: { value: 'JE-2' } })
    }).not.toThrow()
    expect(screen.getByText('JE-2')).toBeInTheDocument()
    expect(screen.queryByText('JE-1')).not.toBeInTheDocument()
    expect(() => {
      fireEvent.change(box, { target: { value: 'nothing matches this' } })
    }).not.toThrow()
    expect(screen.getByText('No journal entries found')).toBeInTheDocument()
    expect(() => {
      fireEvent.change(box, { target: { value: '' } })
    }).not.toThrow()
    expect(screen.getByText('JE-1')).toBeInTheDocument()
  })

  it('the grid view has the same problem and survives it too', () => {
    const { rerender } = render(page())
    fireEvent.click(screen.getByTitle('Grid view'))
    current = withRows([entry('1'), entry('2')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.getByText('JE-1')).toBeInTheDocument()
    current = withRows([entry('1')])
    expect(() => {
      rerender(page())
    }).not.toThrow()
    expect(screen.queryByText('JE-2')).not.toBeInTheDocument()
  })
})

describe('status labels', () => {
  it('names each status, and calls a posted reversal "Reversed"', () => {
    current = withRows([
      entry('p', { status: 'posted' }),
      entry('d', { status: 'draft' }),
      entry('c', { status: 'cancelled' }),
      entry('r', { status: 'posted', source_type: 'cancellation' }),
    ])
    render(page())
    const row = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement
    expect(within(row('JE-p')).getByText('Posted')).toBeInTheDocument()
    expect(within(row('JE-d')).getByText('Draft')).toBeInTheDocument()
    expect(within(row('JE-c')).getByText('Cancelled')).toBeInTheDocument()
    expect(within(row('JE-r')).getByText('Reversed')).toBeInTheDocument()
    expect(within(row('JE-r')).queryByText('Posted')).not.toBeInTheDocument()
  })
})

describe('who made it', () => {
  it('finds entries by the creator name typed in the search box', () => {
    current = withRows([
      entry('1', { created_by_email: 'Mina Haddad' }),
      entry('2', { created_by_email: 'Bana Two' }),
    ])
    render(page())
    fireEvent.change(screen.getByPlaceholderText(/search by reference/i), {
      target: { value: 'bana' },
    })
    expect(screen.getByText('JE-2')).toBeInTheDocument()
    expect(screen.queryByText('JE-1')).not.toBeInTheDocument()
  })

  it('shows the creator both in the opened row and in the side panel as soon as a row is opened, before the detail has loaded', () => {
    current = withRows([entry('1', { created_by_email: 'Mina Haddad' })])
    render(page())
    fireEvent.click(screen.getByText('JE-1'))
    // two places show it: the details under the opened row and the side panel; each falls back to the list's name
    expect(screen.getAllByText('Mina Haddad')).toHaveLength(2)
  })
})

describe('the default date range', () => {
  it('asks for the whole current calendar month, Dec 1 to Dec 31 (it used to ask for Nov 30 to Dec 30 in Baghdad)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0))
    current = withRows([])
    render(page())
    const first = queryVariables[0] as { fromDate?: string; toDate?: string }
    expect(first.fromDate).toBe('2026-12-01')
    expect(first.toDate).toBe('2026-12-31')
  })

  it('compares the cards against the whole of last month, Nov 1 to Nov 30', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0))
    current = withRows([])
    render(page())
    const ranges = (queryVariables as { fromDate?: string; toDate?: string }[]).map(
      (v) => `${v.fromDate ?? ''}..${v.toDate ?? ''}`,
    )
    expect(ranges).toContain('2026-11-01..2026-11-30')
    expect(ranges).toContain('2026-12-01..2026-12-31')
  })
})
