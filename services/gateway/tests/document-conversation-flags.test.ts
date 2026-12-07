// The flag history of the Conversation (CONVERSATION_PLAN.md phase 2b-ii, migration 350): every line an approver flags at a
// rejection is also written to document_flag_history, and the feed shows it under THAT rejection, with where the flag stands on
// the line today. A line keeps only its newest flag, so before this a second rejection erased what the first had flagged.
// Real Postgres through the real rejection mutations (requisition and purchase order) and the real schema.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { mergeConversation, type EventRow } from '../src/lib/documentConversation.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL = 'doc-conv-flags-test@fnc-erp.local'
const PO_PREFIX = 'DOCCONVFLAG-PO-'
const BRANCH_NAME = 'DOCCONVFLAG-Branch'
let adminId = ''
let branchId = ''

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const adminCtx = (): TestCtx => ({
  auth: { companyId: COMPANY_ID, userId: adminId, role: 'system_admin', module: 'all', sessionId: 'doc-conv-flags-test' },
})
type Fn = (...a: unknown[]) => Promise<unknown>
const Q = resolvers.Query as unknown as Record<string, Fn>
const M = resolvers.Mutation as unknown as Record<string, Fn>
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

interface Flag {
  line_label: string
  reason: string
  state: string
}
interface Entry {
  id: string
  source: string
  action: string | null
  body: string | null
  flags: Flag[] | null
}
const feed = async (docType: string, docId: string) =>
  ((await Q.documentConversation(null, { docType, docId }, adminCtx())) as { entries: Entry[] }).entries
const rejections = (entries: Entry[]) => entries.filter((e) => e.source === 'event' && /reject/.test(e.action ?? ''))

async function makeRequisition(lines = 2): Promise<{ id: string; lineIds: string[] }> {
  const created = (await M.createRequisition(
    null,
    {
      input: {
        reason: 'Test purpose',
        purpose: 'stock',
        branch_id: branchId,
        lines: Array.from({ length: lines }, (_, i) => ({ description: `Item ${i + 1}`, qty: 2, unit_price: 5 })),
      },
    },
    adminCtx(),
  )) as { id: string }
  const l = await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [created.id])
  return { id: created.id, lineIds: l.rows.map((r) => r.id) }
}
const toPending = (id: string) => pool.query(`UPDATE requisitions SET status='pending_approval' WHERE id=$1`, [id])
const rejectReq = (id: string, reason: string, flags: { lineId: string; reason: string }[]) =>
  M.rejectRequisitionApproval(null, { id, reason, lineFlags: flags }, adminCtx())

async function makePO(lines = 2): Promise<{ id: string; lineIds: string[] }> {
  const po = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,'pending_approval','IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, adminId],
  )
  const lineIds: string[] = []
  for (let i = 1; i <= lines; i++) {
    const l = await pool.query<{ id: string }>(
      `INSERT INTO po_lines (po_id, line_number, description, qty_ordered, unit_price, total_price) VALUES ($1,$2,$3,1,10,10) RETURNING id`,
      [po.rows[0]!.id, i, `PO item ${i}`],
    )
    lineIds.push(l.rows[0]!.id)
  }
  return { id: po.rows[0]!.id, lineIds }
}

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2)`
  const pos = `SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`
  await pool.query(`DELETE FROM document_flag_history WHERE doc_id IN (${reqs}) OR doc_id IN (${pos.replace('$2', '$3')})`, [COMPANY_ID, BRANCH_NAME, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (${pos})`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (${pos})`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM service_outbox WHERE service='notifications' AND payload->>'userId' = $1`, [adminId])
  await pool.query(`DELETE FROM requisitions WHERE id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM purchase_orders WHERE id IN (${pos})`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM company_branches WHERE company_id=$1 AND name=$2`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id=$1`, [adminId])
}

