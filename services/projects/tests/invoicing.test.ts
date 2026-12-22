import request from 'supertest'
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { createApp } from '../src/app.js'
import { pool } from '@fnc-erp/db'
import { createTestUser, attachTestBankAccount, TEST_COMPANY_ID } from './setup.js'

const app = createApp()
let token: string
let userId: string

// IDs created during tests
let projectId: string
let contractId: string
let milestoneId1: string
let milestoneId2: string
let invoiceId: string

const TEST_PROJECT_CODE = 'TEST-INV-001'

beforeAll(async () => {
  const user = await createTestUser()
  token = user.token
  userId = user.userId

  // Create a test project
  const res = await request(app)
    .post('/projects')
    .set('Authorization', `Bearer ${token}`)
    .send({
      code: TEST_PROJECT_CODE,
      name: 'Invoicing Test Project',
      project_type: 'construction',
      budget_amount: 10_000_000,
      budget_currency: 'IQD',
    })
  projectId = res.body.data?.id ?? res.body.id
  expect(projectId).toBeTruthy()

  // Activate the project so contract can be activated
  await request(app)
    .post(`/projects/${projectId}/activate`)
    .set('Authorization', `Bearer ${token}`)
    .send()
})

afterAll(async () => {
  // Clean up invoicing data for test project
  await pool.query(
    `DELETE FROM project_invoice_payments WHERE invoice_id IN (
       SELECT pi.id FROM project_invoices pi
       JOIN project_contracts pc ON pc.id=pi.contract_id
       WHERE pc.project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')
     )`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_invoice_lines WHERE invoice_id IN (
       SELECT pi.id FROM project_invoices pi
       JOIN project_contracts pc ON pc.id=pi.contract_id
       WHERE pc.project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')
     )`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_invoices WHERE contract_id IN (
       SELECT id FROM project_contracts WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')
     )`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_milestones WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_contracts WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_material_issue_lines WHERE issue_id IN (
       SELECT id FROM project_material_issues WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')
     )`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_material_issues WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_cost_actuals WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_stages WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_members WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM project_budget_lines WHERE project_id IN (SELECT id FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%')`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM analytic_accounts WHERE company_id=$1 AND code LIKE 'PRJ-TEST-INV-%'`,
    [TEST_COMPANY_ID],
  )
  await pool.query(
    `DELETE FROM projects WHERE company_id=$1 AND code LIKE 'TEST-INV-%'`,
    [TEST_COMPANY_ID],
  )
  await pool.query(`DELETE FROM users WHERE email='projects-test@fnc-erp.local'`)
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Project contracts', () => {
  it('creates contract linked to project', async () => {
    const res = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: projectId,
        contract_number: 'CNT-TEST-2025-001',
        contract_name: 'Test Construction Contract',
        client_name: 'Test Client Ltd',
        contract_value: 1_000_000,
        currency_code: 'IQD',
        default_billing_method: 'milestone',
        payment_terms_days: 30,
        contract_date: '2025-01-01',
      })
    expect(res.status).toBe(201)
    contractId = res.body.data?.id ?? res.body.id
    expect(contractId).toBeTruthy()
    expect(res.body.data?.status ?? res.body.status).toBe('draft')
  })

  it('cannot change contract_value once invoices exist', async () => {
    // Activate contract first, add milestone, create invoice, then try to change value
    // Add milestone
    const mRes = await request(app)
      .post(`/projects/contracts/${contractId}/milestones`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'M1', sequence: 1, billable_amount: 500_000 })
    milestoneId1 = mRes.body.data?.id ?? mRes.body.id

    // Activate contract
    await request(app)
      .post(`/projects/contracts/${contractId}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .send()

    // Reach the milestone
    await request(app)
      .post(`/projects/contracts/${contractId}/milestones/${milestoneId1}/reach`)
      .set('Authorization', `Bearer ${token}`)
      .send()

    // Create a draft invoice (this is enough to block value changes)
    const previewRes = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        billing_method: 'milestone',
        milestone_ids: [milestoneId1],
      })
    expect(previewRes.status).toBe(200)

    const invRes = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        invoice_date: '2025-06-01',
        billing_method: 'milestone',
        milestone_ids: [milestoneId1],
        // The retention is named on the invoice, not read from the contract (playbook #195).
        retention_pct: 0.10,
      })
    expect(invRes.status).toBe(201)
    invoiceId = invRes.body.data?.id ?? invRes.body.id
    await attachTestBankAccount(invoiceId)

    // Now try to change contract_value
    const updateRes = await request(app)
      .put(`/projects/contracts/${contractId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_value: 999_999 })
    expect(updateRes.status).toBe(409)
    expect(updateRes.body.code ?? updateRes.body.error?.code).toBe('HAS_INVOICES')
  })

  it('activating contract requires project to be active', async () => {
    // Create a second project still in draft
    const projRes = await request(app)
      .post('/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({
        code: 'TEST-INV-002',
        name: 'Draft Project',
        project_type: 'construction',
        budget_amount: 1_000_000,
        budget_currency: 'IQD',
      })
    const draftProjectId = projRes.body.data?.id ?? projRes.body.id

    const cRes = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: draftProjectId,
        contract_number: 'CNT-TEST-DRAFT-001',
        contract_name: 'Draft Contract',
        client_name: 'Test Client',
        contract_value: 100_000,
        contract_date: '2025-01-01',
        default_billing_method: 'fixed_lump_sum',
        payment_terms_days: 30,
      })
    const draftContractId = cRes.body.data?.id ?? cRes.body.id

    const actRes = await request(app)
      .post(`/projects/contracts/${draftContractId}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(actRes.status).toBe(409)
    expect(actRes.body.code ?? actRes.body.error?.code).toBe('PROJECT_NOT_ACTIVE')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Milestones', () => {
  it('creates milestone linked to contract', async () => {
    const res = await request(app)
      .post(`/projects/contracts/${contractId}/milestones`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'M2 — Final', sequence: 2, billable_amount: 500_000 })
    expect(res.status).toBe(201)
    milestoneId2 = res.body.data?.id ?? res.body.id
    expect(milestoneId2).toBeTruthy()
  })

  it('reaching milestone sends notification', async () => {
    const before = await pool.query(
      `SELECT COUNT(*) AS cnt FROM notifications WHERE company_id=$1 AND type='MILESTONE_REACHED'`,
      [TEST_COMPANY_ID],
    )
    const beforeCount = parseInt(before.rows[0]?.['cnt'] ?? '0')

    const res = await request(app)
      .post(`/projects/contracts/${contractId}/milestones/${milestoneId2}/reach`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(res.status).toBe(200)
    expect(res.body.data?.status ?? res.body.status).toBe('reached')

    const after = await pool.query(
      `SELECT COUNT(*) AS cnt FROM notifications WHERE company_id=$1 AND type='MILESTONE_REACHED'`,
      [TEST_COMPANY_ID],
    )
    expect(parseInt(after.rows[0]?.['cnt'] ?? '0')).toBeGreaterThan(beforeCount)
  })

  it('cannot reach milestone twice', async () => {
    const res = await request(app)
      .post(`/projects/contracts/${contractId}/milestones/${milestoneId2}/reach`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(res.status).toBe(409)
  })

  it('reached milestone appears in available costs for invoice', async () => {
    const res = await request(app)
      .get(`/projects/invoices/${invoiceId}/available-costs?source_type=milestone`)
      .set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    const milestones = res.body.data?.milestones ?? res.body.milestones ?? []
    // milestoneId2 is reached and not yet invoiced
    expect(milestones.some((m: { id: string }) => m.id === milestoneId2)).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Invoice preview', () => {
  it('milestone preview returns correct amounts per milestone', async () => {
    const res = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        billing_method: 'milestone',
        milestone_ids: [milestoneId2],
      })
    expect(res.status).toBe(200)
    const body = res.body.data ?? res.body
    expect(body.lines).toHaveLength(1)
    expect(parseFloat(body.lines[0].unit_cost)).toBe(500_000)
    expect(parseFloat(body.totals.gross_total)).toBe(500_000)
  })

  it('progress preview calculates incremental amount correctly', async () => {
    // Create a fresh lump-sum contract for progress testing
    const cRes = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: projectId,
        contract_number: 'CNT-TEST-PROG-001',
        contract_name: 'Progress Contract',
        client_name: 'Test Client',
        contract_value: 1_000_000,
        currency_code: 'IQD',
        default_billing_method: 'progress',
        payment_terms_days: 30,
        contract_date: '2025-01-01',
      })
    const progressContractId = cRes.body.data?.id ?? cRes.body.id

    const res = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: progressContractId,
        billing_method: 'progress',
        progress_pct: 40,
        previous_progress_pct: 0,
      })
    expect(res.status).toBe(200)
    const body = res.body.data ?? res.body
    expect(body.lines).toHaveLength(1)
    // 40% of 1,000,000 = 400,000
    expect(parseFloat(body.totals.gross_total)).toBeCloseTo(400_000, 0)
  })

  it('lump sum preview returns full contract value', async () => {
    const cRes = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: projectId,
        contract_number: 'CNT-TEST-LUMP-001',
        contract_name: 'Lump Sum Contract',
        client_name: 'Test Client',
        contract_value: 750_000,
        currency_code: 'IQD',
        default_billing_method: 'fixed_lump_sum',
        payment_terms_days: 30,
        contract_date: '2025-01-01',
      })
    const lumpContractId = cRes.body.data?.id ?? cRes.body.id

    const res = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_id: lumpContractId, billing_method: 'fixed_lump_sum' })
    expect(res.status).toBe(200)
    const body = res.body.data ?? res.body
    expect(parseFloat(body.totals.gross_total)).toBeCloseTo(750_000, 0)
  })

  it('preview does not create any records', async () => {
    const before = await pool.query(
      `SELECT COUNT(*) AS cnt FROM project_invoices WHERE project_id=$1`,
      [projectId],
    )
    const beforeCount = parseInt(before.rows[0]?.['cnt'] ?? '0')

    await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        billing_method: 'milestone',
        milestone_ids: [milestoneId2],
      })

    const after = await pool.query(
      `SELECT COUNT(*) AS cnt FROM project_invoices WHERE project_id=$1`,
      [projectId],
    )
    expect(parseInt(after.rows[0]?.['cnt'] ?? '0')).toBe(beforeCount)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Invoice creation', () => {
  it('creates invoice with correct line amounts and totals', async () => {
    const res = await request(app)
      .get(`/projects/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(200)
    const inv = res.body.data ?? res.body
    expect(parseFloat(inv.gross_total)).toBe(500_000)
    expect(inv.lines).toHaveLength(1)
  })

  it('takes the retention from the request, never from the contract (playbook #195)', async () => {
    // a retention left on the contract by an older version is ignored
    await pool.query('UPDATE project_contracts SET retention_pct = 0.10 WHERE id=$1', [contractId])
    const preview = (extra: Record<string, unknown>) =>
      request(app)
        .post('/projects/invoices/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({ contract_id: contractId, billing_method: 'milestone', milestone_ids: [milestoneId2], ...extra })
    try {
      const none = await preview({})
      expect(none.status).toBe(200)
      expect(parseFloat(String((none.body.data ?? none.body).totals.retention_amount))).toBe(0)
      const named = await preview({ retention_pct: 0.2 })
      const t = (named.body.data ?? named.body).totals
      expect(parseFloat(String(t.retention_amount))).toBeCloseTo(parseFloat(String(t.gross_total)) * 0.2, 2)
      for (const bad of [1.5, -0.1, '10%']) {
        const refused = await preview({ retention_pct: bad })
        expect(refused.status, String(bad)).toBe(409)
        expect(refused.body.error?.code).toBe('INVALID_RETENTION')
      }
    } finally {
      await pool.query('UPDATE project_contracts SET retention_pct = 0 WHERE id=$1', [contractId])
    }
  })

  it('applies margin correctly per line', async () => {
    const res = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        billing_method: 'milestone',
        milestone_ids: [milestoneId2],
        default_margin_pct: 0.20,
      })
    expect(res.status).toBe(200)
    const body = res.body.data ?? res.body
    const line = body.lines[0] as { unit_cost: string | number; margin_amount: string | number; line_total: string | number }
    // milestone lines have margin_pct = 0 regardless of default (fixed amount)
    expect(parseFloat(String(line.margin_amount))).toBe(0)
    expect(parseFloat(String(line.line_total))).toBe(500_000)
  })

  it('calculates retention correctly', async () => {
    const res = await request(app)
      .get(`/projects/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
    const inv = res.body.data ?? res.body
    // retention_pct = 0.10, gross_total = 500,000
    const expectedRetention = 500_000 * 0.10
    expect(parseFloat(inv.retention_amount)).toBeCloseTo(expectedRetention, 0)
    expect(parseFloat(inv.net_payable)).toBeCloseTo(500_000 - expectedRetention, 0)
  })

  it('net_payable = gross_total - retention_amount', async () => {
    const res = await request(app)
      .get(`/projects/invoices/${invoiceId}`)
      .set('Authorization', `Bearer ${token}`)
    const inv = res.body.data ?? res.body
    const gross = parseFloat(inv.gross_total)
    const retention = parseFloat(inv.retention_amount)
    const net = parseFloat(inv.net_payable)
    expect(net).toBeCloseTo(gross - retention, 2)
  })

})

