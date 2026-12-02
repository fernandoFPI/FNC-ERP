import { useTranslation } from 'react-i18next'
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { Drawer } from '../ui/Drawer'
import { NotificationItem } from '../ui/NotificationItem'
import { ActionButton } from '../ui/ActionButton'
import { useTheme } from '../../theme/ThemeContext'
import { useNotificationStore, type AppNotification } from '../../store/notificationStore'
import { api } from '../../lib/axios'

function mapRow(row: Record<string, unknown>): AppNotification {
  return {
    id: String(row.id),
    type: String(row.type ?? ''),
    title: String(row.title ?? ''),
    body: row.body ? String(row.body) : undefined,
    isRead: Boolean(row.is_read),
    createdAt: String(row.created_at ?? ''),
    data: row.data as Record<string, unknown> | undefined,
  }
}

interface NotificationsDrawerProps {
  open: boolean
  onClose: () => void
}

const PAGE_SIZE = 20

// Pick the first present value for a concept that different backend
// producers happen to store under different key casings (poId vs po_id,
// invoiceId vs invoice_id, etc.) rather than one consistent name.
function pick(d: Record<string, unknown> | undefined, ...keys: string[]): string | null {
  if (!d) return null
  for (const k of keys) {
    if (d[k] != null && d[k] !== '') return String(d[k])
  }
  return null
}

function notificationPath(n: AppNotification): string {
  const d = n.data
  const link = pick(d, 'link')
  const projectId = pick(d, 'project_id', 'projectId')
  const poId = pick(d, 'po_id', 'poId')
  const invoiceId = pick(d, 'invoice_id', 'invoiceId')
  const contractId = pick(d, 'contract_id', 'contractId')

  // Explicit deep-link from backend always wins
  if (link) return link

  // Every requisition notice (inventory check, pricing, review, department review, ...): the worker stores
  // { requisitionId, requisitionNumber } for all of them (see outbox-processor.ts's "Requisition pricing-pipeline
  // notifications" block), so they all open the requisition. They used to fall through to the dashboard.
  if (n.type.startsWith('REQ_')) {
    const requisitionId = pick(d, 'requisitionId', 'requisition_id')
    return requisitionId
      ? `/procurement/requisitions/${requisitionId}`
      : '/procurement/queue?filter=approval'
  }

  switch (n.type) {
    // Purchase orders — every PO workflow event (see outbox-processor.ts's
    // "PO workflow notifications" block) stores { poId, poNumber } in data.
    case 'PO_APPROVAL_REQUIRED':
    case 'po_approval_required':
    case 'PO_INVENTORY_CHECK_REQUIRED':
    case 'PO_STORE_PRICING_REQUIRED':
    case 'PO_MARKET_PRICING_REQUIRED':
    case 'PO_PRICE_VERIFICATION_REQUIRED':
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
    case 'PO_EDIT_REQUEST_REJECTED':
    case 'PO_APPROVED':
    case 'PO_READY_FOR_PROCUREMENT':
      return poId
        ? `/procurement/purchase-orders/${poId}`
        : '/procurement/queue?filter=approval'
    case 'OT_APPROVAL_REQUIRED':
      return '/hr/overtime'
    case 'LEAVE_APPROVAL_REQUIRED':
      return '/hr/leave'
    case 'PAYSLIP_READY':
    case 'payslip_ready':
      return '/payroll/payslips'
    case 'payroll_reminder':
    case 'PAYROLL_REMINDER':
      return '/payroll/runs'
    case 'new_document':
    case 'document_uploaded':
    case 'client_document_uploaded':
    case 'engineering_doc_uploaded':
    case 'rfq_document_uploaded':
    case 'rfq_tender_uploaded':
      return projectId ? `/projects/${projectId}` : '/projects'
    case 'manufacturing_request':
    case 'manufacturing_request_approved':
    case 'manufacturing_request_rejected':
      return '/manufacturing/requests'
    // A milestone has no page of its own — it's managed on its contract.
    case 'MILESTONE_REACHED':
      return contractId ? `/projects/contracts/${contractId}` : '/projects/contracts'
    // Vendor invoice lifecycle (approval, approved/rejected, cancelled) and
    // payments recorded against one — all land on the invoice itself.
    case 'VENDOR_INVOICE_APPROVAL_REQUIRED':
    case 'VENDOR_INVOICE_APPROVED_NOTIFICATION':
    case 'VENDOR_INVOICE_REJECTED_NOTIFICATION':
    case 'VENDOR_INVOICE_CANCELLED':
    case 'VENDOR_PAYMENT_RECORDED':
      return invoiceId ? `/finance/ap/${invoiceId}` : '/finance/ap'
    default:
      return projectId ? `/projects/${projectId}` : '/dashboard'
  }
}

