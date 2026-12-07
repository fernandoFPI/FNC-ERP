// Line comments folded into the conversation (CONVERSATION_PLAN.md phase 4, migration 351), against real Postgres:
//  - the backfill: the migration file itself is run over known comments, so a wrong column or rule fails here (the author match
//    by name, the document a comment belongs to, flags kept as a word, the automatic "item added" note left out, dates kept, never
//    unread, safe to run twice);
//  - poLineComments, now answered from the conversation's messages about lines, with the document's own access rule;
//  - the two old mutations (addPOLineComment, resolvePOLineComment) are gone from the schema.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import { checkMessageBody } from '../src/lib/documentConversation.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'line-notes-test-'
const PO_PREFIX = 'LINENOTES-PO-'
const BRANCH_NAME = 'LINENOTES-Branch'
const RUN = Math.random().toString(36).slice(2, 8)
const MIGRATION = readFileSync(resolve(__dirname, '../../../packages/db/migrations/351_line_comments_into_conversation.sql'), 'utf8')

type Who = 'organizer' | 'stranger' | 'admin' | 'foreignadmin' | 'dupA' | 'dupB' | 'foreignSame'
const WHO: Who[] = ['organizer', 'stranger', 'admin', 'foreignadmin', 'dupA', 'dupB', 'foreignSame']
const userIds = {} as Record<Who, string>
// display names: organizer, stranger, admin are unique; dupA and dupB share one name in the company; foreignSame has the
// organizer's name but belongs to the OTHER company only
const names: Record<Who, [string, string]> = {
  organizer: ['Olga', `Organizer${RUN}`],
  stranger: ['Sam', `Stranger${RUN}`],
  admin: ['Ada', `Admin${RUN}`],
  foreignadmin: ['Fay', `Foreign${RUN}`],
  dupA: ['Dee', `Twin${RUN}`],
  dupB: ['Dee', `Twin${RUN}`],
  foreignSame: ['Olga', `Organizer${RUN}`],
}
const fullName = (w: Who) => names[w].join(' ')
let branchId: string

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'line-notes-test' },
})
const adminCtx = () => ctxFor('admin', 'system_admin')
type Fn = (...a: unknown[]) => Promise<unknown>
const Q = resolvers.Query as unknown as Record<string, Fn>
const M = resolvers.Mutation as unknown as Record<string, Fn>
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

interface Msg {
  id: string
  doc_type: string
  doc_id: string
  author_id: string | null
  author_name: string | null
  body: string
  po_line_id: string | null
  line_label: string | null
  created_at: string
  imported_comment_id: string | null
  kind: string
}
const messagesOf = async (docId: string) =>
  (await pool.query<Msg>(`SELECT * FROM document_messages WHERE doc_id=$1 ORDER BY created_at, id`, [docId])).rows

async function makePO(lines = 1): Promise<{ id: string; lineIds: string[] }> {
  const po = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,'draft','IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, userIds.organizer],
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
interface CommentOver {
  poId?: string | null
  comment?: string
  by?: string
  flag?: string | null
  resolved?: boolean
  at?: string
}
async function oldComment(lineId: string, over: CommentOver = {}): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO po_line_comments (po_line_id, po_id, comment, created_by_name, flag, resolved, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz, NOW())) RETURNING id`,
    [lineId, over.poId ?? null, over.comment ?? 'An old note', over.by ?? fullName('organizer'), over.flag ?? null, over.resolved ?? false, over.at ?? null],
  )
  return r.rows[0]!.id
}
const runMigration = () => pool.query(MIGRATION)

async function cleanup(): Promise<void> {
  const ids = Object.values(userIds).filter(Boolean)
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND branch_id IN (SELECT id FROM company_branches WHERE company_id=$1 AND name=$2)`
  const pos = `SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`
  await pool.query(`DELETE FROM document_messages WHERE doc_id IN (${reqs}) OR doc_id IN (${pos.replace('$2', '$3')})`, [COMPANY_ID, BRANCH_NAME, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM document_messages WHERE author_id = ANY($1)`, [ids])
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (${pos})`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM requisitions WHERE id IN (${reqs})`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM purchase_orders WHERE id IN (${pos})`, [COMPANY_ID, `${PO_PREFIX}%`])
  await pool.query(`DELETE FROM company_branches WHERE company_id=$1 AND name=$2`, [COMPANY_ID, BRANCH_NAME])
  await pool.query(`DELETE FROM user_company_roles WHERE user_id = ANY($1)`, [ids])
}

