import {
  pool,
  getSystemConfig,
  isEmailEnabled,
  withSystemTransaction,
  firstRowOrThrow,
  resolvePostingAccount,
  resolveJournalCreator,
} from '@fnc-erp/db'
import { env } from '@fnc-erp/config'
import { logger } from '@fnc-erp/logger'
import QRCode from 'qrcode'
import { renderHTMLToPDF, renderPayslip, renderInvoice, renderPurchaseOrder } from '@fnc-erp/pdf'
import type { PayslipData, InvoiceData, POData } from '@fnc-erp/pdf'
import type { EmailConfig } from '@fnc-erp/email'
import {
  sendEmail as _sendEmail,
  renderPayslipEmail,
  renderInvoiceEmail,
  renderPOConfirmationEmail,
  renderPasswordResetEmail,
  renderPasswordChangedEmail,
  renderMFASetupEmail,
  renderNewDeviceLoginEmail,
  renderClientDocumentEmail,
  renderEngineeringRevisionEmail,
  renderProjectFileUploadEmail,
  renderProjectLifecycleEmail,
} from '@fnc-erp/email'
import { uploadBuffer } from '@fnc-erp/storage'
import {
  handleIntercoStockMoveDetected,
  executeIntercoStockTransfer,
} from './interco-stock-transfer.js'

const log = logger.child({ module: 'outbox-processor' })

// ── EMAIL CONFIG CACHE ────────────────────────────────────────
// Refreshed from system_config every 5 minutes so Graph credential changes
// in the admin UI take effect without restarting the worker.
let _emailConfigCache: EmailConfig | null = null
let _emailConfigCacheAt = 0
const EMAIL_CONFIG_TTL_MS = 300_000

async function getEmailConfigForSend(): Promise<EmailConfig | null> {
  if (_emailConfigCache && Date.now() - _emailConfigCacheAt < EMAIL_CONFIG_TTL_MS)
    return _emailConfigCache
  try {
    const [tenantId, clientId, clientSecret, senderAddress, fromName, fromAddress, replyTo] =
      await Promise.all([
        getSystemConfig('msgraph.tenant_id'),
        getSystemConfig('msgraph.client_id'),
        getSystemConfig('msgraph.client_secret'),
        getSystemConfig('msgraph.sender_address'),
        getSystemConfig('email.from_name'),
        getSystemConfig('email.from_address'),
        getSystemConfig('email.reply_to'),
      ])
    if (tenantId && clientId && clientSecret && senderAddress) {
      const config: EmailConfig = { tenantId, clientId, clientSecret, senderAddress }
      if (fromName) config.fromName = fromName
      if (fromAddress) config.fromAddress = fromAddress
      if (replyTo) config.replyTo = replyTo
      _emailConfigCache = config
      _emailConfigCacheAt = Date.now()
      return _emailConfigCache
    }
  } catch (err) {
    log.warn({ err }, 'failed to load Microsoft Graph config from DB — using env fallback')
  }
  _emailConfigCache = null
  return null
}

async function sendEmail(...args: Parameters<typeof _sendEmail>): Promise<void> {
  const emailConfig = await getEmailConfigForSend()
  await _sendEmail(args[0], emailConfig)
}

// ── TYPES ─────────────────────────────────────────────────────
interface OutboxRow {
  id: string
  service: string
  event_type: string
  payload: Record<string, unknown>
  attempts: number
  max_attempts: number
  last_error: string | null
  error_history: Array<{ attempt: number; error: string; at: string }>
  first_attempted_at: string | null
  created_at: string
  event_priority: string
}

interface StockMovePayload {
  company_id: string
  product_id: string
  warehouse_location_id: string
  qty: number
  unit_cost: number
  currency_code: string
  source_type: string
  source_id: string
  moved_by: string
}

// ── EVENT CONFIG CACHE ────────────────────────────────────────
// Loaded from outbox_event_configs at startup, refreshed every 5 minutes.
// Avoids a DB roundtrip on every processing loop tick.
interface EventConfig {
  maxAttempts: number
  initialRetryDelaySeconds: number
  backoffMultiplier: number
  maxRetryDelaySeconds: number
  dlqPriority: 'critical' | 'high' | 'normal' | 'low'
  alertOnDlq: boolean
}

const DEFAULT_CONFIG: EventConfig = {
  maxAttempts: 5,
  initialRetryDelaySeconds: 5,
  backoffMultiplier: 2,
  maxRetryDelaySeconds: 3600,
  dlqPriority: 'normal',
  alertOnDlq: false,
}

let eventConfigCache = new Map<string, EventConfig>()
let configLoadedAt: Date | null = null
const CONFIG_TTL_MS = 300_000 // 5 minutes

async function getEventConfig(eventType: string): Promise<EventConfig> {
  const now = new Date()
  if (!configLoadedAt || now.getTime() - configLoadedAt.getTime() > CONFIG_TTL_MS) {
    await refreshEventConfigCache()
  }
  return eventConfigCache.get(eventType) ?? DEFAULT_CONFIG
}

async function refreshEventConfigCache(): Promise<void> {
  try {
    const result = await pool.query<{
      event_type: string
      max_attempts: number
      initial_retry_delay_seconds: number
      backoff_multiplier: string
      max_retry_delay_seconds: number
      dlq_priority: string
      alert_on_dlq: boolean
    }>(`
      SELECT event_type, max_attempts, initial_retry_delay_seconds,
             backoff_multiplier, max_retry_delay_seconds,
             dlq_priority, alert_on_dlq
      FROM outbox_event_configs
    `)
    eventConfigCache = new Map(
      result.rows.map((r) => [
        r.event_type,
        {
          maxAttempts: r.max_attempts,
          initialRetryDelaySeconds: r.initial_retry_delay_seconds,
          backoffMultiplier: parseFloat(String(r.backoff_multiplier)),
          maxRetryDelaySeconds: r.max_retry_delay_seconds,
          dlqPriority: r.dlq_priority as EventConfig['dlqPriority'],
          alertOnDlq: r.alert_on_dlq,
        },
      ]),
    )
    configLoadedAt = new Date()
    log.debug({ configCount: eventConfigCache.size }, 'event config cache refreshed')
  } catch (err) {
    log.error({ err }, 'failed to refresh event config cache — using defaults')
  }
}

// Exported so tests can inject mock configs without hitting DB
export function setEventConfigCacheForTest(configs: Map<string, EventConfig>): void {
  eventConfigCache = configs
  configLoadedAt = new Date()
}

// ── RETRY DELAY ───────────────────────────────────────────────
// Exponential backoff with up to 20% random jitter.
// Jitter prevents thundering-herd when multiple events fail simultaneously.
export function calculateNextRetryDelay(attempts: number, config: EventConfig): number {
  const base = config.initialRetryDelaySeconds * Math.pow(config.backoffMultiplier, attempts)
  const capped = Math.min(base, config.maxRetryDelaySeconds)
  const jitter = capped * 0.2 * Math.random()
  return Math.floor(capped + jitter)
}

// ── CIRCUIT BREAKER ───────────────────────────────────────────
// After CIRCUIT_FAILURE_THRESHOLD failures within CIRCUIT_FAILURE_WINDOW_MS,
// the circuit opens and that service's events are skipped for CIRCUIT_OPEN_DURATION_MS.
// Each service has its own independent breaker.
interface CircuitState {
  failures: number
  lastFailureAt: Date | null
  openUntil: Date | null
}

const CIRCUIT_FAILURE_THRESHOLD = 5
const CIRCUIT_FAILURE_WINDOW_MS = 60_000 // 1 minute
const CIRCUIT_OPEN_DURATION_MS = 120_000 // 2 minutes

const circuitBreakers = new Map<string, CircuitState>()

export function isCircuitOpen(service: string): boolean {
  const circuit = circuitBreakers.get(service)
  if (!circuit?.openUntil) return false
  if (new Date() > circuit.openUntil) {
    circuitBreakers.set(service, { failures: 0, lastFailureAt: null, openUntil: null })
    log.info({ service }, 'circuit breaker reset — resuming event processing')
    return false
  }
  return true
}

export function recordCircuitFailure(service: string): void {
  const circuit = circuitBreakers.get(service) ?? {
    failures: 0,
    lastFailureAt: null,
    openUntil: null,
  }

  if (circuit.lastFailureAt) {
    const elapsed = Date.now() - circuit.lastFailureAt.getTime()
    if (elapsed > CIRCUIT_FAILURE_WINDOW_MS) {
      circuit.failures = 0
    }
  }

  circuit.failures++
  circuit.lastFailureAt = new Date()

  if (circuit.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuit.openUntil = new Date(Date.now() + CIRCUIT_OPEN_DURATION_MS)
    log.warn(
      { service, failures: circuit.failures, openUntil: circuit.openUntil },
      'circuit breaker opened — pausing event processing for service',
    )
  }

  circuitBreakers.set(service, circuit)
}

export function recordCircuitSuccess(service: string): void {
  const circuit = circuitBreakers.get(service)
  if (circuit) {
    circuit.failures = 0
    circuit.lastFailureAt = null
    circuitBreakers.set(service, circuit)
  }
}

// Exported so tests can inspect and reset breakers
export function getCircuitBreakers(): Map<string, CircuitState> {
  return circuitBreakers
}

export function resetCircuitBreaker(service: string): void {
  circuitBreakers.delete(service)
}

// ── DEAD LETTER QUEUE ─────────────────────────────────────────
async function routeToDLQ(event: OutboxRow, config: EventConfig): Promise<void> {
  log.error(
    {
      eventId: event.id,
      eventType: event.event_type,
      service: event.service,
      attempts: event.attempts,
      priority: config.dlqPriority,
      lastError: event.last_error,
    },
    'routing event to dead letter queue',
  )

  await pool.query(
    `INSERT INTO outbox_dead_letters
       (original_outbox_id, service, event_type, payload,
        total_attempts, first_attempted_at, last_attempted_at,
        last_error, error_history, priority, status)
     VALUES ($1,$2,$3,$4,$5,$6,NOW(),$7,$8::jsonb,$9,'pending')`,
    [
      event.id,
      event.service,
      event.event_type,
      JSON.stringify(event.payload),
      event.attempts,
      event.first_attempted_at ?? event.created_at,
      event.last_error ?? 'Unknown error',
      JSON.stringify(event.error_history),
      config.dlqPriority,
    ],
  )

  // Mark original event as permanently failed (not retried again)
  await pool.query(`UPDATE service_outbox SET status='failed' WHERE id=$1`, [event.id])

  if (config.alertOnDlq) {
    await alertSystemAdminsOfDLQEntry(event, config)
  }
}

