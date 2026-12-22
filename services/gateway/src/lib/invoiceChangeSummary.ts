// What an edit of a project invoice changed, in a form the Activity tab can print (playbook #199).
//
// `updateProjectInvoice` rewrites the header and the lines in one transaction. Before this file it left nothing behind, so the
// Activity tab could not say that an invoice had been edited, let alone what was changed. This is the one rule that compares the
// invoice and its lines as they were with the way they are after the save, and answers "nothing changed" (null) or a summary
// small enough to store with the history row. It is pure: the caller reads both sides inside its own transaction.

/** The header fields an edit can change, and the totals it recalculates. Values arrive as the database returns them. */
export interface InvoiceHeaderSnapshot {
  invoice_date?: unknown
  due_date?: unknown
  currency_code?: unknown
  client_contract_no?: unknown
  bill_to_address?: unknown
  deliver_to_address?: unknown
  delivery_date?: unknown
  period_of_performance?: unknown
  retention_pct?: unknown
  gross_total?: unknown
  retention_amount?: unknown
  net_payable?: unknown
}

export interface InvoiceLineSnapshot {
  id: string
  description?: unknown
  qty?: unknown
  unit_cost?: unknown
  uom?: unknown
}

export interface LineBrief {
  description: string
  qty: string
  unitCost: string
  unit: string | null
}

export interface InvoiceEditSummary {
  /** Header fields that changed, as text: the stored dates stay `YYYY-MM-DD`, an empty value is null. */
  fields: Record<string, { from: string | null; to: string | null }>
  /** Totals that moved because of the edit; a number that did not move is left out. */
  totals: Record<string, { from: string; to: string }>
  lines: {
    added: LineBrief[]
    removed: LineBrief[]
    changed: { description: string; from: LineBrief; to: LineBrief }[]
    /** How many more of each kind there were beyond the lists above (a list stops at LIST_LIMIT). */
    more: { added: number; removed: number; changed: number }
  }
}

export const LIST_LIMIT = 20
export const DESCRIPTION_LIMIT = 80

const TEXT_FIELDS = [
  'invoice_date',
  'due_date',
  'currency_code',
  'client_contract_no',
  'bill_to_address',
  'deliver_to_address',
  'delivery_date',
  'period_of_performance',
] as const
const TOTAL_FIELDS = ['gross_total', 'retention_amount', 'net_payable'] as const

// Amounts differ only beyond what the database stores (four decimals): half of the last decimal is the tolerance.
const TOLERANCE = 0.00005

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const s = (value instanceof Date ? value.toISOString().slice(0, 10) : String(value)).trim()
  return s === '' ? null : s
}

function num(value: unknown): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** A stored number as plain text without trailing zeros ("12.5000" is "12.5"), so the page prints it as it is. */
function plain(value: unknown): string {
  const n = num(value)
  return String(Number(n.toFixed(4)))
}

function brief(l: InvoiceLineSnapshot): LineBrief {
  const description = [...(text(l.description) ?? '')]
  return {
    description:
      description.length > DESCRIPTION_LIMIT
        ? description.slice(0, DESCRIPTION_LIMIT).join('') + '...'
        : description.join(''),
    qty: plain(l.qty),
    unitCost: plain(l.unit_cost),
    unit: text(l.uom),
  }
}

function sameLine(a: InvoiceLineSnapshot, b: InvoiceLineSnapshot): boolean {
  return (
    (text(a.description) ?? '') === (text(b.description) ?? '') &&
    Math.abs(num(a.qty) - num(b.qty)) < TOLERANCE &&
    Math.abs(num(a.unit_cost) - num(b.unit_cost)) < TOLERANCE &&
    text(a.uom) === text(b.uom)
  )
}

export function summariseInvoiceEdit(
  before: InvoiceHeaderSnapshot,
  after: InvoiceHeaderSnapshot,
  linesBefore: readonly InvoiceLineSnapshot[],
  linesAfter: readonly InvoiceLineSnapshot[],
): InvoiceEditSummary | null {
  const fields: InvoiceEditSummary['fields'] = {}
  for (const key of TEXT_FIELDS) {
    const from = text(before[key])
    const to = text(after[key])
    if (from !== to) fields[key] = { from, to }
  }
  if (Math.abs(num(before.retention_pct) - num(after.retention_pct)) >= TOLERANCE) {
    fields.retention_pct = { from: plain(before.retention_pct), to: plain(after.retention_pct) }
  }

  const totals: InvoiceEditSummary['totals'] = {}
  for (const key of TOTAL_FIELDS) {
    if (Math.abs(num(before[key]) - num(after[key])) >= TOLERANCE) {
      totals[key] = { from: plain(before[key]), to: plain(after[key]) }
    }
  }

  const beforeById = new Map(linesBefore.map((l) => [l.id, l]))
  const afterIds = new Set(linesAfter.map((l) => l.id))
  const added = linesAfter.filter((l) => !beforeById.has(l.id))
  const removed = linesBefore.filter((l) => !afterIds.has(l.id))
  const changed = linesAfter.flatMap((l) => {
    const old = beforeById.get(l.id)
    return old && !sameLine(old, l) ? [{ old, now: l }] : []
  })

  const nothing =
    Object.keys(fields).length === 0 &&
    Object.keys(totals).length === 0 &&
    added.length === 0 &&
    removed.length === 0 &&
    changed.length === 0
  if (nothing) return null

  return {
    fields,
    totals,
    lines: {
      added: added.slice(0, LIST_LIMIT).map(brief),
      removed: removed.slice(0, LIST_LIMIT).map(brief),
      changed: changed.slice(0, LIST_LIMIT).map(({ old, now }) => ({
        description: brief(now).description,
        from: brief(old),
        to: brief(now),
      })),
      more: {
        added: Math.max(0, added.length - LIST_LIMIT),
        removed: Math.max(0, removed.length - LIST_LIMIT),
        changed: Math.max(0, changed.length - LIST_LIMIT),
      },
    },
  }
}
