import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  DESCRIPTION_COUNTER_FROM,
  PO_LINE_DESCRIPTION_MAX_LENGTH,
  descriptionLength,
  showDescriptionCounter,
} from '../poLineDescription'

const read = (rel: string) => readFileSync(path.resolve(__dirname, rel), 'utf8')

describe('the description limit', () => {
  it('every raw description box of the edit screens carries it (these pages have no render harness)', () => {
    const count = (rel: string) =>
      (read(rel).match(/maxLength=\{PO_LINE_DESCRIPTION_MAX_LENGTH\}/g) ?? []).length
    // requisition: the edited line and an added line; purchase order: edited, added and the admin correction
    expect(count('../../pages/procurement/requisitions/RequisitionDetail.tsx')).toBe(2)
    expect(count('../../pages/procurement/purchase-orders/PurchaseOrderDetail.tsx')).toBe(3)
  })

  it('is the same number the gateway enforces (pinned to its file)', () => {
    const server = read('../../../../../services/gateway/src/lib/poLineDescription.ts')
    const m = /PO_LINE_DESCRIPTION_MAX_LENGTH\s*=\s*(\d+)/.exec(server)
    expect(m, 'the limit was read from the gateway file').not.toBeNull()
    expect(PO_LINE_DESCRIPTION_MAX_LENGTH).toBe(Number(m?.[1]))
  })

  it('counts characters as a person does: an emoji or an Arabic letter is one', () => {
    expect(descriptionLength('abc')).toBe(3)
    expect(descriptionLength('😀😀')).toBe(2)
    expect(descriptionLength('عربي')).toBe(4)
    expect(descriptionLength('')).toBe(0)
  })

  it('shows the counter only when the text is long', () => {
    // written out, not derived from the constants, so a changed threshold fails here
    expect(DESCRIPTION_COUNTER_FROM).toBe(0.8)
    expect(showDescriptionCounter('x'.repeat(1599))).toBe(false)
    expect(showDescriptionCounter('x'.repeat(1600))).toBe(true)
    expect(showDescriptionCounter('x'.repeat(PO_LINE_DESCRIPTION_MAX_LENGTH))).toBe(true)
    expect(showDescriptionCounter('')).toBe(false)
  })
})