async function alertSystemAdminsOfDLQEntry(event: OutboxRow, config: EventConfig): Promise<void> {
  try {
    const admins = await pool.query<{ id: string; email: string; company_id: string }>(
      `SELECT DISTINCT u.id, u.email, ucr.company_id
       FROM users u
       JOIN user_company_roles ucr ON ucr.user_id = u.id
       WHERE ucr.role = 'system_admin'
         AND u.is_active = true
         AND u.email IS NOT NULL`,
    )

    const priorityLabel = config.dlqPriority.toUpperCase()
    const subject = `[${priorityLabel}] FNC ERP — Outbox event failed: ${event.event_type}`

    for (const admin of admins.rows) {
      // In-app notification (best-effort)
      await pool
        .query(
          `INSERT INTO notifications
             (user_id, company_id, type, title, body, data, push_sent)
           VALUES ($1,$2,'OUTBOX_DLQ_ALERT',$3,$4,$5::jsonb,false)`,
          [
            admin.id,
            admin.company_id,
            `${priorityLabel}: Outbox event failed`,
            `Event: ${event.event_type}\nAttempts: ${event.attempts}\nError: ${String(event.last_error ?? '').substring(0, 200)}`,
            JSON.stringify({
              event_id: event.id,
              event_type: event.event_type,
              priority: config.dlqPriority,
            }),
          ],
        )
        .catch((err: unknown) =>
          log.error({ err, adminId: admin.id }, 'failed to insert DLQ in-app notification'),
        )

      // Email only for critical and high, and only if routing allows
      if (
        (config.dlqPriority === 'critical' || config.dlqPriority === 'high') &&
        (await isEmailEnabled('email.dlq_alert'))
      ) {
        const criticalNote =
          config.dlqPriority === 'critical'
            ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px 16px;margin-top:16px">
                 <p style="font-size:13px;color:#dc2626;margin:0;font-weight:600">
                   This is a financial integrity event. Failure to resolve this may result
                   in accounting discrepancies. Review and resolve immediately.
                 </p>
               </div>`
            : ''

        await sendEmail({
          to: admin.email,
          subject,
          html: `
            <div style="font-family:Arial;max-width:600px;margin:0 auto">
              <div style="background:#dc2626;color:white;padding:16px 24px">
                <h1 style="margin:0;font-size:18px">
                  &#9888; ${priorityLabel} &#8212; Outbox Event Failed
                </h1>
              </div>
              <div style="padding:24px;background:white">
                <p style="font-size:14px;color:#374151">
                  A <strong>${config.dlqPriority} priority</strong> outbox event has
                  exhausted all retry attempts and requires immediate attention.
                </p>
                <table style="width:100%;border-collapse:collapse;margin:16px 0">
                  <tr style="background:#f9fafb">
                    <td style="padding:8px 12px;font-size:12px;color:#6b7280;width:40%">Event type</td>
                    <td style="padding:8px 12px;font-size:13px;font-weight:600">${event.event_type}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;font-size:12px;color:#6b7280">Service</td>
                    <td style="padding:8px 12px;font-size:13px">${event.service}</td>
                  </tr>
                  <tr style="background:#f9fafb">
                    <td style="padding:8px 12px;font-size:12px;color:#6b7280">Total attempts</td>
                    <td style="padding:8px 12px;font-size:13px">${event.attempts}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;font-size:12px;color:#6b7280">Last error</td>
                    <td style="padding:8px 12px;font-size:13px;color:#dc2626">
                      ${String(event.last_error ?? 'Unknown').substring(0, 300)}
                    </td>
                  </tr>
                  <tr style="background:#f9fafb">
                    <td style="padding:8px 12px;font-size:12px;color:#6b7280">Event ID</td>
                    <td style="padding:8px 12px;font-size:11px;font-family:monospace">${event.id}</td>
                  </tr>
                </table>
                <p style="font-size:13px;color:#374151">
                  Log in to FNC ERP and navigate to
                  <strong>Admin &#8594; Outbox Monitor</strong> to inspect and retry.
                </p>
                ${criticalNote}
              </div>
            </div>
          `,
        }).catch((err: unknown) =>
          log.error({ err, adminEmail: admin.email }, 'failed to send DLQ alert email'),
        )
      }
    }
  } catch (err) {
    // Never let alert failure break the DLQ routing
    log.error({ err, eventId: event.id }, 'failed to alert admins of DLQ entry')
  }
}

// ── MAIN PROCESSING LOOP ──────────────────────────────────────
export async function processOutbox(): Promise<number> {
  const client = await pool.connect()
  let events: OutboxRow[] = []

  try {
    await client.query('BEGIN')

    const result = await client.query<OutboxRow>(`
      SELECT id, service, event_type, payload, attempts, max_attempts,
             last_error, error_history, first_attempted_at, created_at, event_priority
      FROM service_outbox
      WHERE status IN ('pending','failed')
        AND attempts < max_attempts
        AND next_retry_at <= NOW()
      ORDER BY
        CASE event_priority
          WHEN 'critical' THEN 1
          WHEN 'high'     THEN 2
          WHEN 'normal'   THEN 3
          WHEN 'low'      THEN 4
          ELSE 5
        END,
        created_at ASC
      LIMIT 20
      FOR UPDATE SKIP LOCKED
    `)

    events = result.rows
    if (events.length === 0) {
      await client.query('ROLLBACK')
      return 0
    }

    // Mark all as processing and record first_attempted_at before releasing lock
    for (const event of events) {
      await client.query(
        `UPDATE service_outbox
         SET status='processing',
             attempts = attempts + 1,
             first_attempted_at = COALESCE(first_attempted_at, NOW())
         WHERE id=$1`,
        [event.id],
      )
    }

    await client.query('COMMIT')
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch {
      /* ignore */
    }
    log.error({ err }, 'outbox processor lock/batch error')
    client.release()
    return 0
  } finally {
    client.release()
  }

  log.debug({ count: events.length }, 'processing outbox batch')
  const batchSize = events.length

  for (const event of events) {
    if (isCircuitOpen(event.service)) {
      log.debug({ service: event.service, eventId: event.id }, 'circuit open — skipping event')
      // Reset to pending so it's not stuck in processing
      await pool.query(
        `UPDATE service_outbox SET status='pending', attempts=attempts-1 WHERE id=$1`,
        [event.id],
      )
      continue
    }

    const config = await getEventConfig(event.event_type)
    const updatedAttempts = event.attempts + 1

    try {
      await deliverEvent(event)

      await pool.query(
        `UPDATE service_outbox SET status='delivered', processed_at=NOW() WHERE id=$1`,
        [event.id],
      )

      recordCircuitSuccess(event.service)
      log.info(
        { eventId: event.id, eventType: event.event_type, attempts: updatedAttempts },
        'outbox event delivered',
      )
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err)

      const errorHistory = [
        ...event.error_history,
        {
          attempt: updatedAttempts,
          error: errorMessage.substring(0, 500),
          at: new Date().toISOString(),
        },
      ]

      recordCircuitFailure(event.service)

      const hasExhaustedRetries = updatedAttempts >= config.maxAttempts

      if (hasExhaustedRetries) {
        const failedEvent: OutboxRow = {
          ...event,
          attempts: updatedAttempts,
          last_error: errorMessage,
          error_history: errorHistory,
        }
        await routeToDLQ(failedEvent, config)
      } else {
        const retryDelaySecs = calculateNextRetryDelay(updatedAttempts, config)
        const nextRetryAt = new Date(Date.now() + retryDelaySecs * 1000)

        await pool.query(
          `UPDATE service_outbox
           SET status='failed',
               last_error=$1,
               error_history=$2::jsonb,
               next_retry_at=$3
           WHERE id=$4`,
          [errorMessage.substring(0, 1000), JSON.stringify(errorHistory), nextRetryAt, event.id],
        )

        log.warn(
          {
            eventId: event.id,
            eventType: event.event_type,
            attempt: updatedAttempts,
            maxAttempts: config.maxAttempts,
            nextRetryAt,
            retryDelaySecs,
            error: errorMessage.substring(0, 200),
          },
          'outbox event failed — scheduled for retry',
        )
      }
    }
  }
  return batchSize
}

// ── EVENT DELIVERY ────────────────────────────────────────────
async function deliverEvent(event: OutboxRow): Promise<void> {
  switch (event.service) {
    case 'inventory':
      await deliverToInventory(event)
      break
    case 'finance':
      await deliverToFinance(event)
      break
    case 'reporting':
      await deliverToReporting(event)
      break
    case 'interco':
      await deliverToInterco(event)
      break
    case 'notifications':
      await deliverToNotifications(event)
      break
    case 'worker':
      await deliverToWorker(event)
      break
    default:
      throw new Error(`Unknown outbox target service: ${event.service}`)
  }
}

// ── Inventory ─────────────────────────────────────────────────
async function deliverToInventory(event: OutboxRow): Promise<void> {
  if (event.event_type !== 'STOCK_MOVE_REQUESTED') return

  const p = event.payload as unknown as StockMovePayload

  const locResult = await pool.query<{ id: string }>(
    `SELECT id FROM stock_locations WHERE company_id = $1 AND type = 'virtual_in' LIMIT 1`,
    [p.company_id],
  )
  const fromLocationId = locResult.rows[0]?.id
  if (!fromLocationId) {
    throw new Error(`No virtual_in location found for company ${p.company_id}`)
  }

  const response = await fetch(`${env.INVENTORY_SERVICE_URL}/inventory/moves`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.SERVICE_TOKEN}`,
      'x-user-id': p.moved_by,
      'x-company-id': p.company_id,
      'x-role': 'admin',
      'x-module': 'all',
      'x-session-id': 'worker',
    },
    body: JSON.stringify({
      product_id: p.product_id,
      from_location_id: fromLocationId,
      to_location_id: p.warehouse_location_id,
      qty: p.qty,
      unit_cost: p.unit_cost,
      currency_code: p.currency_code,
      source_type: p.source_type,
      source_id: p.source_id,
    }),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Inventory service returned ${String(response.status)}: ${text}`)
  }
}

// ── Finance ───────────────────────────────────────────────────
export interface InvoiceJournalPayload {
  company_id: string
  invoice_id: string
  gross_total: string | number
  retention_amount: string | number
  net_payable: string | number
  currency_code: string
  invoice_date: string
}

interface PaymentJournalPayload {
  company_id: string
  invoice_id: string
  // the payment row (set by the projects service since playbook #200); older queued events do not carry it
  payment_id?: string | null
  amount: string | number
  currency_code: string
  payment_date: string
  wht_applies?: boolean
  wht_scenario?: string | null
  wht_amount?: string | number
}

interface VendorInvoiceJournalPayload {
  invoice_id: string
  company_id: string
  vendor_id: string
  total_amount: string | number
  currency_code: string
  invoice_date: string
}

interface VendorPaymentJournalPayload {
  paymentId: string
  netPayable?: number
  invoiceId: string
  vendorId: string
  poIds?: string[]
  amount: string | number
  whtApplies?: boolean
  whtAmount?: string | number
  currencyCode: string
  paymentDate: string
  companyId: string
  isFullyPaid?: boolean
}

async function deliverToFinance(event: OutboxRow): Promise<void> {
  switch (event.event_type) {
    case 'PROJECT_INVOICE_JOURNAL_REQUESTED':
      await createInvoiceJournal(event.payload as unknown as InvoiceJournalPayload)
      break
    case 'INVOICE_PAYMENT_JOURNAL_REQUESTED':
      await createPaymentJournal(event.payload as unknown as PaymentJournalPayload)
      break
    case 'VENDOR_INVOICE_JOURNAL_REQUESTED':
      await createVendorInvoiceJournal(event.payload as unknown as VendorInvoiceJournalPayload)
      break
    case 'VENDOR_PAYMENT_JOURNAL_REQUESTED':
      await createVendorPaymentJournal(event.payload as unknown as VendorPaymentJournalPayload)
      break
    case 'RENTAL_INVOICE_JOURNAL_REQUESTED':
      await createRentalInvoiceJournal(event.payload as unknown as RentalInvoiceJournalPayload)
      break
    case 'PAYROLL_JOURNAL_REQUESTED':
      await createPayrollJournal(event.payload as unknown as PayrollJournalPayload)
      break
    default:
      throw new Error(`Unknown finance event: ${event.event_type}`)
  }
}

export async function createInvoiceJournal(p: InvoiceJournalPayload): Promise<void> {
  // Idempotency: skip if a journal was already posted for this invoice
  // (outbox retry path, or a duplicate enqueue from a non-atomic status
  // check upstream) — same guard as createPayrollJournal.
  const existing = await pool.query<{
    journal_entry_id: string | null
    is_retention_invoice: boolean
  }>(`SELECT journal_entry_id, is_retention_invoice FROM project_invoices WHERE id = $1`, [
    p.invoice_id,
  ])
  // A retention invoice bills retention that an earlier invoice already booked as revenue and parked in Retention Receivable
  // (Dr Retention Receivable, Cr Revenue). Billing it moves it into Accounts Receivable: Dr AR, Cr Retention Receivable, and
  // books no revenue a second time (playbook #196).
  const isRetentionInvoice = Boolean(existing.rows[0]?.is_retention_invoice)
  if (existing.rows[0]?.journal_entry_id) {
    log.warn(
      { invoiceId: p.invoice_id },
      'project invoice journal already exists — skipping duplicate',
    )
    return
  }

  const grossTotal = parseFloat(String(p.gross_total))
  const retentionAmount = parseFloat(String(p.retention_amount))
  const netPayable = parseFloat(String(p.net_payable))

  const arAccountId = await resolvePostingAccount(p.company_id, 'ar', {
    currencyCode: p.currency_code,
  })
  const revenueAccountId = await resolvePostingAccount(p.company_id, 'revenue_project', {
    currencyCode: p.currency_code,
  })
  // Only resolved (and required) when this invoice actually has a retention
  // line — a company that never retains on project invoices shouldn't need
  // this role configured. Previously: silently skipped when no account
  // matched prefix '22', leaving the journal unbalanced by retentionAmount
  // with no error (G1/G2).
  const retentionAccountId =
    retentionAmount > 0 || isRetentionInvoice
      ? await resolvePostingAccount(p.company_id, 'retention_receivable', {
          currencyCode: p.currency_code,
        })
      : null

  // Look up project's analytic account to tag on revenue line
  const invRes = await pool.query<{
    analytic_account_id: string | null
    invoice_number: string
    issued_by: string | null
    created_by: string | null
  }>(
    `SELECT p.analytic_account_id, pi.invoice_number, pi.issued_by, pi.created_by
     FROM project_invoices pi
     JOIN projects p ON p.id = pi.project_id
     WHERE pi.id = $1`,
    [p.invoice_id],
  )
  const analyticAccountId = invRes.rows[0]?.['analytic_account_id'] ?? null
  const invoiceNumber = invRes.rows[0]?.['invoice_number'] ?? p.invoice_id

  // FX conversion to company base currency (IQD)
  let fxRate = 1.0
  if (p.currency_code !== 'IQD') {
    const fxRes = await pool.query<{ rate: string }>(
      `SELECT rate FROM fx_rates WHERE from_currency=$1 AND to_currency='IQD' ORDER BY rate_date DESC LIMIT 1`,
      [p.currency_code],
    )
    fxRate = fxRes.rows[0] ? parseFloat(String(fxRes.rows[0]['rate'])) : 1.0
  }

  // The person who issued the invoice caused this journal; the one who made the invoice is the fallback for an old row.
  const userId = await resolveJournalCreator([
    invRes.rows[0]?.issued_by,
    invRes.rows[0]?.created_by,
  ])

  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1,$2,'Project invoice',CURRENT_DATE,'draft','project_invoice',$3,$4) RETURNING id`,
      [p.company_id, invoiceNumber, p.invoice_id, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    // DR: Accounts Receivable (no analytic tag — AR is not a project cost/revenue)
    if (netPayable > 0) {
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, fx_rate, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$5,ROUND($3::numeric*$5::numeric,4))`,
        [id, arAccountId, netPayable, p.currency_code, fxRate],
      )
    }
    if (retentionAmount > 0 && retentionAccountId) {
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, fx_rate, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$5,ROUND($3::numeric*$5::numeric,4))`,
        [id, retentionAccountId, retentionAmount, p.currency_code, fxRate],
      )
    }
    if (isRetentionInvoice) {
      // CR: Retention Receivable, no revenue and no project tag: the revenue was booked, and tagged, on the invoices that held it.
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, fx_rate, amount_company_currency)
         VALUES ($1,$2,0,$3,$4,$5,ROUND($3::numeric*$5::numeric,4))`,
        [id, retentionAccountId, grossTotal, p.currency_code, fxRate],
      )
    } else {
      // CR: Revenue — tag with project analytic account so it shows up in project journal
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, debit, credit, currency_code, fx_rate, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$5,$6,ROUND($4::numeric*$6::numeric,4))`,
        [id, revenueAccountId, analyticAccountId, grossTotal, p.currency_code, fxRate],
      )
    }

    await client.query(`UPDATE project_invoices SET journal_entry_id=$1 WHERE id=$2`, [
      id,
      p.invoice_id,
    ])
    return id
  })

  log.info({ jeId, invoiceId: p.invoice_id }, 'invoice GL journal created')
}

