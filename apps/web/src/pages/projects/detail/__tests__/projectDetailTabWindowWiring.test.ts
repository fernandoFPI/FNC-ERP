// How the project page opens a tab in a window (playbook #135). ProjectDetail.tsx has no render harness, so the wiring is pinned at
// the source; the icon is tested in components/ui/__tests__/TabBarPopOut.test.tsx and the window in
// components/projects/__tests__/ProjectTabModal.test.tsx.
// The checks are booleans with a message on purpose: `expect(src).toContain(...)` would print the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// line endings normalised: a Windows checkout has CRLF, and the pins below match text that spans lines
const src = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8').replace(/\r\n/g, '\n')
const count = (needle: string) => src.split(needle).length - 1
const between = (from: string, to: string) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a + from.length)
  expect(a, `anchor not found: ${from}`).toBeGreaterThan(-1)
  expect(b, `anchor not found: ${to}`).toBeGreaterThan(a)
  return src.slice(a, b)
}

const TAB_KEYS = [
  'rfq_lines',
  'engineering',
  'risk_register',
  'handover',
  'contracts',
  'overview',
  'team',
  'cost_control',
  'procurement',
  'bidding',
  'client_documents',
  'execution',
  'variation_orders',
  'meetings',
  'attachments',
  'history',
]

describe('a project tab opened in a window', () => {
  it("keeps the window tab apart from the page tab, and loads a tab's data when either shows it", () => {
    expect(src.includes('const [modalTab, setModalTab] = useState<string | null>(null)')).toBe(true)
    expect(src.includes('const isTabOpen = (key: string) => tab === key || modalTab === key')).toBe(
      true,
    )
  })

  it('has no data query left that asks only about the page tab', () => {
    // every skip that used `tab !== 'x'` now asks whether the tab is open anywhere
    const hookArea = src.slice(0, src.indexOf('<TabBar'))
    expect(/\btab !== '/.test(hookArea), "a query still skips on `tab !== '…'`").toBe(false)
    expect(count('!isTabOpen('), 'every tab-keyed query uses it').toBeGreaterThanOrEqual(18)
  })

  it('draws every tab from one function of the tab key, so the page and the window show the same thing', () => {
    const blocks = between('const renderTab = (key: string) => (', 'const modalTabInfo')
    for (const key of TAB_KEYS) {
      expect(blocks.includes(`{key === '${key}'`), `${key} is drawn by renderTab`).toBe(true)
    }
    expect(blocks.includes("{tab === '"), 'no block is still tied to the page tab').toBe(false)
  })

  it('shows the page tab once: the window shows its own, and the tab already in the window leaves a note on the page', () => {
    const tail = between('const modalTabInfo', '<StageEditDrawer')
    expect(tail.includes('modalTabInfo && modalTab === tab')).toBe(true)
    expect(tail.includes('data-testid="tab-in-window-note"')).toBe(true)
    expect(tail.includes('renderTab(tab)'), 'the page draws its tab').toBe(true)
    expect(tail.includes('renderTab(modalTabInfo.key)'), 'the window draws its tab').toBe(true)
    expect(tail.includes('<ProjectTabModal')).toBe(true)
  })

  it('opens the window only for a tab the person may see', () => {
    expect(
      src.includes('TABS.find((tx) => tx.key === modalTab)'),
      'looked up in the visible tabs',
    ).toBe(true)
  })

  it('gives every tab the icon', () => {
    const bar = between('<TabBar', '/>')
    expect(bar.includes('onPopOut={setModalTab}')).toBe(true)
    expect(bar.includes("t('proj.detail.tabPopOut', { name })")).toBe(true)
  })

  it('sends a link to another tab out of the window and onto the page', () => {
    expect(
      src.includes('const goToTab = (key: string) => {\n    setModalTab(null)\n    setTab(key)'),
    ).toBe(true)
    const blocks = between('const renderTab = (key: string) => (', 'const modalTabInfo')
    expect(/\bsetTab\(/.test(blocks), 'no link inside a tab calls setTab directly').toBe(false)
    expect(blocks.includes('onOpenTab={goToTab}')).toBe(true)
  })
})
