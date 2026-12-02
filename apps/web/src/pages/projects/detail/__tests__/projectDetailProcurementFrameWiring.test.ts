// How the Procurement tab uses the shared project-tab frame (playbook #132): a header with the section's one main action and the
// totals, Purchase Orders and Requisitions as tabs, the rarely used sections under "More". ProjectDetail.tsx has no render harness, so
// the wiring is pinned at the source; the pieces are tested in components/projects/__tests__/Procurement*.test.tsx.
// The checks are booleans with a message on purpose: `expect(src).toContain(...)` would print the whole file when it fails.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve(__dirname, '../ProjectDetail.tsx'), 'utf8')
const between = (from: string, to: string) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a + from.length)
  expect(a, `anchor not found: ${from}`).toBeGreaterThan(-1)
  expect(b, `anchor not found: ${to}`).toBeGreaterThan(a)
  return src.slice(a, b)
}
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1
const norm = (s: string) => s.replace(/\s+/g, '')

describe('the Procurement tab frame', () => {
  const header = () => between('<ProcurementHeader', '<ProjectSectionTabs')

  it('draws the header from the POs and requisitions the page already has, leaving the requisition tile out without the right to see them', () => {
    const h = header()
    expect(h.includes('pos={recentPos}')).toBe(true)
    expect(
      norm(h).includes(norm('requisitions={canSeeRequisitions ? projectRequisitions : null}')),
      'no requisition tile for someone who may not see requisitions',
    ).toBe(true)
  })

  it('gives every section one main action behind the same right as before (procurement edit)', () => {
    const h = header()
    expect(h.includes('!canEdit.procurement'), 'no action without the right').toBe(true)
    expect(h.includes('setShowMRForm(true)'), 'Manufacturing keeps its New Request').toBe(true)
    expect(h.includes("t('proj.detail.newRequest')")).toBe(true)
    expect(h.includes('/procurement/requisitions/new?projectId=${id}'), 'New Requisition').toBe(
      true,
    )
    expect(h.includes("procSection === 'store_out'"), 'Store Out has its own buttons').toBe(true)
  })

  it('no longer draws a second New Requisition or New Request button inside the sections', () => {
    const po = between("procSection === 'purchase_orders'", '{/* Requisitions of this project */}')
    expect(po.includes("t('proj.detail.newRequisition')"), 'the PO section').toBe(false)
    const mfg = between('{/* Manufacturing Requests */}', '{/* Store Out')
    expect(mfg.includes("t('proj.detail.newRequest')"), 'the Manufacturing section').toBe(false)
    expect(count(src, "t('proj.detail.newRequisition')"), 'one place now').toBe(1)
  })

  it('makes Purchase Orders and Requisitions the tabs and folds the others under More', () => {
    const tabs = between('<ProjectSectionTabs', '{/* Purchase Orders */}')
    expect(tabs.includes("primaryKeys={['purchase_orders', 'requisitions']}")).toBe(true)
    expect(tabs.includes('items={subNav}'), 'same entries and totals as before').toBe(true)
    expect(tabs.includes('active={procSection}')).toBe(true)
    expect(tabs.includes('onChange={setProcSection}')).toBe(true)
  })
})