beforeAll(async () => {
  adminId = (
    await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'x','Flag','Admin')
       ON CONFLICT (email) DO UPDATE SET is_active=true RETURNING id`,
      [EMAIL],
    )
  ).rows[0]!.id
  await cleanup()
  await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,'system_admin','all')`, [adminId, COMPANY_ID])
  branchId = (
    await pool.query<{ id: string }>(`INSERT INTO company_branches (company_id, name) VALUES ($1,$2) RETURNING id`, [COMPANY_ID, BRANCH_NAME])
  ).rows[0]!.id
})
afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email=$1`, [EMAIL])
  await pool.end()
})

describe('the rules: flags on an event', () => {
  const ev = (id: string, key: string, flags?: Flag[]): EventRow => ({
    id,
    sort_key: key,
    action: 'reject',
    from_status: 'pending_approval',
    to_status: 'draft',
    notes: null,
    actor_id: 'u1',
    actor_name: 'A',
    created_at: '2026-12-05 10:00:00+00',
    flags: flags as EventRow['flags'],
  })

  it('carries the flags of an event onto its entry, and an empty list when it has none', () => {
    const flag = { line_label: 'Line 1', reason: 'Too high', state: 'open' as const }
    const r = mergeConversation([ev('e1', '2026-12-05T10:00:00.000000', [flag]), ev('e2', '2026-12-05T11:00:00.000000')], [], 'u1')
    expect(r.entries[0]!.flags).toEqual([flag])
    expect(r.entries[1]!.flags).toEqual([])
  })

  it('gives a message no flags', () => {
    const r = mergeConversation(
      [],
      [{ id: 'm', sort_key: '2026-12-05T10:00:00.000000', kind: 'message', body: 'x', author_id: 'u1', author_name: 'A', po_line_id: null, line_label: null, created_at: 'x' }],
      'u1',
    )
    expect(r.entries[0]!.flags).toEqual([])
  })
})

describe('a requisition rejection', () => {
  it('writes each flagged line to the history, with its label, reason, who and from which stage', async () => {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'Prices look wrong', [{ lineId: lineIds[0]!, reason: '  Too high  ' }])
    const rows = (await pool.query(`SELECT line_id, line_label, reason, flagged_by, flagged_from_status, doc_type, company_id FROM document_flag_history WHERE doc_id=$1`, [id])).rows
    expect(rows).toEqual([
      { line_id: lineIds[0], line_label: 'Line 1 · Item 1', reason: 'Too high', flagged_by: adminId, flagged_from_status: 'pending_approval', doc_type: 'requisition', company_id: COMPANY_ID },
    ])
  })

  it('shows the flags under the rejection they belong to, in the feed', async () => {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'Prices look wrong', [
      { lineId: lineIds[0]!, reason: 'Too high' },
      { lineId: lineIds[1]!, reason: 'Wrong item' },
    ])
    const r = rejections(await feed('requisition', id))
    expect(r).toHaveLength(1)
    expect(r[0]!.flags).toEqual([
      { line_label: 'Line 1 · Item 1', reason: 'Too high', state: 'open' },
      { line_label: 'Line 2 · Item 2', reason: 'Wrong item', state: 'open' },
    ])
  })

  it('keeps the first rejection’s flags after a second rejection flags other lines, and marks the replaced one older', async () => {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'First', [{ lineId: lineIds[0]!, reason: 'First reason' }])
    await new Promise((r) => setTimeout(r, 20))
    await toPending(id)
    await rejectReq(id, 'Second', [
      { lineId: lineIds[0]!, reason: 'Second reason on the same line' },
      { lineId: lineIds[1]!, reason: 'Other line' },
    ])
    const [first, second] = rejections(await feed('requisition', id))
    // the line now holds only the second reason; the first rejection still says what it said, and that it was replaced
    expect(first!.flags).toEqual([{ line_label: 'Line 1 · Item 1', reason: 'First reason', state: 'older' }])
    expect(second!.flags!.map((f) => [f.reason, f.state])).toEqual([
      ['Second reason on the same line', 'open'],
      ['Other line', 'open'],
    ])
  })

  it('says where a flag stands on the line today: open, answered, resolved', async () => {
    const { id, lineIds } = await makeRequisition(3)
    await toPending(id)
    await rejectReq(id, 'Check', lineIds.map((lineId, i) => ({ lineId, reason: `Reason ${i + 1}` })))
    await pool.query(`UPDATE po_lines SET flag_addressed_at=NOW() WHERE id=$1`, [lineIds[1]])
    await pool.query(`UPDATE po_lines SET flag_addressed_at=NOW(), flag_resolved_at=NOW() WHERE id=$1`, [lineIds[2]])
    const flags = rejections(await feed('requisition', id))[0]!.flags!
    expect(flags.map((f) => f.state)).toEqual(['open', 'answered', 'resolved'])
  })

  it('keeps the label and the reason when a flagged line is removed, and calls the flag older', async () => {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'Check', [{ lineId: lineIds[0]!, reason: 'Remove me' }])
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [lineIds[0]])
    const flags = rejections(await feed('requisition', id))[0]!.flags!
    expect(flags).toEqual([{ line_label: 'Line 1 · Item 1', reason: 'Remove me', state: 'older' }])
    expect((await pool.query(`SELECT line_id FROM document_flag_history WHERE doc_id=$1`, [id])).rows[0]!.line_id).toBeNull()
  })

  it('writes nothing when the rejection is refused (no flags, a line of another document)', async () => {
    const { id, lineIds } = await makeRequisition()
    const other = await makeRequisition(1)
    await toPending(id)
    await expect(rejectReq(id, 'x', [])).rejects.toThrow(/at least one line/i)
    await expect(rejectReq(id, 'x', [{ lineId: other.lineIds[0]!, reason: 'Not mine' }])).rejects.toThrow(/do not belong/i)
    await expect(rejectReq(id, 'x', [{ lineId: lineIds[0]!, reason: '   ' }])).rejects.toThrow(/needs a reason/i)
    const n = await pool.query(`SELECT COUNT(*)::int AS n FROM document_flag_history WHERE doc_id = ANY($1)`, [[id, other.id]])
    expect(n.rows[0]!.n).toBe(0)
  })

  it('gives a rejection with no history (made before the migration) an empty list, not null', async () => {
    const { id } = await makeRequisition()
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, actor_id, action, notes) VALUES ($1,'pending_approval','draft',$2,'reject_approval','old')`,
      [id, adminId],
    )
    expect(rejections(await feed('requisition', id))[0]!.flags).toEqual([])
  })
})

