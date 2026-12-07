// Small rules of the Conversation tab (CONVERSATION_PLAN.md phase 1). The limit is a copy of the gateway's
// (`MESSAGE_MAX_LENGTH` in services/gateway/src/lib/documentConversation.ts); a test reads that file and fails if they differ.

export const CONVERSATION_MESSAGE_MAX = 2000

/** Characters as a person sees them (an emoji and an Arabic letter are one), the way the server counts. */
export function messageLength(text: string): number {
  return Array.from(text).length
}

/** The one or two capital letters in a person's avatar: first letters of the first two words of the name. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0] ?? '')
  return letters.join('').toUpperCase()
}

/** "Line 2 · Circular light": the word for a line (already translated, with its number), then its name, cut at 120. */
export function conversationLineLabel(
  line: { description?: string | null; product_name?: string | null },
  lineWord: string,
): string {
  // an empty description must fall back to the product name, so truthiness (not ??) is what is meant
  const own = line.description?.trim()
  const fallback = line.product_name?.trim()
  const name = (own ? own : (fallback ?? '')).slice(0, 120)
  return name ? `${lineWord} · ${name}` : lineWord
}

/** What a line carries about its flags, from either flag mechanism on a document's lines. */
export interface FlagSource {
  audit_status?: string | null
  audit_note?: string | null
  flag_reason?: string | null
  flag_addressed_at?: string | null
  flag_resolved_at?: string | null
}

export interface FlaggedLineView {
  label: string
  reason: string
  open: boolean
}

/**
 * The lines flagged right now. Two mechanisms exist and both count: the Finance audit's flag (`audit_status` 'flagged',
 * its note is the reason, always open until the audit passes) and the approvers' flag (`flag_reason`, open until the filer
 * has answered it, gone once an approver resolved it). Only one flag per line is kept by the system, so this is the newest
 * cycle, not a history.
 */
export function flaggedLinesOf<L extends FlagSource>(
  lines: L[],
  labelOf: (line: L, index: number) => string,
): FlaggedLineView[] {
  const out: FlaggedLineView[] = []
  lines.forEach((l, i) => {
    if (l.audit_status === 'flagged') {
      out.push({ label: labelOf(l, i), reason: l.audit_note ?? '', open: true })
    } else if (l.flag_reason && !l.flag_resolved_at) {
      out.push({ label: labelOf(l, i), reason: l.flag_reason, open: !l.flag_addressed_at })
    }
  })
  return out
}

/** At most this many files go with one message, each up to this size: the server's limits (conversationAttachments.ts). */
export const MESSAGE_MAX_FILES = 5
export const MESSAGE_FILE_MAX_BYTES = 10 * 1024 * 1024

export type PickedFilesProblem =
  | { kind: 'tooMany'; max: number }
  | { kind: 'tooBig'; name: string; mb: number }

/**
 * Adds the files a person just picked to those already chosen. A file over the size limit is refused by name, and so is a pick
 * that would take the message past the file limit; in both cases NOTHING from that pick is added, so the person sees what they
 * had. The same name and size picked twice counts once. The server checks all of this again; this is only to say it early.
 */
export function addPickedFiles(
  current: File[],
  picked: File[],
): { files: File[]; problem: PickedFilesProblem | null } {
  const files = [...current]
  for (const f of picked) {
    if (f.size > MESSAGE_FILE_MAX_BYTES)
      return {
        files: current,
        problem: { kind: 'tooBig', name: f.name, mb: MESSAGE_FILE_MAX_BYTES / 1024 / 1024 },
      }
    if (!files.some((x) => x.name === f.name && x.size === f.size)) files.push(f)
  }
  if (files.length > MESSAGE_MAX_FILES)
    return { files: current, problem: { kind: 'tooMany', max: MESSAGE_MAX_FILES } }
  return { files, problem: null }
}

/** "1.2 MB" / "340 KB" beside a file's name. */
export function fileSizeLabel(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
