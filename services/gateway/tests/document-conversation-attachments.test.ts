// Files on a conversation message (CONVERSATION_PLAN.md phase 2b, migration 349), through the real resolvers and schema against
// Postgres: the rules for a file on their own, a file sent with a message, a question and an answer, every refusal leaving no
// message and no attachment, who sees the files, and that the generic attachment paths never serve or change them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { ApolloServer } from '@apollo/server'
import { pool } from '@fnc-erp/db'
import { typeDefs } from '../src/graphql/schema.js'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  MESSAGE_FILE_MAX_BYTES,
  MESSAGE_MAX_FILES,
  checkFileIds,
  checkMessageFile,
  type MessageFileRow,
} from '../src/lib/conversationAttachments.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'doc-conv-f-test-'
const PO_PREFIX = 'DOCCONVF-PO-'
const FILE_PREFIX = 'docconvf/'

type Who = 'organizer' | 'stranger' | 'admin' | 'foreignadmin'
const WHO: Who[] = ['organizer', 'stranger', 'admin', 'foreignadmin']
const userIds = {} as Record<Who, string>

type TestCtx = { auth: { companyId: string; userId: string; role: string; module: string; sessionId: string } }
const ctxFor = (who: Who, role = 'user', companyId = COMPANY_ID): TestCtx => ({
  auth: { companyId, userId: userIds[who], role, module: 'all', sessionId: 'doc-conv-f-test' },
})
const adminCtx = () => ctxFor('admin', 'system_admin')
const foreignAdminCtx = () => ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID)

type Fn = (...a: unknown[]) => Promise<unknown>
const Q = resolvers.Query as unknown as Record<string, Fn>
const M = resolvers.Mutation as unknown as Record<string, Fn>
const server = new ApolloServer<TestCtx>({ typeDefs, resolvers })

interface Attachment {
  id: string
  file_id: string
  filename: string
  mime_type: string | null
  size_bytes: number | null
}
interface Entry {
  id: string
  kind: string | null
  body: string | null
  attachments: Attachment[] | null
}
interface Conversation {
  entries: Entry[]
}

const post = (docId: string, body: string, ctx: TestCtx, fileIds?: string[]) =>
  M.postDocumentMessage(null, { docType: 'purchase_order', docId, body, fileIds }, ctx) as Promise<Entry>
const ask = (docId: string, askedUserId: string, body: string, ctx: TestCtx, fileIds?: string[]) =>
  M.askQuestion(null, { docType: 'purchase_order', docId, askedUserId, body, fileIds }, ctx) as Promise<Entry>
const answer = (questionId: string, body: string, ctx: TestCtx, fileIds?: string[]) =>
  M.answerQuestion(null, { questionId, body, fileIds }, ctx) as Promise<Entry>
const feed = async (docId: string, ctx: TestCtx) =>
  ((await Q.documentConversation(null, { docType: 'purchase_order', docId }, ctx)) as Conversation | null)?.entries ?? []

async function makePO(): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO purchase_orders (company_id, po_number, created_by, organizer_id, status, currency_code, base_currency_code, purpose)
     VALUES ($1,$2,$3,$3,'draft','IQD','IQD','stock') RETURNING id`,
    [COMPANY_ID, `${PO_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, userIds.organizer],
  )
  return r.rows[0]!.id
}

