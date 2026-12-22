// The rules of the Risk Register tab in the shared project-tab frame: the score and level of a risk (ONE function used by the probability-by-impact
// map, the form's score banner and the rows), the four header figures, the map's cell counts, the list filter, and which status moves ask first.
// Pure, so one test file pins them.

import { matchesQuery } from './executionRecords'
import type { Tone } from './frameTone'

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical'

/** Probability times impact, both 1 to 5. */
export function riskScore(probability: number, impact: number): number {
  return probability * impact
}

/** 15 and over is critical, 9 and over high, 4 and over medium, below that low. */
export function riskLevel(score: number): RiskLevel {
  if (score >= 15) return 'critical'
  if (score >= 9) return 'high'
  if (score >= 4) return 'medium'
  return 'low'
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
  status: string
  category: string
  title: string
  riskNo: string
  reviewDate: string | null
}

export interface RiskSummary {
  total: number
  open: number
  /** Open risks scoring 9 or more (high or critical). */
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
    highOpen: open.filter((r) => riskScore(r.probability, r.impact) >= 9).length,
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
      (f.level === 'all' || riskLevel(riskScore(r.probability, r.impact)) === f.level) &&
      matchesQuery(f.query, r.riskNo, r.title),
  )
}