describe('a purchase order rejection', () => {
  it('writes the flags with the purchase order type and shows them under the rejection', async () => {
    const { id, lineIds } = await makePO()
    await M.rejectPO(null, { id, reason: 'No', lineFlags: [{ lineId: lineIds[1]!, reason: 'Wrong vendor price' }] }, adminCtx())
    const row = (await pool.query(`SELECT doc_type, line_label, company_id FROM document_flag_history WHERE doc_id=$1`, [id])).rows[0]
    expect(row).toMatchObject({ doc_type: 'purchase_order', line_label: 'Line 2 · PO item 2', company_id: COMPANY_ID })
    const r = rejections(await feed('purchase_order', id))
    expect(r[0]!.flags).toEqual([{ line_label: 'Line 2 · PO item 2', reason: 'Wrong vendor price', state: 'open' }])
  })

  it('does not show a requisition’s flags on a purchase order, or the other way round', async () => {
    const req = await makeRequisition()
    await toPending(req.id)
    await rejectReq(req.id, 'x', [{ lineId: req.lineIds[0]!, reason: 'Req flag' }])
    const po = await makePO()
    await M.rejectPO(null, { id: po.id, reason: 'y', lineFlags: [{ lineId: po.lineIds[0]!, reason: 'PO flag' }] }, adminCtx())
    expect(rejections(await feed('requisition', req.id)).flatMap((e) => e.flags!.map((f) => f.reason))).toEqual(['Req flag'])
    expect(rejections(await feed('purchase_order', po.id)).flatMap((e) => e.flags!.map((f) => f.reason))).toEqual(['PO flag'])
  })
})

describe('history that belongs to another document', () => {
  // a row at exactly the moment of this document's rejection, as another transaction's would be if the clocks met
  async function rejectedWithClock() {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'Check', [{ lineId: lineIds[0]!, reason: 'Mine' }])
    const at = (await pool.query<{ flagged_at: string }>(`SELECT flagged_at FROM document_flag_history WHERE doc_id=$1`, [id])).rows[0]!.flagged_at
    return { id, at }
  }
  const insertAt = (companyId: string, docType: string, docId: string, at: string) =>
    pool.query(
      `INSERT INTO document_flag_history (company_id, doc_type, doc_id, line_label, reason, flagged_at) VALUES ($1,$2,$3,'Line X','Not mine',$4)`,
      [companyId, docType, docId, at],
    )
  const reasons = async (id: string) => rejections(await feed('requisition', id)).flatMap((e) => e.flags!.map((f) => f.reason))

  it('shows no flag written for another document, even at the same moment', async () => {
    const { id, at } = await rejectedWithClock()
    await insertAt(COMPANY_ID, 'requisition', '00000000-0000-4000-8000-000000000001', at)
    expect(await reasons(id)).toEqual(['Mine'])
  })

  it('shows no flag of another document type with the same id, at the same moment', async () => {
    const { id, at } = await rejectedWithClock()
    await insertAt(COMPANY_ID, 'purchase_order', id, at)
    expect(await reasons(id)).toEqual(['Mine'])
  })

  it('shows no flag of another company with the same id, at the same moment', async () => {
    const { id, at } = await rejectedWithClock()
    await insertAt('f0000000-0000-0000-0000-000000000010', 'requisition', id, at)
    expect(await reasons(id)).toEqual(['Mine'])
  })
})

describe('through the real schema', () => {
  it('asks for the flags with the fields the page sends', async () => {
    const { id, lineIds } = await makeRequisition()
    await toPending(id)
    await rejectReq(id, 'Check', [{ lineId: lineIds[0]!, reason: 'Schema flag' }])
    const res = await server.executeOperation(
      {
        query: `query($id: ID!) { documentConversation(docType: "requisition", docId: $id) { entries { action flags { line_label reason state } } } }`,
        variables: { id },
      },
      { contextValue: adminCtx() },
    )
    if (res.body.kind !== 'single') throw new Error('kind')
    expect(res.body.singleResult.errors).toBeUndefined()
    const entries = (res.body.singleResult.data as { documentConversation: { entries: { action: string; flags: Flag[] }[] } }).documentConversation.entries
    expect(entries.find((e) => e.flags.length > 0)!.flags).toEqual([{ line_label: 'Line 1 · Item 1', reason: 'Schema flag', state: 'open' }])
  })
})
