// Approval notes (migration 348, playbook #157): an approver may leave a note when they approve an expense claim (Approve and
// Pass Audit) or an advance request (Approve), and the note stays with the document for good. Real Postgres through the real
// routes (supertest).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool, withTransaction } from '@fnc-erp/db'
import { TEST_COMPANY_ID, createTestUser, cleanFinanceData, getAccountId } from './setup.js'
import {
  addApprovalNote,
  APPROVAL_NOTE_MAX_LENGTH,
  APPROVAL_NOTE_STEPS,
  readApprovalNote,
} from '../src/lib/approvalNotes.js'

const app = createApp()
const OTHER_COMPANY_ID = '00000000-0000-0000-0000-000000000001'
const PREFIX = 'APRNOTE-'

let token = ''
let userId = ''
let employeeId = ''
let cashAccountId = ''
let advanceAccountId = ''

async function cleanFixtures(): Promise<void> {
  await pool.query(`DELETE FROM approval_notes WHERE company_id IN ($1,$2)`, [TEST_COMPANY_ID, OTHER_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claim_lines WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employee_advances WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employees WHERE employee_number LIKE $1`, [`${PREFIX}%`])
}

let counter = 0
async function makeClaim(status: string): Promise<string> {
  counter += 1
  const r = await pool.query<{ id: string }>(
    `INSERT INTO expense_claims (company_id, claim_number, employee_id, employee_name, currency_code, total_amount, status)
     VALUES ($1,$2,$3,'Note Tester','IQD',5000,$4) RETURNING id`,
    [TEST_COMPANY_ID, `${PREFIX}C${Date.now()}-${counter}`, employeeId, status],
  )
  return r.rows[0]!.id
}

async function makeAdvance(status: string): Promise<string> {
  counter += 1
  const r = await pool.query<{ id: string }>(
    `INSERT INTO employee_advances (company_id, advance_number, employee_id, employee_name, currency_code, amount,
                                    cash_account_id, advance_account_id, status)
     VALUES ($1,$2,$3,'Note Tester','IQD',100000,$4,$5,$6) RETURNING id`,
    [TEST_COMPANY_ID, `${PREFIX}A${Date.now()}-${counter}`, employeeId, cashAccountId, advanceAccountId, status],
  )
  return r.rows[0]!.id
}

const auth = () => ({ Authorization: `Bearer ${token}` })
const approveClaim = (id: string, body?: Record<string, unknown>) =>
  request(app).post(`/finance/expense-claims/${id}/approve`).set(auth()).send(body ?? {})
const passAudit = (id: string, body?: Record<string, unknown>) =>
  request(app).post(`/finance/expense-claims/${id}/pass-audit`).set(auth()).send(body ?? {})
const approveAdvance = (id: string, body?: Record<string, unknown>) =>
  request(app).post(`/finance/advances/${id}/approve`).set(auth()).send(body ?? {})

async function notesOf(entityId: string): Promise<{ entity_type: string; step: string; note: string; created_by: string | null }[]> {
  const r = await pool.query(
    `SELECT entity_type, step, note, created_by FROM approval_notes WHERE entity_id=$1 ORDER BY created_at, id`,
    [entityId],
  )
  return r.rows as { entity_type: string; step: string; note: string; created_by: string | null }[]
}

async function statusOf(table: 'expense_claims' | 'employee_advances', id: string): Promise<string> {
  const r = await pool.query<{ status: string }>(`SELECT status FROM ${table} WHERE id=$1`, [id])
  return r.rows[0]!.status
}

beforeAll(async () => {
  const user = await createTestUser()
  token = user.token
  userId = user.userId
  await cleanFixtures()
  cashAccountId = await getAccountId('1100')
  advanceAccountId = await getAccountId('1200')
  const emp = await pool.query<{ id: string }>(
    `INSERT INTO employees (company_id, user_id, first_name, last_name, hire_date, employee_number, status)
     VALUES ($1,$2,'Note','Tester',CURRENT_DATE,$3,'active')
     ON CONFLICT (company_id, employee_number) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING id`,
    [TEST_COMPANY_ID, userId, `${PREFIX}EMP`],
  )
  employeeId = emp.rows[0]!.id
})

beforeEach(async () => {
  await pool.query(`DELETE FROM approval_notes WHERE company_id IN ($1,$2)`, [TEST_COMPANY_ID, OTHER_COMPANY_ID])
  await pool.query(`DELETE FROM expense_claims WHERE company_id=$1`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM employee_advances WHERE company_id=$1`, [TEST_COMPANY_ID])
})

afterAll(async () => {
  await cleanFixtures()
  await cleanFinanceData()
  await pool.end()
})

