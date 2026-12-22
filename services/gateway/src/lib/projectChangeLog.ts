// What a project edit changed, one History line per changed field (playbook #194).
//
// The edit form sends EVERY field on every save, and the old log line listed the names of all the fields that were sent, so a
// change to the location read "Updated: name, project type, client name, location, ..." and nothing said which one changed or
// to what. Now the row before the save is compared with the row after it, and only a field whose value really differs gets a
// line: `Updated location: Erbil → Duhok`. The Internal Cost Estimate is commercial and is hidden from technical-only team
// members, while the History tab is open to everyone who can see the project, so its line names the field and never a figure.
import { dayText } from './projectBidPricing.js'

type Row = Record<string, unknown>
export type RefKind = 'manager' | 'costCenter' | 'client' | 'clientContact'
export type RefNames = Partial<Record<RefKind, Record<string, string>>>

interface FieldDef {
  col: string
  label: string
  kind: 'text' | 'long' | 'date' | 'time' | 'money' | 'bool' | 'percent' | 'scenario' | 'ref'
  /** For money: the column that holds the currency. */
  currencyCol?: string
  /** For ref: which lookup names the id. */
  ref?: RefKind
  /** Commercial: the line says the field changed, never to what. */
  hidden?: boolean
}

export const PROJECT_CHANGE_FIELDS: readonly FieldDef[] = [
  { col: 'name', label: 'name', kind: 'text' },
  { col: 'description', label: 'description', kind: 'long' },
  { col: 'project_type', label: 'project type', kind: 'text' },
  { col: 'client_name', label: 'client name', kind: 'text' },
  { col: 'client_contact', label: 'client contact', kind: 'long' },
  { col: 'client_id', label: 'client', kind: 'ref', ref: 'client' },
  { col: 'client_contact_id', label: 'client contact person', kind: 'ref', ref: 'clientContact' },
  { col: 'rfq_number', label: 'RFQ number', kind: 'text' },
  { col: 'contract_name', label: 'contract name', kind: 'text' },
  { col: 'project_location', label: 'location', kind: 'text' },
  { col: 'receiving_date', label: 'receiving date', kind: 'date' },
  { col: 'submission_date', label: 'submission date', kind: 'date' },
  { col: 'submission_time', label: 'submission time', kind: 'time' },
  { col: 'site_visit_date', label: 'site visit date', kind: 'date' },
  { col: 'site_visit_time', label: 'site visit time', kind: 'time' },
  { col: 'question_date', label: 'question deadline date', kind: 'date' },
  { col: 'question_time', label: 'question deadline time', kind: 'time' },
  { col: 'planned_start_date', label: 'start date', kind: 'date' },
  { col: 'planned_end_date', label: 'end date', kind: 'date' },
  {
    col: 'project_value',
    label: 'bid price',
    kind: 'money',
    currencyCol: 'project_value_currency',
  },
  { col: 'project_value_currency', label: 'currency', kind: 'text' },
  { col: 'budget_amount', label: 'budget amount', kind: 'money', currencyCol: 'budget_currency' },
  { col: 'budget_currency', label: 'budget currency', kind: 'text' },
  {
    col: 'rfq_estimated_cost',
    label: 'internal cost estimate',
    kind: 'money',
    currencyCol: 'project_value_currency',
    hidden: true,
  },
  { col: 'project_manager_id', label: 'project manager', kind: 'ref', ref: 'manager' },
  { col: 'cost_center_id', label: 'cost center', kind: 'ref', ref: 'costCenter' },
  { col: 'wht_applies', label: 'withholding tax', kind: 'bool' },
  { col: 'wht_scenario', label: 'withholding tax scenario', kind: 'scenario' },
  { col: 'wht_rate', label: 'withholding tax rate', kind: 'percent' },
  { col: 'remarks', label: 'remarks', kind: 'long' },
]

export interface ProjectChange {
  col: string
  label: string
  summary: string
}

const EMPTY = '(empty)'
const LONG_TEXT_MAX = 80

const isEmpty = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

function cut(s: string): string {
  const chars = [...s.replace(/\s+/g, ' ').trim()]
  return chars.length > LONG_TEXT_MAX
    ? `${chars.slice(0, LONG_TEXT_MAX).join('')}…`
    : chars.join('')
}

