import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  conversationWindowPath,
  openConversationWindow,
  readConversationGeometry,
  saveConversationGeometry,
} from '../conversationWindow'

describe('conversationWindowPath', () => {
  it('is the viewer route of the document type, with the id escaped', () => {
    expect(conversationWindowPath('requisition', 'abc')).toBe(
      '/viewer/requisitions/abc/conversation',
    )
    expect(conversationWindowPath('purchase_order', 'a b/c')).toBe(
      '/viewer/purchase-orders/a%20b%2Fc/conversation',
    )
  })
})

describe('the remembered place of the window', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('is nothing until the window has been moved', () => {
    expect(readConversationGeometry()).toBeNull()
  })

  it('gives back what was saved, under a key of its own (not the receipts window’s)', () => {
    saveConversationGeometry({ left: 10, top: 20, width: 800, height: 600 })
    expect(readConversationGeometry()).toEqual({ left: 10, top: 20, width: 800, height: 600 })
    expect(localStorage.getItem('fnc_conversation_window')).not.toBeNull()
    expect(localStorage.getItem('fnc_po_photo_viewer_window')).toBeNull()
  })

  it('refuses to save or read a window that is too small, or not numbers', () => {
    saveConversationGeometry({ left: 0, top: 0, width: 100, height: 100 })
    expect(readConversationGeometry()).toBeNull()
    localStorage.setItem(
      'fnc_conversation_window',
      JSON.stringify({ left: 'x', top: 0, width: 800, height: 600 }),
    )
    expect(readConversationGeometry()).toBeNull()
    localStorage.setItem('fnc_conversation_window', 'not json')
    expect(readConversationGeometry()).toBeNull()
  })
})

describe('openConversationWindow', () => {
  const opened = vi.fn()
  beforeEach(() => {
    localStorage.clear()
    opened.mockReset()
    vi.spyOn(window, 'open').mockImplementation(opened)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const fake = (closed = false) =>
    ({ closed, focus: vi.fn() }) as unknown as Window & { focus: () => void }

  it('opens a pop-up window at the viewer route, named for the document, and focuses it', () => {
    const w = fake()
    opened.mockReturnValue(w)
    expect(openConversationWindow('requisition', 'r-1')).toBe(w)
    const [url, name, features] = opened.mock.calls[0] as [string, string, string]
    expect(url).toBe('/viewer/requisitions/r-1/conversation')
    expect(name).toBe('fnc-conversation-requisition-r-1')
    expect(features).toContain('popup=yes')
    expect(w.focus).toHaveBeenCalled()
  })

  it('opens where the person last left it', () => {
    saveConversationGeometry({ left: 111, top: 222, width: 700, height: 650 })
    opened.mockReturnValue(fake())
    openConversationWindow('purchase_order', 'p-9')
    expect(String((opened.mock.calls[0] as unknown[])[2])).toContain(
      'left=111,top=222,width=700,height=650',
    )
  })

  it('opens a plain tab when asked (a phone), without window features', () => {
    opened.mockReturnValue(fake())
    openConversationWindow('purchase_order', 'p-2', { asTab: true })
    expect(opened.mock.calls[0]).toHaveLength(2)
  })

  it('focuses a window that is already open instead of opening another', () => {
    const w = fake()
    opened.mockReturnValue(w)
    openConversationWindow('purchase_order', 'p-3')
    openConversationWindow('purchase_order', 'p-3')
    expect(opened).toHaveBeenCalledTimes(1)
    expect(w.focus).toHaveBeenCalledTimes(2)
  })

  it('opens a new one when the earlier window was closed, and keeps two documents apart', () => {
    opened.mockReturnValueOnce(fake(true)).mockReturnValue(fake())
    openConversationWindow('purchase_order', 'p-4')
    openConversationWindow('purchase_order', 'p-4')
    expect(opened).toHaveBeenCalledTimes(2)
    openConversationWindow('requisition', 'p-4')
    expect(opened).toHaveBeenCalledTimes(3)
  })

  it('gives null when the browser blocks the window', () => {
    opened.mockReturnValue(null)
    expect(openConversationWindow('purchase_order', 'p-5')).toBeNull()
  })
})
