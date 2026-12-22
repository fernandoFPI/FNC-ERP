// Who a journal entry made by a background job is "created by" (playbook #200).
//
// journal_entries.created_by is NOT NULL, and the worker used to fill it with `SELECT id FROM users LIMIT 1`: whichever
// user the database happened to return first, in any company. The Journal Entries page then showed a stranger as the
// creator of an invoice journal. The creator is now the person whose action caused the journal (the one who issued the
// invoice, approved the vendor bill, ...), and when a job has nobody behind it (a scheduled run) it is the one built-in
// System user that migration 362 creates. That user cannot sign in, holds no role and is hidden from the user list.
import { query } from './client.js'

/** The built-in user for journals made by a job with no person behind it (migration 362). Fixed so no lookup is needed. */
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-00000000f001'

type Candidate = string | null | undefined

/**
 * The first of `candidates` (in the order given) that is a real user, otherwise the System user. A candidate that no
 * longer exists is skipped, so a deleted user can never make the foreign key refuse the journal. Never throws for a
 * missing person: the journal is still made, created by System.
 */
export async function resolveJournalCreator(candidates: readonly Candidate[]): Promise<string> {
  const wanted = candidates.filter((c): c is string => typeof c === 'string' && c.length > 0)
  if (wanted.length === 0) return SYSTEM_USER_ID
  const found = await query<{ id: string }>(`SELECT id FROM users WHERE id = ANY($1::uuid[])`, [
    wanted,
  ])
  const real = new Set(found.rows.map((r) => r.id))
  return wanted.find((id) => real.has(id)) ?? SYSTEM_USER_ID
}
