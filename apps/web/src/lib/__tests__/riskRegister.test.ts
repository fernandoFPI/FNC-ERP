// The rules of the Risk Register tab: score and level cut-offs (one function for the map, the form banner and the rows), the four header
// figures, the map's cell counts, the list filter and which status moves ask first.
import { describe, it, expect } from 'vitest'
import {
  RISK_LEVELS,
  RISK_STATUS_ORDER,
  cellCounts,
  effectiveResidualLevel,
  effectiveRiskLevel,
  filterRisks,
  isRiskLevel,
  riskLevel,
  riskLevelTone,
  riskScore,
  riskStatusNeedsConfirm,
  riskStatusTone,
  summariseRisks,
} from '../riskRegister'

const risk = (
  id: string,
  probability: number,
  impact: number,
  status = 'open',
  over: {
    riskLevel?: string | null
    category?: string
    title?: string
    reviewDate?: string | null
  } = {},
) => ({
  id,
  probability,
  impact,
  status,
  category: 'cost',
  title: `Risk ${id}`,
  riskNo: `R-0${id}`,
  reviewDate: null as string | null,
  ...over,
})

describe('score and level', () => {
  it('multiplies probability by impact', () => {
    expect(riskScore(4, 5)).toBe(20)
    expect(riskScore(1, 1)).toBe(1)
  })

  it("cuts at the server's 17 critical, 10 high, 5 medium and low below (resolvers.ts riskLevel)", () => {
    expect(riskLevel(25)).toBe('critical')
    expect(riskLevel(17)).toBe('critical')
    expect(riskLevel(16)).toBe('high')
    expect(riskLevel(10)).toBe('high')
    expect(riskLevel(9)).toBe('medium')
    expect(riskLevel(5)).toBe('medium')
    expect(riskLevel(4)).toBe('low')
    expect(riskLevel(1)).toBe('low')
  })

  it('has a level for every cell of the 5 x 5 map', () => {
    const counts: Record<string, number> = { low: 0, medium: 0, high: 0, critical: 0 }
    for (let p = 1; p <= 5; p++)
      for (let i = 1; i <= 5; i++) counts[riskLevel(riskScore(p, i))] += 1
    expect(counts).toEqual({ low: 8, medium: 7, high: 7, critical: 3 })
  })

  it('knows the four levels and nothing else', () => {
    expect(RISK_LEVELS).toEqual(['low', 'medium', 'high', 'critical'])
    for (const l of RISK_LEVELS) expect(isRiskLevel(l)).toBe(true)
    for (const bad of ['', 'severe', 'HIGH', null, undefined, 3])
      expect(isRiskLevel(bad)).toBe(false)
  })

  it("reads a saved risk's level from the server's field, even when it differs from the computed one", () => {
    // 16 would compute to high; the server says critical
    expect(effectiveRiskLevel({ riskLevel: 'critical', probability: 4, impact: 4 })).toBe(
      'critical',
    )
    // 20 would compute to critical; the server says low
    expect(effectiveRiskLevel({ riskLevel: 'low', probability: 4, impact: 5 })).toBe('low')
  })

  it('falls back to the computed level for a row with no usable server level, and only for that row', () => {
    expect(effectiveRiskLevel({ probability: 4, impact: 5 })).toBe('critical')
    expect(effectiveRiskLevel({ riskLevel: null, probability: 3, impact: 3 })).toBe('medium')
    expect(effectiveRiskLevel({ riskLevel: '', probability: 1, impact: 1 })).toBe('low')
    expect(effectiveRiskLevel({ riskLevel: 'severe', probability: 3, impact: 4 })).toBe('high')
    // a neighbour with a good level is not touched by it
    expect(effectiveRiskLevel({ riskLevel: 'low', probability: 5, impact: 5 })).toBe('low')
  })

  it('reads the residual level the same way', () => {
    expect(effectiveResidualLevel({ residualLevel: 'high', residualScore: 2 })).toBe('high')
    expect(effectiveResidualLevel({ residualLevel: null, residualScore: 12 })).toBe('high')
    expect(effectiveResidualLevel({ residualLevel: 'bogus', residualScore: 17 })).toBe('critical')
  })

  it('gives each level a tone', () => {
    expect(riskLevelTone('critical')).toBe('danger')
    expect(riskLevelTone('high')).toBe('danger')
    expect(riskLevelTone('medium')).toBe('warning')
    expect(riskLevelTone('low')).toBe('success')
  })

  it('colours the statuses and asks before anything but reopening', () => {
    expect(riskStatusTone('open')).toBe('accent')
    expect(riskStatusTone('mitigated')).toBe('success')
    expect(riskStatusTone('closed')).toBe('neutral')
    expect(riskStatusNeedsConfirm('open')).toBe(false)
    for (const s of ['mitigated', 'accepted', 'closed', 'transferred']) {
      expect(riskStatusNeedsConfirm(s)).toBe(true)
    }
    expect(RISK_STATUS_ORDER).toEqual(['open', 'mitigated', 'accepted', 'closed', 'transferred'])
  })
})

