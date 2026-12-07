// The conversation window's own page and its two routes: which tab it draws for which document type, in the document's own
// wording, as a detached tab of this window, and that it remembers where the person puts it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { getPOLogActionLabel, getPOLogActionTone } from '../../../lib/po-constants'
import {
  getRequisitionLogActionLabel,
  getRequisitionLogActionTone,
} from '../../../lib/requisition-constants'

const seen = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }))
vi.mock('../../../components/procurement/ConversationTab', () => ({
  ConversationTab: (props: Record<string, unknown>) => {
    seen.props = props
    return <div data-testid="tab" />
  },
}))

import ConversationWindowPage from '../ConversationWindowPage'

const props = (): Record<string, unknown> => {
  if (!seen.props) throw new Error('the tab was not drawn')
  return seen.props
}
const saved = () =>
  JSON.parse(String(localStorage.getItem('fnc_conversation_window'))) as { width: number }

function renderAt(docType: 'requisition' | 'purchase_order', url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ThemeProvider>
        <Routes>
          <Route
            path="/viewer/:kind/:id/conversation"
            element={<ConversationWindowPage docType={docType} />}
          />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  seen.props = null
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the conversation window page', () => {
  it('draws the tab of a requisition, for the id in the address, as a detached tab of this window', () => {
    renderAt('requisition', '/viewer/requisitions/req-7/conversation')
    expect(seen.props).toMatchObject({
      docType: 'requisition',
      docId: 'req-7',
      inWindow: true,
      win: window,
    })
    expect(props().actionLabel).toBe(getRequisitionLogActionLabel)
    expect(props().actionTone).toBe(getRequisitionLogActionTone)
    expect(props().systemActor).toBe(i18n.t('req.detail.systemActor'))
  })

  it('draws the tab of a purchase order with the purchase order’s own wording', () => {
    renderAt('purchase_order', '/viewer/purchase-orders/po-3/conversation')
    expect(seen.props).toMatchObject({ docType: 'purchase_order', docId: 'po-3', inWindow: true })
    expect(props().actionLabel).toBe(getPOLogActionLabel)
    expect(props().actionTone).toBe(getPOLogActionTone)
    expect(props().systemActor).toBe(i18n.t('po.detail.systemActor'))
  })

  it('loads only the conversation: no lines, no notes, no list of flagged lines', () => {
    renderAt('purchase_order', '/viewer/purchase-orders/po-3/conversation')
    expect(props().lines).toBeUndefined()
    expect(props().flaggedLines).toBeUndefined()
    expect(props().documentNotes).toBeUndefined()
  })

  it('remembers where the window was left, and when it was resized', () => {
    Object.assign(window, { screenX: 40, screenY: 50, outerWidth: 900, outerHeight: 700 })
    renderAt('purchase_order', '/viewer/purchase-orders/po-3/conversation')
    vi.advanceTimersByTime(1600)
    expect(saved()).toEqual({
      left: 40,
      top: 50,
      width: 900,
      height: 700,
    })
    Object.assign(window, { outerWidth: 1000 })
    window.dispatchEvent(new Event('resize'))
    expect(saved().width).toBe(1000)
  })

  it('saves nothing for a window too small to be real, and stops saving when it is closed', () => {
    Object.assign(window, { outerWidth: 100, outerHeight: 100 })
    const view = renderAt('purchase_order', '/viewer/purchase-orders/po-3/conversation')
    vi.advanceTimersByTime(1600)
    expect(localStorage.getItem('fnc_conversation_window')).toBeNull()
    view.unmount()
    Object.assign(window, { outerWidth: 900, outerHeight: 700 })
    vi.advanceTimersByTime(3000)
    window.dispatchEvent(new Event('resize'))
    expect(localStorage.getItem('fnc_conversation_window')).toBeNull()
  })
})

describe('the routes', () => {
  const router = readFileSync(resolve(__dirname, '../../../router/index.tsx'), 'utf8').replace(
    /\s+/g,
    ' ',
  )

  it('has one for each document type, outside the app shell, behind login and the procurement view right', () => {
    expect(router).toContain(
      "path: '/viewer/purchase-orders/:id/conversation', element: ( <PrivateRoute> {withPerm('procurement.po.view', <ConversationWindowPage docType=\"purchase_order\" />)} </PrivateRoute> )",
    )
    expect(router).toContain(
      "path: '/viewer/requisitions/:id/conversation', element: ( <PrivateRoute> {withPerm('procurement.po.view', <ConversationWindowPage docType=\"requisition\" />)} </PrivateRoute> )",
    )
  })

  it('matches the path the opener builds', async () => {
    const { conversationWindowPath } = await import('../../../lib/conversationWindow')
    expect(conversationWindowPath('purchase_order', ':id').replace('%3Aid', ':id')).toBe(
      '/viewer/purchase-orders/:id/conversation',
    )
    expect(conversationWindowPath('requisition', ':id').replace('%3Aid', ':id')).toBe(
      '/viewer/requisitions/:id/conversation',
    )
  })
})
