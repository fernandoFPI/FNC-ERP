// A requisition / purchase order line description is free text that can be a pasted specification (a factory job's "Portacabin ... steel
// omega sections ..."). The column was VARCHAR(500), so a longer one failed with the database's own "value too long for type character
// varying(500)". Migration 364 made it TEXT and every way a line is created or changed now refuses more than 2,000 characters with a
// message that names the line (playbook #211). Real Postgres through the real resolvers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { pool } from '@fnc-erp/db'
import { resolvers } from '../src/graphql/resolvers.js'
import {
  PO_LINE_DESCRIPTION_MAX_LENGTH,
  assertEditChangesDescriptions,
  assertPOLineDescription,
  assertPOLineDescriptions,
} from '../src/lib/poLineDescription.js'

const COMPANY_ID = 'f0000000-0000-0000-0000-000000000009'
const EMAIL = 'po-line-description-test@fnc-erp.local'
const PO_PREFIX = 'PODESCTEST-PO-'

let userId: string
const ctx = () =>
  ({ auth: { companyId: COMPANY_ID, userId, role: 'system_admin', module: 'all', sessionId: 'po-line-desc-test' } }) as never
type Mut = Record<string, (...a: unknown[]) => Promise<unknown>>
const M = resolvers.Mutation as unknown as Mut

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i % 10}`).join('').slice(0, n)

const line = (description: string, extra: Record<string, unknown> = {}) => ({
  description,
  qty: 1,
  unit_price: 10,
  uom: 'pc',
  requested_currency_code: 'USD',
  ...extra,
})
const createReq = (lines: ReturnType<typeof line>[]) =>
  M.createRequisition(null, { input: { purpose: 'stock', reason: 'Test purpose', lines } }, ctx()) as Promise<{
    id: string
    requisition_number: string
  }>

const requisitionCount = async () =>
  Number(
    (await pool.query(`SELECT count(*) AS n FROM requisitions WHERE company_id=$1 AND organizer_id=$2`, [COMPANY_ID, userId]))
      .rows[0].n,
  )
const storedLength = async (requisitionId: string, n = 1) =>
  Number(
    (
      await pool.query(`SELECT char_length(description) AS n FROM po_lines WHERE requisition_id=$1 AND line_number=$2`, [
        requisitionId,
        n,
      ])
    ).rows[0].n,
  )

async function cleanup() {
  await pool.query(
    `DELETE FROM po_edit_requests WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1 AND organizer_id=$2)`,
    [COMPANY_ID, userId],
  )
  await pool.query(
    `DELETE FROM po_lines WHERE requisition_id IN (SELECT id FROM requisitions WHERE company_id=$1 AND organizer_id=$2)`,
    [COMPANY_ID, userId],
  )
  await pool.query(
    `DELETE FROM po_lines WHERE po_id IN (SELECT id FROM purchase_orders WHERE company_id=$1 AND po_number LIKE $2)`,
    [COMPANY_ID, `${PO_PREFIX}%`],
  )
  await pool.query(`DELETE FROM requisitions WHERE company_id=$1 AND organizer_id=$2`, [COMPANY_ID, userId])
  await pool.query(`DELETE FROM purchase_orders WHERE company_id=$1 AND created_by=$2`, [COMPANY_ID, userId])
}

beforeAll(async () => {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1,'test-hash-not-used')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id`,
    [EMAIL],
  )
  userId = r.rows[0]!.id
  await cleanup()
})

afterAll(async () => {
  await cleanup()
  await pool.query(`DELETE FROM audit_log WHERE user_id=$1`, [userId])
  await pool.query(`DELETE FROM users WHERE id=$1`, [userId])
  await pool.end()
})

