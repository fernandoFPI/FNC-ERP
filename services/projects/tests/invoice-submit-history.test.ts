// Submitting an invoice for review is part of its history (playbook #199): the Activity tab reads the audit row this route writes.
// Real Postgres through the real route (supertest). The row is written inside the route's transaction, so a refused submit
// (an invoice that is not a draft) leaves none, and one submit leaves exactly one.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { createTestUser, cleanProjectsData, TEST_COMPANY_ID } from './setup.js'

const app = createApp()
let adminToken: string
let adminId: string
let projectId: string
let contractId: string
let counter = 0

async function cleanInvoices(): Promise<void> {
  await pool.query(`DELETE FROM audit_log WHERE company_id=$1 AND table_name='project_invoices'`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM project_invoice_lines WHERE invoice_id IN (SELECT id FROM project_invoices WHERE company_id=$1)`, [TEST_COMPANY_ID])
  await pool.query(`DELETE FROM project_invoices WHERE company_id=$1`, [TEST_COMPANY_ID])
}

beforeAll(async () => {
  await pool.query(`DELETE FROM sessions WHERE refresh_token_hash = 'test-refresh-hash-projects'`)
  const admin = await createTestUser()
  adminToken = admin.token
  adminId = admin.userId
  const p = await request(app)
    .post('/projects')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ code: 'TEST-INVHIST-1', name: 'Invoice history project', project_type: 'construction', budget_amount: 1_000_000, budget_currency: 'IQD' })
  projectId = p.body.data?.id ?? p.body.id
  expect(projectId, JSON.stringify(p.body)).toBeTruthy()
  const c = await request(app)
    .post('/projects/contracts')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      project_id: projectId,
      contract_number: 'CNT-INVHIST-001',
      contract_name: 'History contract',
      client_name: 'Test Client',
      contract_value: 1_000_000,
      currency_code: 'IQD',
      default_billing_method: 'milestone',
      retention_pct: 0,
      payment_terms_days: 30,
      contract_date: '2026-01-01',
    })
  contractId = c.body.data?.id ?? c.body.id
  expect(contractId, JSON.stringify(c.body)).toBeTruthy()
})

afterAll(async () => {
  await cleanInvoices()
  await pool.query(`DELETE FROM project_contracts WHERE company_id=$1`, [TEST_COMPANY_ID])
  await cleanProjectsData()
  await pool.end()
})

beforeEach(cleanInvoices)

// A cash invoice (it needs no bank account to move on), in the given status.
async function makeInvoice(status = 'draft'): Promise<string> {
  counter += 1
  const inv = await pool.query<{ id: string }>(
    `INSERT INTO project_invoices (contract_id, project_id, company_id, invoice_number, billing_method, invoice_date, due_date,
                                   created_by, status, payment_type)
     VALUES ($1,$2,$3,$4,'milestone','2026-03-01','2026-04-01',$5,$6,'cash') RETURNING id`,
    [contractId, projectId, TEST_COMPANY_ID, `INV-HIST-${Date.now()}-${counter}`, adminId, status],
  )
  const id = inv.rows[0]!.id
  await pool.query(
    `INSERT INTO project_invoice_lines (invoice_id, line_number, description, source_type, qty, unit_cost, subtotal, line_total)
     VALUES ($1,1,'Cement','manual',1,100,100,100)`,
    [id],
  )
  return id
}
const submit = (id: string) =>
  request(app).post(`/projects/invoices/${id}/submit-for-review`).set('Authorization', `Bearer ${adminToken}`).send({})
const rows = async (id: string) =>
  (
    await pool.query<{ user_id: string; old_values: Record<string, unknown>; new_values: Record<string, unknown>; action: string }>(
      `SELECT user_id, action, old_values, new_values FROM audit_log WHERE table_name='project_invoices' AND record_id=$1 AND company_id=$2`,
      [id, TEST_COMPANY_ID],
    )
  ).rows

describe('submit for review writes the history row', () => {
  it('one submit leaves one row: who, the draft it came from and the review it went to', async () => {
    const id = await makeInvoice()
    expect((await submit(id)).status).toBe(200)
    const r = await rows(id)
    expect(r).toHaveLength(1)
    expect(r[0]!.action).toBe('UPDATE')
    expect(r[0]!.user_id).toBe(adminId)
    expect(r[0]!.old_values).toEqual({ status: 'draft' })
    expect(r[0]!.new_values).toEqual({ status: 'review' })
  })
  it('a refused submit (not a draft) leaves no row', async () => {
    const id = await makeInvoice('approved')
    const res = await submit(id)
    expect(res.status).toBe(409)
    expect(await rows(id)).toHaveLength(0)
  })
  it('submitting twice leaves one row: the second is refused', async () => {
    const id = await makeInvoice()
    expect((await submit(id)).status).toBe(200)
    expect((await submit(id)).status).toBe(409)
    expect(await rows(id)).toHaveLength(1)
  })
})
