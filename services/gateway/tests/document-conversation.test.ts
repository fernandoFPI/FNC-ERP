// Conversation per requisition and per purchase order (migration 346, CONVERSATION_PLAN.md phase 1).
//
// Two layers: the rules in lib/documentConversation.ts on their own (what a message may say, how events and messages merge,
// what is unread), and the real resolvers and schema against Postgres (who may read and write, that a refusal writes nothing,
// that a message points at a line of THIS document, that the feed keeps the log's events and a PO's free notes, the unread
// count, and that a message cannot be changed).
//
// One user per case: the organizer of a purchase order (a plain user), a stranger who can open neither a PO nor anything else
// about it, an administrator, and an administrator of another company.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  CONVERSATION_LIMIT,
  MESSAGE_MAX_LENGTH,
  checkMessageBody,
  countUnread,
  isPersonNote,
  lineLabelFor,
  mergeConversation,
  parseDocumentType,
  type EventRow,
  type MessageRow,
} from '../src/lib/documentConversation.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'doc-conversation-test-'
const PO_PREFIX = 'DOCCONVTEST-PO-'
const BRANCH_NAME = 'DOCCONVTEST-Branch'

type Who = 'organizer' | 'stranger' | 'admin' | 'foreignadmin'
const WHO: Who[] = ['organizer', 'stranger', 'admin', 'foreignadmin']
const userIds = {} as Record<Who, string>
let branchId: string

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'doc-conv-test' },
})
const adminCtx = () => ctxFor('admin', 'system_admin')
const foreignAdminCtx = () => ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID)

type Fn = (...a: unknown[]) => Promise<unknown>
const Q = resolvers.Query as unknown as Record<string, Fn>
const M = resolvers.Mutation as unknown as Record<string, Fn>
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

interface Entry {
  id: string
  source: string
  kind: string | null
  action: string | null
  author_id: string | null
  author_name: string | null
  body: string | null
  po_line_id: string | null
  line_label: string | null
  created_at: string
  mine: boolean | null
}
interface Conversation {
  entries: Entry[]
  total: number
  truncated: boolean
  unread: number
}
const conversation = (docType: string, docId: string, ctx: TestCtx) =>
  Q.documentConversation(null, { docType, docId }, ctx) as Promise<Conversation | null>
const post = (docType: string, docId: string, body: string, ctx: TestCtx, lineId?: string) =>
  M.postDocumentMessage(null, { docType, docId, body, lineId }, ctx) as Promise<Entry>
const markRead = (docType: string, docId: string, ctx: TestCtx) =>
  M.markConversationRead(null, { docType, docId }, ctx) as Promise<boolean>

async function makePO(): Promise<string> {
  const poNumber = `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const r = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,'draft','IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, poNumber, userIds.organizer],
  )
  return r.rows[0]!.id
}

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
  const l = await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [
    created.id,
  ])
  return { id: created.id, lineIds: l.rows.map((r) => r.id) }
}

async function addPOLine(poId: string, lineNumber = 1): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO po_lines (po_id, line_number, description, qty_ordered, unit_price, total_price) VALUES ($1,$2,'Cable duct 20 mm',3,10,30) RETURNING id`,
    [poId, lineNumber],
  )
  return r.rows[0]!.id
}

const messageCount = async (docId: string) =>
  Number((await pool.query(`SELECT COUNT(*)::int AS n FROM document_messages WHERE doc_id=$1`, [docId])).rows[0].n)

async function cleanup(): Promise<void> {
  const ids = Object.values(userIds).filter(Boolean)
  await pool.query(`DELETE FROM document_message_reads WHERE user_id = ANY($1)`, [ids])
  await pool.query(`DELETE FROM document_messages WHERE company_id = ANY($1) AND author_id = ANY($2)`, [
    [COMPANY_ID, OTHER_COMPANY_ID],
    ids,
  ])
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2)`, [
    COMPANY_ID,
    `${PO_PREFIX}%`,
  ])
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2)`, [
    COMPANY_ID,
    `${PO_PREFIX}%`,
  ])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(
    `DELETE FROM po_lines WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2))`,
    [COMPANY_ID, BRANCH_NAME],
  )
  await pool.query(
    `DELETE FROM requisition_approval_log WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2))`,
    [COMPANY_ID, BRANCH_NAME],
  )
  await pool.query(
    `DELETE FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2)`,
    [COMPANY_ID, BRANCH_NAME],
  )
  await pool.query(`DELETE FROM company_branches WHERE company_id=$1 AND name=$2`, [COMPANY_ID, BRANCH_NAME])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  const b = await pool.query<{ id: string }>(`INSERT INTO company_branches (company_id, name) VALUES ($1,$2) RETURNING id`, [
    COMPANY_ID,
    BRANCH_NAME,
  ])
  branchId = b.rows[0]!.id
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

