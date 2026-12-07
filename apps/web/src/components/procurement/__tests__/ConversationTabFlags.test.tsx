// The flags a rejection made, kept with it (CONVERSATION_PLAN.md phase 2b-ii, migration 350), in the Conversation tab: each
// rejection card lists ITS OWN lines with where each flag stands today, a rejection from before the history falls back to what
// is flagged now (the newest one only), and the two never mix.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import i18n from '../../../i18n'
import type { ConversationEntry, ConversationFlag } from '../../../graphql/conversation'
import { ConversationTab, type FlaggedLine } from '../ConversationTab'

const mockUseQuery = vi.fn<unknown[], unknown>()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: () => [vi.fn(), { loading: false }],
    useLazyQuery: () => [vi.fn()],
  }
})
vi.mock('../../../hooks/useReceiptUpload', () => ({ useReceiptUpload: () => vi.fn() }))
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: () => void }) => unknown) =>
    selector({ addToast: () => undefined }),
}))

const rejection = (
  id: string,
  flags: ConversationFlag[] | null | undefined,
  body: string | null = 'Not like this',
): ConversationEntry => ({
  id,
  source: 'event',
  kind: 'event',
  action: 'rejected',
  from_status: null,
  to_status: null,
  author_id: 'u1',
  author_name: 'Sara Hassan',
  author_position: null,
  body,
  po_line_id: null,
  line_label: null,
  created_at: '2026-01-16T09:30:00.000Z',
  mine: false,
  attachments: [],
  flags,
})
const step = (id: string): ConversationEntry => ({
  ...rejection(id, [], null),
  action: 'submitted',
})

const flag = (over: Partial<ConversationFlag> = {}): ConversationFlag => ({
  line_label: 'Line 1 · Cable duct',
  reason: 'Too high',
  state: 'open',
  ...over,
})

function setFeed(entries: ConversationEntry[]) {
  mockUseQuery.mockReturnValue({
    data: {
      documentConversation: {
        entries,
        total: entries.length,
        truncated: false,
        unread: 0,
        open_questions: 0,
        my_open_questions: 0,
      },
    },
    loading: false,
  })
}
function renderTab(flaggedLines: FlaggedLine[] = []) {
  return render(
    <ThemeProvider>
      <ConversationTab
        docType="requisition"
        docId="doc-1"
        actionLabel={() => 'Rejected'}
        actionTone={(a) => (a === 'rejected' ? 'danger' : 'info')}
        systemActor="System"
        flaggedLines={flaggedLines}
      />
    </ThemeProvider>,
  )
}
// the feed's own entries only: the flag rows inside a card are list items too
const cards = () =>
  Array.from(screen.getByRole('list', { name: 'Conversation' }).children) as HTMLElement[]
const must = <T,>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('missing')
  return v
}
const listIn = (card: HTMLElement) => within(card).queryByRole('list', { name: 'Flagged lines' })

