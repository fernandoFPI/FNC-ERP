// The figures at the top of the Cost Control tab (playbook #137): which source each currency uses, and what "no budget" means.
import { describe, it, expect } from 'vitest'
import {
  availableCurrencies,
  committedIn,
  effectiveCurrency,
  headerFigures,
  CC_OTHER_CURRENCY_SECTIONS,
  CC_PRIMARY_KEYS,
  CC_SECTION_KEYS,
  COMMITTED_STATUS_ORDER,
  type CostSummaryFigures,
} from '../costControlFrame'

const summary = (over: Partial<CostSummaryFigures> = {}): CostSummaryFigures => ({
  currencyCode: 'USD',
  totalBudget: 120000,
  totalCommitted: 18400,
  totalActual: 52300,
  availableCurrencies: ['IQD', 'USD'],
  ...over,
})
const rows = [
  { currencyCode: 'USD', committedAmount: 6200, status: 'open' },
  { currencyCode: 'USD', committedAmount: 9800, status: 'closed' },
  { currencyCode: 'USD', committedAmount: 5000, status: 'cancelled' },
  { currencyCode: 'IQD', committedAmount: 2400000, status: 'open' },
  { currencyCode: 'IQD', committedAmount: 100, status: 'cancelled' },
]
const entries = [
  { currencyCode: 'USD', budgetAmount: 120000, actualCosts: 52300 },
  { currencyCode: 'IQD', budgetAmount: null, actualCosts: 10131604 },
]

describe('committedIn', () => {
  it('adds the commitments of one currency and leaves a cancelled one out', () => {
    expect(committedIn(rows, 'USD')).toBe(16000)
    expect(committedIn(rows, 'IQD')).toBe(2400000)
    expect(committedIn(rows, 'EUR')).toBe(0)
  })
  it('reads an amount that arrives as a string, and a broken one as zero', () => {
    expect(
      committedIn(
        [
          { currencyCode: 'USD', committedAmount: '12.5' as unknown as number, status: 'open' },
          { currencyCode: 'USD', committedAmount: Number.NaN, status: 'open' },
        ],
        'USD',
      ),
    ).toBe(12.5)
  })
})

describe('availableCurrencies', () => {
  it('lists the main currency first and the others alphabetically, each once', () => {
    expect(
      availableCurrencies(summary({ availableCurrencies: ['EUR', 'USD', 'IQD'] }), [
        { currencyCode: 'IQD' },
        { currencyCode: 'AED' },
      ]),
    ).toEqual(['USD', 'AED', 'EUR', 'IQD'])
  })
  it('is just the main currency when nothing else has cost', () => {
    expect(availableCurrencies(summary({ availableCurrencies: ['USD'] }), [])).toEqual(['USD'])
  })
  it('is empty without a summary', () => {
    expect(availableCurrencies(null, entries)).toEqual([])
  })
  it('ignores an entry with no usable currency code', () => {
    expect(
      availableCurrencies(summary({ availableCurrencies: [] }), [{ currencyCode: 5 }, {}]),
    ).toEqual(['USD'])
  })
})

describe('effectiveCurrency', () => {
  it('keeps a chosen currency that is still on offer', () => {
    expect(effectiveCurrency('IQD', ['USD', 'IQD'], 'USD')).toBe('IQD')
  })
  it('falls back to the main one when nothing was chosen or the choice is gone', () => {
    expect(effectiveCurrency(null, ['USD', 'IQD'], 'USD')).toBe('USD')
    expect(effectiveCurrency('EUR', ['USD', 'IQD'], 'USD')).toBe('USD')
  })
})

