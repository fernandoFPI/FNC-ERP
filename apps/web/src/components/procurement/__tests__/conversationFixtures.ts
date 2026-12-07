// Shared by the page tests that mock Apollo: what the gateway's documentConversation answers for a document whose approval
// log is given. The page tests used to read the log from the document query; the Conversation tab reads its own query,
// so their mocks answer it with the same rows, shaped the way the gateway shapes them.
import type { ConversationEntry } from '../../../graphql/conversation'

export interface LogRow {
  id: string
  action: string
  from_status?: string | null
  to_status?: string | null
  /** a requisition's log rows name the actor here, a purchase order's in user_email */
  actor_name?: string | null
  user_email?: string | null
  actor_position?: string | null
  notes?: string | null
  created_at: string
}

export function conversationEntryFromLog(row: LogRow): ConversationEntry {
  return {
    id: row.id,
    source: 'event',
    kind: 'event',
    action: row.action,
    from_status: row.from_status ?? null,
    to_status: row.to_status ?? null,
    author_id: null,
    author_name: row.actor_name ?? row.user_email ?? null,
    author_position: row.actor_position ?? null,
    body: row.notes ?? null,
    po_line_id: null,
    line_label: null,
    created_at: row.created_at,
    mine: false,
  }
}

/** The result object useQuery gives for DocumentConversation. Build it once per test, not per call (see the page tests). */
export function conversationResult(
  log: LogRow[],
  extra: { unread?: number; entries?: ConversationEntry[] } = {},
) {
  const entries = [...log.map(conversationEntryFromLog), ...(extra.entries ?? [])]
  return {
    data: {
      documentConversation: {
        entries,
        total: entries.length,
        truncated: false,
        unread: extra.unread ?? 0,
      },
    },
    loading: false,
    refetch: () => undefined,
  }
}

export function conversationSummaryResult(unread = 0) {
  return { data: { documentConversationSummary: { unread } }, loading: false }
}

/** The operation name of a gql document, the way the page tests tell the queries apart. */
export function operationName(doc: unknown): string | undefined {
  return (
    doc as { definitions?: { kind?: string; name?: { value?: string } }[] }
  ).definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
}