// ── the rules on their own ────────────────────────────────────────────────────────────────────────────────────────────

describe('the rules', () => {
  it('knows the two document types and refuses anything else', () => {
    expect(parseDocumentType('requisition')).toBe('requisition')
    expect(parseDocumentType('purchase_order')).toBe('purchase_order')
    expect(() => parseDocumentType('invoice')).toThrow(/unknown document type/i)
    expect(() => parseDocumentType(undefined)).toThrow(/unknown document type/i)
  })

  it('trims a message and refuses an empty one', () => {
    expect(checkMessageBody('  hello  ')).toBe('hello')
    expect(() => checkMessageBody('   ')).toThrow(/write a message/i)
    expect(() => checkMessageBody('')).toThrow(/write a message/i)
    expect(() => checkMessageBody(undefined)).toThrow(/write a message/i)
  })

  it('accepts exactly the limit and refuses one more, naming both numbers', () => {
    expect(checkMessageBody('a'.repeat(MESSAGE_MAX_LENGTH))).toHaveLength(MESSAGE_MAX_LENGTH)
    expect(() => checkMessageBody('a'.repeat(MESSAGE_MAX_LENGTH + 1))).toThrow(/2,001 characters, the limit is 2,000/)
  })

  it('counts characters as a person sees them (an emoji and an Arabic letter are one)', () => {
    expect(() => checkMessageBody('😀'.repeat(MESSAGE_MAX_LENGTH))).not.toThrow()
    expect(() => checkMessageBody('ع'.repeat(MESSAGE_MAX_LENGTH))).not.toThrow()
    expect(() => checkMessageBody('😀'.repeat(MESSAGE_MAX_LENGTH + 1))).toThrow(/2,001 characters/)
  })

  it('labels a line with its number and name, the description first, then the product, cut at 120', () => {
    expect(lineLabelFor({ line_number: 2, description: ' Circular light ', product_name: 'LED' })).toBe('Line 2 · Circular light')
    expect(lineLabelFor({ line_number: 3, description: '', product_name: 'Wall bracket' })).toBe('Line 3 · Wall bracket')
    expect(lineLabelFor({ line_number: 4, description: null, product_name: null })).toBe('Line 4')
    expect(lineLabelFor({ line_number: null, description: 'x', product_name: null })).toBe('Line · x')
    expect(lineLabelFor({ line_number: 1, description: 'z'.repeat(300) })).toBe(`Line 1 · ${'z'.repeat(120)}`)
  })

  const ev = (id: string, key: string, over: Partial<EventRow> = {}): EventRow => ({
    id,
    sort_key: key,
    action: 'submit',
    from_status: 'draft',
    to_status: 'pending',
    notes: null,
    actor_id: 'u-sys',
    actor_name: 'Someone',
    created_at: key,
    ...over,
  })
  const msg = (id: string, key: string, author = 'u-a', over: Partial<MessageRow> = {}): MessageRow => ({
    id,
    sort_key: key,
    kind: 'message',
    body: `body ${id}`,
    author_id: author,
    author_name: author,
    po_line_id: null,
    line_label: null,
    created_at: key,
    ...over,
  })

  it('merges events and messages oldest first', () => {
    const r = mergeConversation(
      [ev('e1', '2026-12-03T10:00:00.000000'), ev('e2', '2026-12-03T12:00:00.000000')],
      [msg('m1', '2026-12-03T11:00:00.000000'), msg('m2', '2026-12-03T13:00:00.000000')],
      'u-a',
    )
    expect(r.entries.map((e) => e.id)).toEqual(['e1', 'm1', 'e2', 'm2'])
    expect(r.total).toBe(4)
    expect(r.truncated).toBe(false)
  })

  it('breaks a tie the same way every time: events before messages, then by id', () => {
    const k = '2026-12-03T10:00:00.000000'
    const a = mergeConversation([ev('e-b', k), ev('e-a', k)], [msg('m-z', k), msg('m-y', k)], 'u-a')
    const b = mergeConversation([ev('e-a', k), ev('e-b', k)], [msg('m-y', k), msg('m-z', k)], 'u-a')
    expect(a.entries.map((e) => e.id)).toEqual(['e-a', 'e-b', 'm-y', 'm-z'])
    expect(b.entries.map((e) => e.id)).toEqual(a.entries.map((e) => e.id))
  })

  it("reads a purchase order's free note (the log action 'note') as a message, any other log row as an event", () => {
    expect(isPersonNote({ action: 'note' })).toBe(true)
    expect(isPersonNote({ action: 'approve' })).toBe(false)
    const r = mergeConversation(
      [ev('n1', '2026-12-03T10:00:00.000000', { action: 'note', notes: 'Called the vendor', actor_id: 'u-a' }), ev('e1', '2026-12-03T11:00:00.000000', { action: 'reject', notes: 'prices' })],
      [],
      'u-a',
    )
    expect(r.entries[0]).toMatchObject({ source: 'message', kind: 'message', action: null, body: 'Called the vendor', mine: true })
    expect(r.entries[1]).toMatchObject({ source: 'event', kind: 'event', action: 'reject', body: 'prices', mine: false })
  })

  it('marks only the viewer’s own messages as theirs', () => {
    const r = mergeConversation([], [msg('m1', '2026-12-03T10:00:00.000000', 'u-a'), msg('m2', '2026-12-03T11:00:00.000000', 'u-b')], 'u-a')
    expect(r.entries.map((e) => e.mine)).toEqual([true, false])
  })

  it('never marks a log event as the viewer’s own, even one the viewer caused', () => {
    const event: EventRow = {
      id: 'e1',
      sort_key: '2026-12-03T10:00:00.000000',
      action: 'approve',
      from_status: 'pending_approval',
      to_status: 'approved',
      notes: null,
      actor_id: 'u-a',
      actor_name: 'A',
      created_at: '2026-12-03 10:00:00+00',
    }
    expect(mergeConversation([event], [], 'u-a').entries[0]).toMatchObject({ source: 'event', mine: false })
  })

  it('keeps the newest entries when there are more than the limit and says so', () => {
    const messages = Array.from({ length: 12 }, (_, i) => msg(`m${String(i).padStart(2, '0')}`, `2026-12-03T10:${String(i).padStart(2, '0')}:00.000000`))
    const r = mergeConversation([], messages, 'u-x', 5)
    expect(r.total).toBe(12)
    expect(r.truncated).toBe(true)
    expect(r.entries.map((e) => e.id)).toEqual(['m07', 'm08', 'm09', 'm10', 'm11'])
    expect(mergeConversation([], messages, 'u-x', 12).truncated).toBe(false)
  })

  it('counts as unread only what other people wrote after the viewer last opened it', () => {
    const { entries } = mergeConversation(
      [ev('e1', '2026-12-03T10:30:00.000000')],
      [msg('m1', '2026-12-03T10:00:00.000000', 'u-b'), msg('m2', '2026-12-03T11:00:00.000000', 'u-b'), msg('m3', '2026-12-03T12:00:00.000000', 'u-a')],
      'u-a',
    )
    // never opened: every message of someone else counts, the viewer's own and the events do not
    expect(countUnread(entries, 'u-a', null)).toBe(2)
    // opened between the two: only the later one
    expect(countUnread(entries, 'u-a', '2026-12-03T10:15:00.000000')).toBe(1)
    // opened exactly when a message was written: that one is read
    expect(countUnread(entries, 'u-a', '2026-12-03T11:00:00.000000')).toBe(0)
    expect(countUnread(entries, 'u-a', '2026-12-03T23:00:00.000000')).toBe(0)
  })
})

