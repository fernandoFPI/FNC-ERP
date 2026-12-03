// The page's mirror of the line total rule (migration 343, playbook #151): what a purchase costs, and what the unit price box shows
// while a total is typed. The server decides and stores it; services/gateway/tests/purchase-line-total.test.ts covers that side.
import { describe, it, expect } from 'vitest'
import {
  derivedUnitPriceText,
  hasLineTotal,
  lineTotalProblem,
  previewTotalText,
  purchaseMoney,
  round4,
} from '../purchaseTotal'

describe('purchaseMoney', () => {
  it('is the typed total when there is one, exactly, whatever the rounded unit price says', () => {
    expect(purchaseMoney({ qty: '30', actual_unit_price: '2233.3333', line_total: '67000' })).toBe(
      67000,
    )
    expect(purchaseMoney({ qty: 30, actual_unit_price: 2233.3333, line_total: 67000 })).toBe(67000)
  })

  it('is quantity x the price that counts when no total was typed (the price after discount when there is one)', () => {
    expect(purchaseMoney({ qty: '30', actual_unit_price: '2250' })).toBe(67500)
    expect(
      purchaseMoney({ qty: '5', actual_unit_price: '42.5', discounted_unit_price: '40' }),
    ).toBe(200)
    expect(purchaseMoney({ qty: '5', actual_unit_price: '42.5', line_total: null })).toBe(212.5)
    expect(purchaseMoney({ qty: '5', actual_unit_price: '42.5', line_total: '' })).toBe(212.5)
  })

  it('a total wins over a discount (the total already is what was paid)', () => {
    expect(
      purchaseMoney({
        qty: '5',
        actual_unit_price: '42.5',
        discounted_unit_price: '40',
        line_total: '190',
      }),
    ).toBe(190)
  })
})

describe('hasLineTotal', () => {
  it('is true only for a real total', () => {
    expect(hasLineTotal({ line_total: '67000' })).toBe(true)
    expect(hasLineTotal({ line_total: 0.5 })).toBe(true)
    expect(hasLineTotal({ line_total: null })).toBe(false)
    expect(hasLineTotal({ line_total: '' })).toBe(false)
    expect(hasLineTotal({})).toBe(false)
  })
})

describe('derivedUnitPriceText', () => {
  it('is the total over the quantity to the four decimals a price is stored with', () => {
    expect(derivedUnitPriceText('67000', '30')).toBe('2233.3333')
    expect(derivedUnitPriceText('1000', '8')).toBe('125')
    expect(derivedUnitPriceText('100', '3')).toBe('33.3333')
  })

  it('is empty while either number is missing, zero or not a number', () => {
    expect(derivedUnitPriceText('', '30')).toBe('')
    expect(derivedUnitPriceText('67000', '')).toBe('')
    expect(derivedUnitPriceText('67000', '0')).toBe('')
    expect(derivedUnitPriceText('0', '30')).toBe('')
    expect(derivedUnitPriceText('abc', '30')).toBe('')
  })
})

describe('lineTotalProblem', () => {
  it('accepts an empty box (no total) and a positive number, refuses zero and negatives', () => {
    expect(lineTotalProblem('')).toBeNull()
    expect(lineTotalProblem('   ')).toBeNull()
    expect(lineTotalProblem('67000')).toBeNull()
    expect(lineTotalProblem('0')).toBe('zero')
    expect(lineTotalProblem('-5')).toBe('zero')
    expect(lineTotalProblem('abc')).toBe('zero')
  })
})

describe('previewTotalText / round4', () => {
  it('rounds to four decimals and is empty when it cannot be worked out', () => {
    expect(previewTotalText(30, 2250)).toBe('67500')
    expect(previewTotalText(3, 33.3333)).toBe('99.9999')
    // rounds the fifth decimal like a stored amount does: 3 x 33.33333 is 99.99999
    expect(previewTotalText(3, 33.33333)).toBe('100')
    expect(previewTotalText(0, 5)).toBe('')
    expect(previewTotalText(Number.NaN, 5)).toBe('')
    expect(round4(2233.33333333)).toBe(2233.3333)
  })
})