function SectionDivider({ label, count }: { label: string; count?: number }) {
  const { theme } = useTheme()
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '14px 20px 6px',
      }}
    >
      <span
        style={{
          fontSize: '11px',
          fontWeight: 700,
          color: theme.textSecondary,
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        {label}
      </span>
      {count !== undefined && (
        <span
          style={{
            fontSize: '11px',
            fontWeight: 600,
            color: theme.textSecondary,
            background: theme.bgCanvas,
            border: `1px solid ${theme.border}`,
            borderRadius: '10px',
            padding: '0 6px',
            lineHeight: '18px',
            flexShrink: 0,
          }}
        >
          {count}
        </span>
      )}
      <div style={{ flex: 1, height: '1px', background: theme.border }} />
    </div>
  )
}

export function NotificationsDrawer({ open, onClose }: NotificationsDrawerProps) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const { notifications, unreadCount, markAsRead, markAllAsRead, appendNotifications } =
    useNotificationStore()
  const loadedRef = useRef(false)
  const pageRef = useRef(1)

  useEffect(() => {
    if (!open || loadedRef.current) return
    loadedRef.current = true
    api
      .get<Record<string, unknown>[]>('/notifications?page=1&limit=20')
      .then((r) => {
        if (Array.isArray(r.data))
          useNotificationStore.getState().setNotifications(r.data.map(mapRow))
      })
      .catch(() => {
        /* no-op if backend not available */
      })
  }, [open])

  async function handleMarkAllAsRead() {
    markAllAsRead()
    await api.post('/notifications/read-all').catch(() => undefined)
  }

  async function handleRead(id: string) {
    markAsRead(id)
    await api.patch(`/notifications/${id}/read`).catch(() => undefined)
  }

  async function loadMore() {
    pageRef.current++
    api
      .get<Record<string, unknown>[]>(`/notifications?page=${pageRef.current}&limit=${PAGE_SIZE}`)
      .then((r) => {
        if (Array.isArray(r.data)) appendNotifications(r.data.map(mapRow))
      })
      .catch(() => {
        /* no-op */
      })
  }

  function handleNavigate(n: AppNotification) {
    onClose()
    navigate(notificationPath(n))
  }

  const unread = notifications.filter((n) => !n.isRead)
  const read = notifications.filter((n) => n.isRead)

  return (
    <Drawer open={open} onClose={onClose} title={t('shell.notifDrawer.notifications')} width="380px" noPadding>
      {/* Sub-header: unread count + mark all */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 20px',
          borderBottom: `1px solid ${theme.border}`,
          flexShrink: 0,
          minHeight: '44px',
        }}
      >
        {unreadCount > 0 ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div
                style={{
                  width: '7px',
                  height: '7px',
                  borderRadius: '50%',
                  background: theme.accent,
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: '12px', color: theme.textSecondary, fontWeight: 500 }}>
                {t('shell.notifDrawer.unread', { count: unreadCount })}
              </span>
            </div>
            <ActionButton
              variant="soft"
              size="sm"
              onClick={() => {
                void handleMarkAllAsRead()
              }}
            >
              {t('shell.notifDrawer.markAllAsRead')}
            </ActionButton>
          </>
        ) : (
          <span style={{ fontSize: '12px', color: theme.textSecondary }}>
            {t('shell.notifDrawer.youReAllCaughtUp')}
          </span>
        )}
      </div>

      {/* Notification list */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {notifications.length === 0 ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '64px 24px',
              gap: '14px',
            }}
          >
            <div
              style={{
                width: '52px',
                height: '52px',
                borderRadius: '16px',
                background: theme.bgCanvas,
                border: `1px solid ${theme.border}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: theme.textSecondary,
              }}
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div
                style={{
                  fontSize: '14px',
                  fontWeight: 600,
                  color: theme.textPrimary,
                  marginBottom: '4px',
                }}
              >
                {t('shell.notifDrawer.noNotifications')}
              </div>
              <div style={{ fontSize: '12px', color: theme.textSecondary }}>
                {t('shell.notifDrawer.youReAllCaughtUpCheck')}
              </div>
            </div>
          </div>
        ) : (
          <>
            {unread.length > 0 && (
              <>
                <SectionDivider label={t('shell.notifDrawer.unreadSection')} count={unread.length} />
                {unread.map((n) => (
                  <NotificationItem
                    key={n.id}
                    notification={n}
                    onRead={(...args: Parameters<typeof handleRead>) => void handleRead(...args)}
                    onNavigate={handleNavigate}
                  />
                ))}
              </>
            )}
            {read.length > 0 && (
              <>
                <SectionDivider label={t('shell.notifDrawer.earlier')} />
                {read.map((n) => (
                  <NotificationItem
                    key={n.id}
                    notification={n}
                    onRead={(...args: Parameters<typeof handleRead>) => void handleRead(...args)}
                    onNavigate={handleNavigate}
                  />
                ))}
              </>
            )}
          </>
        )}
      </div>

      {/* Load more */}
      {notifications.length >= PAGE_SIZE && (
        <div
          style={{
            padding: '10px 20px',
            borderTop: `1px solid ${theme.border}`,
            flexShrink: 0,
          }}
        >
          <ActionButton
            variant="outline"
            size="sm"
            fullWidth
            onClick={() => {
              void loadMore()
            }}
          >
            {t('shell.notifDrawer.loadMore')}
          </ActionButton>
        </div>
      )}
    </Drawer>
  )
}
