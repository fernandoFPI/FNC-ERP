// "Assign to department" (migration 339, playbook #143): before the final approval an administrator hands a requisition
// (PO Admin position, or an admin) to ONE employee, who approves it first or rejects it outright (the ordinary rejection).
// When the employee approves it comes back to the administrator for the final approve, which is blocked while the review is
// still pending. These are the rules both documents share; the expense claim side (finance service) keeps the same words in
// services/finance/src/lib/departmentReview.ts and a test pins the two files together.

export type DepartmentReviewStatus = 'pending' | 'approved'

// The only status a requisition can be assigned in: the one where the administrator's final approve happens.
export const DEPARTMENT_REVIEW_REQUISITION_STATUS = 'pending_approval'

// A review row is a pair of columns; one without the other is a broken row and is read as "nobody assigned".
export function readDepartmentReviewStatus(
  employeeId: string | null | undefined,
  status: string | null | undefined,
): DepartmentReviewStatus | null {
  if (!employeeId) return null
  if (status === 'pending' || status === 'approved') return status
  return null
}

// The final approve waits for the assigned employee. 'approved' lets it through, and so does no assignment at all.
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

// May the caller assign, withdraw or reassign? The same people who give the final approval on this document: the caller is
// resolved to a boolean by the resolver (admin / procurement module admin / PO Admin position), and the document has to be at
// the step where the approval happens.
export function canAssignDepartmentReview(opts: {
  documentStatus: string
  callerMayAssign: boolean
}): boolean {
  return opts.callerMayAssign && opts.documentStatus === DEPARTMENT_REVIEW_REQUISITION_STATUS
}

// May the caller decide (approve) as the assigned employee? Only the person assigned, only while it is pending, only at the
// approval step. An administrator who is not the assignee is not "the reviewer"; they withdraw and approve instead.
export function canDecideDepartmentReview(opts: {
  documentStatus: string
  callerIsAssignee: boolean
  reviewStatus: DepartmentReviewStatus | null
}): boolean {
  return (
    opts.callerIsAssignee &&
    opts.reviewStatus === 'pending' &&
    opts.documentStatus === DEPARTMENT_REVIEW_REQUISITION_STATUS
  )
}

// What can be assigned: an active employee of this company with a login (without one they could never open the document).
export function assigneeProblem(
  emp: {
    status: string | null
    user_id: string | null
    user_is_active: boolean | null
  } | null,
): string | null {
  if (!emp) return 'Employee not found'
  if (emp.status !== 'active') return 'That employee is not active'
  if (!emp.user_id) return 'That employee has no login, so they cannot review it'
  if (emp.user_is_active === false)
    return 'That employee has no active login, so they cannot review it'
  return null
}
