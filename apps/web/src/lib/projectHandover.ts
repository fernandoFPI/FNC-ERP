// The rules of the Handover tab (certificates and the Punch List) in the shared project-tab frame: the four header figures, which step a
// certificate or a punch item takes next, the colour tone of every status, and the punch list's filter. Pure, so one test file pins them and
// the header, the rows and the menus cannot disagree.

import { matchesQuery } from './executionRecords'
import type { Tone } from './frameTone'

export interface HandoverCertLike {
  status: string
  defectLiabilityEnd: string | null
  items: readonly { status: string }[]
}

export interface HandoverSummary {
  total: number
  accepted: number
  /** Issued or pending acceptance: with the client, waiting for an answer. */
  pending: number
  /** Accepted certificates whose defect liability period has not ended (the end date is today or later). */
  dlpActive: number
  /** Checklist items still to do: pending or in progress, across every certificate. */
  openItems: number
}

const OPEN_ITEM_STATUSES = ['pending', 'in_progress']

export function summariseHandover(
  certs: readonly HandoverCertLike[],
  today: string,
): HandoverSummary {
  return {
    total: certs.length,
    accepted: certs.filter((c) => c.status === 'accepted').length,
    pending: certs.filter((c) => c.status === 'issued' || c.status === 'pending_acceptance').length,
    dlpActive: certs.filter(
      (c) => c.status === 'accepted' && !!c.defectLiabilityEnd && c.defectLiabilityEnd >= today,
    ).length,
    openItems: certs.reduce(
      (s, c) => s + c.items.filter((i) => OPEN_ITEM_STATUSES.includes(i.status)).length,
      0,
    ),
  }
}

/** True while the certificate's defect liability period is running (the badge on its row). */
export function isDlpActive(
  cert: { status: string; defectLiabilityEnd: string | null },
  today: string,
): boolean {
  return cert.status === 'accepted' && !!cert.defectLiabilityEnd && cert.defectLiabilityEnd >= today
}

export type CertificateStep = 'issue' | 'accept'

/** The one main button of a certificate row: Issue a draft, Accept an issued or pending one. Nothing for the others. */
export function certificateNextStep(status: string): CertificateStep | null {
  if (status === 'draft') return 'issue'
  if (status === 'issued' || status === 'pending_acceptance') return 'accept'
  return null
}

/** Reject is possible only while the client has the certificate and has not answered. */
export function canRejectCertificate(status: string): boolean {
  return status === 'issued' || status === 'pending_acceptance'
}

export function certificateStatusTone(status: string): Tone {
  switch (status) {
    case 'issued':
      return 'accent'
    case 'pending_acceptance':
      return 'warning'
    case 'accepted':
      return 'success'
    case 'rejected':
      return 'danger'
    default:
      return 'neutral'
  }
}

export function checklistStatusTone(status: string): Tone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'in_progress':
      return 'warning'
    case 'waived':
      return 'accent'
    default:
      return 'neutral'
  }
}

/** A checklist item can be verified until it is completed or waived. */
export function canVerifyItem(status: string): boolean {
  return status !== 'completed' && status !== 'waived'
}

/** Share of the checklist that is completed, 0 to 100; 0 for a certificate with no items. */
export function checklistProgress(done: number, total: number): number {
  return total > 0 ? Math.round((done / total) * 100) : 0
}

// ── Punch list ──────────────────────────────────────────────────────────────

export interface PunchLike {
  category: string
  status: string
  punchNo: string
  title: string
  area?: string | null
  isOverdue: boolean
}

export const PUNCH_CATEGORY_KEYS = ['A', 'B', 'C'] as const
export const PUNCH_STATUS_ORDER = ['open', 'in_progress', 'supervisor_signed', 'closed']

export function punchCategoryTone(category: string): Tone {
  return category === 'A' ? 'danger' : category === 'B' ? 'warning' : 'accent'
}

export function punchStatusTone(status: string): Tone {
  switch (status) {
    case 'closed':
      return 'success'
    case 'supervisor_signed':
      return 'accent'
    case 'in_progress':
      return 'warning'
    default:
      return 'danger'
  }
}

/** Items that are not closed yet (the count on the Punch List section tab). */
export function openPunchCount(items: readonly { status: string }[]): number {
  return items.filter((i) => i.status !== 'closed').length
}

export function punchCategoryCounts(items: readonly { category: string }[]): Record<string, number> {
  const counts: Record<string, number> = { all: items.length, A: 0, B: 0, C: 0 }
  for (const i of items) if (i.category in counts) counts[i.category] += 1
  return counts
}

export type PunchStep = 'supervisor' | 'pm'

/** The sign-off a punch item takes next: the supervisor first (open or in progress), then the PM; none once closed. */
export function punchNextStep(status: string): PunchStep | null {
  if (status === 'open' || status === 'in_progress') return 'supervisor'
  if (status === 'supervisor_signed') return 'pm'
  return null
}

/** Category (the "all" key shows every category), ticked statuses (none ticked shows every status) and a search over number, title and area. */
export function filterPunchItems<T extends PunchLike>(
  items: readonly T[],
  opts: { category: string; statuses: readonly string[]; query: string },
): T[] {
  return items.filter(
    (i) =>
      (opts.category === 'all' || i.category === opts.category) &&
      (opts.statuses.length === 0 || opts.statuses.includes(i.status)) &&
      matchesQuery(opts.query, i.punchNo, i.title, i.area),
  )
}
