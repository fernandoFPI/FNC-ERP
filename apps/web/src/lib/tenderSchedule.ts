// The tender schedule asked for when a project moves from Client Enquiry to Scope Review (playbook #191).
// The site visit day and the question deadline day are required; the times are optional. The server judges the
// same rule (services/gateway/src/lib/tenderSchedule.ts) and is the authority; this only keeps the button honest.

export interface TenderScheduleForm {
  siteVisitDate: string
  siteVisitTime: string
  questionDate: string
  questionTime: string
}

export type TenderScheduleField = 'siteVisitDate' | 'questionDate'

/** Which of the two required days are still empty (a day of spaces counts as empty). */
export function tenderScheduleMissing(f: TenderScheduleForm): TenderScheduleField[] {
  const missing: TenderScheduleField[] = []
  if (!f.siteVisitDate.trim()) missing.push('siteVisitDate')
  if (!f.questionDate.trim()) missing.push('questionDate')
  return missing
}

/** The arguments of `submitToTeam`: both days always, a time only when one was typed (an empty box leaves it as it was). */
export function tenderScheduleVariables(f: TenderScheduleForm): Record<string, string> {
  const v: Record<string, string> = {
    siteVisitDate: f.siteVisitDate.trim(),
    questionDate: f.questionDate.trim(),
  }
  if (f.siteVisitTime.trim()) v.siteVisitTime = f.siteVisitTime.trim()
  if (f.questionTime.trim()) v.questionTime = f.questionTime.trim()
  return v
}

/** A time column comes back as '09:30:00'; the time box wants '09:30'. */
export function timeBoxValue(value: string | null | undefined): string {
  return value ? String(value).slice(0, 5) : ''
}

// ── The "is the team ready?" question on the Team tab ─────────────────────────────────────────────────────────

export interface TeamReadyInput {
  status: string
  phase: string
  teamCount: number
  /** Whether the viewer may start scope review (the same right the Start Scope Review button needs). */
  canAct: boolean
  /** How many members the team had when the person last answered "Not yet" (0 when never). */
  dismissedAtCount: number
}

/**
 * Ask while the project is still in Client Enquiry, someone is on the team, the viewer may act, and the team has
 * grown since the last "Not yet": answering "Not yet" waits quietly until another member is added.
 */
export function shouldAskTeamReady(i: TeamReadyInput): boolean {
  return (
    i.status === 'pending' &&
    i.phase === 'enquiry' &&
    i.canAct &&
    i.teamCount > 0 &&
    i.teamCount > i.dismissedAtCount
  )
}

export const teamReadyStorageKey = (projectId: string) => `project-team-ready:${projectId}`

export function readDismissedCount(projectId: string): number {
  try {
    const n = Number(window.sessionStorage.getItem(teamReadyStorageKey(projectId)))
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  } catch {
    return 0
  }
}

export function writeDismissedCount(projectId: string, count: number): void {
  try {
    window.sessionStorage.setItem(teamReadyStorageKey(projectId), String(count))
  } catch {
    // blocked storage: the question simply shows again next time
  }
}
