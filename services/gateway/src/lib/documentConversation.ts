// Conversation per requisition and per purchase order (migration 346, CONVERSATION_PLAN.md phase 1).
//
// The rules live here, apart from the resolvers, so one test file can pin each of them: what a message may say, how the
// system events and the typed messages are merged into one feed, and what counts as unread. Who may open a conversation
// is NOT decided here: it is the document's own gate (the purchase order's `canViewPurchaseOrderGW`, the requisition's
// company scope), passed in by the resolver, so the conversation can never be wider than the page it sits on.

import type { ConversationAttachment } from './conversationAttachments.js'

export const DOCUMENT_TYPES = ['requisition', 'purchase_order'] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

/** A message is plain text of at most this many characters (counted as a person sees them, code points). */
export const MESSAGE_MAX_LENGTH = 2000

/** The feed returns the newest entries up to this many; the answer says when older ones were left out. */
export const CONVERSATION_LIMIT = 500

export function parseDocumentType(value: unknown): DocumentType {
  if (value === 'requisition' || value === 'purchase_order') return value
  throw new Error('Unknown document type')
}

/** Trims a message and refuses an empty or too long one, with a sentence that says what to do. */
export function checkMessageBody(raw: unknown): string {
  const body = typeof raw === 'string' ? raw.trim() : ''
  if (!body) throw new Error('Write a message first')
  const length = Array.from(body).length
  if (length > MESSAGE_MAX_LENGTH)
    throw new Error(
      `The message is ${length.toLocaleString('en-US')} characters, the limit is ${MESSAGE_MAX_LENGTH.toLocaleString('en-US')}. Please shorten it.`,
    )
  return body
}

/**
 * An answer or a closing reason is judged exactly like a message (trimmed, not empty, at most MESSAGE_MAX_LENGTH
 * characters); only the sentence for "nothing written" says what was being written.
 */
export function checkWrittenText(raw: unknown, what: 'message' | 'answer' | 'reason'): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) {
    throw new Error(
      what === 'message'
        ? 'Write a message first'
        : what === 'answer'
          ? 'Write your answer first'
          : 'Write the reason for closing this question',
    )
  }
  return checkMessageBody(text)
}

/** What a message that points at a line says about it, kept on the message so it survives the line being removed. */
export function lineLabelFor(line: {
  line_number: number | null
  description: string | null
  product_name?: string | null
}): string {
  // an empty description falls back to the product name, so truthiness (not ??) is what is meant
  const own = line.description?.trim()
  const fallback = line.product_name?.trim()
  const name = (own ? own : (fallback ?? '')).slice(0, 120)
  const number = line.line_number ? `Line ${line.line_number}` : 'Line'
  return name ? `${number} · ${name}` : number
}

export interface EventRow {
  id: string
  sort_key: string
  action: string
  from_status: string | null
  to_status: string | null
  notes: string | null
  actor_id: string | null
  actor_name: string | null
  actor_position?: string | null
  created_at: string
  /** what was flagged at this event's moment (the rejection), when it has any */
  flags?: ConversationFlag[]
}

export interface MessageRow {
  id: string
  sort_key: string
  kind: string
  body: string
  /** null for a message imported from a line comment whose author could not be matched to one user (migration 351) */
  author_id: string | null
  author_name: string | null
  po_line_id: string | null
  line_label: string | null
  created_at: string
  /** questions only: who is asked; answers and closures: the question they settle (migration 347) */
  asked_user_id?: string | null
  asked_name?: string | null
  reply_to_id?: string | null
  /** the files sent with the message (migration 349) */
  attachments?: ConversationAttachment[]
  /** the line comment this message was imported from (migration 351): never counted as unread */
  imported_comment_id?: string | null
}

export type QuestionStatus = 'open' | 'answered' | 'closed'

/** A line an approver flagged at one rejection (migration 350), and where that flag stands on the line today. */
export interface ConversationFlag {
  line_label: string
  reason: string
  /** open and answered: the flag on the line is still this one; resolved: an approver confirmed the fix; older: a later flag replaced it */
  state: 'open' | 'answered' | 'resolved' | 'older'
}

export interface ConversationEntry {
  id: string
  source: 'event' | 'message'
  kind: string
  action: string | null
  from_status: string | null
  to_status: string | null
  author_id: string | null
  author_name: string | null
  author_position: string | null
  body: string | null
  po_line_id: string | null
  line_label: string | null
  created_at: string
  mine: boolean
  sort_key: string
  asked_user_id: string | null
  asked_name: string | null
  reply_to_id: string | null
  /** questions only: open until an answer or a closure points at it */
  question_status: QuestionStatus | null
  /** a question the viewer may answer: it is open and the viewer is the person asked */
  can_answer: boolean | null
  /** a question the viewer may close: it is open and the viewer is an administrator */
  can_close: boolean | null
  attachments: ConversationAttachment[]
  /** an event only: the lines flagged by the rejection this event is */
  flags: ConversationFlag[]
  /** server side only (not in the GraphQL type): a message imported from an old line comment, which is never unread */
  imported?: boolean
}

/**
 * A purchase order's free note (`addPOLogNote`) is stored as a log row with the action `note`. It is something a person
 * wrote, so it reads as a message, not as a system event.
 */
export function isPersonNote(event: Pick<EventRow, 'action'>): boolean {
  return event.action === 'note'
}

/**
 * Merges the approval-log rows and the typed messages into one feed, oldest first. `sort_key` is a fixed-width UTC
 * timestamp (microseconds), so text order is time order. Rows written in one transaction share a clock, so ties are
 * broken the same way every time: events before messages, then by id.
 */
