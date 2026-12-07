// Conversation per requisition and per purchase order, phase 2a (migration 347): questions, who may be asked, notices.
//
// Two layers like the phase 1 file: the rules in lib/documentConversation.ts on their own (a question's status, who may
// answer or close it, the open-question counts, who a plain message tells), then the real resolvers and schema against
// Postgres (ask, answer, close and every refusal leaving nothing written, the list of people who may be asked, the notices
// in service_outbox, the database's own constraints).
//
// People: the organizer of a purchase order (a plain company user who can open it), a stranger (a company user who cannot
// open a purchase order but can open any requisition), an administrator, an administrator of another company.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  NOTICE_RECENT_SPEAKERS,
  checkWrittenText,
  mergeConversation,
  messageRecipients,
  questionCounts,
  type MessageRow,
} from '../src/lib/documentConversation.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'doc-conv-q-test-'
const PO_PREFIX = 'DOCCONVQ-PO-'
const BRANCH_NAME = 'DOCCONVQ-Branch'

type Who = 'organizer' | 'stranger' | 'admin' | 'foreignadmin' | 'speaker' | 'norole'
const WHO: Who[] = ['organizer', 'stranger', 'admin', 'foreignadmin', 'speaker', 'norole']
const userIds = {} as Record<Who, string>
let branchId: string

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'doc-conv-q-test' },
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
  author_id: string | null
  body: string | null
  po_line_id: string | null
  line_label: string | null
  mine: boolean | null
  asked_user_id: string | null
  asked_name: string | null
  reply_to_id: string | null
  question_status: string | null
  can_answer: boolean | null
  can_close: boolean | null
}
interface Conversation {
  entries: Entry[]
  unread: number
  open_questions: number
  my_open_questions: number
}
interface Person {
  id: string
  name: string
  detail: string | null
}

const conversation = (docType: string, docId: string, ctx: TestCtx) =>
  Q.documentConversation(null, { docType, docId }, ctx) as Promise<Conversation | null>
const summary = (docType: string, docId: string, ctx: TestCtx) =>
  Q.documentConversationSummary(null, { docType, docId }, ctx) as Promise<{
    unread: number
    open_questions: number
    my_open_questions: number
  } | null>
const people = (docType: string, docId: string, ctx: TestCtx) =>
  Q.conversationParticipants(null, { docType, docId }, ctx) as Promise<Person[] | null>
const ask = (docType: string, docId: string, askedUserId: string, body: string, ctx: TestCtx, lineId?: string) =>
  M.askQuestion(null, { docType, docId, askedUserId, body, lineId }, ctx) as Promise<Entry>
const answer = (questionId: string, body: string, ctx: TestCtx) =>
  M.answerQuestion(null, { questionId, body }, ctx) as Promise<Entry>
const close = (questionId: string, reason: string, ctx: TestCtx) =>
  M.closeQuestion(null, { questionId, reason }, ctx) as Promise<Entry>
const post = (docType: string, docId: string, body: string, ctx: TestCtx) =>
  M.postDocumentMessage(null, { docType, docId, body }, ctx) as Promise<Entry>

async function makePO(): Promise<string> {
  const poNumber = `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const r = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,'draft','IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, poNumber, userIds.organizer],
  )
  return r.rows[0]!.id
}

async function makeRequisition(lines = 1): Promise<{ id: string; lineIds: string[] }> {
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
  await pool.query(`UPDATE requisitions SET organizer_id=$2 WHERE id=$1`, [created.id, userIds.organizer])
  return { id: created.id, lineIds: l.rows.map((r) => r.id) }
}

async function addPOLine(poId: string): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO po_lines (po_id, line_number, description, qty_ordered, unit_price, total_price) VALUES ($1,1,'Cable duct 20 mm',3,10,30) RETURNING id`,
    [poId],
  )
  return r.rows[0]!.id
}

const rowCount = async (docId: string) =>
  Number((await pool.query(`SELECT COUNT(*)::int AS n FROM document_messages WHERE doc_id=$1`, [docId])).rows[0].n)

interface Notice {
  event_type: string
  payload: Record<string, unknown>
}
async function notices(docId: string): Promise<Notice[]> {
  const r = await pool.query<Notice>(
    `SELECT event_type, payload FROM service_outbox
     WHERE service='notifications' AND (payload->>'poId' = $1 OR payload->>'requisitionId' = $1)
       AND (event_type LIKE '%CONVERSATION%' OR event_type LIKE '%QUESTION%')
     ORDER BY id`,
    [docId],
  )
  return r.rows
}
const noticeTo = (rows: Notice[], who: Who) => rows.filter((n) => n.payload['userId'] === userIds[who])

async function cleanup(): Promise<void> {
  const ids = Object.values(userIds).filter(Boolean)
  await pool.query(`DELETE FROM document_message_reads WHERE user_id = ANY($1)`, [ids])
  await pool.query(`DELETE FROM document_messages WHERE company_id = ANY($1) AND author_id = ANY($2)`, [
    [COMPANY_ID, OTHER_COMPANY_ID],
    ids,
  ])
  await pool.query(
    `DELETE FROM service_outbox WHERE service='notifications' AND (event_type LIKE '%CONVERSATION%' OR event_type LIKE '%QUESTION%') AND payload->>'userId' = ANY($1::text[])`,
    [ids],
  )
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2)`, [
    COMPANY_ID,
    `${PO_PREFIX}%`,
  ])
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2)`, [
    COMPANY_ID,
    `${PO_PREFIX}%`,
  ])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`, [COMPANY_ID, `${PO_PREFIX}%`])
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2)`
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM requisitions WHERE id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM company_branches WHERE company_id=$1 AND name=$2`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id = ANY($1)`, [ids])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'test-hash-not-used',$2,'Tester')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = true RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`, who],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  const roles: [Who, string, string, string][] = [
    ['organizer', COMPANY_ID, 'module_user', 'procurement'],
    ['stranger', COMPANY_ID, 'module_user', 'procurement'],
    ['speaker', COMPANY_ID, 'module_user', 'procurement'],
    ['admin', COMPANY_ID, 'system_admin', 'all'],
    ['foreignadmin', OTHER_COMPANY_ID, 'system_admin', 'all'],
  ]
  for (const [who, company, role, module] of roles) {
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,$4)`, [
      userIds[who],
      company,
      role,
      module,
    ])
  }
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

