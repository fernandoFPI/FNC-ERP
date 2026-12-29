// Rules for the project's Planning & Detailed Engineering tab in the shared frame: the four figures of the header, the grouping of the
// twelve earned-value numbers into a Cost panel and a Time panel, and the money format. Pure; the tab passes what it loaded.
//
// Nothing here is a schedule or earned-value calculation: the server computes EVM (`projectEVM`) and the critical path; this file only
// decides what to show, and shows a dash, never 0, for a figure that cannot be worked out (no schedule data, or a ratio over nothing).

export interface PlanEvm {
  bac: number
  pv: number
  ev: number
  ac: number
  sv: number
  cv: number
  spi: number
  cpi: number
  eac: number
  etc: number
  vac: number
  tcpi: number
  criticalPathComplete: number
  statusDate: string
}

export interface PlanActivityLike {
  isCritical: boolean
  percentComplete: number
}

export interface PlanningSummary {
  /** Earned value over budget at completion, in percent; null without a schedule or without a budget. */
  progress: number | null
  /** Null without a schedule, or while nothing was planned yet (a ratio over nothing). */
  spi: number | null
  /** Null without a schedule, or while nothing was spent yet. */
  cpi: number | null
  criticalTotal: number
  /** Critical activities that have started (percent complete above zero). */
  criticalStarted: number
  activityTotal: number
}

export function summarisePlanning(
  evm: PlanEvm | null,
  activities: readonly PlanActivityLike[],
): PlanningSummary {
  const critical = activities.filter((a) => a.isCritical)
  return {
    progress: evm && evm.bac > 0 ? Math.min(100, Math.max(0, (evm.ev / evm.bac) * 100)) : null,
    spi: evm && evm.pv > 0 ? evm.spi : null,
    cpi: evm && evm.ac > 0 ? evm.cpi : null,
    criticalTotal: critical.length,
    criticalStarted: critical.filter((a) => a.percentComplete > 0).length,
    activityTotal: activities.length,
  }
}

/** A performance index below 1 is behind (SPI) or over budget (CPI). */
export type IndexTone = 'good' | 'bad' | 'none'
export function indexTone(n: number | null): IndexTone {
  if (n == null) return 'none'
  return n >= 1 ? 'good' : 'bad'
}

/** A variance (SV, CV, VAC) at or above zero is fine. */
export type VarianceTone = 'good' | 'bad' | 'none'
export function varianceTone(n: number | null): VarianceTone {
  if (n == null) return 'none'
  return n >= 0 ? 'good' : 'bad'
}

/** TCPI is the efficiency still needed: at or below 1 is within reach. */
export function tcpiTone(n: number | null): IndexTone {
  if (n == null) return 'none'
  return n <= 1 ? 'good' : 'bad'
}

/** `USD 1.20M`, `USD 4.5K`, `USD 880`; a negative keeps its sign in front of the whole figure. */
export function fmtPlanMoney(n: number, currency: string): string {
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const body =
    abs >= 1_000_000
      ? `${(abs / 1_000_000).toFixed(2)}M`
      : abs >= 1000
        ? `${(abs / 1000).toFixed(1)}K`
        : abs.toFixed(0)
  return `${sign}${currency} ${body}`
}

export interface PlanPanelFigure {
  id: string
  /** The letters of the figure; the tab shows the translated name beside them. */
  value: string
  tone: 'good' | 'bad' | 'none'
}

export interface PlanEvmPanels {
  cost: PlanPanelFigure[]
  time: PlanPanelFigure[]
}

const ratio = (n: number) => n.toFixed(2)

/**
 * The twelve earned-value numbers in two panels. Cost: what the work is worth and what it costs (BAC, EV, AC, CV, CPI, EAC, ETC, VAC,
 * TCPI). Time: where the schedule stands (PV, SV, SPI). A ratio over nothing is a dash, as in the header.
 */
export function evmPanels(evm: PlanEvm, currency: string): PlanEvmPanels {
  const money = (n: number) => fmtPlanMoney(n, currency)
  const s = summarisePlanning(evm, [])
  return {
    cost: [
      { id: 'bac', value: money(evm.bac), tone: 'none' },
      { id: 'ev', value: money(evm.ev), tone: 'none' },
      { id: 'ac', value: money(evm.ac), tone: 'none' },
      { id: 'cv', value: money(evm.cv), tone: varianceTone(evm.cv) },
      { id: 'cpi', value: s.cpi == null ? '—' : ratio(s.cpi), tone: indexTone(s.cpi) },
      { id: 'eac', value: money(evm.eac), tone: 'none' },
      { id: 'etc', value: money(evm.etc), tone: 'none' },
      { id: 'vac', value: money(evm.vac), tone: varianceTone(evm.vac) },
      { id: 'tcpi', value: ratio(evm.tcpi), tone: tcpiTone(evm.tcpi) },
    ],
    time: [
      { id: 'pv', value: money(evm.pv), tone: 'none' },
      { id: 'sv', value: money(evm.sv), tone: varianceTone(evm.sv) },
      { id: 'spi', value: s.spi == null ? '—' : ratio(s.spi), tone: indexTone(s.spi) },
    ],
  }
}
