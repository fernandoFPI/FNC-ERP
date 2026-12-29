// The purchase order's Attachments panel lists a buyer's receipt once per FILE, not once per purchase (playbook #209): one bill used
// for 20 items is 20 attachment links to one file, and 20 copies of the same photo helped nobody.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'

const mockUseQuery = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: () => [vi.fn(), { loading: false }],
    useLazyQuery: () => [vi.fn().mockResolvedValue({ data: undefined }), { loading: false }],
    gql: actual.gql,
  }
})
vi.mock('../../../store/toastStore', () => ({ useToastStore: () => vi.fn() }))
vi.mock('../../../store/authStore', () => ({
  useAuthStore: (selector: (s: { user: { id: string }; accessToken: string }) => unknown) =>
    selector({ user: { id: 'u1' }, accessToken: 'tok' }),
}))

const GROUPS = [
  { match: 'po_line_purchase', title: 'Buyer Receipts' },
  { match: 'purchase_order', title: 'Delivery Photos' },
]

const row = (id: string, source: string, fileId: string, over: Record<string, unknown> = {}) => ({
  id,
  entityType: 'purchase_order',
  entityId: 'po-1',
  label: null,
  createdAt: '2026-12-01T10:00:00Z',
  sourceEntityType: source,
  file: { id: fileId, originalFilename: `${fileId}.jpg`, mimeType: 'image/jpeg', sizeBytes: 2048 },
  ...over,
})

async function show(
  rows: unknown[],
  props: { readOnly?: boolean; groupBy?: typeof GROUPS | undefined } = {},
) {
  mockUseQuery.mockReturnValue({
    data: { entityAttachments: rows },
    loading: false,
    refetch: vi.fn(),
  })
  const { EntityAttachments } = await import('../EntityAttachments')
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <EntityAttachments
          entityType="purchase_order"
          entityId="po-1"
          groupBy={'groupBy' in props ? props.groupBy : GROUPS}
          readOnly={props.readOnly}
        />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const group = (title: RegExp) => {
  const heading = screen.getByText(title)
  const el = heading.closest('div')?.parentElement?.parentElement
  if (!el) throw new Error('no group')
  return within(el)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('buyer receipts in the grouped list', () => {
  it('twenty links to one file are one entry that says how many items it covers', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row(`a${i}`, 'po_line_purchase', 'bill'))
    await show(rows)
    expect(screen.getByText('Buyer Receipts (1)')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1)
    expect(screen.getByText('Used for 20 items')).toBeInTheDocument()
  })

  it('different files stay separate; only the shared one is marked', async () => {
    await show([
      row('a1', 'po_line_purchase', 'bill'),
      row('a2', 'po_line_purchase', 'bill'),
      row('a3', 'po_line_purchase', 'other', { label: '#3 Rebar' }),
    ])
    expect(screen.getByText('Buyer Receipts (2)')).toBeInTheDocument()
    expect(screen.getAllByText(/^Used for/)).toHaveLength(1)
    expect(screen.getByText('#3 Rebar')).toBeInTheDocument()
  })

  it('a file shared by several items cannot be removed from here; one that stands for a single item still can', async () => {
    await show([
      row('a1', 'po_line_purchase', 'bill'),
      row('a2', 'po_line_purchase', 'bill'),
      row('a3', 'po_line_purchase', 'other'),
    ])
    const rows = group(/Buyer Receipts/)
    // two entries, one Remove button: the single-item one
    expect(rows.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
    expect(rows.getAllByRole('button', { name: 'Download' })).toHaveLength(2)
  })

  it('delivery photos and other rows are never folded, even when two share a file', async () => {
    await show([
      row('d1', 'purchase_order', 'photo'),
      row('d2', 'purchase_order', 'photo'),
      row('b1', 'po_line_purchase', 'photo'),
    ])
    expect(screen.getByText('Delivery Photos (2)')).toBeInTheDocument()
    expect(screen.getByText('Buyer Receipts (1)')).toBeInTheDocument()
    expect(screen.queryByText(/^Used for/)).toBeNull()
  })

  it('a list with no groups is shown exactly as before', async () => {
    await show([row('a1', 'po_line_purchase', 'bill'), row('a2', 'po_line_purchase', 'bill')], {
      groupBy: undefined,
    })
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2)
    expect(screen.queryByText(/^Used for/)).toBeNull()
  })
})
