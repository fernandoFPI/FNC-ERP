import { useQuery } from '@apollo/client'
import {
  DOCUMENT_CONVERSATION_SUMMARY_QUERY,
  type ConversationDocType,
  type DocumentConversationSummaryQuery,
} from '../graphql/conversation'

/** How often the badge on the Conversation tab asks again while the page is open. */
const UNREAD_POLL_MS = 60_000

export interface ConversationSummary {
  /** messages other people wrote that this person has not read yet */
  unread: number
  /** questions still open on the document */
  openQuestions: number
  /** open questions put to THIS person */
  myOpenQuestions: number
  /**
   * What the badge on the tab shows: whatever needs this person's eyes. A question put to them stays here after they have read
   * it (it is waiting on them), a new message counts until they open the tab. The larger of the two, because a question for
   * them is also one of the unread messages until they read it, and adding would count it twice.
   */
  attention: number
}

/**
 * The counts on the Conversation tab. It asks the cheap summary, not the feed, so the page can show them while another tab is
 * open. All zero while loading or when the document's conversation is not open to the caller.
 */
export function useConversationSummary(
  docType: ConversationDocType,
  docId: string | undefined,
): ConversationSummary {
  const { data } = useQuery<DocumentConversationSummaryQuery>(DOCUMENT_CONVERSATION_SUMMARY_QUERY, {
    variables: { docType, docId },
    skip: !docId,
    pollInterval: UNREAD_POLL_MS,
  })
  const s = data?.documentConversationSummary
  const unread = s?.unread ?? 0
  const openQuestions = s?.open_questions ?? 0
  const myOpenQuestions = s?.my_open_questions ?? 0
  return { unread, openQuestions, myOpenQuestions, attention: Math.max(unread, myOpenQuestions) }
}

/** Just the unread count (phase 1's hook; the summary above carries it and the question counts). */
export function useConversationUnread(
  docType: ConversationDocType,
  docId: string | undefined,
): number {
  return useConversationSummary(docType, docId).unread
}