describe('the rule, alone', () => {
  it('a note is optional: nothing, blank and non-text all mean "no note"', () => {
    for (const raw of [undefined, null, '', '   ', '\n\t ', 42, {}, ['x']]) {
      expect(readApprovalNote(raw)).toEqual({ ok: true, note: null })
    }
  })

  it('trims what was typed and keeps the inner text as it is', () => {
    expect(readApprovalNote('  Looks fine,\n check the receipt later  ')).toEqual({
      ok: true,
      note: 'Looks fine,\n check the receipt later',
    })
  })

  it('accepts exactly the limit and refuses one more, counting what a person sees (an emoji is one)', () => {
    expect(readApprovalNote('a'.repeat(APPROVAL_NOTE_MAX_LENGTH)).ok).toBe(true)
    const tooLong = readApprovalNote('a'.repeat(APPROVAL_NOTE_MAX_LENGTH + 1))
    expect(tooLong.ok).toBe(false)
    expect(tooLong.ok ? '' : tooLong.message).toBe('The note is 1,001 characters, the limit is 1,000. Please shorten it.')
    expect(readApprovalNote('😀'.repeat(APPROVAL_NOTE_MAX_LENGTH)).ok).toBe(true)
    expect(readApprovalNote('😀'.repeat(APPROVAL_NOTE_MAX_LENGTH + 1)).ok).toBe(false)
  })

  it('knows the steps of each document and refuses an unknown one', async () => {
    expect(APPROVAL_NOTE_STEPS.expense_claim).toEqual(['approve', 'pass_audit'])
    expect(APPROVAL_NOTE_STEPS.employee_advance).toEqual(['approve'])
    expect(APPROVAL_NOTE_STEPS.requisition).toEqual(['approve', 'organizer_check', 'review_approval'])
    const claimId = await makeClaim('submitted')
    await expect(
      withTransaction({ companyId: TEST_COMPANY_ID, userId, role: 'system_admin' }, (client) =>
        addApprovalNote(client, {
          companyId: TEST_COMPANY_ID,
          userId,
          entityType: 'employee_advance',
          entityId: claimId,
          step: 'pass_audit',
          note: 'wrong step for this document',
        }),
      ),
    ).rejects.toThrow(/Unknown approval note step/)
    expect(await notesOf(claimId)).toHaveLength(0)
  })

  it('the database refuses a blank or an over-long note', async () => {
    const claimId = await makeClaim('submitted')
    const insert = (note: string) =>
      pool.query(
        `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'expense_claim',$2,'approve',$3)`,
        [TEST_COMPANY_ID, claimId, note],
      )
    await expect(insert('   ')).rejects.toThrow(/approval_notes_note_not_blank/)
    await expect(insert('x'.repeat(1001))).rejects.toThrow(/approval_notes_note_max_length/)
    await expect(insert('x'.repeat(1000))).resolves.toBeDefined()
  })

  it('the finance and gateway copies of the shared rules are identical', () => {
    const read = (p: string) => fs.readFileSync(path.resolve(__dirname, p), 'utf8').replace(/\r\n/g, '\n')
    const finance = read('../src/lib/approvalNotes.ts')
    const gateway = read('../../gateway/src/lib/approvalNotes.ts')
    const shared = (src: string) => {
      const from = src.indexOf('export const APPROVAL_NOTE_MAX_LENGTH')
      const to = src.indexOf('// For a GraphQL mutation')
      const end = to === -1 ? src.indexOf('// Written inside the approval') : to
      return src.slice(from, end).trim()
    }
    expect(shared(finance).length).toBeGreaterThan(500)
    expect(shared(gateway)).toBe(shared(finance))
  })
})

