// Files on a contract (playbook #193): which contracts still take files, and how big a file may be. The server judges the
// same rules (services/gateway/src/lib/contractFiles.ts) and is the authority; a test pins this copy to that file.

export const CONTRACT_FILE_MAX_BYTES = 50 * 1024 * 1024

// An allow-list: a contract status added later is closed by default until someone classifies it.
export const CONTRACT_FILES_OPEN_STATUSES = ['draft', 'active'] as const

/** True while a contract of this status can still take or lose files (draft or active). */
export const contractFilesOpen = (status: string): boolean =>
  (CONTRACT_FILES_OPEN_STATUSES as readonly string[]).includes(status)
