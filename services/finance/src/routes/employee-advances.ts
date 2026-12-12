import { Router, type Request, type Response } from 'express'
import { getAuth } from '@fnc-erp/auth'
import { z } from 'zod'
import { query, withTransaction, nextDocumentNumber, type PoolClient, firstRowOrThrow, asyncHandler } from '@fnc-erp/db'
import { sendOk, sendError, requireParam } from '../lib/errors.js'
import { requirePermission } from '@fnc-erp/permissions'
import { logAudit } from '@fnc-erp/audit'
import { addApprovalNote, approvalNotesSelectSql, readApprovalNote } from '../lib/approvalNotes.js'
import { SETTLEABLE_PO_STATUSES, PROJECT_COST_ALREADY_BOOKED_SQL } from '../lib/advancePOLines.js'
import {
  ACCOUNT_PROBLEM_SQL,
  ACCOUNTING_JOINS_SQL,
  COST_CENTER_PROBLEM_SQL,
  blockedLinesMessage,
  loadPendingPOLines,
  type AccountProblem,
  type CostCenterProblem,
} from '../lib/poLineAccounting.js'
import {
  accountChoice,
  advanceAccountRefusal,
  costCenterChoice,
  manualLinesRefusal,
  postedLinesRefusal,
  type AccountRow,
  type CostCenterRow,
  type RunSql,
  type SettlementLineInput,
} from '../lib/settlementLineAccounts.js'

export const employeeAdvancesRouter: Router = Router()

// Thrown by resolveAdvanceAccounts for expected, user-actionable setup gaps
// (missing Settings config, stale references) — callers catch this
// specifically to return a clear 422 instead of a generic 500. A bare Error
// works structurally the same, but its message doesn't survive
// JSON.stringify (Error has no enumerable own properties), so sendError's
// `details: err` pattern silently serializes to `{}` on the client.
export class AdvanceConfigError extends Error {}

// 0.1 sweep: /summary and /dashboard both used to sum employee_advances
// straight across every currency_code. Resolves which currency to report
// in (explicit ?currency_code, else the company's own) plus every
// currency with real advance activity.
async function resolveAdvancesCurrency(
  companyId: string,
  requested: string | undefined,
): Promise<{ currencyCode: string; availableCurrencies: string[] }> {
  const availableRes = await query<{ currency_code: string }>(
    `SELECT DISTINCT currency_code FROM employee_advances WHERE company_id=$1 ORDER BY 1`,
    [companyId],
  )
  const availableCurrencies = availableRes.rows.map((r) => r.currency_code)
  if (requested) return { currencyCode: requested, availableCurrencies }
  const companyRes = await query<{ currency_code: string }>(`SELECT currency_code FROM companies WHERE id=$1`, [
    companyId,
  ])
  return { currencyCode: companyRes.rows[0]?.currency_code ?? 'IQD', availableCurrencies }
}

// A request names a project and a cost center by id; they must be this company's (a foreign id would otherwise reach the
// foreign-key and, worse, link the advance to another company's project).
async function validateRequestRefs(
  client: PoolClient,
  companyId: string,
  projectId: string | undefined,
  costCenterId: string | undefined,
): Promise<'INVALID_PROJECT' | 'INVALID_COST_CENTER' | null> {
  if (projectId) {
    const r = await client.query(`SELECT 1 FROM projects WHERE id=$1 AND company_id=$2`, [projectId, companyId])
    if (!r.rows[0]) return 'INVALID_PROJECT'
  }
  if (costCenterId) {
    const r = await client.query(`SELECT 1 FROM cost_centers WHERE id=$1 AND company_id=$2`, [costCenterId, companyId])
    if (!r.rows[0]) return 'INVALID_COST_CENTER'
  }
  return null
}

// Who may edit a rejected request and send it again: whoever filed it (or the employee it is for), or an admin. The one
// answer used by the revise route and by `can_revise` on the reads, so the button and the server cannot drift (the same
// rule as an expense claim, canReviseClaim).
function canReviseAdvance(role: string, status: string, isOwner: boolean): boolean {
  if (status !== 'rejected') return false
  return role === 'system_admin' || role === 'company_admin' || isOwner
}

// Owner test for an advance read as alias `a`, with the caller's user id as the parameter named by `p`.
const advanceOwnerSql = (p: string) =>
  `(a.created_by = ${p} OR EXISTS (SELECT 1 FROM employees e WHERE e.id = a.employee_id AND e.company_id = a.company_id AND e.user_id = ${p}))`

// ─── Account auto-resolution ────────────────────────────────────────────────
//
// Cash account is picked by currency (one designated account per currency
// per company, configured once in Settings). Advance control account is a
// genuine subsidiary-ledger design — every employee gets their OWN GL
// account, lazily auto-created under a configured parent account the first
// time they need one, then reused on every advance after that. Both
// resolutions used to be manual dropdowns on the create-advance form;
// neither is client-suppliable input anymore.
async function resolveAdvanceAccounts(
  client: PoolClient,
  companyId: string,
  employeeId: string,
  currencyCode: string,
): Promise<{ cashAccountId: string; advanceAccountId: string }> {
  const cashRes = await client.query(
    `SELECT account_id FROM company_default_cash_accounts WHERE company_id=$1 AND currency_code=$2`,
    [companyId, currencyCode],
  )
  const cashAccountId = cashRes.rows[0]?.account_id as string | undefined
  if (!cashAccountId) {
    throw new AdvanceConfigError(
      `No default cash account configured for ${currencyCode} — set one in Settings → Finance Config → Advance Automation first`,
    )
  }

  const empRes = await client.query(
    `SELECT advance_control_account_id, employee_number, first_name, last_name
     FROM employees WHERE id=$1 AND company_id=$2 FOR UPDATE`,
    [employeeId, companyId],
  )
  const emp = empRes.rows[0] as Record<string, unknown> | undefined
  if (!emp) throw new AdvanceConfigError('Employee not found')

  let advanceAccountId = emp['advance_control_account_id'] as string | null
  if (!advanceAccountId) {
    const parentRes = await client.query(
      `SELECT advance_control_parent_account_id FROM system_configuration WHERE company_id=$1`,
      [companyId],
    )
    const parentAccountId = parentRes.rows[0]?.advance_control_parent_account_id as
      | string
      | undefined
    if (!parentAccountId) {
      throw new AdvanceConfigError(
        'No Employee Advances parent account configured — set one in Settings → Finance Config → Advance Automation first',
      )
    }
    const parentAcctRes = await client.query(
      `SELECT code, account_type, currency_code FROM chart_of_accounts WHERE id=$1 AND company_id=$2`,
      [parentAccountId, companyId],
    )
    const parentAcct = parentAcctRes.rows[0] as Record<string, unknown> | undefined
    if (!parentAcct) {
      throw new AdvanceConfigError('Configured Employee Advances parent account no longer exists')
    }
    const seqRes = await client.query(
      `UPDATE system_configuration
          SET advance_control_next_seq = advance_control_next_seq + 1
        WHERE company_id=$1
       RETURNING advance_control_next_seq - 1 AS seq`,
      [companyId],
    )
    const seq = Number(seqRes.rows[0]?.seq ?? 1)
    const fullName = `${String(emp['first_name'])} ${String(emp['last_name'])}`
    const code = `${String(parentAcct['code'])}-${String(seq).padStart(2, '0')}`.slice(0, 20)
    const newAcctRes = await client.query(
      `INSERT INTO chart_of_accounts (company_id, code, name, account_type, parent_id, currency_code)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [
        companyId,
        code,
        `Employee Advances — ${fullName}`,
        parentAcct['account_type'],
        parentAccountId,
        parentAcct['currency_code'],
      ],
    )
    advanceAccountId = firstRowOrThrow(newAcctRes).id as string
    await client.query(`UPDATE employees SET advance_control_account_id=$1 WHERE id=$2`, [
      advanceAccountId,
      employeeId,
    ])
  }

  return { cashAccountId, advanceAccountId }
}

// ─── Create advance ────────────────────────────────────────────────────────

const advanceSchema = z.object({
  employee_id: z.string().uuid(),
  employee_name: z.string().min(1),
  purpose: z.string().optional(),
  project_id: z.string().uuid().optional(),
  cost_center_id: z.string().uuid().optional(),
  currency_code: z.string().length(3).default('IQD'),
  fx_rate: z.coerce.number().positive().default(1),
  amount: z.coerce.number().positive(),
  notes: z.string().optional(),
})

const selfRequestSchema = z.object({
  amount: z.coerce.number().positive(),
  currency_code: z.string().length(3).default('IQD'),
  purpose: z.string().optional(),
  project_id: z.string().uuid().optional(),
  cost_center_id: z.string().uuid().optional(),
})

// ─── List advances ─────────────────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.string().optional(),
      employee_id: z.string().uuid().optional(),
      project_id: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    })
    try {
      const { status, employee_id, project_id, limit, offset } = schema.parse(req.query)
      const conditions: string[] = ['a.company_id = $1']
      const params: unknown[] = [getAuth(req).companyId]
      let p = 2
      if (status) {
        conditions.push(`a.status = $${p++}`)
        params.push(status)
      }
      if (employee_id) {
        conditions.push(`a.employee_id = $${p++}`)
        params.push(employee_id)
      }
      if (project_id) {
        conditions.push(`a.project_id = $${p++}`)
        params.push(project_id)
      }

      const callerParam = `$${p + 2}`
      const r = await query(
        `SELECT a.*, pr.code AS project_code, pr.name AS project_name,
                (a.status = 'rejected' AND (${advanceOwnerSql(callerParam)} OR $${p + 3}::boolean)) AS can_revise
         FROM employee_advances a
         LEFT JOIN projects pr ON pr.id = a.project_id AND pr.company_id = a.company_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY a.created_at DESC
         LIMIT $${p} OFFSET $${p + 1}`,
        [...params, limit, offset, getAuth(req).userId, ['system_admin', 'company_admin'].includes(getAuth(req).role)],
      )
      sendOk(res, r.rows)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load advances', err)
    }
  }),
)

// ─── Summary KPIs ───────────────────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/summary',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const companyId = getAuth(req).companyId
      const { currencyCode, availableCurrencies } = await resolveAdvancesCurrency(
        companyId,
        req.query['currency_code'] as string | undefined,
      )
      const r = await query(
        `SELECT
           COUNT(*) FILTER (WHERE status='pending_approval') AS pending_count,
           COALESCE(SUM(amount) FILTER (WHERE status='pending_approval'), 0) AS pending_amount,
           COUNT(*) FILTER (WHERE status IN ('approved','partially_settled')) AS active_count,
           COALESCE(SUM(outstanding_amount) FILTER (WHERE status IN ('approved','partially_settled')), 0) AS total_outstanding,
           COUNT(*) FILTER (WHERE status='settled') AS settled_count
         FROM employee_advances WHERE company_id=$1 AND currency_code=$2`,
        [companyId, currencyCode],
      )
      sendOk(res, { ...r.rows[0], currencyCode, availableCurrencies })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load summary', err)
    }
  }),
)

// ─── Get advance with settlements + returns ────────────────────────────────
//
// Constrained to a UUID shape (not bare '/:id') because Express matches
// routes in registration order, not by specificity — an unconstrained
// '/:id' registered this early would swallow every later single-segment
// literal route (e.g. GET /dashboard, /settlements, /returns) for this
// same HTTP method, since 'dashboard' matches ':id' just as well as a
// real UUID does.

employeeAdvancesRouter.get(
  '/:id([0-9a-fA-F-]{36})',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const a = await query(
        `SELECT a.*, pr.code AS project_code, pr.name AS project_name, f.name AS cashbox_name,
                cc.code AS cost_center_code, cc.name AS cost_center_name,
                ${approvalNotesSelectSql('a', 'employee_advance')},
                (a.status = 'rejected' AND (${advanceOwnerSql('$3')} OR $4::boolean)) AS can_revise
         FROM employee_advances a
         LEFT JOIN projects pr ON pr.id = a.project_id AND pr.company_id = a.company_id
         LEFT JOIN petty_cash_floats f ON f.id = a.petty_cash_float_id AND f.company_id = a.company_id
         LEFT JOIN cost_centers cc ON cc.id = a.cost_center_id AND cc.company_id = a.company_id
         WHERE a.id=$1 AND a.company_id=$2`,
        [
          req.params['id'],
          getAuth(req).companyId,
          getAuth(req).userId,
          ['system_admin', 'company_admin'].includes(getAuth(req).role),
        ],
      )
      if (!a.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      const settlements = await query(
        `SELECT s.*, COUNT(sl.id)::INT AS line_count
         FROM advance_settlements s
         LEFT JOIN advance_settlement_lines sl ON sl.settlement_id = s.id
         WHERE s.advance_id=$1
         GROUP BY s.id ORDER BY s.created_at DESC`,
        [req.params['id']],
      )
      const returns = await query(
        `SELECT * FROM advance_returns WHERE advance_id=$1 ORDER BY created_at DESC`,
        [req.params['id']],
      )
      sendOk(res, { ...a.rows[0], settlements: settlements.rows, returns: returns.rows })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load advance', err)
    }
  }),
)

// ─── Create advance (draft) ─────────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const d = advanceSchema.parse(req.body)
      const advanceNumber = await nextDocumentNumber(getAuth(req).companyId, 'employee_advance', 'ADV')
      const row = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const { cashAccountId, advanceAccountId } = await resolveAdvanceAccounts(
            client,
            getAuth(req).companyId,
            d.employee_id,
            d.currency_code,
          )
          const r = await client.query(
            `INSERT INTO employee_advances
               (company_id, advance_number, employee_id, employee_name, purpose, project_id, cost_center_id,
                currency_code, fx_rate, amount, cash_account_id, advance_account_id, notes, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
            [
              getAuth(req).companyId,
              advanceNumber,
              d.employee_id,
              d.employee_name,
              d.purpose ?? null,
              d.project_id ?? null,
              d.cost_center_id ?? null,
              d.currency_code,
              d.fx_rate,
              d.amount,
              cashAccountId,
              advanceAccountId,
              d.notes ?? null,
              getAuth(req).userId,
            ],
          )
          return firstRowOrThrow(r)
        },
      )
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'INSERT',
        tableName: 'employee_advances',
        recordId: row.id as string,
        newValues: { advance_number: advanceNumber, amount: d.amount },
      })
      sendOk(res, row, 201)
    } catch (err) {
      if (err instanceof AdvanceConfigError) {
        sendError(res, 422, 'ADVANCE_CONFIG_MISSING', err.message)
        return
      }
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to create advance', err)
    }
  }),
)

