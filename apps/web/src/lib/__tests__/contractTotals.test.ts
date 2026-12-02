// The totals row of the Contract Management tab (playbook #136).
import { describe, it, expect } from 'vitest'
import { summariseContracts, type ContractTotalsInput } from '../contractTotals'

const c = (over: Partial<ContractTotalsInput>): ContractTotalsInput => ({
  status: 'active',
  currencyCode: 'USD',
  contractValue: 0,
  totalInvoiced: 0,
  outstanding: 0,
  ...over,
})

describe('summariseContracts', () => {
  it('has nothing for a project with no contracts', () => {
    const t = summariseContracts([])
    expect(t.count).toBe(0)
    expect(t.active).toBe(0)
    expect(t.currencies).toEqual([])
  })

  it('counts the contracts and how many are active', () => {
    const t = summariseContracts([c({}), c({ status: 'draft' }), c({ status: 'completed' })])
    expect(t.count).toBe(3)
    expect(t.active).toBe(1)
  })

  it('adds the figures of contracts in the same currency', () => {
    const t = summariseContracts([
      c({ contractValue: 1000, totalInvoiced: 400, outstanding: 100 }),
      c({ contractValue: 500, totalInvoiced: 50, outstanding: 25 }),
    ])
    expect(t.value).toEqual({ USD: 1500 })
    expect(t.invoiced).toEqual({ USD: 450 })
    expect(t.outstanding).toEqual({ USD: 125 })
  })

  it('keeps each currency on its own and never adds across them', () => {
    const t = summariseContracts([
      c({ contractValue: 1000, totalInvoiced: 400, outstanding: 100 }),
      c({ currencyCode: 'IQD', contractValue: 450000000, totalInvoiced: 1000, outstanding: 500 }),
    ])
    expect(t.value).toEqual({ USD: 1000, IQD: 450000000 })
    expect(t.invoiced).toEqual({ USD: 400, IQD: 1000 })
    expect(t.outstanding).toEqual({ USD: 100, IQD: 500 })
    expect(t.currencies).toEqual(['IQD', 'USD'])
  })

  it('leaves a cancelled contract out of the count and every figure', () => {
    const t = summariseContracts([
      c({ contractValue: 1000, totalInvoiced: 100, outstanding: 10 }),
      c({
        status: 'cancelled',
        currencyCode: 'EUR',
        contractValue: 9999,
        totalInvoiced: 999,
        outstanding: 99,
      }),
    ])
    expect(t.count).toBe(1)
    expect(t.value).toEqual({ USD: 1000 })
    expect(t.invoiced).toEqual({ USD: 100 })
    expect(t.outstanding).toEqual({ USD: 10 })
    expect(t.currencies).toEqual(['USD'])
  })

  it('reads a figure that arrives as a numeric string, and treats a missing or broken one as zero', () => {
    const t = summariseContracts([
      c({
        contractValue: '1250.5' as unknown as number,
        totalInvoiced: Number.NaN,
        outstanding: undefined as unknown as number,
      }),
    ])
    expect(t.value).toEqual({ USD: 1250.5 })
    expect(t.invoiced).toEqual({ USD: 0 })
    expect(t.outstanding).toEqual({ USD: 0 })
  })

  it('counts a status it has never heard of, as a contract that is not active', () => {
    const t = summariseContracts([c({ status: 'on_hold' })])
    expect(t.count).toBe(1)
    expect(t.active).toBe(0)
  })
})
