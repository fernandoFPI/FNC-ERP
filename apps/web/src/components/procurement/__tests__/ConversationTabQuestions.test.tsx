// The questions of the Conversation tab (CONVERSATION_PLAN.md phase 2a, migration 347), rendered on its own with Apollo mocked: a
// question as a card with who is asked and where it stands, the buttons only the right person gets, the answer and the closing
// reason, the counts at the top, the open-questions filter, and the composer's second mode (a question to one person).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import i18n from '../../../i18n'
import type { ConversationEntry, ConversationPerson } from '../../../graphql/conversation'
import { ConversationTab } from '../ConversationTab'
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

interface MutationOptions {
  onCompleted?: () => void
  onError?: (e: Error) => void
}
const mutationFns = new Map<string, ReturnType<typeof vi.fn>>()
const mutationOptions = new Map<string, MutationOptions>()
const mutationFn = (name: string) => {
  let fn = mutationFns.get(name)
  if (!fn) {
    fn = vi.fn().mockResolvedValue({})
    mutationFns.set(name, fn)
  }
  return fn
}

const entry = (over: Partial<ConversationEntry> = {}): ConversationEntry => ({
  id: 'e1',
  source: 'message',
  kind: 'message',
  action: null,
  from_status: null,
  to_status: null,
  author_id: 'u1',
  author_name: 'Sara Hassan',
  author_position: null,
  body: 'Hello there',
  po_line_id: null,
  line_label: null,
  created_at: '2026-01-16T09:30:00.000Z',
  mine: false,
  ...over,
})
const question = (over: Partial<ConversationEntry> = {}) =>
  entry({
    id: 'q1',
    kind: 'question',
    body: 'Why this vendor?',
    asked_user_id: 'u2',
    asked_name: 'Omar Ali',
    question_status: 'open',
    can_answer: false,
    can_close: false,
    ...over,
  })

let feed: { data: unknown; loading: boolean }
function setFeed(entries: ConversationEntry[], extra: { open?: number; mine?: number } = {}) {
  feed = {
    data: {
      documentConversation: {
        entries,
        total: entries.length,
        truncated: false,
        unread: 0,
        open_questions: extra.open ?? 0,
        my_open_questions: extra.mine ?? 0,
      },
    },
    loading: false,
  }
}

const people: ConversationPerson[] = [
  { id: 'u2', name: 'Omar Ali', detail: 'Organizer' },
  { id: 'u3', name: 'Layla Nuaimi', detail: 'PO Admin' },
  { id: 'u4', name: 'Hana Kamal', detail: 'Took part' },
]
let participants: ConversationPerson[] | null = people
let askingNow = false

const labelOf = (a: string) => a
const toneOf = (): 'success' | 'danger' | 'info' => 'info'
const lines = [
  { id: 'l1', label: 'Line 1 · Cable duct' },
  { id: 'l2', label: 'Line 2 · Circular light' },
]

function renderTab(props: Partial<React.ComponentProps<typeof ConversationTab>> = {}) {
  return render(
    <ThemeProvider>
      <ConversationTab
        docType="purchase_order"
        docId="po-1"
        actionLabel={labelOf}
        actionTone={toneOf}
        systemActor="System"
        {...props}
      />
    </ThemeProvider>,
  )
}

const feedList = () => screen.getByRole('list', { name: 'Conversation' })
const questionCard = () => within(feedList()).getAllByRole('listitem')[0]
const box = () => screen.getByPlaceholderText(i18n.t('convo.placeholder'))
const askedWith = () =>
  mockUseQuery.mock.calls.filter(([doc]) => operationName(doc) === 'ConversationParticipants') as [
    unknown,
    { variables: unknown; skip?: boolean },
  ][]

