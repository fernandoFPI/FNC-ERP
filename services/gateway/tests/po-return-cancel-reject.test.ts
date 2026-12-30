// A submitted vendor return could only go forward (approve, credit) and could not be withdrawn; a draft could be deleted and nothing
// else could. Now the person who raised it can CANCEL it and the approver can REJECT it, both kept as history (migration 363,
// playbook #210). Real Postgres through the real resolvers and the real schema.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = '00000000-0000-0000-0000-0000000000f9'
const EMAIL_PREFIX = 'po-return-cr-test-'
const PO_PREFIX = 'RTNCRTEST-PO-'

type Who = 'admin' | 'editor' | 'approver' | 'finance' | 'plain'
const WHO: Who[] = ['admin', 'editor', 'approver', 'finance', 'plain']
const userIds = {} as Record<Who, string>

const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID) =>
  ({ auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'po-return-cr-test' } }) as never
const admin = () => ctxFor('admin', 'company_admin')

const server = new ApolloServer({ typeDefs, resolvers })
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

interface ReturnShape {
  id: string
  return_number: string
  status: string
  cancelled_by_email?: string | null
  cancelled_at?: string | null
  cancellation_reason?: string | null
  rejected_by_email?: string | null
  rejected_at?: string | null
  rejection_reason?: string | null
}

async function makePO(status = 'goods_received') {
  const poNumber = `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const r = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,$4,'IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, poNumber, userIds.admin, status],
  )
  return r.rows[0]!.id
}
async function makeLine(poId: string, n: number, received = 10): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO po_lines (po_id, line_number, description, qty_ordered, qty_received, unit_price, currency_code, total_price)
     VALUES ($1,$2,$3,10,$4,100,'IQD',1000) RETURNING id`,
    [poId, n, `line ${n}`, received],
  )
  return r.rows[0]!.id
}
async function submitted(poId: string, line: string, qty = 2): Promise<string> {
  const created = (await M.createPOReturn(
    null,
    {
      poId,
      input: {
        return_type: 'full_refund',
        items: [{ po_line_id: line, description: 'Returned item', quantity_returned: qty }],
      },
    },
    admin(),
  )) as ReturnShape
  await M.submitPOReturn(null, { id: created.id }, admin())
  return created.id
}
const statusOf = async (id: string) =>
  (await pool.query<{ status: string }>(`SELECT status::text AS status FROM po_returns WHERE id=$1`, [id])).rows[0]!.status
const rowOf = async (id: string) =>
  (await pool.query(`SELECT * FROM po_returns WHERE id=$1`, [id])).rows[0] as Record<string, unknown>

