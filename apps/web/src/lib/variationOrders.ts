// The figures at the top of a project's Variation Orders tab and its Analysis (the shared project-tab frame, playbook #138).
//
// A variation order carries its own currency (the create form's default is USD, not tied to the contract's), so one project's VOs can
// be in several. Money is therefore summed per currency and never added across them: the header and the Analysis show ONE currency at a
// time (the one most VOs are in to begin with, a switch for the others) and the register always lists every VO in its own currency.
// Two figures are not money and so are not scoped: how many VOs there are, and how many days the approved ones move the schedule.

/** The statuses of a VO in the order the chips are drawn; a status not listed here is put last by the chip helper. */
export const VO_STATUS_ORDER = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'partial',
  'on_hold',
  'rejected',
] as const

/** A VO that is waiting for someone to decide it. */
export const isWaitingVO = (status: string): boolean =>
  status === 'submitted' || status === 'under_review'

export interface VOLike {
  status: string
  currencyCode: string
  voValue: number
  approvedValue: number | null
  scheduleImpactDays: number
  changeType: string
  initiatedBy: string
}

export interface VOAmount {
  count: number
  value: number
}

export interface VOSummary {
  currency: string
  /** Every VO of the project, whatever its currency. */
  total: number
  /** Of those, how many wait for a decision (submitted or under review). */
  waiting: number
  /** Money, in `currency` only. */
  approved: VOAmount
  pending: VOAmount
  draft: VOAmount
  rejected: VOAmount
  /** What every VO in `currency` adds up to, by absolute value: the width of the Analysis bars is measured against it. */
  grand: number
  /** Days the approved VOs move the schedule, over ALL currencies (a delay has no currency). */
  scheduleDays: number
  byChangeType: [string, number][]
  byInitiator: [string, number][]
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/** The currencies the VOs are in: the one most VOs use first (ties alphabetically), then the rest alphabetically. */
export function voCurrencies(vos: readonly Pick<VOLike, 'currencyCode'>[]): string[] {
  const counts = new Map<string, number>()
  for (const v of vos) counts.set(v.currencyCode, (counts.get(v.currencyCode) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([c]) => c)
}

/** The currency to show: the chosen one while a VO is still in it, otherwise the first on offer ('USD' for a project with no VOs). */
export function effectiveVoCurrency(chosen: string | null, available: readonly string[]): string {
  if (chosen !== null && available.includes(chosen)) return chosen
  return available[0] ?? 'USD'
}

/** An approved VO counts at the value the client approved, which may differ from what was asked for. */
export const approvedAmount = (v: Pick<VOLike, 'approvedValue' | 'voValue'>): number =>
  v.approvedValue ?? v.voValue

const sumBy = (rows: readonly VOLike[], pick: (v: VOLike) => number): number =>
  rows.reduce((s, v) => s + num(pick(v)), 0)

const groupSum = (rows: readonly VOLike[], key: (v: VOLike) => string): [string, number][] => {
  const m = new Map<string, number>()
  for (const v of rows) m.set(key(v), (m.get(key(v)) ?? 0) + num(v.voValue))
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}

export function summariseVOs(vos: readonly VOLike[], currency: string): VOSummary {
  const inCcy = vos.filter((v) => v.currencyCode === currency)
  const amount = (rows: readonly VOLike[], pick: (v: VOLike) => number): VOAmount => ({
    count: rows.length,
    value: sumBy(rows, pick),
  })
  const approvedAll = vos.filter((v) => v.status === 'approved')
  return {
    currency,
    total: vos.length,
    waiting: vos.filter((v) => isWaitingVO(v.status)).length,
    approved: amount(
      inCcy.filter((v) => v.status === 'approved'),
      approvedAmount,
    ),
    pending: amount(
      inCcy.filter((v) => isWaitingVO(v.status)),
      (v) => v.voValue,
    ),
    draft: amount(
      inCcy.filter((v) => v.status === 'draft'),
      (v) => v.voValue,
    ),
    rejected: amount(
      inCcy.filter((v) => v.status === 'rejected'),
      (v) => v.voValue,
    ),
    grand: sumBy(inCcy, (v) => Math.abs(num(v.voValue))),
    scheduleDays: sumBy(approvedAll, (v) => v.scheduleImpactDays),
    byChangeType: groupSum(inCcy, (v) => v.changeType),
    byInitiator: groupSum(inCcy, (v) => v.initiatedBy),
  }
}