beforeAll(async () => {
  for (const who of WHO) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, first_name, last_name) VALUES ($1,'x',$2,$3)
       ON CONFLICT (email) DO UPDATE SET first_name=EXCLUDED.first_name, last_name=EXCLUDED.last_name, is_active=true RETURNING id`,
      [`${EMAIL_PREFIX}${who}@fnc-erp.local`, names[who][0], names[who][1]],
    )
    userIds[who] = r.rows[0]!.id
  }
  await cleanup()
  const roles: [Who, string, string, string][] = [
    ['organizer', COMPANY_ID, 'module_user', 'procurement'],
    ['stranger', COMPANY_ID, 'module_user', 'procurement'],
    ['dupA', COMPANY_ID, 'module_user', 'procurement'],
    ['dupB', COMPANY_ID, 'module_user', 'procurement'],
    ['admin', COMPANY_ID, 'system_admin', 'all'],
    ['foreignadmin', OTHER_COMPANY_ID, 'system_admin', 'all'],
    ['foreignSame', OTHER_COMPANY_ID, 'module_user', 'procurement'],
  ]
  for (const [who, company, role, module] of roles)
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,$4)`, [userIds[who], company, role, module])
  branchId = (await pool.query<{ id: string }>(`INSERT INTO company_branches (company_id, name) VALUES ($1,$2) RETURNING id`, [COMPANY_ID, BRANCH_NAME])).rows[0]!.id
})
afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the backfill: where each comment goes', () => {
  it('puts a requisition-stage comment (no po_id) in the requisition’s conversation, about its line, dated as it was', async () => {
    const { id, lineIds } = await makeRequisition()
    const cid = await oldComment(lineIds[0]!, { comment: 'Check the size', at: '2026-10-05 08:15:00+00' })
    await runMigration()
    const [m] = await messagesOf(id)
    expect(m).toMatchObject({
      doc_type: 'requisition',
      doc_id: id,
      kind: 'message',
      body: 'Check the size',
      po_line_id: lineIds[0],
      imported_comment_id: cid,
    })
    expect(new Date(m!.created_at).toISOString()).toBe('2026-10-05T08:15:00.000Z')
  })

  it('puts a purchase-order comment (po_id set) in the purchase order’s conversation', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'Vendor confirmed' })
    await runMigration()
    const [m] = await messagesOf(po.id)
    expect(m).toMatchObject({ doc_type: 'purchase_order', doc_id: po.id, body: 'Vendor confirmed', po_line_id: po.lineIds[0] })
  })

  it('keeps the two apart when one line has comments on both documents', async () => {
    const { id, lineIds } = await makeRequisition()
    const po = await makePO(0)
    // a line that was on the requisition and is now on the purchase order too
    await pool.query(`UPDATE po_lines SET po_id=$1 WHERE id=$2`, [po.id, lineIds[0]])
    await oldComment(lineIds[0]!, { comment: 'Written on the requisition' })
    await oldComment(lineIds[0]!, { poId: po.id, comment: 'Written on the purchase order' })
    await runMigration()
    expect((await messagesOf(id)).map((m) => m.body)).toEqual(['Written on the requisition'])
    expect((await messagesOf(po.id)).map((m) => m.body)).toEqual(['Written on the purchase order'])
  })

  it('gives the message the label a new message about that line would get', async () => {
    const po = await makePO(2)
    await oldComment(po.lineIds[1]!, { poId: po.id })
    await pool.query(`UPDATE po_lines SET description='${'x'.repeat(300)}' WHERE id=$1`, [po.lineIds[1]])
    await runMigration()
    const [m] = await messagesOf(po.id)
    expect(m!.line_label).toBe(`Line 2 · ${'x'.repeat(120)}`)
  })

  it('names a line with no description by its product', async () => {
    const po = await makePO()
    const sku = `LINENOTES-${RUN}-${Date.now()}`
    const p = await pool.query<{ id: string }>(`INSERT INTO products (company_id, sku, name, uom, category) VALUES ($1,$2,'Wall bracket','unit','general') RETURNING id`, [COMPANY_ID, sku])
    await pool.query(`UPDATE po_lines SET description='  ', product_id=$2 WHERE id=$1`, [po.lineIds[0], p.rows[0]!.id])
    await oldComment(po.lineIds[0]!, { poId: po.id })
    await runMigration()
    expect((await messagesOf(po.id))[0]!.line_label).toBe('Line 1 · Wall bracket')
    await pool.query(`UPDATE po_lines SET product_id=NULL WHERE id=$1`, [po.lineIds[0]])
    await pool.query(`DELETE FROM products WHERE id=$1`, [p.rows[0]!.id])
  })
})