async function cleanup() {
  await pool.query(
    `DELETE FROM po_returns WHERE po_id IN (SELECT id FROM purchase_orders WHERE po_number LIKE $1)`,
    [`${PO_PREFIX}%`],
  )
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`, [COMPANY_ID, `${PO_PREFIX}%`])
}

beforeAll(async () => {
  const grants: Record<Who, [string, string][]> = {
    admin: [],
    editor: [['procurement.po.edit', 'edit']],
    approver: [['procurement.po.approve', 'approve']],
    finance: [['finance.ap.edit', 'edit']],
    plain: [],
  }
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
    for (const [perm, level] of grants[who]) {
      await pool.query(
        `INSERT INTO user_permissions (user_id, company_id, permission_key, access_level)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = EXCLUDED.access_level`,
        [userIds[who], COMPANY_ID, perm, level],
      )
    }
  }
  await cleanup()
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM audit_log WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM user_permissions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)`, [`${EMAIL_PREFIX}%`])
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('cancelling a submitted return', () => {
  it('withdraws it, keeps who, when and why, and leaves the row as history', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    const out = (await M.cancelPOReturn(null, { id, reason: '  Raised by mistake  ' }, admin())) as ReturnShape
    expect(out.status).toBe('cancelled')
    expect(out.cancellation_reason).toBe('Raised by mistake')
    expect(out.cancelled_by_email).toBe(`${EMAIL_PREFIX}admin@fnc-erp.local`)
    expect(out.cancelled_at).toBeTruthy()
    const row = await rowOf(id)
    expect(row.status).toBe('cancelled')
    expect(row.cancelled_by).toBe(userIds.admin)
    // history is kept, never deleted
    expect((await pool.query(`SELECT 1 FROM po_return_items WHERE return_id=$1`, [id])).rows).toHaveLength(1)
    // and nothing else of the return was touched
    expect(row.rejected_at).toBeNull()
    expect(row.approved_at).toBeNull()
  })

  it('needs no reason, and stores none when none is given', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    const out = (await M.cancelPOReturn(null, { id }, admin())) as ReturnShape
    expect(out.status).toBe('cancelled')
    expect(out.cancellation_reason).toBeNull()
  })

  it('writes an audit row with the old status and the reason', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    await M.cancelPOReturn(null, { id, reason: 'Wrong vendor' }, admin())
    const a = await pool.query<{ old_values: { status: string }; new_values: { status: string; reason: string } }>(
      `SELECT old_values, new_values FROM audit_log WHERE record_id=$1 AND action='po_return.cancelled'`,
      [id],
    )
    expect(a.rows).toHaveLength(1)
    expect(a.rows[0]!.old_values.status).toBe('submitted')
    expect(a.rows[0]!.new_values).toMatchObject({ status: 'cancelled', reason: 'Wrong vendor' })
  })

  it('a reason over 500 characters is refused and the return stays submitted', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    await expect(M.cancelPOReturn(null, { id, reason: 'x'.repeat(501) }, admin())).rejects.toThrow(/at most 500/)
    expect(await statusOf(id)).toBe('submitted')
  })
})

describe('rejecting a submitted return', () => {
  it('refuses it with a reason that is kept', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    const out = (await M.rejectPOReturn(null, { id, reason: ' Goods were never sent back ' }, admin())) as ReturnShape
    expect(out.status).toBe('rejected')
    expect(out.rejection_reason).toBe('Goods were never sent back')
    expect(out.rejected_by_email).toBe(`${EMAIL_PREFIX}admin@fnc-erp.local`)
    expect(out.rejected_at).toBeTruthy()
    expect(out.cancelled_at).toBeNull()
    const a = await pool.query(`SELECT 1 FROM audit_log WHERE record_id=$1 AND action='po_return.rejected'`, [id])
    expect(a.rows).toHaveLength(1)
  })

  it('needs a reason: empty, blank and missing are refused and the return stays submitted', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    for (const reason of ['', '   ', null]) {
      await expect(M.rejectPOReturn(null, { id, reason }, admin())).rejects.toThrow(/reason the return is rejected/)
    }
    await expect(M.rejectPOReturn(null, { id, reason: 'x'.repeat(501) }, admin())).rejects.toThrow(/at most 500/)
    expect(await statusOf(id)).toBe('submitted')
  })
})

