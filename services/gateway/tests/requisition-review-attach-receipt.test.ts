// A purchase with no receipt photo, in the organizer review (playbook #140). The review checks that every purchase has a receipt
// (buyingGatesReason, gate 2) and its receipts window is read-only, so a purchase that lost its photo (REQ-2026-0147, line 5)
// blocked the whole review and nobody could fix it. attachReviewPurchaseReceipt lets the organizer or an admin attach one, in
// Organizer Review only, and only to a purchase that has none.
//
// Real Postgres, real mutations. The lost photo is made the way it really happens: the photo is removed from the purchase with the
// real detachFile mutation, which clears the link. One user per role: the organizer (a plain user), a buyer, a PO Admin (a plain user
// holding the po_admin position), a stranger, an admin and an admin of another company.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'
import { passReview, confirmCheck, toLegacyReview } from './review-helpers.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const OTHER_COMPANY_ID = 'f0000000-0000-0000-0000-000000000010'
const EMAIL_PREFIX = 'review-attach-rcpt-test-'
const CODE_PREFIX = 'RVATTACHTEST-'
const VENDOR_PREFIX = 'RVATTACHTEST-VENDOR-'
const FILE_PREFIX = 'rvattachtest/'
const EMP_PREFIX = 'RVATTACHTEST-EMP-'

type Who = 'organizer' | 'buyer' | 'poadmin' | 'stranger' | 'admin' | 'foreignadmin'
const WHO: Who[] = ['organizer', 'buyer', 'poadmin', 'stranger', 'admin', 'foreignadmin']
const userIds = {} as Record<Who, string>
let projectId: string
let vendorA: string
let vendorB: string

type TestCtx = {
  auth: { companyId: string; userId: string; role: string; module: string; sessionId: string }
}
const ADMINS: Who[] = ['admin', 'foreignadmin']
const ctxFor = (who: Who, role?: string, companyId = COMPANY_ID): TestCtx => ({
  auth: {
    companyId,
    userId: userIds[who],
    role: role ?? (ADMINS.includes(who) ? 'system_admin' : 'user'),
    module: 'all',
    sessionId: 'rvattach-test',
  },
})
// A plain user cannot create a requisition or record a purchase in this fixture: act as an administrator WITH that user's id.
const asAdmin = (who: Who): TestCtx => ctxFor(who, 'system_admin')
const foreign = (): TestCtx => ctxFor('foreignadmin', 'system_admin', OTHER_COMPANY_ID)

type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

async function makeFile(
  over: { companyId?: string; owner?: Who; status?: string; name?: string } = {},
): Promise<string> {
  const f = await pool.query<{ id: string }>(
    `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
     VALUES ($1,$2,$3,$5,'image/jpeg',1024,'attachment',$4) RETURNING id`,
    [
      over.companyId ?? COMPANY_ID,
      userIds[over.owner ?? 'organizer'],
      `${FILE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      over.status ?? 'uploaded',
      over.name ?? 'receipt.jpg',
    ],
  )
  return f.rows[0]!.id
}

async function lineIds(reqId: string): Promise<string[]> {
  return (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE requisition_id=$1 ORDER BY line_number`, [reqId])).rows.map(
    (r) => r.id,
  )
}
async function statusOf(reqId: string): Promise<string> {
  return (await pool.query<{ status: string }>(`SELECT status FROM requisitions WHERE id=$1`, [reqId])).rows[0]!.status
}
async function logActions(reqId: string): Promise<string[]> {
  return (
    await pool.query<{ action: string }>(`SELECT action FROM requisition_approval_log WHERE requisition_id=$1 ORDER BY created_at, id`, [reqId])
  ).rows.map((r) => r.action)
}
async function purchaseRow(id: string) {
  return (
    await pool.query<{ receipt_attachment_id: string | null; attachments: number }>(
      `SELECT receipt_attachment_id,
              (SELECT count(*)::int FROM document_attachments da WHERE da.entity_type='po_line_purchase' AND da.entity_id=plp.id) AS attachments
         FROM po_line_purchases plp WHERE id=$1`,
      [id],
    )
  ).rows[0]!
}
async function fileStatus(id: string): Promise<string> {
  return (await pool.query<{ status: string }>(`SELECT status FROM files WHERE id=$1`, [id])).rows[0]!.status
}

interface Bought {
  reqId: string
  lines: string[]
  purchases: string[]
}
// A direct supply requisition with `n` lines (5 x 40 USD each), approved and bought by the buyer, each with a receipt: lines 1 and 2 from
// vendor A and the rest from vendor B. The last purchase takes it to the review.
async function reachReview(n = 2): Promise<Bought> {
  const created = (await M.createRequisition(
    null,
    {
      input: { reason: 'Test purpose',
        purpose: 'direct_supply',
        project_id: projectId,
        lines: Array.from({ length: n }, (_, i) => ({
          description: `Item ${i + 1}`,
          qty: 5,
          unit_price: 40,
          uom: 'pc',
          requested_currency_code: 'USD',
        })),
      },
    },
    asAdmin('organizer'),
  )) as { id: string }
  await M.submitRequisitionDirectSupply(null, { id: created.id }, asAdmin('organizer'))
  await confirmCheck(created.id, ctxFor('admin'))
  await M.approveRequisition(null, { id: created.id }, ctxFor('admin'))
  const lines = await lineIds(created.id)
  const purchases: string[] = []
  for (const [i, lineId] of lines.entries()) {
    const p = (await M.recordLinePurchase(
      null,
      {
        input: {
          lineId,
          vendorId: i < 2 ? vendorA : vendorB,
          qty: 5,
          actualUnitPrice: 40,
          currencyCode: 'USD',
          receiptFileId: await makeFile({ owner: 'admin' }),
        },
      },
      asAdmin('buyer'),
    )) as { id: string }
    purchases.push(p.id)
  }
  // Finish Buying now forks the purchase orders straight to Sourcing (playbook #144)
  expect(await statusOf(created.id)).toBe('sourcing')
  // the review after buying is only reached through a leftover now (playbook #144): rebuild that state
  await toLegacyReview(created.id, lines)
  return { reqId: created.id, lines, purchases }
}