describe('summariseRisks', () => {
  const today = '2026-06-15'
  const risks = [
    risk('1', 4, 4, 'open', { reviewDate: '2026-06-01' }), // open, 16 (high), due
    risk('2', 3, 3, 'open', { reviewDate: '2026-06-15' }), // open, 9 (medium), review today is not yet due
    risk('3', 1, 2, 'open', { reviewDate: null }), // open, 2, no review date
    risk('4', 5, 5, 'mitigated', { reviewDate: '2020-01-01' }), // not open: neither high-open nor due
    risk('5', 2, 4, 'accepted'),
    risk('6', 3, 4, 'open', { reviewDate: '2026-05-01' }), // open, 12 (high), due
  ]
  const s = summariseRisks(risks, today)

  it('counts the register and the open risks', () => {
    expect(s.total).toBe(6)
    expect(s.open).toBe(4)
  })
  it('counts only OPEN risks whose level is high or critical (no server level here: computed)', () => {
    // 16 and 12 are high; the 9 is medium with the server's cut-offs; the 25 is mitigated
    expect(s.highOpen).toBe(2)
  })
  it("counts the server's level when there is one", () => {
    const withLevels = summariseRisks(
      [
        risk('1', 1, 1, 'open', { riskLevel: 'critical' }), // computes to low, the server says critical: counts
        risk('2', 5, 5, 'open', { riskLevel: 'low' }), // computes to critical, the server says low: does not
        risk('3', 3, 4, 'open', { riskLevel: 'high' }),
        risk('4', 5, 5, 'closed', { riskLevel: 'critical' }), // not open
        risk('5', 4, 4, 'open', { riskLevel: 'severe' }), // unknown level: computed (16, high) for this row only
        risk('6', 1, 2, 'open', { riskLevel: null }), // computed (2, low)
      ],
      today,
    )
    expect(withLevels.highOpen).toBe(3)
  })
  it('counts the mitigated risks', () => {
    expect(s.mitigated).toBe(1)
  })
  it('counts open risks whose review date is before today, and not those with none', () => {
    expect(s.dueForReview).toBe(2)
  })
  it('is all zero for an empty register', () => {
    expect(summariseRisks([], today)).toEqual({
      total: 0,
      open: 0,
      highOpen: 0,
      mitigated: 0,
      dueForReview: 0,
    })
  })
})

describe('cellCounts', () => {
  it('counts risks per probability,impact cell', () => {
    expect(cellCounts([risk('1', 4, 4), risk('2', 4, 4), risk('3', 1, 5)])).toEqual({
      '4,4': 2,
      '1,5': 1,
    })
    expect(cellCounts([])).toEqual({})
  })
})

describe('filterRisks', () => {
  const risks = [
    risk('1', 4, 4, 'open', { category: 'schedule', title: 'Late chillers' }),
    risk('2', 3, 4, 'open', { category: 'cost', title: 'Currency swing' }),
    risk('3', 1, 5, 'mitigated', { category: 'hse', title: 'Scaffold collapse' }),
    risk('4', 1, 1, 'closed', { category: 'cost', title: 'Minor delay' }),
  ]
  const base = {
    statuses: [] as string[],
    cell: null as string | null,
    category: 'all',
    level: 'all',
    query: '',
  }
  const ids = (f: Partial<typeof base>) => filterRisks(risks, { ...base, ...f }).map((r) => r.id)

  it('shows everything with no filter', () => {
    expect(ids({})).toEqual(['1', '2', '3', '4'])
  })
  it('filters by ticked statuses', () => {
    expect(ids({ statuses: ['open'] })).toEqual(['1', '2'])
    expect(ids({ statuses: ['mitigated', 'closed'] })).toEqual(['3', '4'])
  })
  it('filters by the chosen map cell', () => {
    expect(ids({ cell: '4,4' })).toEqual(['1'])
    expect(ids({ cell: '2,2' })).toEqual([])
  })
  it('filters by category', () => {
    expect(ids({ category: 'cost' })).toEqual(['2', '4'])
  })
  it('filters by the level worked out from probability times impact when the risk has no server level', () => {
    // 16 and 12 are high with the server's cut-offs, 5 is medium, 1 is low
    expect(ids({ level: 'critical' })).toEqual([])
    expect(ids({ level: 'high' })).toEqual(['1', '2'])
    expect(ids({ level: 'medium' })).toEqual(['3'])
    expect(ids({ level: 'low' })).toEqual(['4'])
  })
  it("filters by the server's level when the risk has one, whatever its score", () => {
    const leveled = [
      risk('1', 1, 1, 'open', { riskLevel: 'critical' }),
      risk('2', 5, 5, 'open', { riskLevel: 'low' }),
      risk('3', 2, 2, 'open', { riskLevel: 'unknown' }), // computed: 4, low
    ]
    const at = (level: string) => filterRisks(leveled, { ...base, level }).map((r) => r.id)
    expect(at('critical')).toEqual(['1'])
    expect(at('low')).toEqual(['2', '3'])
    expect(at('high')).toEqual([])
  })
  it('searches the number and the title', () => {
    expect(ids({ query: 'chillers' })).toEqual(['1'])
    expect(ids({ query: 'r-03' })).toEqual(['3'])
    expect(ids({ query: 'nothing' })).toEqual([])
  })
  it('combines the filters', () => {
    expect(ids({ statuses: ['open'], category: 'cost' })).toEqual(['2'])
    expect(ids({ statuses: ['closed'], category: 'schedule' })).toEqual([])
  })
})
