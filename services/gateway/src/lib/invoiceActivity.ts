// The Activity tab of a project invoice: one history, built from everything the system knows (playbook #199).
//
// The tab used to read only the audit rows whose table is `project_invoices`, and most of what happens to an invoice never wrote
// one: it was created, edited, paid, voided, sent for review and given a bank account without a trace, and the rows that did
// exist said only `status: issued`. The history now has four sources:
//   1. the invoice itself (who created it and when; who issued it, as a fallback for older rows),
//   2. its payments (their own table, so every payment ever recorded shows, including those made before this change),
//   3. the audit rows written for it (status moves, edits, bank account, payment type, print attachment),
//   4. rows about OTHER records that belong to it (a fixed flag on a line or header field; the retention invoice that billed it).
// The server sends kinds and plain data, never sentences: the page words them in the viewer's language.
//
// A fact that exists in two places is shown once. "Created" always comes from the invoice's own columns, so the audit CREATE row of
// a retention invoice (which only adds the source invoices) is not a second entry; "issued" and "rejected" come from the audit row
// and fall back to the invoice's columns only when the audit has none (invoices handled before those rows were written).

type Row = Record<string, unknown>
export type RunQuery = (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>

/** The audit actions this tab writes and reads. Shared by the writers and the reader, so they cannot drift (playbook #30). */
export const INVOICE_AUDIT_ACTIONS = {
  edited: 'INVOICE_EDITED',
  bankAccount: 'INVOICE_BANK_ACCOUNT',
  paymentType: 'INVOICE_PAYMENT_TYPE',
  bankAccountDataFix: 'data_fix_invoice_bank_account',
} as const

export type InvoiceActivityKind =
  | 'created'
  | 'submitted'
  | 'approved'
  | 'issued'
  | 'cancelled'
  | 'voided'
  | 'rejected'
  | 'edited'
  | 'payment'
  | 'bank_account'
  | 'payment_type'
  | 'attachment_set'
  | 'attachment_removed'
  | 'retention_billed'
  | 'flag_confirmed'
  | 'other'

export interface InvoiceActivityEntry {
  id: string
  kind: InvoiceActivityKind
  /** UTC, fixed width (`2026-12-20T08:52:19.000000Z`): sorts as text and parses everywhere. */
  at: string
  userName: string | null
  /** JSON text; its shape depends on the kind (see mapAuditRow). */
  data: string
}

const AT = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
const WHO = `COALESCE(NULLIF(btrim(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), ''), u.email)`
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function obj(value: unknown): Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}
function str(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const s = String(value).trim()
  return s === '' ? null : s
}

/**
 * One audit row of the invoice into an entry. Exported for the tests. A row it does not know is kept as `other` with the action's
 * own name rather than dropped: a history that hides what it cannot word is how this tab was empty for so long.
 */
export function mapAuditRow(row: Row): Omit<InvoiceActivityEntry, 'id' | 'at' | 'userName'> | null {
  const action = String(row.action ?? '')
  const now = obj(row.new_values)
  const old = obj(row.old_values)

  if (action === 'CREATE') return null // "created" comes from the invoice's own columns (above)
  if (action === INVOICE_AUDIT_ACTIONS.edited) return { kind: 'edited', data: JSON.stringify(now) }
  if (action === INVOICE_AUDIT_ACTIONS.bankAccount)
    return {
      kind: 'bank_account',
      data: JSON.stringify({ from: str(old.label), to: str(now.label) }),
    }
  if (action === INVOICE_AUDIT_ACTIONS.paymentType)
    return {
      kind: 'payment_type',
      data: JSON.stringify({ from: str(old.payment_type), to: str(now.payment_type) }),
    }
  if (action === INVOICE_AUDIT_ACTIONS.bankAccountDataFix)
    return {
      kind: 'bank_account',
      data: JSON.stringify({ from: null, to: null, correction: true, reason: str(now.reason) }),
    }

  if (action === 'UPDATE') {
    if ('print_attachment_file_id' in now) {
      return {
        kind: now.print_attachment_file_id === null ? 'attachment_removed' : 'attachment_set',
        data: '{}',
      }
    }
    const status = str(now.status)
    const note = str(now.note)
    if (status === 'review') return { kind: 'submitted', data: JSON.stringify({ note }) }
    if (status === 'approved') return { kind: 'approved', data: JSON.stringify({ note }) }
    if (status === 'issued') return { kind: 'issued', data: JSON.stringify({ note }) }
    if (status === 'cancelled') return { kind: 'cancelled', data: JSON.stringify({ note }) }
    if (status === 'void')
      return { kind: 'voided', data: JSON.stringify({ reason: str(now.void_reason) }) }
    if (status === 'draft' && str(now.rejection_reason) !== null) {
      return {
        kind: 'rejected',
        data: JSON.stringify({
          reason: str(now.rejection_reason),
          linesFlagged: Number(now.lines_flagged ?? 0),
          headerFieldsFlagged: Number(now.header_fields_flagged ?? 0),
        }),
      }
    }
  }
  return { kind: 'other', data: JSON.stringify({ action }) }
}

