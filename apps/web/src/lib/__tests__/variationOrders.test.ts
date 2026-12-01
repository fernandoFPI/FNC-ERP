// The figures of the Variation Orders tab (playbook #138): which VOs count where, and why money is never added across currencies.
import { describe, it, expect } from 'vitest'
import {
  VO_STATUS_ORDER,
  approvedAmount,
  effectiveVoCurrency,
  isWaitingVO,
  summariseVOs,
  voCurrencies,
  type VOLike,
} from '../variationOrders'

const vo = (over: Partial<VOLike>): VOLike => ({
  status: 'draft',
  currencyCode: 'USD',
  voValue: 0,
  approvedValue: null,
  scheduleImpactDays: 0,
  changeType: 'additional_work',
  initiatedBy: 'client',
  ...over,
})

describe('isWaitingVO', () => {
  it('is true for submitted and under review only', () => {
    expect(isWaitingVO('submitted')).toBe(true)
    expect(isWaitingVO('under_review')).toBe(true)
    for (const s of ['draft', 'approved', 'rejected', 'partial', 'on_hold'])
      expect(isWaitingVO(s)).toBe(false)
  })
})

describe('approvedAmount', () => {
  it('is what the client approved, which may differ from what was asked for', () => {
    expect(approvedAmount({ approvedValue: 38500, voValue: 42000 })).toBe(38500)
  })
  it('falls back to the asked value when nothing was recorded, and keeps an approved 0', () => {
    expect(approvedAmount({ approvedValue: null, voValue: 42000 })).toBe(42000)
    expect(approvedAmount({ approvedValue: 0, voValue: 42000 })).toBe(0)
  })
})

describe('voCurrencies and effectiveVoCurrency', () => {
  it('puts the currency most VOs use first, then the others alphabetically', () => {
    const list = voCurrencies([
      { currencyCode: 'IQD' },
      { currencyCode: 'USD' },
      { currencyCode: 'USD' },
      { currencyCode: 'EUR' },
    ])
    expect(list).toEqual(['USD', 'EUR', 'IQD'])
  })
  it('breaks a tie alphabetically', () => {
    expect(voCurrencies([{ currencyCode: 'USD' }, { currencyCode: 'IQD' }])).toEqual(['IQD', 'USD'])
  })
  it('is empty for a project with no VOs, and then shows USD', () => {
    expect(voCurrencies([])).toEqual([])
    expect(effectiveVoCurrency(null, [])).toBe('USD')
  })
  it('keeps a chosen currency while a VO is still in it, else the first on offer', () => {
    expect(effectiveVoCurrency('IQD', ['USD', 'IQD'])).toBe('IQD')
    expect(effectiveVoCurrency(null, ['USD', 'IQD'])).toBe('USD')
    expect(effectiveVoCurrency('EUR', ['USD', 'IQD'])).toBe('USD')
  })
})

describe('summariseVOs: money is per currency', () => {
  const vos = [
    vo({ status: 'draft', voValue: 3100, changeType: 'omission', initiatedBy: 'contractor' }),
    vo({ status: 'approved', voValue: 42000, approvedValue: 38500, scheduleImpactDays: 7 }),
    vo({ status: 'under_review', voValue: -9800, scheduleImpactDays: -3 }),
    vo({ status: 'submitted', voValue: 15200 }),
    vo({ status: 'rejected', voValue: 21000, scheduleImpactDays: -10 }),
    vo({ status: 'submitted', currencyCode: 'IQD', voValue: 12500000, scheduleImpactDays: 2 }),
    vo({ status: 'approved', currencyCode: 'IQD', voValue: 100, scheduleImpactDays: 4 }),
  ]

  it('adds only the VOs of the chosen currency', () => {
    const s = summariseVOs(vos, 'USD')
    expect(s.approved).toEqual({ count: 1, value: 38500 })
    expect(s.pending).toEqual({ count: 2, value: 15200 - 9800 })
    expect(s.draft).toEqual({ count: 1, value: 3100 })
    expect(s.rejected).toEqual({ count: 1, value: 21000 })
    const iqd = summariseVOs(vos, 'IQD')
    expect(iqd.approved).toEqual({ count: 1, value: 100 })
    expect(iqd.pending).toEqual({ count: 1, value: 12500000 })
    expect(iqd.draft).toEqual({ count: 0, value: 0 })
  })

  it('counts every VO and every waiting VO whatever the currency', () => {
    expect(summariseVOs(vos, 'USD').total).toBe(7)
    expect(summariseVOs(vos, 'IQD').total).toBe(7)
    expect(summariseVOs(vos, 'USD').waiting).toBe(3)
    expect(summariseVOs(vos, 'IQD').waiting).toBe(3)
  })

  it('moves the schedule only by approved VOs, in every currency (a delay has no currency)', () => {
    expect(summariseVOs(vos, 'USD').scheduleDays).toBe(7 + 4)
    expect(summariseVOs(vos, 'IQD').scheduleDays).toBe(7 + 4)
  })

  it('measures the bars against the absolute total, so an omission does not shrink the others', () => {
    const s = summariseVOs(vos, 'USD')
    expect(s.grand).toBe(42000 + 9800 + 15200 + 3100 + 21000)
  })

  it('groups the chosen currency by change type and by who raised it, biggest first', () => {
    const s = summariseVOs(vos, 'USD')
    expect(s.byChangeType).toEqual([
      ['additional_work', 42000 - 9800 + 15200 + 21000],
      ['omission', 3100],
    ])
    expect(s.byInitiator[0][0]).toBe('client')
    expect(s.byInitiator[1]).toEqual(['contractor', 3100])
  })

  it('is all zeros for a currency with no VO and for no VOs at all', () => {
    const none = summariseVOs(vos, 'EUR')
    expect(none.approved).toEqual({ count: 0, value: 0 })
    expect(none.grand).toBe(0)
    expect(none.byChangeType).toEqual([])
    const empty = summariseVOs([], 'USD')
    expect(empty.total).toBe(0)
    expect(empty.waiting).toBe(0)
    expect(empty.scheduleDays).toBe(0)
  })

  it('reads a figure that arrives as a numeric string, and a broken one as zero', () => {
    const s = summariseVOs(
      [
        vo({ status: 'submitted', voValue: '1250.5' as unknown as number }),
        vo({ status: 'submitted', voValue: Number.NaN }),
      ],
      'USD',
    )
    expect(s.pending.value).toBe(1250.5)
  })
})

describe('VO_STATUS_ORDER', () => {
  it("lists the statuses in the order of a VO's life, rejected last", () => {
    expect([...VO_STATUS_ORDER]).toEqual([
      'draft',
      'submitted',
      'under_review',
      'approved',
      'partial',
      'on_hold',
      'rejected',
    ])
  })
})
