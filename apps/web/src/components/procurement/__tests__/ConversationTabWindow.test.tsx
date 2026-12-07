// The conversation in a window of its own (CONVERSATION_PLAN.md phase 3): the "Open in a window" button, the floating window it
// tries first and the pop-up it falls back to, and what a detached tab does differently: it names its window with the number and
// the unread count, and marks the conversation read only while its window is the one being looked at.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import type { ConversationEntry } from '../../../graphql/conversation'
import { ConversationTab } from '../ConversationTab'
import { operationName } from './conversationFixtures'

const h = vi.hoisted(() => ({
  pip: { win: null as Window | null, open: vi.fn<[], Promise<boolean>>() },
  phone: false,
  openWindow: vi.fn<[string, string, { asTab?: boolean }?], Window | null>(),
  active: true,
}))

const mockUseQuery = vi.fn<unknown[], unknown>()
const markRead = vi.fn().mockResolvedValue({})
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (doc: unknown) => [
      operationName(doc) === 'MarkConversationRead' ? markRead : vi.fn(),
      { loading: false },
    ],
    useLazyQuery: () => [vi.fn()],
  }
})
vi.mock('../../../hooks/useReceiptUpload', () => ({ useReceiptUpload: () => vi.fn() }))
vi.mock('../../../hooks/usePhotoPip', () => ({ usePhotoPip: () => h.pip }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({ isPhone: h.phone, isTablet: false, isDesktop: !h.phone }),
}))
vi.mock('../../../hooks/useWindowActive', () => ({ useWindowActive: () => h.active }))
vi.mock('../../../lib/conversationWindow', () => ({
  openConversationWindow: (...a: [string, string, { asTab?: boolean }?]) => h.openWindow(...a),
}))
const addToast = vi.fn()
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))

const msg = (id: string): ConversationEntry => ({
  id,
  source: 'message',
  kind: 'message',
  action: null,
  from_status: null,
  to_status: null,
  author_id: 'u2',
  author_name: 'Omar',
  author_position: null,
  body: 'Hello',
  po_line_id: null,
  line_label: null,
  created_at: '2026-01-16T09:30:00.000Z',
  mine: false,
  attachments: [],
  flags: [],
})
function setFeed(unread: number, docNumber: string | null = 'PO-2026-0007') {
  mockUseQuery.mockImplementation((doc: unknown) => ({
    data:
      operationName(doc) === 'DocumentConversation'
        ? {
            documentConversation: {
              doc_number: docNumber,
              entries: [msg('m1')],
              total: 1,
              truncated: false,
              unread,
              open_questions: 0,
              my_open_questions: 0,
            },
          }
        : undefined,
    loading: false,
  }))
}

function renderTab(props: Partial<React.ComponentProps<typeof ConversationTab>> = {}) {
  return render(
    <ThemeProvider>
      <ConversationTab
        docType="purchase_order"
        docId="po-1"
        actionLabel={(a) => a}
        actionTone={() => 'info'}
        systemActor="System"
        {...props}
      />
    </ThemeProvider>,
  )
}
const must = <T,>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('missing')
  return v
}
const button = () => screen.queryByRole('button', { name: 'Open in a window' })
const fakeWindow = () => {
  const doc = document.implementation.createHTMLDocument('')
  return { document: doc, close: vi.fn() } as unknown as Window
}