// ─────────────────────────────────────────────────────────────────────────────
describe('Invoice approval and issuance', () => {
  it('approving invoice marks all source records as is_invoiced=true', async () => {
    // Submit for review
    const reviewRes = await request(app)
      .post(`/projects/invoices/${invoiceId}/submit-for-review`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(reviewRes.status).toBe(200)

    // Approve
    const approveRes = await request(app)
      .post(`/projects/invoices/${invoiceId}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(approveRes.status).toBe(200)

    // Verify milestone is now 'invoiced'
    const ms = await pool.query(
      `SELECT status FROM project_milestones WHERE id=$1`,
      [milestoneId1],
    )
    expect(ms.rows[0]?.['status']).toBe('invoiced')
  })

  it('issuing invoice queues GL journal via outbox', async () => {
    const before = await pool.query(
      `SELECT COUNT(*) AS cnt FROM service_outbox WHERE event_type='PROJECT_INVOICE_JOURNAL_REQUESTED'`,
    )
    const beforeCount = parseInt(before.rows[0]?.['cnt'] ?? '0')

    const issueRes = await request(app)
      .post(`/projects/invoices/${invoiceId}/issue`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(issueRes.status).toBe(200)

    const after = await pool.query(
      `SELECT COUNT(*) AS cnt FROM service_outbox WHERE event_type='PROJECT_INVOICE_JOURNAL_REQUESTED'`,
    )
    expect(parseInt(after.rows[0]?.['cnt'] ?? '0')).toBeGreaterThan(beforeCount)
  })

  it('issuing invoice queues PDF generation via outbox', async () => {
    const pdfRows = await pool.query(
      `SELECT id FROM service_outbox WHERE event_type='PROJECT_INVOICE_PDF_REQUESTED' AND payload->>'invoice_id'=$1`,
      [invoiceId],
    )
    expect(pdfRows.rows.length).toBeGreaterThan(0)
  })

  it('approved MO cannot be added to a second invoice — is_invoiced flag blocks it', async () => {
    // The milestone used in invoiceId is now status='invoiced'
    // Preview with it again should fail
    const res = await request(app)
      .post('/projects/invoices/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        billing_method: 'milestone',
        milestone_ids: [milestoneId1],
      })
    expect(res.status).toBe(409)
    expect(res.body.code ?? res.body.error?.code).toBe('INVALID_MILESTONES')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Invoice payments', () => {
  let paymentInvoiceId: string

  beforeAll(async () => {
    // Create a new issued invoice for payment tests using milestoneId2
    const invRes = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        invoice_date: '2025-07-01',
        billing_method: 'milestone',
        milestone_ids: [milestoneId2],
      })
    expect(invRes.status).toBe(201)
    paymentInvoiceId = invRes.body.data?.id ?? invRes.body.id
    await attachTestBankAccount(paymentInvoiceId)

    // Submit → approve → issue
    await request(app).post(`/projects/invoices/${paymentInvoiceId}/submit-for-review`).set('Authorization', `Bearer ${token}`).send()
    await request(app).post(`/projects/invoices/${paymentInvoiceId}/approve`).set('Authorization', `Bearer ${token}`).send()
    await request(app).post(`/projects/invoices/${paymentInvoiceId}/issue`).set('Authorization', `Bearer ${token}`).send()
  })

  it('records payment and updates invoice status to partial', async () => {
    const res = await request(app)
      .post(`/projects/invoices/${paymentInvoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        payment_date: '2025-07-15',
        amount: 200_000,  // partial payment (net_payable = 450,000 after 10% retention)
        payment_method: 'bank_transfer',
        payment_reference: 'TXN-001',
      })
    expect(res.status).toBe(201)
    const body = res.body.data ?? res.body
    expect(body.invoice_status).toBe('partial')
  })

  it('records final payment and updates invoice status to paid', async () => {
    // Get remaining balance
    const inv = await request(app)
      .get(`/projects/invoices/${paymentInvoiceId}`)
      .set('Authorization', `Bearer ${token}`)
    const net = parseFloat((inv.body.data ?? inv.body).net_payable)
    const remaining = net - 200_000

    const res = await request(app)
      .post(`/projects/invoices/${paymentInvoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ payment_date: '2025-08-01', amount: remaining })
    expect(res.status).toBe(201)
    expect((res.body.data ?? res.body).invoice_status).toBe('paid')
  })

  it('rejects payment exceeding outstanding balance', async () => {
    const res = await request(app)
      .post(`/projects/invoices/${paymentInvoiceId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ payment_date: '2025-08-02', amount: 999_999_999 })
    expect(res.status).toBe(409)
  })

  it('posts cash/AR journal via outbox', async () => {
    const rows = await pool.query(
      `SELECT id FROM service_outbox WHERE event_type='INVOICE_PAYMENT_JOURNAL_REQUESTED' AND payload->>'invoice_id'=$1`,
      [paymentInvoiceId],
    )
    expect(rows.rows.length).toBeGreaterThan(0)
  })

  it('names the payment in the journal event, so the worker can make the person who recorded it the journal creator (playbook #200)', async () => {
    const rows = await pool.query<{ payment_id: string | null }>(
      `SELECT payload->>'payment_id' AS payment_id FROM service_outbox
        WHERE event_type='INVOICE_PAYMENT_JOURNAL_REQUESTED' AND payload->>'invoice_id'=$1`,
      [paymentInvoiceId],
    )
    expect(rows.rows.length).toBeGreaterThan(0)
    for (const r of rows.rows) {
      expect(r.payment_id).toBeTruthy()
      const p = await pool.query(`SELECT 1 FROM project_invoice_payments WHERE id=$1 AND invoice_id=$2`, [r.payment_id, paymentInvoiceId])
      expect(p.rows).toHaveLength(1)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Double invoicing prevention', () => {
  it('cancelled invoice reverses is_invoiced flags on all source lines', async () => {
    // Create a draft invoice to cancel (milestone billing on a new milestone)
    const newMilestone = await request(app)
      .post(`/projects/contracts/${contractId}/milestones`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'M3 — To Cancel', sequence: 3, billable_amount: 50_000 })
    const newMilestoneId = newMilestone.body.data?.id ?? newMilestone.body.id
    await request(app)
      .post(`/projects/contracts/${contractId}/milestones/${newMilestoneId}/reach`)
      .set('Authorization', `Bearer ${token}`)
      .send()

    const createRes = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({
        contract_id: contractId,
        invoice_date: '2025-09-01',
        billing_method: 'milestone',
        milestone_ids: [newMilestoneId],
      })
    const cancelInvId = createRes.body.data?.id ?? createRes.body.id
    await attachTestBankAccount(cancelInvId)

    // Submit and approve (to mark sources as invoiced)
    await request(app).post(`/projects/invoices/${cancelInvId}/submit-for-review`).set('Authorization', `Bearer ${token}`).send()
    await request(app).post(`/projects/invoices/${cancelInvId}/approve`).set('Authorization', `Bearer ${token}`).send()

    // Verify milestone is now 'invoiced'
    const before = await pool.query(`SELECT status FROM project_milestones WHERE id=$1`, [newMilestoneId])
    expect(before.rows[0]?.['status']).toBe('invoiced')

    // Cancel the invoice
    const cancelRes = await request(app)
      .post(`/projects/invoices/${cancelInvId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send()
    expect(cancelRes.status).toBe(200)

    // Milestone should be back to 'reached'
    const after = await pool.query(`SELECT status FROM project_milestones WHERE id=$1`, [newMilestoneId])
    expect(after.rows[0]?.['status']).toBe('reached')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('Billing methods end to end', () => {
  it('lump sum: only one invoice allowed per contract', async () => {
    const cRes = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: projectId,
        contract_number: 'CNT-TEST-LUMP-002',
        contract_name: 'Lump Sum E2E Contract',
        client_name: 'Test Client',
        contract_value: 200_000,
        currency_code: 'IQD',
        default_billing_method: 'fixed_lump_sum',
        payment_terms_days: 30,
        contract_date: '2025-01-01',
      })
    const lumpId = cRes.body.data?.id ?? cRes.body.id

    // First invoice
    const first = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_id: lumpId, invoice_date: '2025-06-01', billing_method: 'fixed_lump_sum' })
    expect(first.status).toBe(201)

    // Second invoice should fail
    const second = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_id: lumpId, invoice_date: '2025-07-01', billing_method: 'fixed_lump_sum' })
    expect(second.status).toBe(409)
    expect(second.body.code ?? second.body.error?.code).toBe('LUMP_SUM_ALREADY_INVOICED')
  })

  it('progress: two invoices at 40% and 80% total 80% of contract value', async () => {
    const cRes = await request(app)
      .post('/projects/contracts')
      .set('Authorization', `Bearer ${token}`)
      .send({
        project_id: projectId,
        contract_number: 'CNT-TEST-PROG-E2E',
        contract_name: 'Progress E2E',
        client_name: 'Test Client',
        contract_value: 1_000_000,
        currency_code: 'IQD',
        default_billing_method: 'progress',
        payment_terms_days: 30,
        contract_date: '2025-01-01',
        retention_pct: 0,
      })
    const progId = cRes.body.data?.id ?? cRes.body.id

    const inv1 = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_id: progId, invoice_date: '2025-06-01', billing_method: 'progress', progress_pct: 40, previous_progress_pct: 0 })
    expect(inv1.status).toBe(201)
    const gross1 = parseFloat((inv1.body.data ?? inv1.body).gross_total)

    const inv2 = await request(app)
      .post('/projects/invoices')
      .set('Authorization', `Bearer ${token}`)
      .send({ contract_id: progId, invoice_date: '2025-09-01', billing_method: 'progress', progress_pct: 80, previous_progress_pct: 40 })
    expect(inv2.status).toBe(201)
    const gross2 = parseFloat((inv2.body.data ?? inv2.body).gross_total)

    // Total = 80% of 1,000,000
    expect(gross1 + gross2).toBeCloseTo(800_000, 0)
  })
})
