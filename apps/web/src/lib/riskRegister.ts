// The rules of the Risk Register tab in the shared project-tab frame: the score of a risk (probability x impact: the map's positions and the form's
// live banner), its level (the SERVER's `riskLevel` for a saved risk, `effectiveRiskLevel`; computed only for a row without a usable one), the four
// header figures, the map's cell counts, the list filter, and which status moves ask first.
// Pure, so one test file pins them.

import { matchesQuery } from './executionRecords'
import type { Tone } from './frameTone'

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical'

/** Probability times impact, both 1 to 5. */
export function riskScore(probability: number, impact: number): number {
  return probability * impact
}

export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high', 'critical']

export function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === 'string' && (RISK_LEVELS as readonly string[]).includes(value)
}

/**
 * The level of a score, with the SERVER's cut-offs (`riskLevel()` in services/gateway/src/graphql/resolvers.ts, which works the `riskLevel` and
 * `residualLevel` fields out on every read): 17 and over is critical, 10 and over high, 5 and over medium, below that low. This is only the
 * fallback for a row whose server level is missing, the colour of the map's cells (positions) and the live banner of the form; a saved risk's
 * level is read with `effectiveRiskLevel`. (The old screen used 15 / 9 / 4 here, which disagreed with the server for scores 4, 9, 15 and 16.)
 */
export function riskLevel(score: number): RiskLevel {
  if (score >= 17) return 'critical'
  if (score >= 10) return 'high'
  if (score >= 5) return 'medium'
  return 'low'
}

/** The level of a saved risk: the server's own `riskLevel` when it is one of the four known levels, else the one worked out from the score. Per row. */
export function effectiveRiskLevel(r: {
  riskLevel?: string | null
  probability: number
  impact: number
}): RiskLevel {
  return isRiskLevel(r.riskLevel) ? r.riskLevel : riskLevel(riskScore(r.probability, r.impact))
}

/** The residual level of a saved risk: the server's `residualLevel` when valid, else worked out from the residual score. */
export function effectiveResidualLevel(r: {
  residualLevel?: string | null
  residualScore: number
}): RiskLevel {
  return isRiskLevel(r.residualLevel) ? r.residualLevel : riskLevel(r.residualScore)
}

export function riskLevelTone(level: RiskLevel): Tone {
  switch (level) {
    case 'critical':
    case 'high':
      return 'danger'
    case 'medium':
      return 'warning'
    default:
      return 'success'
  }
}

export function riskStatusTone(status: string): Tone {
  if (status === 'open') return 'accent'
  if (status === 'mitigated') return 'success'
  return 'neutral'
}

export const RISK_STATUS_ORDER = ['open', 'mitigated', 'accepted', 'closed', 'transferred']

/** Moving a risk out of "open" (mitigated, accepted, closed, transferred) is a decision, so it asks first; reopening one does not. */
export function riskStatusNeedsConfirm(status: string): boolean {
  return status !== 'open'
}

export interface RiskLike {
  id: string
  probability: number
  impact: number
  /** The server's level; a missing or unknown one falls back to the computed level for that row. */
  riskLevel?: string | null
  status: string
  category: string
  title: string
  riskNo: string
  reviewDate: string | null
}

export interface RiskSummary {
  total: number
  open: number
  /** Open risks whose level is high or critical (the server's level, computed only where it is missing). */
  highOpen: number
  mitigated: number
  /** Open risks whose review date has passed (strictly before today). A risk with no review date is not "due". */
  dueForReview: number
}

export function summariseRisks(risks: readonly RiskLike[], today: string): RiskSummary {
  const open = risks.filter((r) => r.status === 'open')
  return {
    total: risks.length,
    open: open.length,
    highOpen: open.filter((r) => {
      const level = effectiveRiskLevel(r)
      return level === 'high' || level === 'critical'
    }).length,
    mitigated: risks.filter((r) => r.status === 'mitigated').length,
    dueForReview: open.filter((r) => !!r.reviewDate && r.reviewDate < today).length,
  }
}

/** How many risks sit in each cell of the map, keyed "probability,impact". */
export function cellCounts(
  risks: readonly { probability: number; impact: number }[],
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const r of risks) {
    const k = `${r.probability},${r.impact}`
    counts[k] = (counts[k] ?? 0) + 1
  }
  return counts
}

export interface RiskFilter {
  statuses: readonly string[]
  /** "probability,impact" of the clicked map cell, or null. */
  cell: string | null
  category: string
  level: string
  query: string
}

export function filterRisks<T extends RiskLike>(risks: readonly T[], f: RiskFilter): T[] {
  return risks.filter(
    (r) =>
      (f.statuses.length === 0 || f.statuses.includes(r.status)) &&
      (f.cell === null || f.cell === `${r.probability},${r.impact}`) &&
      (f.category === 'all' || r.category === f.category) &&
      (f.level === 'all' || effectiveRiskLevel(r) === f.level) &&
      matchesQuery(f.query, r.riskNo, r.title),
  )
}
