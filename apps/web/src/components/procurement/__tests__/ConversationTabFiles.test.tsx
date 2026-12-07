// Files in the Conversation tab (CONVERSATION_PLAN.md phase 2b, migration 349): choosing files for a message and for an answer,
// uploading them first and sending their ids with the message, what happens when an upload or the message is refused, and the
// files shown on a message with a way to open each. Apollo and the uploader are mocked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import type { ConversationAttachment, ConversationEntry } from '../../../graphql/conversation'
import { ConversationTab } from '../ConversationTab'
import { operationName } from './conversationFixtures'

const mockUseQuery = vi.fn<unknown[], unknown>()
const mockUseMutation = vi.fn<unknown[], unknown>()
const getUrl = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (...args: unknown[]): unknown => mockUseMutation(...args),
    useLazyQuery: () => [getUrl],
  }
})

const uploadFile = vi.fn<[File], Promise<string>>()
vi.mock('../../../hooks/useReceiptUpload', () => ({
  useReceiptUpload: () => uploadFile,
}))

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
  id: 'm1',
  source: 'message',
  kind: 'message',
  action: null,
  from_status: null,
  to_status: null,
  author_id: 'u1',
  author_name: 'Sara Hassan',
  author_position: null,
  body: 'Here it is',
  po_line_id: null,
  line_label: null,
  created_at: '2026-01-16T09:30:00.000Z',
  mine: false,
  attachments: [],
  ...over,
})
const attachment = (over: Partial<ConversationAttachment> = {}): ConversationAttachment => ({
  id: 'a1',
  file_id: 'f1',
  filename: 'quote.pdf',
  mime_type: 'application/pdf',
  size_bytes: 2048,
  ...over,
})
let feed: { data: unknown; loading: boolean }
const setFeed = (entries: ConversationEntry[]) => {
  feed = {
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
  }
}

function renderTab() {
  return render(
    <ThemeProvider>
      <ConversationTab
        docType="purchase_order"
        docId="po-1"
        actionLabel={(a) => a}
        actionTone={() => 'info'}
        systemActor="System"
      />
    </ThemeProvider>,
  )
}

function sized(name: string, size: number): File {
  const f = new File(['x'], name, { type: 'application/pdf' })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
// the composer's picker is the last on the page; an answer box opens inside the feed, above it, so it is the first
const pick = (...files: File[]) => {
  const inputs = screen.getAllByTestId('convo-file-input')
  fireEvent.change(inputs[inputs.length - 1], { target: { files } })
}
const pickForAnswer = (...files: File[]) => {
  fireEvent.change(screen.getAllByTestId('convo-file-input')[0], { target: { files } })
}
const box = () => screen.getByPlaceholderText(i18n.t('convo.placeholder'))
const send = () => screen.getByRole('button', { name: 'Send' })

beforeEach(() => {
  mutationFns.clear()
  mutationOptions.clear()
  addToast.mockClear()
  getUrl.mockReset()
  uploadFile.mockReset()
  uploadFile.mockImplementation((f) => Promise.resolve(`id-of-${f.name}`))
  mockUseQuery.mockReset()
  mockUseMutation.mockReset()
  setFeed([])
  mockUseQuery.mockImplementation(() => feed)
  mockUseMutation.mockImplementation((doc: unknown, opts?: unknown) => {
    const name = operationName(doc) ?? 'unknown'
    if (opts) mutationOptions.set(name, opts as MutationOptions)
    return [mutationFn(name), { loading: false }]
  })
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('files on a message in the feed', () => {
  it('lists each file with its name and size, in a named list', () => {
    setFeed([
      entry({
        attachments: [
          attachment(),
          attachment({
            id: 'a2',
            file_id: 'f2',
            filename: 'site.jpg',
            size_bytes: 3 * 1024 * 1024,
          }),
        ],
      }),
    ])
    renderTab()
    const list = screen.getByRole('list', { name: 'Attached files' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('quote.pdf')).toBeInTheDocument()
    expect(within(items[0]).getByText('2 KB')).toBeInTheDocument()
    expect(within(items[1]).getByText('3.0 MB')).toBeInTheDocument()
  })

  it('draws no list for a message with no files, and tolerates a missing field', () => {
    setFeed([
      entry({ attachments: [] }),
      entry({ id: 'm2', attachments: null }),
      entry({ id: 'm3', attachments: undefined }),
    ])
    renderTab()
    expect(screen.queryByRole('list', { name: 'Attached files' })).toBeNull()
  })

  it('asks for a download link for THAT file and opens it', async () => {
    getUrl.mockResolvedValue({
      data: { fileDownloadUrl: { downloadUrl: 'https://files.example/q.pdf' } },
    })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    setFeed([entry({ attachments: [attachment({ file_id: 'file-42' })] })])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /quote\.pdf/ }))
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1)
    })
    expect(getUrl).toHaveBeenCalledWith({ variables: { fileId: 'file-42' } })
    click.mockRestore()
  })

  it('shows the server’s sentence, or its own, when the link cannot be had', async () => {
    getUrl.mockRejectedValueOnce(new Error('File not found'))
    setFeed([entry({ attachments: [attachment()] })])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: /quote\.pdf/ }))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({ type: 'error', message: 'File not found' })
    })
    getUrl.mockResolvedValueOnce({ data: undefined })
    fireEvent.click(screen.getByRole('button', { name: /quote\.pdf/ }))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'The file could not be opened. Try again.',
      })
    })
  })

  it('draws the files of a question and an answer too', () => {
    setFeed([
      entry({
        id: 'q1',
        kind: 'question',
        asked_name: 'Omar',
        question_status: 'open',
        attachments: [attachment({ filename: 'question.png' })],
      }),
      entry({
        id: 'a1',
        kind: 'answer',
        attachments: [attachment({ id: 'a9', filename: 'answer.pdf' })],
      }),
    ])
    renderTab()
    expect(screen.getByText('question.png')).toBeInTheDocument()
    expect(screen.getByText('answer.pdf')).toBeInTheDocument()
  })
})