beforeEach(() => {
  mutationFns.clear()
  mutationOptions.clear()
  addToast.mockClear()
  participants = people
  askingNow = false
  mockUseQuery.mockReset()
  mockUseMutation.mockReset()
  setFeed([])
  mockUseQuery.mockImplementation((doc: unknown) => {
    if (operationName(doc) === 'ConversationParticipants') {
      return { data: { conversationParticipants: participants }, loading: false }
    }
    return feed
  })
  mockUseMutation.mockImplementation((doc: unknown, opts?: unknown) => {
    const name = operationName(doc) ?? 'unknown'
    if (opts) mutationOptions.set(name, opts as MutationOptions)
    return [mutationFn(name), { loading: name === 'AskQuestion' && askingNow }]
  })
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('a question in the feed', () => {
  it('shows who asked, who is asked, the question and that it is open', () => {
    setFeed([question({ author_name: 'Sara Hassan' })], { open: 1 })
    renderTab()
    const card = within(questionCard())
    expect(card.getByText('Sara Hassan')).toBeInTheDocument()
    expect(card.getByText('Question')).toBeInTheDocument()
    expect(card.getByText('Why this vendor?')).toBeInTheDocument()
    expect(card.getByText('Asked of Omar Ali')).toBeInTheDocument()
    expect(card.getByText('Open')).toBeInTheDocument()
  })

  it('colours the kind tags: a question warns, an answer is good news', () => {
    setFeed([question(), entry({ id: 'a1', kind: 'answer', body: 'Yes', reply_to_id: 'q1' })])
    renderTab()
    const [q, a] = within(feedList()).getAllByRole('listitem')
    expect(within(q).getByText('Question')).toHaveStyle({ color: themes['light-flat'].warning })
    expect(within(a).getByText('Answer')).toHaveStyle({ color: themes['light-flat'].success })
  })

  it('says answered or closed once it is settled, in a different colour from open', () => {
    setFeed([
      question({ id: 'q1', question_status: 'answered' }),
      question({ id: 'q2', question_status: 'closed' }),
      question({ id: 'q3', question_status: 'open' }),
    ])
    renderTab()
    const [a, c, o] = within(feedList()).getAllByRole('listitem')
    const aw = within(a).getByText('Answered')
    const cl = within(c).getByText('Closed', { selector: 'span[style*="font-weight: 700"]' })
    const op = within(o).getByText('Open')
    expect(aw).toHaveStyle({ color: themes['light-flat'].success })
    expect(new Set([aw.style.color, cl.style.color, op.style.color]).size).toBe(3)
  })

  it('tags an answer and a closure, and draws them as ordinary bubbles with their text', () => {
    setFeed([
      entry({ id: 'a1', kind: 'answer', body: 'It was cheapest', reply_to_id: 'q1' }),
      entry({ id: 'c1', kind: 'closure', body: 'Person left', reply_to_id: 'q2' }),
    ])
    renderTab()
    const [a, c] = within(feedList()).getAllByRole('listitem')
    expect(within(a).getByText('Answer')).toBeInTheDocument()
    expect(within(a).getByText('It was cheapest')).toBeInTheDocument()
    expect(within(c).getByText('Closed')).toBeInTheDocument()
    expect(within(c).getByText('Person left')).toBeInTheDocument()
    // neither is a question: no "Asked of", no buttons
    expect(screen.queryByText(/^Asked of/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
  })

  it('keeps the line a question is about', () => {
    setFeed([question({ line_label: 'Line 2 · Circular light' })])
    renderTab()
    expect(within(questionCard()).getByText('Line 2 · Circular light')).toBeInTheDocument()
  })
})

describe('who gets the buttons', () => {
  it('gives the person asked Answer and nothing else', () => {
    setFeed([question({ can_answer: true })])
    renderTab()
    expect(within(questionCard()).getByRole('button', { name: 'Answer' })).toBeInTheDocument()
    expect(within(questionCard()).queryByRole('button', { name: 'Close question' })).toBeNull()
  })

  it('gives an administrator Close question and nothing else', () => {
    setFeed([question({ can_close: true })])
    renderTab()
    expect(
      within(questionCard()).getByRole('button', { name: 'Close question' }),
    ).toBeInTheDocument()
    expect(within(questionCard()).queryByRole('button', { name: 'Answer' })).toBeNull()
  })

  it('gives both to someone who is both, and neither to anyone else', () => {
    setFeed([question({ can_answer: true, can_close: true })])
    const view = renderTab()
    expect(within(questionCard()).getByRole('button', { name: 'Answer' })).toBeInTheDocument()
    expect(
      within(questionCard()).getByRole('button', { name: 'Close question' }),
    ).toBeInTheDocument()
    view.unmount()
    setFeed([question({ can_answer: false, can_close: false })])
    renderTab()
    expect(within(questionCard()).queryByRole('button')).toBeNull()
  })

  it('does not trust a settled question to still be answerable', () => {
    // the server says no; the page draws exactly what it says
    setFeed([question({ question_status: 'answered', can_answer: false, can_close: false })])
    renderTab()
    expect(within(questionCard()).queryByRole('button')).toBeNull()
  })
})

describe('answering', () => {
  const open = () => {
    setFeed([question({ can_answer: true })])
    renderTab()
    fireEvent.click(within(questionCard()).getByRole('button', { name: 'Answer' }))
  }
  const answerBox = () =>
    within(questionCard()).getByPlaceholderText(i18n.t('convo.answerPlaceholder'))
  const sendAnswer = () => within(questionCard()).getByRole('button', { name: 'Send answer' })

  it('opens a box under the question and hides the buttons while it is open', () => {
    open()
    expect(answerBox()).toBeInTheDocument()
    expect(within(questionCard()).queryByRole('button', { name: 'Answer' })).toBeNull()
    expect(sendAnswer()).toBeDisabled()
  })

  it('sends the trimmed answer for THIS question', () => {
    open()
    fireEvent.change(answerBox(), { target: { value: '  It was the cheapest  ' } })
    expect(sendAnswer()).toBeEnabled()
    fireEvent.click(sendAnswer())
    expect(mutationFn('AnswerQuestion')).toHaveBeenCalledTimes(1)
    expect(mutationFn('AnswerQuestion')).toHaveBeenCalledWith({
      variables: { questionId: 'q1', body: 'It was the cheapest' },
    })
    expect(mutationFn('CloseQuestion')).not.toHaveBeenCalled()
  })

  it('cannot send spaces only, or more than the limit, and says so', () => {
    open()
    fireEvent.change(answerBox(), { target: { value: '   ' } })
    expect(sendAnswer()).toBeDisabled()
    fireEvent.change(answerBox(), { target: { value: 'a'.repeat(2001) } })
    expect(sendAnswer()).toBeDisabled()
    expect(
      screen.getByText('The message is 2001 characters, the limit is 2000.'),
    ).toBeInTheDocument()
    fireEvent.change(answerBox(), { target: { value: 'a'.repeat(2000) } })
    expect(sendAnswer()).toBeEnabled()
  })

  it('cancel closes the box, forgets the text and sends nothing', () => {
    open()
    fireEvent.change(answerBox(), { target: { value: 'half an answer' } })
    fireEvent.click(within(questionCard()).getByRole('button', { name: 'Cancel' }))
    expect(
      within(questionCard()).queryByPlaceholderText(i18n.t('convo.answerPlaceholder')),
    ).toBeNull()
    expect(mutationFn('AnswerQuestion')).not.toHaveBeenCalled()
    fireEvent.click(within(questionCard()).getByRole('button', { name: 'Answer' }))
    expect(answerBox()).toHaveValue('')
  })

  it('closes the box once the answer is saved, and keeps it with the text when the server refuses', () => {
    open()
    fireEvent.change(answerBox(), { target: { value: 'My answer' } })
    act(() => {
      mutationOptions
        .get('AnswerQuestion')
        ?.onError?.(new Error('This question has already been settled'))
    })
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'This question has already been settled',
    })
    expect(answerBox()).toHaveValue('My answer')
    act(() => {
      mutationOptions.get('AnswerQuestion')?.onCompleted?.()
    })
    expect(
      within(questionCard()).queryByPlaceholderText(i18n.t('convo.answerPlaceholder')),
    ).toBeNull()
  })

  it('refetches the conversation and the summary after an answer', () => {
    open()
    const opts = mockUseMutation.mock.calls.find(
      ([doc]) => operationName(doc) === 'AnswerQuestion',
    )?.[1] as {
      refetchQueries: { query: unknown; variables: unknown }[]
    }
    const names = opts.refetchQueries.map((q) => operationName(q.query)).sort()
    expect(names).toEqual(['DocumentConversation', 'DocumentConversationSummary'])
    expect(
      opts.refetchQueries.every(
        (q) =>
          JSON.stringify(q.variables) ===
          JSON.stringify({ docType: 'purchase_order', docId: 'po-1' }),
      ),
    ).toBe(true)
  })
})

describe('closing', () => {
  const open = () => {
    setFeed([question({ can_close: true })])
    renderTab()
    fireEvent.click(within(questionCard()).getByRole('button', { name: 'Close question' }))
  }
  const reasonBox = () =>
    within(questionCard()).getByPlaceholderText(i18n.t('convo.reasonPlaceholder'))
  const sendClose = () => within(questionCard()).getByRole('button', { name: 'Close question' })

  it('asks why, with its own words, and sends the trimmed reason as the reason', () => {
    open()
    expect(within(questionCard()).getByText('Why is it being closed?')).toBeInTheDocument()
    expect(sendClose()).toBeDisabled()
    fireEvent.change(reasonBox(), { target: { value: '  The person has left  ' } })
    fireEvent.click(sendClose())
    expect(mutationFn('CloseQuestion')).toHaveBeenCalledWith({
      variables: { questionId: 'q1', reason: 'The person has left' },
    })
    expect(mutationFn('AnswerQuestion')).not.toHaveBeenCalled()
  })

  it('needs a reason, and shows the server sentence if it is refused', () => {
    open()
    fireEvent.change(reasonBox(), { target: { value: '  ' } })
    expect(sendClose()).toBeDisabled()
    fireEvent.change(reasonBox(), { target: { value: 'Done' } })
    act(() => {
      mutationOptions
        .get('CloseQuestion')
        ?.onError?.(new Error('Only an administrator can close a question'))
    })
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Only an administrator can close a question',
    })
    expect(reasonBox()).toHaveValue('Done')
    act(() => {
      mutationOptions.get('CloseQuestion')?.onCompleted?.()
    })
    expect(
      within(questionCard()).queryByPlaceholderText(i18n.t('convo.reasonPlaceholder')),
    ).toBeNull()
  })

  it('opens one box at a time: closing one question and answering another do not share text', () => {
    setFeed([
      question({ id: 'q1', can_answer: true }),
      question({ id: 'q2', body: 'Second?', can_answer: true }),
    ])
    renderTab()
    const [first, second] = within(feedList()).getAllByRole('listitem')
    fireEvent.click(within(first).getByRole('button', { name: 'Answer' }))
    fireEvent.change(within(first).getByPlaceholderText(i18n.t('convo.answerPlaceholder')), {
      target: { value: 'for the first' },
    })
    fireEvent.click(within(second).getByRole('button', { name: 'Answer' }))
    expect(within(first).queryByPlaceholderText(i18n.t('convo.answerPlaceholder'))).toBeNull()
    expect(within(second).getByPlaceholderText(i18n.t('convo.answerPlaceholder'))).toHaveValue('')
  })
})

