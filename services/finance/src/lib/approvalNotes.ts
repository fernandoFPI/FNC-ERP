// Approval notes (migration 348, playbook #157): an approver may leave a note when they approve, and it stays with the
// document for good. The same rules exist in services/gateway/src/lib/approvalNotes.ts (the requisition side); a test in
// each service reads both files and fails if the shared parts differ.

import type { PoolClient } from '@fnc-erp/db'

export const APPROVAL_NOTE_MAX_LENGTH = 1000

// Which steps may carry a note, per kind of document. There is no CHECK in the database (a second list drifts), so this is
// the list. Adding a step here is all a new approve button needs on the server.
export const APPROVAL_NOTE_STEPS = {
  expense_claim: ['approve', 'pass_audit'],
  employee_advance: ['approve'],
  requisition: ['approve', 'organizer_check', 'review_approval'],
} as const

export type ApprovalNoteEntity = keyof typeof APPROVAL_NOTE_STEPS

export function approvalNoteTooLongMessage(length: number): string {
  return `The note is ${length.toLocaleString('en-US')} characters, the limit is ${APPROVAL_NOTE_MAX_LENGTH.toLocaleString('en-US')}. Please shorten it.`
}

// What the caller typed, ready to store: trimmed, and null when there is nothing (a note is optional). Anything that is
// not text is treated as "no note" so an older client that sends something odd never blocks an approval; a note that is
// too long is the person's to fix, so it is reported (counted as the person sees it: one emoji or letter is one).
export function readApprovalNote(
  raw: unknown,
): { ok: true; note: string | null } | { ok: false; message: string } {
  if (typeof raw !== 'string') return { ok: true, note: null }
  const note = raw.trim()
  if (note === '') return { ok: true, note: null }
  const length = Array.from(note).length
  if (length > APPROVAL_NOTE_MAX_LENGTH) return { ok: false, message: approvalNoteTooLongMessage(length) }
  return { ok: true, note }
}

// Written inside the approval's own transaction, so a note never exists for an approval that did not happen and an
// approval never loses its note.
export async function addApprovalNote(
  client: PoolClient,
  args: {
    companyId: string
    userId: string
    entityType: ApprovalNoteEntity
    entityId: string
    step: string
    note: string
  },
): Promise<void> {
  const steps: readonly string[] = APPROVAL_NOTE_STEPS[args.entityType]
  if (!steps.includes(args.step)) throw new Error(`Unknown approval note step ${args.entityType}/${args.step}`)
  await client.query(
    `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [args.companyId, args.entityType, args.entityId, args.step, args.note, args.userId],
  )
}

// One column for any SELECT over the document: its notes, oldest first, with who wrote them. `alias` is the document's
// table alias in that SELECT. The company filter is repeated on purpose (a note is only ever read with its own company).
export function approvalNotesSelectSql(alias: string, entityType: ApprovalNoteEntity): string {
  return `COALESCE((
      SELECT json_agg(
               json_build_object(
                 'id', n.id, 'step', n.step, 'note', n.note, 'created_at', n.created_at,
                 'author_name', COALESCE(NULLIF(TRIM(nu.first_name || ' ' || nu.last_name), ''), nu.email)
               ) ORDER BY n.created_at, n.id)
        FROM approval_notes n
        LEFT JOIN users nu ON nu.id = n.created_by
       WHERE n.company_id = ${alias}.company_id AND n.entity_type = '${entityType}' AND n.entity_id = ${alias}.id
    ), '[]'::json) AS approval_notes`
}