const msg = (over: Partial<MessageRow> & Pick<MessageRow, 'id' | 'sort_key'>): MessageRow => ({
  kind: 'message',
  body: 'text',
  author_id: 'u-author',
  author_name: 'Author',
  po_line_id: null,
  line_label: null,
  created_at: '2026-12-05 10:00:00+00',
  asked_user_id: null,
  asked_name: null,
  reply_to_id: null,
  ...over,
})
const question = (id: string, sort: string, asked = 'u-asked') =>
  msg({ id, sort_key: sort, kind: 'question', asked_user_id: asked, asked_name: 'Asked' })

describe('the rules: a question and what settles it', () => {
  it('is open until an answer or a closure points at it', () => {
    const open = mergeConversation([], [question('q1', '2026-12-05T10:00:00.000000')], 'u-x').entries[0]!
    expect(open).toMatchObject({ kind: 'question', question_status: 'open' })
    const answered = mergeConversation(
      [],
      [question('q1', '2026-12-05T10:00:00.000000'), msg({ id: 'a1', sort_key: '2026-12-05T11:00:00.000000', kind: 'answer', reply_to_id: 'q1' })],
      'u-x',
    )
    expect(answered.entries.find((e) => e.id === 'q1')!.question_status).toBe('answered')
    const closed = mergeConversation(
      [],
      [question('q1', '2026-12-05T10:00:00.000000'), msg({ id: 'c1', sort_key: '2026-12-05T11:00:00.000000', kind: 'closure', reply_to_id: 'q1' })],
      'u-x',
    )
    expect(closed.entries.find((e) => e.id === 'q1')!.question_status).toBe('closed')
  })

  it('gives the answer or closure row itself no status, and an ordinary message none either', () => {
    const r = mergeConversation(
      [],
      [
        msg({ id: 'm1', sort_key: '2026-12-05T09:00:00.000000' }),
        question('q1', '2026-12-05T10:00:00.000000'),
        msg({ id: 'a1', sort_key: '2026-12-05T11:00:00.000000', kind: 'answer', reply_to_id: 'q1' }),
      ],
      'u-x',
    )
    expect(r.entries.find((e) => e.id === 'm1')).toMatchObject({ question_status: null, can_answer: null, can_close: null })
    expect(r.entries.find((e) => e.id === 'a1')).toMatchObject({ question_status: null, can_answer: null, can_close: null, reply_to_id: 'q1' })
  })

  it('lets only the person asked answer, and only while it is open', () => {
    const rows = [question('q1', '2026-12-05T10:00:00.000000', 'u-asked')]
    expect(mergeConversation([], rows, 'u-asked').entries[0]!.can_answer).toBe(true)
    expect(mergeConversation([], rows, 'u-other').entries[0]!.can_answer).toBe(false)
    // an administrator is not the person asked
    expect(mergeConversation([], rows, 'u-admin', 500, true).entries[0]!.can_answer).toBe(false)
    const settled = [...rows, msg({ id: 'a1', sort_key: '2026-12-05T11:00:00.000000', kind: 'answer', reply_to_id: 'q1' })]
    expect(mergeConversation([], settled, 'u-asked').entries.find((e) => e.id === 'q1')!.can_answer).toBe(false)
  })

  it('lets only an administrator close it, and only while it is open', () => {
    const rows = [question('q1', '2026-12-05T10:00:00.000000')]
    expect(mergeConversation([], rows, 'u-x', 500, true).entries[0]!.can_close).toBe(true)
    expect(mergeConversation([], rows, 'u-x', 500, false).entries[0]!.can_close).toBe(false)
    // not even the person who asked, and not the person asked
    expect(mergeConversation([], rows, 'u-asked').entries[0]!.can_close).toBe(false)
    const closed = [...rows, msg({ id: 'c1', sort_key: '2026-12-05T11:00:00.000000', kind: 'closure', reply_to_id: 'q1' })]
    expect(mergeConversation([], closed, 'u-x', 500, true).entries.find((e) => e.id === 'q1')!.can_close).toBe(false)
  })

  it('carries who was asked, by id and by name', () => {
    const e = mergeConversation([], [question('q1', '2026-12-05T10:00:00.000000', 'u-asked')], 'u-x').entries[0]!
    expect(e).toMatchObject({ asked_user_id: 'u-asked', asked_name: 'Asked' })
  })

  it('counts open questions, and those waiting for the viewer, and nothing that is answered or closed', () => {
    const rows = [
      question('q1', '2026-12-05T10:00:00.000000', 'u-me'),
      question('q2', '2026-12-05T10:01:00.000000', 'u-other'),
      question('q3', '2026-12-05T10:02:00.000000', 'u-me'),
      msg({ id: 'a3', sort_key: '2026-12-05T11:00:00.000000', kind: 'answer', reply_to_id: 'q3' }),
      question('q4', '2026-12-05T10:03:00.000000', 'u-me'),
      msg({ id: 'c4', sort_key: '2026-12-05T11:00:00.000000', kind: 'closure', reply_to_id: 'q4' }),
      msg({ id: 'm1', sort_key: '2026-12-05T10:04:00.000000' }),
    ]
    const entries = mergeConversation([], rows, 'u-me').entries
    expect(questionCounts(entries, 'u-me')).toEqual({ open: 2, mine: 1 })
    expect(questionCounts(entries, 'u-other')).toEqual({ open: 2, mine: 1 })
    expect(questionCounts(entries, 'u-nobody')).toEqual({ open: 2, mine: 0 })
  })

  it('judges an answer or a reason like a message, with a sentence for what was being written', () => {
    expect(checkWrittenText('  yes  ', 'answer')).toBe('yes')
    expect(() => checkWrittenText('   ', 'message')).toThrow(/write a message first/i)
    expect(() => checkWrittenText('', 'answer')).toThrow(/write your answer first/i)
    expect(() => checkWrittenText(undefined, 'reason')).toThrow(/reason for closing/i)
    expect(() => checkWrittenText('a'.repeat(2001), 'answer')).toThrow(/2,001 characters/)
    expect(checkWrittenText('a'.repeat(2000), 'reason')).toHaveLength(2000)
  })
})