describe('headerFigures: the main currency', () => {
  it('uses the cost summary', () => {
    const f = headerFigures('USD', summary(), entries, rows)
    expect(f.budget).toBe(120000)
    expect(f.committed).toBe(18400)
    expect(f.actual).toBe(52300)
    expect(f.remaining).toBe(120000 - 18400 - 52300)
    expect(f.usedPct).toBeCloseTo(((18400 + 52300) / 120000) * 100, 6)
  })
  it('does not read the per-currency entries or the commitment rows', () => {
    const f = headerFigures(
      'USD',
      summary(),
      [{ currencyCode: 'USD', budgetAmount: 1, actualCosts: 1 }],
      [{ currencyCode: 'USD', committedAmount: 999999, status: 'open' }],
    )
    expect(f.budget).toBe(120000)
    expect(f.committed).toBe(18400)
    expect(f.actual).toBe(52300)
  })
  it('treats a budget of 0 as no budget: nothing remaining, no share used, no bar', () => {
    const f = headerFigures('USD', summary({ totalBudget: 0 }), entries, rows)
    expect(f.budget).toBeNull()
    expect(f.remaining).toBeNull()
    expect(f.usedPct).toBeNull()
    expect(f.actualPct).toBe(0)
    expect(f.committedPct).toBe(0)
  })
  it('lets the remaining go negative when more than the budget is used', () => {
    const f = headerFigures('USD', summary({ totalBudget: 50000 }), entries, rows)
    expect(f.remaining).toBe(50000 - 18400 - 52300)
    expect(f.usedPct).toBeGreaterThan(100)
  })
})

describe('headerFigures: another currency', () => {
  it('uses its extra budget, the header ledger cost and its own commitments', () => {
    const f = headerFigures(
      'IQD',
      summary(),
      [{ currencyCode: 'IQD', budgetAmount: 20000000, actualCosts: 10131604 }],
      rows,
    )
    expect(f.budget).toBe(20000000)
    expect(f.actual).toBe(10131604)
    expect(f.committed).toBe(2400000)
    expect(f.remaining).toBe(20000000 - 2400000 - 10131604)
  })
  it('has no budget when none was added for it, or when it is 0', () => {
    expect(headerFigures('IQD', summary(), entries, rows).budget).toBeNull()
    expect(
      headerFigures(
        'IQD',
        summary(),
        [{ currencyCode: 'IQD', budgetAmount: 0, actualCosts: 5 }],
        rows,
      ).budget,
    ).toBeNull()
    expect(headerFigures('IQD', summary(), entries, rows).remaining).toBeNull()
  })
  it('never reads the main currency budget, committed or actual', () => {
    const f = headerFigures('IQD', summary(), entries, rows)
    expect(f.committed).toBe(2400000)
    expect(f.actual).toBe(10131604)
  })
  it('has nothing for a currency with no entry and no commitments', () => {
    const f = headerFigures('EUR', summary(), entries, rows)
    expect(f.actual).toBe(0)
    expect(f.committed).toBe(0)
    expect(f.budget).toBeNull()
  })
})

describe('the consumption bar', () => {
  it('splits the budget into the actual part and the committed part, together at most 100', () => {
    const f = headerFigures(
      'USD',
      summary({ totalBudget: 100, totalActual: 60, totalCommitted: 30 }),
      [],
      [],
    )
    expect(f.actualPct).toBe(60)
    expect(f.committedPct).toBe(30)
  })
  it('never draws past the end of the bar', () => {
    const f = headerFigures(
      'USD',
      summary({ totalBudget: 100, totalActual: 80, totalCommitted: 70 }),
      [],
      [],
    )
    expect(f.actualPct).toBe(80)
    expect(f.committedPct).toBe(20)
    const g = headerFigures(
      'USD',
      summary({ totalBudget: 100, totalActual: 250, totalCommitted: 70 }),
      [],
      [],
    )
    expect(g.actualPct).toBe(100)
    expect(g.committedPct).toBe(0)
  })
})

describe('the sections', () => {
  it('has nine sections, five of them tabs, and every tab is a section', () => {
    expect(CC_SECTION_KEYS).toHaveLength(9)
    expect(CC_PRIMARY_KEYS).toEqual(['overview', 'budget', 'committed', 'subcontract', 'billing'])
    for (const k of CC_PRIMARY_KEYS) expect(CC_SECTION_KEYS).toContain(k)
  })
  it('shows only the overview, the budget and the commitments in another currency', () => {
    expect([...CC_OTHER_CURRENCY_SECTIONS]).toEqual(['overview', 'budget', 'committed'])
  })
  it('orders the commitment statuses', () => {
    expect([...COMMITTED_STATUS_ORDER]).toEqual(['open', 'partial', 'closed', 'cancelled'])
  })
})
