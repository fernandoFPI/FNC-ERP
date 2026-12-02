import type { PoolClient } from '@fnc-erp/db'

// The city of an expense claim is one of the filing company's branches (migration 340, playbook #146). The id comes from
// the browser, so it is judged here, in the caller's company: a branch of another company, an unknown id and an inactive
// branch are all refused. Same rule as the requisition's own branch (playbook #114): a lookup whose empty result is
// ignored guards nothing.
export const CLAIM_BRANCH_NOT_FOUND = 'City not found'

export async function claimBranchProblem(
  client: Pick<PoolClient, 'query'>,
  companyId: string,
  branchId: string,
): Promise<string | null> {
  const r = await client.query(
    `SELECT 1 FROM company_branches WHERE id=$1 AND company_id=$2 AND is_active = true`,
    [branchId, companyId],
  )
  return r.rows.length > 0 ? null : CLAIM_BRANCH_NOT_FOUND
}
