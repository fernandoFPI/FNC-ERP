// The totals row of a project's Contract Management tab (the shared project-tab frame, playbook #136): the figures of all the
// project's contracts together, per currency and never added across currencies. They are sums of figures the contracts already carry
// (value, total invoiced, outstanding), so nothing new is fetched. A cancelled contract is not part of the project's money, so it is
// left out of every figure (the picker still lists it).

export interface ContractTotalsInput {
  status: string
  currencyCode: string
  contractValue: number
  totalInvoiced: number
  outstanding: number
}

export type MoneyByCurrency = Record<string, number>

export interface ContractTotals {
  /** Contracts that are not cancelled. */
  count: number
  /** Of those, how many are active. */
  active: number
  /** Currencies that appear on a counted contract, in alphabetical order. */
  currencies: string[]
  value: MoneyByCurrency
  invoiced: MoneyByCurrency
  /** What is still to be paid. */
  outstanding: MoneyByCurrency
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

export function summariseContracts(contracts: readonly ContractTotalsInput[]): ContractTotals {
  const counted = contracts.filter((c) => c.status !== 'cancelled')
  const value: MoneyByCurrency = {}
  const invoiced: MoneyByCurrency = {}
  const outstanding: MoneyByCurrency = {}
  for (const c of counted) {
    const ccy = c.currencyCode
    value[ccy] = (value[ccy] ?? 0) + num(c.contractValue)
    invoiced[ccy] = (invoiced[ccy] ?? 0) + num(c.totalInvoiced)
    outstanding[ccy] = (outstanding[ccy] ?? 0) + num(c.outstanding)
  }
  return {
    count: counted.length,
    active: counted.filter((c) => c.status === 'active').length,
    currencies: Object.keys(value).sort(),
    value,
    invoiced,
    outstanding,
  }
}
