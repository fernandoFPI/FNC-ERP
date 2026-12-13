// Factory job (playbook #168 follow-up, migration 352): a requisition whose purpose is 'factory_job'.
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
 * What is wrong with a factory job that is about to be submitted for approval, or null. It must be a factory job with a project and at
 * least one line, and every line needs a quantity above zero: the requester says WHAT is to be made and how much, the factory prices it.
 */
export function factoryJobSubmitProblem(
  req: { purpose: string | null; project_id: string | null },
  lines: { description: string | null; qty_ordered: string | number }[],
): string | null {
  if (!isFactoryJob(req.purpose)) return 'Only a factory job is submitted for approval this way'
  if (!req.project_id) return 'A factory job must be tied to a project'
  if (lines.length === 0) return 'A requisition needs at least one line'
  for (let i = 0; i < lines.length; i++) {
    if (!((Number(lines[i].qty_ordered) || 0) > 0)) {
      const name = lines[i].description ? ` (${lines[i].description})` : ''
      return `Line ${i + 1}${name} needs a quantity above zero`
    }
  }
  return null
}
