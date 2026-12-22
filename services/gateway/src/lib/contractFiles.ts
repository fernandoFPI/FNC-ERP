// Files on a project contract (playbook #193): the signed contract, amendments, the client's letters. A contract can
// carry SEVERAL. Each is an ordinary document_attachments row of entity type 'project_contract' (allowed since migration
// 025, so no migration), which the project's Attachments tab already lists under "Contracts".
//
// Why dedicated resolvers and not the generic attach routes: those check only that the file is in the caller's company
// (the gateway's /files/attach, and verifyAttachmentEntityOwnershipGW used to answer `true` for 'project_contract'), so
// anyone could have put a file on, listed, or deleted from a contract they could not otherwise touch. Here the caller needs
// projects.contracts.edit (view for reading), the contract must be in their company and not closed, commercial-files
// visibility applies, and the file must be one THEY just uploaded and nothing else uses (playbook #48, #82, #162).

export const CONTRACT_FILE_ENTITY_TYPE = 'project_contract'
export const CONTRACT_FILE_MAX_BYTES = 50 * 1024 * 1024
export const CONTRACT_FILE_MAX_PER_CONTRACT = 100
export const CONTRACT_FILE_TITLE_MAX = 200

// An allow-list of the statuses whose files may still change (playbook #33): a status added to the CHECK later is
// closed by default until someone classifies it (the test reads the constraint and fails until then).
export const CONTRACT_FILES_OPEN_STATUSES = ['draft', 'active'] as const

/** Why files cannot be added to or removed from a contract in this status; null while it is open. */
export function contractFilesLockedReason(status: string): string | null {
  if ((CONTRACT_FILES_OPEN_STATUSES as readonly string[]).includes(status)) return null
  const word = status === 'completed' || status === 'cancelled' ? status : 'closed'
  return `This contract is ${word}: its files can no longer be changed`
}

export interface ContractFileRow {
  size_bytes: string | number
  status: string
  uploaded_by: string
  category: string
}

/** Why this file cannot be attached to a contract, in words the person can act on; null when it can. */
export function checkContractFile(file: ContractFileRow, callerId: string): string | null {
  if (Number(file.size_bytes) > CONTRACT_FILE_MAX_BYTES)
    return `The file is larger than ${CONTRACT_FILE_MAX_BYTES / 1024 / 1024} MB`
  // 'uploaded' = confirmed and not used by anything yet: a pending file (bytes never sent) or one already attached to
  // another document is refused, so a file id cannot be borrowed from somewhere else in the company.
  if (file.status !== 'uploaded') return 'This file is not available to attach (upload it again)'
  if (file.uploaded_by !== callerId) return 'You can only attach a file you uploaded yourself'
  if (file.category !== 'attachment') return 'This file was uploaded for something else'
  return null
}

/** The title shown for a file: what was typed, else the file's own name without its extension. Judged, never silently cut. */
export function contractFileTitle(typed: unknown, filename: string): string {
  const fallback = (() => {
    const name = filename.trim()
    const stripped = name.replace(/\.[^./\\]+$/, '').trim()
    return stripped === '' ? name : stripped
  })()
  if (typed === undefined || typed === null) return fallback
  if (typeof typed !== 'string') throw new Error('The title must be text')
  const t = typed.trim()
  if (t === '') return fallback
  if ([...t].length > CONTRACT_FILE_TITLE_MAX)
    throw new Error(
      `The title is ${[...t].length} characters, the limit is ${CONTRACT_FILE_TITLE_MAX}. Please shorten it.`,
    )
  return t
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A malformed id from the browser is "not found", never a database error. */
export const isContractFileUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