// ── the resolvers, against real Postgres ──────────────────────────────────────────────────────────────────────────────

describe('a purchase order conversation', () => {
  it('lets the organizer write, and shows the message with who wrote it and that it is theirs', async () => {
    const poId = await makePO()
    const sent = await post('purchase_order', poId, '  The vendor can deliver on Sunday.  ', ctxFor('organizer'))
    expect(sent).toMatchObject({ source: 'message', kind: 'message', body: 'The vendor can deliver on Sunday.', mine: true, author_id: userIds.organizer })
    expect(sent.author_name).toBeTruthy()

    const conv = (await conversation('purchase_order', poId, ctxFor('organizer')))!
    expect(conv.entries).toHaveLength(1)
    expect(conv.entries[0]).toMatchObject({ id: sent.id, source: 'message', body: 'The vendor can deliver on Sunday.', mine: true })
    expect(conv.truncated).toBe(false)
    expect(conv.total).toBe(1)
  })

  it('refuses a caller who cannot open the purchase order, writes nothing, and shows them nothing', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'visible to the organizer only', ctxFor('organizer'))
    await expect(post('purchase_order', poId, 'should not land', ctxFor('stranger'))).rejects.toThrow(/not authorized/i)
    expect(await conversation('purchase_order', poId, ctxFor('stranger'))).toBeNull()
    expect(await messageCount(poId)).toBe(1)
    expect(await markRead('purchase_order', poId, ctxFor('stranger'))).toBe(false)
    expect((await pool.query(`SELECT 1 FROM document_message_reads WHERE user_id=$1`, [userIds.stranger])).rows).toHaveLength(0)
  })

  it('lets an administrator in', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'from the organizer', ctxFor('organizer'))
    const conv = (await conversation('purchase_order', poId, adminCtx()))!
    expect(conv.entries).toHaveLength(1)
    const sent = await post('purchase_order', poId, 'from the admin', adminCtx())
    expect(sent.mine).toBe(true)
  })

  it('gives another company nothing: no read, no write, nothing stored', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'ours', ctxFor('organizer'))
    expect(await conversation('purchase_order', poId, foreignAdminCtx())).toBeNull()
    await expect(post('purchase_order', poId, 'theirs', foreignAdminCtx())).rejects.toThrow(/document not found/i)
    expect(await markRead('purchase_order', poId, foreignAdminCtx())).toBe(false)
    expect(await messageCount(poId)).toBe(1)
  })

  it("keeps the log's events and an old free note in the feed, in time order with the messages", async () => {
    const poId = await makePO()
    await pool.query(
      `INSERT INTO po_approval_log (po_id, from_status, to_status, actor_id, action, notes, created_at) VALUES
         ($1,'draft','pending_approval',$2,'submit',NULL, NOW() - interval '3 hours'),
         ($1,'pending_approval','pending_approval',$2,'note','Old free note', NOW() - interval '2 hours'),
         ($1,'pending_approval','draft',$3,'reject','Prices look wrong', NOW() - interval '30 minutes')`,
      [poId, userIds.organizer, userIds.admin],
    )
    await pool.query(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, author_id, body, created_at)
       VALUES ($1,'purchase_order',$2,$3,'Checked with the vendor', NOW() - interval '1 hour')`,
      [COMPANY_ID, poId, userIds.organizer],
    )
    const conv = (await conversation('purchase_order', poId, ctxFor('organizer')))!
    expect(conv.entries.map((e) => [e.source, e.action, e.body])).toEqual([
      ['event', 'submit', null],
      ['message', null, 'Old free note'],
      ['message', null, 'Checked with the vendor'],
      ['event', 'reject', 'Prices look wrong'],
    ])
    expect(conv.entries[1]!.mine).toBe(true)
    expect(conv.entries[3]!.mine).toBe(false)
  })

  it('points a message at a line of this purchase order and keeps the label', async () => {
    const poId = await makePO()
    const lineId = await addPOLine(poId)
    const sent = await post('purchase_order', poId, 'About this one', ctxFor('organizer'), lineId)
    expect(sent.po_line_id).toBe(lineId)
    expect(sent.line_label).toBe('Line 1 · Cable duct 20 mm')
    // the label is a copy: it still says which line it was after the line is gone
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [lineId])
    const conv = (await conversation('purchase_order', poId, ctxFor('organizer')))!
    expect(conv.entries[0]).toMatchObject({ po_line_id: null, line_label: 'Line 1 · Cable duct 20 mm' })
  })

  it("refuses a line that belongs to another purchase order, and a malformed line id, writing nothing", async () => {
    const poId = await makePO()
    const otherPo = await makePO()
    const otherLine = await addPOLine(otherPo)
    await expect(post('purchase_order', poId, 'wrong line', ctxFor('organizer'), otherLine)).rejects.toThrow(/not on this document/i)
    await expect(post('purchase_order', poId, 'bad id', ctxFor('organizer'), 'not-a-uuid')).rejects.toThrow(/not on this document/i)
    expect(await messageCount(poId)).toBe(0)
  })
})

describe('a requisition conversation', () => {
  it('follows the requisition page: a company user may read and write, as on requisition(id)', async () => {
    const req = await makeRequisition()
    const sent = await post('requisition', req.id, 'Please check line 2', ctxFor('stranger'))
    expect(sent.mine).toBe(true)
    const conv = (await conversation('requisition', req.id, ctxFor('organizer')))!
    expect(conv.entries.some((e) => e.source === 'message' && e.body === 'Please check line 2' && e.mine === false)).toBe(true)
    // every row of the requisition's own log is in the feed as an event, none dropped and none added
    const logged = Number(
      (await pool.query(`SELECT COUNT(*)::int AS n FROM requisition_approval_log WHERE requisition_id=$1`, [req.id])).rows[0].n,
    )
    expect(conv.entries.filter((e) => e.source === 'event')).toHaveLength(logged)
  })

  it('gives another company nothing', async () => {
    const req = await makeRequisition()
    expect(await conversation('requisition', req.id, foreignAdminCtx())).toBeNull()
    await expect(post('requisition', req.id, 'x', foreignAdminCtx())).rejects.toThrow(/document not found/i)
    expect(await messageCount(req.id)).toBe(0)
  })

  it('points at a line of this requisition and refuses a line of another one', async () => {
    const a = await makeRequisition(2)
    const b = await makeRequisition(1)
    const sent = await post('requisition', a.id, 'About item 2', ctxFor('organizer'), a.lineIds[1])
    expect(sent.line_label).toBe('Line 2 · Item 2')
    await expect(post('requisition', a.id, 'wrong', ctxFor('organizer'), b.lineIds[0]!)).rejects.toThrow(/not on this document/i)
    expect(await messageCount(a.id)).toBe(1)
  })

  it('shows the requisition approval log as events beside the messages', async () => {
    const req = await makeRequisition()
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, action, actor_id, notes, created_at)
       VALUES ($1,'pending_approval','draft','reject_approval',$2,'Two prices do not match', NOW() - interval '2 hours')`,
      [req.id, userIds.admin],
    )
    await pool.query(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, author_id, body, created_at)
       VALUES ($1,'requisition',$2,$3,'The price is the new November price', NOW() - interval '1 hour')`,
      [COMPANY_ID, req.id, userIds.organizer],
    )
    const conv = (await conversation('requisition', req.id, ctxFor('organizer')))!
    const mine = conv.entries.filter((e) => e.action === 'reject_approval' || e.body === 'The price is the new November price')
    expect(mine.map((e) => [e.source, e.body])).toEqual([
      ['event', 'Two prices do not match'],
      ['message', 'The price is the new November price'],
    ])
  })
})

describe('what is refused before anything is read or written', () => {
  it('refuses an empty or too long message, even for a document that does not exist (the text is judged first)', async () => {
    const poId = await makePO()
    await expect(post('purchase_order', poId, '   ', ctxFor('organizer'))).rejects.toThrow(/write a message/i)
    await expect(post('purchase_order', '00000000-0000-0000-0000-000000000000', ' ', ctxFor('organizer'))).rejects.toThrow(/write a message/i)
    await expect(post('purchase_order', poId, 'a'.repeat(2001), ctxFor('organizer'))).rejects.toThrow(/2,001 characters/)
    expect(await messageCount(poId)).toBe(0)
  })

  it('answers "no such document" for an id that is not an id or an unknown document, not a database error', async () => {
    expect(await conversation('requisition', 'not-a-uuid', adminCtx())).toBeNull()
    expect(await conversation('purchase_order', '00000000-0000-0000-0000-000000000000', adminCtx())).toBeNull()
    await expect(post('requisition', 'not-a-uuid', 'x', adminCtx())).rejects.toThrow(/document not found/i)
    expect(await markRead('purchase_order', 'not-a-uuid', adminCtx())).toBe(false)
  })

  it('refuses an unknown document type', async () => {
    const poId = await makePO()
    await expect(conversation('invoice', poId, adminCtx())).rejects.toThrow(/unknown document type/i)
    await expect(post('invoice', poId, 'x', adminCtx())).rejects.toThrow(/unknown document type/i)
  })

  it('refuses a call with no session', async () => {
    const poId = await makePO()
    expect(await Q.documentConversation(null, { docType: 'purchase_order', docId: poId }, { auth: null })).toBeNull()
    await expect(M.postDocumentMessage(null, { docType: 'purchase_order', docId: poId, body: 'x' }, { auth: null })).rejects.toThrow(/unauthorized/i)
    await expect(M.markConversationRead(null, { docType: 'purchase_order', docId: poId }, { auth: null })).rejects.toThrow(/unauthorized/i)
  })
})

describe('unread', () => {
  it('counts what others wrote since the caller last opened it, and starts again from zero when they open it', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'one', ctxFor('organizer'))
    await post('purchase_order', poId, 'two', ctxFor('organizer'))
    // the admin has never opened it: both count; the organizer's own messages never count for the organizer
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(2)
    expect((await conversation('purchase_order', poId, ctxFor('organizer')))!.unread).toBe(0)

    expect(await markRead('purchase_order', poId, adminCtx())).toBe(true)
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)

    await new Promise((r) => setTimeout(r, 20))
    await post('purchase_order', poId, 'three', ctxFor('organizer'))
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(1)
    // opening twice keeps one row per person and conversation
    await markRead('purchase_order', poId, adminCtx())
    await markRead('purchase_order', poId, adminCtx())
    expect(
      Number((await pool.query(`SELECT COUNT(*)::int AS n FROM document_message_reads WHERE user_id=$1 AND doc_id=$2`, [userIds.admin, poId])).rows[0].n),
    ).toBe(1)
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
  })

  it("does not count the log's events or a free note of the caller's own", async () => {
    const poId = await makePO()
    await pool.query(
      `INSERT INTO po_approval_log (po_id, from_status, to_status, actor_id, action, notes) VALUES
         ($1,'draft','pending_approval',$2,'submit',NULL), ($1,'pending_approval','pending_approval',$3,'note','my own note')`,
      [poId, userIds.organizer, userIds.admin],
    )
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
    // someone else's free note does count
    expect((await conversation('purchase_order', poId, ctxFor('organizer')))!.unread).toBe(1)
  })

  it('is also answered by the summary the tab badge uses, with the same number, and null where the feed is null', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'one', ctxFor('organizer'))
    await post('purchase_order', poId, 'two', ctxFor('organizer'))
    const summary = (ctx: TestCtx) =>
      Q.documentConversationSummary(null, { docType: 'purchase_order', docId: poId }, ctx) as Promise<{ unread: number } | null>
    expect(await summary(adminCtx())).toMatchObject({ unread: 2 })
    expect(await summary(ctxFor('organizer'))).toMatchObject({ unread: 0 })
    await markRead('purchase_order', poId, adminCtx())
    expect(await summary(adminCtx())).toMatchObject({ unread: 0 })
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
    // a caller who may not open it, another company, a malformed id and no session all get null
    expect(await summary(ctxFor('stranger'))).toBeNull()
    expect(await summary(foreignAdminCtx())).toBeNull()
    expect(await Q.documentConversationSummary(null, { docType: 'purchase_order', docId: 'nope' }, adminCtx())).toBeNull()
    expect(await Q.documentConversationSummary(null, { docType: 'purchase_order', docId: poId }, { auth: null })).toBeNull()
    await expect(Q.documentConversationSummary(null, { docType: 'invoice', docId: poId }, adminCtx())).rejects.toThrow(/unknown document type/i)
  })

  it('is kept per person: one person opening it does not clear it for another', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'hello', ctxFor('organizer'))
    await markRead('purchase_order', poId, adminCtx())
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
    // a second person who can open the same purchase order (the stranger acting as an administrator) still has it unread
    const second = ctxFor('stranger', 'system_admin')
    expect((await conversation('purchase_order', poId, second))!.unread).toBe(1)
    // and the first person's mark is the first person's: the second opening it does not move it
    await markRead('purchase_order', poId, second)
    expect((await conversation('purchase_order', poId, second))!.unread).toBe(0)
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
  })

  it('keeps a read mark filed under another company out of this one', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'hello', ctxFor('organizer'))
    // a stray "opened" row for the same person and document under ANOTHER company must not clear the unread count here
    await pool.query(
      `INSERT INTO document_message_reads (user_id, doc_type, doc_id, company_id, last_read_at)
       VALUES ($1,'purchase_order',$2,$3, NOW() + interval '1 hour')`,
      [userIds.admin, poId, OTHER_COMPANY_ID],
    )
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(1)
  })

  it('does not show a message filed under another company on the same document id', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'ours', ctxFor('organizer'))
    await pool.query(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body)
       VALUES ($1,'purchase_order',$2,'message',$3,'not ours')`,
      [OTHER_COMPANY_ID, poId, userIds.foreignadmin],
    )
    const r = (await conversation('purchase_order', poId, adminCtx()))!
    expect(r.entries.map((e) => e.body)).toEqual(['ours'])
    expect(r.unread).toBe(1)
  })
})