// ─── Employee self-service request ──────────────────────────────────────────
//
// Mirrors createLeaveRequest's self-service pattern: the caller's own
// employee record is resolved from the auth token via employees.user_id
// (nullable, opt-in, linked per-person from EmployeeDetail.tsx), no
// finance.advances.* permission required — the requireAuth() middleware
// mounted ahead of this router in app.ts is the only gate. Lands directly
// as pending_approval; approval is the existing POST /:id/approve, unchanged.

employeeAdvancesRouter.post('/request-self', asyncHandler(async (req, res) => {
  try {
    const d = selfRequestSchema.parse(req.body)
    const result = await withTransaction(
      { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
      async (client) => {
        const empRes = await client.query(
          `SELECT id, first_name, last_name FROM employees WHERE user_id=$1 AND company_id=$2`,
          [getAuth(req).userId, getAuth(req).companyId],
        )
        const emp = empRes.rows[0] as Record<string, unknown> | undefined
        if (!emp) return { error: 'NO_EMPLOYEE_LINK' as const }
        const badRef = await validateRequestRefs(client, getAuth(req).companyId, d.project_id, d.cost_center_id)
        if (badRef) return { error: badRef }

        const { cashAccountId, advanceAccountId } = await resolveAdvanceAccounts(
          client,
          getAuth(req).companyId,
          emp['id'] as string,
          d.currency_code,
        )
        const advanceNumber = await nextDocumentNumber(
          getAuth(req).companyId,
          'employee_advance',
          'ADV',
        )
        const employeeName = `${emp['first_name'] as string} ${emp['last_name'] as string}`
        const r = await client.query(
          `INSERT INTO employee_advances
             (company_id, advance_number, employee_id, employee_name, purpose, project_id, cost_center_id,
              currency_code, fx_rate, amount, cash_account_id, advance_account_id, status, submitted_at, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,$11,'pending_approval',NOW(),$12) RETURNING *`,
          [
            getAuth(req).companyId,
            advanceNumber,
            emp['id'],
            employeeName,
            d.purpose ?? null,
            d.project_id ?? null,
            d.cost_center_id ?? null,
            d.currency_code,
            d.amount,
            cashAccountId,
            advanceAccountId,
            getAuth(req).userId,
          ],
        )
        return { advance: r.rows[0] }
      },
    )
    if ('error' in result) {
      if (result.error === 'INVALID_PROJECT') {
        sendError(res, 400, 'INVALID_PROJECT', 'Project not found in this company')
        return
      }
      if (result.error === 'INVALID_COST_CENTER') {
        sendError(res, 400, 'INVALID_COST_CENTER', 'Cost center not found in this company')
        return
      }
      sendError(res, 403, 'NO_EMPLOYEE_LINK', 'No employee record linked to your account')
      return
    }
    const advance = result.advance as Record<string, unknown>
    await logAudit({
      companyId: getAuth(req).companyId,
      userId: getAuth(req).userId,
      action: 'INSERT',
      tableName: 'employee_advances',
      recordId: advance['id'] as string,
      newValues: {
        advance_number: advance['advance_number'],
        amount: d.amount,
        self_service: true,
      },
    })
    sendOk(res, advance, 201)
  } catch (err) {
    if (err instanceof AdvanceConfigError) {
      sendError(res, 422, 'ADVANCE_CONFIG_MISSING', err.message)
      return
    }
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to submit advance request', err)
  }
}))

// ─── Self-service: my advances ──────────────────────────────────────────────
//
// No permission gate — same identity pattern as /request-self above, and
// the same reasoning as expense-claims.ts's own /mine: resolves the
// caller's own employee record so there's no way to request someone
// else's advances by passing a different employee_id. Used both to list
// "my advances" and, filtered to approved/partially_settled client-side,
// as the picker for "settle from my advance" on the Requisition form's
// Expense purpose.

employeeAdvancesRouter.get('/mine', asyncHandler(async (req, res) => {
  try {
    const empRes = await query(
      `SELECT id FROM employees WHERE user_id=$1 AND company_id=$2`,
      [getAuth(req).userId, getAuth(req).companyId],
    )
    const emp = empRes.rows[0] as { id: string } | undefined
    if (!emp) {
      sendOk(res, [])
      return
    }
    const r = await query(
      `SELECT a.id, a.advance_number, a.employee_id, a.employee_name, a.purpose, a.project_id,
              p.code AS project_code, p.name AS project_name, a.amount, a.settled_amount, a.outstanding_amount,
              a.currency_code, a.status, a.rejection_reason, a.rejected_at, a.created_at, a.updated_at,
              a.submitted_at, a.approved_at, a.issued_at, a.returned_amount,
              ${approvalNotesSelectSql('a', 'employee_advance')}
       FROM employee_advances a
       LEFT JOIN projects p ON p.id = a.project_id AND p.company_id = a.company_id
       WHERE a.company_id=$1 AND a.employee_id=$2
       ORDER BY a.created_at DESC`,
      [getAuth(req).companyId, emp.id],
    )
    // These are the caller's own, so the owner test is already true: a rejected one can be revised.
    sendOk(res, r.rows.map((row) => ({ ...row, can_revise: row['status'] === 'rejected' })))
  } catch (err) {
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load your advances', err)
  }
}))

// ─── Update advance (draft only) ────────────────────────────────────────────

employeeAdvancesRouter.put(
  '/:id',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const existing = await query(
        `SELECT status FROM employee_advances WHERE id=$1 AND company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!existing.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      if (existing.rows[0]['status'] !== 'draft') {
        sendError(res, 409, 'INVALID_STATUS', 'Only draft advances can be edited')
        return
      }
      const d = advanceSchema.parse(req.body)
      const row = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const { cashAccountId, advanceAccountId } = await resolveAdvanceAccounts(
            client,
            getAuth(req).companyId,
            d.employee_id,
            d.currency_code,
          )
          const r = await client.query(
            `UPDATE employee_advances SET
               employee_id=$1, employee_name=$2, purpose=$3, project_id=$4, cost_center_id=$5,
               currency_code=$6, fx_rate=$7, amount=$8, cash_account_id=$9, advance_account_id=$10,
               notes=$11, updated_at=NOW()
             WHERE id=$12 RETURNING *`,
            [
              d.employee_id,
              d.employee_name,
              d.purpose ?? null,
              d.project_id ?? null,
              d.cost_center_id ?? null,
              d.currency_code,
              d.fx_rate,
              d.amount,
              cashAccountId,
              advanceAccountId,
              d.notes ?? null,
              req.params['id'],
            ],
          )
          return r.rows[0]
        },
      )
      sendOk(res, row)
    } catch (err) {
      if (err instanceof AdvanceConfigError) {
        sendError(res, 422, 'ADVANCE_CONFIG_MISSING', err.message)
        return
      }
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to update advance', err)
    }
  }),
)

// ─── Submit advance ─────────────────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/:id/submit',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const r = await query(
        `UPDATE employee_advances SET status='pending_approval', submitted_at=NOW(), updated_at=NOW()
         WHERE id=$1 AND company_id=$2 AND status='draft' RETURNING *`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!r.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Advance is not in draft status')
        return
      }
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to submit advance', err)
    }
  }),
)

// ─── Approve advance (the manager's step; the cash is issued separately) ──────
//
// Approving only says "yes, this person may have this advance": pending_approval -> pending_issue. Paying it out is the
// next step, by the cashbox handler (POST /:id/issue), who chooses which cashbox the money comes out of. Before this
// existed approving also issued the cash against the advance's default cash account in one click.

const approveAdvanceSchema = z.object({
  cost_center_id: z.string().uuid().optional(),
})

employeeAdvancesRouter.post(
  '/:id/approve',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    try {
      const d = approveAdvanceSchema.parse(req.body)
      if (d.cost_center_id) {
        const ccCheck = await query(`SELECT id FROM cost_centers WHERE id=$1 AND company_id=$2`, [
          d.cost_center_id,
          getAuth(req).companyId,
        ])
        if (!ccCheck.rows[0]) {
          sendError(res, 400, 'INVALID_COST_CENTER', 'Cost center not found in this company')
          return
        }
      }
      // Approval notes (migration 348): judged before anything changes, saved in the approval's own transaction.
      const noteRead = readApprovalNote((req.body as { note?: unknown } | undefined)?.note)
      if (!noteRead.ok) {
        sendError(res, 422, 'NOTE_TOO_LONG', noteRead.message)
        return
      }
      const auth = getAuth(req)
      const advanceId = req.params['id'] ?? ''
      // One atomic UPDATE: the WHERE is the guard, so two managers clicking together cannot both approve.
      const updated = await withTransaction(
        { companyId: auth.companyId, userId: auth.userId, role: auth.role },
        async (client) => {
          const upd = await client.query(
            `UPDATE employee_advances SET status='pending_issue', approved_by=$1, approved_at=NOW(),
               cost_center_id=COALESCE($2, cost_center_id), updated_at=NOW()
             WHERE id=$3 AND company_id=$4 AND status='pending_approval' RETURNING *`,
            [auth.userId, d.cost_center_id ?? null, advanceId, auth.companyId],
          )
          const row = upd.rows[0] as Record<string, unknown> | undefined
          if (row && noteRead.note !== null) {
            await addApprovalNote(client, {
              companyId: auth.companyId,
              userId: auth.userId,
              entityType: 'employee_advance',
              entityId: advanceId,
              step: 'approve',
              note: noteRead.note,
            })
          }
          return { rows: row ? [row] : ([] as Record<string, unknown>[]) }
        },
      )
      if (!updated.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Advance is not pending approval')
        return
      }
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'UPDATE',
        tableName: 'employee_advances',
        recordId: req.params['id'],
        newValues: { status: 'pending_issue' },
      })
      sendOk(res, updated.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to approve advance', err)
    }
  }),
)

// ─── Issue advance (the cashbox handler's step) ───────────────────────────────
//
// pending_issue -> approved ("issued, open for settlement"). The handler chooses the cashbox (a petty cash float) the
// money comes out of: it must be this company's, active, in the advance's currency, hold enough, and have a GL account.
// Cash leaves the box (balance down, a petty-cash spend logged, the same as spending from it directly) and the issuance
// journal is made as a draft: Dr the employee's advance account, Cr the cashbox's GL account. Issuance lines carry no
// analytic account or cost center: trg_sync_project_costs copies any line with an analytic account into project cost, and
// handing out cash is not a project cost — only settling it is.

// The cost center is optional here on purpose: it is chosen by whoever pays the advance out (Finance side), not by the manager
// who approved it. It is what later settlements of this advance (an expense claim settled against it, a self-settlement) copy
// onto their lines, and they are refused for an advance that has none. A cost center the handler picks replaces the advance's
// own; none picked leaves whatever it had.
const issueAdvanceSchema = z.object({
  petty_cash_float_id: z.string().uuid(),
  cost_center_id: z.string().uuid().optional(),
})

// Why a cashbox cannot pay this advance, or null when it can. The one rule used by the issue route and by the options
// list the screen offers, so a cashbox shown as usable is one the server will accept.
function cashboxProblem(
  box: { is_active: boolean; currency_code: string; gl_account_id: string | null; current_balance: string | number },
  adv: { currency_code: string; amount: string | number },
): 'CASHBOX_INACTIVE' | 'CURRENCY_MISMATCH' | 'NO_GL_ACCOUNT' | 'INSUFFICIENT_BALANCE' | null {
  if (!box.is_active) return 'CASHBOX_INACTIVE'
  if (box.currency_code !== adv.currency_code) return 'CURRENCY_MISMATCH'
  if (!box.gl_account_id) return 'NO_GL_ACCOUNT'
  if (Number(box.current_balance) < Number(adv.amount)) return 'INSUFFICIENT_BALANCE'
  return null
}

const CASHBOX_MESSAGES = {
  INVALID_STATUS: 'Advance is not waiting to be issued',
  CASHBOX_NOT_FOUND: 'Cashbox not found in this company',
  CASHBOX_INACTIVE: 'This cashbox is not active',
  CURRENCY_MISMATCH: 'The cashbox is in a different currency than the advance',
  NO_GL_ACCOUNT: 'This cashbox has no GL account configured',
  INSUFFICIENT_BALANCE: 'The cashbox does not hold enough to issue this advance',
  INVALID_COST_CENTER: 'Cost center not found in this company, or it is not active',
}

employeeAdvancesRouter.post(
  '/:id([0-9a-fA-F-]{36})/issue',
  requirePermission('finance.petty_cash.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const d = issueAdvanceSchema.parse(req.body)
      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const advRes = await client.query(
            `SELECT * FROM employee_advances WHERE id=$1 AND company_id=$2 AND status='pending_issue' FOR UPDATE`,
            [req.params['id'], getAuth(req).companyId],
          )
          if (!advRes.rows[0]) return { error: 'INVALID_STATUS' as const }
          const adv = advRes.rows[0] as Record<string, unknown>

          if (d.cost_center_id) {
            const cc = await client.query(
              `SELECT 1 FROM cost_centers WHERE id=$1 AND company_id=$2 AND is_active=true`,
              [d.cost_center_id, getAuth(req).companyId],
            )
            if (!cc.rows[0]) return { error: 'INVALID_COST_CENTER' as const }
          }

          const boxRes = await client.query(
            `SELECT * FROM petty_cash_floats WHERE id=$1 AND company_id=$2 FOR UPDATE`,
            [d.petty_cash_float_id, getAuth(req).companyId],
          )
          if (!boxRes.rows[0]) return { error: 'CASHBOX_NOT_FOUND' as const }
          const box = boxRes.rows[0] as Record<string, unknown>
          const problem = cashboxProblem(
            box as never,
            { currency_code: adv['currency_code'] as string, amount: adv['amount'] as string },
          )
          if (problem) return { error: problem }

          const je = await client.query(
            `INSERT INTO journal_entries (company_id, entry_date, reference, description, status, source_type, source_id, created_by)
             VALUES ($1, CURRENT_DATE, $2, $3, 'draft', 'employee_advance_issuance', $4, $5)
             RETURNING id`,
            [
              getAuth(req).companyId,
              adv['advance_number'],
              `Employee advance issued: ${adv['employee_name'] as string} (from ${box['name'] as string})`,
              adv['id'],
              getAuth(req).userId,
            ],
          )
          const jeId = firstRowOrThrow(je).id as string
          // Dr the employee's advance account, Cr the cashbox's GL account; the company-currency amount is worked out
          // in SQL (numeric), not in JavaScript.
          await client.query(
            `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
             VALUES ($1,$2,$3,$4::numeric,0,$5,$6::numeric,ROUND($4::numeric * $6::numeric, 4)),
                    ($1,$7,$3,0,$4::numeric,$5,$6::numeric,ROUND($4::numeric * $6::numeric, 4))`,
            [
              jeId,
              adv['advance_account_id'],
              `Advance ${adv['advance_number'] as string}`,
              adv['amount'],
              adv['currency_code'],
              adv['fx_rate'],
              box['gl_account_id'],
            ],
          )
          // Cash out of the box, logged like any spend from it.
          const balance = await client.query(
            `UPDATE petty_cash_floats SET current_balance = current_balance - $1::numeric, updated_at = NOW()
              WHERE id=$2 RETURNING current_balance`,
            [adv['amount'], d.petty_cash_float_id],
          )
          await client.query(
            `INSERT INTO petty_cash_transactions
               (float_id, company_id, transaction_date, description, gl_account_id, amount, transaction_type, balance_after, journal_entry_id, created_by)
             VALUES ($1,$2,CURRENT_DATE,$3,$4,$5::numeric,'spend',$6::numeric,$7,$8)`,
            [
              d.petty_cash_float_id,
              getAuth(req).companyId,
              `Advance ${adv['advance_number'] as string} issued to ${adv['employee_name'] as string}`,
              adv['advance_account_id'],
              adv['amount'],
              firstRowOrThrow(balance).current_balance,
              jeId,
              getAuth(req).userId,
            ],
          )
          const updated = await client.query(
            `UPDATE employee_advances SET status='approved', issued_by=$1, issued_at=NOW(), petty_cash_float_id=$2,
               cash_account_id=$3, journal_entry_id=$4, cost_center_id=COALESCE($6::uuid, cost_center_id), updated_at=NOW()
             WHERE id=$5 RETURNING *`,
            [
              getAuth(req).userId,
              d.petty_cash_float_id,
              box['gl_account_id'],
              jeId,
              req.params['id'],
              d.cost_center_id ?? null,
            ],
          )
          // plain SQL in the same transaction: logAudit swallows its own errors, and an issue must never be saved without its record
          await client.query(
            `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values)
             VALUES ($1,$2,'UPDATE','employee_advances',$3,$4::jsonb,$5::jsonb)`,
            [
              getAuth(req).userId,
              getAuth(req).companyId,
              req.params['id'],
              JSON.stringify({ status: 'pending_issue' }),
              JSON.stringify({
                status: 'approved',
                issued: true,
                petty_cash_float_id: d.petty_cash_float_id,
                cost_center_id: (updated.rows[0] as Record<string, unknown>)['cost_center_id'] ?? null,
              }),
            ],
          )
          return { advance: updated.rows[0] }
        },
      )
      if ('error' in result) {
        const statusByError: Record<string, number> = {
          INVALID_STATUS: 409,
          CASHBOX_NOT_FOUND: 404,
          INVALID_COST_CENTER: 400,
        }
        sendError(res, statusByError[result.error] ?? 422, result.error, CASHBOX_MESSAGES[result.error])
        return
      }
      sendOk(res, result.advance)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to issue advance', err)
    }
  }),
)

// The cashbox handler's worklist, and what they need to see to pay one out (they may not hold finance.advances.view):
// every advance of the company waiting to be issued.
employeeAdvancesRouter.get(
  '/awaiting-issue',
  requirePermission('finance.petty_cash.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const r = await query(
        `SELECT a.id, a.advance_number, a.employee_id, a.employee_name, a.purpose, a.project_id,
                p.code AS project_code, p.name AS project_name, a.amount, a.currency_code, a.status,
                a.approved_at, a.created_at, a.updated_at
         FROM employee_advances a
         LEFT JOIN projects p ON p.id = a.project_id AND p.company_id = a.company_id
         WHERE a.company_id=$1 AND a.status='pending_issue'
         ORDER BY a.approved_at, a.created_at`,
        [getAuth(req).companyId],
      )
      sendOk(res, r.rows)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load advances awaiting issue', err)
    }
  }),
)

// The advance and the cashboxes the handler can choose from, each with whether it can pay this one and, if not, why.
employeeAdvancesRouter.get(
  '/:id([0-9a-fA-F-]{36})/issue-options',
  requirePermission('finance.petty_cash.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const advRes = await query(
        `SELECT a.id, a.advance_number, a.employee_name, a.purpose, a.amount, a.currency_code, a.status, a.cost_center_id,
                p.code AS project_code, p.name AS project_name
         FROM employee_advances a
         LEFT JOIN projects p ON p.id = a.project_id AND p.company_id = a.company_id
         WHERE a.id=$1 AND a.company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      const adv = advRes.rows[0] as Record<string, unknown> | undefined
      if (!adv) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      if (adv['status'] !== 'pending_issue') {
        sendError(res, 409, 'INVALID_STATUS', CASHBOX_MESSAGES.INVALID_STATUS)
        return
      }
      // The cost centers the handler can choose from. Listed here because the handler holds the cashbox permission, not
      // necessarily the one that lists cost centers.
      const costCenters = await query(
        `SELECT id, code, name FROM cost_centers WHERE company_id=$1 AND is_active=true ORDER BY code`,
        [getAuth(req).companyId],
      )
      const boxes = await query(
        `SELECT id, name, location, custodian_name, currency_code, current_balance, gl_account_id, is_active
         FROM petty_cash_floats WHERE company_id=$1 AND is_active=true ORDER BY name`,
        [getAuth(req).companyId],
      )
      sendOk(res, {
        advance: adv,
        cost_centers: costCenters.rows,
        cashboxes: boxes.rows.map((b) => ({
          id: b['id'],
          name: b['name'],
          location: b['location'],
          custodian_name: b['custodian_name'],
          currency_code: b['currency_code'],
          current_balance: b['current_balance'],
          problem: cashboxProblem(
            b as never,
            { currency_code: adv['currency_code'] as string, amount: adv['amount'] as string },
          ),
        })),
      })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load cashboxes', err)
    }
  }),
)