describe('the counts at the top and the filter', () => {
  it('says how many questions are open and how many wait for the viewer', () => {
    setFeed([question()], { open: 3, mine: 2 })
    renderTab()
    const status = screen.getByRole('status')
    expect(within(status).getByText('Open questions: 3')).toBeInTheDocument()
    expect(within(status).getByText('Waiting for you: 2')).toBeInTheDocument()
  })

  it('leaves out "waiting for you" when nothing waits for the viewer, and the whole line when nothing is open', () => {
    setFeed([question()], { open: 1, mine: 0 })
    const view = renderTab()
    expect(screen.getByText('Open questions: 1')).toBeInTheDocument()
    expect(screen.queryByText(/Waiting for you/)).toBeNull()
    view.unmount()
    setFeed([entry()], { open: 0, mine: 0 })
    renderTab()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('filters to the open questions: not messages, not answered or closed ones', () => {
    setFeed([
      entry({ id: 'm1', body: 'Just a message' }),
      question({ id: 'q1', body: 'Open one' }),
      question({ id: 'q2', body: 'Answered one', question_status: 'answered' }),
      question({ id: 'q3', body: 'Closed one', question_status: 'closed' }),
    ])
    renderTab()
    expect(within(feedList()).getAllByRole('listitem')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Open questions' }))
    const items = within(feedList()).getAllByRole('listitem')
    expect(items).toHaveLength(1)
    expect(within(items[0]).getByText('Open one')).toBeInTheDocument()
  })

  it('says so when the filter has nothing to show', () => {
    setFeed([entry()])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Open questions' }))
    expect(screen.queryByRole('list', { name: 'Conversation' })).toBeNull()
  })
})

describe('asking a question', () => {
  const toQuestion = () => fireEvent.click(screen.getByRole('button', { name: 'Question' }))
  const askButton = () => screen.getByRole('button', { name: 'Ask' })

  it('starts as a message: no person to choose, nobody asked for, and the participants are not requested', () => {
    renderTab()
    expect(screen.queryByText('Choose a person')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(askedWith().every(([, o]) => o.skip === true)).toBe(true)
  })

  it('switches to a question: a person to choose, an Ask button, and the participants of THIS document are requested', () => {
    renderTab({ docType: 'requisition', docId: 'req-9' })
    toQuestion()
    expect(screen.getByText('Choose a person')).toBeInTheDocument()
    expect(askButton()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()
    const last = askedWith().at(-1) ?? []
    expect(last[1]).toMatchObject({
      variables: { docType: 'requisition', docId: 'req-9' },
      skip: false,
    })
  })

  it('lists the people with why they are there, in the person’s own words', () => {
    renderTab()
    toQuestion()
    fireEvent.click(screen.getByText('Choose a person'))
    expect(screen.getByText('Omar Ali · Organizer')).toBeInTheDocument()
    expect(screen.getByText('Layla Nuaimi · PO Admin')).toBeInTheDocument()
    expect(screen.getByText('Hana Kamal · Took part')).toBeInTheDocument()
  })

  it('says nobody can be asked when the list is empty', () => {
    participants = []
    renderTab()
    toQuestion()
    expect(screen.getByText('Nobody else can be asked here')).toBeInTheDocument()
  })

  it('cannot ask without a person or without text', () => {
    renderTab()
    toQuestion()
    expect(askButton()).toBeDisabled()
    fireEvent.change(box(), { target: { value: 'Why?' } })
    expect(askButton()).toBeDisabled()
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    expect(askButton()).toBeEnabled()
    fireEvent.change(box(), { target: { value: '   ' } })
    expect(askButton()).toBeDisabled()
  })

  it('sends the question to the chosen person with the trimmed text, and never as a message', () => {
    renderTab({ lines })
    toQuestion()
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Layla Nuaimi · PO Admin'))
    fireEvent.change(box(), { target: { value: '  Is the price right?  ' } })
    fireEvent.click(askButton())
    expect(mutationFn('AskQuestion')).toHaveBeenCalledTimes(1)
    expect(mutationFn('AskQuestion')).toHaveBeenCalledWith({
      variables: {
        docType: 'purchase_order',
        docId: 'po-1',
        askedUserId: 'u3',
        body: 'Is the price right?',
        lineId: null,
      },
    })
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
  })

  it('can be about one line', () => {
    renderTab({ lines })
    toQuestion()
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    fireEvent.click(screen.getByText('The whole document'))
    fireEvent.mouseDown(screen.getByText('Line 2 · Circular light'))
    fireEvent.change(box(), { target: { value: 'Is this one needed?' } })
    fireEvent.click(askButton())
    expect(mutationFn('AskQuestion')).toHaveBeenCalledWith({
      variables: expect.objectContaining({ askedUserId: 'u2', lineId: 'l2' }) as unknown,
    })
  })

  it('clears the text, the line and the person once it is saved, and keeps them when it is refused', () => {
    renderTab({ lines })
    toQuestion()
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    fireEvent.change(box(), { target: { value: 'Still here?' } })
    act(() => {
      mutationOptions
        .get('AskQuestion')
        ?.onError?.(
          new Error(
            'That person cannot be asked here: they are not involved in this document or cannot open it',
          ),
        )
    })
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message:
        'That person cannot be asked here: they are not involved in this document or cannot open it',
    })
    expect(box()).toHaveValue('Still here?')
    act(() => {
      mutationOptions.get('AskQuestion')?.onCompleted?.()
    })
    expect(box()).toHaveValue('')
    expect(screen.getByText('Choose a person')).toBeInTheDocument()
  })

  it('refetches the conversation and the summary after asking', () => {
    renderTab()
    const opts = mockUseMutation.mock.calls.find(
      ([doc]) => operationName(doc) === 'AskQuestion',
    )?.[1] as {
      refetchQueries: { query: unknown }[]
    }
    // a question can be about a line, so the page's note counts are refreshed too
    expect(opts.refetchQueries.map((q) => operationName(q.query)).sort()).toEqual([
      'DocumentConversation',
      'DocumentConversationSummary',
      'POLineComments',
    ])
  })

  it('cannot ask again while a question is on its way', () => {
    askingNow = true
    renderTab()
    toQuestion()
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    fireEvent.change(box(), { target: { value: 'Already asking' } })
    const button = screen.getByRole('button', { name: /ask/i })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(mutationFn('AskQuestion')).not.toHaveBeenCalled()
  })

  it('goes back to a plain message with the Message chip, and Send posts it', () => {
    renderTab()
    toQuestion()
    fireEvent.click(screen.getByRole('button', { name: 'Message' }))
    fireEvent.change(box(), { target: { value: 'Just saying' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledTimes(1)
    expect(mutationFn('AskQuestion')).not.toHaveBeenCalled()
  })

  it('labels the box for a question differently', () => {
    renderTab()
    expect(screen.getByText('Write a message')).toBeInTheDocument()
    toQuestion()
    expect(screen.getByText('Write your question')).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('says why each person is on the list in Arabic', async () => {
    await i18n.changeLanguage('ar')
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: i18n.t('convo.modeQuestion') }))
    fireEvent.click(screen.getByText(i18n.t('convo.choosePerson')))
    expect(screen.getByText(`Omar Ali · ${i18n.t('convo.personOrganizer')}`)).toBeInTheDocument()
    expect(screen.getByText(`Layla Nuaimi · ${i18n.t('convo.personPoAdmin')}`)).toBeInTheDocument()
    expect(i18n.t('convo.personOrganizer')).not.toBe('Organizer')
  })

  it('draws the counts, the tags and the composer in Arabic with no raw key', async () => {
    await i18n.changeLanguage('ar')
    setFeed([question({ can_answer: true })], { open: 2, mine: 1 })
    renderTab()
    const text = document.body.textContent
    expect(text).not.toMatch(/convo\./)
    expect(text).toContain('الأسئلة المفتوحة: 2')
    expect(text).toContain('بانتظارك: 1')
    expect(text).toContain('موجّه إلى Omar Ali')
    expect(text).toContain('أجب')
  })
})