const SCENARIOS: Record<string, string> = {
  client_withholds: 'client withholds',
  fnc_pays: 'FNC pays',
}

/** The id columns a change can be named through: the ones that differ, so the caller looks up only those. */
export function changedRefIds(before: Row, after: Row): Partial<Record<RefKind, string[]>> {
  const out: Partial<Record<RefKind, string[]>> = {}
  for (const f of PROJECT_CHANGE_FIELDS) {
    if (f.kind !== 'ref' || !f.ref) continue
    const a = before[f.col]
    const b = after[f.col]
    if (String(a ?? '') === String(b ?? '')) continue
    const ids = [a, b].filter((x): x is string => typeof x === 'string' && x !== '')
    if (ids.length > 0) out[f.ref] = [...(out[f.ref] ?? []), ...ids]
  }
  return out
}

function show(f: FieldDef, row: Row, names: RefNames): string {
  const v = row[f.col]
  if (isEmpty(v)) return EMPTY
  switch (f.kind) {
    case 'text':
      return cut(String(v))
    case 'long':
      return cut(String(v))
    case 'date':
      return dayText(v) ?? cut(String(v))
    case 'time':
      return String(v).slice(0, 5)
    case 'money': {
      const n = Number(v)
      const num = Number.isFinite(n)
        ? n.toLocaleString('en-US', { maximumFractionDigits: 4 })
        : String(v)
      const cur =
        f.currencyCol && !isEmpty(row[f.currencyCol]) ? ` ${String(row[f.currencyCol])}` : ''
      return `${num}${cur}`
    }
    case 'bool':
      return v === true || v === 't' || v === 'true' ? 'yes' : 'no'
    case 'percent': {
      const n = Number(v) * 100
      return Number.isFinite(n) ? `${Number(n.toFixed(2))}%` : String(v)
    }
    case 'scenario':
      return SCENARIOS[String(v)] ?? String(v)
    case 'ref':
      return f.ref ? (names[f.ref]?.[String(v)] ?? EMPTY) : EMPTY
  }
}

function same(f: FieldDef, a: unknown, b: unknown): boolean {
  if (isEmpty(a) && isEmpty(b)) return true
  if (isEmpty(a) !== isEmpty(b)) return false
  switch (f.kind) {
    case 'money':
    case 'percent':
      return Number(a) === Number(b)
    case 'date':
      return dayText(a) === dayText(b)
    case 'time':
      return String(a).slice(0, 5) === String(b).slice(0, 5)
    case 'bool':
      return (a === true || a === 't' || a === 'true') === (b === true || b === 't' || b === 'true')
    case 'text':
    case 'long':
      return String(a).trim() === String(b).trim()
    default:
      return String(a) === String(b)
  }
}

/**
 * The fields whose value differs between the row before a save and the row after it, one entry each, in the form's order.
 * `only` limits the comparison to those columns (a save that can only touch some of them).
 */
export function describeProjectChanges(
  before: Row,
  after: Row,
  names: RefNames = {},
  only?: readonly string[],
): ProjectChange[] {
  const out: ProjectChange[] = []
  const changed = new Set<string>()
  for (const f of PROJECT_CHANGE_FIELDS) {
    if (only && !only.includes(f.col)) continue
    if (!same(f, before[f.col], after[f.col])) changed.add(f.col)
  }
  for (const f of PROJECT_CHANGE_FIELDS) {
    if (!changed.has(f.col)) continue
    // The form's one Currency box sets the bid price currency and the budget currency together: one line, not two.
    if (
      f.col === 'budget_currency' &&
      changed.has('project_value_currency') &&
      String(before.budget_currency ?? '') === String(before.project_value_currency ?? '') &&
      String(after.budget_currency ?? '') === String(after.project_value_currency ?? '')
    )
      continue
    const summary = f.hidden
      ? `Updated ${f.label}`
      : `Updated ${f.label}: ${show(f, before, names)} → ${show(f, after, names)}`
    out.push({ col: f.col, label: f.label, summary })
  }
  return out
}