// The photo of a purchase is removed with the real mutation (the path that clears the receipt link), leaving a purchase with none.
async function losePhoto(purchaseId: string): Promise<void> {
  const att = await pool.query<{ id: string }>(
    `SELECT id FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1`,
    [purchaseId],
  )
  for (const a of att.rows)
    await M.detachFile(null, { attachmentId: a.id, entityType: 'po_line_purchase', entityId: purchaseId }, ctxFor('admin'))
  const row = await purchaseRow(purchaseId)
  expect(row.receipt_attachment_id).toBeNull()
  expect(row.attachments).toBe(0)
}

const attach = (purchaseId: string, fileId: string, who: Who = 'organizer') =>
  M.attachReviewPurchaseReceipt(null, { purchaseId, fileId }, ctxFor(who))
const confirm = (reqId: string, who: Who = 'organizer') => M.confirmReview(null, { requisitionId: reqId }, ctxFor(who))

async function cleanup(): Promise<void> {
  const reqs = `SELECT id FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`
  const params = [COMPANY_ID, `${EMAIL_PREFIX}%`]
  await pool.query(
    `DELETE FROM po_line_purchases WHERE po_line_id IN (SELECT id FROM po_lines WHERE requisition_id IN (${reqs}) OR po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs})))`,
    params,
  )
  await pool.query(`DELETE FROM document_attachments WHERE file_id IN (SELECT id FROM files WHERE file_key LIKE $1)`, [`${FILE_PREFIX}%`])
  await pool.query(`DELETE FROM files WHERE file_key LIKE $1`, [`${FILE_PREFIX}%`])
  await pool.query(
    `DELETE FROM service_outbox WHERE payload->>'requisitionId' IN (SELECT id::text FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2))`,
    params,
  )
  await pool.query(`DELETE FROM po_edit_requests WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_review_removed_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approved_totals WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisition_approval_log WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_approval_log WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE requisition_id IN (${reqs}))`, params)
  await pool.query(`DELETE FROM purchase_orders WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM po_lines WHERE requisition_id IN (${reqs})`, params)
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id IN (SELECT id FROM users WHERE email LIKE $2)`, params)
  await pool.query(`DELETE FROM project_cost_actuals WHERE project_id IN (SELECT id FROM projects WHERE code LIKE $1)`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM projects WHERE code LIKE $1`, [`${CODE_PREFIX}%`])
  await pool.query(`DELETE FROM vendors WHERE name LIKE $1`, [`${VENDOR_PREFIX}%`])
  await pool.query(
    `DELETE FROM po_position_assignments WHERE employee_id IN (SELECT id FROM employees WHERE employee_number LIKE $1)`,
    [`${EMP_PREFIX}%`],
  )
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${EMP_PREFIX}%`])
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
  const emp = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number)
     VALUES ($1,$2,'Poadmin','Tester',CURRENT_DATE,$3) RETURNING id`,
    [COMPANY_ID, userIds.poadmin, `${EMP_PREFIX}poadmin`],
  )
  await pool.query(
    `INSERT INTO po_position_assignments (company_id, employee_id, position, department_id, branch_id, is_active, assigned_by)
     VALUES ($1,$2,'po_admin',NULL,NULL,true,$3)`,
    [COMPANY_ID, emp.rows[0]!.id, userIds.admin],
  )
  projectId = (
    await pool.query<{ id: string }>(
      `INSERT INTO projects (company_id, code, name, status, created_by) VALUES ($1,$2,'Attach receipt test project','approved',$3) RETURNING id`,
      [COMPANY_ID, `${CODE_PREFIX}A`, userIds.admin],
    )
  ).rows[0]!.id
  const vendor = async (n: string) =>
    (
      await pool.query<{ id: string }>(`INSERT INTO vendors (company_id, name) VALUES ($1,$2) RETURNING id`, [
        COMPANY_ID,
        `${VENDOR_PREFIX}${n}-${Date.now()}`,
      ])
    ).rows[0]!.id
  vendorA = await vendor('A')
  vendorB = await vendor('B')
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM users WHERE email LIKE $1`, [`${EMAIL_PREFIX}%`])
  await pool.end()
})

describe('the dead end this fixes', () => {
  it('a purchase with no photo blocks the review, and attaching one lets the organizer confirm it', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    // the review is blocked, with the message of REQ-2026-0147
    await expect(confirm(b.reqId)).rejects.toThrow(/Attach a receipt photo to every recorded purchase/)
    expect(await statusOf(b.reqId)).toBe('organizer_review')

    await attach(b.purchases[1]!, await makeFile())

    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })
})

describe('attaching a receipt to a purchase that has none', () => {
  it('links the file as the purchase\'s receipt, marks it attached and writes one log row', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const file = await makeFile()
    const before = await logActions(b.reqId)
    await attach(b.purchases[0]!, file)

    const row = await purchaseRow(b.purchases[0]!)
    expect(row.attachments).toBe(1)
    const att = await pool.query<{ id: string; file_id: string; entity_type: string }>(
      `SELECT id, file_id, entity_type FROM document_attachments WHERE entity_id=$1`,
      [b.purchases[0]],
    )
    expect(att.rows).toHaveLength(1)
    expect(att.rows[0]!.file_id).toBe(file)
    expect(att.rows[0]!.entity_type).toBe('po_line_purchase')
    expect(row.receipt_attachment_id).toBe(att.rows[0]!.id)
    expect(await fileStatus(file)).toBe('attached')
    const after = await logActions(b.reqId)
    expect(after.slice(before.length)).toEqual(['review_receipt_attached'])
  })

  it('says in the log which purchase it was, and returns the requisition', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const res = (await attach(b.purchases[1]!, await makeFile())) as { id: string; status: string }
    expect(res.id).toBe(b.reqId)
    expect(res.status).toBe('organizer_review')
    const note = (
      await pool.query<{ notes: string }>(
        `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='review_receipt_attached'`,
        [b.reqId],
      )
    ).rows[0]!.notes
    expect(note).toBe('Attached a receipt to Item 2: 5 × 40 USD')
  })

  it('is allowed to an admin acting for the organizer', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    await M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[0], fileId: await makeFile({ owner: 'admin' }) }, ctxFor('admin'))
    expect((await purchaseRow(b.purchases[0]!)).receipt_attachment_id).not.toBeNull()
  })

  it('a purchase that already has a receipt is never given another from the review, and nothing changes', async () => {
    const b = await reachReview()
    const before = await purchaseRow(b.purchases[0]!)
    const file = await makeFile()
    await expect(attach(b.purchases[0]!, file)).rejects.toThrow(/already has a receipt/)
    const after = await purchaseRow(b.purchases[0]!)
    expect(after).toEqual(before)
    expect(await fileStatus(file)).toBe('uploaded')
    expect(await logActions(b.reqId)).not.toContain('review_receipt_attached')
  })

  it('a second attach to the same purchase is refused', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    await attach(b.purchases[1]!, await makeFile())
    await expect(attach(b.purchases[1]!, await makeFile())).rejects.toThrow(/already has a receipt/)
    expect((await purchaseRow(b.purchases[1]!)).attachments).toBe(1)
  })
})

describe('who may attach', () => {
  it.each(['buyer', 'poadmin', 'stranger'] as const)('%s may not, and nothing is written', async (who) => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const file = await makeFile({ owner: who })
    await expect(attach(b.purchases[0]!, file, who)).rejects.toThrow(/Only the requisition's organizer, or an admin/)
    const row = await purchaseRow(b.purchases[0]!)
    expect(row.receipt_attachment_id).toBeNull()
    expect(row.attachments).toBe(0)
    expect(await fileStatus(file)).toBe('uploaded')
    expect(await logActions(b.reqId)).not.toContain('review_receipt_attached')
  })

  it('an admin of another company cannot see the purchase at all', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const file = await makeFile({ companyId: OTHER_COMPANY_ID, owner: 'foreignadmin' })
    await expect(
      M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[0], fileId: file }, foreign()),
    ).rejects.toThrow(/Purchase entry not found/)
    expect((await purchaseRow(b.purchases[0]!)).attachments).toBe(0)
  })

  it('an unknown purchase is refused', async () => {
    await expect(attach('00000000-0000-0000-0000-000000000000', await makeFile())).rejects.toThrow(/Purchase entry not found/)
  })
})

describe('only in Organizer Review', () => {
  it('is refused once the review has been submitted for approval', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    // a change makes the PO Admin's approval necessary, and the submit is blocked until the photo is there: put it back through the
    // review's own way first, then change a price and submit; the requisition is then waiting for approval
    await attach(b.purchases[0]!, await makeFile())
    await M.editReviewPurchase(null, { reason: 'Test reason', purchaseId: b.purchases[1], actualUnitPrice: 41 }, ctxFor('organizer'))
    await M.submitReviewForApproval(null, { requisitionId: b.reqId }, ctxFor('organizer'))
    expect(await statusOf(b.reqId)).toBe('review_approval')
    await losePhoto(b.purchases[1]!)
    const file = await makeFile()
    await expect(attach(b.purchases[1]!, file)).rejects.toThrow(/only while the requisition is in Organizer Review/)
    expect((await purchaseRow(b.purchases[1]!)).attachments).toBe(0)
  })

  it('is refused after the purchase orders exist', async () => {
    const b = await reachReview()
    await passReview(b.reqId, ctxFor('organizer'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
    await losePhoto(b.purchases[0]!)
    await expect(attach(b.purchases[0]!, await makeFile())).rejects.toThrow(/only while the requisition is in Organizer Review/)
  })
})

describe('the file', () => {
  it.each([
    ['one another user uploaded', async () => makeFile({ owner: 'stranger' })],
    ['one that is already attached to something', async () => makeFile({ status: 'attached' })],
    ['one of another company', async () => makeFile({ companyId: OTHER_COMPANY_ID, owner: 'foreignadmin' })],
    // uploaded by the same person, but into another company's files: only this company's files can be used
    ['one of another company that the same person uploaded', async () => makeFile({ companyId: OTHER_COMPANY_ID, owner: 'organizer' })],
    ['one that was never uploaded', async () => makeFile({ status: 'pending' })],
    ['an id that does not exist', async () => '00000000-0000-0000-0000-000000000000'],
  ] as const)('is refused: %s', async (_name, make) => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const file = await make()
    await expect(attach(b.purchases[0]!, file)).rejects.toThrow(/Receipt file not found or not yet uploaded/)
    const row = await purchaseRow(b.purchases[0]!)
    expect(row.receipt_attachment_id).toBeNull()
    expect(row.attachments).toBe(0)
    expect(await logActions(b.reqId)).not.toContain('review_receipt_attached')
  })

  it('is refused when it is not a receipt-type file (only plain attachments are taken)', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const f = await pool.query<{ id: string }>(
      `INSERT INTO files (company_id, uploaded_by, file_key, original_filename, mime_type, size_bytes, category, status)
       VALUES ($1,$2,$3,'id.jpg','image/jpeg',1024,'identity','uploaded') RETURNING id`,
      [COMPANY_ID, userIds.organizer, `${FILE_PREFIX}ident-${Date.now()}`],
    )
    await expect(attach(b.purchases[0]!, f.rows[0]!.id)).rejects.toThrow(/Receipt file not found or not yet uploaded/)
  })
})

describe('using a photo the requisition already has (one bill covers several items)', () => {
  const reuse = (purchaseId: string, attachmentId: string, who: Who = 'organizer') =>
    M.attachReviewPurchaseReceipt(null, { purchaseId, reuseAttachmentId: attachmentId }, ctxFor(who))
  const attachmentOf = async (purchaseId: string) =>
    (
      await pool.query<{ id: string; file_id: string }>(
        `SELECT id, file_id FROM document_attachments WHERE entity_type='po_line_purchase' AND entity_id=$1 ORDER BY created_at, id`,
        [purchaseId],
      )
    ).rows

  it('gives the purchase its own attachment row on the same file, leaves the source alone, and lets the review go on', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    const sourceBefore = await purchaseRow(b.purchases[0]!)

    await reuse(b.purchases[1]!, source.id)

    const mine = await attachmentOf(b.purchases[1]!)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.file_id).toBe(source.file_id)
    expect(mine[0]!.id).not.toBe(source.id)
    expect((await purchaseRow(b.purchases[1]!)).receipt_attachment_id).toBe(mine[0]!.id)
    // the source purchase still has exactly what it had
    expect(await purchaseRow(b.purchases[0]!)).toEqual(sourceBefore)
    expect(await fileStatus(source.file_id)).toBe('attached')
    const note = (
      await pool.query<{ notes: string }>(
        `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action='review_receipt_attached'`,
        [b.reqId],
      )
    ).rows[0]!.notes
    expect(note).toBe('Attached a receipt to Item 2: 5 × 40 USD (the photo of #1 Item 1)')
    await confirm(b.reqId)
    expect(await statusOf(b.reqId)).toBe('sourcing')
  })

  it('can use a second photo that sits on another purchase without being its linked receipt (REQ-2026-0147: #2 had two)', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const extraFile = await makeFile()
    const extra = await pool.query<{ id: string }>(
      `INSERT INTO document_attachments (entity_type, entity_id, file_id, uploaded_by) VALUES ('po_line_purchase',$1,$2,$3) RETURNING id`,
      [b.purchases[0], extraFile, userIds.buyer],
    )
    await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [extraFile])
    await reuse(b.purchases[1]!, extra.rows[0]!.id)
    const mine = await attachmentOf(b.purchases[1]!)
    expect(mine.map((m) => m.file_id)).toEqual([extraFile])
    expect((await purchaseRow(b.purchases[1]!)).receipt_attachment_id).toBe(mine[0]!.id)
    // the first purchase still has both of its photos
    expect(await attachmentOf(b.purchases[0]!)).toHaveLength(2)
  })

  it('removing the photo from one purchase leaves the other purchase\'s photo and the file in place', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    await reuse(b.purchases[1]!, source.id)
    const mine = (await attachmentOf(b.purchases[1]!))[0]!
    await M.detachFile(null, { attachmentId: mine.id, entityType: 'po_line_purchase', entityId: b.purchases[1] }, ctxFor('admin'))
    expect(await attachmentOf(b.purchases[0]!)).toHaveLength(1)
    expect((await purchaseRow(b.purchases[0]!)).receipt_attachment_id).toBe(source.id)
    expect(await fileStatus(source.file_id)).toBe('attached')
  })

  it('needs exactly one of a new file and a photo to reuse', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    const both = M.attachReviewPurchaseReceipt(
      null,
      { purchaseId: b.purchases[1], fileId: await makeFile(), reuseAttachmentId: source.id },
      ctxFor('organizer'),
    )
    await expect(both).rejects.toThrow(/either a new receipt file or a photo this requisition already has/)
    await expect(M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[1] }, ctxFor('organizer'))).rejects.toThrow(
      /either a new receipt file or a photo this requisition already has/,
    )
    expect((await purchaseRow(b.purchases[1]!)).attachments).toBe(0)
  })

  it('refuses a photo that is not one of this requisition\'s receipts, and writes nothing', async () => {
    const mine = await reachReview()
    const other = await reachReview()
    await losePhoto(mine.purchases[1]!)
    const foreignPhoto = (await attachmentOf(other.purchases[0]!))[0]!
    await expect(reuse(mine.purchases[1]!, foreignPhoto.id)).rejects.toThrow(/not one of this requisition's receipts/)
    await expect(reuse(mine.purchases[1]!, '00000000-0000-0000-0000-000000000000')).rejects.toThrow(
      /not one of this requisition's receipts/,
    )
    expect((await purchaseRow(mine.purchases[1]!)).attachments).toBe(0)
    expect(await logActions(mine.reqId)).not.toContain('review_receipt_attached')
  })

  it('refuses an attachment of another kind of document that happens to carry a purchase\'s id', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const file = await makeFile()
    const odd = await pool.query<{ id: string }>(
      `INSERT INTO document_attachments (entity_type, entity_id, file_id, uploaded_by) VALUES ('purchase_order',$1,$2,$3) RETURNING id`,
      [b.purchases[0], file, userIds.buyer],
    )
    await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [file])
    await expect(reuse(b.purchases[1]!, odd.rows[0]!.id)).rejects.toThrow(/not one of this requisition's receipts/)
  })

  it('refuses the purchase\'s own leftover attachment: it must come from another purchase', async () => {
    const b = await reachReview()
    // the link is cleared but the attachment row stays (the state a purchase can be left in)
    await pool.query(`UPDATE po_line_purchases SET receipt_attachment_id=NULL WHERE id=$1`, [b.purchases[1]])
    const own = (await attachmentOf(b.purchases[1]!))[0]!
    await expect(reuse(b.purchases[1]!, own.id)).rejects.toThrow(/not one of this requisition's receipts/)
    expect((await purchaseRow(b.purchases[1]!)).receipt_attachment_id).toBeNull()
  })

  it('refuses a photo whose file is no longer an attached file (removed or never confirmed)', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    await pool.query(`UPDATE files SET status='pending' WHERE id=$1`, [source.file_id])
    try {
      await expect(reuse(b.purchases[1]!, source.id)).rejects.toThrow(/not one of this requisition's receipts/)
    } finally {
      await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [source.file_id])
    }
    expect((await purchaseRow(b.purchases[1]!)).attachments).toBe(0)
  })

  it('refuses a photo whose file belongs to another company', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    await pool.query(`UPDATE files SET company_id=$2 WHERE id=$1`, [source.file_id, OTHER_COMPANY_ID])
    try {
      await expect(reuse(b.purchases[1]!, source.id)).rejects.toThrow(/not one of this requisition's receipts/)
    } finally {
      await pool.query(`UPDATE files SET company_id=$2 WHERE id=$1`, [source.file_id, COMPANY_ID])
    }
  })

  it('is refused to the people who may not attach, and to a purchase that already has a receipt', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const source = (await attachmentOf(b.purchases[0]!))[0]!
    for (const who of ['buyer', 'poadmin', 'stranger'] as const)
      await expect(reuse(b.purchases[1]!, source.id, who)).rejects.toThrow(/Only the requisition's organizer, or an admin/)
    await expect(reuse(b.purchases[0]!, source.id)).rejects.toThrow(/already has a receipt/)
    expect((await purchaseRow(b.purchases[1]!)).attachments).toBe(0)
  })
})
describe('a review reopened for a purchase order Finance sent back', () => {
  // three lines: 1 and 2 from vendor A, 3 from vendor B; both purchase orders reach Finance review, Finance returns A's
  async function reopened() {
    const b = await reachReview(3)
    await passReview(b.reqId, ctxFor('organizer'))
    const pos = await pool.query<{ id: string; vendor_id: string }>(`SELECT id, vendor_id FROM purchase_orders WHERE requisition_id=$1`, [b.reqId])
    const a = pos.rows.find((p) => p.vendor_id === vendorA)!
    const other = pos.rows.find((p) => p.vendor_id === vendorB)!
    for (const po of [a, other]) {
      await pool.query(`UPDATE po_lines SET qty_received = qty_ordered WHERE po_id=$1`, [po.id])
      await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
    }
    const aLines = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE po_id=$1 ORDER BY line_number`, [a.id])).rows
    await M.returnPOToOrganizer(
      null,
      { id: a.id, reason: 'Receipts do not match', lineFlags: [{ lineId: aLines[0]!.id, reason: 'Wrong receipt' }] },
      ctxFor('admin'),
    )
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    return b
  }

  it('lets a purchase of the returned purchase order get its receipt', async () => {
    const b = await reopened()
    await losePhoto(b.purchases[0]!)
    await attach(b.purchases[0]!, await makeFile())
    expect((await purchaseRow(b.purchases[0]!)).receipt_attachment_id).not.toBeNull()
  })

  it('refuses a purchase of a purchase order that was not sent back, and says which one can be changed', async () => {
    const b = await reopened()
    await losePhoto(b.purchases[2]!)
    const file = await makeFile()
    await expect(attach(b.purchases[2]!, file)).rejects.toThrow(/which was not sent back: only .+ can be changed in this review/)
    expect((await purchaseRow(b.purchases[2]!)).attachments).toBe(0)
    expect(await fileStatus(file)).toBe('uploaded')
  })
})

