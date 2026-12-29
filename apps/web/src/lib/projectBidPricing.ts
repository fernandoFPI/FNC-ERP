// The Bid pricing panel of the Bidding tab (playbook #188): what a typed figure means and what a save sends.
//
// MIRROR of the server's rules (services/gateway/src/lib/projectBidPricing.ts): a figure is a number of at most
// two decimals, not negative, below 1e15. The server refuses anything else; this only lets the panel say so before
// it sends, and works out what changed, because the mutation treats a field it is not given as "leave it alone"
// and a null as "clear it". A test reads the server file and fails if the limit differs.
import {
  estimateProjectWht,
  whtPercentText,
  whtRateFromPercent,
  type ProjectWhtScenario,
} from './projectWht'

export const MAX_BID_MONEY = 1e15

export type MoneyProblem = 'number' | 'negative' | 'decimals' | 'large'
export type MoneyParse = { ok: true; value: number | null } | { ok: false; problem: MoneyProblem }

/** '' is "no figure" (null). Commas and spaces are tolerated; anything else that is not a number is refused. */
export function parseMoneyText(text: string): MoneyParse {
  const t = text.trim().replace(/[,\s]/g, '')
  if (t === '') return { ok: true, value: null }
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return { ok: false, problem: 'number' }
  const n = Number(t)
  if (!Number.isFinite(n)) return { ok: false, problem: 'number' }
  if (n < 0) return { ok: false, problem: 'negative' }
  if (n >= MAX_BID_MONEY) return { ok: false, problem: 'large' }
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return { ok: false, problem: 'decimals' }
  return { ok: true, value: Math.round(n * 100) / 100 }
}

/** What the panel's boxes hold (all text, as typed). */
export interface BidPricingDraft {
  projectValue: string
  rfqEstimatedCost: string
  whtApplies: boolean
  whtScenario: ProjectWhtScenario
  whtRatePct: string
}

/** The project as the page holds it (the fields of the page's project query). */
export interface BidPricingSource {
  projectValue?: number | null
  rfqEstimatedCost?: number | null
  whtApplies?: boolean | null
  whtScenario?: string | null
  whtRate?: number | null
}

const moneyText = (n: number | null | undefined) => (n == null ? '' : String(n))

export function draftFromProject(p: BidPricingSource): BidPricingDraft {
  const applies = p.whtApplies === true
  return {
    projectValue: moneyText(p.projectValue),
    rfqEstimatedCost: moneyText(p.rfqEstimatedCost),
    whtApplies: applies,
    whtScenario: p.whtScenario === 'fnc_pays' ? 'fnc_pays' : 'client_withholds',
    whtRatePct: applies && p.whtRate != null ? whtPercentText(p.whtRate) : '3',
  }
}

/**
 * "Amount to be received" under the Bid pricing panel: what the client actually pays FNC for the bid, worked out
 * from the SAVED figures (never from what is typed and not yet saved).
 *
 *   no WHT on the project            -> Bid Price
 *   WHT, client withholds and pays   -> Bid Price - WHT (the client keeps the tax and pays the authority itself)
 *   the tax authority
 *   WHT, client pays in full and     -> Bid Price (FNC remits the tax later, so it is not taken off what arrives)
 *   FNC remits annually
 *
 * The same rule the invoice page uses for the cash it expects (`client_withholds` only). Nothing here is stored: it
 * is read from the Bid Price and the WHT settings every time, and nothing is converted (one currency). `null`
 * until a Bid Price above zero is saved, so a screen draws nothing instead of a made-up 0.
 */
export type AmountToReceiveMode = 'no_wht' | 'client_withholds' | 'fnc_pays'
export interface AmountToReceive {
  mode: AmountToReceiveMode
  bidPrice: number
  /** The tax worked out (Bid Price x rate), whether or not it is taken off. `null` when WHT does not apply. */
  wht: number | null
  /** The rate as a percent text ('3.3'), `null` when WHT does not apply. */
  ratePct: string | null
  /** What is taken off the Bid Price: the tax for `client_withholds`, otherwise 0. */
  deducted: number
  amount: number
}

export function amountToReceive(p: BidPricingSource): AmountToReceive | null {
  const bid = p.projectValue
  if (bid == null || !Number.isFinite(bid) || bid <= 0) return null
  if (p.whtApplies !== true) {
    return { mode: 'no_wht', bidPrice: bid, wht: null, ratePct: null, deducted: 0, amount: bid }
  }
  const rate = p.whtRate ?? 0
  const wht = estimateProjectWht(bid, rate) ?? 0
  const clientWithholds = p.whtScenario !== 'fnc_pays'
  const deducted = clientWithholds ? wht : 0
  return {
    mode: clientWithholds ? 'client_withholds' : 'fnc_pays',
    bidPrice: bid,
    wht,
    ratePct: whtPercentText(rate),
    deducted,
    amount: Math.round((bid - deducted) * 10000) / 10000,
  }
}

export interface BidPricingPlan {
  /** What to send, or null when nothing changed (or something is invalid). Only the fields that changed. */
  input: Record<string, unknown> | null
  errors: { projectValue?: MoneyProblem; rfqEstimatedCost?: MoneyProblem; whtRate?: true }
  changed: boolean
}

export function planBidPricingSave(
  initial: BidPricingDraft,
  draft: BidPricingDraft,
): BidPricingPlan {
  const input: Record<string, unknown> = {}
  const errors: BidPricingPlan['errors'] = {}

  for (const key of ['projectValue', 'rfqEstimatedCost'] as const) {
    const now = parseMoneyText(draft[key])
    if (!now.ok) {
      errors[key] = now.problem
      continue
    }
    const before = parseMoneyText(initial[key])
    if (!before.ok || before.value !== now.value) input[key] = now.value
  }

  const whtChanged =
    draft.whtApplies !== initial.whtApplies ||
    (draft.whtApplies &&
      (draft.whtScenario !== initial.whtScenario ||
        whtRateFromPercent(draft.whtRatePct) !== whtRateFromPercent(initial.whtRatePct)))
  if (whtChanged) {
    if (!draft.whtApplies) {
      input.whtApplies = false
    } else {
      const rate = whtRateFromPercent(draft.whtRatePct)
      if (rate === null) errors.whtRate = true
      else {
        input.whtApplies = true
        input.whtScenario = draft.whtScenario
        input.whtRate = rate
      }
    }
  }

  const failed = Object.keys(errors).length > 0
  const sendable = Object.keys(input).length > 0
  // A bad value counts as a change too: Save stays pressable so that pressing it says what is wrong.
  return { input: failed || !sendable ? null : input, errors, changed: sendable || failed }
}