describe('the document number a detached window names itself with', () => {
  const numberOf = async (docType: string, docId: string, ctx: TestCtx) =>
    ((await Q.documentConversation(null, { docType, docId }, ctx)) as { doc_number: string | null }).doc_number

  it('is the purchase order number', async () => {
    const poId = await makePO()
    const expected = (await pool.query<{ po_number: string }>(`SELECT po_number FROM purchase_orders WHERE id=$1`, [poId])).rows[0]!.po_number
    expect(await numberOf('purchase_order', poId, adminCtx())).toBe(expected)
  })

  it('is the requisition number', async () => {
    const { id } = await makeRequisition()
    const expected = (await pool.query<{ requisition_number: string }>(`SELECT requisition_number FROM requisitions WHERE id=$1`, [id])).rows[0]!.requisition_number
    expect(await numberOf('requisition', id, adminCtx())).toBe(expected)
  })

  it('is asked for through the real schema', async () => {
    const poId = await makePO()
    const res = await server.executeOperation(
      { query: 'query($id: ID!) { documentConversation(docType: "purchase_order", docId: $id) { doc_number } }', variables: { id: poId } },
      { contextValue: adminCtx() },
    )
    if (res.body.kind !== 'single') throw new Error('kind')
    expect(res.body.singleResult.errors).toBeUndefined()
    expect((res.body.singleResult.data as { documentConversation: { doc_number: string } }).documentConversation.doc_number).toMatch(/^DOCCONVTEST-PO-/)
  })
})

