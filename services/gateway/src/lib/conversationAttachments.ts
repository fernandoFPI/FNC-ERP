// Files on a conversation message (migration 349, CONVERSATION_PLAN.md phase 2b).
//
// A file is attached to a message when the message is written (post, ask or answer), in the same transaction, so a refused
// file leaves no message and a message never lacks a file it was sent with. It is a document_attachments row of entity type
// 'document_message'. Only the conversation resolvers attach or list these: the generic routes check nothing beyond the
// company, so for this entity type they refuse (verifyAttachmentEntityOwnershipGW, the REST attach / list / delete routes),
// which also keeps "a message cannot be changed after it is sent" true for its files (playbook #48, #82, #162).

export const MESSAGE_MAX_FILES = 5
export const MESSAGE_FILE_MAX_BYTES = 10 * 1024 * 1024
export const MESSAGE_ATTACHMENT_ENTITY_TYPE = 'document_message'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The file ids a person sent with a message: none, or up to MESSAGE_MAX_FILES distinct ids. A malformed id is refused here. */
export function checkFileIds(raw: unknown): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('The attached files are not valid')
  const ids: string[] = []
  for (const x of raw) {
    if (typeof x !== 'string' || !UUID.test(x)) throw new Error('The attached files are not valid')
    if (!ids.includes(x)) ids.push(x)
  }
  if (ids.length > MESSAGE_MAX_FILES) throw new Error(`Attach at most ${MESSAGE_MAX_FILES} files to one message`)
  return ids
}

export interface MessageFileRow {
  id: string
  original_filename: string
  mime_type: string
  size_bytes: string | number
  status: string
  uploaded_by: string
  category: string
}

/** Why this file cannot go on a message, in words the person can act on; null when it can. */
export function checkMessageFile(file: MessageFileRow, callerId: string): string | null {
  if (Number(file.size_bytes) > MESSAGE_FILE_MAX_BYTES)
    return `"${file.original_filename}" is larger than ${MESSAGE_FILE_MAX_BYTES / 1024 / 1024} MB`
  // 'uploaded' = confirmed and not used by anything yet: a pending file or one already attached elsewhere cannot be borrowed
  if (file.status !== 'uploaded') return `"${file.original_filename}" is not available to attach (upload it again)`
  if (file.uploaded_by !== callerId) return 'You can only attach a file you uploaded yourself'
  if (file.category !== 'attachment') return `"${file.original_filename}" was uploaded for something else`
  return null
}

export interface ConversationAttachment {
  id: string
  file_id: string
  filename: string
  mime_type: string
  size_bytes: number
}