// ─── Revise a rejected advance and send it again ─────────────────────────────
//
// The same as an expense claim: once the manager has rejected a request, the employee who filed it (or an admin) corrects
// it and sends it again (rejected -> pending_approval) instead of starting over. The rejection reason stays on the row as
// history. Something must change, or it is only the same request sent again.

const reviseAdvanceSchema = z.object({
  amount: z.coerce.number().positive().optional(),
  currency_code: z.string().length(3).optional(),
  purpose: z.string().optional(),
  project_id: z.string().uuid().nullable().optional(),
})

employeeAdvancesRouter.post(
  '/:id([0-9a-fA-F-]{36})/revise',
  asyncHandler(async (req, res) => {
    try {
      const d = reviseAdvanceSchema.parse(req.body)
      const auth = getAuth(req)
      const result = await withTransaction(
        { companyId: auth.companyId, userId: auth.userId, role: auth.role },
        async (client) => {
          const cur = await client.query(
            `SELECT a.*, ${advanceOwnerSql('$3')} AS is_owner FROM employee_advances a
             WHERE a.id=$1 AND a.company_id=$2 FOR UPDATE OF a`,
            [req.params['id'], auth.companyId, auth.userId],
          )
          const adv = cur.rows[0] as Record<string, unknown> | undefined
          if (!adv) return { error: 'NOT_FOUND' as const }
          if (adv['status'] !== 'rejected') return { error: 'INVALID_STATUS' as const }
          if (!canReviseAdvance(auth.role, adv['status'] as string, adv['is_owner'] === true))
            return { error: 'FORBIDDEN' as const }

          const nextAmount = d.amount ?? Number(adv['amount'])
          const nextCurrency = d.currency_code ?? (adv['currency_code'] as string)
          const nextPurpose = d.purpose === undefined ? ((adv['purpose'] as string | null) ?? null) : d.purpose.trim() || null
          const nextProject = d.project_id === undefined ? ((adv['project_id'] as string | null) ?? null) : d.project_id
          const changed =
            nextAmount !== Number(adv['amount']) ||
            nextCurrency !== adv['currency_code'] ||
            nextPurpose !== ((adv['purpose'] as string | null) ?? null) ||
            nextProject !== ((adv['project_id'] as string | null) ?? null)
          if (!changed) return { error: 'NO_CHANGES' as const }

          const badRef = await validateRequestRefs(client, auth.companyId, nextProject ?? undefined, undefined)
          if (badRef) return { error: badRef }

          // A different currency needs that currency's cash and advance accounts.
          let cashAccountId = adv['cash_account_id']
          let advanceAccountId = adv['advance_account_id']
          if (nextCurrency !== adv['currency_code']) {
            const accounts = await resolveAdvanceAccounts(client, auth.companyId, adv['employee_id'] as string, nextCurrency)
            cashAccountId = accounts.cashAccountId
            advanceAccountId = accounts.advanceAccountId
          }
          const updated = await client.query(
            `UPDATE employee_advances SET amount=$1::numeric, currency_code=$2, purpose=$3, project_id=$4,
               cash_account_id=$5, advance_account_id=$6, status='pending_approval', submitted_at=NOW(), updated_at=NOW()
             WHERE id=$7 RETURNING *`,
            [nextAmount, nextCurrency, nextPurpose, nextProject, cashAccountId, advanceAccountId, req.params['id']],
          )
          await client.query(
            `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values)
             VALUES ($1,$2,'UPDATE','employee_advances',$3,$4::jsonb,$5::jsonb)`,
            [
              auth.userId,
              auth.companyId,
              req.params['id'],
              JSON.stringify({ status: 'rejected', amount: adv['amount'], currency_code: adv['currency_code'], purpose: adv['purpose'], project_id: adv['project_id'] }),
              JSON.stringify({ status: 'pending_approval', amount: nextAmount, currency_code: nextCurrency, purpose: nextPurpose, project_id: nextProject, revised: true }),
            ],
          )
          return { advance: { ...updated.rows[0], can_revise: false } }
        },
      )
      if ('error' in result) {
        const table = {
          NOT_FOUND: [404, 'Advance not found'],
          INVALID_STATUS: [409, 'Only a rejected advance can be revised and sent again'],
          FORBIDDEN: [403, 'Only the person who filed this advance, or an admin, can revise it'],
          NO_CHANGES: [422, 'Change something (amount, currency, reason or project) before sending it again'],
          INVALID_PROJECT: [400, 'Project not found in this company'],
        } as const
        const [code, message] = table[result.error as keyof typeof table]
        sendError(res, code, result.error, message)
        return
      }
      sendOk(res, result.advance)
    } catch (err) {
      if (err instanceof AdvanceConfigError) {
        sendError(res, 422, 'ADVANCE_CONFIG_MISSING', err.message)
        return
      }
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to revise advance', err)
    }
  }),
)

// ─── Reject advance ─────────────────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/:id/reject',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(1) })
    try {
      const { reason } = schema.parse(req.body)
      const r = await query(
        `UPDATE employee_advances SET status='rejected', rejected_by=$1, rejected_at=NOW(), rejection_reason=$2, updated_at=NOW()
         WHERE id=$3 AND company_id=$4 AND status='pending_approval' RETURNING *`,
        [getAuth(req).userId, reason, req.params['id'], getAuth(req).companyId],
      )
      if (!r.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Advance is not pending approval')
        return
      }
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to reject advance', err)
    }
  }),
)

// ─── Void advance (reverses issuance journal, only if untouched) ───────────
//
// Only reachable from 'approved' with nothing settled or returned yet —
// once any money has moved against the advance, correcting it means a
// return or a settlement adjustment, not erasing the issuance. Posts a
// compensating reversal entry (debit/credit swapped, source_type
// 'cancellation') rather than editing or deleting the original journal,
// matching journals.ts's generic /:id/cancel reversal pattern.

