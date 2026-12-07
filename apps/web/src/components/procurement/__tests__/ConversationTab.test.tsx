// The Conversation tab of a requisition or a purchase order (CONVERSATION_PLAN.md phase 1), rendered on its own with Apollo mocked.
// What it must do: draw the feed (events as steps, a rejection as a card, messages as bubbles) in the document's own wording, filter
// it, say plainly when it is empty or unavailable, read the conversation when it opens, and send a message to THIS document with the
// server's refusal shown and what was typed kept.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import i18n from '../../../i18n'
import type { ConversationEntry } from '../../../graphql/conversation'
import { ConversationTab, type FlaggedLine } from '../ConversationTab'
import { operationName } from './conversationFixtures'

const mockUseQuery = vi.fn<unknown[], unknown>()
const mockUseMutation = vi.fn<unknown[], unknown>()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (...args: unknown[]): unknown => mockUseMutation(...args),
  }
})

const addToast = vi.fn()
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))

// one mutation function per operation, and the options the component handed to useMutation, so a test can see what ran and finish it
const mutationFns = new Map<string, ReturnType<typeof vi.fn>>()
interface MutationOptions {
  onCompleted?: () => void
  onError?: (e: Error) => void
}
const mutationOptions = new Map<string, MutationOptions>()
let postingNow = false
// when set, the read mutation is a NEW function on every render (as a real hook can be), so the effect that marks the conversation read runs again
let freshReadFn: ((...a: unknown[]) => Promise<unknown>) | null = null
const mutationFn = (name: string) => {
  let fn = mutationFns.get(name)
  if (!fn) {
    fn = vi.fn().mockResolvedValue({})
    mutationFns.set(name, fn)
  }
  return fn
}

interface Result {
  data: unknown
  loading: boolean
  error?: Error
}
let feed: Result
const entry = (over: Partial<ConversationEntry> = {}): ConversationEntry => ({
  id: 'e1',
  source: 'event',
  kind: 'event',
  action: 'submitted',
  from_status: null,
  to_status: null,
  author_id: 'u1',
  author_name: 'Sara Hassan',
  author_position: null,
  body: null,
  po_line_id: null,
  line_label: null,
  created_at: '2026-01-16T09:30:00.000Z',
  mine: false,
  ...over,
})
const message = (over: Partial<ConversationEntry> = {}) =>
  entry({
    id: 'm1',
    source: 'message',
    kind: 'message',
    action: null,
    body: 'Hello there',
    ...over,
  })

function setFeed(
  entries: ConversationEntry[],
  extra: { unread?: number; truncated?: boolean; total?: number } = {},
) {
  feed = {
    data: {
      documentConversation: {
        entries,
        total: extra.total ?? entries.length,
        truncated: extra.truncated ?? false,
        unread: extra.unread ?? 0,
      },
    },
    loading: false,
  }
}

const labelOf = (a: string) =>
  ({
    submitted: 'Submitted',
    rejected: 'Rejected at Pending approval',
    approved: 'Approved',
    edit_applied: 'Edit applied',
  })[a] ?? a
const toneOf = (a: string): 'success' | 'danger' | 'info' =>
  a === 'approved' ? 'success' : a === 'rejected' ? 'danger' : 'info'

const lines = [
  { id: 'l1', label: 'Line 1 · Cable duct' },
  { id: 'l2', label: 'Line 2 · Circular light' },
]

function renderTab(props: Partial<React.ComponentProps<typeof ConversationTab>> = {}) {
  return render(
    <ThemeProvider>
      <ConversationTab
        docType="requisition"
        docId="doc-1"
        actionLabel={labelOf}
        actionTone={toneOf}
        systemActor="System"
        {...props}
      />
    </ThemeProvider>,
  )
}

const feedList = () => screen.getByRole('list', { name: 'Conversation' })
const box = () => screen.getByPlaceholderText(i18n.t('convo.placeholder'))
const sendButton = () => screen.getByRole('button', { name: 'Send' })