describe('who may', () => {
  it('cancelling needs the right to edit returns; rejecting needs the right to approve them', async () => {
    const poId = await makePO()
    const line = await makeLine(poId, 1, 20)
    const a = await submitted(poId, line, 2)
    const b = await submitted(poId, line, 2)
    // the editor can cancel but not reject
    await expect(M.rejectPOReturn(null, { id: a, reason: 'no' }, ctxFor('editor'))).rejects.toThrow()
    expect(await statusOf(a)).toBe('submitted')
    await expect(M.cancelPOReturn(null, { id: a }, ctxFor('editor'))).resolves.toBeTruthy()
    expect(await statusOf(a)).toBe('cancelled')
    // the approver can reject but not cancel
    await expect(M.cancelPOReturn(null, { id: b }, ctxFor('approver'))).rejects.toThrow()
    expect(await statusOf(b)).toBe('submitted')
    await expect(M.rejectPOReturn(null, { id: b, reason: 'no' }, ctxFor('approver'))).resolves.toBeTruthy()
    expect(await statusOf(b)).toBe('rejected')
  })

  it('finance and a user with no grants can do neither', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    for (const who of ['finance', 'plain'] as const) {
      await expect(M.cancelPOReturn(null, { id }, ctxFor(who))).rejects.toThrow()
      await expect(M.rejectPOReturn(null, { id, reason: 'no' }, ctxFor(who))).rejects.toThrow()
    }
    expect(await statusOf(id)).toBe('submitted')
  })

  it('another company cannot reach the return at all', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    const other = ctxFor('admin', 'company_admin', OTHER_COMPANY_ID)
    await expect(M.cancelPOReturn(null, { id }, other)).rejects.toThrow(/Return not found/)
    await expect(M.rejectPOReturn(null, { id, reason: 'no' }, other)).rejects.toThrow(/Return not found/)
    expect(await statusOf(id)).toBe('submitted')
  })
})

describe('only a submitted return', () => {
  it('a draft is deleted, not cancelled or rejected', async () => {
    const poId = await makePO()
    const created = (await M.createPOReturn(
      null,
      {
        poId,
        input: {
          return_type: 'full_refund',
          items: [{ po_line_id: await makeLine(poId, 1), description: 'x', quantity_returned: 1 }],
        },
      },
      admin(),
    )) as ReturnShape
    await expect(M.cancelPOReturn(null, { id: created.id }, admin())).rejects.toThrow(/deleted, not cancelled/)
    await expect(M.rejectPOReturn(null, { id: created.id, reason: 'no' }, admin())).rejects.toThrow(/deleted, not cancelled/)
    expect(await statusOf(created.id)).toBe('draft')
  })

  it('an approved or credited return took its value off the project and the order, so neither is allowed', async () => {
    const poId = await makePO()
    const line = await makeLine(poId, 1, 20)
    const approved = await submitted(poId, line, 2)
    await M.approvePOReturn(null, { id: approved }, admin())
    const credited = await submitted(poId, line, 2)
    await M.approvePOReturn(null, { id: credited }, admin())
    await M.creditPOReturn(null, { id: credited }, admin())
    for (const [id, state] of [[approved, 'approved'], [credited, 'credited']] as const) {
      await expect(M.cancelPOReturn(null, { id }, admin())).rejects.toThrow(new RegExp(`already ${state}.*cannot be cancelled`))
      await expect(M.rejectPOReturn(null, { id, reason: 'no' }, admin())).rejects.toThrow(
        new RegExp(`already ${state}.*cannot be rejected`),
      )
      expect(await statusOf(id)).toBe(state)
    }
  })

  it('a cancelled or rejected return cannot be cancelled or rejected again', async () => {
    const poId = await makePO()
    const line = await makeLine(poId, 1, 20)
    const a = await submitted(poId, line, 2)
    const b = await submitted(poId, line, 2)
    await M.cancelPOReturn(null, { id: a }, admin())
    await M.rejectPOReturn(null, { id: b, reason: 'no' }, admin())
    await expect(M.cancelPOReturn(null, { id: a }, admin())).rejects.toThrow(/already cancelled/)
    await expect(M.rejectPOReturn(null, { id: a, reason: 'no' }, admin())).rejects.toThrow(/already cancelled/)
    await expect(M.cancelPOReturn(null, { id: b }, admin())).rejects.toThrow(/already rejected/)
    await expect(M.approvePOReturn(null, { id: a }, admin())).rejects.toThrow(/not in submitted status/)
    await expect(M.submitPOReturn(null, { id: b }, admin())).rejects.toThrow(/not in draft status/)
    await expect(M.deletePOReturn(null, { id: a }, admin())).rejects.toThrow(/Only draft returns can be deleted/)
    expect(await statusOf(a)).toBe('cancelled')
    expect(await statusOf(b)).toBe('rejected')
  })
})

