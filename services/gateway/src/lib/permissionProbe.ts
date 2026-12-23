// Records every permission refusal a signed-in user gets from the GraphQL API, and signs out and locks a user who is plainly
// probing for gates to get through.
//
// Why here: a refused action is a plain thrown error in a resolver and GraphQL answers HTTP 200, so nothing
// outside the gateway (nginx, Sentinel) can see it. The ERP's own audit log is where the record belongs. Sentinel reads it and
// raises the alert; the lockout is done HERE, in the process that sees the refusal, so Sentinel needs no write access to the ERP.
//
// What counts as probing is the number of DIFFERENT operations refused within ten minutes. A page that polls something its user may
// not read repeats ONE operation; a person trying every gate in turn hits many. Repeating a single operation many hundreds of
// times (trying other people's record ids) is caught by a much higher total.
import type { ApolloServerPlugin } from '@apollo/server'
import { logAudit } from '@fnc-erp/audit'
import { getSystemConfig, query } from '@fnc-erp/db'

/**
 * The wordings the gateway uses when it refuses a signed-in user. Built from the real source (see the guard test, which fails when
 * a new access-related wording appears that neither this pattern nor the reviewed list of non-refusals knows).
 * NOT a refusal: a bare 'Unauthorized' (not signed in: a signed-in user cannot cause it) and business rules ('Cannot delete PO in
 * status ...', "Action 'x' not allowed from 'y'").
 */