describe('choosing files for a message', () => {
  it('shows each chosen file with a way to remove it, and sends nothing yet', () => {
    renderTab()
    pick(sized('a.pdf', 1500), sized('b.pdf', 2 * 1024 * 1024))
    expect(screen.getByText('a.pdf')).toBeInTheDocument()
    expect(screen.getByText('2.0 MB')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.pdf' }))
    expect(screen.queryByText('a.pdf')).toBeNull()
    expect(screen.getByText('b.pdf')).toBeInTheDocument()
    expect(uploadFile).not.toHaveBeenCalled()
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
  })

  it('counts the same file picked twice once', () => {
    renderTab()
    pick(sized('a.pdf', 10))
    pick(sized('a.pdf', 10))
    expect(screen.getAllByText('a.pdf')).toHaveLength(1)
  })

  it('refuses a file over 10 MB by name and keeps what was chosen', () => {
    renderTab()
    pick(sized('keep.pdf', 10))
    pick(sized('huge.pdf', 10 * 1024 * 1024 + 1))
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: '"huge.pdf" is larger than 10 MB',
    })
    expect(screen.queryByText('huge.pdf')).toBeNull()
    expect(screen.getByText('keep.pdf')).toBeInTheDocument()
  })

  it('refuses a sixth file, adds none of that pick, and disables the button at five', () => {
    renderTab()
    pick(...Array.from({ length: 5 }, (_, i) => sized(`f${i}.pdf`, 10 + i)))
    expect(screen.getByRole('button', { name: 'Attach files' })).toBeDisabled()
    pick(sized('sixth.pdf', 99))
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Attach at most 5 files to one message',
    })
    expect(screen.queryByText('sixth.pdf')).toBeNull()
  })

  it('opens the file chooser from the Attach files button', () => {
    renderTab()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Attach files' }))
    expect(click).toHaveBeenCalledTimes(1)
    click.mockRestore()
  })
})

