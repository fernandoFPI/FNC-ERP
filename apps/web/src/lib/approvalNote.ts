// Approval notes (migration 348, playbook #157). The longest note the server accepts; a test pins this number to
// services/finance/src/lib/approvalNotes.ts and services/gateway/src/lib/approvalNotes.ts so the box and the server cannot drift.
export const APPROVAL_NOTE_MAX_LENGTH = 1000

/**
 * What the approve call sends for the note: the text typed, trimmed, or nothing at all when there is none (an empty note is
 * not a note). The box already stops at the limit; slicing again keeps a pasted value inside it too.
 */
export function noteToSend(typed: string): { note: string } | Record<string, never> {
  const note = typed.trim().slice(0, APPROVAL_NOTE_MAX_LENGTH).trim()
  return note === '' ? {} : { note }
}