beforeEach(() => {
  mockUseQuery.mockReset()
  markRead.mockClear()
  addToast.mockClear()
  h.pip.win = null
  h.pip.open.mockReset()
  h.phone = false
  h.active = true
  h.openWindow.mockReset()
  setFeed(0)
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('the Open in a window button', () => {
  it('is in the header of the tab in the page, with a hint', () => {
    renderTab()
    expect(button()).toBeInTheDocument()
    expect(button()?.closest('span')).toHaveAttribute('title', i18n.t('convo.openInWindowHint'))
  })

  it('is not in the detached tab itself', () => {
    renderTab({ inWindow: true, win: fakeWindow() })
    expect(button()).toBeNull()
  })

  it('opens the floating window first, and no pop-up when that works', async () => {
    h.pip.open.mockResolvedValue(true)
    renderTab()
    fireEvent.click(must(button()))
    await waitFor(() => {
      expect(h.pip.open).toHaveBeenCalledTimes(1)
    })
    expect(h.openWindow).not.toHaveBeenCalled()
  })

  it('falls back to the pop-up of THIS document when the browser has no floating window', async () => {
    h.pip.open.mockResolvedValue(false)
    h.openWindow.mockReturnValue({} as Window)
    renderTab({ docType: 'requisition', docId: 'req-5' })
    fireEvent.click(must(button()))
    await waitFor(() => {
      expect(h.openWindow).toHaveBeenCalledWith('requisition', 'req-5', { asTab: false })
    })
    expect(addToast).not.toHaveBeenCalled()
  })

  it('falls back to the pop-up when the floating window throws', async () => {
    h.pip.open.mockRejectedValue(new Error('refused'))
    h.openWindow.mockReturnValue({} as Window)
    renderTab()
    fireEvent.click(must(button()))
    await waitFor(() => {
      expect(h.openWindow).toHaveBeenCalledWith('purchase_order', 'po-1', { asTab: false })
    })
  })

  it('says so when the browser blocks the pop-up', async () => {
    h.pip.open.mockResolvedValue(false)
    h.openWindow.mockReturnValue(null)
    renderTab()
    fireEvent.click(must(button()))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Your browser blocked the window. Allow pop-ups for this site and try again.',
      })
    })
  })

  it('opens a tab on a phone, where windows cannot float, and never tries the floating window', () => {
    h.phone = true
    h.openWindow.mockReturnValue({} as Window)
    renderTab()
    fireEvent.click(must(button()))
    expect(h.openWindow).toHaveBeenCalledWith('purchase_order', 'po-1', { asTab: true })
    expect(h.pip.open).not.toHaveBeenCalled()
  })

  it('draws the same conversation into the floating window once it is open, without a button of its own', () => {
    h.pip.win = fakeWindow()
    renderTab({ lines: [{ id: 'l1', label: 'Line 1 · Cable duct' }] })
    const inside = h.pip.win.document.body
    expect(inside.textContent).toContain('Hello')
    // no "Open in a window" button in the window itself, and the page's own tab still has its button
    const insideButtons = Array.from(inside.querySelectorAll('button')).map((b) => b.textContent)
    expect(insideButtons).not.toContain('Open in a window')
    expect(button()).toBeInTheDocument()
    // it is the whole tab: the 'About' line picker, drawn only when there are lines, is in the window too
    expect(inside.textContent).toContain(i18n.t('convo.about'))
  })
})

describe('a detached tab', () => {
  it('names its window with the document number, and the unread count in front while there is one', () => {
    const win = fakeWindow()
    h.active = false
    setFeed(3)
    renderTab({ inWindow: true, win })
    expect(win.document.title).toBe('(3) PO-2026-0007 · Conversation')
  })

  it('drops the count from the title when nothing is unread, and copes with no number yet', () => {
    const win = fakeWindow()
    setFeed(0)
    renderTab({ inWindow: true, win })
    expect(win.document.title).toBe('PO-2026-0007 · Conversation')
    const win2 = fakeWindow()
    setFeed(0, null)
    renderTab({ inWindow: true, win: win2 })
    expect(win2.document.title).toBe('Conversation')
  })

  it('does not set a title for the tab in the page', () => {
    const before = document.title
    setFeed(2)
    renderTab()
    expect(document.title).toBe(before)
  })

  it('does not mark the conversation read while its window is not the one being looked at', async () => {
    h.active = false
    setFeed(2)
    renderTab({ inWindow: true, win: fakeWindow() })
    await act(() => Promise.resolve())
    expect(markRead).not.toHaveBeenCalled()
  })

  it('marks it read once its window is looked at', async () => {
    h.active = false
    setFeed(2)
    const view = renderTab({ inWindow: true, win: fakeWindow() })
    await act(() => Promise.resolve())
    expect(markRead).not.toHaveBeenCalled()
    h.active = true
    view.rerender(
      <ThemeProvider>
        <ConversationTab
          docType="purchase_order"
          docId="po-1"
          actionLabel={(a) => a}
          actionTone={() => 'info'}
          systemActor="System"
          inWindow
          win={fakeWindow()}
        />
      </ThemeProvider>,
    )
    await waitFor(() => {
      expect(markRead).toHaveBeenCalledTimes(1)
    })
  })

  it('marks it read at once in the page, which is always being looked at', async () => {
    h.active = true
    setFeed(2)
    renderTab()
    await waitFor(() => {
      expect(markRead).toHaveBeenCalledTimes(1)
    })
  })
})

describe('in Arabic', () => {
  it('names the button in Arabic', async () => {
    await i18n.changeLanguage('ar')
    renderTab()
    expect(screen.getByRole('button', { name: i18n.t('convo.openInWindow') })).toBeInTheDocument()
    expect(i18n.t('convo.openInWindow')).not.toBe('Open in a window')
  })
})