describe('sending a message with files', () => {
  it('uploads each file first, then sends the message with their ids, in the order chosen', async () => {
    renderTab()
    fireEvent.change(box(), { target: { value: '  See attached  ' } })
    pick(sized('a.pdf', 10), sized('b.pdf', 20))
    fireEvent.click(send())
    await waitFor(() => {
      expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledTimes(1)
    })
    expect(uploadFile.mock.calls.map(([f]) => f.name)).toEqual(['a.pdf', 'b.pdf'])
    expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledWith({
      variables: {
        docType: 'purchase_order',
        docId: 'po-1',
        body: 'See attached',
        lineId: null,
        fileIds: ['id-of-a.pdf', 'id-of-b.pdf'],
      },
    })
  })

  it('sends no fileIds at all when nothing was chosen, and does not upload', () => {
    renderTab()
    fireEvent.change(box(), { target: { value: 'Just text' } })
    fireEvent.click(send())
    expect(uploadFile).not.toHaveBeenCalled()
    const vars = (
      mutationFn('PostDocumentMessage').mock.calls[0][0] as { variables: Record<string, unknown> }
    ).variables
    expect('fileIds' in vars).toBe(false)
  })

  it('is busy while uploading: the button is disabled and a second click sends nothing', async () => {
    let finish: (id: string) => void = () => undefined
    uploadFile.mockImplementationOnce(() => new Promise<string>((r) => (finish = r)))
    renderTab()
    fireEvent.change(box(), { target: { value: 'Slow' } })
    pick(sized('a.pdf', 10))
    fireEvent.click(send())
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /send/i })).toBeDisabled()
    })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Remove a.pdf' })).toBeDisabled()
    await act(async () => {
      finish('id-late')
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(mutationFn('PostDocumentMessage')).toHaveBeenCalledTimes(1)
    })
  })

  it('sends nothing when an upload fails, shows the reason and keeps the text and the files', async () => {
    uploadFile.mockRejectedValueOnce(new Error('File type not allowed'))
    renderTab()
    fireEvent.change(box(), { target: { value: 'Will not go' } })
    pick(sized('a.exe', 10))
    fireEvent.click(send())
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({ type: 'error', message: 'File type not allowed' })
    })
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
    expect(box()).toHaveValue('Will not go')
    expect(screen.getByText('a.exe')).toBeInTheDocument()
    // and the person can try again: the button is free
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('stops at the first failing upload and uploads no later file', async () => {
    uploadFile.mockRejectedValueOnce(new Error('Nope'))
    renderTab()
    fireEvent.change(box(), { target: { value: 'x' } })
    pick(sized('a.pdf', 10), sized('b.pdf', 20))
    fireEvent.click(send())
    await waitFor(() => {
      expect(addToast).toHaveBeenCalled()
    })
    expect(uploadFile).toHaveBeenCalledTimes(1)
  })

  it('clears the files with the text once the message is saved, and keeps them when it is refused', async () => {
    renderTab()
    fireEvent.change(box(), { target: { value: 'Message' } })
    pick(sized('a.pdf', 10))
    fireEvent.click(send())
    await waitFor(() => {
      expect(mutationFn('PostDocumentMessage')).toHaveBeenCalled()
    })
    act(() => {
      mutationOptions
        .get('PostDocumentMessage')
        ?.onError?.(new Error('Not authorized to open this conversation'))
    })
    expect(screen.getByText('a.pdf')).toBeInTheDocument()
    act(() => {
      mutationOptions.get('PostDocumentMessage')?.onCompleted?.()
    })
    expect(screen.queryByText('a.pdf')).toBeNull()
    expect(box()).toHaveValue('')
  })

  it('clears the files once a question is saved', async () => {
    mockUseQuery.mockImplementation((doc: unknown) =>
      operationName(doc) === 'ConversationParticipants'
        ? {
            data: {
              conversationParticipants: [{ id: 'u2', name: 'Omar Ali', detail: 'Organizer' }],
            },
            loading: false,
          }
        : feed,
    )
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Question' }))
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    fireEvent.change(box(), { target: { value: 'Is this right?' } })
    pick(sized('drawing.pdf', 10))
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => {
      expect(mutationFn('AskQuestion')).toHaveBeenCalled()
    })
    act(() => {
      mutationOptions.get('AskQuestion')?.onCompleted?.()
    })
    expect(screen.queryByText('drawing.pdf')).toBeNull()
  })

  it('sends files with a question too', async () => {
    mockUseQuery.mockImplementation((doc: unknown) =>
      operationName(doc) === 'ConversationParticipants'
        ? {
            data: {
              conversationParticipants: [{ id: 'u2', name: 'Omar Ali', detail: 'Organizer' }],
            },
            loading: false,
          }
        : feed,
    )
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Question' }))
    fireEvent.click(screen.getByText('Choose a person'))
    fireEvent.mouseDown(screen.getByText('Omar Ali · Organizer'))
    fireEvent.change(box(), { target: { value: 'Is this right?' } })
    pick(sized('drawing.pdf', 10))
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => {
      expect(mutationFn('AskQuestion')).toHaveBeenCalledTimes(1)
    })
    expect(mutationFn('AskQuestion')).toHaveBeenCalledWith({
      variables: expect.objectContaining({
        askedUserId: 'u2',
        fileIds: ['id-of-drawing.pdf'],
      }) as unknown,
    })
    expect(mutationFn('PostDocumentMessage')).not.toHaveBeenCalled()
  })
})