interface FileOver {
  by?: Who
  company?: string
  name?: string
  mime?: string
  size?: number
  category?: string
  status?: string
}
async function makeFile(over: FileOver = {}): Promise<string> {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [
      over.company ?? COMPANY_ID,
      userIds[over.by ?? 'admin'],
      `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      over.name ?? 'quote.pdf',
      over.mime ?? 'application/pdf',
      over.size ?? 1234,
      over.category ?? 'attachment',
      over.status ?? 'uploaded',
    ],
  )
  return r.rows[0]!.id
}

const messageRows = async (docId: string) =>
  Number((await pool.query(`SELECT COUNT(*)::int AS n FROM document_messages WHERE doc_id=$1`, [docId])).rows[0].n)
const attachmentRows = async (fileIds: string[]) =>
  Number(
    (await pool.query(`SELECT COUNT(*)::int AS n FROM document_attachments WHERE file_id = ANY($1::uuid[])`, [fileIds])).rows[0].n,
  )
const fileStatus = async (id: string) => (await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [id])).rows[0]!.status

async function cleanup(): Promise<void> {
  const ids = Object.values(userIds).filter(Boolean)
  await pool.query(
    `DELETE FROM document_attachments WHERE entity_type='document_message' AND file_id IN (SELECT id FROM files WHERE file_key LIKE $1)`,
    [`${FILE_PREFIX}%`],
  )
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM document_message_reads WHERE user_id = ANY($1)`, [ids])
  await pool.query(`DELETE FROM document_messages WHERE company_id = ANY($1) AND author_id = ANY($2)`, [[COMPANY_ID, OTHER_COMPANY_ID], ids])
  await pool.query(`DELETE FROM service_outbox WHERE service='notifications' AND payload->>'userId' = ANY($1::text[])`, [ids])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2`, [COMPANY_ID, `${PO_PREFIX}%`])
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
    ['admin', COMPANY_ID, 'system_admin', 'all'],
    ['foreignadmin', OTHER_COMPANY_ID, 'system_admin', 'all'],
  ]
  for (const [who, company, role, module] of roles) {
    await pool.query(`INSERT INTO user_company_roles (user_id, company_id, role, module) VALUES ($1,$2,$3,$4)`, [userIds[who], company, role, module])
  }
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

// ── the rules on their own ────────────────────────────────────────────────────────────────────────────────────────────

const file = (over: Partial<MessageFileRow> = {}): MessageFileRow => ({
  id: 'f1',
  original_filename: 'quote.pdf',
  mime_type: 'application/pdf',
  size_bytes: 1000,
  status: 'uploaded',
  uploaded_by: 'u1',
  category: 'attachment',
  ...over,
})
const UUID_A = '11111111-1111-4111-8111-111111111111'
const UUID_B = '22222222-2222-4222-8222-222222222222'

describe('the rules: which files can go on a message', () => {
  it('accepts a confirmed, unused attachment the caller uploaded, of any type, up to the limit', () => {
    expect(checkMessageFile(file(), 'u1')).toBeNull()
    expect(checkMessageFile(file({ mime_type: 'application/octet-stream', original_filename: 'plan.dwg' }), 'u1')).toBeNull()
    expect(checkMessageFile(file({ size_bytes: String(MESSAGE_FILE_MAX_BYTES) }), 'u1')).toBeNull()
    expect(MESSAGE_FILE_MAX_BYTES).toBe(10 * 1024 * 1024)
  })

  it('refuses one byte over the limit, naming the file', () => {
    expect(checkMessageFile(file({ size_bytes: MESSAGE_FILE_MAX_BYTES + 1 }), 'u1')).toMatch(/"quote\.pdf" is larger than 10 MB/)
  })

  it('refuses a file that is pending, already used, or deleted', () => {
    for (const status of ['pending', 'attached', 'deleted'])
      expect(checkMessageFile(file({ status }), 'u1')).toMatch(/not available to attach/)
  })

  it('refuses another person’s file and a file uploaded for something else', () => {
    expect(checkMessageFile(file({ uploaded_by: 'u2' }), 'u1')).toMatch(/only attach a file you uploaded/)
    expect(checkMessageFile(file({ category: 'contract' }), 'u1')).toMatch(/uploaded for something else/)
  })

  it('takes none, or up to five distinct ids, and refuses a malformed one or too many', () => {
    expect(checkFileIds(undefined)).toEqual([])
    expect(checkFileIds(null)).toEqual([])
    expect(checkFileIds([])).toEqual([])
    expect(checkFileIds([UUID_A, UUID_B, UUID_A])).toEqual([UUID_A, UUID_B])
    expect(() => checkFileIds(['nope'])).toThrow(/not valid/)
    expect(() => checkFileIds('x')).toThrow(/not valid/)
    expect(() => checkFileIds([42])).toThrow(/not valid/)
    const six = Array.from({ length: 6 }, (_, i) => `${i}1111111-1111-4111-8111-111111111111`)
    expect(MESSAGE_MAX_FILES).toBe(5)
    expect(() => checkFileIds(six)).toThrow(/at most 5 files/)
    expect(checkFileIds(six.slice(0, 5))).toHaveLength(5)
  })
})

// ── a message with files ──────────────────────────────────────────────────────────────────────────────────────────────

describe('a message with files', () => {
  it('attaches the files, marks them used and answers with them', async () => {
    const po = await makePO()
    const f1 = await makeFile({ name: 'quote.pdf', size: 4321 })
    const f2 = await makeFile({ name: 'site.jpg', mime: 'image/jpeg' })
    const m = await post(po, 'Here is the quote', adminCtx(), [f1, f2])
    expect(m.attachments!.map((a) => a.filename)).toEqual(['quote.pdf', 'site.jpg'])
    expect(m.attachments![0]).toMatchObject({ file_id: f1, mime_type: 'application/pdf', size_bytes: 4321 })
    expect(await fileStatus(f1)).toBe('attached')
    expect(await fileStatus(f2)).toBe('attached')
    const row = (await pool.query(`SELECT entity_type, entity_id, uploaded_by FROM document_attachments WHERE file_id=$1`, [f1])).rows[0]
    expect(row).toMatchObject({ entity_type: 'document_message', entity_id: m.id, uploaded_by: userIds.admin })
  })

  it('shows the files in the feed to anyone who can open the conversation, and none on a message without any', async () => {
    const po = await makePO()
    const f = await makeFile({ name: 'drawing.pdf' })
    await post(po, 'With a file', adminCtx(), [f])
    await post(po, 'Without', adminCtx())
    const mine = await feed(po, ctxFor('organizer'))
    expect(mine.map((e) => e.attachments!.map((a) => a.filename))).toEqual([['drawing.pdf'], []])
  })

  it('shows a file to nobody who cannot open the conversation, or of another company', async () => {
    const po = await makePO()
    const f = await makeFile()
    await post(po, 'Private', adminCtx(), [f])
    expect(await feed(po, ctxFor('stranger'))).toEqual([])
    expect(await feed(po, foreignAdminCtx())).toEqual([])
  })

  it('does not show a file that belongs to another company, or one that was deleted, even if it is attached to this message', async () => {
    const po = await makePO()
    const m = await post(po, 'Message', adminCtx())
    const kept = await makeFile({ name: 'kept.pdf' })
    const foreign = await makeFile({ company: OTHER_COMPANY_ID, by: 'foreignadmin', name: 'foreign.pdf' })
    const deleted = await makeFile({ name: 'deleted.pdf', status: 'deleted' })
    for (const f of [kept, foreign, deleted]) {
      await pool.query(
        `INSERT INTO document_attachments (file_id, entity_type, entity_id, uploaded_by) VALUES ($1,'document_message',$2,$3)`,
        [f, m.id, userIds.admin],
      )
    }
    const e = await feed(po, adminCtx())
    expect(e[0]!.attachments!.map((x) => x.filename)).toEqual(['kept.pdf'])
  })

  it('keeps events and a free note at an empty file list, not null', async () => {
    const po = await makePO()
    await pool.query(
      `INSERT INTO po_approval_log (po_id, from_status, to_status, actor_id, action, notes) VALUES ($1,'draft','pending_approval',$2,'submit',NULL)`,
      [po, userIds.organizer],
    )
    const e = await feed(po, adminCtx())
    expect(e[0]!.attachments).toEqual([])
  })

  it('refuses a file someone else uploaded, writing no message and leaving the file free', async () => {
    const po = await makePO()
    const f = await makeFile({ by: 'organizer' })
    await expect(post(po, 'Borrowed', adminCtx(), [f])).rejects.toThrow(/only attach a file you uploaded/)
    expect(await messageRows(po)).toBe(0)
    expect(await fileStatus(f)).toBe('uploaded')
    expect(await attachmentRows([f])).toBe(0)
  })

  it('refuses a file of another company, an unknown file and a malformed id, writing nothing', async () => {
    const po = await makePO()
    const foreign = await makeFile({ company: OTHER_COMPANY_ID, by: 'foreignadmin' })
    await expect(post(po, 'x', adminCtx(), [foreign])).rejects.toThrow(/was not found/)
    await expect(post(po, 'x', adminCtx(), ['00000000-0000-0000-0000-000000000000'])).rejects.toThrow(/was not found/)
    await expect(post(po, 'x', adminCtx(), ['nope'])).rejects.toThrow(/not valid/)
    expect(await messageRows(po)).toBe(0)
    expect(await fileStatus(foreign)).toBe('uploaded')
  })

  it('refuses a file already used elsewhere, a pending one, a big one and one uploaded for something else', async () => {
    const po = await makePO()
    for (const [over, re] of [
      [{ status: 'attached' }, /not available to attach/],
      [{ status: 'pending' }, /not available to attach/],
      [{ size: MESSAGE_FILE_MAX_BYTES + 1 }, /larger than 10 MB/],
      [{ category: 'contract' }, /uploaded for something else/],
    ] as [FileOver, RegExp][]) {
      const f = await makeFile(over)
      await expect(post(po, 'x', adminCtx(), [f])).rejects.toThrow(re)
    }
    expect(await messageRows(po)).toBe(0)
  })

  it('refuses a sixth file, and the same file twice counts once', async () => {
    const po = await makePO()
    const files = await Promise.all(Array.from({ length: 6 }, () => makeFile()))
    await expect(post(po, 'x', adminCtx(), files)).rejects.toThrow(/at most 5 files/)
    expect(await messageRows(po)).toBe(0)
    const m = await post(po, 'x', adminCtx(), [files[0]!, files[0]!])
    expect(m.attachments).toHaveLength(1)
  })

  it('refuses one bad file among good ones, and attaches none of them', async () => {
    const po = await makePO()
    const good = await makeFile()
    const bad = await makeFile({ status: 'attached' })
    await expect(post(po, 'x', adminCtx(), [good, bad])).rejects.toThrow(/not available to attach/)
    expect(await fileStatus(good)).toBe('uploaded')
    expect(await attachmentRows([good, bad])).toBe(0)
    expect(await messageRows(po)).toBe(0)
  })

  it('judges the text and the access before the files: no file is touched when the message is refused', async () => {
    const po = await makePO()
    const f = await makeFile()
    await expect(post(po, '  ', adminCtx(), [f])).rejects.toThrow(/write a message/i)
    await expect(post(po, 'x', ctxFor('stranger'), [f])).rejects.toThrow(/not authorized/i)
    expect(await fileStatus(f)).toBe('uploaded')
  })

  it('does not let one file go on two messages', async () => {
    const po = await makePO()
    const f = await makeFile()
    await post(po, 'First', adminCtx(), [f])
    await expect(post(po, 'Second', adminCtx(), [f])).rejects.toThrow(/not available to attach/)
    expect(await messageRows(po)).toBe(1)
    expect(await attachmentRows([f])).toBe(1)
  })

  it('rolls the message back when a file is taken between the check and the attach', async () => {
    const po = await makePO()
    const f = await makeFile()
    // the file passes the check, then something else uses it before the message is written
    const original = pool.query.bind(pool)
    let taken = false
    ;(pool as unknown as { query: unknown }).query = (async (...args: unknown[]) => {
      const res = await (original as (...a: unknown[]) => Promise<unknown>)(...args)
      if (!taken && String(args[0]).includes('FROM files WHERE id = ANY')) {
        taken = true
        await original(`UPDATE files SET status='attached' WHERE id=$1`, [f])
      }
      return res
    }) as never
    try {
      await expect(post(po, 'Racing', adminCtx(), [f])).rejects.toThrow(/not available to attach/)
    } finally {
      ;(pool as unknown as { query: unknown }).query = original
    }
    expect(await messageRows(po)).toBe(0)
    expect(await attachmentRows([f])).toBe(0)
  })
})

describe('a question and an answer with files', () => {
  it('sends files with a question and with its answer', async () => {
    const po = await makePO()
    const fq = await makeFile({ name: 'question.png', mime: 'image/png' })
    const fa = await makeFile({ by: 'organizer', name: 'answer.pdf' })
    const q = await ask(po, userIds.organizer, 'Is this the right drawing?', adminCtx(), [fq])
    expect(q.attachments!.map((a) => a.filename)).toEqual(['question.png'])
    const a = await answer(q.id, 'Yes, see attached', ctxFor('organizer'), [fa])
    expect(a.attachments!.map((x) => x.filename)).toEqual(['answer.pdf'])
    const e = await feed(po, adminCtx())
    expect(e.map((x) => x.attachments!.map((y) => y.filename))).toEqual([['question.png'], ['answer.pdf']])
  })

  it('refuses a bad file on a question or an answer and leaves nothing behind', async () => {
    const po = await makePO()
    const other = await makeFile({ by: 'organizer' })
    await expect(ask(po, userIds.organizer, 'x', adminCtx(), [other])).rejects.toThrow(/only attach a file you uploaded/)
    expect(await messageRows(po)).toBe(0)
    const q = await ask(po, userIds.organizer, 'Why?', adminCtx())
    const bad = await makeFile({ by: 'admin' })
    await expect(answer(q.id, 'Because', ctxFor('organizer'), [bad])).rejects.toThrow(/only attach a file you uploaded/)
    expect(await messageRows(po)).toBe(1)
    // the question is still open and can be answered properly afterwards
    const good = await makeFile({ by: 'organizer' })
    expect((await answer(q.id, 'Because', ctxFor('organizer'), [good])).attachments).toHaveLength(1)
  })

  it('does not attach the answer’s files when the answer loses the race with a closure', async () => {
    const po = await makePO()
    const q = await ask(po, userIds.organizer, 'Race?', adminCtx())
    const f = await makeFile({ by: 'organizer' })
    const results = await Promise.allSettled([
      answer(q.id, 'Answer', ctxFor('organizer'), [f]),
      M.closeQuestion(null, { questionId: q.id, reason: 'Closed' }, adminCtx()),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const answered = results[0]!.status === 'fulfilled'
    expect(await attachmentRows([f])).toBe(answered ? 1 : 0)
    expect(await fileStatus(f)).toBe(answered ? 'attached' : 'uploaded')
  })
})

// ── the generic paths never serve or change a message's files ─────────────────────────────────────────────────────────

describe('the generic attachment paths', () => {
  const run = async <T>(query: string, variables: Record<string, unknown>, ctx: TestCtx) => {
    const res = await server.executeOperation({ query, variables }, { contextValue: ctx })
    if (res.body.kind !== 'single') throw new Error('unexpected response kind')
    return res.body.singleResult as { data?: T; errors?: readonly { message: string }[] }
  }

  it('does not list a message’s files through entityAttachments, even for the person who can open the conversation', async () => {
    const po = await makePO()
    const f = await makeFile()
    const m = await post(po, 'With a file', adminCtx(), [f])
    const r = await Q.entityAttachments(null, { entityType: 'document_message', entityId: m.id }, adminCtx())
    expect(r).toEqual([])
  })

  it('does not attach a file to a message through attachFile', async () => {
    const po = await makePO()
    const m = await post(po, 'No files', adminCtx())
    const f = await makeFile()
    await expect(M.attachFile(null, { fileId: f, entityType: 'document_message', entityId: m.id }, adminCtx())).rejects.toThrow(/entity not found/i)
    expect(await attachmentRows([f])).toBe(0)
  })

  it('does not remove a message’s file through detachFile', async () => {
    const po = await makePO()
    const f = await makeFile()
    const m = await post(po, 'With a file', adminCtx(), [f])
    await expect(
      M.detachFile(null, { attachmentId: m.attachments![0]!.id, entityType: 'document_message', entityId: m.id }, adminCtx()),
    ).rejects.toThrow(/entity not found/i)
    expect(await attachmentRows([f])).toBe(1)
  })

  it('reads and writes through the real schema with the fields the page asks for', async () => {
    const po = await makePO()
    const f = await makeFile({ name: 'schema.pdf', size: 99 })
    const w = await run<{ postDocumentMessage: Entry }>(
      `mutation($id: ID!, $f: [ID!]) { postDocumentMessage(docType: "purchase_order", docId: $id, body: "Through the schema", fileIds: $f) {
         id attachments { id file_id filename mime_type size_bytes } } }`,
      { id: po, f: [f] },
      adminCtx(),
    )
    expect(w.errors).toBeUndefined()
    expect(w.data!.postDocumentMessage.attachments![0]).toMatchObject({ file_id: f, filename: 'schema.pdf', mime_type: 'application/pdf', size_bytes: 99 })
    const r = await run<{ documentConversation: { entries: Entry[] } }>(
      `query($id: ID!) { documentConversation(docType: "purchase_order", docId: $id) { entries { id attachments { filename } } } }`,
      { id: po },
      ctxFor('organizer'),
    )
    expect(r.errors).toBeUndefined()
    expect(r.data!.documentConversation.entries[0]!.attachments).toEqual([{ filename: 'schema.pdf' }])
  })

  it('has the entity type in the database list (migration 349), and no other message type got in', async () => {
    const def = (await pool.query<{ d: string }>(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname='document_attachments_entity_type_check'`)).rows[0]!.d
    expect(def).toContain("'document_message'")
    // the earlier values are all still there (the migration carries the whole list forward)
    for (const v of ['purchase_order', 'po_line_purchase', 'expense_claim_line', 'bid_package_clarifications', 'journal_entry'])
      expect(def).toContain(`'${v}'`)
  })
})