describe('the rules: who a plain message tells', () => {
  const base = { authorId: 'a', organizerId: 'o', creatorId: 'c', speakers: [] as string[] }

  it('tells the organizer and the creator, never the author, each once', () => {
    expect(messageRecipients(base)).toEqual(['o', 'c'])
    expect(messageRecipients({ ...base, authorId: 'o' })).toEqual(['c'])
    expect(messageRecipients({ ...base, creatorId: 'o' })).toEqual(['o'])
    expect(messageRecipients({ ...base, organizerId: null, creatorId: null })).toEqual([])
  })

  it('adds the last few other people who spoke, newest first, and never the author', () => {
    expect(NOTICE_RECENT_SPEAKERS).toBe(3)
    const r = messageRecipients({ ...base, speakers: ['s1', 's2', 'a', 's3', 's4', 's2'] })
    // newest first: s2, s4, s3 (the third distinct other speaker); s1 is too old; the author is skipped
    expect(r).toEqual(['o', 'c', 's2', 's4', 's3'])
  })

  it('does not tell somebody twice when they are the organizer and also spoke', () => {
    expect(messageRecipients({ ...base, speakers: ['o', 's1'] })).toEqual(['o', 'c', 's1'])
  })
})

// ── ask ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('asking a question', () => {
  it('puts a question to the organizer of a purchase order, with who is asked and what the asker may do', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, '  Why this vendor?  ', adminCtx())
    expect(q).toMatchObject({
      kind: 'question',
      source: 'message',
      body: 'Why this vendor?',
      asked_user_id: userIds.organizer,
      question_status: 'open',
      mine: true,
      can_answer: false,
      can_close: true,
    })
    expect(q.asked_name).toMatch(/organizer/i)
    const row = (await pool.query(`SELECT kind, asked_user_id, author_id, reply_to_id FROM document_messages WHERE id=$1`, [q.id])).rows[0]
    expect(row).toMatchObject({ kind: 'question', asked_user_id: userIds.organizer, author_id: userIds.admin, reply_to_id: null })
  })

  it('puts a question on a requisition too', async () => {
    const { id } = await makeRequisition()
    const q = await ask('requisition', id, userIds.organizer, 'Is this the right branch?', adminCtx())
    expect(q).toMatchObject({ kind: 'question', question_status: 'open' })
  })

  it('shows the question to the person asked, who may answer it, and to nobody else as answerable', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    const asked = (await conversation('purchase_order', poId, ctxFor('organizer')))!.entries.find((e) => e.id === q.id)!
    expect(asked).toMatchObject({ question_status: 'open', can_answer: true, can_close: false, mine: false })
    const admin = (await conversation('purchase_order', poId, adminCtx()))!.entries.find((e) => e.id === q.id)!
    expect(admin).toMatchObject({ can_answer: false, can_close: true })
  })

  it('refuses an empty or too long text before anything is read, and writes nothing', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.organizer, '   ', adminCtx())).rejects.toThrow(/write a message/i)
    await expect(ask('purchase_order', poId, userIds.organizer, 'a'.repeat(2001), adminCtx())).rejects.toThrow(/2,001 characters/)
    // even for a document that does not exist the text is judged first
    await expect(ask('purchase_order', '00000000-0000-0000-0000-000000000000', userIds.organizer, ' ', adminCtx())).rejects.toThrow(
      /write a message/i,
    )
    expect(await rowCount(poId)).toBe(0)
  })

  it('refuses asking yourself, an unknown or malformed person, and nobody', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.admin, 'Me?', adminCtx())).rejects.toThrow(/cannot ask yourself/i)
    await expect(ask('purchase_order', poId, '00000000-0000-0000-0000-000000000000', 'Who?', adminCtx())).rejects.toThrow(/cannot be asked/i)
    await expect(ask('purchase_order', poId, 'not-a-uuid', 'Who?', adminCtx())).rejects.toThrow(/choose who to ask/i)
    await expect(ask('purchase_order', poId, '', 'Who?', adminCtx())).rejects.toThrow(/choose who to ask/i)
    expect(await rowCount(poId)).toBe(0)
  })

  it('refuses a person who cannot open the purchase order, even though they are in the company', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.stranger, 'Can you see this?', adminCtx())).rejects.toThrow(/cannot be asked/i)
    expect(await rowCount(poId)).toBe(0)
  })

  it('refuses a person of another company', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.foreignadmin, 'Hello?', adminCtx())).rejects.toThrow(/cannot be asked/i)
    expect(await rowCount(poId)).toBe(0)
  })

  it('refuses a person who is not involved, although they could open a requisition', async () => {
    const { id } = await makeRequisition()
    // the stranger is a company user who can open any requisition, but nothing ties them to this one
    await expect(ask('requisition', id, userIds.stranger, 'Anything to add?', adminCtx())).rejects.toThrow(/cannot be asked/i)
    expect(await rowCount(id)).toBe(0)
  })

  it('refuses a person with no role in the company, even one who took part', async () => {
    const { id } = await makeRequisition()
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, actor_id, action, notes)
       VALUES ($1,'draft','inventory_check',$2,'submit',NULL)`,
      [id, userIds.norole],
    )
    await expect(ask('requisition', id, userIds.norole, 'Anything?', adminCtx())).rejects.toThrow(/cannot be asked/i)
    expect((await people('requisition', id, adminCtx()))!.map((p) => p.id)).not.toContain(userIds.norole)
    expect(await rowCount(id)).toBe(0)
  })

  it('accepts someone who took part in the log of a requisition', async () => {
    const { id } = await makeRequisition()
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, actor_id, action, notes)
       VALUES ($1,'draft','inventory_check',$2,'submit',NULL)`,
      [id, userIds.stranger],
    )
    const q = await ask('requisition', id, userIds.stranger, 'Anything to add?', adminCtx())
    expect(q.question_status).toBe('open')
  })

  it('gives a caller who cannot open the document nothing, and another company nothing', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.organizer, 'Hi', ctxFor('stranger'))).rejects.toThrow(/not authorized/i)
    await expect(ask('purchase_order', poId, userIds.organizer, 'Hi', foreignAdminCtx())).rejects.toThrow(/document not found/i)
    await expect(ask('purchase_order', 'nope', userIds.organizer, 'Hi', adminCtx())).rejects.toThrow(/document not found/i)
    await expect(
      M.askQuestion(null, { docType: 'purchase_order', docId: poId, askedUserId: userIds.organizer, body: 'Hi' }, { auth: null }),
    ).rejects.toThrow(/unauthorized/i)
    expect(await rowCount(poId)).toBe(0)
  })

  it('points a question at a line of this document and refuses a line of another one', async () => {
    const poId = await makePO()
    const lineId = await addPOLine(poId)
    const otherPo = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Is 3 right?', adminCtx(), lineId)
    expect(q).toMatchObject({ po_line_id: lineId, line_label: 'Line 1 · Cable duct 20 mm' })
    await expect(ask('purchase_order', otherPo, userIds.organizer, 'Is 3 right?', adminCtx(), lineId)).rejects.toThrow(/not on this document/i)
    expect(await rowCount(otherPo)).toBe(0)
  })
})

