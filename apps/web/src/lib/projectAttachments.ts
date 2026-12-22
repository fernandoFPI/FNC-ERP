// The pure rules of the project Attachments tab (shared project-tab frame, playbook #52 and the #139 family). What the viewer may
// see is decided by lib/projectFiles.ts and the server; this file only works out what the tab draws from that list: the label
// category kept in the file title, the four totals, the search, the newest-first order and the 50-at-a-time paging.

import type { ProjectFileItem } from './projectFiles'

export const DOC_CATEGORIES = [
  'General',
  'Technical',
  'Commercial',
  'Financial',
  'Legal',
  'HSE',
] as const
export type DocCategory = (typeof DOC_CATEGORIES)[number]

/** Files shown at first, and added by each "Show more". */
export const ATTACHMENTS_PAGE_SIZE = 50

/** A file uploaded through the Attachments tab keeps its category in its label ("[Technical] plan.pdf"); every other file has none. */
export function parseFileCategory(label: string): { category: DocCategory; name: string } {
  const m = /^\[(\w+)\]\s*(.*)$/.exec(label)
  if (m && (DOC_CATEGORIES as readonly string[]).includes(m[1])) {
    return { category: m[1] as DocCategory, name: m[2] || label }
  }
  return { category: 'General', name: label }
}

/** The name a person reads and searches: the category prefix is not part of it. */
export function displayName(file: Pick<ProjectFileItem, 'source' | 'title'>): string {
  return file.source === 'attachments' ? parseFileCategory(file.title).name : file.title
}

/** Newest upload first; a file with no date goes last. Does not change the list it is given. */
export function sortNewestFirst<T extends Pick<ProjectFileItem, 'uploadedAt'>>(
  files: readonly T[],
): T[] {
  const time = (f: T) => (f.uploadedAt ? Date.parse(f.uploadedAt) : NaN)
  return files
    .map((f, i) => ({ f, i, t: time(f) }))
    .sort((a, b) => {
      const an = Number.isNaN(a.t)
      const bn = Number.isNaN(b.t)
      if (an !== bn) return an ? 1 : -1
      if (an) return a.i - b.i
      return b.t - a.t || a.i - b.i
    })
    .map((x) => x.f)
}

/** Every word typed must be found in the file's name, its original file name or its detail line, in any order. Empty = everything. */
export function matchesFileSearch(file: ProjectFileItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${displayName(file)} ${file.filename} ${file.detail ?? ''}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

export interface AttachmentTotals {
  files: number
  /** Distinct tabs those files come from (this tab counts as one). */
  tabs: number
  /** Uploaded through this tab (they can be removed here). */
  own: number
  /** Uploaded in another tab. */
  other: number
  /** The sizes we have, added together. */
  totalBytes: number
  /** Files that carry no size: they are left out of totalBytes, never guessed. */
  unknownSize: number
}

/** The four figures of the header, over the files the viewer may see (not narrowed by search or chip). */
export function attachmentTotals(files: readonly ProjectFileItem[]): AttachmentTotals {
  let own = 0
  let totalBytes = 0
  let unknownSize = 0
  const tabs = new Set<string>()
  for (const f of files) {
    tabs.add(f.tab)
    if (f.attachmentId && f.source === 'attachments') own += 1
    if (f.sizeBytes == null) unknownSize += 1
    else totalBytes += f.sizeBytes
  }
  return {
    files: files.length,
    tabs: tabs.size,
    own,
    other: files.length - own,
    totalBytes,
    unknownSize,
  }
}

/** Only a file uploaded through this tab (it has an attachment id) can be removed here, and only by someone who may edit. */
export function canRemoveFile(file: ProjectFileItem, canEdit: boolean): boolean {
  return canEdit && !!file.attachmentId
}

/** The first `shown` of a list, and how many more there are. */
export function pageOf<T>(list: readonly T[], shown: number): { items: T[]; more: number } {
  return { items: list.slice(0, shown), more: Math.max(0, list.length - shown) }
}

export function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / 1024 / 1024).toFixed(1)} MB`
}
