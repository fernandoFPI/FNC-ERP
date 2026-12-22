// The pure rules of the invoice Activity tab (playbook #199). The gateway sends each entry as a kind plus plain data (JSON text);
// this file reads it safely and says how it is drawn. The words themselves come from the locale files in the component, so the
// tab speaks the viewer's language and Arabic never needs a rule of its own here.

export const ACTIVITY_KINDS = [
  'created',
  'submitted',
  'approved',
  'issued',
  'cancelled',
  'voided',
  'rejected',
  'edited',
  'payment',
  'bank_account',
  'payment_type',
  'attachment_set',
  'attachment_removed',
  'retention_billed',
  'flag_confirmed',
  'other',
] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export function isActivityKind(value: string): value is ActivityKind {
  return (ACTIVITY_KINDS as readonly string[]).includes(value)
}

export type ActivityVariant = 'default' | 'success' | 'warning' | 'danger'

/** The dot's colour: a refusal, a removal or an end reads red, a step forward or money in reads green, the rest is neutral. */
export function variantOf(kind: string): ActivityVariant {
  switch (kind) {
    case 'cancelled':
    case 'voided':
    case 'rejected':
    case 'attachment_removed':
      return 'danger'
    case 'approved':
    case 'issued':
    case 'payment':
    case 'flag_confirmed':
    case 'retention_billed':
      return 'success'
    case 'edited':
    case 'bank_account':
    case 'payment_type':
      return 'warning'
    default:
      return 'default'
  }
}

/** The entry's data as an object. Unreadable text is "no data", never an error: one odd row must not blank the whole tab. */
export function parseData(text: string | null | undefined): Record<string, unknown> {
  if (!text) return {}
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export interface LineBrief {
  description: string
  qty: string
  unitCost: string
  unit: string | null
}

export type EditRow =
  | { type: 'field'; field: string; from: string | null; to: string | null }
  | { type: 'total'; field: string; from: string; to: string }
  | { type: 'lineAdded'; line: LineBrief }
  | { type: 'lineRemoved'; line: LineBrief }
  | {
      type: 'lineChanged'
      description: string
      changes: {
        what: 'description' | 'qty' | 'unitCost' | 'unit'
        from: string | null
        to: string | null
      }[]
    }
  | { type: 'more'; kind: 'added' | 'removed' | 'changed'; n: number }

const FIELD_ORDER = [
  'invoice_date',
  'due_date',
  'currency_code',
  'client_contract_no',
  'bill_to_address',
  'deliver_to_address',
  'delivery_date',
  'period_of_performance',
  'retention_pct',
] as const
const TOTAL_ORDER = ['gross_total', 'retention_amount', 'net_payable'] as const

const asText = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : String(v)
const asBrief = (v: unknown): LineBrief => {
  const o = (v !== null && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    description: asText(o.description) ?? '',
    qty: asText(o.qty) ?? '0',
    unitCost: asText(o.unitCost) ?? '0',
    unit: asText(o.unit),
  }
}
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** What an edit changed, in the order the page reads: header fields, totals, then the lines. */
export function describeEdit(data: Record<string, unknown>): EditRow[] {
  const rows: EditRow[] = []
  const fields = (data.fields ?? {}) as Record<string, { from?: unknown; to?: unknown } | undefined>
  for (const field of FIELD_ORDER) {
    const f = fields[field]
    if (f) rows.push({ type: 'field', field, from: asText(f.from), to: asText(f.to) })
  }
  const totals = (data.totals ?? {}) as Record<string, { from?: unknown; to?: unknown } | undefined>
  for (const field of TOTAL_ORDER) {
    const t = totals[field]
    if (t) rows.push({ type: 'total', field, from: asText(t.from) ?? '0', to: asText(t.to) ?? '0' })
  }
  const lines = (data.lines ?? {}) as Record<string, unknown>
  for (const l of list(lines.added)) rows.push({ type: 'lineAdded', line: asBrief(l) })
  for (const l of list(lines.removed)) rows.push({ type: 'lineRemoved', line: asBrief(l) })
  for (const c of list(lines.changed)) {
    const o = (c !== null && typeof c === 'object' ? c : {}) as Record<string, unknown>
    const from = asBrief(o.from)
    const to = asBrief(o.to)
    const changes: Extract<EditRow, { type: 'lineChanged' }>['changes'] = []
    if (from.description !== to.description)
      changes.push({ what: 'description', from: from.description, to: to.description })
    if (from.qty !== to.qty) changes.push({ what: 'qty', from: from.qty, to: to.qty })
    if (from.unitCost !== to.unitCost)
      changes.push({ what: 'unitCost', from: from.unitCost, to: to.unitCost })
    if (from.unit !== to.unit) changes.push({ what: 'unit', from: from.unit, to: to.unit })
    rows.push({ type: 'lineChanged', description: to.description, changes })
  }
  const more = (lines.more ?? {}) as Record<string, unknown>
  for (const kind of ['added', 'removed', 'changed'] as const) {
    const n = Number(more[kind] ?? 0)
    if (n > 0) rows.push({ type: 'more', kind, n })
  }
  return rows
}

/** A stored retention fraction ("0.05") as the percentage a person reads ("5%"). */
export function retentionText(fraction: string | null): string | null {
  if (fraction === null) return null
  const n = Number(fraction)
  return Number.isFinite(n) ? `${String(Number((n * 100).toFixed(4)))}%` : fraction
}

/** A long value (an address) is cut for the list; the full text stays in the invoice. */
export function shorten(text: string, limit = 120): string {
  const chars = [...text]
  return chars.length > limit ? `${chars.slice(0, limit).join('')}...` : text
}