describe('a long conversation', () => {
  it('returns the newest entries, says it was cut, and still counts every unread message', async () => {
    const poId = await makePO()
    const total = CONVERSATION_LIMIT + 7
    await pool.query(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, author_id, body, created_at)
       SELECT $1, 'purchase_order', $2, $3, 'message ' || g, NOW() - make_interval(secs => ($4 - g))
       FROM generate_series(1, $4) AS g`,
      [COMPANY_ID, poId, userIds.organizer, total],
    )
    const conv = (await conversation('purchase_order', poId, adminCtx()))!
    expect(conv.total).toBe(total)
    expect(conv.truncated).toBe(true)
    expect(conv.entries).toHaveLength(CONVERSATION_LIMIT)
    expect(conv.entries[0]!.body).toBe(`message ${total - CONVERSATION_LIMIT + 1}`)
    expect(conv.entries.at(-1)!.body).toBe(`message ${total}`)
    expect(conv.unread).toBe(total)
  })
})

describe('a message cannot be changed', () => {
  it('is refused by the database when someone tries to edit one', async () => {
    const poId = await makePO()
    const sent = await post('purchase_order', poId, 'original', ctxFor('organizer'))
    await expect(pool.query(`UPDATE document_messages SET body='changed' WHERE id=$1`, [sent.id])).rejects.toThrow(/cannot be changed/i)
    expect((await pool.query(`SELECT body FROM document_messages WHERE id=$1`, [sent.id])).rows[0].body).toBe('original')
  })

  it('lets a line be deleted (the foreign key clears the pointer) but refuses any other change in the same statement', async () => {
    const poId = await makePO()
    const lineId = await addPOLine(poId)
    const sent = await post('purchase_order', poId, 'about the line', ctxFor('organizer'), lineId)
    // clearing the pointer AND changing something else is a change, not the foreign key's own action
    await expect(
      pool.query(`UPDATE document_messages SET po_line_id=NULL, body='changed' WHERE id=$1`, [sent.id]),
    ).rejects.toThrow(/cannot be changed/i)
    await expect(
      pool.query(`UPDATE document_messages SET po_line_id=NULL, line_label='another label' WHERE id=$1`, [sent.id]),
    ).rejects.toThrow(/cannot be changed/i)
    // pointing a message at a different line is a change too
    const other = await addPOLine(poId, 2)
    await expect(pool.query(`UPDATE document_messages SET po_line_id=$2 WHERE id=$1`, [sent.id, other])).rejects.toThrow(
      /cannot be changed/i,
    )
    // the real thing: deleting the line works and the message keeps its text and label
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [lineId])
    const row = (await pool.query(`SELECT body, line_label, po_line_id FROM document_messages WHERE id=$1`, [sent.id])).rows[0]
    expect(row).toEqual({ body: 'about the line', line_label: 'Line 1 · Cable duct 20 mm', po_line_id: null })
  })

  it('is refused by the database when the body is only spaces', async () => {
    const poId = await makePO()
    await expect(
      pool.query(`INSERT INTO document_messages (company_id, doc_type, doc_id, author_id, body) VALUES ($1,'purchase_order',$2,$3,'   ')`, [COMPANY_ID, poId, userIds.organizer]),
    ).rejects.toThrow()
  })
})

describe('through the real schema, with the fields the page asks for', () => {
  const READ = `query($t: String!, $id: ID!) {
    documentConversation(docType: $t, docId: $id) {
      total truncated unread
      entries { id source kind action from_status to_status author_id author_name author_position body po_line_id line_label created_at mine }
    }
  }`
  const WRITE = `mutation($t: String!, $id: ID!, $b: String!, $l: ID) {
    postDocumentMessage(docType: $t, docId: $id, body: $b, lineId: $l) { id source kind body line_label created_at mine author_name }
  }`
  const READMARK = `mutation($t: String!, $id: ID!) { markConversationRead(docType: $t, docId: $id) }`

  async function run<T>(query: string, variables: Record<string, unknown>, ctx: TestCtx): Promise<{ data?: T; errors?: readonly { message: string }[] }> {
    const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
    if (res.body.kind !== 'single') throw new Error('expected a single result')
    return res.body.singleResult as { data?: T; errors?: readonly { message: string }[] }
  }

  it('writes, reads and marks read with the selection sets the page sends', async () => {
    const poId = await makePO()
    const lineId = await addPOLine(poId)
    const w = await run<{ postDocumentMessage: { body: string; line_label: string; mine: boolean } }>(
      WRITE,
      { t: 'purchase_order', id: poId, b: 'Through the schema', l: lineId },
      ctxFor('organizer'),
    )
    expect(w.errors).toBeUndefined()
    expect(w.data!.postDocumentMessage).toMatchObject({ body: 'Through the schema', line_label: 'Line 1 · Cable duct 20 mm', mine: true })

    const r = await run<{ documentConversation: Conversation }>(READ, { t: 'purchase_order', id: poId }, adminCtx())
    expect(r.errors).toBeUndefined()
    expect(r.data!.documentConversation.entries).toHaveLength(1)
    expect(r.data!.documentConversation.unread).toBe(1)

    const m = await run<{ markConversationRead: boolean }>(READMARK, { t: 'purchase_order', id: poId }, adminCtx())
    expect(m.errors).toBeUndefined()
    expect(m.data!.markConversationRead).toBe(true)
  })

  it('answers null (not an error) for a conversation the caller may not open', async () => {
    const poId = await makePO()
    const r = await run<{ documentConversation: Conversation | null }>(READ, { t: 'purchase_order', id: poId }, ctxFor('stranger'))
    expect(r.errors).toBeUndefined()
    expect(r.data!.documentConversation).toBeNull()
  })
})