describe('answering with files', () => {
  const open = () => {
    setFeed([
      entry({
        id: 'q1',
        kind: 'question',
        body: 'Why?',
        asked_name: 'Omar',
        question_status: 'open',
        can_answer: true,
        can_close: true,
      }),
    ])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
  }

  it('lets the answer carry files, uploaded before it is sent', async () => {
    open()
    fireEvent.change(screen.getByPlaceholderText(i18n.t('convo.answerPlaceholder')), {
      target: { value: 'Because' },
    })
    pickForAnswer(sized('proof.pdf', 10))
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
    await waitFor(() => {
      expect(mutationFn('AnswerQuestion')).toHaveBeenCalledTimes(1)
    })
    expect(mutationFn('AnswerQuestion')).toHaveBeenCalledWith({
      variables: { questionId: 'q1', body: 'Because', fileIds: ['id-of-proof.pdf'] },
    })
  })

  it('cannot send the answer again while its files are uploading', async () => {
    let finish: (id: string) => void = () => undefined
    uploadFile.mockImplementationOnce(
      () =>
        new Promise<string>((r) => {
          finish = r
        }),
    )
    open()
    fireEvent.change(screen.getByPlaceholderText(i18n.t('convo.answerPlaceholder')), {
      target: { value: 'Because' },
    })
    pickForAnswer(sized('proof.pdf', 10))
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /send answer/i })).toBeDisabled()
    })
    fireEvent.click(screen.getByRole('button', { name: /send answer/i }))
    expect(uploadFile).toHaveBeenCalledTimes(1)
    await act(async () => {
      finish('id-late')
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(mutationFn('AnswerQuestion')).toHaveBeenCalledTimes(1)
    })
  })

  it('sends no fileIds with an answer that has no files', () => {
    open()
    fireEvent.change(screen.getByPlaceholderText(i18n.t('convo.answerPlaceholder')), {
      target: { value: 'Because' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
    expect(mutationFn('AnswerQuestion')).toHaveBeenCalledWith({
      variables: { questionId: 'q1', body: 'Because' },
    })
  })

  it('closing a question takes no files and sends none', () => {
    setFeed([
      entry({
        id: 'q1',
        kind: 'question',
        asked_name: 'Omar',
        question_status: 'open',
        can_close: true,
      }),
    ])
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Close question' }))
    // only the composer's own picker is on the page, not one under the closing box
    expect(screen.getAllByTestId('convo-file-input')).toHaveLength(1)
    fireEvent.change(screen.getByPlaceholderText(i18n.t('convo.reasonPlaceholder')), {
      target: { value: 'Gone' },
    })
    const closeButtons = screen.getAllByRole('button', { name: 'Close question' })
    fireEvent.click(closeButtons[closeButtons.length - 1])
    expect(mutationFn('CloseQuestion')).toHaveBeenCalledWith({
      variables: { questionId: 'q1', reason: 'Gone' },
    })
  })

  it('forgets the answer’s files when the box is cancelled', () => {
    open()
    pickForAnswer(sized('proof.pdf', 10))
    expect(screen.getByText('proof.pdf')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
    expect(screen.queryByText('proof.pdf')).toBeNull()
  })

  it('keeps the message files and the answer files apart', () => {
    open()
    expect(screen.getAllByTestId('convo-file-input')).toHaveLength(2)
    pick(sized('for-message.pdf', 10))
    pickForAnswer(sized('for-answer.pdf', 10))
    fireEvent.change(screen.getByPlaceholderText(i18n.t('convo.answerPlaceholder')), {
      target: { value: 'Because' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
    return waitFor(() => {
      expect(mutationFn('AnswerQuestion')).toHaveBeenCalledWith({
        variables: { questionId: 'q1', body: 'Because', fileIds: ['id-of-for-answer.pdf'] },
      })
    })
  })
})

describe('in Arabic', () => {
  it('draws the picker and the file list in Arabic with no raw key', async () => {
    await i18n.changeLanguage('ar')
    setFeed([entry({ attachments: [attachment()] })])
    renderTab()
    pick(sized('a.pdf', 10))
    const text = document.body.textContent
    expect(text).not.toMatch(/convo\./)
    expect(screen.getByRole('button', { name: i18n.t('convo.attachFiles') })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: i18n.t('convo.removeFile', { name: 'a.pdf' }) }),
    ).toBeInTheDocument()
    expect(screen.getByRole('list', { name: i18n.t('convo.filesLabel') })).toBeInTheDocument()
    expect(i18n.t('convo.attachFiles')).not.toBe('Attach files')
  })
})
