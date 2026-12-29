import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  MAX_BID_MONEY,
  amountToReceive,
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

describe('amountToReceive: what the client actually pays', () => {
  const base = {
    projectValue: 24440,
    whtApplies: true,
    whtScenario: 'client_withholds',
    whtRate: 0.033,
  }

  it('is the Bid Price when no withholding tax applies', () => {
    expect(amountToReceive({ projectValue: 24440, whtApplies: false, whtRate: 0.033 })).toEqual({
      mode: 'no_wht',
      bidPrice: 24440,
      wht: null,
      ratePct: null,
      deducted: 0,
      amount: 24440,
    })
  })

  it('is Bid Price minus the tax when the client withholds it (the screenshot: 24,440 at 3.3%)', () => {
    expect(amountToReceive(base)).toEqual({
      mode: 'client_withholds',
      bidPrice: 24440,
      wht: 806.52,
      ratePct: '3.3',
      deducted: 806.52,
      amount: 23633.48,
    })
  })

  it('is the whole Bid Price when the client pays in full and FNC remits the tax later', () => {
    const r = amountToReceive({ ...base, whtScenario: 'fnc_pays' })
    expect(r).toMatchObject({ mode: 'fnc_pays', wht: 806.52, deducted: 0, amount: 24440 })
  })

  it('treats a project with no withholding setting at all as no tax', () => {
    expect(amountToReceive({ projectValue: 1000, whtRate: 0.03 })).toMatchObject({
      mode: 'no_wht',
      amount: 1000,
    })
    expect(amountToReceive({ projectValue: 1000, whtApplies: null, whtRate: 0.03 })?.amount).toBe(
      1000,
    )
  })

  it('treats a missing scenario as the client withholding (the form default)', () => {
    expect(amountToReceive({ ...base, whtScenario: null })?.mode).toBe('client_withholds')
  })

  it('takes nothing off when the rate is missing or zero', () => {
    expect(amountToReceive({ ...base, whtRate: null })?.amount).toBe(24440)
    expect(amountToReceive({ ...base, whtRate: 0 })?.amount).toBe(24440)
  })

  it('has no figure until a Bid Price above zero is saved', () => {
    expect(amountToReceive({})).toBeNull()
    expect(amountToReceive({ projectValue: null })).toBeNull()
    expect(amountToReceive({ projectValue: 0 })).toBeNull()
    expect(amountToReceive({ projectValue: Number.NaN })).toBeNull()
  })

  it('does not leave floating-point noise in the amount (1.1 less 1% is 1.089, not 1.0890000000000002)', () => {
    expect(amountToReceive({ projectValue: 1.1, whtApplies: true, whtRate: 0.01 })?.amount).toBe(
      1.089,
    )
  })

  it('rounds like the invoice does: the tax of 1,234.57 at 3.3% is 40.7408', () => {
    const r = amountToReceive({ ...base, projectValue: 1234.57 })
    expect(r?.wht).toBe(40.7408)
    expect(r?.amount).toBe(1193.8292)
  })
})
