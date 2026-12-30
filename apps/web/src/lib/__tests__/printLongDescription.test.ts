// A pasted specification can now be 2,000 characters long (playbook #211). In a printed table a description with no spaces (a part
// number, a link) used to push the Qty / UOM / Price / Total columns off the right edge of the sheet; the description cell now breaks
// anywhere. Layout is checked in real Chrome by hand (see the playbook); this pins the rule on every printout that has the table.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { buildPurchaseOrderHTML } from '../poHtml'
import { buildRequisitionHTML } from '../requisitionHtml'

const long = 'PN-' + 'ABCDEFGHIJ0123456789'.repeat(100) // 2,003 characters, no spaces

const line = {
  description: long,
  qty: 1,
  uom: 'pc',
  currency_code: 'USD',
  unit_price: 10,
  total: 10,
}

// the table cell that holds the description text
const descriptionCell = (html: string) => {
  const at = html.indexOf(long)
  expect(at, 'the description is on the page').toBeGreaterThan(-1)
  const open = html.lastIndexOf('<td', at)
  return html.slice(open, html.indexOf('>', open) + 1)
}

describe('a long unbroken description on a printout', () => {
  it('the purchase order breaks it inside its cell', () => {
    const html = buildPurchaseOrderHTML({
      po_number: 'PO-1',
      status: 'Draft',
      priority: 'low',
      created_at: '2026-12-30T08:00:00Z',
      currency_code: 'USD',
      total_amount: 10,
      subtotal: 10,
      lines: [line],
      currencyTotals: [{ currency: 'USD', amount: 10 }],
    } as never)
    expect(descriptionCell(html)).toContain('overflow-wrap:anywhere')
  })

  it('the requisition breaks it inside its cell', () => {
    const html = buildRequisitionHTML({
      requisition_number: 'REQ-1',
      status: 'Draft',
      priority: 'low',
      created_at: '2026-12-30T08:00:00Z',
      lines: [line],
      currencyTotals: [{ currency: 'USD', amount: 10 }],
      fromStockTotals: [],
    } as never)
    expect(descriptionCell(html)).toContain('overflow-wrap:anywhere')
  })

  it("the worker's purchase order PDF template does too", () => {
    const src = readFileSync(
      path.resolve(__dirname, '../../../../../packages/pdf/src/templates/purchase-order.ts'),
      'utf8',
    )
    expect(src).toMatch(/<td style="overflow-wrap:anywhere">\$\{line\.description\}<\/td>/)
  })
})
