// The wording of the note written when a reopened review is applied (playbook #167). Pure rules, no database.
import { describe, it, expect } from 'vitest'
import {
  composeApplyNote,
  describeAddedLine,
  describeChangedLine,
  describeMovedToStock,
  describeReceiptChange,
  describeRemovedLine,
  fmtNum,
  type ChangedLine,
} from '../src/lib/reviewApplySummary.js'

const base: ChangedLine = {
  name: 'Cable duct',
  oldQty: 5,
  newQty: 5,
  oldPrice: 40,
  newPrice: 40,
  oldCurrency: 'USD',
  newCurrency: 'USD',
  oldTotal: 200,
  newTotal: 200,
  unit: 'pc',
  reasons: [],
}

describe('fmtNum', () => {
  it('uses thousands separators, at most 4 decimals and no trailing zeros', () => {
    expect(fmtNum(1234567.5)).toBe('1,234,567.5')
    expect(fmtNum('2233.3333')).toBe('2,233.3333')
    expect(fmtNum(2233.333333)).toBe('2,233.3333')
    expect(fmtNum(40.0)).toBe('40')
  })
  it('reads an empty value as 0 and leaves an unreadable one as it is', () => {
    expect(fmtNum(null)).toBe('0')
    expect(fmtNum(undefined)).toBe('0')
    expect(fmtNum('')).toBe('0')
    expect(fmtNum('abc')).toBe('abc')
  })
})

describe('describeChangedLine', () => {
  it('says nothing when nothing a person would see changed', () => {
    expect(describeChangedLine(base)).toBeNull()
    // a rounding difference far below the smallest unit is not a change
    expect(describeChangedLine({ ...base, newTotal: 200.00001 })).toBeNull()
  })
  it('lists only the parts that changed, each as was → now', () => {
    expect(describeChangedLine({ ...base, newPrice: 45, newTotal: 225 })).toBe(
      '• "Cable duct": price 40 → 45 USD; total 200 → 225 USD.',
    )
    expect(describeChangedLine({ ...base, newQty: 7, newTotal: 280 })).toBe(
      '• "Cable duct": quantity 5 → 7 pc; total 200 → 280 USD.',
    )
  })
  it('names both currencies on every figure when the currency itself changed', () => {
    expect(
      describeChangedLine({ ...base, newCurrency: 'IQD', newPrice: 60000, newTotal: 300000 }),
    ).toBe('• "Cable duct": price 40 USD → 60,000 IQD; total 200 USD → 300,000 IQD.')
  })
  it('shows a changed total with an unchanged price (a typed total over a rounded price)', () => {
    expect(describeChangedLine({ ...base, oldTotal: 66999.999, newTotal: 67000 })).toBe(
      '• "Cable duct": total 66,999.999 → 67,000 USD.',
    )
  })
  it('adds the reason, several reasons joined', () => {
    expect(describeChangedLine({ ...base, newPrice: 45, newTotal: 225, reasons: ['Invoice fixed'] })).toContain(
      'Reason: Invoice fixed',
    )
    expect(
      describeChangedLine({ ...base, newPrice: 45, newTotal: 225, reasons: ['First', 'Second'] }),
    ).toContain('Reason: First / Second')
  })
  it('says the price is after a discount, with the quoted price', () => {
    expect(describeChangedLine({ ...base, newPrice: 38, newTotal: 190, quotedPrice: 42.5 })).toContain(
      'price after discount (the vendor quoted 42.5)',
    )
  })
  it('calls an item with no name "Item" rather than printing an empty pair of quotes', () => {
    expect(describeChangedLine({ ...base, name: null, newPrice: 45, newTotal: 225 })).toMatch(/^• "Item": /)
    expect(describeChangedLine({ ...base, name: '  ', newPrice: 45, newTotal: 225 })).toMatch(/^• "Item": /)
  })
  it('treats a line that had no total as 0', () => {
    expect(describeChangedLine({ ...base, oldTotal: null, newTotal: 200 })).toBe('• "Cable duct": total 0 → 200 USD.')
  })
})

describe('the other changes', () => {
  it('an added item: quantity, unit, price, total and the reason', () => {
    expect(
      describeAddedLine({ name: 'Gasket', qty: 2, unit: 'pc', price: 10, currency: 'USD', total: 20, reasons: ['Forgotten'] }),
    ).toBe('• Added "Gasket": 2 pc at 10 USD = 20 USD. Reason: Forgotten')
  })
  it('an item covered from stock instead', () => {
    expect(describeMovedToStock({ name: 'Pipe', reasons: ['We have it'] })).toBe(
      '• "Pipe": no longer bought, covered from stock instead. Reason: We have it',
    )
  })
  it('a replaced receipt, with the old and the new file name', () => {
    expect(describeReceiptChange({ name: 'Pipe', was: 'a.jpg', now: 'b.jpg', reasons: ['Blurred'] })).toBe(
      '• "Pipe": receipt replaced (was a.jpg, now b.jpg). Reason: Blurred',
    )
    expect(describeReceiptChange({ name: 'Pipe', was: null, now: null, reasons: [] })).toBe(
      '• "Pipe": receipt replaced (was the old photo).',
    )
  })
  it('a removed item: what it was, what had been bought from whom, and why', () => {
    expect(
      describeRemovedLine({
        name: 'Hinge',
        qty: '3.0000',
        unit: 'pc',
        purchases: [{ vendor: 'Acme', qty: 3, price: 12.5, currency: 'USD' }],
        reason: 'Not delivered',
      }),
    ).toBe('• Removed "Hinge" (quantity 3 pc). It had been bought: 3 at 12.5 USD from Acme. Reason: Not delivered')
  })
  it('a removed item with nothing bought on it says no purchase', () => {
    const t = describeRemovedLine({ name: 'Hinge', qty: 3, purchases: [], reason: null })
    expect(t).toBe('• Removed "Hinge" (quantity 3).')
  })
})

describe('composeApplyNote', () => {
  it('is the head line alone when there is nothing to list', () => {
    expect(composeApplyNote('Review approved again: 0 line(s) changed, 0 added', [])).toBe(
      'Review approved again: 0 line(s) changed, 0 added',
    )
  })
  it('puts every change on its own line under the head', () => {
    expect(composeApplyNote('Head', ['• a', '• b'])).toBe('Head\n• a\n• b')
  })
  it('cuts a very long list and says how many were left out, never cutting a change in half', () => {
    const many = Array.from({ length: 200 }, (_, i) => `• change number ${i} ${'x'.repeat(40)}`)
    const note = composeApplyNote('Head', many)
    expect(note.length).toBeLessThanOrEqual(3100)
    const last = note.split('\n').at(-1)!
    expect(last).toMatch(/^…and \d+ more changes$/)
    for (const l of note.split('\n').slice(1, -1)) expect(l).toMatch(/^• change number \d+ x{40}$/)
    const shown = note.split('\n').length - 2
    expect(shown + parseInt(/\d+/.exec(last)![0], 10)).toBe(200)
  })
  it('says "1 more change" in the singular', () => {
    const long = 'y'.repeat(2990)
    expect(composeApplyNote('Head', ['• ok', `• ${long}`])).toMatch(/…and 1 more change$/)
  })
})
