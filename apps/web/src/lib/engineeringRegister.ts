// Rules for a project's Preliminary Engineering tab in the shared frame (playbook #141): the four figures of the header, the register
// filters (discipline, document type, internal / with the client, search), which workflow move is the ONE visible next step of a row,
// and the colour of a status. Pure; the tab passes what it loaded. Nothing here changes a workflow rule: the legal moves and who may
// make them stay where they were (the tab's WORKFLOW table and its isAdmin / canApprove checks).

export interface EngDocLike {
  status: string
  discipline: string
  docType: string
  title: string
  refNumber: string
  uploadedByName: string | null
  openCommentCount: number
  openClientCommentCount: number
}

/** The pipeline stage of a status (0 draft ... 6 as-built), from the tab's own table. Unknown statuses are -1. */
export type StageOf = (status: string) => number

/** Where the pipeline stepper stops being internal: stages 0 to 3 are internal, stage 4 is issued to the client. */
export const LAST_INTERNAL_STAGE = 3
export const ISSUED_STAGE = 4

export interface EngSummary {
  total: number
  /** Draft, under check, under approval, ready to issue. */
  internalReview: number
  /** Issued to the client and no response recorded yet. */
  waitingForClient: number
  openInternalComments: number
  openClientComments: number
  disciplines: number
}

export function summariseEngDocs(docs: readonly EngDocLike[], stageOf: StageOf): EngSummary {
  let internalReview = 0
  let waitingForClient = 0
  let openInternalComments = 0
  let openClientComments = 0
  const disciplines = new Set<string>()
  for (const d of docs) {
    const stage = stageOf(d.status)
    if (stage >= 0 && stage <= LAST_INTERNAL_STAGE) internalReview++
    if (stage === ISSUED_STAGE) waitingForClient++
    openInternalComments += d.openCommentCount
    openClientComments += d.openClientCommentCount
    disciplines.add(d.discipline)
  }
  return {
    total: docs.length,
    internalReview,
    waitingForClient,
    openInternalComments,
    openClientComments,
    disciplines: disciplines.size,
  }
}

export type EngSide = 'internal' | 'client'

/** The "Internal / With client" filter: internal means not yet issued, client means issued or beyond. */
export function engSide(status: string, stageOf: StageOf): EngSide {
  return stageOf(status) >= ISSUED_STAGE ? 'client' : 'internal'
}

export interface EngFilter {
  /** 'overview' means every discipline (the tab's own word for it). */
  discipline: string
  /** 'all' means every document type. */
  docType: string
  /** The ticked sides; none (or both) shows everything. */
  sides: readonly string[]
  query: string
}

export function filterEngDocs<T extends EngDocLike>(
  docs: readonly T[],
  f: EngFilter,
  stageOf: StageOf,
): T[] {
  const q = f.query.trim().toLowerCase()
  const bothSides = f.sides.length === 0 || f.sides.length >= 2
  return docs.filter((d) => {
    if (f.discipline !== 'overview' && d.discipline !== f.discipline) return false
    if (f.docType !== 'all' && d.docType !== f.docType) return false
    if (!bothSides && !f.sides.includes(engSide(d.status, stageOf))) return false
    if (!q) return true
    return (
      d.title.toLowerCase().includes(q) ||
      d.refNumber.toLowerCase().includes(q) ||
      (d.uploadedByName ?? '').toLowerCase().includes(q)
    )
  })
}

/** How many documents each discipline holds, `overview` being all of them. Disciplines with none are absent. */
export function disciplineCounts(docs: readonly EngDocLike[]): Partial<Record<string, number>> {
  const out: Partial<Record<string, number>> = { overview: docs.length }
  for (const d of docs) out[d.discipline] = (out[d.discipline] ?? 0) + 1
  return out
}

/** The ticked sides that still occur (a remembered filter must not hide everything). */
export function effectiveSides(
  sides: readonly string[],
  docs: readonly EngDocLike[],
  stageOf: StageOf,
): string[] {
  const present = new Set(docs.map((d) => engSide(d.status, stageOf)))
  return sides.filter((s) => present.has(s as EngSide))
}

export interface WorkflowKey {
  action: string
  issueType?: string
}

/**
 * The ONE move shown as a button on a row, per status. Every other move of the status goes in the row's menu. The statuses and the
 * moves are the tab's own WORKFLOW table (not changed); this only says which of them is the main step.
 */
export const MAIN_WORKFLOW_MOVE: Record<string, WorkflowKey> = {
  draft: { action: 'send_for_check' },
  under_check: { action: 'send_for_approval' },
  under_approval: { action: 'approve_for_issue' },
  ready_to_issue: { action: 'issue', issueType: 'IFA' },
  IFA: { action: 'record_client_response' },
  IFR: { action: 'record_client_response' },
  IFI: { action: 'record_client_response' },
  IFC: { action: 'record_client_response' },
  AFC: { action: 'mark_as_built' },
  approved_with_comments: { action: 'mark_as_built' },
  acknowledged: { action: 'mark_as_built' },
  as_built: { action: 'move_to_bidding' },
  preliminary: { action: 'send_for_check' },
  for_review: { action: 'issue', issueType: 'IFC' },
  for_construction: { action: 'record_client_response' },
}

/** The moves of a status that the viewer may make, split into the main one and the rest. */
export function splitWorkflowMoves<T extends WorkflowKey>(
  status: string,
  allowed: readonly T[],
): { main: T | null; rest: T[] } {
  const want = MAIN_WORKFLOW_MOVE[status] as (typeof MAIN_WORKFLOW_MOVE)[string] | undefined
  const main = want
    ? (allowed.find(
        (b) => b.action === want.action && (b.issueType ?? '') === (want.issueType ?? ''),
      ) ?? null)
    : null
  return { main, rest: allowed.filter((b) => b !== main) }
}

export type EngTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'accent'

/** The colour of a status pill, from the theme's tones (no hard-coded hex). An unknown status is neutral. */
export function engStatusTone(status: string): EngTone {
  switch (status) {
    case 'draft':
    case 'preliminary':
    case 'superseded':
      return 'neutral'
    case 'under_check':
    case 'for_review':
    case 'IFA':
    case 'bidding':
      return 'warning'
    case 'under_approval':
    case 'IFI':
      return 'accent'
    case 'ready_to_issue':
    case 'IFR':
    case 'IFC':
    case 'for_construction':
    case 'as_built':
      return 'info'
    case 'AFC':
    case 'approved_with_comments':
    case 'acknowledged':
      return 'success'
    case 'cancelled':
      return 'danger'
    default:
      return 'neutral'
  }
}