describe('the rule on its own', () => {
  it('exactly 2,000 characters is fine and 2,001 is not, with a message that names the line and both numbers', () => {
    expect(PO_LINE_DESCRIPTION_MAX_LENGTH).toBe(2000)
    expect(() => assertPOLineDescription('x'.repeat(2000), 'Line 1')).not.toThrow()
    expect(() => assertPOLineDescription('x'.repeat(2001), 'Line 3')).toThrow(
      'Line 3: the description is 2,001 characters, the limit is 2,000. Please shorten it.',
    )
  })

  it('counts characters as a person sees them: an emoji or an Arabic letter is one', () => {
    expect(() => assertPOLineDescription('😀'.repeat(2000), 'Line 1')).not.toThrow()
    expect(() => assertPOLineDescription('ع'.repeat(2000), 'Line 1')).not.toThrow()
    expect(() => assertPOLineDescription('😀'.repeat(2001), 'Line 1')).toThrow(/2,001 characters/)
  })

  it('leaves a missing or non-text description to the caller', () => {
    for (const v of [undefined, null, 5, {}]) expect(() => assertPOLineDescription(v, 'Line 1')).not.toThrow()
  })

  it('numbers the lines from 1 in the order they were entered', () => {
    expect(() =>
      assertPOLineDescriptions([{ description: 'ok' }, { description: 'x'.repeat(2001) }, { description: 'x'.repeat(2001) }]),
    ).toThrow(/^Line 2:/)
  })

  it('reads an edit request: an added line and a changed description, and nothing else', () => {
    expect(() => assertEditChangesDescriptions({ lines: { added: [{ description: 'x'.repeat(2001) }] } })).toThrow(/^Added line 1:/)
    expect(() =>
      assertEditChangesDescriptions({ lines: { edited: [{ id: 'a', field: 'description', to: 'x'.repeat(2001) }] } }),
    ).toThrow(/^An edited line:/)
    // another field, even with a long value, is not a description; no lines at all is fine
    expect(() =>
      assertEditChangesDescriptions({ lines: { edited: [{ id: 'a', field: 'uom', to: 'x'.repeat(5000) }] } }),
    ).not.toThrow()
    for (const v of [null, undefined, {}, { lines: null }, { lines: { added: 'x' } }]) expect(() => assertEditChangesDescriptions(v)).not.toThrow()
  })
})

describe('the column', () => {
  it('is TEXT, so a value over the old 500 limit is stored whole', async () => {
    const r = await pool.query(
      `SELECT data_type, character_maximum_length FROM information_schema.columns WHERE table_name='po_lines' AND column_name='description'`,
    )
    expect(r.rows[0]).toEqual({ data_type: 'text', character_maximum_length: null })
  })
})

describe('creating a requisition', () => {
  it('stores a long pasted specification whole, the case that failed with varchar(500)', async () => {
    const text = words(1500)
    const created = await createReq([line(text)])
    expect(await storedLength(created.id)).toBe(1500)
    const back = await pool.query(`SELECT description FROM po_lines WHERE requisition_id=$1`, [created.id])
    expect(back.rows[0].description).toBe(text)
  })

  it('accepts exactly 2,000 characters', async () => {
    const created = await createReq([line(words(2000))])
    expect(await storedLength(created.id)).toBe(2000)
  })

  it('refuses 2,001 with the line named, writes nothing and takes no number', async () => {
    const before = await requisitionCount()
    const seq = async () =>
      (await pool.query(`SELECT * FROM document_sequences WHERE company_id=$1 AND doc_type='requisition'`, [COMPANY_ID])).rows[0]
    const seqBefore = await seq()
    await expect(createReq([line('fine'), line(words(2001))])).rejects.toThrow(
      'Line 2: the description is 2,001 characters, the limit is 2,000. Please shorten it.',
    )
    expect(await requisitionCount()).toBe(before)
    expect(await seq()).toEqual(seqBefore)
  })

  it('is refused for every purpose, not only stock', async () => {
    await expect(
      M.createRequisition(
        null,
        { input: { purpose: 'direct_supply', lines: [line(words(2001))] } },
        ctx(),
      ),
    ).rejects.toThrow(/^Line 1: the description is 2,001 characters/)
  })
})

