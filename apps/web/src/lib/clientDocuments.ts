// Rules for a project's Client Documents tab in the shared frame (playbook #140): the four figures of the header, the category and
// search filter, and what a status looks like. Pure; the tab passes the documents it loaded.

export interface ClientDocLike {
  category: string
  status: string
  title: string
  documentNumber: string | null
  receivedFrom: string | null
  transmissionDate: string | null
  createdAt: string
  /** The older revisions the server returns under the current document. */
  revisions: readonly unknown[]
}

export interface ClientDocSummary {
  total: number
  active: number
  withRevisions: number
  archived: number
  lastDate: string | null
  lastTitle: string | null
}

/** The day a document was received: its transmission date, else the day it was uploaded. */
export function clientDocDate(d: Pick<ClientDocLike, 'transmissionDate' | 'createdAt'>): string {
  return (d.transmissionDate ?? d.createdAt).slice(0, 10)
}

export function summariseClientDocs(docs: readonly ClientDocLike[]): ClientDocSummary {
  let last: ClientDocLike | null = null
  for (const d of docs) {
    if (!last || clientDocDate(d) > clientDocDate(last)) last = d
  }
  return {
    total: docs.length,
    active: docs.filter((d) => d.status === 'active').length,
    withRevisions: docs.filter((d) => d.revisions.length > 0).length,
    archived: docs.filter((d) => d.status === 'archived').length,
    lastDate: last ? clientDocDate(last) : null,
    lastTitle: last ? last.title : null,
  }
}

/** How many documents each category holds, plus `all`. */
export function clientDocCategoryCounts(
  docs: readonly ClientDocLike[],
): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = { all: docs.length }
  for (const d of docs) out[d.category] = (out[d.category] ?? 0) + 1
  return out
}

/** The category tab and the search box together; the search looks at the title, the number and who it came from. */
export function filterClientDocs<T extends ClientDocLike>(
  docs: readonly T[],
  category: string,
  query: string,
): T[] {
  const q = query.trim().toLowerCase()
  return docs.filter((d) => {
    if (category !== 'all' && d.category !== category) return false
    if (!q) return true
    return (
      d.title.toLowerCase().includes(q) ||
      (d.documentNumber ?? '').toLowerCase().includes(q) ||
      (d.receivedFrom ?? '').toLowerCase().includes(q)
    )
  })
}

export type ClientDocTone = 'success' | 'warning' | 'neutral'

/** The pill colour of a document status; an unknown status reads as archived, never as active. */
export function clientDocTone(status: string): ClientDocTone {
  if (status === 'active') return 'success'
  if (status === 'superseded') return 'warning'
  return 'neutral'
}

/** The status a document goes to when Archive or Restore is pressed (same rule as before the redesign). */
export function archiveTarget(status: string): 'active' | 'archived' {
  return status === 'archived' ? 'active' : 'archived'
}

/** The upper-case extension of a file name for the file tile ("FILE" when there is none), at most four letters. */
export function fileTileLabel(filename: string | null): string {
  const ext = filename?.includes('.') ? (filename.split('.').pop() ?? '') : ''
  return ext.toUpperCase().slice(0, 4) || 'FILE'
}
