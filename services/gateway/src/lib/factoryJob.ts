// Factory job (playbook #174 follow-up, migration 352): a requisition whose purpose is 'factory_job'.
// Al Watanyia or Nishtimani Yakam (requisitions.company_id, "the requester") asks Nishtimani Factory
// (requisitions.fulfilling_company_id, the central-warehouse company, "the factory") to manufacture something
// for one of the requester's projects. It runs through the requisition pipeline like Project Supply, with one
// difference that lives here:
//
//   * It stops at 'approved'. Approval does not issue stock or start buying on the requester's side: the factory
//     takes the job over on its own page (factory_jobs, migration 353) and buys in its own books.
//
// The requester's OWN people work every step before that (inventory check, store pricing, market pricing, price
// verification, organizer review, approval), with the ordinary gates of each step, in the requester's company. The
// factory sees the job only once it is approved. (An earlier design had the factory work the four pricing steps; the
// requester's side runs the whole front half now so nobody has to switch company back and forth.)

export const FACTORY_JOB_PURPOSE = 'factory_job'

export function isFactoryJob(purpose: string | null | undefined): boolean {
  return purpose === FACTORY_JOB_PURPOSE
}

/**
 * What is wrong with a factory job that is about to be created, or null. The requester is never the factory
 * itself (the factory has its own production flow), a factory company must exist, and the job is tied to one of
 * the requester's own projects (the caller checks that the project is the requester's).
 */
export function factoryJobCreateProblem(input: {
  project_id?: string | null | undefined
  requesterIsCentral: boolean
  factoryCompanyId: string | null
}): string | null {
  if (input.requesterIsCentral)
    return 'The factory does not request jobs from itself. Use Project Supply for its own projects.'
  if (!input.factoryCompanyId)
    return 'No factory company is configured, so a factory job cannot be created'
  if (!input.project_id) return 'A factory job must be tied to a project'
  return null
}

/**
 * What is wrong with a factory job that is about to be submitted for approval, or null. It must be a factory job with a project. It
 * carries no lines of its own (the purpose says what is to be made and the factory raises its own requisitions, playbook #213); a job
 * made before that may still have some, and each of those needs a quantity above zero.
 */
export function factoryJobSubmitProblem(
  req: { purpose: string | null; project_id: string | null },
  lines: { description: string | null; qty_ordered: string | number }[],
): string | null {
  if (!isFactoryJob(req.purpose)) return 'Only a factory job is submitted for approval this way'
  if (!req.project_id) return 'A factory job must be tied to a project'
  for (let i = 0; i < lines.length; i++) {
    if (!((Number(lines[i].qty_ordered) || 0) > 0)) {
      const name = lines[i].description ? ` (${lines[i].description})` : ''
      return `Line ${i + 1}${name} needs a quantity above zero`
    }
  }
  return null
}

/**
 * What is wrong with raising a requisition FOR a factory job (playbook #212), or null. The factory does its work on the job through
 * requisitions of its own, each tied to the job; the job's own lines are only the description of what is to be made. The job must be
 * the caller's (the factory's) and accepted, and a requisition for it is General Stock (what the factory buys or takes from its shelves).
 */
export function factoryJobLinkProblem(input: {
  purpose: string | null | undefined
  job: { status: string; factory_company_id: string } | null
  callerCompanyId: string
}): string | null {
  // another company's job and one that does not exist read the same: nothing about it is revealed
  if (!input.job || input.job.factory_company_id !== input.callerCompanyId) return 'Factory job not found'
  if ((input.purpose ?? 'stock') !== 'stock') return 'A requisition for a factory job must be General Stock'
  if (input.job.status !== 'approved')
    return `This job is ${input.job.status === 'pending_approval' ? 'waiting for approval' : input.job.status}: requisitions can be raised only for an accepted job`
  return null
}

/**
 * What stops a job from being marked done, or null: it needs at least one requisition of the factory tied to it (otherwise there is
 * nothing to bill), and every one that is still alive must have reached Sourcing (its purchase orders exist) or Completed. A cancelled
 * or deleted requisition is not part of the job any more.
 */
export function factoryJobDoneProblem(linked: { requisition_number: string; status: string }[]): string | null {
  const alive = linked.filter((r) => !['cancelled', 'deleted'].includes(r.status))
  if (alive.length === 0) return 'Raise at least one requisition for this job before marking it done'
  const waiting = alive.find((r) => !['sourcing', 'completed'].includes(r.status))
  if (waiting)
    return `The factory's requisition ${waiting.requisition_number} is still ${waiting.status}: finish the purchases before marking the job done`
  return null
}