beforeEach(() => {
  mockUseQuery.mockReset()
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('each rejection shows the flags it made', () => {
  it('lists the lines of THAT rejection with their reasons, and draws no list on a rejection without any', () => {
    setFeed([
      rejection('r1', [flag({ line_label: 'Line 1', reason: 'First' })]),
      step('s1'),
      rejection('r2', [flag({ line_label: 'Line 4', reason: 'Second' })]),
    ])
    renderTab()
    const [first, , second] = cards()
    expect(within(must(listIn(first))).getByText('Line 1')).toBeInTheDocument()
    expect(within(must(listIn(first))).getByText('First')).toBeInTheDocument()
    expect(within(must(listIn(first))).queryByText('Second')).toBeNull()
    expect(within(must(listIn(second))).getByText('Line 4')).toBeInTheDocument()
    expect(within(must(listIn(second))).queryByText('First')).toBeNull()
  })

  it('keeps the order the approver listed the lines in', () => {
    setFeed([
      rejection('r1', [
        flag({ line_label: 'Line 3', reason: 'c' }),
        flag({ line_label: 'Line 1', reason: 'a' }),
        flag({ line_label: 'Line 2', reason: 'b' }),
      ]),
    ])
    renderTab()
    const rows = within(must(listIn(cards()[0]))).getAllByRole('listitem')
    expect(rows.map((r) => within(r).getByText(/^Line \d$/).textContent)).toEqual([
      'Line 3',
      'Line 1',
      'Line 2',
    ])
  })

  it('draws the flags even when the rejection had no written reason', () => {
    setFeed([rejection('r1', [flag()], null)])
    renderTab()
    expect(within(must(listIn(cards()[0]))).getByText('Too high')).toBeInTheDocument()
  })

  it('tags each flag by where it stands: open, answered, resolved, and nothing for one a later flag replaced', () => {
    setFeed([
      rejection('r1', [
        flag({ line_label: 'L-open', state: 'open' }),
        flag({ line_label: 'L-answered', state: 'answered' }),
        flag({ line_label: 'L-resolved', state: 'resolved' }),
        flag({ line_label: 'L-older', state: 'older' }),
      ]),
    ])
    renderTab()
    const rows = within(must(listIn(cards()[0]))).getAllByRole('listitem')
    const tag = (i: number, text: string) => within(rows[i]).queryByText(text)
    expect(tag(0, 'Open')).toBeInTheDocument()
    expect(tag(1, 'Answered')).toBeInTheDocument()
    expect(tag(2, 'Resolved')).toBeInTheDocument()
    for (const t of ['Open', 'Answered', 'Resolved']) expect(tag(3, t)).toBeNull()
    // the older flag is still listed, with its reason
    expect(within(rows[3]).getByText('Too high')).toBeInTheDocument()
  })

  it('colours open as a warning and answered and resolved as good news', () => {
    setFeed([
      rejection('r1', [
        flag({ state: 'open' }),
        flag({ line_label: 'b', state: 'answered' }),
        flag({ line_label: 'c', state: 'resolved' }),
      ]),
    ])
    renderTab()
    const rows = within(must(listIn(cards()[0]))).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Open')).toHaveStyle({ color: themes['light-flat'].warning })
    expect(within(rows[1]).getByText('Answered')).toHaveStyle({
      color: themes['light-flat'].success,
    })
    expect(within(rows[2]).getByText('Resolved')).toHaveStyle({
      color: themes['light-flat'].success,
    })
  })
})

describe('a rejection from before the history, or one that flagged nothing', () => {
  const current: FlaggedLine[] = [{ label: 'Line 9 · Now', reason: 'Flagged now', open: true }]

  it('shows what is flagged now under the newest such rejection only', () => {
    setFeed([rejection('r1', []), step('s1'), rejection('r2', [])])
    renderTab(current)
    const [first, , second] = cards()
    expect(listIn(first)).toBeNull()
    expect(within(must(listIn(second))).getByText('Flagged now')).toBeInTheDocument()
  })

  it('treats a missing flags field like an empty one', () => {
    setFeed([rejection('r1', null), rejection('r2', undefined)])
    renderTab(current)
    const [first, second] = cards()
    expect(listIn(first)).toBeNull()
    expect(within(must(listIn(second))).getByText('Flagged now')).toBeInTheDocument()
  })

  it('does not draw the current flags over a rejection that has its own', () => {
    setFeed([rejection('r1', [flag({ reason: 'Its own' })])])
    renderTab(current)
    const list = must(listIn(cards()[0]))
    expect(within(list).getByText('Its own')).toBeInTheDocument()
    expect(within(list).queryByText('Flagged now')).toBeNull()
  })

  it('shows an older rejection’s own flags and the newest one’s current flags, side by side', () => {
    setFeed([rejection('r1', [flag({ reason: 'Old own' })]), step('s1'), rejection('r2', [])])
    renderTab(current)
    const [first, , second] = cards()
    expect(within(must(listIn(first))).getByText('Old own')).toBeInTheDocument()
    expect(within(must(listIn(second))).getByText('Flagged now')).toBeInTheDocument()
  })

  it('draws no list when nothing is flagged anywhere', () => {
    setFeed([rejection('r1', [])])
    renderTab([])
    expect(listIn(cards()[0])).toBeNull()
  })
})

describe('in Arabic', () => {
  it('names the resolved tag in Arabic', async () => {
    await i18n.changeLanguage('ar')
    setFeed([rejection('r1', [flag({ state: 'resolved' })])])
    renderTab()
    expect(i18n.t('convo.flagResolved')).not.toBe('Resolved')
    expect(document.body.textContent).toContain(i18n.t('convo.flagResolved'))
    expect(document.body.textContent).not.toMatch(/convo\./)
  })
})
