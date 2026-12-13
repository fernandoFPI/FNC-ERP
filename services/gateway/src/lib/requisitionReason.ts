// Why a requisition is needed (migration 342, playbook #148). General Stock and Project Supply must say it when they are created; the
// other purposes may, and nothing is asked of them. `purpose` (the kind of requisition) and `reason` (the creator's words) are two things.

export const REQUISITION_REASON_MAX = 1000

/** The kinds of requisition that must carry a reason: the default (no purpose given is General Stock) and Project Supply. */
export function requisitionNeedsReason(purpose: string | null | undefined): boolean {
  const kind = purpose ?? 'stock'
  // a factory job's reason is the description of what is to be manufactured
  return kind === 'stock' || kind === 'project' || kind === 'factory_job'
}

/** The reason to store (trimmed, or null when none was given), or the sentence that refuses it. */
export function requisitionReason(
  purpose: string | null | undefined,
  reason: string | null | undefined,
): { value: string | null; problem: string | null } {
  const value = (reason ?? '').trim()
  if (value.length > REQUISITION_REASON_MAX)
    return {
      value: null,
      problem: `The purpose is too long: at most ${REQUISITION_REASON_MAX} characters`,
    }
  if (value === '' && requisitionNeedsReason(purpose))
    return { value: null, problem: 'Write the purpose of this requisition' }
  return { value: value === '' ? null : value, problem: null }
}