describe('creating a purchase order', () => {
  it('stores a long description and refuses 2,001', async () => {
    const make = (d: string) =>
      M.createPurchaseOrder(null, { input: { currency_code: 'USD', lines: [{ description: d, qty: 1, unit_price: 5, uom: 'pc' }] } }, ctx()) as Promise<{
        id: string
      }>
    const ok = await make(words(900))
    const stored = await pool.query(`SELECT char_length(description) AS n FROM po_lines WHERE po_id=$1`, [ok.id])
    expect(Number(stored.rows[0].n)).toBe(900)
    const before = await pool.query(`SELECT count(*) AS n FROM purchase_orders WHERE company_id=$1 AND created_by=$2`, [COMPANY_ID, userId])
    await expect(make(words(2001))).rejects.toThrow(/^Line 1: the description is 2,001 characters/)
    const after = await pool.query(`SELECT count(*) AS n FROM purchase_orders WHERE company_id=$1 AND created_by=$2`, [COMPANY_ID, userId])
    expect(after.rows[0].n).toBe(before.rows[0].n)
  })
})

describe('changing a requisition through an edit request', () => {
  const submit = (requisitionId: string, changes: unknown) =>
    M.submitPOEditRequest(null, { requisitionId, changes: JSON.stringify(changes) }, ctx())

  it('refuses a new line over the limit and a changed description over the limit, and changes nothing', async () => {
    const created = await createReq([line('short one')])
    const lineId = (await pool.query(`SELECT id FROM po_lines WHERE requisition_id=$1`, [created.id])).rows[0].id as string
    await expect(
      submit(created.id, { lines: { added: [{ description: words(2001), qty: 1, unit_price: 3, currency_code: 'USD' }] } }),
    ).rejects.toThrow(/^Added line 1:/)
    await expect(
      submit(created.id, { lines: { edited: [{ id: lineId, field: 'description', from: 'short one', to: words(2001) }] } }),
    ).rejects.toThrow(/^An edited line:/)
    const rows = await pool.query(`SELECT description FROM po_lines WHERE requisition_id=$1`, [created.id])
    expect(rows.rows).toEqual([{ description: 'short one' }])
    const queued = await pool.query(`SELECT 1 FROM po_edit_requests WHERE requisition_id=$1`, [created.id])
    expect(queued.rows).toHaveLength(0)
  })

  it('applies a long but allowed description whole', async () => {
    const created = await createReq([line('short one')])
    const lineId = (await pool.query(`SELECT id FROM po_lines WHERE requisition_id=$1`, [created.id])).rows[0].id as string
    await submit(created.id, { lines: { edited: [{ id: lineId, field: 'description', from: 'short one', to: words(1200) }] } })
    expect(await storedLength(created.id)).toBe(1200)
  })
})

describe('an approved requisition: the request is refused when it is filed, not when it is approved', () => {
  it('queues nothing for a description over the limit', async () => {
    const created = await createReq([line('short one')])
    await pool.query(`UPDATE requisitions SET status='sourcing' WHERE id=$1`, [created.id])
    await expect(
      M.submitPOEditRequest(
        null,
        { requisitionId: created.id, changes: JSON.stringify({ lines: { added: [{ description: words(2001), qty: 1, unit_price: 3, currency_code: 'USD' }] } }) },
        ctx(),
      ),
    ).rejects.toThrow(/^Added line 1:/)
    const queued = await pool.query(`SELECT 1 FROM po_edit_requests WHERE requisition_id=$1`, [created.id])
    expect(queued.rows).toHaveLength(0)
  })
})

describe('adding an item in the organizer review', () => {
  it('is refused for a description over the limit before anything else is looked at', async () => {
    // a requisition that does not exist: the description is judged first, so the answer is about the description
    const input = (d: string) => ({
      requisitionId: '00000000-0000-0000-0000-000000000000',
      description: d,
      qty: 1,
      vendorId: '00000000-0000-0000-0000-000000000000',
      actualUnitPrice: 5,
      currencyCode: 'USD',
      receiptFileId: '00000000-0000-0000-0000-000000000000',
      reason: 'Forgotten at buying',
    })
    await expect(M.addReviewLine(null, { input: input(words(2001)) }, ctx())).rejects.toThrow(
      'The new item: the description is 2,001 characters, the limit is 2,000. Please shorten it.',
    )
    // exactly at the limit it gets past the check and fails on the missing requisition instead
    await expect(M.addReviewLine(null, { input: input(words(2000)) }, ctx())).rejects.not.toThrow(/description is/)
  })
})