beforeEach(() => {
  mutationFns.clear()
  mutationOptions.clear()
  addToast.mockClear()
  mockUseQuery.mockReset()
  mockUseMutation.mockReset()
  postingNow = false
  freshReadFn = null
  setFeed([])
  mockUseQuery.mockImplementation(() => feed)
  mockUseMutation.mockImplementation((doc: unknown, opts?: unknown) => {
    const name = operationName(doc) ?? 'unknown'
    if (opts) mutationOptions.set(name, opts as MutationOptions)
    if (name === 'MarkConversationRead' && freshReadFn) {
      const calls = freshReadFn
      return [(...a: unknown[]) => calls(...a), { loading: false }]
    }
    return [mutationFn(name), { loading: name === 'PostDocumentMessage' && postingNow }]
  })
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('the feed', () => {
  it('lists events and messages in the order they arrive, each as one item', () => {
    setFeed([entry(), message({ id: 'm1' }), entry({ id: 'e2', action: 'approved' })])
    renderTab()
    const items = within(feedList()).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('Submitted')).toBeInTheDocument()
    expect(within(items[1]).getByText('Hello there')).toBeInTheDocument()
    expect(within(items[2]).getByText('Approved')).toBeInTheDocument()
  })

  it('gives an event its sentence, who did it with their position, and when in Baghdad time', () => {
    setFeed([entry({ author_position: 'store_keeper' })])
    renderTab()
    const item = within(feedList()).getByRole('listitem')
    expect(within(item).getByText(/Sara Hassan \(store_keeper\)/)).toBeInTheDocument()
    // stored 09:30 UTC, shown at 12:30 PM in Baghdad
    expect(within(item).getByText('2026-01-16 12:30 PM')).toBeInTheDocument()
  })

  it('names an event with no person behind it as the system', () => {
    setFeed([entry({ author_name: null })])
    renderTab()
    expect(within(feedList()).getByText(/System/)).toBeInTheDocument()
  })

  it('draws a note on an ordinary event as a quote under it', () => {
    setFeed([entry({ action: 'edit_applied', body: 'Changed the quantity' })])
    renderTab()
    expect(within(feedList()).getByText('Changed the quantity')).toBeInTheDocument()
  })

  it('colours an event by its action: the dot is green for a success and the accent for the rest', () => {
    setFeed([entry({ action: 'approved' }), entry({ id: 'e2', action: 'edit_applied' })])
    renderTab()
    const [a, b] = within(feedList()).getAllByRole('listitem')
    expect(a.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      background: themes['light-flat'].success,
    })
    expect(b.querySelector('span[aria-hidden="true"]')).toHaveStyle({
      background: themes['light-flat'].accent,
    })
  })

  it('draws a rejection as a card with its label, its reason and no dot', () => {
    setFeed([entry({ action: 'rejected', body: 'Two prices do not match' })])
    renderTab()
    const item = within(feedList()).getByRole('listitem')
    expect(within(item).getByText('Rejected at Pending approval')).toBeInTheDocument()
    expect(within(item).getByText('Two prices do not match')).toBeInTheDocument()
    expect(item.querySelector('span[aria-hidden="true"]')).toBeNull()
  })

  it('shows a message with the author, the time and its text, and the line it is about as a chip', () => {
    setFeed([
      message({
        author_name: 'Omar Finance',
        line_label: 'Line 2 · Circular light',
        body: 'Check this price',
      }),
    ])
    renderTab()
    const item = within(feedList()).getByRole('listitem')
    expect(within(item).getByText('Omar Finance')).toBeInTheDocument()
    expect(within(item).getByText('Check this price')).toBeInTheDocument()
    expect(within(item).getByText('Line 2 · Circular light')).toBeInTheDocument()
    expect(within(item).getByText('2026-01-16 12:30 PM')).toBeInTheDocument()
  })

  it('shows the viewer’s own message as theirs ("You"), tinted, and another person’s by name', () => {
    setFeed([
      message({ id: 'm1', mine: true, author_name: 'Sara Hassan', body: 'Mine' }),
      message({ id: 'm2', mine: false, author_name: 'Omar Finance', body: 'Theirs' }),
    ])
    renderTab()
    const [mine, theirs] = within(feedList()).getAllByRole('listitem')
    expect(within(mine).getByText('You')).toBeInTheDocument()
    expect(within(mine).queryByText('Sara Hassan')).toBeNull()
    expect(within(theirs).getByText('Omar Finance')).toBeInTheDocument()
    const bubble = (li: HTMLElement) =>
      li.querySelector<HTMLElement>('div[style*="border-radius: 12px"]')
    expect(bubble(mine)).toHaveStyle({ background: themes['light-flat'].accentBg })
    expect(bubble(theirs)).toHaveStyle({ background: themes['light-flat'].bgSurface })
  })

  it('keeps a message’s line breaks and lets Arabic or English text set its own direction', () => {
    setFeed([message({ body: 'first line\nثاني' })])
    renderTab()
    const text = within(feedList()).getByText(/first line/)
    expect(text).toHaveAttribute('dir', 'auto')
    expect(text).toHaveStyle({ whiteSpace: 'pre-wrap' })
  })

  it('puts the flagged lines under the NEWEST rejection only, with Open and Answered', () => {
    setFeed([
      entry({ id: 'r1', action: 'rejected', body: 'First rejection' }),
      entry({ id: 'e2', action: 'submitted' }),
      entry({ id: 'r2', action: 'rejected', body: 'Second rejection' }),
    ])
    const flagged: FlaggedLine[] = [
      { label: 'Line 2 · Circular light', reason: 'Market price is too high', open: true },
      { label: 'Line 5 · HDMI cable', reason: 'Quantity looks high', open: false },
    ]
    renderTab({ flaggedLines: flagged })
    const [first, , second] = within(feedList()).getAllByRole('listitem')
    expect(within(first).queryByRole('list', { name: 'Flagged lines' })).toBeNull()
    const list = within(second).getByRole('list', { name: 'Flagged lines' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Line 2 · Circular light')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Market price is too high')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Open')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Answered')).toBeInTheDocument()
  })

  it('draws an older rejection with no reason as its header alone, even while lines are flagged', () => {
    setFeed([
      entry({ id: 'r1', action: 'rejected', body: null }),
      entry({ id: 'e2', action: 'submitted' }),
      entry({ id: 'r2', action: 'rejected', body: 'Second rejection' }),
    ])
    renderTab({ flaggedLines: [{ label: 'Line 2', reason: 'Too high', open: true }] })
    const [first, , second] = within(feedList()).getAllByRole('listitem')
    // the card of the older rejection holds its header and nothing else: no empty body box
    expect(first.firstElementChild?.children).toHaveLength(1)
    expect(second.firstElementChild?.children).toHaveLength(2)
  })

  it('draws no flagged-lines list when nothing is flagged', () => {
    setFeed([entry({ action: 'rejected', body: 'Reason' })])
    renderTab({ flaggedLines: [] })
    expect(screen.queryByRole('list', { name: 'Flagged lines' })).toBeNull()
  })

  it('says how many entries it shows when the conversation was cut', () => {
    setFeed([message()], { truncated: true, total: 612 })
    renderTab()
    expect(screen.getByText('Showing the newest 1 of 612 entries.')).toBeInTheDocument()
  })

  it('says nothing about a cut when it was not', () => {
    setFeed([message()])
    renderTab()
    expect(screen.queryByText(/Showing the newest/)).toBeNull()
  })
})