export const DENIAL_PATTERN =
  /^(requires ('|access|admin)|not authorized|forbidden|only (a|an|the) |finance approval permission required|you do not have access)|not accessible to you|access denied|not found or unauthorized/i

export function isPermissionDenial(message: string): boolean {
  return DENIAL_PATTERN.test(message.trim())
}

export const PROBE_WINDOW_MS = 10 * 60_000
/** Different refused operations in the window that sign the person out and lock the account. */
export const PROBE_LOCK_DISTINCT = 15
/** The same operation refused this often in the window (other people's record ids, say) does the same. Polling cannot reach it. */
export const PROBE_LOCK_TOTAL = 300
export const PROBE_LOCK_HOURS = 24
/** Past this many refusals in the window they are still counted, but no more rows are written. */
const LOG_CAP_PER_WINDOW = 500
const KILL_SWITCH_KEY = 'security.permission_probe_lockout'
const ADMIN_ROLES = new Set(['system_admin', 'company_admin', 'module_admin'])

interface Hit {
  at: number
  op: string
}
export interface Tally {
  total: number
  distinct: number
  operations: string[]
}

/** Refusals per user over a sliding window, held in this process only (the gateway is one process). */
export class DenialTracker {
  private readonly hits = new Map<string, Hit[]>()
  constructor(private readonly windowMs = PROBE_WINDOW_MS) {}

  record(userId: string, op: string, at: number): Tally {
    const fresh = (this.hits.get(userId) ?? []).filter((h) => at - h.at < this.windowMs)
    fresh.push({ at, op })
    this.hits.set(userId, fresh)
    if (this.hits.size > 5000) this.prune(at)
    return this.tally(fresh)
  }

  clear(userId: string): void {
    this.hits.delete(userId)
  }

  private tally(hits: Hit[]): Tally {
    const ops = [...new Set(hits.map((h) => h.op))]
    return { total: hits.length, distinct: ops.length, operations: ops }
  }

  private prune(at: number): void {
    for (const [id, hs] of this.hits) {
      const fresh = hs.filter((h) => at - h.at < this.windowMs)
      if (fresh.length === 0) this.hits.delete(id)
      else this.hits.set(id, fresh)
    }
  }
}

interface AuthLike {
  userId?: string
  companyId?: string
  role?: string
  ipAddress?: string
  userAgent?: string
  impersonatedBy?: string
}

export interface ProbeDeps {
  now?: () => number
  tracker?: DenialTracker
  audit?: typeof logAudit
  /** Revokes the user's sessions and blocks sign-in for the given hours. */
  lockOut?: (userId: string, hours: number) => Promise<void>
  /** False when an administrator has switched the lockout off (system_config `security.permission_probe_lockout` = 'off'). */
  lockoutEnabled?: () => Promise<boolean>
}

async function defaultLockOut(userId: string, hours: number): Promise<void> {
  // Block sign-in first, so the person cannot slip back in between the two statements. A longer lock already there is kept.
  await query(
    `UPDATE users SET locked_until = GREATEST(COALESCE(locked_until, NOW()), NOW() + make_interval(hours => $2::int)), updated_at = NOW() WHERE id = $1`,
    [userId, hours],
  )
  await query('DELETE FROM sessions WHERE user_id = $1', [userId])
}

async function defaultLockoutEnabled(): Promise<boolean> {
  return ((await getSystemConfig(KILL_SWITCH_KEY)) ?? '').trim().toLowerCase() !== 'off'
}

/**
 * The name of the field behind a response key. A client may alias one field many ways (`a: x, b: x`); counting the aliases would make
 * one operation look like many, so the key is turned back into the field it asks for.
 */
function realFieldName(operation: unknown, key: string): string {
  const selections =
    (operation as { selectionSet?: { selections?: unknown[] } } | undefined)?.selectionSet
      ?.selections ?? []
  for (const sel of selections as {
    kind?: string
    name?: { value: string }
    alias?: { value: string }
  }[])
    if (sel.kind === 'Field' && sel.name && (sel.alias?.value ?? sel.name.value) === key)
      return sel.name.value
  return key
}

export function permissionProbePlugin(deps: ProbeDeps = {}): ApolloServerPlugin {
  const now = deps.now ?? Date.now
  const tracker = deps.tracker ?? new DenialTracker()
  const audit = deps.audit ?? logAudit
  const lockOut = deps.lockOut ?? defaultLockOut
  const lockoutEnabled = deps.lockoutEnabled ?? defaultLockoutEnabled
  const locking = new Set<string>()

  async function handle(
    auth: AuthLike,
    userId: string,
    op: string,
    message: string,
  ): Promise<void> {
    const tally = tracker.record(userId, op, now())
    if (tally.total <= LOG_CAP_PER_WINDOW)
      await audit({
        userId,
        companyId: auth.companyId,
        action: 'PERMISSION_DENIED',
        tableName: op.slice(0, 100),
        newValues: {
          message: message.slice(0, 200),
          ...(auth.impersonatedBy ? { impersonatedBy: auth.impersonatedBy } : {}),
        },
        ipAddress: auth.ipAddress,
        userAgent: auth.userAgent,
      })

    const probing = tally.distinct >= PROBE_LOCK_DISTINCT || tally.total >= PROBE_LOCK_TOTAL
    if (!probing || locking.has(userId)) return
    // Never lock an administrator out of the system, nor the person an administrator is acting as: both are still logged and alerted.
    if (ADMIN_ROLES.has(auth.role ?? '') || auth.impersonatedBy) return
    locking.add(userId)
    try {
      if (!(await lockoutEnabled())) return
      tracker.clear(userId)
      await lockOut(userId, PROBE_LOCK_HOURS)
      await audit({
        userId,
        companyId: auth.companyId,
        action: 'PERMISSION_PROBE_LOCKOUT',
        tableName: 'users',
        recordId: userId,
        newValues: {
          denials: tally.total,
          distinctOperations: tally.distinct,
          operations: tally.operations.slice(0, 20),
          windowMinutes: PROBE_WINDOW_MS / 60_000,
          lockedHours: PROBE_LOCK_HOURS,
        },
        ipAddress: auth.ipAddress,
        userAgent: auth.userAgent,
      })
    } finally {
      locking.delete(userId)
    }
  }

  return {
    requestDidStart() {
      return Promise.resolve({
        async didEncounterErrors(rc) {
          const auth = (rc.contextValue as { auth?: AuthLike } | undefined)?.auth
          const userId = auth?.userId
          if (!auth || !userId) return // not signed in: nothing to attribute
          for (const err of rc.errors) {
            if (!isPermissionDenial(err.message)) continue
            const field = realFieldName(
              rc.operation,
              String(err.path?.[0] ?? rc.operationName ?? 'unknown'),
            )
            const op = `${rc.operation?.operation ?? 'query'}.${field}`
            try {
              await handle(auth, userId, op, err.message)
            } catch (e) {
              // Watching must never break the answer the person was going to get.
              console.error('[permission-probe] failed:', e)
            }
          }
        },
      })
    },
  }
}