// A purchase that HAS a receipt gets another one (playbook #141): the organizer or an admin, in Organizer Review only. The old photo
// leaves this purchase only, the change counts toward a PO Admin's approval, and the purchase remembers what it had.
describe('replacing the receipt of a purchase that has one', () => {
  const Q = resolvers.Query as unknown as Mut
  const replace = (purchaseId: string, fileId: string, who: Who = 'organizer') =>
    M.replaceReviewPurchaseReceipt(null, { reason: 'Test reason', purchaseId, fileId }, ctxFor(who))
  const replaceReuse = (purchaseId: string, attachmentId: string, who: Who = 'organizer') =>
    M.replaceReviewPurchaseReceipt(null, { reason: 'Test reason', purchaseId, reuseAttachmentId: attachmentId }, ctxFor(who))
  const attachmentsOf = async (purchaseId: string) =>
    (
      await pool.query<{ id: string; file_id: string; name: string }>(
        `SELECT da.id, da.file_id, f.original_filename AS name
           FROM document_attachments da JOIN files f ON f.id=da.file_id
          WHERE da.entity_type='po_line_purchase' AND da.entity_id=$1 ORDER BY da.created_at, da.id`,
        [purchaseId],
      )
    ).rows
  const marks = async (purchaseId: string) =>
    (
      await pool.query<{ at: string | null; by: string | null; was: string | null }>(
        `SELECT review_receipt_changed_at AS at, review_receipt_changed_by AS by, review_receipt_was AS was FROM po_line_purchases WHERE id=$1`,
        [purchaseId],
      )
    ).rows[0]!
  const reviewOf = async (reqId: string) =>
    (
      (await Q.requisition(null, { id: reqId }, ctxFor('admin'))) as {
        review: { needs_approval: boolean; approval_reason: string | null; receipt_changed_count: number } | null
      }
    ).review!
  const noteOf = async (reqId: string, action: string) =>
    (
      await pool.query<{ notes: string }>(
        `SELECT notes FROM requisition_approval_log WHERE requisition_id=$1 AND action=$2`,
        [reqId, action],
      )
    ).rows[0]?.notes

  it('puts the new photo on the purchase, detaches the old one, records the change and writes the old and new names to the Log', async () => {
    const b = await reachReview()
    const old = (await attachmentsOf(b.purchases[0]!))[0]!
    const file = await makeFile({ name: 'new-bill.jpg' })
    const res = (await replace(b.purchases[0]!, file)) as { id: string; status: string }
    expect(res.status).toBe('organizer_review')
    const now = await attachmentsOf(b.purchases[0]!)
    expect(now).toHaveLength(1)
    expect(now[0]!.file_id).toBe(file)
    expect((await purchaseRow(b.purchases[0]!)).receipt_attachment_id).toBe(now[0]!.id)
    expect(await fileStatus(file)).toBe('attached')
    // nothing else uses the old file any more, so it is released like any removed photo
    expect(await fileStatus(old.file_id)).toBe('uploaded')
    const m = await marks(b.purchases[0]!)
    expect(m.at).not.toBeNull()
    expect(m.by).toBe(userIds.organizer)
    expect(m.was).toBe('receipt.jpg')
    expect(await noteOf(b.reqId, 'review_receipt_replaced')).toBe(
      'Replaced the receipt of Item 1: receipt.jpg → new-bill.jpg. Reason: Test reason',
    )
    // the other purchase is untouched
    expect(await marks(b.purchases[1]!)).toEqual({ at: null, by: null, was: null })
  })

  // Why the receipt is changed (migration 341, playbook #147): a replacement is a change the approver reads about, attaching a missing
  // receipt is not one.
  const receiptReasons = async (reqId: string) =>
    (
      await pool.query<{ kind: string; target_id: string; reason: string }>(
        `SELECT kind, target_id, reason FROM requisition_review_change_reasons WHERE requisition_id=$1 ORDER BY created_at, id`,
        [reqId],
      )
    ).rows

  it.each([
    ['no reason', {}],
    ['an empty reason', { reason: '' }],
    ['a blank reason', { reason: '   ' }],
  ])('refuses a replacement with %s: the old photo stays, nothing is marked', async (_name, extra) => {
    const b = await reachReview()
    const before = await attachmentsOf(b.purchases[0]!)
    const file = await makeFile({ name: 'unexplained.jpg' })
    await expect(
      M.replaceReviewPurchaseReceipt(null, { purchaseId: b.purchases[0], fileId: file, ...extra }, ctxFor('organizer')),
    ).rejects.toThrow(/Write the reason for this change/)
    expect((await attachmentsOf(b.purchases[0]!)).map((a) => a.id)).toEqual(before.map((a) => a.id))
    expect(await fileStatus(file)).toBe('uploaded')
    expect(await marks(b.purchases[0]!)).toEqual({ at: null, by: null, was: null })
    expect(await receiptReasons(b.reqId)).toEqual([])
  })

  it('keeps the reason of a replacement with the purchase, trimmed, for the approver', async () => {
    const b = await reachReview()
    const file = await makeFile({ name: 'clearer.jpg' })
    await M.replaceReviewPurchaseReceipt(null, { purchaseId: b.purchases[0], fileId: file, reason: '  The first photo was unreadable  ' }, ctxFor('organizer'))
    const rows = await receiptReasons(b.reqId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'receipt', target_id: b.purchases[0], reason: 'The first photo was unreadable' })
  })

  it('attaching a receipt to a purchase that has none needs no reason and leaves none', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[0]!)
    const file = await makeFile({ name: 'missing-one.jpg' })
    await M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[0], fileId: file }, ctxFor('organizer'))
    expect(await receiptReasons(b.reqId)).toEqual([])
  })

  it('can take a photo the requisition already has, and says which purchase it came from', async () => {
    const b = await reachReview()
    const source = (await attachmentsOf(b.purchases[0]!))[0]!
    const old = (await attachmentsOf(b.purchases[1]!))[0]!
    await replaceReuse(b.purchases[1]!, source.id)
    const mine = await attachmentsOf(b.purchases[1]!)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.file_id).toBe(source.file_id)
    expect(mine[0]!.id).not.toBe(source.id)
    expect(await attachmentsOf(b.purchases[0]!)).toHaveLength(1)
    expect(await fileStatus(old.file_id)).toBe('uploaded')
    expect(await noteOf(b.reqId, 'review_receipt_replaced')).toBe(
      'Replaced the receipt of Item 2: receipt.jpg → receipt.jpg (the photo of #1 Item 1). Reason: Test reason',
    )
  })

  it('leaves a bill that another purchase also carries on that purchase', async () => {
    const b = await reachReview()
    await losePhoto(b.purchases[1]!)
    const shared = (await attachmentsOf(b.purchases[0]!))[0]!
    await M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[1], reuseAttachmentId: shared.id }, ctxFor('organizer'))
    expect((await attachmentsOf(b.purchases[1]!))[0]!.file_id).toBe(shared.file_id)
    // now purchase 2 changes to its own bill: purchase 1 keeps the shared one, and the file stays attached
    await replace(b.purchases[1]!, await makeFile({ name: 'mine.jpg' }))
    const first = await attachmentsOf(b.purchases[0]!)
    expect(first).toHaveLength(1)
    expect(first[0]!.id).toBe(shared.id)
    expect((await purchaseRow(b.purchases[0]!)).receipt_attachment_id).toBe(shared.id)
    expect(await fileStatus(shared.file_id)).toBe('attached')
    expect((await attachmentsOf(b.purchases[1]!))[0]!.name).toBe('mine.jpg')
  })

  it('keeps an extra photo the purchase carries: only its receipt is replaced', async () => {
    const b = await reachReview()
    const extraFile = await makeFile({ name: 'extra.jpg' })
    await pool.query(
      `INSERT INTO document_attachments (entity_type, entity_id, file_id, uploaded_by) VALUES ('po_line_purchase',$1,$2,$3)`,
      [b.purchases[0], extraFile, userIds.buyer],
    )
    await pool.query(`UPDATE files SET status='attached' WHERE id=$1`, [extraFile])
    await replace(b.purchases[0]!, await makeFile({ name: 'new.jpg' }))
    const names = (await attachmentsOf(b.purchases[0]!)).map((a) => a.name).sort()
    expect(names).toEqual(['extra.jpg', 'new.jpg'])
  })

  it('counts as a change a PO Admin has to approve, and the marks end with the review', async () => {
    const b = await reachReview()
    expect(await reviewOf(b.reqId)).toMatchObject({ needs_approval: false, receipt_changed_count: 0 })
    await replace(b.purchases[0]!, await makeFile({ name: 'new.jpg' }))
    expect(await reviewOf(b.reqId)).toMatchObject({
      needs_approval: true,
      receipt_changed_count: 1,
      approval_reason: '1 receipt was replaced',
    })
    await expect(confirm(b.reqId)).rejects.toThrow(/A PO Admin must approve this first \(1 receipt was replaced\)/)
    expect(await statusOf(b.reqId)).toBe('organizer_review')
    await M.submitReviewForApproval(null, { requisitionId: b.reqId }, ctxFor('organizer'))
    await M.approveReview(null, { requisitionId: b.reqId }, ctxFor('poadmin'))
    expect(await statusOf(b.reqId)).toBe('sourcing')
    expect(await marks(b.purchases[0]!)).toEqual({ at: null, by: null, was: null })
  })

  it('counts each purchase once, and a second change keeps the receipt it had when the review began', async () => {
    const b = await reachReview()
    await replace(b.purchases[0]!, await makeFile({ name: 'second.jpg' }))
    await replace(b.purchases[0]!, await makeFile({ name: 'third.jpg' }))
    expect((await marks(b.purchases[0]!)).was).toBe('receipt.jpg')
    expect((await reviewOf(b.reqId)).receipt_changed_count).toBe(1)
    await replace(b.purchases[1]!, await makeFile({ name: 'other.jpg' }))
    expect((await reviewOf(b.reqId)).receipt_changed_count).toBe(2)
    expect((await reviewOf(b.reqId)).approval_reason).toBe('2 receipts were replaced')
    // the Log has one row per change
    expect((await logActions(b.reqId)).filter((a) => a === 'review_receipt_replaced')).toHaveLength(3)
  })

  it('says so on the purchase the page reads: when it changed and the file it had', async () => {
    const b = await reachReview()
    await replace(b.purchases[0]!, await makeFile({ name: 'new.jpg' }))
    const seen = (await Q.requisition(null, { id: b.reqId }, ctxFor('admin'))) as {
      lines: {
        purchases: {
          id: string
          review_receipt_was: string | null
          review_receipt_changed_at: string | null
          receipt_filename: string | null
        }[]
      }[]
    }
    const all = seen.lines.flatMap((l) => l.purchases)
    const changed = all.find((p) => p.id === b.purchases[0])!
    expect(changed.review_receipt_was).toBe('receipt.jpg')
    expect(changed.review_receipt_changed_at).not.toBeNull()
    expect(changed.receipt_filename).toBe('new.jpg')
    const untouched = all.find((p) => p.id === b.purchases[1])!
    expect(untouched.review_receipt_was).toBeNull()
    expect(untouched.review_receipt_changed_at).toBeNull()
  })

  describe('what it refuses (nothing changes)', () => {
    const unchanged = async (b: Bought, file?: string) => {
      const a = await attachmentsOf(b.purchases[0]!)
      expect(a).toHaveLength(1)
      expect(a[0]!.name).toBe('receipt.jpg')
      expect(await marks(b.purchases[0]!)).toEqual({ at: null, by: null, was: null })
      expect(await logActions(b.reqId)).not.toContain('review_receipt_replaced')
      if (file) expect(await fileStatus(file)).toBe('uploaded')
    }

    it('a purchase that has no receipt (attach is the way)', async () => {
      const b = await reachReview()
      await losePhoto(b.purchases[1]!)
      await expect(replace(b.purchases[1]!, await makeFile())).rejects.toThrow(/has no receipt yet/)
    })

    it('attach on a purchase that has one points at Change receipt', async () => {
      const b = await reachReview()
      await expect(attach(b.purchases[0]!, await makeFile())).rejects.toThrow(/already has a receipt\. Use Change receipt/)
    })

    it('exactly one of a new file and a photo to reuse', async () => {
      const b = await reachReview()
      const source = (await attachmentsOf(b.purchases[1]!))[0]!
      await expect(M.replaceReviewPurchaseReceipt(null, { reason: 'Test reason', purchaseId: b.purchases[0] }, ctxFor('organizer'))).rejects.toThrow(
        /either a new receipt file or a photo/,
      )
      await expect(
        M.replaceReviewPurchaseReceipt(
          null,
          { reason: 'Test reason', purchaseId: b.purchases[0], fileId: await makeFile(), reuseAttachmentId: source.id },
          ctxFor('organizer'),
        ),
      ).rejects.toThrow(/either a new receipt file or a photo/)
      await unchanged(b)
    })

    it.each(['buyer', 'poadmin', 'stranger'] as Who[])('%s: only the organizer or an admin can change a receipt', async (who) => {
      const b = await reachReview()
      const file = await makeFile()
      await expect(replace(b.purchases[0]!, file, who)).rejects.toThrow(
        /Only the requisition's organizer, or an admin, can change a receipt in the review/,
      )
      await unchanged(b, file)
    })

    it('another company cannot see the purchase at all', async () => {
      const b = await reachReview()
      const file = await makeFile()
      await expect(
        M.replaceReviewPurchaseReceipt(null, { reason: 'Test reason', purchaseId: b.purchases[0], fileId: file }, foreign()),
      ).rejects.toThrow(/Purchase entry not found/)
      await unchanged(b, file)
    })

    it('an administrator can', async () => {
      const b = await reachReview()
      await replace(b.purchases[0]!, await makeFile({ name: 'admin.jpg', owner: 'admin' }), 'admin')
      expect((await attachmentsOf(b.purchases[0]!))[0]!.name).toBe('admin.jpg')
    })

    it('outside Organizer Review: waiting for approval, and after the purchase orders exist', async () => {
      const b = await reachReview()
      await replace(b.purchases[1]!, await makeFile({ name: 'x.jpg' }))
      await M.submitReviewForApproval(null, { requisitionId: b.reqId }, ctxFor('organizer'))
      expect(await statusOf(b.reqId)).toBe('review_approval')
      const file = await makeFile()
      await expect(replace(b.purchases[0]!, file)).rejects.toThrow(/only while the requisition is in Organizer Review/)
      await M.approveReview(null, { requisitionId: b.reqId }, ctxFor('poadmin'))
      expect(await statusOf(b.reqId)).toBe('sourcing')
      await expect(replace(b.purchases[0]!, file)).rejects.toThrow(/only while the requisition is in Organizer Review/)
      // purchase 1 was never replaced; the one change that was made (purchase 2) is the only one in the Log
      expect((await attachmentsOf(b.purchases[0]!))[0]!.name).toBe('receipt.jpg')
      expect((await logActions(b.reqId)).filter((a) => a === 'review_receipt_replaced')).toHaveLength(1)
      expect(await fileStatus(file)).toBe('uploaded')
    })

    it('a file the caller did not upload, one already used, one never confirmed', async () => {
      const b = await reachReview()
      for (const make of [
        () => makeFile({ owner: 'buyer' }),
        () => makeFile({ status: 'attached' }),
        () => makeFile({ status: 'pending' }),
      ]) {
        const f = await make()
        await expect(replace(b.purchases[0]!, f)).rejects.toThrow(/Receipt file not found or not yet uploaded/)
      }
      await unchanged(b)
    })

    it("a photo that is not one of this requisition's receipts", async () => {
      const mine = await reachReview()
      const other = await reachReview()
      const foreignPhoto = (await attachmentsOf(other.purchases[0]!))[0]!
      await expect(replaceReuse(mine.purchases[0]!, foreignPhoto.id)).rejects.toThrow(/not one of this requisition's receipts/)
      await unchanged(mine)
    })

    it('the photo the purchase already has as its receipt (the same bill again)', async () => {
      const b = await reachReview()
      await losePhoto(b.purchases[1]!)
      const shared = (await attachmentsOf(b.purchases[0]!))[0]!
      await M.attachReviewPurchaseReceipt(null, { purchaseId: b.purchases[1], reuseAttachmentId: shared.id }, ctxFor('organizer'))
      // purchase 2 already carries that very file: using purchase 1's photo again changes nothing, so it is refused
      await expect(replaceReuse(b.purchases[1]!, shared.id)).rejects.toThrow(/already this purchase's receipt/)
      expect(await attachmentsOf(b.purchases[1]!)).toHaveLength(1)
      expect((await marks(b.purchases[1]!)).at).toBeNull()
    })
  })

  describe('in a review reopened for a purchase order Finance sent back', () => {
    async function reopened() {
      const b = await reachReview(3)
      await passReview(b.reqId, ctxFor('organizer'))
      const pos = await pool.query<{ id: string; vendor_id: string }>(
        `SELECT id, vendor_id FROM purchase_orders WHERE requisition_id=$1`,
        [b.reqId],
      )
      const a = pos.rows.find((p) => p.vendor_id === vendorA)!
      const other = pos.rows.find((p) => p.vendor_id === vendorB)!
      for (const po of [a, other]) {
        await pool.query(`UPDATE po_lines SET qty_received = qty_ordered WHERE po_id=$1`, [po.id])
        await pool.query(`UPDATE purchase_orders SET status='finance_review' WHERE id=$1`, [po.id])
      }
      const aLines = (await pool.query<{ id: string }>(`SELECT id FROM po_lines WHERE po_id=$1 ORDER BY line_number`, [a.id])).rows
      await M.returnPOToOrganizer(
        null,
        { id: a.id, reason: 'Receipts do not match', lineFlags: [{ lineId: aLines[0]!.id, reason: 'Wrong receipt' }] },
        ctxFor('admin'),
      )
      expect(await statusOf(b.reqId)).toBe('organizer_review')
      return b
    }

    it('changes the receipt of a purchase on the returned order, and the marks end with the round', async () => {
      const b = await reopened()
      await replace(b.purchases[0]!, await makeFile({ name: 'right-bill.jpg' }))
      expect((await attachmentsOf(b.purchases[0]!))[0]!.name).toBe('right-bill.jpg')
      expect((await marks(b.purchases[0]!)).was).toBe('receipt.jpg')
      await passReview(b.reqId, ctxFor('organizer'))
      expect(await marks(b.purchases[0]!)).toEqual({ at: null, by: null, was: null })
      expect((await attachmentsOf(b.purchases[0]!))[0]!.name).toBe('right-bill.jpg')
    })

    it('refuses a purchase of an order that was not sent back', async () => {
      const b = await reopened()
      const file = await makeFile()
      await expect(replace(b.purchases[2]!, file)).rejects.toThrow(/which was not sent back: only .+ can be changed in this review/)
      expect((await attachmentsOf(b.purchases[2]!))[0]!.name).toBe('receipt.jpg')
      expect(await fileStatus(file)).toBe('uploaded')
    })
  })
})