export async function createPaymentJournal(p: PaymentJournalPayload): Promise<void> {
  const cashAmount = parseFloat(String(p.amount))
  const whtAmount = p.wht_applies ? parseFloat(String(p.wht_amount ?? 0)) : 0
  const arCredit = cashAmount + whtAmount // total AR cleared = cash + WHT portion

  const cashAccountId = await resolvePostingAccount(p.company_id, 'cash', {
    currencyCode: p.currency_code,
  })
  const arAccountId = await resolvePostingAccount(p.company_id, 'ar', {
    currencyCode: p.currency_code,
  })

  // The person who recorded the payment. An event queued before the payment id was in the payload is matched to its row by
  // invoice, amount and date instead (the newest such payment).
  const payer = await pool.query<{ created_by: string | null }>(
    p.payment_id
      ? `SELECT created_by FROM project_invoice_payments WHERE id = $1`
      : `SELECT created_by FROM project_invoice_payments
          WHERE invoice_id = $1 AND amount = $2::numeric AND payment_date = $3::date
          ORDER BY created_at DESC LIMIT 1`,
    p.payment_id ? [p.payment_id] : [p.invoice_id, cashAmount, p.payment_date],
  )
  const userId = await resolveJournalCreator([payer.rows[0]?.created_by])

  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1,'PAY-' || LEFT($2::text,8),'Invoice payment',$3,'draft','invoice_payment',$2::uuid,$4) RETURNING id`,
      [p.company_id, p.invoice_id, p.payment_date, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    if (!p.wht_applies || whtAmount === 0) {
      // Simple: Dr Cash / Cr AR
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$3), ($1,$5,0,$3,$4,$3)`,
        [id, cashAccountId, cashAmount, p.currency_code, arAccountId],
      )
    } else if (p.wht_scenario === 'client_withholds') {
      // Scenario A: Dr Cash + Dr WHT Recoverable / Cr AR (full gross).
      // Previously fell back to the simple Dr Cash/Cr AR case — silently
      // dropping the WHT recoverable entirely — whenever no account
      // matched exact code '1390'; now throws POSTING_ACCOUNT_NOT_CONFIGURED
      // instead (G1/G2).
      const whtRecoverableId = await resolvePostingAccount(p.company_id, 'wht_recoverable', {
        currencyCode: p.currency_code,
      })
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$3), ($1,$5,$6,0,$4,$6), ($1,$7,0,$8,$4,$8)`,
        [
          id,
          cashAccountId,
          cashAmount,
          p.currency_code,
          whtRecoverableId,
          whtAmount,
          arAccountId,
          arCredit,
        ],
      )
    } else if (p.wht_scenario === 'fnc_pays') {
      // Scenario B: Dr Cash / Cr AR, AND Dr WHT Expense / Cr WHT Payable.
      // Same fix as above — previously silently dropped the WHT expense/
      // payable pair when '2390' or '6100' were missing (confirmed absent
      // under the new chart on prod).
      const whtExpenseId = await resolvePostingAccount(p.company_id, 'wht_expense', {
        currencyCode: p.currency_code,
      })
      const whtPayableId = await resolvePostingAccount(p.company_id, 'wht_payable', {
        currencyCode: p.currency_code,
      })
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$3), ($1,$5,0,$3,$4,$3),
                ($1,$6,$7,0,$4,$7), ($1,$8,0,$7,$4,$7)`,
        [
          id,
          cashAccountId,
          cashAmount,
          p.currency_code,
          arAccountId,
          whtExpenseId,
          whtAmount,
          whtPayableId,
        ],
      )
    } else {
      throw new Error(`Unknown wht_scenario '${p.wht_scenario}' for invoice payment ${p.invoice_id}`)
    }
    return id
  })

  log.info(
    { jeId, invoiceId: p.invoice_id, whtScenario: p.wht_scenario },
    'AR payment GL journal created',
  )
}

export async function createVendorInvoiceJournal(p: VendorInvoiceJournalPayload): Promise<void> {
  const totalAmount = parseFloat(String(p.total_amount))
  if (totalAmount <= 0) return

  const apAccountId = await resolvePostingAccount(p.company_id, 'ap', {
    currencyCode: p.currency_code,
  })
  const expenseAccountId = await resolvePostingAccount(p.company_id, 'expense_default', {
    currencyCode: p.currency_code,
  })

  // Re-query cost_center_id/analytic_account_id rather than trusting a payload
  // snapshot — matches the pattern used elsewhere (e.g. createInvoiceJournal
  // looking up the project's analytic account by invoice_id). The outbox
  // payload never carried these, so the expense line always posted untagged
  // even though the invoice form collects both fields.
  const invRes = await pool.query<{
    cost_center_id: string | null
    analytic_account_id: string | null
    approved_by: string | null
    created_by: string | null
  }>(
    `SELECT cost_center_id, analytic_account_id, approved_by, created_by FROM vendor_invoices WHERE id=$1`,
    [p.invoice_id],
  )
  const costCenterId = invRes.rows[0]?.cost_center_id ?? null
  const analyticAccountId = invRes.rows[0]?.analytic_account_id ?? null

  // This journal is made when the bill is approved: the approver caused it, the person who entered the bill is the fallback.
  const userId = await resolveJournalCreator([
    invRes.rows[0]?.approved_by,
    invRes.rows[0]?.created_by,
  ])

  // FX conversion
  let fxRate = 1.0
  if (p.currency_code !== 'IQD') {
    const fxRes = await pool.query<{ rate: string }>(
      `SELECT rate FROM fx_rates WHERE from_currency=$1 AND to_currency='IQD' ORDER BY rate_date DESC LIMIT 1`,
      [p.currency_code],
    )
    fxRate = fxRes.rows[0] ? parseFloat(String(fxRes.rows[0]['rate'])) : 1.0
  }

  // Entry + lines must be atomic — a failure partway through (like the
  // untyped-multiplication bug this was fixing) previously left an orphaned
  // journal_entries row with zero lines, once per outbox retry attempt.
  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1,'APINV-'||LEFT($2::text,8),'Vendor invoice approved',$3,'draft','vendor_invoice',$2::uuid,$4) RETURNING id`,
      [p.company_id, p.invoice_id, p.invoice_date, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    // Dr Expense (cost — tagged with cost center/analytic account so it's
    // visible to cost-center reporting and project_cost_actuals) / Cr
    // Accounts Payable (a payable, not a cost — deliberately untagged).
    await client.query(
      `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, cost_center_id, debit, credit, currency_code, fx_rate, amount_company_currency)
       VALUES ($1,$2,$3,$4,$5,0,$6,$7,ROUND($5::numeric*$7::numeric,4)), ($1,$8,NULL,NULL,0,$5,$6,$7,ROUND($5::numeric*$7::numeric,4))`,
      [
        id,
        expenseAccountId,
        analyticAccountId,
        costCenterId,
        totalAmount,
        p.currency_code,
        fxRate,
        apAccountId,
      ],
    )
    return id
  })

  log.info({ jeId, invoiceId: p.invoice_id }, 'vendor invoice AP journal created')
}

export async function createVendorPaymentJournal(p: VendorPaymentJournalPayload): Promise<void> {
  const paymentAmount = parseFloat(String(p.amount))
  const totalWht = p.whtApplies ? parseFloat(String(p.whtAmount ?? 0)) : 0
  const netPayable = p.netPayable && p.netPayable > 0 ? p.netPayable : null

  // WHT is applied proportionally to this payment's share of the net payable.
  // This prevents the full invoice WHT from being booked on every partial payment.
  const proportionalWht =
    p.whtApplies && totalWht > 0 && netPayable
      ? Math.round((paymentAmount / netPayable) * totalWht * 100) / 100
      : 0
  const apDebit = paymentAmount + proportionalWht

  const cashAccountId = await resolvePostingAccount(p.companyId, 'cash', {
    currencyCode: p.currencyCode,
  })
  const apAccountId = await resolvePostingAccount(p.companyId, 'ap', {
    currencyCode: p.currencyCode,
  })
  // Resolved (and required) only when this payment actually carries a
  // proportional WHT share — previously fell back to the simple Dr AP/Cr
  // Cash case, silently dropping the WHT payable credit, whenever no
  // account matched exact code '2390' (confirmed absent on prod under the
  // new chart — G1/G2).
  const whtPayableId =
    p.whtApplies && proportionalWht > 0
      ? await resolvePostingAccount(p.companyId, 'wht_payable', { currencyCode: p.currencyCode })
      : null

  // The person who recorded the payment.
  const payer = await pool.query<{ created_by: string | null }>(
    `SELECT created_by FROM vendor_payments WHERE id = $1`,
    [p.paymentId],
  )
  const userId = await resolveJournalCreator([payer.rows[0]?.created_by])

  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1,'APPAY-'||LEFT($2::text,8),'Vendor payment',$3,'draft','vendor_payment',$4,$5) RETURNING id`,
      [p.companyId, p.paymentId, p.paymentDate, p.paymentId, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    if (!whtPayableId) {
      // Simple: Dr AP / Cr Cash
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$3), ($1,$5,0,$3,$4,$3)`,
        [id, apAccountId, paymentAmount, p.currencyCode, cashAccountId],
      )
    } else {
      // Proportional WHT: Dr AP (payment + proportional WHT) / Cr Cash (payment) / Cr WHT Payable (proportional WHT)
      await client.query(
        `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
         VALUES ($1,$2,$3,0,$4,$3), ($1,$5,0,$6,$4,$6), ($1,$7,0,$8,$4,$8)`,
        [
          id,
          apAccountId,
          apDebit,
          p.currencyCode,
          cashAccountId,
          paymentAmount,
          whtPayableId,
          proportionalWht,
        ],
      )
    }

    // Track which journal owns this payment (enables combine + post flow)
    await client.query(`UPDATE vendor_payments SET journal_entry_id=$1 WHERE id=$2`, [
      id,
      p.paymentId,
    ])

    // Link journal entry to all source POs
    if (p.poIds && p.poIds.length > 0) {
      for (const poId of p.poIds) {
        await client.query(
          `INSERT INTO journal_po_links (journal_entry_id, po_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [id, poId],
        )
      }
    }
    return id
  })

  log.info(
    { jeId, paymentId: p.paymentId, invoiceId: p.invoiceId },
    'vendor payment AP journal created',
  )
}