describe('the backfill: what is kept and what is left out', () => {
  it('keeps a flag as a word in front of the text, whatever its state, and drops the resolve state', async () => {
    const po = await makePO(3)
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'Price differs', flag: 'warning' })
    await oldComment(po.lineIds[1]!, { poId: po.id, comment: 'FYI only', flag: 'info', resolved: true })
    await oldComment(po.lineIds[2]!, { poId: po.id, comment: 'Wrong item', flag: 'dispute' })
    await runMigration()
    expect((await messagesOf(po.id)).map((m) => m.body).sort()).toEqual(['[Dispute] Wrong item', '[Info] FYI only', '[Warning] Price differs'])
  })

  it('leaves the automatic "item added" note out, and a blank one, but not a real note that mentions it', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'item added' })
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: '   ' })
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'The item added was wrong' })
    await runMigration()
    expect((await messagesOf(po.id)).map((m) => m.body)).toEqual(['The item added was wrong'])
  })

  it('trims the text, and every message is within the conversation’s length rule', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: '  spaced out  ' })
    await runMigration()
    const [m] = await messagesOf(po.id)
    expect(m!.body).toBe('spaced out')
    expect(checkMessageBody(m!.body)).toBe('spaced out')
  })

  it('leaves the old table as it was', async () => {
    const po = await makePO()
    const cid = await oldComment(po.lineIds[0]!, { poId: po.id, flag: 'warning', comment: 'Keep me' })
    await runMigration()
    const row = (await pool.query(`SELECT comment, flag, resolved FROM po_line_comments WHERE id=$1`, [cid])).rows[0]
    expect(row).toMatchObject({ comment: 'Keep me', flag: 'warning', resolved: false })
  })
})

describe('the backfill: who wrote it', () => {
  it('matches a name to the one active user of that company who has it', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('organizer') })
    await runMigration()
    const [m] = await messagesOf(po.id)
    // the organizer exists once in this company; a same-named user of ANOTHER company does not make it ambiguous
    expect(m).toMatchObject({ author_id: userIds.organizer, author_name: fullName('organizer') })
  })

  it('keeps only the name when nobody matches', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: 'Somebody Who Left' })
    await runMigration()
    expect((await messagesOf(po.id))[0]).toMatchObject({ author_id: null, author_name: 'Somebody Who Left' })
  })

  it('keeps only the name when two users of the company have it (duplicate accounts)', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('dupA') })
    await runMigration()
    expect((await messagesOf(po.id))[0]).toMatchObject({ author_id: null, author_name: fullName('dupA') })
  })

  it('does not match a user who no longer has a role in the company', async () => {
    const po = await makePO()
    await pool.query(`UPDATE user_company_roles SET is_active=false WHERE user_id=$1`, [userIds.stranger])
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('stranger') })
    await runMigration()
    expect((await messagesOf(po.id))[0]!.author_id).toBeNull()
    await pool.query(`UPDATE user_company_roles SET is_active=true WHERE user_id=$1`, [userIds.stranger])
  })

  it('gives a comment with no author name the name "Unknown" instead of failing the whole migration', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: '' })
    await runMigration()
    expect((await messagesOf(po.id))[0]).toMatchObject({ author_id: null, author_name: 'Unknown' })
  })

  it('shows the name of an unmatched author in the conversation, and the real name of a matched one', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: 'Somebody Who Left', comment: 'one' })
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('organizer'), comment: 'two' })
    await runMigration()
    const feed = (await Q.documentConversation(null, { docType: 'purchase_order', docId: po.id }, adminCtx())) as {
      entries: { author_name: string | null; body: string; mine: boolean }[]
    }
    expect(feed.entries.map((e) => [e.body, e.author_name])).toEqual([['one', 'Somebody Who Left'], ['two', fullName('organizer')]])
  })

  it('marks the writer’s own imported notes as theirs, and nobody else’s', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('organizer') })
    await runMigration()
    const mine = (await Q.documentConversation(null, { docType: 'purchase_order', docId: po.id }, ctxFor('organizer'))) as { entries: { mine: boolean }[] }
    const theirs = (await Q.documentConversation(null, { docType: 'purchase_order', docId: po.id }, adminCtx())) as { entries: { mine: boolean }[] }
    expect(mine.entries[0]!.mine).toBe(true)
    expect(theirs.entries[0]!.mine).toBe(false)
  })
})

