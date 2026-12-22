import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  MAX_BID_MONEY,
  draftFromProject,
  parseMoneyText,
  planBidPricingSave,
  type BidPricingDraft,
} from '../projectBidPricing'

const BASE: BidPricingDraft = {
  projectValue: '1000',
  rfqEstimatedCost: '700',
  whtApplies: false,
  whtScenario: 'client_withholds',
  whtRatePct: '3',
}
const plan = (change: Partial<BidPricingDraft>, from: BidPricingDraft = BASE) =>
  planBidPricingSave(from, { ...from, ...change })

describe('parseMoneyText', () => {
  it('reads a figure with at most two decimals, and nothing as no figure', () => {
    expect(parseMoneyText('45100')).toEqual({ ok: true, value: 45100 })
    expect(parseMoneyText(' 12.5 ')).toEqual({ ok: true, value: 12.5 })
    expect(parseMoneyText('0')).toEqual({ ok: true, value: 0 })
    expect(parseMoneyText('1,250,000.75')).toEqual({ ok: true, value: 1250000.75 })
    expect(parseMoneyText('1 250')).toEqual({ ok: true, value: 1250 })
    expect(parseMoneyText('')).toEqual({ ok: true, value: null })
    expect(parseMoneyText('   ')).toEqual({ ok: true, value: null })
    expect(parseMoneyText('.5')).toEqual({ ok: true, value: 0.5 })
  })

  it('says what is wrong, as the server would', () => {
    expect(parseMoneyText('abc')).toEqual({ ok: false, problem: 'number' })
    expect(parseMoneyText('1e3')).toEqual({ ok: false, problem: 'number' })
    expect(parseMoneyText('12.3.4')).toEqual({ ok: false, problem: 'number' })
    expect(parseMoneyText('-5')).toEqual({ ok: false, problem: 'negative' })
    expect(parseMoneyText('10.123')).toEqual({ ok: false, problem: 'decimals' })
    expect(parseMoneyText('1000000000000000')).toEqual({ ok: false, problem: 'large' })
  })

  it('has the same limit as the server', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../../../services/gateway/src/lib/projectBidPricing.ts'),
      'utf8',
    )
    const limit = /const MAX_MONEY = ([0-9.e+]+)/.exec(src)?.[1]
    expect(Number(limit)).toBe(MAX_BID_MONEY)
    expect(src).toContain('at most two decimals')
  })
})

describe('draftFromProject', () => {
  it('turns the project into the text the boxes hold', () => {
    expect(
      draftFromProject({
        projectValue: 45100,
        rfqEstimatedCost: 31200.5,
        whtApplies: true,
        whtScenario: 'fnc_pays',
        whtRate: 0.0325,
      }),
    ).toEqual({
      projectValue: '45100',
      rfqEstimatedCost: '31200.5',
      whtApplies: true,
      whtScenario: 'fnc_pays',
      whtRatePct: '3.25',
    })
  })

  it('shows empty boxes for a project with no figures, tax off, and a 3 percent rate to start from', () => {
    expect(draftFromProject({})).toEqual({
      projectValue: '',
      rfqEstimatedCost: '',
      whtApplies: false,
      whtScenario: 'client_withholds',
      whtRatePct: '3',
    })
    expect(
      draftFromProject({ projectValue: null, whtApplies: false, whtRate: 0.05 }).whtRatePct,
    ).toBe('3')
  })

  it('treats an unknown scenario as the default one', () => {
    expect(
      draftFromProject({ whtApplies: true, whtScenario: 'other', whtRate: 0.03 }).whtScenario,
    ).toBe('client_withholds')
  })
})

describe('planBidPricingSave: only what changed is sent', () => {
  it('sends nothing when nothing changed, however the text is written', () => {
    expect(plan({})).toMatchObject({ input: null, changed: false })
    expect(plan({ projectValue: '1000.00' })).toMatchObject({ input: null, changed: false })
    expect(plan({ projectValue: ' 1,000 ' })).toMatchObject({ input: null, changed: false })
  })

  it('sends the Bid Price alone, or the estimate alone', () => {
    expect(plan({ projectValue: '2000' }).input).toEqual({ projectValue: 2000 })
    expect(plan({ rfqEstimatedCost: '800.5' }).input).toEqual({ rfqEstimatedCost: 800.5 })
  })

  it('sends null for a figure that was cleared, which is how the server clears it', () => {
    expect(plan({ projectValue: '' }).input).toEqual({ projectValue: null })
    expect(plan({ rfqEstimatedCost: '' }).input).toEqual({ rfqEstimatedCost: null })
  })

  it('a figure that was empty and stays empty is not sent', () => {
    expect(plan({ projectValue: '' }, { ...BASE, projectValue: '' }).input).toBeNull()
  })

  it('sends the whole tax setting when it is switched on, with the rate as a fraction', () => {
    expect(plan({ whtApplies: true }).input).toEqual({
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.03,
    })
    expect(plan({ whtApplies: true, whtScenario: 'fnc_pays', whtRatePct: '3.25' }).input).toEqual({
      whtApplies: true,
      whtScenario: 'fnc_pays',
      whtRate: 0.0325,
    })
  })

  it('sends only the off switch when it is switched off', () => {
    expect(plan({ whtApplies: false }, { ...BASE, whtApplies: true }).input).toEqual({
      whtApplies: false,
    })
  })

  it('sends the tax again when only its rate or its scenario changed while it is on', () => {
    const on = { ...BASE, whtApplies: true }
    expect(plan({ whtRatePct: '5' }, on).input).toEqual({
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.05,
    })
    expect(plan({ whtScenario: 'fnc_pays' }, on).input).toEqual({
      whtApplies: true,
      whtScenario: 'fnc_pays',
      whtRate: 0.03,
    })
  })

  it('changing the rate while the tax is off sends nothing', () => {
    expect(plan({ whtRatePct: '9', whtScenario: 'fnc_pays' }).input).toBeNull()
  })

  it('a rate written another way but equal is no change', () => {
    const on = { ...BASE, whtApplies: true }
    expect(plan({ whtRatePct: '3.0' }, on).input).toBeNull()
  })

  it('sends a bid price and a tax change together', () => {
    expect(plan({ projectValue: '1500', whtApplies: true }).input).toEqual({
      projectValue: 1500,
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.03,
    })
  })

  it('names each bad figure and sends nothing at all', () => {
    const bad = plan({
      projectValue: '-1',
      rfqEstimatedCost: '1.234',
      whtApplies: true,
      whtRatePct: '150',
    })
    expect(bad.input).toBeNull()
    expect(bad.errors).toEqual({
      projectValue: 'negative',
      rfqEstimatedCost: 'decimals',
      whtRate: true,
    })
    expect(bad.changed).toBe(true)
  })

  it('a bad rate is not an error while the tax is off', () => {
    expect(plan({ whtRatePct: 'abc' }).errors).toEqual({})
  })
})