interface RentalInvoiceJournalPayload {
  invoice_id: string
  contract_id: string
  company_id: string
  amount: number
  revenue_account_id?: string
  analytic_account_id?: string
  // the person who raised the invoice; the scheduled billing job has none (the journal is then created by System)
  actor_id?: string | null
}

export async function createRentalInvoiceJournal(p: RentalInvoiceJournalPayload): Promise<void> {
  const amount = parseFloat(String(p.amount))
  if (amount <= 0) return

  const arAccountId = await resolvePostingAccount(p.company_id, 'ar')
  // The contract's own revenue_account_id, when set, still wins over the
  // company default — same precedence as before, now via the resolver's
  // lineOverrideAccountId rather than a second prefix guess.
  const revenueAccountId = await resolvePostingAccount(p.company_id, 'revenue_rental', {
    lineOverrideAccountId: p.revenue_account_id ?? null,
  })

  const userId = await resolveJournalCreator([p.actor_id])

  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries
         (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1,'RNT-'||LEFT($2::text,8),'Rental invoice',CURRENT_DATE,'draft','rental_invoice',$2::uuid,$3)
       RETURNING id`,
      [p.company_id, p.invoice_id, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    // DR: AR (no analytic tag) / CR: Revenue — tag with the contract's
    // analytic account so it flows into project_cost_actuals. The payload
    // already carried analytic_account_id from rental_contracts (both
    // enqueue sites set it); it just wasn't being applied here.
    await client.query(
      `INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
       VALUES ($1,$2,$3,0,'IQD',$3)`,
      [id, arAccountId, amount],
    )
    await client.query(
      `INSERT INTO journal_lines (journal_entry_id, account_id, analytic_account_id, debit, credit, currency_code, amount_company_currency)
       VALUES ($1,$2,$3,0,$4,'IQD',$4)`,
      [id, revenueAccountId, p.analytic_account_id ?? null, amount],
    )

    await client.query(`UPDATE rental_invoices SET journal_entry_id=$1 WHERE id=$2`, [
      id,
      p.invoice_id,
    ])
    return id
  })
  log.info({ jeId, invoiceId: p.invoice_id }, 'rental invoice GL journal created')
}

// Exported so tests can call this producer directly rather than going
// through the shared, priority-ordered service_outbox poll — see
// payroll-journal-posting-accounts.test.ts.
export interface PayrollJournalPayload {
  payroll_run_id: string
  company_id: string
  period_name: string
  total_gross: number
  total_net: number
  total_deductions: number
  end_date: string
}

export async function createPayrollJournal(p: PayrollJournalPayload): Promise<void> {
  const totalGross = parseFloat(String(p.total_gross))
  const totalNet = parseFloat(String(p.total_net))
  const totalDeductions = parseFloat(String(p.total_deductions))

  if (totalGross <= 0) return

  // Rounding sanity check: gross must equal net + deductions within 1 fils
  if (Math.abs(totalGross - totalNet - totalDeductions) > 0.01) {
    throw new Error(
      `Payroll totals out of balance for run ${p.payroll_run_id}: ` +
        `gross=${totalGross} net=${totalNet} deductions=${totalDeductions}`,
    )
  }

  // Idempotency: skip if a journal was already created (outbox retry path)
  const existing = await pool.query<{ journal_entry_id: string | null }>(
    `SELECT journal_entry_id FROM payroll_runs WHERE id = $1`,
    [p.payroll_run_id],
  )
  if (existing.rows[0]?.['journal_entry_id']) {
    log.warn({ runId: p.payroll_run_id }, 'payroll journal already exists — skipping duplicate')
    return
  }

  // Confirmed live on prod: prefix 26 matches nothing under the new chart
  // (migrations 244/248), and 60/25 both resolve to header accounts — this
  // hard-failed every payroll run before the chart cutover was accounted
  // for (G1/G2).
  const salaryExpenseId = await resolvePostingAccount(p.company_id, 'expense_default')
  const salariesPayableId = await resolvePostingAccount(p.company_id, 'salaries_payable')
  const taxSSPayableId = await resolvePostingAccount(p.company_id, 'payroll_tax_payable')

  // The payroll journal is made when the run is approved: the approver caused it, the person who ran it is the fallback.
  const runner = await pool.query<{
    approved_by: string | null
    processed_by: string | null
    created_by: string | null
  }>(`SELECT approved_by, processed_by, created_by FROM payroll_runs WHERE id = $1`, [
    p.payroll_run_id,
  ])
  const userId = await resolveJournalCreator([
    runner.rows[0]?.approved_by,
    runner.rows[0]?.processed_by,
    runner.rows[0]?.created_by,
  ])

  const jeId = await withSystemTransaction(async (client) => {
    const jeResult = await client.query<{ id: string }>(
      `INSERT INTO journal_entries
         (company_id, reference, description, entry_date, status, source_type, source_id, created_by)
       VALUES ($1, 'PAYR-' || LEFT($2::text, 8), $3, $4::date, 'draft', 'payroll_run', $2::uuid, $5)
       RETURNING id`,
      [p.company_id, p.payroll_run_id, `Payroll expense — ${p.period_name}`, p.end_date, userId],
    )
    const id = firstRowOrThrow(jeResult)['id']

    // Dr Salary & Wages Expense (gross)
    // Cr Accrued Salaries Payable (net take-home)
    // Cr Payroll Tax & SS Payable (income tax + social security withheld)
    await client.query(
      `INSERT INTO journal_lines
         (journal_entry_id, account_id, debit, credit, currency_code, amount_company_currency)
       VALUES ($1, $2, $3, 0,   'IQD', $3),
              ($1, $4, 0,  $5,  'IQD', $5),
              ($1, $6, 0,  $7,  'IQD', $7)`,
      [
        id,
        salaryExpenseId,
        totalGross,
        salariesPayableId,
        totalNet,
        taxSSPayableId,
        totalDeductions,
      ],
    )

    await client.query(
      `UPDATE payroll_runs
       SET journal_entry_id = $1, status = 'posted', updated_at = NOW()
       WHERE id = $2`,
      [id, p.payroll_run_id],
    )
    return id
  })

  log.info({ jeId, runId: p.payroll_run_id, period: p.period_name }, 'payroll GL journal created')
}

// ── Interco ───────────────────────────────────────────────────
async function deliverToInterco(event: OutboxRow): Promise<void> {
  switch (event.event_type) {
    case 'INTERCO_STOCK_MOVE_DETECTED':
      await handleIntercoStockMoveDetected(
        event.payload as unknown as Parameters<typeof handleIntercoStockMoveDetected>[0],
      )
      break
    case 'INTERCO_STOCK_TRANSFER_EXECUTE':
      await executeIntercoStockTransfer(
        event.payload as unknown as Parameters<typeof executeIntercoStockTransfer>[0],
      )
      break
    default:
      throw new Error(`Unknown interco event: ${event.event_type}`)
  }
}

// Outbox payloads are arbitrary JSON pulled off a DB row, not runtime-validated
// against a schema — a bare `p['field']!` would silently hand `undefined` to a
// PDF handler expecting a string. This re-checks at the read site and fails
// the event clearly (so it surfaces in the outbox retry/DLQ path) instead.
function requirePayloadField(p: Record<string, string>, name: string): string {
  const v = p[name]
  if (v === undefined) throw new Error(`Missing required outbox payload field: ${name}`)
  return v
}

// ── Reporting: PDF generation ─────────────────────────────────
async function deliverToReporting(event: OutboxRow): Promise<void> {
  const p = event.payload as Record<string, string>

  switch (event.event_type) {
    case 'PROJECT_INVOICE_PDF_REQUESTED':
      await handleInvoicePDF(
        requirePayloadField(p, 'invoice_id'),
        requirePayloadField(p, 'company_id'),
      )
      break
    case 'PAYSLIP_GENERATION_REQUESTED':
      await handlePayslipPDF(
        requirePayloadField(p, 'payroll_line_id'),
        requirePayloadField(p, 'payroll_run_id'),
        requirePayloadField(p, 'employee_id'),
        requirePayloadField(p, 'company_id'),
      )
      break
    case 'PO_PDF_REQUESTED':
      await handlePOPDF(requirePayloadField(p, 'po_id'), requirePayloadField(p, 'company_id'))
      break
    default:
      log.warn({ eventType: event.event_type }, 'unknown reporting event')
  }
}

async function handlePayslipPDF(
  payrollLineId: string,
  payrollRunId: string,
  employeeId: string,
  companyId: string,
): Promise<void> {
  const data = await fetchPayslipData(payrollLineId)
  const html = renderPayslip(data)
  const pdfBuffer = await renderHTMLToPDF(html)

  const fileKey = `${companyId}/${env.PDF_STORAGE_FOLDER}/payslips/${payrollRunId}/${employeeId}.pdf`
  await uploadBuffer(pdfBuffer, fileKey, 'application/pdf')

  await pool.query(
    `UPDATE payslips SET pdf_path=$1, pdf_generated_at=NOW() WHERE payroll_run_id=$2 AND employee_id=$3`,
    [fileKey, payrollRunId, employeeId],
  )

  if (data.employee.email && (await isEmailEnabled('email.payslip'))) {
    const emailHtml = renderPayslipEmail({
      employeeName: data.employee.name,
      period: data.payrollRun.name,
      netPay: data.net.netPay.toLocaleString(),
      currency: data.net.currency,
      companyName: data.company.name,
    })

    await sendEmail({
      to: data.employee.email,
      subject: `Your payslip — ${data.payrollRun.name}`,
      html: emailHtml,
      attachments: [
        {
          filename: `Payslip-${data.payrollRun.name}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    })

    await pool.query(
      `UPDATE payslips SET sent_to_email=$1, sent_at=NOW() WHERE payroll_run_id=$2 AND employee_id=$3`,
      [data.employee.email, payrollRunId, employeeId],
    )
  }

  log.info({ payrollLineId }, 'payslip generated and sent')
}

