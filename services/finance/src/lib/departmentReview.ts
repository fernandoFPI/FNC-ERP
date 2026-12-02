// "Assign to department" for expense claims (migration 339, playbook #143). Same rules as the requisition side
// (services/gateway/src/lib/departmentReview.ts, which a test pins this file to, since the two services cannot share code
// without a package): before the final approval, an expense approver hands the claim to ONE employee, who approves it first
// or rejects it outright (the ordinary rejection). When the employee approves it comes back to the approver for the final
// approve, which is blocked while the review is pending.

export type DepartmentReviewStatus = 'pending' | 'approved'

// The only claim status it can be assigned in: the one where the approver's own approve happens.
export const DEPARTMENT_REVIEW_CLAIM_STATUS = 'submitted'

export function readDepartmentReviewStatus(
  employeeId: string | null | undefined,
  status: string | null | undefined,
): DepartmentReviewStatus | null {
  if (!employeeId) return null
  if (status === 'pending' || status === 'approved') return status
  return null
}

export function departmentReviewBlocksApproval(
  employeeId: string | null | undefined,
  status: string | null | undefined,
): boolean {
  return readDepartmentReviewStatus(employeeId, status) === 'pending'
}

export function departmentReviewPendingMessage(assigneeName: string | null | undefined): string {
  const who = assigneeName?.trim() ? assigneeName.trim() : 'the assigned employee'
  return `This is assigned to ${who} for a department review. They have to approve it first, or withdraw the assignment to approve it yourself.`
}

export function canAssignDepartmentReview(opts: {
  documentStatus: string
  callerMayAssign: boolean
}): boolean {
  return opts.callerMayAssign && opts.documentStatus === DEPARTMENT_REVIEW_CLAIM_STATUS
}

export function canDecideDepartmentReview(opts: {
  documentStatus: string
  callerIsAssignee: boolean
  reviewStatus: DepartmentReviewStatus | null
}): boolean {
  return (
    opts.callerIsAssignee &&
    opts.reviewStatus === 'pending' &&
    opts.documentStatus === DEPARTMENT_REVIEW_CLAIM_STATUS
  )
}

export function assigneeProblem(
  emp: { status: string | null; user_id: string | null; user_is_active: boolean | null } | null,
): string | null {
  if (!emp) return 'Employee not found'
  if (emp.status !== 'active') return 'That employee is not active'
  if (!emp.user_id) return 'That employee has no login, so they cannot review it'
  if (emp.user_is_active === false)
    return 'That employee has no active login, so they cannot review it'
  return null
}

// SQL: clears the review. One fragment for every path that leaves the 'submitted' step or enters it again, so a stale
// "approved" never carries into a new round (playbook #123).
export const CLEAR_DEPARTMENT_REVIEW_SQL = `dept_review_employee_id=NULL, dept_review_status=NULL, dept_review_assigned_by=NULL,
       dept_review_assigned_at=NULL, dept_review_decided_at=NULL, dept_review_note=NULL`