describe('what a cancelled or rejected return no longer does', () => {
  it('frees the units it held, so a later return can be submitted', async () => {
    const poId = await makePO()
    const line = await makeLine(poId, 1, 10)
    const create = async (qty: number) =>
      ((await M.createPOReturn(
        null,
        {
          poId,
          input: { return_type: 'full_refund', items: [{ po_line_id: line, description: 'x', quantity_returned: qty }] },
        },
        admin(),
      )) as ReturnShape).id
    // two drafts for the same units: a draft holds nothing, so both can be made
    const held = await create(8)
    const second = await create(8)
    await M.submitPOReturn(null, { id: held }, admin())
    // while the first is submitted it holds 8 of the 10 back
    await expect(M.submitPOReturn(null, { id: second }, admin())).rejects.toThrow(/2 available/)
    await M.cancelPOReturn(null, { id: held }, admin())
    await expect(M.submitPOReturn(null, { id: second }, admin())).resolves.toBeTruthy()
    // the same for a rejection: the units are free again, so a return of all 10 can be made and submitted
    await M.rejectPOReturn(null, { id: second, reason: 'no' }, admin())
    const third = await create(10)
    await expect(M.submitPOReturn(null, { id: third }, admin())).resolves.toBeTruthy()
  })

  it('does not count as returned: no project cost offset and nothing in the PO returned totals', async () => {
    const poId = await makePO()
    const line = await makeLine(poId, 1, 10)
    const id = await submitted(poId, line, 2)
    await M.cancelPOReturn(null, { id }, admin())
    const cost = await pool.query(
      `SELECT 1 FROM project_cost_actuals WHERE source_type='po_vendor_return'
         AND source_id IN (SELECT id FROM po_return_items WHERE return_id=$1)`,
      [id],
    )
    expect(cost.rows).toHaveLength(0)
    const totals = await pool.query(
      `SELECT 1 FROM po_returns WHERE po_id=$1 AND status IN ('approved','credited')`,
      [poId],
    )
    expect(totals.rows).toHaveLength(0)
  })
})

describe('through the real schema', () => {
  it('the new fields and both mutations exist, and are null on a return that has neither', async () => {
    const poId = await makePO()
    const id = await submitted(poId, await makeLine(poId, 1))
    const run = async (query: string, variables: Record<string, unknown>) => {
      const res = await server.executeOperation({ query, variables }, { contextValue: admin() })
      if (res.body.kind !== 'single') throw new Error('unexpected')
      return res.body.singleResult
    }
    const before = await run(
      `query($id: ID!) { poReturn(id: $id) { status cancelled_at cancellation_reason rejected_at rejection_reason cancelled_by_email rejected_by_email } }`,
      { id },
    )
    expect(before.errors).toBeUndefined()
    expect(before.data).toMatchObject({
      poReturn: { status: 'submitted', cancelled_at: null, cancellation_reason: null, rejected_at: null, rejection_reason: null },
    })
    const after = await run(
      `mutation($id: ID!, $r: String!) { rejectPOReturn(id: $id, reason: $r) { status rejection_reason rejected_by_email } }`,
      { id, r: 'Not needed' },
    )
    expect(after.errors).toBeUndefined()
    expect(after.data).toMatchObject({ rejectPOReturn: { status: 'rejected', rejection_reason: 'Not needed' } })
    const poId2 = await makePO()
    const id2 = await submitted(poId2, await makeLine(poId2, 1))
    const cancelled = await run(`mutation($id: ID!) { cancelPOReturn(id: $id, reason: "Mistake") { status cancellation_reason } }`, { id: id2 })
    expect(cancelled.errors).toBeUndefined()
    expect(cancelled.data).toMatchObject({ cancelPOReturn: { status: 'cancelled', cancellation_reason: 'Mistake' } })
  })
})
