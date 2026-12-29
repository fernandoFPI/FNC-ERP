// Rules of the project's Planning tab frame: the four header figures, the grouping of the twelve earned-value numbers, the money format.
import { describe, it, expect } from 'vitest'
import {
  evmPanels,
  fmtPlanMoney,
  indexTone,
  summarisePlanning,
  tcpiTone,
  varianceTone,
  type PlanEvm,
} from '../planningSummary'

const evm = (over: Partial<PlanEvm> = {}): PlanEvm => ({
  bac: 1000,
  pv: 400,
  ev: 300,
  ac: 350,
  sv: -100,
  cv: -50,
  spi: 0.75,
  cpi: 0.86,
  eac: 1160,
  etc: 810,
  vac: -160,
  tcpi: 1.08,
  criticalPathComplete: 20,
  statusDate: '2026-12-01',
  ...over,
})

const acts = (...a: [boolean, number][]) =>
  a.map(([isCritical, percentComplete]) => ({ isCritical, percentComplete }))

describe('summarisePlanning', () => {
  it('progress is earned value over budget, in percent', () => {
    expect(summarisePlanning(evm(), []).progress).toBeCloseTo(30)
  })

  it('has dashes, never zeros, without a schedule', () => {
    const s = summarisePlanning(null, acts([true, 0]))
    expect(s.progress).toBeNull()
    expect(s.spi).toBeNull()
    expect(s.cpi).toBeNull()
  })

  it('progress needs a budget; it is kept between 0 and 100', () => {
    expect(summarisePlanning(evm({ bac: 0 }), []).progress).toBeNull()
    expect(summarisePlanning(evm({ ev: 5000 }), []).progress).toBe(100)
    expect(summarisePlanning(evm({ ev: -5 }), []).progress).toBe(0)
  })

  it('a ratio over nothing is a dash: SPI needs planned value, CPI needs actual cost', () => {
    expect(summarisePlanning(evm({ pv: 0, spi: 0 }), []).spi).toBeNull()
    expect(summarisePlanning(evm({ ac: 0, cpi: 0 }), []).cpi).toBeNull()
    expect(summarisePlanning(evm(), []).spi).toBe(0.75)
    expect(summarisePlanning(evm(), []).cpi).toBe(0.86)
  })

  it('counts the critical activities and how many of them have started', () => {
    const s = summarisePlanning(
      null,
      acts([true, 0], [true, 10], [true, 100], [false, 50], [false, 0]),
    )
    expect(s.criticalTotal).toBe(3)
    expect(s.criticalStarted).toBe(2)
    expect(s.activityTotal).toBe(5)
  })
})

describe('tones', () => {
  it('an index below 1 is bad, none is neither', () => {
    expect(indexTone(1)).toBe('good')
    expect(indexTone(0.99)).toBe('bad')
    expect(indexTone(null)).toBe('none')
  })
  it('a variance below zero is bad', () => {
    expect(varianceTone(0)).toBe('good')
    expect(varianceTone(-1)).toBe('bad')
    expect(varianceTone(null)).toBe('none')
  })
  it('TCPI at or below 1 is within reach', () => {
    expect(tcpiTone(1)).toBe('good')
    expect(tcpiTone(1.2)).toBe('bad')
  })
})

describe('fmtPlanMoney', () => {
  it('uses the currency it is given, never a dollar sign', () => {
    expect(fmtPlanMoney(880, 'IQD')).toBe('IQD 880')
    expect(fmtPlanMoney(4500, 'IQD')).toBe('IQD 4.5K')
    expect(fmtPlanMoney(1_200_000, 'USD')).toBe('USD 1.20M')
    expect(fmtPlanMoney(880, 'IQD')).not.toContain('$')
  })
  it('a negative keeps its sign in front of the whole figure', () => {
    expect(fmtPlanMoney(-2_500_000, 'USD')).toBe('-USD 2.50M')
    expect(fmtPlanMoney(-40, 'USD')).toBe('-USD 40')
  })
})

describe('evmPanels', () => {
  it('puts nine figures in the Cost panel and three in the Time panel', () => {
    const p = evmPanels(evm(), 'USD')
    expect(p.cost.map((f) => f.id)).toEqual([
      'bac',
      'ev',
      'ac',
      'cv',
      'cpi',
      'eac',
      'etc',
      'vac',
      'tcpi',
    ])
    expect(p.time.map((f) => f.id)).toEqual(['pv', 'sv', 'spi'])
  })

  it('colours the variances and indexes by their rule', () => {
    const p = evmPanels(evm(), 'USD')
    const tone = (id: string) => [...p.cost, ...p.time].find((f) => f.id === id)?.tone
    expect(tone('cv')).toBe('bad')
    expect(tone('sv')).toBe('bad')
    expect(tone('vac')).toBe('bad')
    expect(tone('cpi')).toBe('bad')
    expect(tone('spi')).toBe('bad')
    expect(tone('tcpi')).toBe('bad')
    expect(tone('bac')).toBe('none')
    const good = evmPanels(evm({ cv: 10, sv: 10, vac: 10, cpi: 1.1, spi: 1.2, tcpi: 0.9 }), 'USD')
    expect([...good.cost, ...good.time].filter((f) => f.tone === 'bad')).toEqual([])
  })

  it('shows a dash for an index over nothing', () => {
    const p = evmPanels(evm({ pv: 0, ac: 0 }), 'USD')
    expect(p.time.find((f) => f.id === 'spi')?.value).toBe('—')
    expect(p.cost.find((f) => f.id === 'cpi')?.value).toBe('—')
  })

  it('writes every money figure in the currency given', () => {
    const p = evmPanels(evm(), 'IQD')
    expect(p.cost.find((f) => f.id === 'bac')?.value).toBe('IQD 1.0K')
    expect(p.time.find((f) => f.id === 'pv')?.value).toBe('IQD 400')
  })
})