describe('the backfill: unread, repeats and the table’s own rules', () => {
  it('never counts an imported note as unread, but counts a new message', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: fullName('organizer'), comment: 'old' })
    await runMigration()
    const unread = async (ctx: TestCtx) =>
      ((await Q.documentConversation(null, { docType: 'purchase_order', docId: po.id }, ctx)) as { unread: number }).unread
    expect(await unread(adminCtx())).toBe(0)
    expect(await unread(ctxFor('organizer'))).toBe(0)
    await M.postDocumentMessage(null, { docType: 'purchase_order', docId: po.id, body: 'new' }, ctxFor('organizer'))
    expect(await unread(adminCtx())).toBe(1)
    const summary = (await Q.documentConversationSummary(null, { docType: 'purchase_order', docId: po.id }, adminCtx())) as { unread: number }
    expect(summary.unread).toBe(1)
  })

  it('does nothing the second time it is run', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id })
    await runMigration()
    const before = (await messagesOf(po.id)).map((m) => m.id)
    await runMigration()
    expect((await messagesOf(po.id)).map((m) => m.id)).toEqual(before)
    expect(before).toHaveLength(1)
  })

  it('refuses a message with neither an author nor a name', async () => {
    const po = await makePO()
    await expect(
      pool.query(`INSERT INTO document_messages (company_id, doc_type, doc_id, kind, body) VALUES ($1,'purchase_order',$2,'message','x')`, [COMPANY_ID, po.id]),
    ).rejects.toThrow(/document_messages_author_check/)
  })

  it('still refuses to change an imported message, and still lets a deleted line clear its pointer', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: 'Somebody Who Left' })
    await runMigration()
    const [m] = await messagesOf(po.id)
    await expect(pool.query(`UPDATE document_messages SET author_name='Changed' WHERE id=$1`, [m!.id])).rejects.toThrow(/cannot be changed/i)
    await expect(pool.query(`UPDATE document_messages SET imported_comment_id=NULL WHERE id=$1`, [m!.id])).rejects.toThrow(/cannot be changed/i)
    await pool.query(`DELETE FROM po_lines WHERE id=$1`, [po.lineIds[0]])
    const after = (await messagesOf(po.id))[0]!
    expect(after).toMatchObject({ po_line_id: null, author_name: 'Somebody Who Left', imported_comment_id: m!.imported_comment_id })
  })

  it('cannot import the same comment twice, even by hand', async () => {
    const po = await makePO()
    const cid = await oldComment(po.lineIds[0]!, { poId: po.id })
    await runMigration()
    await expect(
      pool.query(
        `INSERT INTO document_messages (company_id, doc_type, doc_id, kind, author_name, body, imported_comment_id) VALUES ($1,'purchase_order',$2,'message','x','dup',$3)`,
        [COMPANY_ID, po.id, cid],
      ),
    ).rejects.toThrow(/uq_document_messages_imported_comment/)
  })

  it('lets a person with no matching user account be asked nothing, and does not break the list of people who can be asked', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, by: 'Somebody Who Left' })
    await runMigration()
    const people = (await Q.conversationParticipants(null, { docType: 'purchase_order', docId: po.id }, adminCtx())) as { id: string }[]
    expect(Array.isArray(people)).toBe(true)
    // a new message after the import still tells the organizer, without tripping over the author-less row
    await M.postDocumentMessage(null, { docType: 'purchase_order', docId: po.id, body: 'after' }, adminCtx())
    const notes = await pool.query(`SELECT 1 FROM service_outbox WHERE service='notifications' AND payload->>'poId'=$1 AND event_type='PO_CONVERSATION_MESSAGE'`, [po.id])
    expect(notes.rows.length).toBeGreaterThan(0)
  })
})

