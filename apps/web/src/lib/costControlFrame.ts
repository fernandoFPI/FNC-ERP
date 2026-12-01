// The figures at the top of a project's Cost Control tab (the shared project-tab frame, playbook #137): Budget, Committed, Actual and
// Remaining, in ONE currency at a time, with a switch when the project has cost in more than one. Nothing here converts a currency.
//
// Where each figure comes from, and why it differs between the main currency and the others:
//  - The project's MAIN currency uses the tab's own cost summary (`projectCostSummary`): its budget is the sum of the cost codes, its
//    actual adds the labor and equipment entries to the ledger, its committed is the commitments in that currency.
//  - Any OTHER currency has no cost codes and no labor or equipment entries (those are recorded in the main currency, they carry no
//    currency of their own), so its budget is the extra budget an administrator added for it, its actual is the ledger figure the project
//    header already shows for it, and its committed is the commitments in that currency. Remaining is worked out the same way as for the
//    main currency: budget minus committed minus actual.
// A budget of 0 means "no budget set" (every new project has a 0 row), so Remaining and the used share are empty, never "minus everything".

export interface CostSummaryFigures {
  currencyCode: string
  totalBudget: number
  totalCommitted: number
  totalActual: number
  availableCurrencies?: readonly string[]
}

/** One entry of the project header's per-currency cost summary (`project.costSummary`). */
export interface CurrencyCostEntry {
  currencyCode?: unknown
  budgetAmount?: unknown
  actualCosts?: unknown
}

export interface CommittedRowLike {
  currencyCode: string
  committedAmount: number
  status: string
}

export interface CostHeaderFigures {
  currency: string
  /** The budget in this currency, or null when none is set. */
  budget: number | null
  committed: number
  actual: number
  /** Budget minus committed minus actual, or null without a budget. */
  remaining: number | null
  /** How much of the budget is used (committed plus actual), as a percentage, or null without a budget. */
  usedPct: number | null
  /** The two parts of the consumption bar, each 0 to 100 and together at most 100; both 0 without a budget. */
  actualPct: number
  committedPct: number
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** A cancelled commitment is not committed money. */
export const countsAsCommitted = (status: string): boolean => status !== 'cancelled'

export function committedIn(rows: readonly CommittedRowLike[], currency: string): number {
  return rows
    .filter((r) => r.currencyCode === currency && countsAsCommitted(r.status))
    .reduce((s, r) => s + num(r.committedAmount), 0)
}

/** Every currency the project has cost or commitments in: the main one first, the others alphabetically. */
export function availableCurrencies(
  summary: Pick<CostSummaryFigures, 'currencyCode' | 'availableCurrencies'> | null,
  entries: readonly CurrencyCostEntry[],
): string[] {
  if (!summary) return []
  const main = summary.currencyCode
  const others = new Set<string>()
  for (const c of summary.availableCurrencies ?? []) if (c && c !== main) others.add(c)
  for (const e of entries) {
    const c = typeof e.currencyCode === 'string' ? e.currencyCode : ''
    if (c && c !== main) others.add(c)
  }
  return [main, ...[...others].sort()]
}

/** The currency to show: the chosen one while it is still on offer, otherwise the main one. */
export function effectiveCurrency(
  chosen: string | null,
  available: readonly string[],
  main: string,
): string {
  return chosen !== null && available.includes(chosen) ? chosen : main
}

export function headerFigures(
  currency: string,
  summary: CostSummaryFigures,
  entries: readonly CurrencyCostEntry[],
  committedRows: readonly CommittedRowLike[],
): CostHeaderFigures {
  const isMain = currency === summary.currencyCode
  let budget: number | null
  let committed: number
  let actual: number
  if (isMain) {
    budget = summary.totalBudget > 0 ? summary.totalBudget : null
    committed = summary.totalCommitted
    actual = summary.totalActual
  } else {
    const entry = entries.find((e) => e.currencyCode === currency)
    const b = num(entry?.budgetAmount)
    budget = b > 0 ? b : null
    committed = committedIn(committedRows, currency)
    actual = num(entry?.actualCosts)
  }
  const remaining = budget === null ? null : budget - committed - actual
  const usedPct = budget === null ? null : ((committed + actual) / budget) * 100
  const actualPct = budget === null ? 0 : Math.min(100, Math.max(0, (actual / budget) * 100))
  const committedPct =
    budget === null ? 0 : Math.min(100 - actualPct, Math.max(0, (committed / budget) * 100))
  return { currency, budget, committed, actual, remaining, usedPct, actualPct, committedPct }
}

/** The sections of the tab, in order. */
export const CC_SECTION_KEYS = [
  'overview',
  'budget',
  'committed',
  'subcontract',
  'billing',
  'labor',
  'equipment',
  'cash',
  'forecast',
] as const
export type CostSection = (typeof CC_SECTION_KEYS)[number]

/** The tabs of their own; the rest sit under "More". */
export const CC_PRIMARY_KEYS: readonly CostSection[] = [
  'overview',
  'budget',
  'committed',
  'subcontract',
  'billing',
]

/**
 * The sections that have something to show in a currency other than the main one. Everything else (cost codes, subcontracts, labor,
 * equipment, cash flow, forecasts, client billing) is recorded in the main currency, so another currency shows a note instead of a
 * list that would be labelled with the wrong currency.
 */
export const CC_OTHER_CURRENCY_SECTIONS: readonly CostSection[] = [
  'overview',
  'budget',
  'committed',
]

/** The statuses of a commitment, in the order the chips are drawn. */
export const COMMITTED_STATUS_ORDER = ['open', 'partial', 'closed', 'cancelled'] as const
