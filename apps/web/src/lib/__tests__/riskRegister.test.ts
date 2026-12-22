// The rules of the Risk Register tab: score and level cut-offs (one function for the map, the form banner and the rows), the four header
// figures, the map's cell counts, the list filter and which status moves ask first.
import { describe, it, expect } from 'vitest'
import {
  RISK_STATUS_ORDER,
  cellCounts,
  filterRisks,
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
  over: Record<string, unknown> = {},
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

  it('cuts at 15 critical, 9 high, 4 medium and low below', () => {
    expect(riskLevel(25)).toBe('critical')
    expect(riskLevel(15)).toBe('critical')
    expect(riskLevel(14)).toBe('high')
    expect(riskLevel(9)).toBe('high')
    expect(riskLevel(8)).toBe('medium')
    expect(riskLevel(4)).toBe('medium')
    expect(riskLevel(3)).toBe('low')
    expect(riskLevel(1)).toBe('low')
  })

  it('has a level for every cell of the 5 x 5 map', () => {
    const counts: Record<string, number> = { low: 0, medium: 0, high: 0, critical: 0 }
    for (let p = 1; p <= 5; p++) for (let i = 1; i <= 5; i++) counts[riskLevel(riskScore(p, i))] += 1
    expect(counts).toEqual({ low: 5, medium: 9, high: 5, critical: 6 })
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
    risk('1', 4, 4, 'open', { reviewDate: '2026-06-01' }), // open, 16, due
    risk('2', 3, 3, 'open', { reviewDate: '2026-06-15' }), // open, 9, review today is not yet due
    risk('3', 1, 2, 'open', { reviewDate: null }), // open, 2, no review date
    risk('4', 5, 5, 'mitigated', { reviewDate: '2020-01-01' }), // not open: neither high-open nor due
    risk('5', 2, 4, 'accepted'),
    risk('6', 3, 4, 'open', { reviewDate: '2026-05-01' }), // open, 12, due
  ]
  const s = summariseRisks(risks, today)

  it('counts the register and the open risks', () => {
    expect(s.total).toBe(6)
    expect(s.open).toBe(4)
  })
  it('counts only OPEN risks scoring 9 or more as high or critical', () => {
    expect(s.highOpen).toBe(3)
  })
  it('counts the mitigated risks', () => {
    expect(s.mitigated).toBe(1)
  })
  it('counts open risks whose review date is before today, and not those with none', () => {
    expect(s.dueForReview).toBe(2)
  })
  it('is all zero for an empty register', () => {
    expect(summariseRisks([], today)).toEqual({ total: 0, open: 0, highOpen: 0, mitigated: 0, dueForReview: 0 })
  })
})

describe('cellCounts', () => {
  it('counts risks per probability,impact cell', () => {
    expect(cellCounts([risk('1', 4, 4), risk('2', 4, 4), risk('3', 1, 5)])).toEqual({ '4,4': 2, '1,5': 1 })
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
  const base = { statuses: [] as string[], cell: null as string | null, category: 'all', level: 'all', query: '' }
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
  it('filters by level computed from probability times impact', () => {
    expect(ids({ level: 'critical' })).toEqual(['1'])
    expect(ids({ level: 'high' })).toEqual(['2'])
    expect(ids({ level: 'medium' })).toEqual(['3'])
    expect(ids({ level: 'low' })).toEqual(['4'])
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