// ── the people who may be asked ───────────────────────────────────────────────────────────────────────────────────────

describe('the people who may be asked', () => {
  it('lists the organizer and the administrators of a purchase order, not the caller, and says why each is there', async () => {
    const poId = await makePO()
    const list = (await people('purchase_order', poId, ctxFor('organizer')))!
    const byId = new Map(list.map((p) => [p.id, p]))
    expect(byId.get(userIds.admin)).toMatchObject({ detail: 'Administrator' })
    expect(byId.has(userIds.organizer)).toBe(false)
    const asAdmin = (await people('purchase_order', poId, adminCtx()))!
    expect(asAdmin.find((p) => p.id === userIds.organizer)).toMatchObject({ detail: 'Organizer' })
    expect(asAdmin.find((p) => p.id === userIds.admin)).toBeUndefined()
  })

  it('leaves out a person who took part but cannot open the purchase order, and an administrator of another company', async () => {
    const poId = await makePO()
    await pool.query(
      `INSERT INTO po_approval_log (po_id, from_status, to_status, actor_id, action, notes)
       VALUES ($1,'draft','pending_approval',$2,'submit',NULL)`,
      [poId, userIds.stranger],
    )
    const list = (await people('purchase_order', poId, adminCtx()))!
    expect(list.map((p) => p.id)).not.toContain(userIds.stranger)
    expect(list.map((p) => p.id)).not.toContain(userIds.foreignadmin)
  })

  it('lists a person who took part in the log or wrote a message, once, in order of name', async () => {
    const { id } = await makeRequisition()
    await pool.query(
      `INSERT INTO requisition_approval_log (requisition_id, from_status, to_status, actor_id, action, notes)
       VALUES ($1,'draft','inventory_check',$2,'submit',NULL)`,
      [id, userIds.stranger],
    )
    await post('requisition', id, 'I looked at it', ctxFor('speaker'))
    const list = (await people('requisition', id, adminCtx()))!
    expect(list.filter((p) => p.id === userIds.stranger)).toHaveLength(1)
    expect(list.find((p) => p.id === userIds.stranger)).toMatchObject({ detail: 'Took part' })
    expect(list.find((p) => p.id === userIds.speaker)).toMatchObject({ detail: 'Took part' })
    const names = list.map((p) => p.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })))
  })

  it('lists exactly who ask accepts: everyone listed can be asked', async () => {
    const poId = await makePO()
    const list = (await people('purchase_order', poId, adminCtx()))!
    expect(list.length).toBeGreaterThan(0)
    for (const p of list) {
      const q = await ask('purchase_order', poId, p.id, `Question for ${p.name}`, adminCtx())
      expect(q.asked_user_id).toBe(p.id)
    }
  })

  it('gives null where the conversation is not open to the caller', async () => {
    const poId = await makePO()
    expect(await people('purchase_order', poId, ctxFor('stranger'))).toBeNull()
    expect(await people('purchase_order', poId, foreignAdminCtx())).toBeNull()
    expect(await people('purchase_order', 'nope', adminCtx())).toBeNull()
    expect(await Q.conversationParticipants(null, { docType: 'purchase_order', docId: poId }, { auth: null })).toBeNull()
  })
})

