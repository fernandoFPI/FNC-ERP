import { gql } from '@apollo/client'

// Conversation per requisition and per purchase order (migrations 346 and 347, CONVERSATION_PLAN.md). One feed: the approval
// log's events and the messages people wrote, oldest first, and, since phase 2a, the questions put to a person with their
// answers. The types are written by hand here (not generated), like departmentReview.ts: the operations are few and the
// shapes are small.

export type ConversationDocType = 'requisition' | 'purchase_order'

export type QuestionStatus = 'open' | 'answered' | 'closed'

/** A line flagged at one rejection (migration 350) and where that flag stands on the line today. */
export interface ConversationFlag {
  line_label: string
  reason: string
  /** open / answered: still this flag on the line; resolved: an approver confirmed the fix; older: a later flag replaced it */
  state: 'open' | 'answered' | 'resolved' | 'older'
}

export interface ConversationAttachment {
  id: string
  file_id: string
  filename: string
  mime_type: string | null
  size_bytes: number | null
}

export interface ConversationEntry {
  id: string
  /** 'event' (from the approval log) or 'message' (written by a person) */
  source: string
  /** 'event', 'message', 'question', 'answer' or 'closure' */
  kind: string | null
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
  mine: boolean | null
  /** a question: who is asked */
  asked_user_id?: string | null
  asked_name?: string | null
  /** an answer or a closure: the question it settles */
  reply_to_id?: string | null
  /** a question only: open until an answer or a closure points at it */
  question_status?: QuestionStatus | null
  /** an open question the caller is the person asked of */
  can_answer?: boolean | null
  /** an open question the caller (an administrator) may close */
  can_close?: boolean | null
  /** the files sent with the message */
  attachments?: ConversationAttachment[] | null
  /** an event only: the lines this rejection flagged; empty for rejections made before the history existed */
  flags?: ConversationFlag[] | null
}

export interface ConversationPerson {
  id: string
  name: string
  detail: string | null
}

export interface DocumentConversationQuery {
  documentConversation: {
    doc_number?: string | null
    entries: ConversationEntry[] | null
    total: number | null
    truncated: boolean | null
    unread: number | null
    open_questions?: number | null
    my_open_questions?: number | null
  } | null
}

export interface DocumentConversationSummaryQuery {
  documentConversationSummary: {
    unread: number | null
    open_questions?: number | null
    my_open_questions?: number | null
  } | null
}

/** An open question put to the person, for My Queue. */
export interface MyOpenQuestion {
  id: string
  doc_type: ConversationDocType
  doc_id: string
  doc_number: string
  asker_name: string | null
  body: string
  line_label: string | null
  created_at: string
}

export interface MyOpenQuestionsQuery {
  myOpenQuestions: MyOpenQuestion[]
}

export interface ConversationParticipantsQuery {
  conversationParticipants: ConversationPerson[] | null
}

/** The fields every conversation entry carries, shared by the feed and by each mutation that returns one. */
const ENTRY_FRAGMENT = gql`
  fragment ConversationEntryFields on DocumentConversationEntry {
    id
    source
    kind
    action
    from_status
    to_status
    author_id
    author_name
    author_position
    body
    po_line_id
    line_label
    created_at
    mine
    asked_user_id
    asked_name
    reply_to_id
    question_status
    can_answer
    can_close
    attachments {
      id
      file_id
      filename
      mime_type
      size_bytes
    }
    flags {
      line_label
      reason
      state
    }
  }
`

export const DOCUMENT_CONVERSATION_QUERY = gql`
  query DocumentConversation($docType: String!, $docId: ID!) {
    documentConversation(docType: $docType, docId: $docId) {
      doc_number
      total
      truncated
      unread
      open_questions
      my_open_questions
      entries {
        ...ConversationEntryFields
      }
    }
  }
  ${ENTRY_FRAGMENT}
`

/** Only the counts (unread, open questions): the badge on the Conversation tab, without loading the feed. */
export const DOCUMENT_CONVERSATION_SUMMARY_QUERY = gql`
  query DocumentConversationSummary($docType: String!, $docId: ID!) {
    documentConversationSummary(docType: $docType, docId: $docId) {
      unread
      open_questions
      my_open_questions
    }
  }
`

/** Who a question on this document may be put to. Asked only while the person is writing a question. */
export const CONVERSATION_PARTICIPANTS_QUERY = gql`
  query ConversationParticipants($docType: String!, $docId: ID!) {
    conversationParticipants(docType: $docType, docId: $docId) {
      id
      name
      detail
    }
  }
`

export const POST_DOCUMENT_MESSAGE = gql`
  mutation PostDocumentMessage(
    $docType: String!
    $docId: ID!
    $body: String!
    $lineId: ID
    $fileIds: [ID!]
  ) {
    postDocumentMessage(
      docType: $docType
      docId: $docId
      body: $body
      lineId: $lineId
      fileIds: $fileIds
    ) {
      ...ConversationEntryFields
    }
  }
  ${ENTRY_FRAGMENT}
`

export const ASK_QUESTION = gql`
  mutation AskQuestion(
    $docType: String!
    $docId: ID!
    $askedUserId: ID!
    $body: String!
    $lineId: ID
    $fileIds: [ID!]
  ) {
    askQuestion(
      docType: $docType
      docId: $docId
      askedUserId: $askedUserId
      body: $body
      lineId: $lineId
      fileIds: $fileIds
    ) {
      ...ConversationEntryFields
    }
  }
  ${ENTRY_FRAGMENT}
`

export const ANSWER_QUESTION = gql`
  mutation AnswerQuestion($questionId: ID!, $body: String!, $fileIds: [ID!]) {
    answerQuestion(questionId: $questionId, body: $body, fileIds: $fileIds) {
      ...ConversationEntryFields
    }
  }
  ${ENTRY_FRAGMENT}
`

export const CLOSE_QUESTION = gql`
  mutation CloseQuestion($questionId: ID!, $reason: String!) {
    closeQuestion(questionId: $questionId, reason: $reason) {
      ...ConversationEntryFields
    }
  }
  ${ENTRY_FRAGMENT}
`

export const MARK_CONVERSATION_READ = gql`
  mutation MarkConversationRead($docType: String!, $docId: ID!) {
    markConversationRead(docType: $docType, docId: $docId)
  }
`

/** The open questions put to the caller: one My Queue row each, which opens the document's Conversation tab. */
export const MY_OPEN_QUESTIONS_QUERY = gql`
  query MyOpenQuestions {
    myOpenQuestions {
      id
      doc_type
      doc_id
      doc_number
      asker_name
      body
      line_label
      created_at
    }
  }
`