export function mergeConversation(
  events: EventRow[],
  messages: MessageRow[],
  viewerId: string,
  limit: number = CONVERSATION_LIMIT,
  viewerIsAdmin = false,
): { entries: ConversationEntry[]; total: number; truncated: boolean } {
  // what settled each question: the kind of the answer or closure row that points at it
  const settledBy = new Map<string, string>()
  for (const m of messages) {
    if ((m.kind === 'answer' || m.kind === 'closure') && m.reply_to_id)
      settledBy.set(m.reply_to_id, m.kind)
  }
  const all: ConversationEntry[] = []
  for (const e of events) {
    const person = isPersonNote(e)
    all.push({
      id: e.id,
      source: person ? 'message' : 'event',
      kind: person ? 'message' : 'event',
      action: person ? null : e.action,
      from_status: person ? null : e.from_status,
      to_status: person ? null : e.to_status,
      author_id: e.actor_id,
      author_name: e.actor_name,
      author_position: e.actor_position ?? null,
      body: e.notes,
      po_line_id: null,
      line_label: null,
      created_at: e.created_at,
      mine: person && e.actor_id === viewerId,
      sort_key: e.sort_key,
      asked_user_id: null,
      asked_name: null,
      reply_to_id: null,
      question_status: null,
      can_answer: null,
      can_close: null,
      attachments: [],
      flags: e.flags ?? [],
    })
  }
  for (const m of messages) {
    const isQuestion = m.kind === 'question'
    const settled = isQuestion ? settledBy.get(m.id) : undefined
    const status: QuestionStatus | null = !isQuestion
      ? null
      : settled === 'answer'
        ? 'answered'
        : settled === 'closure'
          ? 'closed'
          : 'open'
    all.push({
      id: m.id,
      source: 'message',
      kind: m.kind,
      action: null,
      from_status: null,
      to_status: null,
      author_id: m.author_id,
      author_name: m.author_name,
      author_position: null,
      body: m.body,
      po_line_id: m.po_line_id,
      line_label: m.line_label,
      created_at: m.created_at,
      mine: m.author_id === viewerId,
      sort_key: m.sort_key,
      asked_user_id: m.asked_user_id ?? null,
      asked_name: m.asked_name ?? null,
      reply_to_id: m.reply_to_id ?? null,
      question_status: status,
      can_answer: isQuestion ? status === 'open' && m.asked_user_id === viewerId : null,
      can_close: isQuestion ? status === 'open' && viewerIsAdmin : null,
      attachments: m.attachments ?? [],
      flags: [],
      imported: m.imported_comment_id != null,
    })
  }
  // an event row that came from the log (not a person's note) sorts before a message with the same clock
  const rank = (e: ConversationEntry) => (e.source === 'event' ? 0 : 1)
  all.sort((a, b) => {
    if (a.sort_key !== b.sort_key) return a.sort_key < b.sort_key ? -1 : 1
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  const total = all.length
  const truncated = total > limit
  return { entries: truncated ? all.slice(total - limit) : all, total, truncated }
}

/**
 * What is unread for a person: the messages other people wrote after the person last opened the conversation. System
 * events are not counted (a status change is on the page already) and a person's own messages never are. Someone who has
 * never opened it has read nothing.
 */
export function countUnread(
  entries: ConversationEntry[],
  viewerId: string,
  lastReadKey: string | null,
): number {
  let n = 0
  for (const e of entries) {
    if (e.source !== 'message') continue
    if (e.author_id === viewerId) continue
    // an old line comment brought into the conversation (migration 351): nobody has "not read" it yet
    if (e.imported) continue
    if (lastReadKey !== null && e.sort_key <= lastReadKey) continue
    n++
  }
  return n
}

/** The fixed-width UTC text the queries use for ordering, as one SQL expression for a timestamp column. */
export function sortKeySql(column: string): string {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`
}

/**
 * What the badges say about the questions on a document: how many are open, and how many of those wait for THIS person
 * (they are the one asked). Answered and closed questions count for nothing.
 */
export function questionCounts(
  entries: Pick<ConversationEntry, 'kind' | 'question_status' | 'asked_user_id'>[],
  viewerId: string,
): { open: number; mine: number } {
  let open = 0
  let mine = 0
  for (const e of entries) {
    if (e.kind !== 'question' || e.question_status !== 'open') continue
    open++
    if (e.asked_user_id === viewerId) mine++
  }
  return { open, mine }
}

/**
 * Who is told when somebody writes a plain message: the document's organizer, its creator (a purchase order has one) and
 * the last few other people who spoke in the conversation, never the author, each once.
 */
export const NOTICE_RECENT_SPEAKERS = 3
export function messageRecipients(args: {
  authorId: string
  organizerId: string | null
  creatorId: string | null
  /** other people's messages, oldest first */
  speakers: string[]
}): string[] {
  const out: string[] = []
  const add = (id: string | null | undefined) => {
    if (id && id !== args.authorId && !out.includes(id)) out.push(id)
  }
  add(args.organizerId)
  add(args.creatorId)
  const recent: string[] = []
  for (let i = args.speakers.length - 1; i >= 0 && recent.length < NOTICE_RECENT_SPEAKERS; i--) {
    const id = args.speakers[i]
    if (id !== args.authorId && !recent.includes(id)) recent.push(id)
  }
  for (const id of recent) add(id)
  return out
}