describe('the filter', () => {
  it('shows everything by default, and Messages only hides the events', () => {
    setFeed([entry(), message(), entry({ id: 'e2', action: 'approved' })])
    renderTab()
    expect(screen.getByRole('button', { name: 'Everything' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(feedList()).getAllByRole('listitem')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Messages only' }))
    expect(screen.getByRole('button', { name: 'Messages only' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Everything' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    const items = within(feedList()).getAllByRole('listitem')
    expect(items).toHaveLength(1)
    expect(within(items[0]).getByText('Hello there')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Everything' }))
    expect(within(feedList()).getAllByRole('listitem')).toHaveLength(3)
  })

  it('says there are no messages when only events exist and Messages only is on', () => {
    setFeed([entry()])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Messages only' }))
    expect(screen.getByText('No messages yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Conversation' })).toBeNull()
  })
})

describe('empty, loading and unavailable', () => {
  it('invites the first message when the conversation is empty, with no list', () => {
    setFeed([])
    renderTab()
    expect(screen.getByText('Nothing here yet. Write the first message.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Conversation' })).toBeNull()
    expect(box()).toBeInTheDocument()
  })

  it('says it is loading, with no composer yet', () => {
    feed = { data: undefined, loading: true }
    renderTab()
    expect(screen.getByText('Loading the conversation…')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(i18n.t('convo.placeholder'))).toBeNull()
  })

  it('says it is not available (an alert), and offers no composer, when the server answered nothing', () => {
    feed = { data: { documentConversation: null }, loading: false }
    renderTab()
    expect(screen.getByRole('alert')).toHaveTextContent('The conversation is not available to you.')
    expect(screen.queryByPlaceholderText(i18n.t('convo.placeholder'))).toBeNull()
  })

  it('says it is not available when the request failed', () => {
    feed = { data: undefined, loading: false, error: new Error('network') }
    renderTab()
    expect(screen.getByRole('alert')).toHaveTextContent('The conversation is not available to you.')
  })

  it('does not call the loading state "unavailable" while the first answer is on its way', () => {
    feed = { data: undefined, loading: true }
    renderTab()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the document’s own notes', () => {
  it('shows them first, labelled, in the readable grey', () => {
    setFeed([message()])
    renderTab({ documentNotes: 'Deliver to gate 2' })
    expect(screen.getByText('Deliver to gate 2')).toBeInTheDocument()
    expect(screen.getByText('Notes on the document')).toHaveStyle({
      color: themes['light-flat'].textSecondary,
    })
  })

  it('draws no notes box when the document has none', () => {
    setFeed([message()])
    renderTab({ documentNotes: null })
    expect(screen.queryByText('Notes on the document')).toBeNull()
  })

  it('shows them even when the conversation is empty', () => {
    setFeed([])
    renderTab({ documentNotes: 'Urgent' })
    expect(screen.getByText('Urgent')).toBeInTheDocument()
    expect(screen.getByText('Nothing here yet. Write the first message.')).toBeInTheDocument()
  })
})

describe('asking for the conversation', () => {
  it('asks for THIS document, and again every 20 seconds', () => {
    renderTab({ docType: 'purchase_order', docId: 'po-9' })
    const call = mockUseQuery.mock.calls.find(
      ([doc]) => operationName(doc) === 'DocumentConversation',
    )
    expect(call?.[1]).toMatchObject({
      variables: { docType: 'purchase_order', docId: 'po-9' },
      pollInterval: 20_000,
    })
  })
})

describe('reading it', () => {
  it('marks the conversation read once when there is something unread', () => {
    setFeed([message()], { unread: 2 })
    renderTab()
    expect(mutationFn('MarkConversationRead')).toHaveBeenCalledTimes(1)
  })

  it('does not mark it read when nothing is unread', () => {
    setFeed([message()], { unread: 0 })
    renderTab()
    expect(mutationFn('MarkConversationRead')).not.toHaveBeenCalled()
  })

  it('does not mark it again for the same unread count after a re-render, but does for new messages', () => {
    setFeed([message()], { unread: 1 })
    const view = renderTab()
    expect(mutationFn('MarkConversationRead')).toHaveBeenCalledTimes(1)
    view.rerender(
      <ThemeProvider>
        <ConversationTab
          docType="requisition"
          docId="doc-1"
          actionLabel={labelOf}
          actionTone={toneOf}
          systemActor="System"
        />
      </ThemeProvider>,
    )
    expect(mutationFn('MarkConversationRead')).toHaveBeenCalledTimes(1)
    // a new message arrives later: the count is different, so it is read again
    setFeed([message(), message({ id: 'm2' })], { unread: 3 })
    view.rerender(
      <ThemeProvider>
        <ConversationTab
          docType="requisition"
          docId="doc-1"
          actionLabel={labelOf}
          actionTone={toneOf}
          systemActor="System"
        />
      </ThemeProvider>,
    )
    expect(mutationFn('MarkConversationRead')).toHaveBeenCalledTimes(2)
  })

  it('marks the conversation read once for a batch, even when the read function is a new one on every render', () => {
    const read = vi.fn().mockResolvedValue({})
    freshReadFn = read
    setFeed([message()], { unread: 1 })
    const view = renderTab({ docId: 'doc-7' })
    const rerender = () => {
      view.rerender(
        <ThemeProvider>
          <ConversationTab
            docType="requisition"
            docId="doc-7"
            actionLabel={labelOf}
            actionTone={toneOf}
            systemActor="System"
          />
        </ThemeProvider>,
      )
    }
    rerender()
    rerender()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('swallows a failing read: nothing is left unhandled', async () => {
    const seen: unknown[] = []
    const onRejection = (reason: unknown) => {
      seen.push(reason)
    }
    process.on('unhandledRejection', onRejection)
    try {
      mutationFn('MarkConversationRead').mockRejectedValue(new Error('offline'))
      setFeed([message()], { unread: 1 })
      renderTab()
      await act(() => new Promise((r) => setTimeout(r, 20)))
      expect(seen).toEqual([])
    } finally {
      process.off('unhandledRejection', onRejection)
    }
  })

  it('reads the right conversation, and a failing read changes nothing for the person', async () => {
    mutationFn('MarkConversationRead').mockRejectedValue(new Error('offline'))
    setFeed([message()], { unread: 1 })
    renderTab({ docType: 'purchase_order', docId: 'po-9' })
    await act(() => Promise.resolve())
    const opts = mockUseMutation.mock.calls.find(
      ([doc]) => operationName(doc) === 'MarkConversationRead',
    )?.[1] as {
      variables: unknown
    }
    expect(opts.variables).toEqual({ docType: 'purchase_order', docId: 'po-9' })
    expect(addToast).not.toHaveBeenCalled()
  })
})

describe('writing a message', () => {
  it('cannot send an empty message or one of only spaces', () => {
    renderTab()
    expect(sendButton()).toBeDisabled()
    fireEvent.change(box(), { target: { value: '   \n  ' } })
    expect(sendButton()).toBeDisabled()
    fireEvent.change(box(), { target: { value: 'Hi' } })
    expect(sendButton()).toBeEnabled()
  })

  it('cannot send again while a message is on its way', () => {
    postingNow = true
    renderTab()
    fireEvent.change(box(), { target: { value: 'Already sending' } })
    const button = screen.getByRole('button', { name: /send/i })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
  })

  it('sends the trimmed text to THIS document, with no line when none is chosen', () => {
    renderTab({ docType: 'purchase_order', docId: 'po-9' })
    fireEvent.change(box(), { target: { value: '  The vendor called  ' } })
    fireEvent.click(sendButton())
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledTimes(1)
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledWith({
      variables: {
        docType: 'purchase_order',
        docId: 'po-9',
        body: 'The vendor called',
        lineId: null,
      },
    })
  })

  it('does not send when the button is pressed with nothing typed', () => {
    renderTab()
    fireEvent.click(sendButton())
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
  })

  it('offers no line picker when the document has no lines', () => {
    renderTab({ lines: [] })
    expect(screen.queryByText('The whole document')).toBeNull()
  })

  it('offers the whole document and each line, and sends the chosen line’s id', () => {
    renderTab({ lines })
    // the picker starts on "The whole document" and lists every line
    fireEvent.click(screen.getByText('The whole document'))
    expect(screen.getByText('Line 1 · Cable duct')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByText('Line 2 · Circular light'))
    fireEvent.change(box(), { target: { value: 'About the light' } })
    fireEvent.click(sendButton())
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledWith({
      variables: { docType: 'requisition', docId: 'doc-1', body: 'About the light', lineId: 'l2' },
    })
  })

  it('refuses a message over the limit with the numbers, and accepts exactly the limit', () => {
    renderTab()
    fireEvent.change(box(), { target: { value: 'a'.repeat(2000) } })
    expect(sendButton()).toBeEnabled()
    expect(screen.queryByText(/the limit is 2000/)).toBeNull()
    fireEvent.change(box(), { target: { value: 'a'.repeat(2001) } })
    expect(
      screen.getByText('The message is 2001 characters, the limit is 2000.'),
    ).toBeInTheDocument()
    expect(sendButton()).toBeDisabled()
  })

  it('counts an emoji as one character, the way the server does', () => {
    renderTab()
    fireEvent.change(box(), { target: { value: '😀'.repeat(2000) } })
    expect(sendButton()).toBeEnabled()
  })

  it('clears the box and the line once it was sent', () => {
    renderTab({ lines })
    fireEvent.click(screen.getByText('The whole document'))
    fireEvent.mouseDown(screen.getByText('Line 2 · Circular light'))
    fireEvent.change(box(), { target: { value: 'Sent text' } })
    act(() => {
      mutationOptions.get('PostDocumentMessage')?.onCompleted?.()
    })
    expect(box()).toHaveValue('')
    expect(screen.getByText('The whole document')).toBeInTheDocument()
  })

  it('keeps what was typed and shows the server’s own sentence when it is refused', () => {
    renderTab()
    fireEvent.change(box(), { target: { value: 'My long message' } })
    act(() => {
      mutationOptions
        .get('PostDocumentMessage')
        ?.onError?.(new Error('Not authorized to open this conversation'))
    })
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Not authorized to open this conversation',
    })
    expect(box()).toHaveValue('My long message')
  })

  it('asks the gateway for the feed and the unread count again after a message or a read', () => {
    renderTab({ docType: 'purchase_order', docId: 'po-9' })
    const refetchNames = (name: string) => {
      const opts = mockUseMutation.mock.calls.find(([doc]) => operationName(doc) === name)?.[1] as {
        refetchQueries: { query: unknown; variables: unknown }[]
      }
      return opts.refetchQueries.map((q) => [operationName(q.query), q.variables])
    }
    const expected = [
      ['DocumentConversation', { docType: 'purchase_order', docId: 'po-9' }],
      ['DocumentConversationSummary', { docType: 'purchase_order', docId: 'po-9' }],
    ]
    // a message can be about a line, so it also refreshes the note counts of the page behind (poLineComments, keyed by the document)
    expect(refetchNames('PostDocumentMessage')).toEqual([
      ...expected,
      ['POLineComments', { poId: 'po-9' }],
    ])
    // reading changes no line note
    expect(refetchNames('MarkConversationRead')).toEqual(expected)
  })

  it('tells the person that a sent message is permanent', () => {
    renderTab()
    expect(
      screen.getByText('A message cannot be edited or deleted after it is sent.'),
    ).toBeInTheDocument()
  })

  it('labels the box, so a screen reader hears what it is', () => {
    renderTab()
    expect(screen.getByLabelText('Write a message')).toBe(box())
  })
})

describe('in Arabic', () => {
  it('reads with no raw key anywhere and the Arabic wording of the tab’s own text', async () => {
    await i18n.changeLanguage('ar')
    setFeed([entry(), message(), entry({ id: 'r', action: 'rejected', body: 'سبب' })], {
      truncated: true,
      total: 900,
    })
    renderTab({
      documentNotes: 'ملاحظة',
      lines,
      flaggedLines: [{ label: 'x', reason: 'y', open: true }],
    })
    expect(document.body.textContent).not.toMatch(/convo\./)
    expect(screen.getByText(i18n.t('convo.write'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: i18n.t('convo.send') })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: i18n.t('convo.filterMessages') })).toBeInTheDocument()
    expect(screen.getByText(i18n.t('convo.flagOpen'))).toBeInTheDocument()
  })
})

describe('the keys the tab uses', () => {
  const source = readFileSync(resolve(__dirname, '../ConversationTab.tsx'), 'utf8')
  // every quoted 'convo.key': a direct t(...) call, or a key in a lookup table
  const used = [...source.matchAll(/'convo\.([A-Za-z0-9_]+)'/g)].map((m) => m[1])
  const en = JSON.parse(
    readFileSync(resolve(__dirname, '../../../i18n/locales/en.json'), 'utf8'),
  ) as {
    convo: Record<string, string>
  }
  const ar = JSON.parse(
    readFileSync(resolve(__dirname, '../../../i18n/locales/ar.json'), 'utf8'),
  ) as {
    convo: Record<string, string>
  }

  it('finds the keys it expects in the source', () => {
    expect(used.length).toBeGreaterThan(15)
  })

  it('has every key in the convo group of both languages, not just somewhere in the file', () => {
    const missingEn = used.filter((k) => !(k in en.convo))
    const missingAr = used.filter((k) => !(k in ar.convo))
    expect({ missingEn, missingAr }).toEqual({ missingEn: [], missingAr: [] })
  })

  it('has no key in the convo group that nothing uses, apart from the two the pages read', () => {
    const pageKeys = ['tab', 'lineN']
    const unused = Object.keys(en.convo).filter((k) => !used.includes(k) && !pageKeys.includes(k))
    expect(unused).toEqual([])
  })

  it('has the same keys in English and Arabic, and the same placeholders in each text', () => {
    expect(Object.keys(ar.convo).sort()).toEqual(Object.keys(en.convo).sort())
    const holes = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()
    for (const k of Object.keys(en.convo)) expect(holes(ar.convo[k]), k).toEqual(holes(en.convo[k]))
  })
})

describe('the length limit', () => {
  it('is the gateway’s: a copy pinned to the server file', () => {
    const gateway = readFileSync(
      resolve(__dirname, '../../../../../../services/gateway/src/lib/documentConversation.ts'),
      'utf8',
    )
    const server = /MESSAGE_MAX_LENGTH = (\d+)/.exec(gateway)?.[1]
    const web = /CONVERSATION_MESSAGE_MAX = (\d+)/.exec(
      readFileSync(resolve(__dirname, '../../../lib/conversation.ts'), 'utf8'),
    )?.[1]
    expect(server).toBeDefined()
    expect(web).toBe(server)
  })
})

describe('a line asked for by the page (its note button)', () => {
  it('chooses that line in "About" and puts the cursor in the box', () => {
    renderTab({ lines, lineRequest: { lineId: 'l2', n: 1 } })
    expect(screen.queryByText('The whole document')).toBeNull()
    expect(screen.getByText('Line 2 · Circular light')).toBeInTheDocument()
    expect(box()).toHaveFocus()
  })

  it('sends the message about that line without choosing it again', () => {
    renderTab({ lines, lineRequest: { lineId: 'l1', n: 1 } })
    fireEvent.change(box(), { target: { value: 'About the duct' } })
    fireEvent.click(sendButton())
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledWith({
      variables: { docType: 'requisition', docId: 'doc-1', body: 'About the duct', lineId: 'l1' },
    })
  })

  it('asks again on a new press of the same or another line, even after the person chose differently', () => {
    const view = renderTab({ lines, lineRequest: { lineId: 'l1', n: 1 } })
    fireEvent.click(screen.getByText('Line 1 · Cable duct'))
    fireEvent.mouseDown(screen.getByText('The whole document'))
    expect(screen.getByText('The whole document')).toBeInTheDocument()
    view.rerender(
      <ThemeProvider>
        <ConversationTab
          docType="requisition"
          docId="doc-1"
          actionLabel={labelOf}
          actionTone={toneOf}
          systemActor="System"
          lines={lines}
          lineRequest={{ lineId: 'l2', n: 2 }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByText('Line 2 · Circular light')).toBeInTheDocument()
    expect(screen.queryByText('The whole document')).toBeNull()
  })

  it('ignores a line the document does not have, and leaves the whole document chosen', () => {
    renderTab({ lines, lineRequest: { lineId: 'gone', n: 1 } })
    expect(screen.getByText('The whole document')).toBeInTheDocument()
  })

  it('changes nothing when no line was asked for', () => {
    renderTab({ lines })
    expect(screen.getByText('The whole document')).toBeInTheDocument()
    expect(box()).not.toHaveFocus()
  })
})