describe('expense claim: Approve', () => {
  it('saves the note with the approval, who wrote it, and shows it on the claim', async () => {
    const id = await makeClaim('submitted')
    const res = await approveClaim(id, { note: '  Approved, receipt to follow  ' })
    expect(res.status).toBe(200)
    expect(await statusOf('expense_claims', id)).toBe('approved')
    expect(await notesOf(id)).toEqual([
      { entity_type: 'expense_claim', step: 'approve', note: 'Approved, receipt to follow', created_by: userId },
    ])
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.status).toBe(200)
    expect(read.body.data.approval_notes).toHaveLength(1)
    expect(read.body.data.approval_notes[0]).toMatchObject({
      step: 'approve',
      note: 'Approved, receipt to follow',
    })
    expect(read.body.data.approval_notes[0].author_name).toBeTruthy()
    expect(read.body.data.approval_notes[0].created_at).toBeTruthy()
  })

  it('approves without a note exactly as before and leaves an empty list', async () => {
    const id = await makeClaim('submitted')
    expect((await approveClaim(id)).status).toBe(200)
    expect(await notesOf(id)).toHaveLength(0)
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.body.data.approval_notes).toEqual([])
  })

  it('a blank or non-text note never blocks the approval and stores nothing', async () => {
    for (const note of ['', '   ', 123, null]) {
      const id = await makeClaim('submitted')
      const res = await approveClaim(id, { note })
      expect(res.status).toBe(200)
      expect(await notesOf(id)).toHaveLength(0)
    }
  })

  it('refuses a note over the limit with nothing changed, and takes exactly the limit', async () => {
    const id = await makeClaim('submitted')
    const res = await approveClaim(id, { note: 'x'.repeat(1001) })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('NOTE_TOO_LONG')
    expect(res.body.error.message).toContain('1,001')
    expect(await statusOf('expense_claims', id)).toBe('submitted')
    expect(await notesOf(id)).toHaveLength(0)
    const ok = await approveClaim(id, { note: 'x'.repeat(1000) })
    expect(ok.status).toBe(200)
    expect(await notesOf(id)).toHaveLength(1)
  })

  it('a refused approval (wrong status) leaves no note behind', async () => {
    const id = await makeClaim('draft')
    const res = await approveClaim(id, { note: 'should not be saved' })
    expect(res.status).toBe(409)
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('an approval held back by a pending department review leaves no note behind', async () => {
    const id = await makeClaim('submitted')
    await pool.query(
      `UPDATE expense_claims SET dept_review_employee_id=$2, dept_review_status='pending' WHERE id=$1`,
      [id, employeeId],
    )
    const res = await approveClaim(id, { note: 'too early' })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('DEPT_REVIEW_PENDING')
    expect(await statusOf('expense_claims', id)).toBe('submitted')
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('a second approval after the claim came back adds a second note and keeps the first', async () => {
    const id = await makeClaim('submitted')
    await approveClaim(id, { note: 'First look' })
    await pool.query(`UPDATE expense_claims SET status='rejected' WHERE id=$1`, [id])
    await pool.query(`UPDATE expense_claims SET status='submitted' WHERE id=$1`, [id])
    await approveClaim(id, { note: 'Second look' })
    const stored = await notesOf(id)
    expect(stored.map((n) => n.note)).toEqual(['First look', 'Second look'])
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.body.data.approval_notes.map((n: { note: string }) => n.note)).toEqual(['First look', 'Second look'])
  })

  it('does not show a note that belongs to another company, even with the same claim id', async () => {
    const id = await makeClaim('submitted')
    await approveClaim(id, { note: 'Mine' })
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'expense_claim',$2,'approve','Not mine')`,
      [OTHER_COMPANY_ID, id],
    )
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.body.data.approval_notes.map((n: { note: string }) => n.note)).toEqual(['Mine'])
  })

  it('does not show a note that belongs to a different kind of document with the same id', async () => {
    const id = await makeClaim('submitted')
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'requisition',$2,'approve','A requisition note')`,
      [TEST_COMPANY_ID, id],
    )
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.body.data.approval_notes).toEqual([])
  })

  it('the claims waiting on a department reviewer carry the notes too', async () => {
    const id = await makeClaim('submitted')
    await pool.query(
      `UPDATE expense_claims SET dept_review_employee_id=$2, dept_review_status='pending' WHERE id=$1`,
      [id, employeeId],
    )
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note, created_by) VALUES ($1,'expense_claim',$2,'approve','Seen by the reviewer',$3)`,
      [TEST_COMPANY_ID, id, userId],
    )
    const res = await request(app).get('/finance/expense-claims/awaiting-my-review').set(auth())
    expect(res.status).toBe(200)
    const row = (res.body.data as { id: string; approval_notes: { note: string }[] }[]).find((c) => c.id === id)
    expect(row?.approval_notes.map((n) => n.note)).toEqual(['Seen by the reviewer'])
  })

  it("the person who filed the claim sees the approver's note in their own list", async () => {
    const id = await makeClaim('submitted')
    await approveClaim(id, { note: 'Visible to the employee' })
    const mine = await request(app).get('/finance/expense-claims/mine').set(auth())
    expect(mine.status).toBe(200)
    const row = (mine.body.data as { id: string; approval_notes: { note: string }[] }[]).find((c) => c.id === id)
    expect(row?.approval_notes.map((n) => n.note)).toEqual(['Visible to the employee'])
  })
})

describe('expense claim: Pass Audit', () => {
  it('saves its own note at its own step and keeps the approval note beside it, oldest first', async () => {
    const id = await makeClaim('submitted')
    await approveClaim(id, { note: 'Approved' })
    await pool.query(`UPDATE expense_claims SET receipt_pending=false WHERE id=$1`, [id])
    const res = await passAudit(id, { note: 'Audit is clean' })
    expect(res.status).toBe(200)
    expect(await statusOf('expense_claims', id)).toBe('audited')
    const stored = await notesOf(id)
    expect(stored.map((n) => [n.step, n.note])).toEqual([
      ['approve', 'Approved'],
      ['pass_audit', 'Audit is clean'],
    ])
    const read = await request(app).get(`/finance/expense-claims/${id}`).set(auth())
    expect(read.body.data.approval_notes.map((n: { step: string }) => n.step)).toEqual(['approve', 'pass_audit'])
  })

  it('passes without a note as before', async () => {
    const id = await makeClaim('approved')
    expect((await passAudit(id)).status).toBe(200)
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('refuses a note over the limit with the claim still approved', async () => {
    const id = await makeClaim('approved')
    const res = await passAudit(id, { note: 'y'.repeat(1001) })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('NOTE_TOO_LONG')
    expect(await statusOf('expense_claims', id)).toBe('approved')
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('a refused pass (the claim is not approved) leaves no note behind', async () => {
    const id = await makeClaim('submitted')
    const res = await passAudit(id, { note: 'too soon' })
    expect(res.status).toBe(409)
    expect(await notesOf(id)).toHaveLength(0)
  })
})

describe('advance request: Approve', () => {
  it('saves the note with the approval and shows it on the advance', async () => {
    const id = await makeAdvance('pending_approval')
    const res = await approveAdvance(id, { note: 'OK for the site visit' })
    expect(res.status).toBe(200)
    expect(await statusOf('employee_advances', id)).toBe('pending_issue')
    expect(await notesOf(id)).toEqual([
      { entity_type: 'employee_advance', step: 'approve', note: 'OK for the site visit', created_by: userId },
    ])
    const read = await request(app).get(`/finance/advances/${id}`).set(auth())
    expect(read.status).toBe(200)
    expect(read.body.data.approval_notes).toHaveLength(1)
    expect(read.body.data.approval_notes[0]).toMatchObject({ step: 'approve', note: 'OK for the site visit' })
    expect(read.body.data.approval_notes[0].author_name).toBeTruthy()
  })

  it('approves without a note exactly as before', async () => {
    const id = await makeAdvance('pending_approval')
    expect((await approveAdvance(id)).status).toBe(200)
    expect(await notesOf(id)).toHaveLength(0)
    const read = await request(app).get(`/finance/advances/${id}`).set(auth())
    expect(read.body.data.approval_notes).toEqual([])
  })

  it('refuses a note over the limit with the advance still pending approval', async () => {
    const id = await makeAdvance('pending_approval')
    const res = await approveAdvance(id, { note: 'z'.repeat(1001) })
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('NOTE_TOO_LONG')
    expect(await statusOf('employee_advances', id)).toBe('pending_approval')
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('a refused approval (not pending) leaves no note behind', async () => {
    const id = await makeAdvance('draft')
    const res = await approveAdvance(id, { note: 'nope' })
    expect(res.status).toBe(409)
    expect(await notesOf(id)).toHaveLength(0)
  })

  it('a second approval after a rejection adds a second note and keeps the first', async () => {
    const id = await makeAdvance('pending_approval')
    await approveAdvance(id, { note: 'First' })
    await pool.query(`UPDATE employee_advances SET status='pending_approval' WHERE id=$1`, [id])
    await approveAdvance(id, { note: 'Second' })
    expect((await notesOf(id)).map((n) => n.note)).toEqual(['First', 'Second'])
  })

  it("the employee's own list carries the notes", async () => {
    const id = await makeAdvance('pending_approval')
    await approveAdvance(id, { note: 'Seen by the employee' })
    const mine = await request(app).get('/finance/advances/mine').set(auth())
    expect(mine.status).toBe(200)
    const row = (mine.body.data as { id: string; approval_notes: { note: string }[] }[]).find((a) => a.id === id)
    expect(row?.approval_notes.map((n) => n.note)).toEqual(['Seen by the employee'])
  })

  it("does not show another company's note for the same advance id", async () => {
    const id = await makeAdvance('pending_approval')
    await approveAdvance(id, { note: 'Mine' })
    await pool.query(
      `INSERT INTO approval_notes (company_id, entity_type, entity_id, step, note) VALUES ($1,'employee_advance',$2,'approve','Not mine')`,
      [OTHER_COMPANY_ID, id],
    )
    const read = await request(app).get(`/finance/advances/${id}`).set(auth())
    expect(read.body.data.approval_notes.map((n: { note: string }) => n.note)).toEqual(['Mine'])
  })
})