// ── answer ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('answering a question', () => {
  it('lets the person asked answer once, and the question reads as answered', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why this vendor?', adminCtx())
    const a = await answer(q.id, '  The other two were late  ', ctxFor('organizer'))
    expect(a).toMatchObject({ kind: 'answer', body: 'The other two were late', reply_to_id: q.id, mine: true, question_status: null })
    const feed = (await conversation('purchase_order', poId, adminCtx()))!.entries
    expect(feed.find((e) => e.id === q.id)).toMatchObject({ question_status: 'answered', can_answer: false, can_close: false })
    expect(feed.find((e) => e.id === a.id)).toMatchObject({ kind: 'answer', reply_to_id: q.id })
  })

  it('does not let an administrator, the asker or a bystander answer for them', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(answer(q.id, 'I will answer', adminCtx())).rejects.toThrow(/only the person asked/i)
    await expect(answer(q.id, 'Me too', ctxFor('speaker'))).rejects.toThrow(/question not found|only the person asked/i)
    expect(await rowCount(poId)).toBe(1)
  })

  it('refuses a second answer, and an answer to a closed question', async () => {
    const poId = await makePO()
    const q1 = await ask('purchase_order', poId, userIds.organizer, 'One?', adminCtx())
    await answer(q1.id, 'First', ctxFor('organizer'))
    await expect(answer(q1.id, 'Second', ctxFor('organizer'))).rejects.toThrow(/already been settled/i)
    const q2 = await ask('purchase_order', poId, userIds.organizer, 'Two?', adminCtx())
    await close(q2.id, 'No longer needed', adminCtx())
    await expect(answer(q2.id, 'Late', ctxFor('organizer'))).rejects.toThrow(/already been settled/i)
    // two questions, two settling rows, and nothing more
    expect(await rowCount(poId)).toBe(4)
  })

  it('does not let the person asked answer on a document they can no longer open', async () => {
    const poId = await makePO()
    // a question that was put to the stranger when they could still open it (written straight into the table here)
    const q = await pool.query<{ id: string }>(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body, asked_user_id)
       VALUES ($1,'purchase_order',$2,'question',$3,'Old question',$4) RETURNING id`,
      [COMPANY_ID, poId, userIds.admin, userIds.stranger],
    )
    await expect(answer(q.rows[0]!.id, 'Let me in', ctxFor('stranger'))).rejects.toThrow(/question not found/i)
    expect(await rowCount(poId)).toBe(1)
  })

  it('refuses an empty or too long answer, and an unknown or malformed question, writing nothing', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(answer(q.id, '  ', ctxFor('organizer'))).rejects.toThrow(/write your answer first/i)
    await expect(answer(q.id, 'a'.repeat(2001), ctxFor('organizer'))).rejects.toThrow(/2,001 characters/)
    await expect(answer('00000000-0000-0000-0000-000000000000', 'x', ctxFor('organizer'))).rejects.toThrow(/question not found/i)
    await expect(answer('nope', 'x', ctxFor('organizer'))).rejects.toThrow(/question not found/i)
    expect(await rowCount(poId)).toBe(1)
  })

  it('does not find a question of another company, and does not answer a plain message as a question', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(answer(q.id, 'x', foreignAdminCtx())).rejects.toThrow(/question not found/i)
    const m = await post('purchase_order', poId, 'Just a note', adminCtx())
    await expect(answer(m.id, 'x', ctxFor('organizer'))).rejects.toThrow(/question not found/i)
  })

  it('works on a requisition, answered by the person asked', async () => {
    const { id } = await makeRequisition()
    const q = await ask('requisition', id, userIds.organizer, 'Right quantity?', adminCtx())
    const a = await answer(q.id, 'Yes, checked', ctxFor('organizer'))
    expect(a).toMatchObject({ kind: 'answer', reply_to_id: q.id })
  })
})

// ── close ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('closing a question', () => {
  it('lets an administrator close an open question with a reason, and it reads as closed', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Anyone there?', adminCtx())
    const c = await close(q.id, '  Person has left  ', adminCtx())
    expect(c).toMatchObject({ kind: 'closure', body: 'Person has left', reply_to_id: q.id, mine: true })
    const feed = (await conversation('purchase_order', poId, adminCtx()))!.entries
    expect(feed.find((e) => e.id === q.id)).toMatchObject({ question_status: 'closed', can_answer: false, can_close: false })
  })

  it('refuses anyone who is not an administrator: the person asked, the asker and a bystander', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(close(q.id, 'Done', ctxFor('organizer'))).rejects.toThrow(/only an administrator/i)
    await expect(close(q.id, 'Done', ctxFor('speaker'))).rejects.toThrow(/question not found|only an administrator/i)
    expect(await rowCount(poId)).toBe(1)
  })

  it('needs a reason, and refuses closing a question that is already settled', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(close(q.id, '   ', adminCtx())).rejects.toThrow(/reason for closing/i)
    await answer(q.id, 'Because', ctxFor('organizer'))
    await expect(close(q.id, 'Too late', adminCtx())).rejects.toThrow(/already been settled/i)
    await expect(close(q.id, 'Again', adminCtx())).rejects.toThrow(/already been settled/i)
    expect(await rowCount(poId)).toBe(2)
  })

  it('does not find a question of another company', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await expect(close(q.id, 'x', foreignAdminCtx())).rejects.toThrow(/question not found/i)
  })

  it('lets exactly one of two people settle a question at the same moment', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Race?', adminCtx())
    const results = await Promise.allSettled([answer(q.id, 'Answer', ctxFor('organizer')), close(q.id, 'Closed', adminCtx())])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(String(lost.reason)).toMatch(/already been settled/i)
    const settling = Number(
      (await pool.query(`SELECT COUNT(*)::int AS n FROM document_messages WHERE reply_to_id=$1`, [q.id])).rows[0].n,
    )
    expect(settling).toBe(1)
  })
})

// ── the counts and what is unread ─────────────────────────────────────────────────────────────────────────────────────

describe('open questions and unread', () => {
  it('counts open questions for everyone and the ones waiting for the viewer, in the feed and in the summary', async () => {
    const poId = await makePO()
    const q1 = await ask('purchase_order', poId, userIds.organizer, 'One?', adminCtx())
    await ask('purchase_order', poId, userIds.organizer, 'Two?', adminCtx())
    await answer(q1.id, 'Done', ctxFor('organizer'))
    expect((await conversation('purchase_order', poId, ctxFor('organizer')))).toMatchObject({ open_questions: 1, my_open_questions: 1 })
    expect(await summary('purchase_order', poId, ctxFor('organizer'))).toMatchObject({ open_questions: 1, my_open_questions: 1 })
    expect(await summary('purchase_order', poId, adminCtx())).toMatchObject({ open_questions: 1, my_open_questions: 0 })
    expect(await summary('purchase_order', poId, ctxFor('stranger'))).toBeNull()
  })

  it('counts a question, its answer and its closure as unread for the other person, never for the writer', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    expect((await conversation('purchase_order', poId, ctxFor('organizer')))!.unread).toBe(1)
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(0)
    await answer(q.id, 'Because', ctxFor('organizer'))
    expect((await conversation('purchase_order', poId, adminCtx()))!.unread).toBe(1)
    const q2 = await ask('purchase_order', poId, userIds.organizer, 'More?', adminCtx())
    await close(q2.id, 'Enough', adminCtx())
    // the organizer has read nothing: both questions, and the closure written by the admin
    expect((await conversation('purchase_order', poId, ctxFor('organizer')))!.unread).toBe(3)
  })
})

// ── the questions waiting in My Queue ────────────────────────────────────────────────────────────────────────────────

describe('the questions put to me', () => {
  interface Mine {
    id: string
    doc_type: string
    doc_id: string
    doc_number: string
    asker_name: string | null
    body: string
    line_label: string | null
  }
  const mine = (ctx: TestCtx) => Q.myOpenQuestions(null, {}, ctx) as Promise<Mine[]>
  const ids = (list: Mine[]) => list.map((m) => m.id)

  it('lists an open question put to me, with the document number, who asked and what was asked', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why this vendor?', adminCtx())
    const list = await mine(ctxFor('organizer'))
    const row = list.find((m) => m.id === q.id)!
    expect(row).toMatchObject({ doc_type: 'purchase_order', doc_id: poId, body: 'Why this vendor?', line_label: null })
    expect(row.doc_number).toMatch(/^DOCCONVQ-PO-/)
    expect(row.asker_name).toMatch(/admin/i)
  })

  it('lists a requisition question under the requisition number, with the line it is about', async () => {
    const { id, lineIds } = await makeRequisition()
    const q = await ask('requisition', id, userIds.organizer, 'Is this needed?', adminCtx(), lineIds[0])
    const row = (await mine(ctxFor('organizer'))).find((m) => m.id === q.id)!
    expect(row).toMatchObject({ doc_type: 'requisition', doc_id: id, line_label: 'Line 1 · Item 1' })
    const number = (await pool.query<{ requisition_number: string }>(`SELECT requisition_number FROM requisitions WHERE id=$1`, [id])).rows[0]!.requisition_number
    expect(row.doc_number).toBe(number)
  })

  it('leaves out a question that was answered or closed', async () => {
    const poId = await makePO()
    const answered = await ask('purchase_order', poId, userIds.organizer, 'One?', adminCtx())
    const closed = await ask('purchase_order', poId, userIds.organizer, 'Two?', adminCtx())
    const open = await ask('purchase_order', poId, userIds.organizer, 'Three?', adminCtx())
    await answer(answered.id, 'Yes', ctxFor('organizer'))
    await close(closed.id, 'Moved on', adminCtx())
    const list = ids(await mine(ctxFor('organizer')))
    expect(list).toContain(open.id)
    expect(list).not.toContain(answered.id)
    expect(list).not.toContain(closed.id)
  })

  it('leaves out questions put to somebody else, and plain messages', async () => {
    const poId = await makePO()
    const toAdmin = await ask('purchase_order', poId, userIds.admin, 'For the admin', ctxFor('organizer'))
    const msgRow = await post('purchase_order', poId, 'Just a note', adminCtx())
    const list = ids(await mine(ctxFor('organizer')))
    expect(list).not.toContain(toAdmin.id)
    expect(list).not.toContain(msgRow.id)
    expect(ids(await mine(adminCtx()))).toContain(toAdmin.id)
  })

  it('does not list a question the person can no longer open, and lists it again when they can', async () => {
    const poId = await makePO()
    // put to the stranger when they could still open it (written straight into the table)
    const ins = await pool.query<{ id: string }>(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body, asked_user_id)
       VALUES ($1,'purchase_order',$2,'question',$3,'Old question',$4) RETURNING id`,
      [COMPANY_ID, poId, userIds.admin, userIds.stranger],
    )
    expect(ids(await mine(ctxFor('stranger')))).not.toContain(ins.rows[0]!.id)
    // as an administrator the same person can open it
    expect(ids(await mine(ctxFor('stranger', 'system_admin')))).toContain(ins.rows[0]!.id)
  })

  it('does not list a question asked in another company', async () => {
    const poId = await makePO()
    const ins = await pool.query<{ id: string }>(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body, asked_user_id)
       VALUES ($1,'purchase_order',$2,'question',$3,'Elsewhere',$4) RETURNING id`,
      ['f0000000-0000-0000-0000-000000000010', poId, userIds.foreignadmin, userIds.organizer],
    )
    expect(ids(await mine(ctxFor('organizer')))).not.toContain(ins.rows[0]!.id)
  })

  it('lists the oldest first, and nothing for a call with no session', async () => {
    const poId = await makePO()
    const first = await ask('purchase_order', poId, userIds.organizer, 'First', adminCtx())
    await new Promise((r) => setTimeout(r, 15))
    const second = await ask('purchase_order', poId, userIds.organizer, 'Second', adminCtx())
    const list = ids(await mine(ctxFor('organizer')))
    expect(list.indexOf(first.id)).toBeLessThan(list.indexOf(second.id))
    expect(await Q.myOpenQuestions(null, {}, { auth: null })).toEqual([])
  })

  it('answers through the real schema with the fields the queue asks for', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Through the schema?', adminCtx())
    const res = await server.executeOperation(
      { query: 'query { myOpenQuestions { id doc_type doc_id doc_number asker_name body line_label created_at } }' },
      { contextValue: ctxFor('organizer') },
    )
    if (res.body.kind !== 'single') throw new Error('kind')
    expect(res.body.singleResult.errors).toBeUndefined()
    const rows = (res.body.singleResult.data as { myOpenQuestions: Mine[] }).myOpenQuestions
    expect(rows.find((r) => r.id === q.id)).toMatchObject({ body: 'Through the schema?' })
  })
})

// ── the notices ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe('the notices', () => {
  it('tells the person asked, on a purchase order, with the id key and type the worker reads', async () => {
    const poId = await makePO()
    await ask('purchase_order', poId, userIds.organizer, 'Why this vendor?', adminCtx())
    const n = await notices(poId)
    expect(n).toHaveLength(1)
    expect(n[0]!.event_type).toBe('PO_QUESTION_ASKED')
    expect(n[0]!.payload).toMatchObject({ userId: userIds.organizer, companyId: COMPANY_ID, poId, type: 'PO_QUESTION_ASKED' })
    expect(String(n[0]!.payload['body'])).toContain('Why this vendor?')
    expect(String(n[0]!.payload['title'])).toMatch(/question for you/i)
    expect(n[0]!.payload['poNumber']).toBeTruthy()
  })

  it('tells the person asked, on a requisition, through the requisition key (never poId)', async () => {
    const { id } = await makeRequisition()
    await ask('requisition', id, userIds.organizer, 'Right branch?', adminCtx())
    const n = await notices(id)
    expect(n).toHaveLength(1)
    expect(n[0]!.event_type).toBe('REQ_QUESTION_ASKED')
    expect(n[0]!.payload).toMatchObject({ userId: userIds.organizer, requisitionId: id })
    expect(n[0]!.payload['poId']).toBeUndefined()
  })

  it('tells the asker when the question is answered, and nobody else', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await answer(q.id, 'Because it was cheapest', ctxFor('organizer'))
    const n = (await notices(poId)).filter((x) => x.event_type === 'PO_QUESTION_ANSWERED')
    expect(n).toHaveLength(1)
    expect(n[0]!.payload['userId']).toBe(userIds.admin)
    expect(String(n[0]!.payload['body'])).toContain('Because it was cheapest')
  })

  it('tells the asker and the person asked when it is closed, but not the administrator who closed it', async () => {
    // on a requisition, which any company user can open (a purchase order's asker who cannot open it would rightly not be told)
    const { id } = await makeRequisition()
    const q = await ask('requisition', id, userIds.organizer, 'Why?', ctxFor('speaker', 'system_admin'))
    await close(q.id, 'Moved on', adminCtx())
    const n = (await notices(id)).filter((x) => x.event_type === 'REQ_QUESTION_CLOSED')
    expect(n.map((x) => x.payload['userId']).sort()).toEqual([userIds.organizer, userIds.speaker].sort())
    expect(noticeTo(n, 'admin')).toHaveLength(0)
  })

  it('does not tell an administrator who closes their own question', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    await close(q.id, 'Settled by phone', adminCtx())
    const n = (await notices(poId)).filter((x) => x.event_type === 'PO_QUESTION_CLOSED')
    expect(n.map((x) => x.payload['userId'])).toEqual([userIds.organizer])
  })

  it('tells nobody about a question that was refused', async () => {
    const poId = await makePO()
    await expect(ask('purchase_order', poId, userIds.stranger, 'Hello?', adminCtx())).rejects.toThrow()
    await expect(ask('purchase_order', poId, userIds.organizer, ' ', adminCtx())).rejects.toThrow()
    expect(await notices(poId)).toHaveLength(0)
  })

  it('tells the organizer about a plain message on a purchase order, and not the person who wrote it', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'Vendor called back', adminCtx())
    const n = await notices(poId)
    expect(n.map((x) => x.event_type)).toEqual(['PO_CONVERSATION_MESSAGE'])
    expect(n[0]!.payload['userId']).toBe(userIds.organizer)
    expect(noticeTo(n, 'admin')).toHaveLength(0)
  })

  it('does not tell the organizer about their own message', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'A note to myself', ctxFor('organizer'))
    expect(await notices(poId)).toHaveLength(0)
  })

  it('tells the organizer of a requisition and the last people who spoke', async () => {
    const { id } = await makeRequisition()
    await post('requisition', id, 'First', ctxFor('speaker'))
    await post('requisition', id, 'Second', adminCtx())
    const n = (await notices(id)).filter((x) => x.event_type === 'REQ_CONVERSATION_MESSAGE')
    // the first message told the organizer; the second told the organizer and the speaker (who spoke before)
    expect(noticeTo(n, 'organizer')).toHaveLength(2)
    expect(noticeTo(n, 'speaker')).toHaveLength(1)
    expect(noticeTo(n, 'admin')).toHaveLength(0)
    expect(n.every((x) => x.payload['requisitionId'] === id && x.payload['poId'] === undefined)).toBe(true)
  })

  it('does not tell a person who can no longer open the document', async () => {
    const poId = await makePO()
    // the stranger once spoke here but cannot open this purchase order now
    await pool.query(
      `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body) VALUES ($1,'purchase_order',$2,'message',$3,'old words')`,
      [COMPANY_ID, poId, userIds.stranger],
    )
    await post('purchase_order', poId, 'Follow-up', adminCtx())
    const n = await notices(poId)
    expect(noticeTo(n, 'stranger')).toHaveLength(0)
    expect(noticeTo(n, 'organizer')).toHaveLength(1)
  })

  it('truncates a very long message in the notice to a short preview', async () => {
    const poId = await makePO()
    await post('purchase_order', poId, 'x'.repeat(900), adminCtx())
    const body = String((await notices(poId))[0]!.payload['body'])
    expect(body.length).toBeLessThan(200)
    expect(body.endsWith('…')).toBe(true)
  })
})

// ── the database's own rules ──────────────────────────────────────────────────────────────────────────────────────────

describe('the database keeps the shape of a question', () => {
  it('refuses a question with nobody asked, an answer with no question, and a plain message that names either', async () => {
    const poId = await makePO()
    const insert = (kind: string, asked: string | null, replyTo: string | null) =>
      pool.query(
        `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body, asked_user_id, reply_to_id)
         VALUES ($1,'purchase_order',$2,$3,$4,'text',$5,$6)`,
        [COMPANY_ID, poId, kind, userIds.admin, asked, replyTo],
      )
    await expect(insert('question', null, null)).rejects.toThrow(/document_messages_shape_check/)
    await expect(insert('answer', null, null)).rejects.toThrow(/document_messages_shape_check/)
    await expect(insert('message', userIds.organizer, null)).rejects.toThrow(/document_messages_shape_check/)
    await expect(insert('nonsense', null, null)).rejects.toThrow(/document_messages_kind_check/)
    expect(await rowCount(poId)).toBe(0)
  })

  it('allows only one answer or closure per question', async () => {
    const poId = await makePO()
    const q = await ask('purchase_order', poId, userIds.organizer, 'Why?', adminCtx())
    const settle = (kind: string) =>
      pool.query(
        `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_id, body, reply_to_id)
         VALUES ($1,'purchase_order',$2,$3,$4,'text',$5)`,
        [COMPANY_ID, poId, kind, userIds.admin, q.id],
      )
    await settle('answer')
    await expect(settle('answer')).rejects.toThrow(/uq_document_messages_one_resolution/)
    await expect(settle('closure')).rejects.toThrow(/uq_document_messages_one_resolution/)
  })

  it('still refuses to change a question, its asked person or its link, and still lets a deleted line clear its pointer', async () => {
    const poId = await makePO()
    const lineId = await addPOLine(poId)
    const q = await ask('purchase_order', poId, userIds.organizer, 'About this line?', adminCtx(), lineId)
    await expect(pool.query(`UPDATE document_messages SET asked_user_id=$2 WHERE id=$1`, [q.id, userIds.speaker])).rejects.toThrow(
      /cannot be changed/i,
    )
    await expect(pool.query(`UPDATE document_messages SET kind='message', asked_user_id=NULL WHERE id=$1`, [q.id])).rejects.toThrow()
    // the line's removal still works, and the question keeps its asked person and its label
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [lineId])
    const row = (await pool.query(`SELECT po_line_id, asked_user_id, line_label FROM document_messages WHERE id=$1`, [q.id])).rows[0]
    expect(row).toMatchObject({ po_line_id: null, asked_user_id: userIds.organizer, line_label: 'Line 1 · Cable duct 20 mm' })
  })
})

// ── through the real schema ───────────────────────────────────────────────────────────────────────────────────────────

describe('through the real schema, with the fields the page asks for', () => {
  const run = async <T>(query: string, variables: Record<string, unknown>, ctx: TestCtx) => {
    const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
    if (res.body.kind !== 'single') throw new Error('unexpected response kind')
    return res.body.singleResult as { data?: T; errors?: readonly { message: string }[] }
  }
  const FIELDS = `id source kind body mine asked_user_id asked_name reply_to_id question_status can_answer can_close`

  it('asks, answers and closes with the selection sets the page sends, and lists who may be asked', async () => {
    const poId = await makePO()
    const who = await run<{ conversationParticipants: Person[] }>(
      `query($t: String!, $id: ID!) { conversationParticipants(docType: $t, docId: $id) { id name detail } }`,
      { t: 'purchase_order', id: poId },
      adminCtx(),
    )
    expect(who.errors).toBeUndefined()
    expect(who.data!.conversationParticipants.map((p) => p.id)).toContain(userIds.organizer)

    const asked = await run<{ askQuestion: Entry }>(
      `mutation($t: String!, $id: ID!, $u: ID!, $b: String!) { askQuestion(docType: $t, docId: $id, askedUserId: $u, body: $b) { ${FIELDS} } }`,
      { t: 'purchase_order', id: poId, u: userIds.organizer, b: 'Through the schema?' },
      adminCtx(),
    )
    expect(asked.errors).toBeUndefined()
    expect(asked.data!.askQuestion).toMatchObject({ kind: 'question', question_status: 'open', can_close: true })

    const answered = await run<{ answerQuestion: Entry }>(
      `mutation($q: ID!, $b: String!) { answerQuestion(questionId: $q, body: $b) { ${FIELDS} } }`,
      { q: asked.data!.askQuestion.id, b: 'Yes' },
      ctxFor('organizer'),
    )
    expect(answered.errors).toBeUndefined()
    expect(answered.data!.answerQuestion).toMatchObject({ kind: 'answer', reply_to_id: asked.data!.askQuestion.id })

    const second = await ask('purchase_order', poId, userIds.organizer, 'And this one?', adminCtx())
    const closed = await run<{ closeQuestion: Entry }>(
      `mutation($q: ID!, $r: String!) { closeQuestion(questionId: $q, reason: $r) { ${FIELDS} } }`,
      { q: second.id, r: 'Not needed' },
      adminCtx(),
    )
    expect(closed.errors).toBeUndefined()
    expect(closed.data!.closeQuestion).toMatchObject({ kind: 'closure', reply_to_id: second.id })

    const feed = await run<{ documentConversation: Conversation }>(
      `query($t: String!, $id: ID!) { documentConversation(docType: $t, docId: $id) { open_questions my_open_questions entries { ${FIELDS} } } }`,
      { t: 'purchase_order', id: poId },
      adminCtx(),
    )
    expect(feed.errors).toBeUndefined()
    expect(feed.data!.documentConversation.open_questions).toBe(0)
    const statuses = feed.data!.documentConversation.entries.filter((e) => e.kind === 'question').map((e) => e.question_status)
    expect(statuses.sort()).toEqual(['answered', 'closed'])
  })

  it('answers a refusal with the server sentence, not a database error', async () => {
    const poId = await makePO()
    const r = await run(
      `mutation($t: String!, $id: ID!, $u: ID!, $b: String!) { askQuestion(docType: $t, docId: $id, askedUserId: $u, body: $b) { id } }`,
      { t: 'purchase_order', id: poId, u: userIds.stranger, b: 'Hello?' },
      adminCtx(),
    )
    expect(r.errors?.[0]?.message).toMatch(/cannot be asked here/i)
  })
})