export async function loadInvoiceActivity(
  run: RunQuery,
  companyId: string,
  invoiceId: string,
): Promise<InvoiceActivityEntry[]> {
  // a malformed id comes from the page: it is "nothing", never a database error
  if (!UUID_RE.test(invoiceId)) return []

  const inv = await run(
    `SELECT pi.id, pi.invoice_number, pi.is_retention_invoice, ${AT('pi.created_at')} AS created_at,
            ${AT('pi.issued_at')} AS issued_at_utc, ${AT('pi.rejected_at')} AS rejected_at_utc,
            pi.rejection_reason,
            (SELECT ${WHO} FROM users u WHERE u.id = pi.created_by) AS created_by_name,
            (SELECT ${WHO} FROM users u WHERE u.id = pi.issued_by) AS issued_by_name,
            (SELECT ${WHO} FROM users u WHERE u.id = pi.rejected_by) AS rejected_by_name
       FROM project_invoices pi
      WHERE pi.id = $1 AND pi.company_id = $2`,
    [invoiceId, companyId],
  )
  const invoice = inv.rows.at(0)
  if (!invoice) return [] // another company's invoice is indistinguishable from none

  const [audit, payments, billedBy, lineFlags, headerFlags] = await Promise.all([
    run(
      `SELECT al.id, al.action, al.old_values, al.new_values, ${AT('al.created_at')} AS at, ${WHO} AS user_name
         FROM audit_log al LEFT JOIN users u ON u.id = al.user_id
        WHERE al.table_name = 'project_invoices' AND al.record_id = $1 AND al.company_id = $2`,
      [invoiceId, companyId],
    ),
    run(
      `SELECT p.id, p.payment_date, p.amount, p.currency_code, p.payment_method, p.payment_reference, p.notes,
              ${AT('p.created_at')} AS at, ${WHO} AS user_name
         FROM project_invoice_payments p
         JOIN project_invoices pi ON pi.id = p.invoice_id AND pi.company_id = $2
         LEFT JOIN users u ON u.id = p.created_by
        WHERE p.invoice_id = $1`,
      [invoiceId, companyId],
    ),
    // the retention invoice that billed THIS invoice's retention: its CREATE row names the invoices it billed
    run(
      `SELECT al.id, ${AT('al.created_at')} AS at, ${WHO} AS user_name,
              bi.invoice_number, bi.gross_total, bi.currency_code
         FROM audit_log al
         JOIN project_invoices bi ON bi.id = al.record_id AND bi.company_id = $2
         LEFT JOIN users u ON u.id = al.user_id
        WHERE al.table_name = 'project_invoices' AND al.action = 'CREATE' AND al.company_id = $2
          AND (al.new_values -> 'source_invoices') @> to_jsonb($1::text)`,
      [invoiceId, companyId],
    ),
    run(
      `SELECT al.id, ${AT('al.created_at')} AS at, ${WHO} AS user_name, pl.line_number, pl.description
         FROM audit_log al
         JOIN project_invoice_lines pl ON pl.id = al.record_id AND pl.invoice_id = $1
         LEFT JOIN users u ON u.id = al.user_id
        WHERE al.table_name = 'project_invoice_lines' AND al.company_id = $2
          AND al.new_values ->> 'flag_resolved' = 'true'`,
      [invoiceId, companyId],
    ),
    // a header flag has no id of its own (its key is the invoice and the field), so its audit row is filed under the invoice
    run(
      `SELECT al.id, ${AT('al.created_at')} AS at, ${WHO} AS user_name, al.new_values ->> 'field' AS field
         FROM audit_log al
         LEFT JOIN users u ON u.id = al.user_id
        WHERE al.table_name = 'project_invoice_header_flags' AND al.record_id = $1 AND al.company_id = $2
          AND al.new_values ->> 'flag_resolved' = 'true'`,
      [invoiceId, companyId],
    ),
  ])

  const out: InvoiceActivityEntry[] = []

  // the retention invoice's own CREATE row says which invoices it billed
  const createRow = audit.rows.find((r) => r.action === 'CREATE')
  const sourceIds = Array.isArray(obj(createRow?.new_values).source_invoices)
    ? (obj(createRow?.new_values).source_invoices as unknown[])
        .map(String)
        .filter((s) => UUID_RE.test(s))
    : []
  let sourceNumbers: string[] = []
  if (sourceIds.length > 0) {
    const src = await run(
      `SELECT invoice_number FROM project_invoices WHERE id = ANY($1::uuid[]) AND company_id = $2 ORDER BY invoice_number`,
      [sourceIds, companyId],
    )
    sourceNumbers = src.rows.map((r) => String(r.invoice_number))
  }
  out.push({
    id: `created-${invoiceId}`,
    kind: 'created',
    at: String(invoice.created_at),
    userName: str(invoice.created_by_name),
    data: JSON.stringify({
      invoiceNumber: str(invoice.invoice_number),
      retentionInvoice: Boolean(invoice.is_retention_invoice),
      sourceNumbers,
    }),
  })

  let sawIssued = false
  let sawRejected = false
  for (const row of audit.rows) {
    const mapped = mapAuditRow(row)
    if (!mapped) continue
    if (mapped.kind === 'issued') sawIssued = true
    if (mapped.kind === 'rejected') sawRejected = true
    out.push({ id: String(row.id), at: String(row.at), userName: str(row.user_name), ...mapped })
  }
  if (!sawIssued && invoice.issued_at_utc) {
    out.push({
      id: `issued-${invoiceId}`,
      kind: 'issued',
      at: String(invoice.issued_at_utc),
      userName: str(invoice.issued_by_name),
      data: JSON.stringify({ note: null }),
    })
  }
  if (!sawRejected && invoice.rejected_at_utc) {
    out.push({
      id: `rejected-${invoiceId}`,
      kind: 'rejected',
      at: String(invoice.rejected_at_utc),
      userName: str(invoice.rejected_by_name),
      data: JSON.stringify({
        reason: str(invoice.rejection_reason),
        linesFlagged: 0,
        headerFieldsFlagged: 0,
      }),
    })
  }

  for (const p of payments.rows) {
    out.push({
      id: String(p.id),
      kind: 'payment',
      at: String(p.at),
      userName: str(p.user_name),
      data: JSON.stringify({
        amount: String(p.amount),
        currencyCode: str(p.currency_code),
        paymentDate: str(p.payment_date),
        method: str(p.payment_method),
        reference: str(p.payment_reference),
        notes: str(p.notes),
      }),
    })
  }
  for (const b of billedBy.rows) {
    out.push({
      id: String(b.id),
      kind: 'retention_billed',
      at: String(b.at),
      userName: str(b.user_name),
      data: JSON.stringify({
        invoiceNumber: str(b.invoice_number),
        amount: String(b.gross_total),
        currencyCode: str(b.currency_code),
      }),
    })
  }
  for (const f of lineFlags.rows) {
    out.push({
      id: String(f.id),
      kind: 'flag_confirmed',
      at: String(f.at),
      userName: str(f.user_name),
      data: JSON.stringify({
        target: 'line',
        lineNumber: Number(f.line_number),
        description: str(f.description),
      }),
    })
  }
  for (const f of headerFlags.rows) {
    out.push({
      id: String(f.id),
      kind: 'flag_confirmed',
      at: String(f.at),
      userName: str(f.user_name),
      data: JSON.stringify({ target: 'header', field: str(f.field) }),
    })
  }

  // newest first; rows of one transaction share a clock, so a fixed tie-break keeps the order the same on every load
  out.sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
  return out
}
