import type { PoolClient } from '@fnc-erp/db'

// The project of an expense claim comes from the browser, so it is judged here, in the caller's company: a project of
// another company and an unknown id are both refused. A lookup whose empty result is ignored guards nothing
// (playbook #114); the claim used to store whatever project id arrived.
export const CLAIM_PROJECT_NOT_FOUND = 'Project not found'

export async function claimProjectProblem(
  client: Pick<PoolClient, 'query'>,
  companyId: string,
  projectId: string,
): Promise<string | null> {
  const r = await client.query(`SELECT 1 FROM projects WHERE id=$1 AND company_id=$2`, [
    projectId,
    companyId,
  ])
  return r.rows.length > 0 ? null : CLAIM_PROJECT_NOT_FOUND
}