async function handleInvoicePDF(invoiceId: string, companyId: string): Promise<void> {
  const data = await fetchInvoiceData(invoiceId, companyId)

  const tokenRow = await pool.query<{ verification_token: string }>(
    `SELECT verification_token FROM project_invoices WHERE id=$1`,
    [invoiceId],
  )
  const token = tokenRow.rows[0]?.verification_token
  let qrCodeDataUrl: string | undefined
  if (token && process.env['APP_BASE_URL']) {
    const verifyUrl = `${process.env['APP_BASE_URL']}/verify/${token}`
    qrCodeDataUrl = await QRCode.toDataURL(verifyUrl, {
      width: 120,
      margin: 1,
      color: { dark: '#1a3c5e', light: '#ffffff' },
    })
  }

  const html = renderInvoice({ ...data, ...(qrCodeDataUrl ? { qrCodeDataUrl } : {}) })
  const pdfBuffer = await renderHTMLToPDF(html)

  const fileKey = `${companyId}/${env.PDF_STORAGE_FOLDER}/invoices/${invoiceId}.pdf`
  await uploadBuffer(pdfBuffer, fileKey, 'application/pdf')

  await pool.query(`UPDATE project_invoices SET pdf_path=$1, pdf_generated_at=NOW() WHERE id=$2`, [
    fileKey,
    invoiceId,
  ])

  if (data.client.email && (await isEmailEnabled('email.project_invoice'))) {
    const emailHtml = renderInvoiceEmail({
      clientName: data.client.name,
      invoiceNumber: data.invoice.number,
      projectName: data.invoice.projectName,
      netPayable: data.totals.netPayable.toLocaleString(),
      currency: data.totals.currency,
      dueDate: data.invoice.dueDate,
      companyName: data.company.name,
    })

    await sendEmail({
      to: data.client.email,
      subject: `Invoice ${data.invoice.number} — ${data.invoice.projectName}`,
      html: emailHtml,
      attachments: [
        {
          filename: `Invoice-${data.invoice.number}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    })
  }

  log.info({ invoiceId }, 'invoice PDF generated')
}

async function handlePOPDF(poId: string, companyId: string): Promise<void> {
  const data = await fetchPOData(poId, companyId)
  const html = renderPurchaseOrder(data)
  const pdfBuffer = await renderHTMLToPDF(html)

  const fileKey = `${companyId}/${env.PDF_STORAGE_FOLDER}/purchase-orders/${poId}.pdf`
  await uploadBuffer(pdfBuffer, fileKey, 'application/pdf')

  await pool.query(`UPDATE purchase_orders SET pdf_path=$1 WHERE id=$2`, [fileKey, poId])

  if (data.vendor.email && (await isEmailEnabled('email.po_confirmation'))) {
    const emailHtml = renderPOConfirmationEmail({
      vendorName: data.vendor.name,
      poNumber: data.po.number,
      totalAmount: data.totals.total.toLocaleString(),
      currency: data.totals.currency,
      ...(data.po.expectedDeliveryDate ? { expectedDelivery: data.po.expectedDeliveryDate } : {}),
      companyName: data.company.name,
      companyCity: data.company.city,
    })

    await sendEmail({
      to: data.vendor.email,
      subject: `Purchase Order ${data.po.number} — ${data.company.name}`,
      html: emailHtml,
      attachments: [
        {
          filename: `PO-${data.po.number}.pdf`,
          content: pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    })
  }

  log.info({ poId }, 'PO PDF generated and sent to vendor')
}

// ── Notifications: auth emails ────────────────────────────────
async function deliverToNotifications(event: OutboxRow): Promise<void> {
  const p = event.payload as Record<string, unknown>

  switch (event.event_type) {
    case 'PASSWORD_RESET_EMAIL': {
      const html = renderPasswordResetEmail({
        resetUrl: String(p['resetUrl']),
        expiresInMinutes: Number(p['expiresInMinutes'] ?? 15),
        ipAddress: String(p['ipAddress'] ?? 'unknown'),
      })
      await sendEmail({
        to: String(p['email']),
        subject: 'FNC ERP — Password Reset Request',
        html,
      })
      break
    }
    case 'PASSWORD_CHANGED_EMAIL': {
      const html = renderPasswordChangedEmail({
        changedAt: new Date(String(p['changedAt'])).toLocaleString('en-GB'),
        ipAddress: String(p['ipAddress'] ?? 'unknown'),
      })
      await sendEmail({
        to: String(p['email']),
        subject: 'FNC ERP — Your Password Was Changed',
        html,
      })
      break
    }
    case 'NEW_DEVICE_LOGIN': {
      const html = renderNewDeviceLoginEmail({
        deviceName: String(p['deviceName'] ?? 'Unknown'),
        platform: String(p['platform'] ?? 'web'),
        ipAddress: String(p['ipAddress'] ?? 'unknown'),
        loginAt: String(p['loginAt']),
      })
      await sendEmail({
        to: String(p['email']),
        subject: 'FNC ERP — New Device Login Detected',
        html,
      })
      break
    }
    case 'MFA_SETUP_EMAIL': {
      const html = renderMFASetupEmail({
        employeeName: String(p['employeeName'] ?? 'User'),
      })
      await sendEmail({
        to: String(p['email']),
        subject: 'FNC ERP — Two-Factor Authentication Enabled',
        html,
      })
      break
    }
    case 'FX_SYNC_FAILED_ALERT': {
      if (!(await isEmailEnabled('email.fx_sync_failed'))) break
      const emailHtml = `
        <div style="font-family:Arial;max-width:600px;margin:0 auto">
          <div style="background:#d97706;color:white;padding:16px 24px">
            <h1 style="margin:0;font-size:18px">&#9888; FX Rate Sync Failed</h1>
          </div>
          <div style="padding:24px;background:white">
            <p style="font-size:14px;color:#374151">
              The automated FX rate sync failed. Exchange rates may become stale.
            </p>
            <div style="background:#fef3c7;border:1px solid #fcd34d;
                        border-radius:6px;padding:12px 16px;margin:16px 0">
              <p style="font-size:13px;color:#92400e;font-weight:600;margin:0 0 8px">Errors:</p>
              <ul style="font-size:12px;color:#78350f;margin:0;padding-left:16px">
                ${(Array.isArray(p['errors']) ? (p['errors'] as string[]) : []).map((e) => `<li>${e}</li>`).join('')}
              </ul>
            </div>
            <p style="font-size:13px;color:#374151">
              Please update rates manually via
              <strong>Finance &#8594; FX Rates &#8594; Add Rate</strong>
              or trigger a manual sync.
            </p>
          </div>
        </div>
      `
      await sendEmail({
        to: String(p['email']),
        subject: 'FNC ERP — FX Rate Sync Failed',
        html: emailHtml,
      })
      break
    }
    case 'FX_RATE_STALE_ALERT': {
      const admins = await pool.query<{ id: string }>(
        `SELECT DISTINCT u.id
         FROM users u
         JOIN user_company_roles ucr ON ucr.user_id = u.id
         WHERE ucr.company_id = $1
           AND (ucr.role IN ('company_admin')
                OR (ucr.module = 'finance' AND ucr.role = 'module_admin'))
           AND u.is_active = true`,
        [p['companyId']],
      )
      for (const admin of admins.rows) {
        await pool.query(
          `INSERT INTO notifications
             (user_id, company_id, type, title, body, data)
           VALUES ($1,$2,'FX_RATE_STALE',$3,$4,$5::jsonb)`,
          [
            admin.id,
            p['companyId'],
            `FX rate ${String(p['status'])}: ${String(p['currencyPair'])}`,
            String(p['message']),
            JSON.stringify({ currencyPair: p['currencyPair'], ageHours: p['ageHours'] }),
          ],
        )
      }
      break
    }
    case 'FX_RATE_MOVEMENT_ALERT': {
      const admins = await pool.query<{ id: string; company_id: string }>(
        `SELECT DISTINCT u.id, ucr.company_id
         FROM users u
         JOIN user_company_roles ucr ON ucr.user_id = u.id
         WHERE ucr.module = 'finance'
           AND ucr.role IN ('module_admin','company_admin','system_admin')
           AND u.is_active = true`,
      )
      for (const admin of admins.rows) {
        await pool.query(
          `INSERT INTO notifications
             (user_id, company_id, type, title, body, data)
           VALUES ($1,$2,'FX_RATE_MOVEMENT',$3,$4,$5::jsonb)`,
          [
            admin.id,
            admin.company_id,
            `Large FX movement: ${String(p['pair'])}`,
            `${String(p['pair'])} moved ${String(p['changePct'])}% (${String(p['previousRate'])} &#8594; ${String(p['newRate'])})`,
            JSON.stringify(p),
          ],
        )
      }
      break
    }
    case 'MAINTENANCE_DUE_ALERT': {
      const p = event.payload as Record<string, unknown>
      const admins = await pool.query<{ id: string; email: string }>(
        `SELECT DISTINCT u.id, u.email
         FROM users u
         JOIN user_company_roles ucr ON ucr.user_id = u.id
         WHERE ucr.company_id = $1
           AND (ucr.role IN ('company_admin','system_admin')
                OR (ucr.module = 'rental' AND ucr.role = 'module_admin'))
           AND u.is_active = true`,
        [p['companyId']],
      )

      const urgencyLabel = p['urgency'] === 'overdue' ? '🔴 OVERDUE' : '🟡 Due Soon'
      const hoursRemaining = p['hoursRemaining'] != null ? Number(p['hoursRemaining']) : null
      const daysRemaining = p['daysRemaining'] != null ? Number(p['daysRemaining']) : null
      const detail =
        hoursRemaining !== null
          ? `${Math.abs(hoursRemaining).toFixed(1)} hours ${p['urgency'] === 'overdue' ? 'overdue' : 'remaining'}`
          : `${Math.abs(daysRemaining ?? 0)} days ${p['urgency'] === 'overdue' ? 'overdue' : 'remaining'}`

      for (const admin of admins.rows) {
        await pool
          .query(
            `INSERT INTO notifications
               (user_id, company_id, type, title, body, data, push_sent)
             VALUES ($1,$2,'MAINTENANCE_DUE',$3,$4,$5::jsonb,false)`,
            [
              admin.id,
              p['companyId'],
              `${urgencyLabel}: ${String(p['assetName'])} — ${String(p['scheduleName'])}`,
              `${String(p['assetNumber'])} — ${String(p['maintenanceType'])} — ${detail}`,
              JSON.stringify(p),
            ],
          )
          .catch((err: unknown) =>
            log.error(
              { err, adminId: admin.id },
              'failed to insert maintenance alert notification',
            ),
          )

        if (p['urgency'] === 'overdue' && (await isEmailEnabled('email.maintenance_overdue'))) {
          await sendEmail({
            to: admin.email,
            subject: `[OVERDUE] Maintenance required: ${String(p['assetName'])} — ${String(p['scheduleName'])}`,
            html: `
              <div style="font-family:Arial;max-width:600px;margin:0 auto">
                <div style="background:#dc2626;color:white;padding:16px 24px">
                  <h1 style="margin:0;font-size:18px">🔴 Maintenance Overdue</h1>
                </div>
                <div style="padding:24px">
                  <table style="width:100%;border-collapse:collapse">
                    <tr style="background:#f9fafb">
                      <td style="padding:8px 12px;font-size:12px;color:#6b7280;width:40%">Asset</td>
                      <td style="padding:8px 12px;font-size:13px;font-weight:600">${String(p['assetName'])}</td>
                    </tr>
                    <tr>
                      <td style="padding:8px 12px;font-size:12px;color:#6b7280">Asset number</td>
                      <td style="padding:8px 12px;font-size:13px">${String(p['assetNumber'])}</td>
                    </tr>
                    <tr style="background:#f9fafb">
                      <td style="padding:8px 12px;font-size:12px;color:#6b7280">Maintenance</td>
                      <td style="padding:8px 12px;font-size:13px">${String(p['scheduleName'])}</td>
                    </tr>
                    <tr>
                      <td style="padding:8px 12px;font-size:12px;color:#6b7280">Status</td>
                      <td style="padding:8px 12px;font-size:13px;color:#dc2626;font-weight:600">${detail}</td>
                    </tr>
                  </table>
                  <p style="font-size:13px;color:#374151;margin-top:16px">
                    Please schedule maintenance immediately to avoid equipment damage
                    and ensure rental contract compliance.
                  </p>
                </div>
              </div>
            `,
          }).catch((err: unknown) =>
            log.error({ err, adminEmail: admin.email }, 'failed to send maintenance overdue email'),
          )
        }
      }
      break
    }

    case 'ASSET_CONDITION_ALERT': {
      const p = event.payload as Record<string, unknown>
      const admins = await pool.query<{ id: string; email: string }>(
        `SELECT DISTINCT u.id, u.email
         FROM users u
         JOIN user_company_roles ucr ON ucr.user_id = u.id
         WHERE ucr.company_id = $1
           AND (ucr.role IN ('company_admin','system_admin')
                OR (ucr.module = 'rental' AND ucr.role = 'module_admin'))
           AND u.is_active = true`,
        [p['companyId']],
      )

      const conditionLabel = p['condition'] === 'critical' ? '🔴 CRITICAL' : '🟠 Poor'
      const assetResult = await pool.query<{ name: string; asset_number: string }>(
        `SELECT name, asset_number FROM equipment_assets WHERE id = $1`,
        [p['assetId']],
      )
      const asset = assetResult.rows[0]

      for (const admin of admins.rows) {
        await pool
          .query(
            `INSERT INTO notifications
               (user_id, company_id, type, title, body, data, push_sent)
             VALUES ($1,$2,'ASSET_CONDITION_ALERT',$3,$4,$5::jsonb,false)`,
            [
              admin.id,
              p['companyId'],
              `${conditionLabel}: ${asset?.name ?? String(p['assetId'])} condition report`,
              String(p['issues'] ?? 'No issue description provided'),
              JSON.stringify(p),
            ],
          )
          .catch((err: unknown) =>
            log.error({ err, adminId: admin.id }, 'failed to insert condition alert notification'),
          )
      }
      break
    }

    case 'USER_INVITATION_EMAIL': {
      // Two enqueue sites send this event with different payload shapes:
      // services/auth/routes/user-management.ts sends invitationUrl + invitedBy
      // (a user id needing a lookup); services/gateway's inviteUser mutation —
      // the one apps/web actually calls — sends inviteUrl + invitedByName
      // (already resolved). Accept both.
      const invitationUrl = String(p['invitationUrl'] ?? p['inviteUrl'] ?? '')
      let inviterName = p['invitedByName'] ? String(p['invitedByName']) : 'An administrator'
      if (!p['invitedByName'] && p['invitedBy']) {
        const inviterRes = await pool.query<{
          first_name: string | null
          last_name: string | null
          email: string
        }>(`SELECT first_name, last_name, email FROM users WHERE id=$1`, [String(p['invitedBy'])])
        const inviter = inviterRes.rows[0]
        if (inviter) {
          inviterName =
            inviter.first_name && inviter.last_name
              ? `${inviter.first_name} ${inviter.last_name}`
              : inviter.email
        }
      }
      const inviteHtml = `
        <div style="font-family:Arial;max-width:600px;margin:0 auto">
          <div style="background:#1e3a5f;color:white;padding:16px 24px">
            <h1 style="margin:0;font-size:18px">You've been invited to FNC ERP</h1>
          </div>
          <div style="padding:24px;background:white">
            <p style="font-size:14px;color:#374151">
              Hello,<br/><br/>
              <strong>${inviterName}</strong> has invited you
              to join <strong>${String(p['companyName'] ?? 'FNC ERP')}</strong>.
            </p>
            <p style="font-size:14px;color:#374151">
              Click the button below to accept your invitation and set up your account.
              This link expires in <strong>7 days</strong>.
            </p>
            <div style="text-align:center;margin:32px 0">
              <a href="${invitationUrl}"
                 style="background:#1e3a5f;color:white;padding:12px 28px;
                        border-radius:6px;text-decoration:none;font-size:14px;font-weight:600">
                Accept Invitation
              </a>
            </div>
            <p style="font-size:12px;color:#9ca3af">
              If you weren't expecting this invitation, you can safely ignore this email.
              The link will expire automatically.
            </p>
          </div>
        </div>
      `
      await sendEmail({
        to: String(p['email']),
        subject: `You've been invited to FNC ERP — ${String(p['companyName'] ?? '')}`,
        html: inviteHtml,
      })
      break
    }
    case 'MILESTONE_REACHED':
    case 'BACKUP_FAILED':
      log.info({ eventType: event.event_type }, 'in-app notification event — no email needed')
      break

    // ── PO workflow notifications ─────────────────────────────────────────────
    // Payload from notifyPositionHolders/notifyDeptHeadsAndAdmins: { userId, poId, type, title, body }
    // Payload from new direct inserts: { userId, companyId, poId, poNumber, title, body }
    // companyId absent in legacy payloads → look up from purchase_orders
    case 'PO_INVENTORY_CHECK_REQUIRED':
    case 'PO_STORE_PRICING_REQUIRED':
    case 'PO_MARKET_PRICING_REQUIRED':
    case 'PO_PRICE_VERIFICATION_REQUIRED':
    case 'PO_APPROVAL_REQUIRED':
    case 'PO_PRICING_REJECTED':
    case 'PO_SENT_TO_AUDIT':
    case 'PO_AUDIT_PASSED':
    case 'PO_AUDIT_FAILED':
    case 'PO_COMPLETED':
    case 'PO_CANCELLED':
    case 'PO_RECEIVER_ASSIGNED':
    case 'PO_GOODS_RECEIVED':
    case 'PO_EDIT_REQUEST_SUBMITTED':
    case 'PO_EDIT_REQUEST_APPROVED':
    // the Conversation tab's notices (migration 346/347), in-app only: { userId, companyId, poId, poNumber, type, title, body }
    case 'PO_CONVERSATION_MESSAGE':
    case 'PO_QUESTION_ASKED':
    case 'PO_QUESTION_ANSWERED':
    case 'PO_QUESTION_CLOSED':
    case 'PO_EDIT_REQUEST_REJECTED': {
      let companyId = p['companyId'] as string | undefined
      if (!companyId && p['poId']) {
        const coRes = await pool.query<{ company_id: string }>(
          `SELECT company_id FROM purchase_orders WHERE id=$1`,
          [String(p['poId'])],
        )
        companyId = coRes.rows[0]?.company_id
      }
      if (!companyId) {
        log.warn(
          { poId: p['poId'], eventType: event.event_type },
          'no company_id for PO notification — skipping',
        )
        break
      }
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          companyId,
          event.event_type,
          String(p['title'] ?? ''),
          String(p['body'] ?? ''),
          JSON.stringify({ poId: p['poId'], poNumber: p['poNumber'] }),
        ],
      )
      break
    }

    // ── Expense claim department review (migration 339, playbook #143) ─────────
    // Payload from the finance service: { userId, companyId, claimId, title, body }. In-app only. The assignee often cannot
    // open the full claim page (it needs finance.expenses.view, and /finance needs finance.accounts.view), so their notice
    // links to their own review screen (/expense-review/:id, no permission needed, like /my-advances); the
    // approver, told the review is done, links to the claim.
    case 'EXPENSE_DEPT_REVIEW_REQUIRED':
    case 'EXPENSE_DEPT_REVIEW_DECIDED': {
      const claimId = String(p['claimId'] ?? '')
      const companyId = typeof p['companyId'] === 'string' ? p['companyId'] : null
      if (!claimId || !companyId || !p['userId']) {
        log.warn(
          { eventType: event.event_type },
          'expense claim notification without a claim, company or user — skipping',
        )
        break
      }
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          companyId,
          event.event_type,
          String(p['title'] ?? ''),
          String(p['body'] ?? ''),
          JSON.stringify({
            claimId,
            link:
              event.event_type === 'EXPENSE_DEPT_REVIEW_REQUIRED'
                ? `/expense-review/${claimId}`
                : `/finance/expense-claims/${claimId}`,
          }),
        ],
      )
      break
    }

    // ── Requisition pricing-pipeline notifications ─────────────────────────────
    // Payload from notifyPositionHoldersForRequisitionGW/
    // notifyDeptHeadsAndAdminsForRequisitionGW: { userId, requisitionId, type, title, body }.
    // Unlike the PO cases above, these also email the recipient — the PO
    // equivalents never got that (see the comment at PO_INVENTORY_CHECK_REQUIRED
    // and friends: those are in-app only), but this is a brand-new
    // notification path with no established in-app-only precedent, so it
    // starts with both. REQ_DEPT_REVIEW_REQUIRED and REQ_DEPT_REVIEW_DECIDED (migration 339, "Assign to department") tell the
    // assigned employee to review, and the approver who assigned it that the review is done.
    // REQ_REVIEW_REQUIRED and REQ_REVIEW_APPROVAL_REQUIRED (migration 329) are the organizer review's
    // "waiting on you" notices: the organizer is asked to review what was bought, a PO Admin to approve what he changed.
    case 'REQ_INVENTORY_CHECK_REQUIRED':
    case 'REQ_STORE_PRICING_REQUIRED':
    case 'REQ_MARKET_PRICING_REQUIRED':
    case 'REQ_PRICE_VERIFICATION_REQUIRED':
    case 'REQ_STALE_STOCK_COST':
    case 'REQ_REVIEW_REQUIRED':
    case 'REQ_REVIEW_APPROVAL_REQUIRED':
    case 'REQ_REVIEW_STOCK_APPROVAL_REQUIRED':
    case 'REQ_DEPT_REVIEW_REQUIRED':
    case 'REQ_DEPT_REVIEW_DECIDED':
    case 'REQ_APPROVAL_REQUIRED': {
      const reqRes = await pool.query<{
        company_id: string
        requisition_number: string
        email: string | null
      }>(
        // A factory job (migration 352) is worked by people of ANOTHER company: their notice belongs to the company they
        // sign in to, which is the factory's when they have no role in the requester's.
        `SELECT CASE WHEN req.fulfilling_company_id IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM user_company_roles r1 WHERE r1.user_id=u.id AND r1.company_id=req.company_id AND r1.is_active=true)
                 AND EXISTS (SELECT 1 FROM user_company_roles r2 WHERE r2.user_id=u.id AND r2.company_id=req.fulfilling_company_id AND r2.is_active=true)
                THEN req.fulfilling_company_id ELSE req.company_id END AS company_id,
                req.requisition_number, u.email
         FROM requisitions req, users u
         WHERE req.id=$1 AND u.id=$2`,
        [String(p['requisitionId']), String(p['userId'])],
      )
      const row = reqRes.rows[0]
      if (!row) {
        log.warn(
          { requisitionId: p['requisitionId'], eventType: event.event_type },
          'requisition or user not found for notification — skipping',
        )
        break
      }
      const title = String(p['title'] ?? '')
      const body = String(p['body'] ?? '')
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          row.company_id,
          event.event_type,
          title,
          body,
          JSON.stringify({
            requisitionId: p['requisitionId'],
            requisitionNumber: row.requisition_number,
          }),
        ],
      )
      if (row.email && (await isEmailEnabled('email.requisition_pricing_stage'))) {
        const requisitionUrl = `${env.FRONTEND_URL}/procurement/requisitions/${String(p['requisitionId'])}`
        await sendEmail({
          to: row.email,
          subject: `FNC ERP — ${title}`,
          html: `
            <div style="font-family:Arial;max-width:600px;margin:0 auto">
              <div style="background:#4a7a9b;color:white;padding:16px 24px">
                <h1 style="margin:0;font-size:18px">${title}</h1>
              </div>
              <div style="padding:24px;background:white">
                <p style="font-size:14px;color:#374151">${body}</p>
                <p style="font-size:13px;color:#374151">
                  ${
                    event.event_type === 'REQ_STALE_STOCK_COST'
                      ? `Requisition <strong>${row.requisition_number}</strong> has a store price to double-check.`
                      : `Requisition <strong>${row.requisition_number}</strong> is waiting on you.`
                  }
                </p>
                <div style="text-align:center;margin:28px 0">
                  <a href="${requisitionUrl}"
                     style="background:#4a7a9b;color:white;padding:12px 28px;
                            border-radius:6px;text-decoration:none;font-size:14px;font-weight:600">
                    Open Requisition ${row.requisition_number}
                  </a>
                </div>
              </div>
            </div>
          `,
        })
      }
      break
    }

    // The outcome notices of the organizer review (migration 329). In-app only, like the PO notices above: the organizer is
    // told a PO Admin decided, the buyers are told the requisition was sent back to Items Bought and why. Payload from the
    // gateway's notifyUserForRequisitionGW: { userId, requisitionId, type, title, body }.
    // REQ_REVIEW_LINE_REMOVED (migration 330): the organizer removed a line the buyer had recorded a purchase on.
    // REQ_CONVERSATION_MESSAGE, REQ_QUESTION_ASKED, REQ_QUESTION_ANSWERED and REQ_QUESTION_CLOSED (migration 346/347, the Conversation
    // tab): in-app only, the same payload { userId, requisitionId, type, title, body }.
    // Factory job (migration 353, playbook #175): the factory is asked to decide, the requester is told the decision or that it is done.
    case 'REQ_FACTORY_JOB_APPROVAL_REQUIRED':
    case 'REQ_FACTORY_JOB_DECIDED':
    case 'REQ_FACTORY_JOB_DONE':
    case 'REQ_FACTORY_INVOICE_ISSUED':
    case 'REQ_FACTORY_INVOICE_ACCEPTED':
    case 'REQ_FACTORY_INVOICE_REJECTED':
    case 'REQ_CONVERSATION_MESSAGE':
    case 'REQ_QUESTION_ASKED':
    case 'REQ_QUESTION_ANSWERED':
    case 'REQ_QUESTION_CLOSED':
    case 'REQ_REVIEW_DECIDED':
    case 'REQ_REVIEW_LINE_REMOVED':
    case 'REQ_SENT_BACK_TO_BUYING': {
      const reqRes = await pool.query<{ company_id: string; requisition_number: string }>(
        // the company the recipient signs in to (see above: a factory job's notices go to the factory's people in their own company)
        `SELECT CASE WHEN req.fulfilling_company_id IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM user_company_roles r1 WHERE r1.user_id=u.id AND r1.company_id=req.company_id AND r1.is_active=true)
                 AND EXISTS (SELECT 1 FROM user_company_roles r2 WHERE r2.user_id=u.id AND r2.company_id=req.fulfilling_company_id AND r2.is_active=true)
                THEN req.fulfilling_company_id ELSE req.company_id END AS company_id, req.requisition_number
         FROM requisitions req, users u WHERE req.id=$1 AND u.id=$2`,
        [String(p['requisitionId']), String(p['userId'])],
      )
      const row = reqRes.rows[0]
      if (!row) {
        log.warn(
          { requisitionId: p['requisitionId'], eventType: event.event_type },
          'requisition not found for notification — skipping',
        )
        break
      }
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          row.company_id,
          event.event_type,
          String(p['title'] ?? ''),
          String(p['body'] ?? ''),
          JSON.stringify({
            requisitionId: p['requisitionId'],
            requisitionNumber: row.requisition_number,
          }),
        ],
      )
      break
    }

    case 'PO_APPROVED_NOTIFICATION': {

      const coRes = await pool.query<{ company_id: string; po_number: string }>(
        `SELECT company_id, po_number FROM purchase_orders WHERE id=$1`,
        [String(p['poId'])],
      )
      const { company_id, po_number } = coRes.rows[0] ?? {}
      if (!company_id) break
      const num = String(p['poNumber'] ?? po_number ?? '')
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,'PO_APPROVED',$3,$4,$5::jsonb,false)`,
        [
          String(p['userId']),
          company_id,
          `PO Approved: ${num}`,
          `Your purchase order ${num} has been approved`,
          JSON.stringify({ poId: p['poId'], poNumber: num }),
        ],
      )
      break
    }

    case 'PO_READY_FOR_PROCUREMENT': {
      const coRes = await pool.query<{ company_id: string; po_number: string }>(
        `SELECT company_id, po_number FROM purchase_orders WHERE id=$1`,
        [String(p['poId'])],
      )
      const { company_id, po_number } = coRes.rows[0] ?? {}
      if (!company_id) break
      const num = String(p['poNumber'] ?? po_number ?? '')
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,'PO_READY_FOR_PROCUREMENT',$3,$4,$5::jsonb,false)`,
        [
          String(p['userId']),
          company_id,
          `PO ready to purchase: ${num}`,
          `Purchase order ${num} has been approved and is ready to buy.`,
          JSON.stringify({ poId: p['poId'], poNumber: num }),
        ],
      )
      break
    }

    // Both recharge-request lifecycle notifications share one shape —
    // unlike the PO cases above, the resolver that enqueues these already
    // computed a real title/body and a trustworthy companyId (straight from
    // ctx.auth, not client input), so there's no need to re-derive anything
    // from the DB here. (There's no approval step, so submitted goes
    // straight to the fulfiller and there's no rejected case.)
    case 'RECHARGE_REQUEST_SUBMITTED':
    case 'RECHARGE_REQUEST_FULFILLED': {
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          String(p['companyId']),
          String(p['type']),
          String(p['title']),
          String(p['body']),
          JSON.stringify({ requestId: p['requestId'] }),
        ],
      )
      break
    }

    case 'PO_REJECTED_NOTIFICATION': {
      const coRes = await pool.query<{ company_id: string; po_number: string }>(
        `SELECT company_id, po_number FROM purchase_orders WHERE id=$1`,
        [String(p['poId'])],
      )
      const { company_id, po_number } = coRes.rows[0] ?? {}
      if (!company_id) break
      const num = String(po_number ?? '')
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,'PO_REJECTED',$3,$4,$5::jsonb,false)`,
        [
          String(p['userId']),
          company_id,
          `PO Rejected: ${num}`,
          `Your purchase order ${num} was rejected${p['reason'] ? ': ' + String(p['reason']) : ''}`,
          JSON.stringify({ poId: p['poId'], poNumber: num, reason: p['reason'] }),
        ],
      )
      break
    }

    // ── Project team notifications ─────────────────────────────────────────────
    // Payload from notifyProjectTeam: { userId, projectId, type, title, body } — no companyId
    case 'PROJECT_STARTED':
    case 'PROJECT_ON_HOLD':
    case 'PROJECT_RESUMED':
    case 'PROJECT_REJECTED_BACK':
    case 'PROJECT_CANCELLED':
    case 'PROJECT_APPROVED':
    case 'PROJECT_COMPLETED':
    case 'PROJECT_CANCELLED_AFTER_APPROVAL':
    case 'PROJECT_STAGE_COMPLETED': {
      const projRes = await pool.query<{ company_id: string }>(
        `SELECT company_id FROM projects WHERE id=$1`,
        [String(p['projectId'])],
      )
      const projCompanyId = projRes.rows[0]?.company_id
      if (!projCompanyId) {
        log.warn({ projectId: p['projectId'] }, 'project not found for notification — skipping')
        break
      }
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          projCompanyId,
          event.event_type,
          String(p['title'] ?? ''),
          String(p['body'] ?? ''),
          JSON.stringify({ projectId: p['projectId'] }),
        ],
      )
      break
    }

    // ── Project admin/member notifications (unified payload with companyId) ──────
    case 'PROJECT_SUBMITTED':
    case 'PROJECT_MEMBER_ADDED':
    case 'PROJECT_MEMBER_REMOVED':
    // ── Rental contract & invoice notifications ────────────────────────────────
    case 'RENTAL_CONTRACT_ACTIVATED':
    case 'RENTAL_CONTRACT_COMPLETED':
    case 'RENTAL_CONTRACT_CANCELLED':
    case 'RENTAL_INVOICE_ISSUED':
    case 'RENTAL_INVOICE_PAID':
    case 'MAINTENANCE_STARTED':
    case 'MAINTENANCE_COMPLETED':
    // ── HR notifications ──────────────────────────────────────────────────────
    case 'EMPLOYEE_TERMINATED':
    case 'LEAVE_REQUEST_SUBMITTED':
    case 'LEAVE_REQUEST_APPROVED':
    case 'LEAVE_REQUEST_REJECTED':
    // ── Finance notifications ─────────────────────────────────────────────────
    case 'VENDOR_INVOICE_CANCELLED':
    case 'VENDOR_PAYMENT_RECORDED':
    case 'PAYMENT_VOUCHER_APPROVED':
    case 'PAYMENT_VOUCHER_PAID':
    case 'JOURNAL_POSTED':
    case 'JOURNAL_AUDITED':
    case 'JOURNAL_CANCELLED': {
      // All these events carry userId + companyId + title + body + data in the payload
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          String(p['companyId']),
          event.event_type,
          String(p['title'] ?? ''),
          String(p['body'] ?? ''),
          JSON.stringify(p['data'] ?? {}),
        ],
      )
      break
    }

    // ── Vendor invoice notifications (legacy payloads — companyId absent) ──────
    case 'VENDOR_INVOICE_APPROVAL_REQUIRED':
    case 'VENDOR_INVOICE_APPROVED_NOTIFICATION':
    case 'VENDOR_INVOICE_REJECTED_NOTIFICATION': {
      const viRes = await pool.query<{ company_id: string; invoice_number: string }>(
        `SELECT company_id, invoice_number FROM vendor_invoices WHERE id=$1`,
        [String(p['invoiceId'])],
      )
      const { company_id, invoice_number } = viRes.rows[0] ?? {}
      if (!company_id) {
        log.warn({ invoiceId: p['invoiceId'] }, 'vendor invoice not found for notification')
        break
      }
      const num = String(p['invoiceNumber'] ?? invoice_number ?? '')
      const evTitle =
        event.event_type === 'VENDOR_INVOICE_APPROVAL_REQUIRED'
          ? `Invoice pending approval: ${num}`
          : event.event_type === 'VENDOR_INVOICE_APPROVED_NOTIFICATION'
            ? `Invoice approved: ${num}`
            : `Invoice rejected: ${num}`
      const evBody =
        event.event_type === 'VENDOR_INVOICE_APPROVAL_REQUIRED'
          ? `Vendor invoice ${num} has been submitted and requires your approval`
          : event.event_type === 'VENDOR_INVOICE_APPROVED_NOTIFICATION'
            ? `Vendor invoice ${num} has been approved`
            : `Vendor invoice ${num} was rejected${p['reason'] ? ': ' + String(p['reason']) : ''}`
      await pool.query(
        `INSERT INTO notifications (user_id, company_id, type, title, body, data, push_sent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,false)`,
        [
          String(p['userId']),
          company_id,
          event.event_type,
          evTitle,
          evBody,
          JSON.stringify({ invoiceId: p['invoiceId'], invoiceNumber: num }),
        ],
      )
      break
    }

    case 'CLIENT_DOCUMENT_EMAIL': {
      const html = renderClientDocumentEmail({
        recipientName: String(p['recipientName']),
        projectName: String(p['projectName']),
        projectCode: String(p['projectCode']),
        documentTitle: String(p['documentTitle']),
        category: String(p['category']),
        ...(p['documentNumber'] ? { documentNumber: String(p['documentNumber']) } : {}),
        ...(p['revision'] ? { revision: String(p['revision']) } : {}),
        ...(p['receivedFrom'] ? { receivedFrom: String(p['receivedFrom']) } : {}),
        uploadedBy: String(p['uploadedBy']),
        projectUrl: String(p['projectUrl']),
      })
      await sendEmail({
        to: String(p['to']),
        subject: `New Document: ${String(p['documentTitle'])}`,
        html,
      })
      break
    }
    case 'PROJECT_FILE_UPLOAD_EMAIL': {
      if (!(await isEmailEnabled('email.project_file_upload'))) break
      const html = renderProjectFileUploadEmail({
        recipientName: String(p['recipientName']),
        projectName: String(p['projectName']),
        projectCode: String(p['projectCode']),
        fileType: String(p['fileType']),
        fileLabel: String(p['fileLabel']),
        uploadedBy: String(p['uploadedBy']),
        projectUrl: String(p['projectUrl']),
      })
      await sendEmail({
        to: String(p['to']),
        subject: `New file uploaded: ${String(p['fileLabel'])}`,
        html,
      })
      break
    }
    // routingKey distinguishes two independently toggleable Settings ->
    // Notification Routing switches sharing one template — see
    // notifyProjectEventGW in services/gateway/src/lib/projectNotify.ts.
    case 'PROJECT_LIFECYCLE_EMAIL': {
      const routingKey = String(p['routingKey'] ?? 'email.project_lifecycle')
      if (!(await isEmailEnabled(routingKey))) break
      const html = renderProjectLifecycleEmail({
        recipientName: String(p['recipientName']),
        projectName: String(p['projectName']),
        projectCode: String(p['projectCode']),
        title: String(p['title']),
        body: String(p['body']),
        projectUrl: String(p['projectUrl']),
      })
      await sendEmail({
        to: String(p['to']),
        subject: String(p['title']),
        html,
      })
      break
    }
    case 'ENGINEERING_REVISION_EMAIL': {
      const html = renderEngineeringRevisionEmail({
        recipientName: String(p['recipientName']),
        projectName: String(p['projectName']),
        projectCode: String(p['projectCode']),
        revisionCode: String(p['revisionCode']),
        ...(p['notes'] ? { notes: String(p['notes']) } : {}),
        itemCount: Number(p['itemCount'] ?? 0),
        issuedBy: String(p['issuedBy']),
        projectUrl: String(p['projectUrl']),
      })
      await sendEmail({
        to: String(p['to']),
        subject: `Scope Revision ${String(p['revisionCode'])} Issued — ${String(p['projectCode'])}`,
        html,
      })
      break
    }

    default:
      log.warn({ eventType: event.event_type }, 'unknown notification event')
  }
}

// ── Worker self-dispatch ──────────────────────────────────────
async function deliverToWorker(event: OutboxRow): Promise<void> {
  switch (event.event_type) {
    case 'FX_SYNC_REQUESTED': {
      const p = event.payload as { triggeredBy?: string; syncType?: 'manual' | 'scheduled' }
      // Dynamic import avoids loading fx-sync cron registrations during tests
      const { syncFXRates } = await import('./fx-sync.js')
      await syncFXRates(p.syncType ?? 'manual', p.triggeredBy)
      break
    }
    default:
      throw new Error(`Unknown worker event: ${event.event_type}`)
  }
}

// ── Data fetchers ─────────────────────────────────────────────
async function fetchPayslipData(payrollLineId: string): Promise<PayslipData> {
  const row = await pool.query<Record<string, unknown>>(
    `SELECT
       ps.payroll_run_id, ps.employee_id, ps.company_id,
       ps.base_salary, ps.housing_allowance, ps.transport_allowance,
       ps.other_allowances, ps.overtime_hours, ps.overtime_pay,
       ps.gross_salary, ps.income_tax, ps.social_security,
       ps.net_salary, ps.currency_code, ps.leave_days,
       e.first_name || ' ' || e.last_name AS employee_name,
       e.employee_number, e.email AS employee_email, e.bank_account_encrypted,
       d.name AS department_name,
       e.job_title,
       pr.period_name, pr.start_date, pr.end_date,
       c.name AS company_name, c.legal_name, c.city, c.country
     FROM payslips ps
     JOIN employees e ON e.id = ps.employee_id
     LEFT JOIN departments d ON d.id = e.department_id
     JOIN payroll_runs pr ON pr.id = ps.payroll_run_id
     JOIN companies c ON c.id = ps.company_id
     WHERE ps.id = $1`,
    [payrollLineId],
  )

  const r = row.rows[0]
  if (!r) throw new Error(`Payslip not found: ${payrollLineId}`)

  const currency = String(r['currency_code'])
  const basePay = parseFloat(String(r['base_salary']))
  const housingAllowance = parseFloat(String(r['housing_allowance'] ?? '0'))
  const transportAllowance = parseFloat(String(r['transport_allowance'] ?? '0'))
  const overtimePay = parseFloat(String(r['overtime_pay'] ?? '0'))
  const grossPay = parseFloat(String(r['gross_salary']))
  const incomeTax = parseFloat(String(r['income_tax'] ?? '0'))
  const socialSecurity = parseFloat(String(r['social_security'] ?? '0'))
  const netPay = parseFloat(String(r['net_salary']))
  const leaveDays = parseFloat(String(r['leave_days'] ?? '0'))
  const overtimeHours = parseFloat(String(r['overtime_hours'] ?? '0'))

  const workingDays = 22
  const daysPresent = workingDays - Math.round(leaveDays)

  return {
    company: {
      name: String(r['company_name']),
      legalName: String(r['legal_name'] ?? r['company_name']),
      city: String(r['city'] ?? ''),
      country: String(r['country'] ?? 'Iraq'),
    },
    employee: {
      name: String(r['employee_name']),
      employeeNumber: String(r['employee_number']),
      jobTitle: String(r['job_title'] ?? ''),
      department: String(r['department_name'] ?? ''),
      ...(r['employee_email'] ? { email: String(r['employee_email']) } : {}),
      ...(r['bank_account_encrypted'] ? { bankAccount: String(r['bank_account_encrypted']) } : {}),
    },
    payrollRun: {
      name: String(r['period_name']),
      periodStart: String(r['start_date']),
      periodEnd: String(r['end_date']),
    },
    earnings: {
      basePay,
      allowances: [
        ...(housingAllowance > 0 ? [{ name: 'Housing allowance', amount: housingAllowance }] : []),
        ...(transportAllowance > 0
          ? [{ name: 'Transport allowance', amount: transportAllowance }]
          : []),
      ],
      overtimePay,
      grossPay,
      currency,
    },
    deductions: {
      incomeTax,
      socialSecurity,
      others: [],
      totalDeductions: incomeTax + socialSecurity,
    },
    net: {
      netPay,
      currency,
      netPayIQD: currency === 'IQD' ? netPay : 0,
      fxRate: 1,
    },
    daysAttendance: {
      workingDays,
      daysPresent,
      daysAbsent: workingDays - daysPresent,
      overtimeHours,
    },
  } as PayslipData
}

async function fetchInvoiceData(invoiceId: string, companyId: string): Promise<InvoiceData> {
  const invRow = await pool.query<Record<string, unknown>>(
    `SELECT pi.*,
            pc.contract_number, pc.payment_terms_days, pc.client_name,
            p.code AS project_code, p.name AS project_name,
            c.name AS company_name, c.legal_name, c.city, c.country
     FROM project_invoices pi
     JOIN project_contracts pc ON pc.id = pi.contract_id
     JOIN projects p ON p.id = pi.project_id
     JOIN companies c ON c.id = pi.company_id
     WHERE pi.id = $1 AND pi.company_id = $2`,
    [invoiceId, companyId],
  )
  const inv = invRow.rows[0]
  if (!inv) throw new Error(`Invoice not found: ${invoiceId}`)

  const linesRows = await pool.query<Record<string, unknown>>(
    `SELECT * FROM project_invoice_lines WHERE invoice_id = $1 ORDER BY line_number`,
    [invoiceId],
  )

  const lines = linesRows.rows.map((l) => ({
    lineNumber: Number(l['line_number']),
    description: String(l['description']),
    qty: parseFloat(String(l['qty'])),
    unitCost: parseFloat(String(l['unit_cost'])),
    subtotal: parseFloat(String(l['subtotal'])),
    marginPct: parseFloat(String(l['margin_pct'] ?? '0')),
    marginAmount: parseFloat(String(l['margin_amount'] ?? '0')),
    lineTotal: parseFloat(String(l['line_total'])),
    currency: String(l['currency_code']),
    ...(l['mo_components']
      ? {
          components: JSON.parse(
            String(l['mo_components']),
          ) as InvoiceData['lines'][0]['components'],
        }
      : {}),
  }))

  const retentionPct = parseFloat(String(inv['retention_pct'] ?? '0'))

  return {
    company: {
      name: String(inv['company_name']),
      legalName: String(inv['legal_name'] ?? inv['company_name']),
      city: String(inv['city'] ?? ''),
      country: String(inv['country'] ?? 'Iraq'),
    },
    client: {
      name: String(inv['client_name'] ?? 'Client'),
    },
    invoice: {
      number: String(inv['invoice_number']),
      date: String(inv['invoice_date']),
      dueDate: String(inv['due_date']),
      status: String(inv['status']),
      billingMethod: String(inv['billing_method']),
      projectCode: String(inv['project_code']),
      projectName: String(inv['project_name']),
      contractNumber: String(inv['contract_number']),
    },
    lines,
    totals: {
      subtotal: parseFloat(String(inv['subtotal'])),
      marginTotal: parseFloat(String(inv['margin_total'] ?? '0')),
      grossTotal: parseFloat(String(inv['gross_total'])),
      retentionAmount: parseFloat(String(inv['retention_amount'] ?? '0')),
      retentionPct,
      netPayable: parseFloat(String(inv['net_payable'])),
      currency: String(inv['currency_code']),
    },
    paymentTerms: Number(inv['payment_terms_days'] ?? 30),
    ...(inv['notes'] ? { notes: String(inv['notes']) } : {}),
  } as InvoiceData
}

async function fetchPOData(poId: string, companyId: string): Promise<POData> {
  const poRow = await pool.query<Record<string, unknown>>(
    `SELECT po.*,
            v.name AS vendor_name, v.legal_name AS vendor_legal_name,
            v.address AS vendor_address, v.contact_email AS vendor_email,
            u.first_name || ' ' || u.last_name AS approver_name,
            c.name AS company_name, c.legal_name, c.city, c.country
     FROM purchase_orders po
     JOIN vendors v ON v.id = po.vendor_id
     LEFT JOIN LATERAL (
       SELECT actor_id FROM po_approval_log
       WHERE po_id = po.id AND action = 'approve'
       ORDER BY created_at DESC LIMIT 1
     ) pal ON true
     LEFT JOIN users u ON u.id = pal.actor_id
     JOIN companies c ON c.id = po.company_id
     WHERE po.id = $1 AND po.company_id = $2`,
    [poId, companyId],
  )
  const po = poRow.rows[0]
  if (!po) throw new Error(`Purchase order not found: ${poId}`)

  const linesRows = await pool.query<Record<string, unknown>>(
    `SELECT * FROM po_lines WHERE po_id = $1 ORDER BY line_number`,
    [poId],
  )

  const lines: POData['lines'] = linesRows.rows.map((l) => ({
    lineNumber: Number(l['line_number']),
    description: String(l['description']),
    qty: parseFloat(String(l['qty_ordered'])),
    uom: String(l['uom'] ?? 'unit'),
    unitPrice: parseFloat(String(l['unit_price'])),
    totalPrice: parseFloat(String(l['qty_ordered'])) * parseFloat(String(l['unit_price'])),
    currency: String(l['currency_code']),
  }))

  const subtotal = lines.reduce((s: number, l: POData['lines'][0]) => s + l.totalPrice, 0)
  const currency = String(po['currency_code'])

  return {
    company: {
      name: String(po['company_name']),
      legalName: String(po['legal_name'] ?? po['company_name']),
      city: String(po['city'] ?? ''),
      country: String(po['country'] ?? 'Iraq'),
    },
    vendor: {
      name: String(po['vendor_name']),
      ...(po['vendor_legal_name'] ? { legalName: String(po['vendor_legal_name']) } : {}),
      ...(po['vendor_address'] ? { address: String(po['vendor_address']) } : {}),
      ...(po['vendor_email'] ? { email: String(po['vendor_email']) } : {}),
    },
    po: {
      number: String(po['po_number']),
      date: String(po['created_at']).slice(0, 10),
      ...(po['expected_delivery_date']
        ? { expectedDeliveryDate: String(po['expected_delivery_date']) }
        : {}),
      status: String(po['status']),
      currency,
      ...(po['notes'] ? { notes: String(po['notes']) } : {}),
    },
    lines,
    totals: {
      subtotal,
      taxAmount: 0,
      total: subtotal,
      currency,
    },
    ...(po['approver_name'] ? { approvedBy: String(po['approver_name']) } : {}),
    ...(po['approved_at'] ? { approvedAt: String(po['approved_at']).slice(0, 10) } : {}),
  } as POData
}