employeeAdvancesRouter.post(
  '/:id/void',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(1) })
    try {
      const { reason } = schema.parse(req.body)
      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const advRes = await client.query(
            `SELECT * FROM employee_advances WHERE id=$1 AND company_id=$2 AND status IN ('approved','pending_issue') FOR UPDATE`,
            [req.params['id'], getAuth(req).companyId],
          )
          if (!advRes.rows[0]) return { error: 'INVALID_STATUS' as const }
          const adv = advRes.rows[0] as Record<string, unknown>

          // Approved but not paid out yet: no cash moved and no journal exists, so cancelling is only a status change.
          if (adv['status'] === 'pending_issue') {
            const cancelled = await client.query(
              `UPDATE employee_advances SET status='cancelled', voided_by=$1, voided_at=NOW(), void_reason=$2, updated_at=NOW()
               WHERE id=$3 RETURNING *`,
              [getAuth(req).userId, reason, req.params['id']],
            )
            return { advance: cancelled.rows[0] }
          }

          if (
            parseFloat(String(adv['settled_amount'])) > 0 ||
            parseFloat(String(adv['returned_amount'])) > 0
          ) {
            return { error: 'HAS_ACTIVITY' as const }
          }
          if (!adv['journal_entry_id']) return { error: 'INVALID_STATUS' as const }

          const origLines = await client.query(
            `SELECT * FROM journal_lines WHERE journal_entry_id=$1`,
            [adv['journal_entry_id']],
          )

          const revRes = await client.query(
            `INSERT INTO journal_entries (company_id, entry_date, reference, description, status, source_type, source_id, created_by)
             VALUES ($1, CURRENT_DATE, $2, $3, 'draft', 'cancellation', $4, $5)
             RETURNING id`,
            [
              getAuth(req).companyId,
              `REV-${adv['advance_number'] as string}`,
              `Void of advance ${adv['advance_number'] as string}: ${reason}`,
              adv['journal_entry_id'],
              getAuth(req).userId,
            ],
          )
          const revId = firstRowOrThrow(revRes).id as string

          for (const line of origLines.rows as Record<string, unknown>[]) {
            await client.query(
              `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, cost_center_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
              [
                revId,
                line['account_id'],
                line['analytic_account_id'],
                line['cost_center_id'],
                line['description'],
                line['credit'],
                line['debit'],
                line['currency_code'],
                line['fx_rate'],
                line['amount_company_currency'],
              ],
            )
          }

          await client.query(
            `UPDATE journal_entries SET status='cancelled', updated_at=NOW() WHERE id=$1`,
            [adv['journal_entry_id']],
          )

          // Issued from a cashbox: the cash goes back into it, logged as an adjustment, so the box's balance still
          // agrees with its GL account now that the issuance journal is reversed.
          if (adv['petty_cash_float_id']) {
            const back = await client.query(
              `UPDATE petty_cash_floats SET current_balance = current_balance + $1::numeric, updated_at = NOW()
                WHERE id=$2 AND company_id=$3 RETURNING current_balance`,
              [adv['amount'], adv['petty_cash_float_id'], getAuth(req).companyId],
            )
            if (back.rows[0]) {
              await client.query(
                `INSERT INTO petty_cash_transactions
                   (float_id, company_id, transaction_date, description, gl_account_id, amount, transaction_type, balance_after, journal_entry_id, created_by)
                 VALUES ($1,$2,CURRENT_DATE,$3,$4,$5::numeric,'adjustment',$6::numeric,$7,$8)`,
                [
                  adv['petty_cash_float_id'],
                  getAuth(req).companyId,
                  `Advance ${adv['advance_number'] as string} voided: cash returned to the box`,
                  adv['advance_account_id'],
                  adv['amount'],
                  firstRowOrThrow(back).current_balance,
                  revId,
                  getAuth(req).userId,
                ],
              )
            }
          }

          const updated = await client.query(
            `UPDATE employee_advances SET status='cancelled', voided_by=$1, voided_at=NOW(), void_reason=$2, updated_at=NOW()
             WHERE id=$3 RETURNING *`,
            [getAuth(req).userId, reason, req.params['id']],
          )
          return { advance: updated.rows[0] }
        },
      )
      if ('error' in result) {
        const messages = {
          INVALID_STATUS: 'Advance is not in a voidable state',
          HAS_ACTIVITY: 'Cannot void an advance that already has settlements or returns',
        }
        sendError(
          res,
          result.error === 'INVALID_STATUS' ? 409 : 422,
          result.error,
          messages[result.error],
        )
        return
      }
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'UPDATE',
        tableName: 'employee_advances',
        recordId: req.params['id'],
        newValues: { status: 'cancelled', void_reason: reason },
      })
      sendOk(res, result.advance)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to void advance', err)
    }
  }),
)

// ─── Per-advance ledger (chronological running balance) ────────────────────
//
// Unions the issuance itself with every approved settlement/return, ordered
// by approved_at. Not journal_lines-based like AccountLedger.tsx's GL
// ledger — there's no per-employee analytic dimension in this schema to key
// that off, so this reads straight from the three advance tables instead,
// reusing only the window-function running-balance technique.

employeeAdvancesRouter.get(
  '/:id/ledger',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const adv = await query(`SELECT id FROM employee_advances WHERE id=$1 AND company_id=$2`, [
        req.params['id'],
        getAuth(req).companyId,
      ])
      if (!adv.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      const r = await query(
        `-- currency-safe: every event here is scoped to one employee_advances
         -- row (a.id=$1 / advance_id=$1), which has one currency_code
         WITH events AS (
           SELECT 'issuance' AS type, a.id AS ref_id, a.advance_number AS reference,
                  a.approved_at AS date, a.amount AS amount, NULL::TEXT AS description
           FROM employee_advances a WHERE a.id=$1 AND a.approved_at IS NOT NULL
           UNION ALL
           SELECT 'settlement', s.id, s.settlement_number, s.approved_at, -s.total_amount, s.description
           FROM advance_settlements s WHERE s.advance_id=$1 AND s.status='approved'
           UNION ALL
           SELECT 'return', ret.id, ret.return_number, ret.approved_at, -ret.amount, ret.description
           FROM advance_returns ret WHERE ret.advance_id=$1 AND ret.status='approved'
         )
         SELECT *, SUM(amount) OVER (ORDER BY date, ref_id ROWS UNBOUNDED PRECEDING) AS running_balance
         FROM events ORDER BY date, ref_id`,
        [req.params['id']],
      )
      sendOk(res, r.rows)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load ledger', err)
    }
  }),
)

// ─── Pending PO line items (settlement queue) ───────────────────────────────
//
// Line-level, not PO-level: a completed PO tagged as funded by this advance
// contributes each of its lines individually — a PO with lines tagged to
// different cost centers can settle across separate batches at different
// times. Eligibility = parent PO belongs to this advance and is completed,
// AND the line itself hasn't already been claimed by a settlement.

employeeAdvancesRouter.get(
  '/:id([0-9a-fA-F-]{36})/pending-po-lines',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const adv = await query(`SELECT id FROM employee_advances WHERE id=$1 AND company_id=$2`, [
        req.params['id'],
        getAuth(req).companyId,
      ])
      if (!adv.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      // Each line carries `account_problem` / `cost_center_problem` (null when it can be posted), the same rule the
      // settlement below refuses on, so the page can show what is wrong before anyone ticks the line.
      sendOk(res, await loadPendingPOLines(getAuth(req).companyId, requireParam(req, 'id')))
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load pending PO line items', err)
    }
  }),
)

// Change the GL account and cost center of a line that is waiting to be settled against this advance.
//
// Finance classifies a PO's lines while it is at payment pending, but the page offered header accounts such as `1000 Assets`
// (the database refuses to post to them) and, once the PO was completed, there was no way left to change the account: the
// first settlement failed and the line was stuck (playbook #91). Same gate as the PO page's own account picker
// (finance.ap.approve), so nobody gains a permission; it only reaches lines that are already in this advance's queue (so a
// settled line, a PO still waiting for payment and another company's line are all refused), validates the replacement the
// same way the PO page's mutation does, and records the old and new values in the audit log in the same transaction.
const lineAccountingSchema = z.object({
  gl_account_id: z.string().uuid(),
  cost_center_id: z.string().uuid(),
})

employeeAdvancesRouter.put(
  '/:id([0-9a-fA-F-]{36})/po-lines/:lineId([0-9a-fA-F-]{36})/accounting',
  requirePermission('finance.ap.approve', 'approve'),
  asyncHandler(async (req, res) => {
    const parsed = lineAccountingSchema.safeParse(req.body)
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION', 'Choose a GL account and a cost center for the line')
      return
    }
    const d = parsed.data
    const auth = getAuth(req)
    const advanceId = requireParam(req, 'id')
    const lineId = requireParam(req, 'lineId')
    try {
      type Outcome =
        | { kind: 'refused'; status: number; code: string; message: string }
        | { kind: 'ok' }
      const outcome = await withTransaction(
        { companyId: auth.companyId, userId: auth.userId, role: auth.role },
        async (client): Promise<Outcome> => {
          // The line must be in THIS advance's queue, and is locked so a settlement that claims it at the same moment
          // either goes first (this is then refused) or waits for this to finish.
          const found = await client.query<{
            id: string
            account_id: string | null
            cost_center_id: string | null
          }>(
            `SELECT pl.id, pl.account_id, pl.cost_center_id
               FROM po_lines pl
               JOIN purchase_orders po ON po.id = pl.po_id
               JOIN employee_advances adv ON adv.id = $2 AND adv.company_id = po.company_id
               JOIN po_funding_advances pfa ON pfa.po_id = po.id AND pfa.company_id = po.company_id
                                           AND pfa.advance_id = adv.id AND pfa.currency_code = pl.currency_code
              WHERE pl.id = $1 AND po.company_id = $3 AND po.status = ANY($4::text[])
                AND pl.advance_settlement_id IS NULL
              FOR UPDATE OF pl`,
            [lineId, advanceId, auth.companyId, [...SETTLEABLE_PO_STATUSES]],
          )
          const before = found.rows[0]
          if (!before)
            return {
              kind: 'refused',
              status: 404,
              code: 'LINE_NOT_PENDING',
              message:
                'This line is not waiting to be settled against this advance (it may already be settled)',
            }

          // The shared rules (lib/settlementLineAccounts.ts): this company's, postable and active; cost center this company's
          // and active. The manual settlement form judges its lines with the very same functions.
          const acct = await client.query<AccountRow>(
            `SELECT code, name, is_postable, is_active FROM chart_of_accounts WHERE id = $1 AND company_id = $2`,
            [d.gl_account_id, auth.companyId],
          )
          const accountRefusal = accountChoice(acct.rows[0])
          if (accountRefusal) return { kind: 'refused', ...accountRefusal }

          const cc = await client.query<CostCenterRow>(
            `SELECT code, name, is_active FROM cost_centers WHERE id = $1 AND company_id = $2`,
            [d.cost_center_id, auth.companyId],
          )
          const costCenterRefusal = costCenterChoice(cc.rows[0])
          if (costCenterRefusal) return { kind: 'refused', ...costCenterRefusal }

          await client.query(
            `UPDATE po_lines SET account_id = $1, cost_center_id = $2 WHERE id = $3`,
            [d.gl_account_id, d.cost_center_id, lineId],
          )
          // Plain SQL inside the transaction, not logAudit: logAudit swallows its own errors (playbook #48).
          await client.query(
            `INSERT INTO audit_log (user_id, company_id, action, table_name, record_id, old_values, new_values)
             VALUES ($1,$2,'po_line_accounting_changed','po_lines',$3,$4::jsonb,$5::jsonb)`,
            [
              auth.userId,
              auth.companyId,
              lineId,
              JSON.stringify({
                account_id: before.account_id,
                cost_center_id: before.cost_center_id,
              }),
              JSON.stringify({
                account_id: d.gl_account_id,
                cost_center_id: d.cost_center_id,
                advance_id: advanceId,
              }),
            ],
          )
          return { kind: 'ok' }
        },
      )
      if (outcome.kind === 'refused') {
        sendError(res, outcome.status, outcome.code, outcome.message)
        return
      }
      // Read AFTER the commit (a read inside the callback would use another connection and see the old row, #27).
      const [row] = await loadPendingPOLines(auth.companyId, advanceId, lineId)
      sendOk(res, row ?? null)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to change the line account', err)
    }
  }),
)

// ─── Company-wide outstanding dashboard ─────────────────────────────────────

// "Issued" = the cash was paid out to the employee: still open for settlement, or fully settled. The employee table counts
// every issued advance, so an employee whose advances are all settled still shows what they were given and settled.
// "Waiting" = requested or approved but the cash has not been handed over yet (pending approval, awaiting cash issue). It is
// shown as its own figure and is NEVER part of issued, settled or outstanding: no cash has left yet. Without it an employee
// whose advances are all waiting vanished from the dashboard. Rejected, cancelled and draft advances count nowhere here.
const ISSUED_ADVANCE_STATUSES_SQL = `('approved','partially_settled','settled')`
const OPEN_ADVANCE_STATUSES_SQL = `('approved','partially_settled')`
const WAITING_ADVANCE_STATUSES_SQL = `('pending_approval','pending_issue')`
const COUNTED_ADVANCE_STATUSES_SQL = `('pending_approval','pending_issue','approved','partially_settled','settled')`

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DASHBOARD_COMPANIES = 20

// Which companies the dashboard reads. Always the session's company, except that a system administrator may name other
// companies they hold the system_admin role in (read only, so they need not switch company). ONE company the caller may not
// see refuses the WHOLE request: nothing is returned for the others, and a foreign id is never silently replaced by the
// session's own company. The session's own company never needs the role (it is theirs already).
async function resolveDashboardCompanies(
  auth: { userId: string; companyId: string; role: string },
  requested: string[],
): Promise<
  { ok: true; companyIds: string[] } | { ok: false; status: 400 | 403 | 404; message: string }
> {
  const sessionId = auth.companyId.toLowerCase()
  const ids = [...new Set(requested.map((r) => r.trim().toLowerCase()).filter((r) => r !== ''))]
  if (ids.length === 0) return { ok: true, companyIds: [auth.companyId] }
  const others = ids.filter((id) => id !== sessionId)
  if (others.length === 0) return { ok: true, companyIds: [auth.companyId] }
  if (auth.role !== 'system_admin') {
    return {
      ok: false,
      status: 403,
      message: 'Only a system administrator can see another company',
    }
  }
  if (ids.length > MAX_DASHBOARD_COMPANIES) {
    return {
      ok: false,
      status: 400,
      message: `Choose at most ${MAX_DASHBOARD_COMPANIES} companies`,
    }
  }
  const notFound = {
    ok: false,
    status: 404,
    message: 'Company not found or not accessible to you',
  } as const
  // a malformed id is judged here, so the database never sees it
  if (others.some((id) => !UUID_SHAPE.test(id))) return notFound
  const r = await query<{ company_id: string }>(
    `SELECT company_id FROM user_company_roles
      WHERE user_id=$1 AND company_id = ANY($2::uuid[]) AND role='system_admin' AND is_active=true`,
    [auth.userId, others],
  )
  const allowed = new Set(r.rows.map((x) => x.company_id.toLowerCase()))
  if (others.some((id) => !allowed.has(id))) return notFound
  return { ok: true, companyIds: ids }
}

employeeAdvancesRouter.get(
  '/dashboard',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const auth = getAuth(req)
      // company_ids is a comma-separated list; company_id (one company) is what an older browser tab sends
      const requestedIds = [req.query['company_ids'], req.query['company_id']]
        .filter((v): v is string => typeof v === 'string')
        .flatMap((v) => v.split(','))
      const target = await resolveDashboardCompanies(auth, requestedIds)
      if (!target.ok) {
        sendError(
          res,
          target.status,
          target.status === 403
            ? 'FORBIDDEN'
            : target.status === 400
              ? 'VALIDATION_ERROR'
              : 'NOT_FOUND',
          target.message,
        )
        return
      }
      const companyIds = target.companyIds
      // All currencies at once, each in its own row (nothing is converted or added across currencies). A caller that still
      // sends currency_code (an older browser tab) gets that one currency, as before.
      const requestedCurrency =
        typeof req.query['currency_code'] === 'string' && req.query['currency_code'] !== ''
          ? req.query['currency_code']
          : null
      const [companies, availableRes, advances, byEmployee, totals] = await Promise.all([
        query<{ id: string; name: string }>(
          `SELECT id, name FROM companies WHERE id = ANY($1::uuid[]) ORDER BY name`,
          [companyIds],
        ),
        query<{ currency_code: string }>(
          `SELECT DISTINCT currency_code FROM employee_advances WHERE company_id = ANY($1::uuid[]) ORDER BY 1`,
          [companyIds],
        ),
        query(
          `SELECT a.id, a.company_id, c.name AS company_name, a.advance_number, a.employee_id, a.employee_name, a.amount,
                  a.settled_amount, a.returned_amount, a.outstanding_amount, a.currency_code, a.status, a.approved_at
           FROM employee_advances a JOIN companies c ON c.id = a.company_id
           WHERE a.company_id = ANY($1::uuid[]) AND a.status IN ${OPEN_ADVANCE_STATUSES_SQL}
             AND ($2::text IS NULL OR a.currency_code=$2)
           ORDER BY a.currency_code, a.outstanding_amount DESC, c.name`,
          [companyIds, requestedCurrency],
        ),
        // Grouped by currency_code too, not just employee -- same reasoning as expense-claims.ts's /dashboard: summing an
        // employee's advances regardless of currency would silently blend them. And by company: an employee id belongs to
        // one company, so two companies never merge into one row.
        query(
          `SELECT a.company_id, c.name AS company_name, a.employee_id, a.employee_name, a.currency_code,
                  (COUNT(*) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}))::INT AS advance_count,
                  (COUNT(*) FILTER (WHERE a.status IN ${OPEN_ADVANCE_STATUSES_SQL}))::INT AS open_count,
                  (COUNT(*) FILTER (WHERE a.status IN ${WAITING_ADVANCE_STATUSES_SQL}))::INT AS waiting_count,
                  COALESCE(SUM(a.amount) FILTER (WHERE a.status IN ${WAITING_ADVANCE_STATUSES_SQL}),0) AS total_waiting,
                  COALESCE(SUM(a.amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_issued,
                  COALESCE(SUM(a.settled_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_settled,
                  COALESCE(SUM(a.returned_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_returned,
                  COALESCE(SUM(a.outstanding_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_outstanding
           FROM employee_advances a JOIN companies c ON c.id = a.company_id
           WHERE a.company_id = ANY($1::uuid[]) AND a.status IN ${COUNTED_ADVANCE_STATUSES_SQL}
             AND ($2::text IS NULL OR a.currency_code=$2)
           GROUP BY a.company_id, c.name, a.employee_id, a.employee_name, a.currency_code
           ORDER BY a.currency_code, total_outstanding DESC, total_issued DESC, total_waiting DESC, c.name, a.employee_name`,
          [companyIds, requestedCurrency],
        ),
        // one line per currency over ALL the companies asked for: the same currency adds up across companies, two
        // currencies never do
        query(
          `SELECT currency_code,
                  (COUNT(*) FILTER (WHERE status IN ${ISSUED_ADVANCE_STATUSES_SQL}))::INT AS advance_count,
                  (COUNT(*) FILTER (WHERE status IN ${OPEN_ADVANCE_STATUSES_SQL}))::INT AS open_count,
                  (COUNT(*) FILTER (WHERE status IN ${WAITING_ADVANCE_STATUSES_SQL}))::INT AS waiting_count,
                  (COUNT(DISTINCT employee_id) FILTER (WHERE status IN ${OPEN_ADVANCE_STATUSES_SQL}))::INT AS employee_count,
                  COALESCE(SUM(amount) FILTER (WHERE status IN ${WAITING_ADVANCE_STATUSES_SQL}),0) AS total_waiting,
                  COALESCE(SUM(amount) FILTER (WHERE status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_issued,
                  COALESCE(SUM(settled_amount) FILTER (WHERE status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_settled,
                  COALESCE(SUM(returned_amount) FILTER (WHERE status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_returned,
                  COALESCE(SUM(outstanding_amount) FILTER (WHERE status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_outstanding
           FROM employee_advances
           WHERE company_id = ANY($1::uuid[]) AND status IN ${COUNTED_ADVANCE_STATUSES_SQL}
             AND ($2::text IS NULL OR currency_code=$2)
           GROUP BY currency_code
           ORDER BY currency_code`,
          [companyIds, requestedCurrency],
        ),
      ])
      sendOk(res, {
        // the first company, for a browser tab that still reads one
        company: companies.rows[0] ?? { id: companyIds[0], name: '' },
        companies: companies.rows,
        advances: advances.rows,
        by_employee: byEmployee.rows,
        totals: totals.rows,
        currencyCode: requestedCurrency,
        availableCurrencies: availableRes.rows.map((r) => r.currency_code),
      })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load dashboard', err)
    }
  }),
)

// ─── Dashboard across companies (system administrators only) ─────────────────
//
// One row per company and currency, so a system administrator sees every company's advances without switching company.
// Read only. Limited to the companies the caller holds the system_admin role in, and refused to everyone else: this is
// the one place the finance service reads past the session's own company.
employeeAdvancesRouter.get(
  '/dashboard/companies',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const auth = getAuth(req)
      if (auth.role !== 'system_admin') {
        sendError(
          res,
          403,
          'FORBIDDEN',
          'Only a system administrator can see advances across companies',
        )
        return
      }
      const [accessible, rows] = await Promise.all([
        query<{ id: string; name: string }>(
          `SELECT DISTINCT c.id, c.name
             FROM user_company_roles ucr JOIN companies c ON c.id = ucr.company_id
            WHERE ucr.user_id=$1 AND ucr.role='system_admin' AND ucr.is_active=true
            ORDER BY c.name`,
          [auth.userId],
        ),
        query(
          `SELECT c.id AS company_id, c.name AS company_name, a.currency_code,
                  (COUNT(*) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}))::INT AS advance_count,
                  (COUNT(*) FILTER (WHERE a.status IN ${OPEN_ADVANCE_STATUSES_SQL}))::INT AS open_count,
                  (COUNT(*) FILTER (WHERE a.status IN ${WAITING_ADVANCE_STATUSES_SQL}))::INT AS waiting_count,
                  (COUNT(DISTINCT a.employee_id) FILTER (WHERE a.status IN ${OPEN_ADVANCE_STATUSES_SQL}))::INT AS employee_count,
                  COALESCE(SUM(a.amount) FILTER (WHERE a.status IN ${WAITING_ADVANCE_STATUSES_SQL}),0) AS total_waiting,
                  COALESCE(SUM(a.amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_issued,
                  COALESCE(SUM(a.settled_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_settled,
                  COALESCE(SUM(a.returned_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_returned,
                  COALESCE(SUM(a.outstanding_amount) FILTER (WHERE a.status IN ${ISSUED_ADVANCE_STATUSES_SQL}),0) AS total_outstanding
             FROM employee_advances a
             JOIN companies c ON c.id = a.company_id
            WHERE a.status IN ${COUNTED_ADVANCE_STATUSES_SQL}
              AND a.company_id IN (
                SELECT company_id FROM user_company_roles
                 WHERE user_id=$1 AND role='system_admin' AND is_active=true)
            GROUP BY c.id, c.name, a.currency_code
            ORDER BY c.name, a.currency_code`,
          [auth.userId],
        ),
      ])
      sendOk(res, { companies: rows.rows, accessibleCompanies: accessible.rows })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load the advances of your companies', err)
    }
  }),
)

// ═════════════════════════════════════════════════════════════════════════
// Settlements
// ═════════════════════════════════════════════════════════════════════════

const settlementLineSchema = z.object({
  line_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gl_account_id: z.string().uuid(),
  category_id: z.string().uuid().optional(),
  category_name: z.string().optional(),
  project_id: z.string().uuid().optional(),
  cost_center_id: z.string().uuid(),
  supplier_id: z.string().uuid().optional(),
  description: z.string().min(1),
  amount: z.coerce.number().positive(),
  receipt_url: z.string().url().optional(),
  notes: z.string().optional(),
})
// Settlement lines are NOT given their own currency_code/fx_rate input —
// Phase 1 constrains every line to the parent advance's currency (copied
// server-side at insert time). Cross-currency settlement lines are a real
// but narrow edge case not worth the complexity until there's an actual need.

const settlementSchema = z.object({
  advance_id: z.string().uuid(),
  settlement_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
  lines: z.array(settlementLineSchema).min(1),
})

// Alternate input shape: bundle finance-selected completed-PO line items
// straight into a settlement instead of hand-typing lines. Posts
// immediately (status='approved' + journal, no draft/submit/approve steps)
// since choosing which lines to include *is* the review for this path.
const settlementFromPOLinesSchema = z.object({
  advance_id: z.string().uuid(),
  po_line_ids: z.array(z.string().uuid()).min(1),
  settlement_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
})

// ─── List settlements ───────────────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/settlements',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      advance_id: z.string().uuid().optional(),
      status: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    })
    try {
      const { advance_id, status, limit, offset } = schema.parse(req.query)
      const conditions: string[] = ['s.company_id = $1']
      const params: unknown[] = [getAuth(req).companyId]
      let p = 2
      if (advance_id) {
        conditions.push(`s.advance_id = $${p++}`)
        params.push(advance_id)
      }
      if (status) {
        conditions.push(`s.status = $${p++}`)
        params.push(status)
      }
      const r = await query(
        `SELECT s.*, a.advance_number
         FROM advance_settlements s
         JOIN employee_advances a ON a.id = s.advance_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.created_at DESC
         LIMIT $${p} OFFSET $${p + 1}`,
        [...params, limit, offset],
      )
      sendOk(res, r.rows)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load settlements', err)
    }
  }),
)

// ─── Self-service: my settlements ───────────────────────────────────────────
//
// No permission gate, same pattern as /mine above and expense-claims.ts's
// own /mine — resolves the caller's own employee record so there's no way
// to list someone else's settlements. Registered before the unconstrained
// GET /settlements/:id below (not UUID-regex-constrained like the advances
// one) so 'mine' doesn't get swallowed as an :id.

employeeAdvancesRouter.get('/settlements/mine', asyncHandler(async (req, res) => {
  try {
    const empRes = await query(
      `SELECT id FROM employees WHERE user_id=$1 AND company_id=$2`,
      [getAuth(req).userId, getAuth(req).companyId],
    )
    const emp = empRes.rows[0] as { id: string } | undefined
    if (!emp) {
      sendOk(res, [])
      return
    }
    const r = await query(
      `SELECT s.*, a.advance_number, COALESCE(
          json_agg(
            json_build_object(
              'id', sl.id, 'line_date', sl.line_date, 'category_name', sl.category_name,
              'description', sl.description, 'amount', sl.amount, 'currency_code', sl.currency_code
            ) ORDER BY sl.line_date
          ) FILTER (WHERE sl.id IS NOT NULL), '[]'
        ) AS lines
       FROM advance_settlements s
       JOIN employee_advances a ON a.id = s.advance_id
       LEFT JOIN advance_settlement_lines sl ON sl.settlement_id = s.id
       WHERE s.company_id=$1 AND s.employee_id=$2
       GROUP BY s.id, a.advance_number
       ORDER BY s.created_at DESC`,
      [getAuth(req).companyId, emp.id],
    )
    sendOk(res, r.rows)
  } catch (err) {
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load your settlements', err)
  }
}))

// ─── Get settlement with lines ──────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/settlements/:id',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const s = await query(
        `SELECT s.*, a.advance_number, a.currency_code AS advance_currency_code
         FROM advance_settlements s
         JOIN employee_advances a ON a.id = s.advance_id
         WHERE s.id=$1 AND s.company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!s.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Settlement not found')
        return
      }
      const lines = await query(
        `SELECT sl.*, coa.code AS account_code, coa.name AS account_name,
                p.name AS project_name, cc.name AS cost_center_name, v.name AS supplier_name
         FROM advance_settlement_lines sl
         LEFT JOIN chart_of_accounts coa ON coa.id = sl.gl_account_id
         LEFT JOIN projects p ON p.id = sl.project_id
         LEFT JOIN cost_centers cc ON cc.id = sl.cost_center_id
         LEFT JOIN vendors v ON v.id = sl.supplier_id
         WHERE sl.settlement_id=$1 ORDER BY sl.line_date, sl.id`,
        [req.params['id']],
      )
      sendOk(res, { ...s.rows[0], lines: lines.rows })
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load settlement', err)
    }
  }),
)

// ─── Create settlement from bundled PO lines (posts immediately) ───────────
//
// Reuses the exact journal-posting shape of POST /settlements/:id/approve
// below (one Dr line per settlement line tagged with its cost center/
// analytic account, one Cr line on the advance's control account for the
// total) but inlined into creation instead of a separate approve step,
// since selecting which PO lines to bundle *is* the review for this path.

async function createSettlementFromPOLines(req: Request, res: Response): Promise<void> {
  try {
    const d = settlementFromPOLinesSchema.parse(req.body)
    const settlementNumber = await nextDocumentNumber(
      getAuth(req).companyId,
      'advance_settlement',
      'SET',
    )
    const result = await withTransaction(
      { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
      async (client) => {
        const advRes = await client.query(
          `SELECT * FROM employee_advances
           WHERE id=$1 AND company_id=$2 AND status IN ('approved','partially_settled') FOR UPDATE`,
          [d.advance_id, getAuth(req).companyId],
        )
        if (!advRes.rows[0]) return { error: 'INVALID_STATUS' as const }
        const advance = advRes.rows[0] as Record<string, unknown>

        // Lock the parent PO rows up front so two concurrent bundling
        // requests touching lines from the same PO can't both pass the
        // eligibility re-check below.
        await client.query(
          `SELECT id FROM purchase_orders
           WHERE id IN (SELECT DISTINCT po_id FROM po_lines WHERE id = ANY($1::uuid[]))
           FOR UPDATE`,
          [d.po_line_ids],
        )

        // Re-fetch under lock, filtered to the same eligibility condition as
        // GET /:id/pending-po-lines — never trust the client's list.
        // project_analytic_account_id comes from the analytic_accounts JOIN
        // itself, not a straight passthrough of projects.analytic_account_id
        // — a dangling reference (row deleted after being linked) must fail
        // the PROJECT_MISSING_ANALYTIC_ACCOUNT check below, not reach the
        // journal_lines INSERT and crash on its FK constraint instead.
        const linesRes = await client.query(
          `SELECT pl.id, pl.description, pl.total_price, pl.account_id AS gl_account_id,
                  pl.cost_center_id, po.id AS po_id, po.po_number, pl.line_number, po.project_id,
                  coa.code AS account_code, coa.name AS account_name,
                  ${ACCOUNT_PROBLEM_SQL} AS account_problem, ${COST_CENTER_PROBLEM_SQL} AS cost_center_problem,
                  aa.id AS project_analytic_account_id,
                  ${PROJECT_COST_ALREADY_BOOKED_SQL} AS project_cost_booked
           FROM po_lines pl
           JOIN purchase_orders po ON po.id = pl.po_id
           ${ACCOUNTING_JOINS_SQL}
           -- same rule as the queue above: only lines whose own currency has this advance linked (migration 324), so the
           -- total below is in the advance's currency by construction and nothing is booked in the wrong one
           JOIN po_funding_advances pfa ON pfa.po_id = po.id AND pfa.company_id = po.company_id
                                       AND pfa.advance_id = $3 AND pfa.currency_code = pl.currency_code
           LEFT JOIN projects p ON p.id = po.project_id
           LEFT JOIN analytic_accounts aa ON aa.id = p.analytic_account_id
           WHERE pl.id = ANY($1::uuid[]) AND po.company_id=$2
             AND po.status = ANY($4::text[]) AND pl.advance_settlement_id IS NULL`,
          [d.po_line_ids, getAuth(req).companyId, d.advance_id, [...SETTLEABLE_PO_STATUSES]],
        )
        if (linesRes.rows.length !== d.po_line_ids.length) {
          return { error: 'INELIGIBLE_LINES' as const }
        }
        // Say so before anything is written. A header account (for example 1000 Assets) used to reach the journal insert
        // and die in the database trigger as a bare "Failed to create settlement" (playbook #91); a line with no account or
        // cost center died on a NOT NULL. Every offending line is named, so Finance fixes them in one go.
        const blocked = blockedLinesMessage(
          linesRes.rows as unknown as {
            po_number: string
            line_number: number
            description: string | null
            account_code: string | null
            account_name: string | null
            account_problem: AccountProblem
            cost_center_problem: CostCenterProblem
          }[],
        )
        if (blocked) return { error: 'LINES_NEED_ACCOUNTING' as const, detail: blocked }
        // The credit side is the advance's own account: the trigger refuses a header account there too.
        const advAcct = await client.query<{ code: string; name: string; is_postable: boolean }>(
          `SELECT code, name, is_postable FROM chart_of_accounts WHERE id = $1 AND company_id = $2`,
          [advance['advance_account_id'], getAuth(req).companyId],
        )
        const advRefusal = advanceAccountRefusal(advAcct.rows[0])
        if (advRefusal)
          return { error: 'ADVANCE_ACCOUNT_NOT_POSTABLE' as const, detail: advRefusal.message }
        for (const line of linesRes.rows as Record<string, unknown>[]) {
          // Only a line that will carry the project tag needs the project to have an analytic account.
          if (
            line['project_id'] &&
            !line['project_cost_booked'] &&
            !line['project_analytic_account_id']
          ) {
            return { error: 'PROJECT_MISSING_ANALYTIC_ACCOUNT' as const }
          }
        }

        const totalAmount = (linesRes.rows as Record<string, unknown>[]).reduce(
          (sum, l) => sum + parseFloat(String(l['total_price'])),
          0,
        )
        if (totalAmount > parseFloat(String(advance['outstanding_amount']))) {
          return { error: 'OVER_SETTLEMENT' as const }
        }

        const sRes = await client.query(
          `INSERT INTO advance_settlements
             (company_id, settlement_number, advance_id, employee_id, employee_name, settlement_date,
              description, currency_code, total_amount, notes, status, created_by, approved_by, approved_at)
           VALUES ($1,$2,$3,$4,$5,COALESCE($6,CURRENT_DATE),$7,$8,$9,$10,'approved',$11,$11,NOW()) RETURNING *`,
          [
            getAuth(req).companyId,
            settlementNumber,
            d.advance_id,
            advance['employee_id'],
            advance['employee_name'],
            d.settlement_date ?? null,
            d.description ??
              `PO line settlement (${linesRes.rows.length} item${linesRes.rows.length === 1 ? '' : 's'})`,
            advance['currency_code'],
            totalAmount,
            d.notes ?? null,
            getAuth(req).userId,
          ],
        )
        const settlement = sRes.rows[0] as Record<string, unknown>

        const jeRes = await client.query(
          `INSERT INTO journal_entries (company_id, entry_date, reference, description, status, source_type, source_id, created_by)
           VALUES ($1, CURRENT_DATE, $2, $3, 'draft', 'advance_settlement', $4, $5)
           RETURNING id`,
          [
            getAuth(req).companyId,
            settlementNumber,
            `Advance settlement: ${advance['employee_name'] as string}`,
            settlement['id'],
            getAuth(req).userId,
          ],
        )
        const jeId = firstRowOrThrow(jeRes).id as string
        const advFxRate = parseFloat(String(advance['fx_rate']))
        const insertedLines = []

        for (const line of linesRes.rows as Record<string, unknown>[]) {
          const amt = parseFloat(String(line['total_price']))
          const lr = await client.query(
            `INSERT INTO advance_settlement_lines
               (settlement_id, company_id, line_date, gl_account_id, project_id, cost_center_id,
                description, amount, currency_code, fx_rate, po_line_id)
             VALUES ($1,$2,COALESCE($3,CURRENT_DATE),$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
            [
              settlement['id'],
              getAuth(req).companyId,
              d.settlement_date ?? null,
              line['gl_account_id'],
              line['project_id'],
              line['cost_center_id'],
              line['description'],
              amt,
              advance['currency_code'],
              advFxRate,
              line['id'],
            ],
          )
          insertedLines.push(lr.rows[0])

          await client.query(
            `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, cost_center_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
             VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)`,
            [
              jeId,
              line['gl_account_id'],
              // A line whose cost is already on the project (jobsite delivery, or stock that a Store Out will charge)
              // is booked to its GL account and cost center only: the analytic tag is what copies a posted journal
              // line into project cost, and it would charge the project a second time.
              line['project_cost_booked'] ? null : (line['project_analytic_account_id'] ?? null),
              line['cost_center_id'],
              line['description'],
              amt,
              advance['currency_code'],
              advFxRate,
              amt * advFxRate,
            ],
          )
        }

        await client.query(
          `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
           VALUES ($1,$2,$3,0,$4,$5,$6,$7)`,
          [
            jeId,
            advance['advance_account_id'],
            `Settlement ${settlementNumber}`,
            totalAmount,
            advance['currency_code'],
            advFxRate,
            totalAmount * advFxRate,
          ],
        )

        await client.query(
          `UPDATE advance_settlements SET journal_entry_id=$1, updated_at=NOW() WHERE id=$2`,
          [jeId, settlement['id']],
        )

        await client.query(
          `UPDATE po_lines SET advance_settlement_id=$1 WHERE id = ANY($2::uuid[])`,
          [settlement['id'], d.po_line_ids],
        )

        const newSettled = parseFloat(String(advance['settled_amount'])) + totalAmount
        const newReturned = parseFloat(String(advance['returned_amount']))
        const advanceAmount = parseFloat(String(advance['amount']))
        const newStatus =
          newSettled + newReturned >= advanceAmount ? 'settled' : 'partially_settled'
        await client.query(
          `UPDATE employee_advances SET settled_amount=$1, status=$2, updated_at=NOW() WHERE id=$3`,
          [newSettled, newStatus, d.advance_id],
        )

        return { settlement: { ...settlement, journal_entry_id: jeId, lines: insertedLines } }
      },
    )
    if ('error' in result) {
      const messages = {
        INVALID_STATUS: 'Advance is not approved or partially settled',
        INELIGIBLE_LINES:
          'One or more selected PO lines are no longer eligible (already settled, PO not completed, not funded by this advance, or in a different currency than this advance)',
        OVER_SETTLEMENT: 'Selected total exceeds the advance’s outstanding balance',
        PROJECT_MISSING_ANALYTIC_ACCOUNT:
          'A project-tagged PO line references a project with no analytic account configured — set one before this line can settle',
        // these two carry their own sentence (they name the lines / the account)
        LINES_NEED_ACCOUNTING: 'Some selected lines cannot be settled yet',
        ADVANCE_ACCOUNT_NOT_POSTABLE: "This advance's own account cannot be posted to",
      }
      const statusCode = result.error === 'INVALID_STATUS' ? 409 : 422
      const message = 'detail' in result ? result.detail : messages[result.error]
      sendError(res, statusCode, result.error, message)
      return
    }
    const settlement = result.settlement as Record<string, unknown>
    await logAudit({
      companyId: getAuth(req).companyId,
      userId: getAuth(req).userId,
      action: 'INSERT',
      tableName: 'advance_settlements',
      recordId: settlement['id'] as string,
      newValues: {
        settlement_number: settlementNumber,
        total_amount: settlement['total_amount'],
        from_po_lines: true,
      },
    })
    sendOk(res, settlement, 201)
  } catch (err) {
    sendError(res, 500, 'INTERNAL_ERROR', 'Failed to create settlement', err)
  }
}

// ─── Create settlement (draft) ──────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/settlements',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    if (Array.isArray((req.body as Record<string, unknown> | undefined)?.['po_line_ids'])) {
      await createSettlementFromPOLines(req, res)
      return
    }
    try {
      const d = settlementSchema.parse(req.body)
      const adv = await query(
        `SELECT id, employee_id, employee_name, currency_code, fx_rate, status FROM employee_advances WHERE id=$1 AND company_id=$2`,
        [d.advance_id, getAuth(req).companyId],
      )
      if (!adv.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      const advance = adv.rows[0] as Record<string, unknown>
      if (!['approved', 'partially_settled'].includes(advance['status'] as string)) {
        sendError(res, 409, 'INVALID_STATUS', 'Advance must be approved before it can be settled')
        return
      }

      // Judge every line's account and cost center BEFORE a settlement number is taken (a refusal after it would burn one):
      // the dropdown of the form listed the whole chart, header accounts included, and approving a settlement on one died
      // in the database trigger (playbook #91). Another company's account or cost center is refused here too.
      const refusal = await manualLinesRefusal(
        (sql, params) => query(sql, params),
        getAuth(req).companyId,
        d.lines,
      )
      if (refusal) {
        sendError(res, refusal.status, refusal.code, refusal.message)
        return
      }

      const totalAmount = d.lines.reduce((sum, l) => sum + l.amount, 0)
      const settlementNumber = await nextDocumentNumber(
        getAuth(req).companyId,
        'advance_settlement',
        'SET',
      )

      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const sRes = await client.query(
            `INSERT INTO advance_settlements
               (company_id, settlement_number, advance_id, employee_id, employee_name, settlement_date,
                description, currency_code, total_amount, notes, created_by)
             VALUES ($1,$2,$3,$4,$5,COALESCE($6,CURRENT_DATE),$7,$8,$9,$10,$11) RETURNING *`,
            [
              getAuth(req).companyId,
              settlementNumber,
              d.advance_id,
              advance['employee_id'],
              advance['employee_name'],
              d.settlement_date ?? null,
              d.description ?? null,
              advance['currency_code'],
              totalAmount,
              d.notes ?? null,
              getAuth(req).userId,
            ],
          )
          const settlement = firstRowOrThrow(sRes)
          const lines = []
          for (const line of d.lines) {
            const lr = await client.query(
              `INSERT INTO advance_settlement_lines
                 (settlement_id, company_id, line_date, gl_account_id, category_id, category_name,
                  project_id, cost_center_id, supplier_id, description, amount, currency_code, fx_rate,
                  receipt_url, notes)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
              [
                settlement.id,
                getAuth(req).companyId,
                line.line_date,
                line.gl_account_id,
                line.category_id ?? null,
                line.category_name ?? null,
                line.project_id ?? null,
                line.cost_center_id,
                line.supplier_id ?? null,
                line.description,
                line.amount,
                advance['currency_code'],
                advance['fx_rate'],
                line.receipt_url ?? null,
                line.notes ?? null,
              ],
            )
            lines.push(lr.rows[0])
          }
          return { ...settlement, lines }
        },
      )
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'INSERT',
        tableName: 'advance_settlements',
        recordId: result.id as string,
        newValues: { settlement_number: settlementNumber, total_amount: totalAmount },
      })
      sendOk(res, result, 201)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to create settlement', err)
    }
  }),
)

// ─── Self-service settlement ────────────────────────────────────────────────
//
// Mirrors expense-claims.ts's own /request-self: the caller's own employee
// record is resolved from the auth token, no finance.advances.* permission
// required, and the advance being settled must belong to that same
// employee — never a client-suppliable "settle whoever's advance". Unlike
// the admin-facing POST /settlements above (a raw gl_account_id +
// cost_center_id per line, meant for someone who already knows the chart of
// accounts), each line here only takes a category — resolved to a GL
// account the same way expense_claims resolves one, reusing the same
// expense_categories table so "Fuel & Gas" means the same account whether
// it was paid from an advance or out of pocket. project_id/cost_center_id
// aren't client input at all — both are inherited from the advance itself
// (set once, when it was requested), not re-picked per line. An advance
// issued with no cost_center_id can't be self-settled (cost_center_id is
// NOT NULL on advance_settlement_lines) — those still go through the admin
// form, which lets Finance supply one. Each line's project_id defaults to
// the advance's own (falls back silently, not client-required) but can be
// overridden per line — the same advance commonly covers spend across more
// than one project over its life (e.g. fuel for several job sites), and
// POST /settlements/:id/approve (unchanged) already resolves each LINE's
// own project_id to its own analytic account, not just the settlement as a
// whole, so this needs no other change to post correctly per project.

const selfSettlementLineSchema = z.object({
  line_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category_id: z.string().uuid(),
  description: z.string().min(1),
  amount: z.coerce.number().positive(),
  project_id: z.string().uuid().optional(),
})

const selfSettlementSchema = z.object({
  advance_id: z.string().uuid(),
  settlement_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  description: z.string().optional(),
  notes: z.string().optional(),
  lines: z.array(selfSettlementLineSchema).min(1),
})

async function resolveSettlementLineGlAccount(
  client: PoolClient,
  companyId: string,
  categoryId: string,
): Promise<{ accountId: string; categoryName: string }> {
  const res = await client.query(
    `SELECT gl_account_id, name FROM expense_categories WHERE id=$1 AND company_id=$2`,
    [categoryId, companyId],
  )
  const cat = res.rows[0] as { gl_account_id: string | null; name: string } | undefined
  if (!cat) throw new AdvanceConfigError('Selected expense category not found')
  if (!cat.gl_account_id) {
    throw new AdvanceConfigError(
      `Category "${cat.name}" has no GL account configured — set one in Finance → Expense Categories`,
    )
  }
  return { accountId: cat.gl_account_id, categoryName: cat.name }
}

employeeAdvancesRouter.post(
  '/settlements/request-self',
  asyncHandler(async (req, res) => {
    try {
      const d = selfSettlementSchema.parse(req.body)
      const settlementNumber = await nextDocumentNumber(
        getAuth(req).companyId,
        'advance_settlement',
        'SET',
      )
      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const empRes = await client.query(
            `SELECT id FROM employees WHERE user_id=$1 AND company_id=$2`,
            [getAuth(req).userId, getAuth(req).companyId],
          )
          const emp = empRes.rows[0] as { id: string } | undefined
          if (!emp) return { error: 'NO_EMPLOYEE_LINK' as const }

          const advRes = await client.query(
            `SELECT id, employee_id, employee_name, project_id, cost_center_id, currency_code, fx_rate,
                    status, outstanding_amount
             FROM employee_advances WHERE id=$1 AND company_id=$2 FOR UPDATE`,
            [d.advance_id, getAuth(req).companyId],
          )
          const advance = advRes.rows[0] as Record<string, unknown> | undefined
          if (!advance || advance['employee_id'] !== emp.id) {
            return { error: 'ADVANCE_NOT_FOUND' as const }
          }
          if (!['approved', 'partially_settled'].includes(advance['status'] as string)) {
            return { error: 'INVALID_STATUS' as const }
          }
          if (!advance['cost_center_id']) {
            return { error: 'NO_COST_CENTER' as const }
          }
          const totalAmount = d.lines.reduce((sum, l) => sum + l.amount, 0)
          if (totalAmount > parseFloat(String(advance['outstanding_amount'])) + 0.0001) {
            return { error: 'EXCEEDS_OUTSTANDING' as const }
          }

          const sRes = await client.query(
            `INSERT INTO advance_settlements
               (company_id, settlement_number, advance_id, employee_id, employee_name, settlement_date,
                description, currency_code, total_amount, notes, status, submitted_at, created_by)
             VALUES ($1,$2,$3,$4,$5,COALESCE($6,CURRENT_DATE),$7,$8,$9,$10,'submitted',NOW(),$11) RETURNING *`,
            [
              getAuth(req).companyId,
              settlementNumber,
              d.advance_id,
              advance['employee_id'],
              advance['employee_name'],
              d.settlement_date ?? null,
              d.description ?? null,
              advance['currency_code'],
              totalAmount,
              d.notes ?? null,
              getAuth(req).userId,
            ],
          )
          const settlement = firstRowOrThrow(sRes)
          const lines = []
          for (const line of d.lines) {
            const { accountId, categoryName } = await resolveSettlementLineGlAccount(
              client,
              getAuth(req).companyId,
              line.category_id,
            )
            let lineProjectId = advance['project_id'] as string | null
            if (line.project_id) {
              const projRes = await client.query(
                `SELECT 1 FROM projects WHERE id=$1 AND company_id=$2`,
                [line.project_id, getAuth(req).companyId],
              )
              if (!projRes.rows[0]) throw new AdvanceConfigError('Selected project not found')
              lineProjectId = line.project_id
            }
            const lr = await client.query(
              `INSERT INTO advance_settlement_lines
                 (settlement_id, company_id, line_date, gl_account_id, category_id, category_name,
                  project_id, cost_center_id, description, amount, currency_code, fx_rate)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
              [
                settlement.id,
                getAuth(req).companyId,
                line.line_date,
                accountId,
                line.category_id,
                categoryName,
                lineProjectId,
                advance['cost_center_id'],
                line.description,
                line.amount,
                advance['currency_code'],
                advance['fx_rate'],
              ],
            )
            lines.push(lr.rows[0])
          }
          return { settlement: { ...settlement, lines } }
        },
      )
      if ('error' in result) {
        if (result.error === 'NO_EMPLOYEE_LINK') {
          sendError(res, 403, 'NO_EMPLOYEE_LINK', 'No employee record linked to your account')
          return
        }
        if (result.error === 'ADVANCE_NOT_FOUND') {
          sendError(res, 404, 'NOT_FOUND', 'Advance not found')
          return
        }
        if (result.error === 'INVALID_STATUS') {
          sendError(res, 409, 'INVALID_STATUS', 'Advance must be approved before it can be settled')
          return
        }
        if (result.error === 'NO_COST_CENTER') {
          sendError(
            res,
            422,
            'NO_COST_CENTER',
            'This advance has no cost center set — ask Finance to settle it from the Employee Advances screen',
          )
          return
        }
        sendError(res, 422, 'EXCEEDS_OUTSTANDING', "Total exceeds the advance's outstanding amount")
        return
      }
      const settlement = result.settlement as Record<string, unknown>
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'INSERT',
        tableName: 'advance_settlements',
        recordId: settlement['id'] as string,
        newValues: {
          settlement_number: settlement['settlement_number'],
          total_amount: settlement['total_amount'],
          self_service: true,
        },
      })
      sendOk(res, settlement, 201)
    } catch (err) {
      if (err instanceof AdvanceConfigError) {
        sendError(res, 422, 'ADVANCE_CONFIG_MISSING', err.message)
        return
      }
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to submit settlement', err)
    }
  }),
)

// ─── Update settlement (draft only) ─────────────────────────────────────────

employeeAdvancesRouter.put(
  '/settlements/:id',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const existing = await query(
        `SELECT s.status, a.currency_code AS advance_currency_code, a.fx_rate AS advance_fx_rate
         FROM advance_settlements s JOIN employee_advances a ON a.id = s.advance_id
         WHERE s.id=$1 AND s.company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!existing.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Settlement not found')
        return
      }
      if (existing.rows[0]['status'] !== 'draft') {
        sendError(res, 409, 'INVALID_STATUS', 'Only draft settlements can be edited')
        return
      }
      const advanceCurrency = existing.rows[0]['advance_currency_code']
      const advanceFxRate = existing.rows[0]['advance_fx_rate']

      const d = settlementSchema.parse(req.body)
      const totalAmount = d.lines.reduce((sum, l) => sum + l.amount, 0)

      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const sRes = await client.query(
            `UPDATE advance_settlements SET
               settlement_date=COALESCE($1, settlement_date), description=$2, total_amount=$3, notes=$4, updated_at=NOW()
             WHERE id=$5 RETURNING *`,
            [
              d.settlement_date ?? null,
              d.description ?? null,
              totalAmount,
              d.notes ?? null,
              req.params['id'],
            ],
          )
          await client.query(`DELETE FROM advance_settlement_lines WHERE settlement_id=$1`, [
            req.params['id'],
          ])
          const lines = []
          for (const line of d.lines) {
            const lr = await client.query(
              `INSERT INTO advance_settlement_lines
                 (settlement_id, company_id, line_date, gl_account_id, category_id, category_name,
                  project_id, cost_center_id, supplier_id, description, amount, currency_code, fx_rate,
                  receipt_url, notes)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
              [
                req.params['id'],
                getAuth(req).companyId,
                line.line_date,
                line.gl_account_id,
                line.category_id ?? null,
                line.category_name ?? null,
                line.project_id ?? null,
                line.cost_center_id,
                line.supplier_id ?? null,
                line.description,
                line.amount,
                advanceCurrency,
                advanceFxRate,
                line.receipt_url ?? null,
                line.notes ?? null,
              ],
            )
            lines.push(lr.rows[0])
          }
          return { ...sRes.rows[0], lines }
        },
      )
      sendOk(res, result)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to update settlement', err)
    }
  }),
)

// ─── Submit settlement ───────────────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/settlements/:id/submit',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const existing = await query(
        `SELECT s.total_amount, a.outstanding_amount
         FROM advance_settlements s JOIN employee_advances a ON a.id = s.advance_id
         WHERE s.id=$1 AND s.company_id=$2 AND s.status='draft'`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!existing.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Settlement is not in draft status')
        return
      }
      // Advisory check — the authoritative, race-safe check happens again
      // under a row lock at approval time.
      if (
        parseFloat(existing.rows[0]['total_amount']) >
        parseFloat(existing.rows[0]['outstanding_amount'])
      ) {
        sendError(
          res,
          422,
          'OVER_SETTLEMENT',
          'Settlement total exceeds the advance’s outstanding balance',
        )
        return
      }
      const r = await query(
        `UPDATE advance_settlements SET status='submitted', submitted_at=NOW(), updated_at=NOW()
         WHERE id=$1 AND company_id=$2 AND status='draft' RETURNING *`,
        [req.params['id'], getAuth(req).companyId],
      )
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to submit settlement', err)
    }
  }),
)

// ─── Approve settlement (posts journal, reduces outstanding) ───────────────
//
// Locks the parent advance for the duration of the transaction so two
// settlements submitted near-simultaneously against the same advance can't
// both pass the outstanding-balance check before either commits.

employeeAdvancesRouter.post(
  '/settlements/:id/approve',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    try {
      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const sRes = await client.query(
            `SELECT s.*, a.advance_account_id, a.currency_code AS advance_currency_code,
                    a.fx_rate AS advance_fx_rate, a.amount AS advance_amount,
                    a.settled_amount, a.returned_amount, a.outstanding_amount, a.id AS adv_id
             FROM advance_settlements s
             JOIN employee_advances a ON a.id = s.advance_id
             WHERE s.id=$1 AND s.company_id=$2 AND s.status='submitted' AND a.status IN ('approved','partially_settled')
             FOR UPDATE OF a`,
            [req.params['id'], getAuth(req).companyId],
          )
          if (!sRes.rows[0]) return { error: 'INVALID_STATUS' as const }
          const s = sRes.rows[0] as Record<string, unknown>

          if (parseFloat(String(s['total_amount'])) > parseFloat(String(s['outstanding_amount']))) {
            return { error: 'OVER_SETTLEMENT' as const }
          }

          // project_analytic_account_id comes from the analytic_accounts JOIN
          // itself, not a straight passthrough of projects.analytic_account_id
          // — a dangling reference (row deleted after being linked) must fail
          // the PROJECT_MISSING_ANALYTIC_ACCOUNT check below, not reach the
          // journal_lines INSERT and crash on its FK constraint instead.
          const lines = await client.query(
            `SELECT sl.*, aa.id AS project_analytic_account_id
             FROM advance_settlement_lines sl
             LEFT JOIN projects p ON p.id = sl.project_id
             LEFT JOIN analytic_accounts aa ON aa.id = p.analytic_account_id
             WHERE sl.settlement_id=$1`,
            [req.params['id']],
          )
          for (const line of lines.rows as Record<string, unknown>[]) {
            if (line['project_id'] && !line['project_analytic_account_id']) {
              return { error: 'PROJECT_MISSING_ANALYTIC_ACCOUNT' as const, lineId: line['id'] }
            }
          }

          // The database refuses to post to a header account (migration 237). Say which line and why, instead of the bare
          // 500 an approval on a header account used to end in (playbook #91). Only what the database would refuse is judged
          // here: a draft made before these rules existed may hold an account that has been deactivated since.
          const run: RunSql = (sql, params) => client.query(sql, params)
          const linesRefusal = await postedLinesRefusal(
            run,
            getAuth(req).companyId,
            lines.rows as unknown as SettlementLineInput[],
          )
          if (linesRefusal) return { refusal: linesRefusal }
          const advAcct = await client.query<{ code: string; name: string; is_postable: boolean }>(
            `SELECT code, name, is_postable FROM chart_of_accounts WHERE id = $1 AND company_id = $2`,
            [s['advance_account_id'], getAuth(req).companyId],
          )
          const advanceRefusal = advanceAccountRefusal(advAcct.rows[0])
          if (advanceRefusal) return { refusal: advanceRefusal }

          const jeRes = await client.query(
            `INSERT INTO journal_entries (company_id, entry_date, reference, description, status, source_type, source_id, created_by)
             VALUES ($1, CURRENT_DATE, $2, $3, 'draft', 'advance_settlement', $4, $5)
             RETURNING id`,
            [
              getAuth(req).companyId,
              s['settlement_number'],
              `Advance settlement: ${s['employee_name'] as string}`,
              s['id'],
              getAuth(req).userId,
            ],
          )
          const jeId = firstRowOrThrow(jeRes).id as string

          for (const line of lines.rows as Record<string, unknown>[]) {
            const amt = parseFloat(String(line['amount']))
            const fxRate = parseFloat(String(line['fx_rate']))
            await client.query(
              `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, cost_center_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
               VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9)`,
              [
                jeId,
                line['gl_account_id'],
                line['project_analytic_account_id'] ?? null,
                line['cost_center_id'],
                line['description'],
                amt,
                line['currency_code'],
                fxRate,
                amt * fxRate,
              ],
            )
          }

          const totalAmount = parseFloat(String(s['total_amount']))
          const advFxRate = parseFloat(String(s['advance_fx_rate']))
          await client.query(
            `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
             VALUES ($1,$2,$3,0,$4,$5,$6,$7)`,
            [
              jeId,
              s['advance_account_id'],
              `Settlement ${s['settlement_number'] as string}`,
              totalAmount,
              s['advance_currency_code'],
              advFxRate,
              totalAmount * advFxRate,
            ],
          )

          const updatedSettlement = await client.query(
            `UPDATE advance_settlements SET status='approved', approved_by=$1, approved_at=NOW(), journal_entry_id=$2, updated_at=NOW()
             WHERE id=$3 RETURNING *`,
            [getAuth(req).userId, jeId, req.params['id']],
          )

          const newSettled = parseFloat(String(s['settled_amount'])) + totalAmount
          const newReturned = parseFloat(String(s['returned_amount']))
          const advanceAmount = parseFloat(String(s['advance_amount']))
          const newStatus =
            newSettled + newReturned >= advanceAmount ? 'settled' : 'partially_settled'
          await client.query(
            `UPDATE employee_advances SET settled_amount=$1, status=$2, updated_at=NOW() WHERE id=$3`,
            [newSettled, newStatus, s['adv_id']],
          )

          return { settlement: updatedSettlement.rows[0] }
        },
      )
      if ('refusal' in result) {
        sendError(res, result.refusal.status, result.refusal.code, result.refusal.message)
        return
      }
      if ('error' in result) {
        const messages = {
          INVALID_STATUS: 'Settlement is not in submitted status',
          OVER_SETTLEMENT: 'Settlement total exceeds the advance’s outstanding balance',
          PROJECT_MISSING_ANALYTIC_ACCOUNT:
            'A project-tagged line references a project with no analytic account configured — set one before this line can post',
        }
        const statusCode = result.error === 'INVALID_STATUS' ? 409 : 422
        sendError(res, statusCode, result.error, messages[result.error])
        return
      }
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'UPDATE',
        tableName: 'advance_settlements',
        recordId: req.params['id'],
        newValues: { status: 'approved' },
      })
      sendOk(res, result.settlement)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to approve settlement', err)
    }
  }),
)

// ─── Reject settlement ───────────────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/settlements/:id/reject',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(1) })
    try {
      const { reason } = schema.parse(req.body)
      const r = await query(
        `UPDATE advance_settlements SET status='rejected', rejected_by=$1, rejected_at=NOW(), rejection_reason=$2, updated_at=NOW()
         WHERE id=$3 AND company_id=$4 AND status='submitted' RETURNING *`,
        [getAuth(req).userId, reason, req.params['id'], getAuth(req).companyId],
      )
      if (!r.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Settlement is not in submitted status')
        return
      }
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to reject settlement', err)
    }
  }),
)

// ═════════════════════════════════════════════════════════════════════════
// Returns
// ═════════════════════════════════════════════════════════════════════════
//
// Simpler lifecycle than settlements: draft -> approved (posts journal) or
// cancelled, no intermediate 'submitted' state — advance_returns.status's
// CHECK constraint only allows those three values. A return has no line
// items either: it's a single amount going back to a single cash account.

const returnSchema = z.object({
  advance_id: z.string().uuid(),
  return_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  amount: z.coerce.number().positive(),
  cash_account_id: z.string().uuid().optional(),
  description: z.string().optional(),
})

// ─── List returns ────────────────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/returns',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      advance_id: z.string().uuid().optional(),
      status: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    })
    try {
      const { advance_id, status, limit, offset } = schema.parse(req.query)
      const conditions: string[] = ['r.company_id = $1']
      const params: unknown[] = [getAuth(req).companyId]
      let p = 2
      if (advance_id) {
        conditions.push(`r.advance_id = $${p++}`)
        params.push(advance_id)
      }
      if (status) {
        conditions.push(`r.status = $${p++}`)
        params.push(status)
      }
      const r = await query(
        `SELECT r.*, a.advance_number, a.employee_name
         FROM advance_returns r
         JOIN employee_advances a ON a.id = r.advance_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY r.created_at DESC
         LIMIT $${p} OFFSET $${p + 1}`,
        [...params, limit, offset],
      )
      sendOk(res, r.rows)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load returns', err)
    }
  }),
)

// ─── Get return ──────────────────────────────────────────────────────────

employeeAdvancesRouter.get(
  '/returns/:id',
  requirePermission('finance.advances.view', 'view'),
  asyncHandler(async (req, res) => {
    try {
      const r = await query(
        `SELECT r.*, a.advance_number, a.employee_name
         FROM advance_returns r
         JOIN employee_advances a ON a.id = r.advance_id
         WHERE r.id=$1 AND r.company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!r.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Return not found')
        return
      }
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to load return', err)
    }
  }),
)

// ─── Create return (draft) ──────────────────────────────────────────────

employeeAdvancesRouter.post(
  '/returns',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const d = returnSchema.parse(req.body)
      const adv = await query(
        `SELECT id, cash_account_id, status, outstanding_amount FROM employee_advances WHERE id=$1 AND company_id=$2`,
        [d.advance_id, getAuth(req).companyId],
      )
      if (!adv.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Advance not found')
        return
      }
      const advance = adv.rows[0] as Record<string, unknown>
      if (!['approved', 'partially_settled'].includes(advance['status'] as string)) {
        sendError(
          res,
          409,
          'INVALID_STATUS',
          'Advance must be approved before it can be returned against',
        )
        return
      }
      // Advisory check — the authoritative, race-safe check happens again
      // under a row lock at approval time.
      if (d.amount > parseFloat(String(advance['outstanding_amount']))) {
        sendError(
          res,
          422,
          'OVER_RETURN',
          'Return amount exceeds the advance’s outstanding balance',
        )
        return
      }

      const returnNumber = await nextDocumentNumber(getAuth(req).companyId, 'advance_return', 'RET')
      const r = await query(
        `INSERT INTO advance_returns
           (company_id, return_number, advance_id, return_date, amount, cash_account_id, description, created_by)
         VALUES ($1,$2,$3,COALESCE($4,CURRENT_DATE),$5,$6,$7,$8) RETURNING *`,
        [
          getAuth(req).companyId,
          returnNumber,
          d.advance_id,
          d.return_date ?? null,
          d.amount,
          d.cash_account_id ?? advance['cash_account_id'],
          d.description ?? null,
          getAuth(req).userId,
        ],
      )
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'INSERT',
        tableName: 'advance_returns',
        recordId: firstRowOrThrow(r)['id'] as string,
        newValues: { return_number: returnNumber, amount: d.amount },
      })
      sendOk(res, r.rows[0], 201)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to create return', err)
    }
  }),
)

// ─── Update return (draft only) ─────────────────────────────────────────

employeeAdvancesRouter.put(
  '/returns/:id',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const existing = await query(
        `SELECT r.status, a.cash_account_id AS advance_cash_account_id, a.outstanding_amount
         FROM advance_returns r JOIN employee_advances a ON a.id = r.advance_id
         WHERE r.id=$1 AND r.company_id=$2`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!existing.rows[0]) {
        sendError(res, 404, 'NOT_FOUND', 'Return not found')
        return
      }
      if (existing.rows[0]['status'] !== 'draft') {
        sendError(res, 409, 'INVALID_STATUS', 'Only draft returns can be edited')
        return
      }
      const d = returnSchema.parse(req.body)
      if (d.amount > parseFloat(existing.rows[0]['outstanding_amount'])) {
        sendError(
          res,
          422,
          'OVER_RETURN',
          'Return amount exceeds the advance’s outstanding balance',
        )
        return
      }
      const r = await query(
        `UPDATE advance_returns SET
           return_date=COALESCE($1, return_date), amount=$2, cash_account_id=$3, description=$4, updated_at=NOW()
         WHERE id=$5 RETURNING *`,
        [
          d.return_date ?? null,
          d.amount,
          d.cash_account_id ?? existing.rows[0]['advance_cash_account_id'],
          d.description ?? null,
          req.params['id'],
        ],
      )
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to update return', err)
    }
  }),
)

// ─── Approve return (posts journal, reduces outstanding) ───────────────────

employeeAdvancesRouter.post(
  '/returns/:id/approve',
  requirePermission('finance.advances.approve', 'approve'),
  asyncHandler(async (req, res) => {
    try {
      const result = await withTransaction(
        { companyId: getAuth(req).companyId, userId: getAuth(req).userId, role: getAuth(req).role },
        async (client) => {
          const rRes = await client.query(
            `SELECT ret.*, a.advance_account_id, a.currency_code AS advance_currency_code,
                    a.fx_rate AS advance_fx_rate, a.amount AS advance_amount,
                    a.settled_amount, a.returned_amount, a.outstanding_amount, a.id AS adv_id
             FROM advance_returns ret
             JOIN employee_advances a ON a.id = ret.advance_id
             WHERE ret.id=$1 AND ret.company_id=$2 AND ret.status='draft' AND a.status IN ('approved','partially_settled')
             FOR UPDATE OF a`,
            [req.params['id'], getAuth(req).companyId],
          )
          if (!rRes.rows[0]) return { error: 'INVALID_STATUS' as const }
          const ret = rRes.rows[0] as Record<string, unknown>

          const amt = parseFloat(String(ret['amount']))
          if (amt > parseFloat(String(ret['outstanding_amount']))) {
            return { error: 'OVER_RETURN' as const }
          }

          const jeRes = await client.query(
            `INSERT INTO journal_entries (company_id, entry_date, reference, description, status, source_type, source_id, created_by)
             VALUES ($1, CURRENT_DATE, $2, $3, 'draft', 'advance_return', $4, $5)
             RETURNING id`,
            [
              getAuth(req).companyId,
              ret['return_number'],
              `Advance return: ${ret['return_number'] as string}`,
              ret['id'],
              getAuth(req).userId,
            ],
          )
          const jeId = firstRowOrThrow(jeRes).id as string
          const fxRate = parseFloat(String(ret['advance_fx_rate']))
          const amountCompanyCurrency = amt * fxRate

          await client.query(
            `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
             VALUES ($1,$2,$3,$4,0,$5,$6,$7)`,
            [
              jeId,
              ret['cash_account_id'],
              `Return ${ret['return_number'] as string}`,
              amt,
              ret['advance_currency_code'],
              fxRate,
              amountCompanyCurrency,
            ],
          )
          await client.query(
            `INSERT INTO journal_lines (journal_entry_id, account_id, description, debit, credit, currency_code, fx_rate, amount_company_currency)
             VALUES ($1,$2,$3,0,$4,$5,$6,$7)`,
            [
              jeId,
              ret['advance_account_id'],
              `Return ${ret['return_number'] as string}`,
              amt,
              ret['advance_currency_code'],
              fxRate,
              amountCompanyCurrency,
            ],
          )

          const updatedReturn = await client.query(
            `UPDATE advance_returns SET status='approved', approved_by=$1, approved_at=NOW(), journal_entry_id=$2, updated_at=NOW()
             WHERE id=$3 RETURNING *`,
            [getAuth(req).userId, jeId, req.params['id']],
          )

          const newReturned = parseFloat(String(ret['returned_amount'])) + amt
          const newSettled = parseFloat(String(ret['settled_amount']))
          const advanceAmount = parseFloat(String(ret['advance_amount']))
          const newStatus =
            newSettled + newReturned >= advanceAmount ? 'settled' : 'partially_settled'
          await client.query(
            `UPDATE employee_advances SET returned_amount=$1, status=$2, updated_at=NOW() WHERE id=$3`,
            [newReturned, newStatus, ret['adv_id']],
          )

          return { ret: updatedReturn.rows[0] }
        },
      )
      if ('error' in result) {
        const messages = {
          INVALID_STATUS: 'Return is not in draft status',
          OVER_RETURN: 'Return amount exceeds the advance’s outstanding balance',
        }
        sendError(
          res,
          result.error === 'INVALID_STATUS' ? 409 : 422,
          result.error,
          messages[result.error],
        )
        return
      }
      await logAudit({
        companyId: getAuth(req).companyId,
        userId: getAuth(req).userId,
        action: 'UPDATE',
        tableName: 'advance_returns',
        recordId: req.params['id'],
        newValues: { status: 'approved' },
      })
      sendOk(res, result.ret)
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to approve return', err)
    }
  }),
)

// ─── Cancel return (draft only) ─────────────────────────────────────────

employeeAdvancesRouter.post(
  '/returns/:id/cancel',
  requirePermission('finance.advances.edit', 'edit'),
  asyncHandler(async (req, res) => {
    try {
      const r = await query(
        `UPDATE advance_returns SET status='cancelled', updated_at=NOW()
         WHERE id=$1 AND company_id=$2 AND status='draft' RETURNING *`,
        [req.params['id'], getAuth(req).companyId],
      )
      if (!r.rows[0]) {
        sendError(res, 409, 'INVALID_STATUS', 'Return is not in draft status')
        return
      }
      sendOk(res, r.rows[0])
    } catch (err) {
      sendError(res, 500, 'INTERNAL_ERROR', 'Failed to cancel return', err)
    }
  }),
)