describe('poLineComments, now from the conversation', () => {
  const notes = (docId: string, ctx: TestCtx) =>
    Q.poLineComments(null, { poId: docId }, ctx) as Promise<
      { id: string; po_line_id: string; comment: string; created_by_name: string; flag: string | null; resolved: boolean; resolved_by: string | null; resolved_at: string | null }[]
    >
  const post = (docType: string, docId: string, body: string, ctx: TestCtx, lineId?: string) =>
    M.postDocumentMessage(null, { docType, docId, body, lineId }, ctx)

  it('answers the messages about the lines of a purchase order, in the shape the pages read, with no flag and nothing resolved', async () => {
    const po = await makePO(2)
    await post('purchase_order', po.id, 'About line two', ctxFor('organizer'), po.lineIds[1])
    const [n] = await notes(po.id, ctxFor('organizer'))
    expect(n).toMatchObject({
      po_line_id: po.lineIds[1],
      comment: 'About line two',
      created_by_name: fullName('organizer'),
      flag: null,
      resolved: false,
      resolved_by: null,
      resolved_at: null,
    })
  })

  it('works for a requisition, and for an imported note', async () => {
    const { id, lineIds } = await makeRequisition()
    await oldComment(lineIds[0]!, { comment: 'Old requisition note', by: 'Somebody Who Left' })
    await runMigration()
    await post('requisition', id, 'New requisition note', adminCtx(), lineIds[0])
    const list = await notes(id, adminCtx())
    expect(list.map((n) => [n.comment, n.created_by_name])).toEqual([
      ['Old requisition note', 'Somebody Who Left'],
      ['New requisition note', fullName('admin')],
    ])
  })

  it('leaves out a message that is about no line, an answer, and another document’s messages', async () => {
    const po = await makePO()
    const other = await makePO()
    await post('purchase_order', po.id, 'Whole document', adminCtx())
    await post('purchase_order', other.id, 'On the other order', adminCtx(), other.lineIds[0])
    await post('purchase_order', po.id, 'On this one', adminCtx(), po.lineIds[0])
    expect((await notes(po.id, adminCtx())).map((n) => n.comment)).toEqual(['On this one'])
  })

  it('includes a question about a line', async () => {
    const po = await makePO()
    await M.askQuestion(null, { docType: 'purchase_order', docId: po.id, askedUserId: userIds.organizer, body: 'Is this right?', lineId: po.lineIds[0] }, adminCtx())
    expect((await notes(po.id, adminCtx())).map((n) => n.comment)).toEqual(['Is this right?'])
  })

  it('is oldest first', async () => {
    const po = await makePO()
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'Second', at: '2026-10-02 00:00:00+00' })
    await oldComment(po.lineIds[0]!, { poId: po.id, comment: 'First', at: '2026-10-01 00:00:00+00' })
    await runMigration()
    expect((await notes(po.id, adminCtx())).map((n) => n.comment)).toEqual(['First', 'Second'])
  })

  it('gives nothing to someone who cannot open the purchase order, nothing for another company, and nothing for a bad id or no session', async () => {
    const po = await makePO()
    await post('purchase_order', po.id, 'Private', adminCtx(), po.lineIds[0])
    expect(await notes(po.id, ctxFor('stranger'))).toEqual([])
    expect(await notes(po.id, ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID))).toEqual([])
    expect(await notes('not-a-uuid', adminCtx())).toEqual([])
    expect(await Q.poLineComments(null, { poId: po.id }, { auth: null })).toEqual([])
    expect((await notes(po.id, ctxFor('organizer'))).length).toBe(1)
  })
})

describe('through the real schema', () => {
  const run = async (query: string, variables: Record<string, unknown>, ctx: TestCtx) => {
    const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
    if (res.body.kind !== 'single') throw new Error('kind')
    return res.body.singleResult
  }

  it('still answers poLineComments with the fields the pages ask for', async () => {
    const po = await makePO()
    await M.postDocumentMessage(null, { docType: 'purchase_order', docId: po.id, body: 'Through the schema', lineId: po.lineIds[0] }, adminCtx())
    const r = await run(
      `query($id: ID!) { poLineComments(poId: $id) { id po_line_id comment created_by_name created_at flag resolved resolved_by resolved_at resolved_by_email } }`,
      { id: po.id },
      adminCtx(),
    )
    expect(r.errors).toBeUndefined()
    expect((r.data as { poLineComments: { comment: string; flag: null }[] }).poLineComments[0]).toMatchObject({ comment: 'Through the schema', flag: null })
  })

  it('no longer has the two old mutations', async () => {
    for (const q of [
      'mutation { addPOLineComment(poId: "00000000-0000-0000-0000-000000000000", lineId: "00000000-0000-0000-0000-000000000000", comment: "x") { id } }',
      'mutation { resolvePOLineComment(poId: "00000000-0000-0000-0000-000000000000", commentId: "00000000-0000-0000-0000-000000000000") { id } }',
    ]) {
      const r = await run(q, {}, adminCtx())
      expect(r.errors?.[0]?.message).toMatch(/cannot query field/i)
    }
    expect(typeDefs).toBeTruthy()
  })
})
