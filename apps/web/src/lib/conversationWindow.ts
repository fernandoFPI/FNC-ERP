// The Conversation of a requisition or a purchase order can be opened in a window of its own, to sit beside the document (on a
// second screen) while people write. This opens that window and remembers where the person put it. It follows the receipts
// window (lib/poPhotoViewer.ts) and shares its window-placement helpers, with a geometry key of its own so the two do not fight
// over one place on the screen.
import { popupFeatures, validGeometry, windowGeometry, type WindowGeometry } from './poPhotoViewer'
import type { ConversationDocType } from '../graphql/conversation'

export const conversationWindowPath = (docType: ConversationDocType, docId: string) =>
  `/viewer/${docType === 'requisition' ? 'requisitions' : 'purchase-orders'}/${encodeURIComponent(docId)}/conversation`

const GEOMETRY_KEY = 'fnc_conversation_window'

/** Where the person last left the conversation window; null when never moved, or the saved value is unusable. */
export function readConversationGeometry(): WindowGeometry | null {
  try {
    const raw = localStorage.getItem(GEOMETRY_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return validGeometry(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function saveConversationGeometry(g: WindowGeometry): void {
  if (!validGeometry(g)) return
  try {
    localStorage.setItem(GEOMETRY_KEY, JSON.stringify(g))
  } catch {
    /* storage blocked: the window simply opens in the default place next time */
  }
}

export { windowGeometry }

const open = new Map<string, Window>()

/**
 * Opens (or brings forward) the conversation window of one document. A window that is already open is focused, not reloaded, so
 * a half-written message in it is not lost. Returns null when the browser blocked it (the caller says so). On a phone, which has
 * no free-floating windows, it opens as a tab.
 */
export function openConversationWindow(
  docType: ConversationDocType,
  docId: string,
  options: { asTab?: boolean } = {},
): Window | null {
  const key = `${docType}:${docId}`
  const existing = open.get(key)
  if (existing && !existing.closed) {
    existing.focus()
    return existing
  }
  const url = conversationWindowPath(docType, docId)
  const name = `fnc-conversation-${docType}-${docId}`
  const win = options.asTab
    ? window.open(url, name)
    : window.open(url, name, popupFeatures(readConversationGeometry()))
  if (!win) return null
  open.set(key, win)
  win.focus()
  return win
}
