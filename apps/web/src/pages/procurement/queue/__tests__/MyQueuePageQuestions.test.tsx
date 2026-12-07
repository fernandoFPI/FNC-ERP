// A question put to the person in a conversation (migration 347) is a row in My Queue: it opens the document's Conversation tab,
// counts under no approval tile, and has its own Type. The list itself comes from the gateway's myOpenQuestions, which has
// already left out answered and closed ones and documents the person can no longer open.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'
import type { MyOpenQuestion } from '../../../../graphql/conversation'

const h = vi.hoisted(() => ({
  navigate: vi.fn(),
  questions: [] as unknown[],
}))

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString()

// stable results, one object per query (a fresh one per render would recompute the page's list every time)
const results = vi.hoisted(() => ({
  queue: {
    data: { myRequisitionApprovalQueue: [], myPOQueue: [] },
    loading: false,
    refetch: () => Promise.resolve({}),
  },
  questions: {
    data: { myOpenQuestions: [] as unknown[] },
    loading: false,
    refetch: () => Promise.resolve({}),
  },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (doc: { definitions?: { name?: { value?: string } }[] }) =>
      doc.definitions?.[0]?.name?.value === 'MyOpenQuestions' ? results.questions : results.queue,
    useSubscription: vi.fn().mockReturnValue({ data: undefined, loading: false }),
  }
})
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => h.navigate }
})
vi.mock('../../../../lib/axios', () => ({ api: { get: vi.fn().mockResolvedValue({ data: [] }) } }))
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: () => false, canAny: () => false, isSystemLevel: false }),
}))
vi.mock('../../../../hooks/useEntityChanged', () => ({ useEntityChanged: vi.fn() }))

const q = (over: Partial<MyOpenQuestion> = {}): MyOpenQuestion => ({
  id: 'q1',
  doc_type: 'purchase_order',
  doc_id: 'po-1',
  doc_number: 'PO-2026-0001',
  asker_name: 'Sara Hassan',
  body: 'Why this vendor?',
  line_label: null,
  created_at: daysAgo(2),
  ...over,
})
const setQuestions = (list: MyOpenQuestion[]) => {
  results.questions.data = { myOpenQuestions: list }
}

async function renderPage(path = '/procurement/queue') {
  const MyQueuePage = (await import('../MyQueuePage')).default
  const utils = render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <MyQueuePage />
      </ThemeProvider>
    </MemoryRouter>,
  )
  await act(() => Promise.resolve())
  return utils
}
const shown = (n: string) => screen.queryByText(n) !== null

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  setQuestions([])
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('a question in the queue', () => {
  it('lists it with the document number, who asked, what was asked and what to do', async () => {
    setQuestions([q()])
    await renderPage()
    const row = screen.getByText('PO-2026-0001').closest('tr')
    if (!row) throw new Error('no row')
    expect(within(row).getByText('Sara Hassan')).toBeInTheDocument()
    expect(within(row).getByText('Why this vendor?')).toBeInTheDocument()
    expect(within(row).getByText('Answer question')).toBeInTheDocument()
    expect(within(row).getByText('Open question')).toBeInTheDocument()
    expect(within(row).getByText('Asked of you')).toBeInTheDocument()
    expect(within(row).getByText('Q')).toBeInTheDocument()
  })

  it('says which line it is about, before the question', async () => {
    setQuestions([q({ line_label: 'Line 2 · Circular light' })])
    await renderPage()
    expect(screen.getByText('Line 2 · Circular light: Why this vendor?')).toBeInTheDocument()
  })

  it('opens a purchase order on its Conversation tab', async () => {
    setQuestions([q()])
    await renderPage()
    fireEvent.click(screen.getByText('PO-2026-0001'))
    expect(h.navigate).toHaveBeenCalledWith('/procurement/purchase-orders/po-1?tab=conversation')
  })

  it('opens a requisition on its Conversation tab', async () => {
    setQuestions([q({ doc_type: 'requisition', doc_id: 'req-9', doc_number: 'REQ-2026-0009' })])
    await renderPage()
    fireEvent.click(screen.getByText('REQ-2026-0009'))
    expect(h.navigate).toHaveBeenCalledWith('/procurement/requisitions/req-9?tab=conversation')
  })

  it('is not an approval: the tile counts nothing for it and the filter leaves it out', async () => {
    setQuestions([q()])
    await renderPage()
    expect(screen.getByRole('button', { name: /^needs my approval/i })).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: /^needs my approval/i }))
    expect(shown('PO-2026-0001')).toBe(false)
  })

  it('has its own Type, and nothing else is listed under it', async () => {
    setQuestions([q(), q({ id: 'q2', doc_number: 'PO-2026-0002', doc_id: 'po-2' })])
    await renderPage()
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'question' } })
    expect(shown('PO-2026-0001') && shown('PO-2026-0002')).toBe(true)
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'po' } })
    expect(shown('PO-2026-0001') || shown('PO-2026-0002')).toBe(false)
  })

  it('has been waiting since it was asked, and the oldest comes first', async () => {
    setQuestions([
      q({ id: 'new', doc_number: 'PO-NEW', created_at: daysAgo(1) }),
      q({ id: 'old', doc_number: 'PO-OLD', created_at: daysAgo(5) }),
    ])
    await renderPage()
    const numbers = screen.getAllByText(/^PO-(NEW|OLD)$/).map((n) => n.textContent)
    expect(numbers).toEqual(['PO-OLD', 'PO-NEW'])
    const row = screen.getByText('PO-OLD').closest('tr')
    if (!row) throw new Error('no row')
    expect(row).toHaveTextContent('5 days')
  })

  it('draws nothing for a queue with no question, and does not break when the field is missing', async () => {
    results.questions.data = {} as never
    await renderPage()
    expect(shown('Answer question')).toBe(false)
  })

  it('says it in Arabic with no raw key on the page', async () => {
    setQuestions([q()])
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await renderPage()
    expect(document.body.textContent).not.toMatch(/queue\.(act|role)\./)
  })
})
