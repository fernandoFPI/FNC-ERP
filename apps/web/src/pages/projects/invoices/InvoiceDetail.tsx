import i18n, { enumLabel, tlh } from '../../../i18n'
import { useTranslation } from 'react-i18next'
import { Fragment, useState, useRef, useEffect, useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useMutation } from '@apollo/client'
import {
  PROJECT_INVOICE_QUERY,
  VOID_PROJECT_INVOICE,
  UPDATE_PROJECT_INVOICE,
} from '../../../graphql/projects'
import {
  BANK_ACCOUNTS_QUERY,
  SET_INVOICE_BANK_ACCOUNT,
  SET_INVOICE_PAYMENT_TYPE,
} from '../../../graphql/admin'
import { useTheme } from '../../../theme/ThemeContext'
import { apiErrMsg } from '../../../lib/apiError'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import {
  InvoiceHeaderFields,
  EMPTY_INVOICE_HEADER,
  changedInvoiceHeader,
  toInvoiceHeaderValues,
  type InvoiceHeaderValues,
} from '../../../components/projects/InvoiceHeaderFields'
import { Badge } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { TabBar } from '../../../components/ui/TabBar'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { AmountDisplay } from '../../../components/ui/AmountDisplay'
import { ActivityLog } from '../../../components/ui/ActivityLog'
import { ExpenseLineFlag } from '../../../components/finance/ExpenseLineFlag'
import { InvoiceHeaderReview } from '../../../components/projects/InvoiceHeaderReview'
import { InvoiceAttachmentPanel } from '../../../components/projects/InvoiceAttachmentPanel'
import { usePrintAttachmentPages } from '../../../hooks/usePrintAttachmentPages'
import { lineFlagState } from '../../../lib/expenseClaimFlags'
import { usePermission } from '../../../hooks/usePermission'
import { useToastStore } from '../../../store/toastStore'
import { InvoicePaymentForm } from './InvoicePaymentForm'
import { formatCurrency } from '../../../lib/format'
import { api } from '../../../lib/axios'
import {
  buildInvoiceHTML,
  type BankAccount as InvoiceBankAccount,
  type InvoiceLine,
} from '../../../lib/invoiceHtml'
import QRCode from 'qrcode'
import { SearchableSelect } from '../../../components/ui/SearchableSelect'
import type { Column } from '../../../components/ui/Table'
import { Table } from '../../../components/ui/Table'
import { LineItemEditor, type LineItemField } from '../../../components/ui/LineItemEditor'
import { UnitSelect } from '../../../components/ui/UnitSelect'
import { DEFAULT_INVOICE_UNIT, cleanInvoiceUnit, invoiceUnitText } from '../../../lib/invoiceUnits'
import {
  formatRetentionPct,
  parseRetentionText,
  retentionTextFromFraction,
} from '../../../lib/invoiceRetention'
import type { BankAccountsQuery, BankAccountsQueryVariables, ProjectInvoiceQuery, ProjectInvoiceQueryVariables, SetInvoiceBankAccountMutation, SetInvoiceBankAccountMutationVariables, SetInvoicePaymentTypeMutation, SetInvoicePaymentTypeMutationVariables, UpdateProjectInvoiceMutation, UpdateProjectInvoiceMutationVariables, VoidProjectInvoiceMutation, VoidProjectInvoiceMutationVariables } from '../../../graphql/generated'

type BankAccount = InvoiceBankAccount

const TABS = [
  { key: 'lines', get label() { return i18n.t('proj.invDetail.lines', { defaultValue: "Lines" }) } },
  { key: 'payments', get label() { return i18n.t('proj.invDetail.payments', { defaultValue: "Payments" }) } },
  { key: 'pdf', label: 'PDF' },
  { key: 'activity', get label() { return i18n.t('proj.invDetail.activity', { defaultValue: "Activity" }) } },
]

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  draft: 'neutral',
  issued: 'warning',
  sent: 'warning',
  paid: 'success',
  void: 'danger',
  cancelled: 'danger',
}

// The review flag fields of an invoice line (GraphQL, camelCase) in the shape the shared flag helpers
// (written for expense claims) read.
const flagFields = (l: {
  flagReason?: string | null
  flagAddressedAt?: string | null
  flagResolvedAt?: string | null
}) => ({
  flag_reason: l.flagReason,
  flag_addressed_at: l.flagAddressedAt,
  flag_resolved_at: l.flagResolvedAt,
})

interface Payment {
  id: string
  paymentDate: string
  amount: number
  paymentReference?: string | null
  paymentMethod?: string | null
}

export default function InvoiceDetail() {
  const { t } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  const [tab, setTab] = useState('lines')
  const [showVoid, setShowVoid] = useState(false)
  const [paymentFormOpen, setPaymentFormOpen] = useState(false)
  const [transitioning, setTransitioning] = useState(false)
  // Reject mode: Reject opens a panel above the lines and adds a tick box to every row, as on a
  // requisition or an expense claim. flaggedLines is line id -> that line's own reason.
  const [showReject, setShowReject] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [flaggedLines, setFlaggedLines] = useState<Record<string, string>>({})
  // The same for the printed header's fields (migration 314): field key -> that field's own reason.
  const [flaggedHeader, setFlaggedHeader] = useState<Record<string, string>>({})
  const [resolvingHeaderField, setResolvingHeaderField] = useState<string | null>(null)
  const [resolvingLineId, setResolvingLineId] = useState<string | null>(null)
  // Same gate as Approve on the server (projects.invoices.edit); the page only hides what it would refuse.
  const canReview = usePermission().can('projects.invoices.edit', 'edit')
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [editMode, setEditMode] = useState(false)
  const [editLines, setEditLines] = useState<
    { _key: string; id: string; description: string; qty: string; uom: string; unitCost: string }[]
  >([])
  const [editDate, setEditDate] = useState('')
  const [editDueDate, setEditDueDate] = useState('')
  const [editCurrency, setEditCurrency] = useState('')
  // The retention as a percentage the person types; sent only when it changed (playbook #195).
  const [editRetention, setEditRetention] = useState('0')
  const [initialRetention, setInitialRetention] = useState('0')
  // The header block printed at the top (client contract no., addresses, delivery, period).
  const [editHeader, setEditHeader] = useState<InvoiceHeaderValues>(EMPTY_INVOICE_HEADER)
  const [initialHeader, setInitialHeader] = useState<InvoiceHeaderValues>(EMPTY_INVOICE_HEADER)

  const { data, loading, refetch } = useQuery<ProjectInvoiceQuery, ProjectInvoiceQueryVariables>(PROJECT_INVOICE_QUERY, {
    variables: { id: id ?? '' },
    skip: !id,
    fetchPolicy: 'cache-and-network',
  })
  const { data: bankData } = useQuery<BankAccountsQuery, BankAccountsQueryVariables>(BANK_ACCOUNTS_QUERY, { fetchPolicy: 'cache-and-network' })
  const [setBankAccount, { loading: settingBank }] = useMutation<SetInvoiceBankAccountMutation, SetInvoiceBankAccountMutationVariables>(SET_INVOICE_BANK_ACCOUNT)
  const [setPaymentType, { loading: settingPaymentType }] = useMutation<SetInvoicePaymentTypeMutation, SetInvoicePaymentTypeMutationVariables>(SET_INVOICE_PAYMENT_TYPE)
  const [voidInvoice, { loading: voiding }] = useMutation<VoidProjectInvoiceMutation, VoidProjectInvoiceMutationVariables>(VOID_PROJECT_INVOICE)
  const [updateInvoice, { loading: saving }] = useMutation<UpdateProjectInvoiceMutation, UpdateProjectInvoiceMutationVariables>(UPDATE_PROJECT_INVOICE)

  const inv = data?.projectInvoice
  const bankAccounts: BankAccount[] =
    bankData?.bankAccounts.filter((a: BankAccount) => a.isActive) ?? []
  const selectedBank = bankAccounts.find((a) => a.id === inv?.bankAccountId) ?? null
  // A wire-transfer invoice prints its banking information from the account chosen on the invoice. With none (or one that
  // has been deactivated) the block silently disappears from the preview and the print, so the page says so and holds the
  // invoice back; the server refuses too (BANK_ACCOUNT_REQUIRED). Keyed on the invoice's own bankAccountId, not on the
  // list of accounts: someone without finance.ar.view cannot load that list although the invoice does have its account,
  // and must not be told it has none.
  const bankProblem: 'none' | 'inactive' | null =
    !inv || inv.paymentType === 'cash'
      ? null
      : !inv.bankAccountId
        ? 'none'
        : bankData && !selectedBank
          ? 'inactive'
          : null
  const bankHint = bankProblem ? t('proj.invDetail.chooseBankFirst') : undefined

  useEffect(() => {
    if (tab !== 'pdf' || !inv?.verificationToken || qrDataUrl) return
    const baseUrl =
      import.meta.env.VITE_APP_BASE_URL ?? window.location.origin
    const url = `${baseUrl}/verify/${inv.verificationToken}`
    void QRCode.toDataURL(url, {
      width: 120,
      margin: 1,
      color: { dark: '#1a3c5e', light: '#ffffff' },
    }).then(setQrDataUrl)
  }, [tab, inv?.verificationToken])

  // The picture or PDF printed after the invoice. Its pages are built only while the PDF tab is open. Printing is held
  // back while they load or when they could not be made: an invoice that silently prints WITHOUT the attachment someone
  // attached would look finished and be wrong.
  const printAttachment = inv?.printAttachment ?? null
  const { state: attachmentState, retry: retryAttachment } = usePrintAttachmentPages(
    printAttachment,
    tab === 'pdf',
  )
  const attachmentPages = attachmentState.status === 'ready' ? attachmentState.pages : null
  const attachmentHoldsPrint =
    attachmentState.status === 'loading' || attachmentState.status === 'failed'
  const invoiceHtml = useMemo(
    () =>
      inv
        ? buildInvoiceHTML(
            inv,
            selectedBank,
            inv.paymentType,
            inv.companyStampImage,
            qrDataUrl,
            attachmentPages,
          )
        : '',
    [inv, selectedBank, qrDataUrl, attachmentPages],
  )

  async function handleSetBank(bankAccountId: string | null) {
    try {
      await setBankAccount({ variables: { invoiceId: id ?? '', bankAccountId } })
      addToast({
        type: 'success',
        message: bankAccountId ? t('proj.invDetail.bankAccountSet') : t('proj.invDetail.bankAccountRemoved'),
      })
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: (e as Error).message })
    }
  }

  async function handleSetPaymentType(pt: string) {
    try {
      await setPaymentType({ variables: { invoiceId: id ?? '', paymentType: pt } })
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: (e as Error).message })
    }
  }

  async function handleTransition(
    action: 'submit-for-review' | 'approve' | 'issue',
    successMsg: string,
  ) {
    setTransitioning(true)
    try {
      await api.post(`/projects/invoices/${id}/${action}`, {})
      addToast({ type: 'success', message: successMsg })
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: apiErrMsg(e, t('proj.invDetail.actionFailed')) })
    } finally {
      setTransitioning(false)
    }
  }

  function toggleFlag(lineId: string) {
    setFlaggedLines((prev) => {
      if (lineId in prev) {
        const next = { ...prev }
        Reflect.deleteProperty(next, lineId)
        return next
      }
      return { ...prev, [lineId]: '' }
    })
  }

  function toggleHeaderFlag(field: string) {
    setFlaggedHeader((prev) => {
      if (field in prev) {
        const next = { ...prev }
        Reflect.deleteProperty(next, field)
        return next
      }
      return { ...prev, [field]: '' }
    })
  }

  function closeRejectPanel() {
    setShowReject(false)
    setRejectReason('')
    setFlaggedLines({})
    setFlaggedHeader({})
  }

  // One reason is asked for at a time. With nothing ticked it is the whole-invoice reason; with lines or
  // header fields ticked it is each ticked item's own reason, and the server builds the invoice's reason
  // from them (a reason typed before the first tick is hidden, and not sent). The server enforces the
  // same, so the button never fires a request it would refuse.
  const flaggedIds = Object.keys(flaggedLines)
  const flaggedHeaderIds = Object.keys(flaggedHeader)
  const flaggedCount = flaggedIds.length + flaggedHeaderIds.length
  const everyFlagHasReason =
    flaggedIds.every((lid) => (flaggedLines[lid] ?? '').trim()) &&
    flaggedHeaderIds.every((f) => (flaggedHeader[f] ?? '').trim())
  const canSubmitReject = flaggedCount > 0 ? everyFlagHasReason : !!rejectReason.trim()

  async function submitReject() {
    setTransitioning(true)
    try {
      await api.post(`/projects/invoices/${id}/reject`, {
        reason: flaggedCount > 0 ? undefined : rejectReason.trim() || undefined,
        lineFlags: flaggedIds.map((lid) => ({
          lineId: lid,
          reason: (flaggedLines[lid] ?? '').trim(),
        })),
        headerFlags: flaggedHeaderIds.map((field) => ({
          field,
          reason: (flaggedHeader[field] ?? '').trim(),
        })),
      })
      addToast({ type: 'success', message: t('proj.invDetail.invoiceSentBack') })
      closeRejectPanel()
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: apiErrMsg(e, t('proj.invDetail.actionFailed')) })
    } finally {
      setTransitioning(false)
    }
  }

  async function resolveFlag(lineId: string) {
    setResolvingLineId(lineId)
    try {
      await api.post(`/projects/invoices/${id}/lines/${lineId}/resolve-flag`, {})
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: apiErrMsg(e, t('proj.invDetail.actionFailed')) })
    } finally {
      setResolvingLineId(null)
    }
  }

  async function resolveHeaderFlag(field: string) {
    setResolvingHeaderField(field)
    try {
      await api.post(`/projects/invoices/${id}/header-flags/${field}/resolve-flag`, {})
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: apiErrMsg(e, t('proj.invDetail.actionFailed')) })
    } finally {
      setResolvingHeaderField(null)
    }
  }

  async function handleVoid() {
    await voidInvoice({
      variables: { id: id ?? '' },
      refetchQueries: [{ query: PROJECT_INVOICE_QUERY, variables: { id } }],
    })
    addToast({ type: 'success', message: t('proj.invDetail.invoiceVoided') })
    setShowVoid(false)
    void refetch()
  }

  function startEdit() {
    const lines = (inv?.lines ?? []) as InvoiceLine[]
    setEditLines(
      lines.map((l) => ({
        _key: l.id ?? String(Date.now() + Math.random()),
        id: l.id ?? '',
        description: l.description,
        qty: String(l.qty),
        // A line made before the Unit column has none: it stays empty until somebody picks one.
        uom: l.uom ?? '',
        unitCost: String(l.unitCost),
      })),
    )
    setEditDate(inv?.invoiceDate ?? '')
    setEditDueDate(inv?.dueDate ?? '')
    setEditCurrency(inv?.currencyCode ?? 'IQD')
    const retentionText = retentionTextFromFraction(inv?.retentionPct)
    setEditRetention(retentionText)
    setInitialRetention(retentionText)
    const header = toInvoiceHeaderValues(inv)
    setEditHeader(header)
    setInitialHeader(header)
    setEditMode(true)
    setTab('lines')
  }

  function cancelEdit() {
    setEditMode(false)
    setEditLines([])
  }

  function addEditLine() {
    setEditLines((p) => [
      ...p,
      {
        _key: String(Date.now()),
        id: '',
        description: '',
        qty: '1',
        uom: DEFAULT_INVOICE_UNIT,
        unitCost: '0',
      },
    ])
  }

  function removeEditLine(key: string) {
    setEditLines((p) => p.filter((l) => l._key !== key))
  }

  async function saveEdit() {
    const retentionFraction = parseRetentionText(editRetention)
    if (retentionFraction === null) {
      addToast({ type: 'error', message: t('proj.invDetail.retentionInvalid') })
      return
    }
    try {
      const changedHeader = changedInvoiceHeader(initialHeader, editHeader)
      await updateInvoice({
        variables: {
          id: id ?? '',
          invoiceDate: editDate || undefined,
          dueDate: editDueDate || undefined,
          ...changedHeader,
          // Left out unless it changed, so saving a line edit never rewrites it.
          ...(editRetention.trim() !== initialRetention.trim()
            ? { retentionPct: retentionFraction }
            : {}),
          currencyCode: inv?.status === 'draft' ? editCurrency || undefined : undefined,
          lines: editLines.map((l) => ({
            id: l.id || undefined,
            description: l.description,
            qty: parseFloat(l.qty) || 0,
            uom: cleanInvoiceUnit(l.uom),
            unitCost: parseFloat(l.unitCost) || 0,
          })),
        },
      })
      addToast({ type: 'success', message: t('proj.invDetail.invoiceUpdated') })
      setEditMode(false)
      void refetch()
    } catch (e: unknown) {
      addToast({ type: 'error', message: (e as Error).message ?? t('proj.invDetail.saveFailed') })
    }
  }

  function handlePrint() {
    iframeRef.current?.contentWindow?.print()
  }

  if (loading || !inv)
    return <div style={{ padding: '24px', color: 'var(--text-muted)' }}>{t('proj.invDetail.loading')}</div>

  const cur = inv.currencyCode
  const payments: Payment[] = inv.payments
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0)
  const whtApplies = inv.whtApplies
  const whtScenario = inv.whtScenario ?? null
  const whtAmt = whtApplies ? inv.whtAmount : 0
  // The retention line under the totals: the retention invoice says what it is, a source invoice says when its retention falls
  // due or which invoice billed it (playbook #196).
  const retentionDueKnown = inv.retentionDueDate != null || inv.retentionDueDays != null
  const showRetentionNote =
    Boolean(inv.isRetentionInvoice) ||
    Boolean(inv.retentionBilledInvoiceId) ||
    (inv.retentionAmount > 0 && retentionDueKnown)
  const cashTarget =
    whtApplies && whtScenario === 'client_withholds'
      ? Math.max(0, inv.netPayable - whtAmt)
      : inv.netPayable
  const outstanding = Math.max(0, cashTarget - totalPaid)
  const paidPct = cashTarget > 0 ? Math.min(100, (totalPaid / cashTarget) * 100) : 0
  const canPay = ['issued', 'sent', 'partial'].includes(inv.status)

  const editInputStyle: React.CSSProperties = {
    width: '100%',
    padding: '4px 8px',
    borderRadius: '5px',
    border: `1px solid ${theme.border}`,
    background: theme.bgCanvas,
    color: theme.textPrimary,
    fontSize: '12px',
    boxSizing: 'border-box',
  }

  const editLineFields: LineItemField<(typeof editLines)[number]>[] = [
    {
      key: 'index',
      label: '#',
      width: '36px',
      render: (_el, idx) => (
        <span style={{ color: theme.textMuted, fontSize: '12px' }}>{idx + 1}</span>
      ),
    },
    {
      key: 'description',
      label: t('proj.invDetail.description'),
      render: (el) => {
        // What the approver flagged on this line, so it is in front of the person fixing it.
        const original = inv.lines.find((l) => l.id === el.id)
        const openFlag =
          original && lineFlagState(flagFields(original)) === 'open' ? original.flagReason : null
        return (
          <div>
            <input
              style={{ ...editInputStyle, minWidth: '200px' }}
              value={el.description}
              onChange={(e) => {
                setEditLines((p) =>
                  p.map((r) => (r._key === el._key ? { ...r, description: e.target.value } : r)),
                )
              }}
            />
            {openFlag && (
              <div
                style={{
                  marginTop: '4px',
                  fontSize: '11px',
                  color: theme.danger,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {t('proj.invDetail.fixThis', { reason: openFlag })}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'source',
      label: t('proj.invDetail.source'),
      width: '110px',
      render: (el) => {
        const original = inv.lines.find(
          (l: InvoiceLine) => l.id === el.id,
        )
        return <Badge variant="neutral">{enumLabel(original?.sourceType ?? 'manual')}</Badge>
      },
    },
    {
      key: 'qty',
      label: t('proj.invDetail.qty'),
      width: '80px',
      render: (el) => (
        <input
          type="number"
          min="0"
          step="any"
          style={editInputStyle}
          value={el.qty}
          onFocus={(e) => {
            e.target.select()
          }}
          onChange={(e) => {
            setEditLines((p) =>
              p.map((r) => (r._key === el._key ? { ...r, qty: e.target.value } : r)),
            )
          }}
        />
      ),
    },
    {
      key: 'uom',
      label: t('invoiceUnit.label'),
      width: '110px',
      render: (el) => (
        <UnitSelect
          value={el.uom}
          onChange={(uom) => {
            setEditLines((p) => p.map((r) => (r._key === el._key ? { ...r, uom } : r)))
          }}
          style={editInputStyle}
        />
      ),
    },
    {
      key: 'unitCost',
      label: t('proj.invDetail.unitCost'),
      width: '130px',
      render: (el) => (
        <input
          type="number"
          min="0"
          step="any"
          style={{ ...editInputStyle, fontFamily: 'monospace' }}
          value={el.unitCost}
          onFocus={(e) => {
            e.target.select()
          }}
          onChange={(e) => {
            setEditLines((p) =>
              p.map((r) => (r._key === el._key ? { ...r, unitCost: e.target.value } : r)),
            )
          }}
        />
      ),
    },
    {
      key: 'total',
      label: t('proj.invDetail.totalPreview'),
      width: '140px',
      render: (el) => {
        const qty = parseFloat(el.qty) || 0
        const unit = parseFloat(el.unitCost) || 0
        const preview = qty * unit
        return (
          <span
            style={{
              fontFamily: 'monospace',
              fontSize: '13px',
              color: theme.textPrimary,
              fontWeight: 600,
            }}
          >
            {preview.toLocaleString(undefined, { maximumFractionDigits: 2 })} {cur}
          </span>
        )
      },
    },
  ]

  const paymentColumns: Column<Payment>[] = [
    {
      key: 'amount',
      header: t('proj.invDetail.amount'),
      mobilePrimary: true,
      render: (p) => (
        <span style={{ fontWeight: 600 }}>
          <AmountDisplay amount={p.amount} currency={cur} />
        </span>
      ),
    },
    {
      key: 'paymentDate',
      header: t('proj.invDetail.date'),
      mobileSecondary: true,
      render: (p) => (
        <span style={{ color: theme.textSecondary, fontSize: '13px' }}>{p.paymentDate}</span>
      ),
    },
    {
      key: 'paymentMethod',
      header: t('proj.invDetail.method'),
      mobilePriority: 1,
      render: (p) =>
        p.paymentMethod ? (
          <Badge variant="neutral">{p.paymentMethod.replace('_', ' ')}</Badge>
        ) : (
          <span style={{ color: theme.textMuted }}>—</span>
        ),
    },
    {
      key: 'paymentReference',
      header: t('proj.invDetail.reference'),
      mobilePriority: 2,
      render: (p) => (
        <span style={{ color: theme.textMuted, fontSize: '12px', fontFamily: 'monospace' }}>
          {p.paymentReference ?? '—'}
        </span>
      ),
    },
  ]

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '1160px' }}>
      <PageHeader
        title={t('proj.invDetail.invoice', { invoiceNumber: inv.invoiceNumber })}
        subtitle={`${inv.billingMethod} · ${inv.invoiceDate}`}
        actions={
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <Badge variant={STATUS_VARIANT[inv.status] ?? 'neutral'}>{enumLabel(inv.status)}</Badge>
            {editMode ? (
              <>
                <Button
                  variant="primary"
                  size="sm"
                  loading={saving}
                  onClick={() => void saveEdit()}
                >
                  {t('proj.invDetail.saveChanges')}
                </Button>
                <Button variant="ghost" size="sm" onClick={cancelEdit}>
                  {t('proj.invDetail.cancel')}
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={startEdit}>
                {t('proj.invDetail.edit')}
              </Button>
            )}
            {inv.status === 'draft' && (
              <>
                <span title={bankHint}>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={transitioning}
                    disabled={bankProblem !== null}
                    onClick={() =>
                      void handleTransition(
                        'submit-for-review',
                        t('proj.invDetail.invoiceSubmittedForReview'),
                      )
                    }
                  >
                    {t('proj.invDetail.submitForReview')}
                  </Button>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setShowVoid(true)
                  }}
                >
                  {t('proj.invDetail.void')}
                </Button>
              </>
            )}
            {inv.status === 'review' && (
              <>
                {canReview && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={showReject}
                    onClick={() => {
                      setShowReject(true)
                      setTab('lines')
                    }}
                  >
                    {t('proj.invDetail.reject')}
                  </Button>
                )}
                <span title={bankHint}>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={transitioning}
                    disabled={bankProblem !== null}
                    onClick={() =>
                      void handleTransition('approve', t('proj.invDetail.invoiceApproved'))
                    }
                  >
                    {t('proj.invDetail.approve')}
                  </Button>
                </span>
              </>
            )}
            {inv.status === 'approved' && (
              <span title={bankHint}>
                <Button
                  variant="primary"
                  size="sm"
                  loading={transitioning}
                  disabled={bankProblem !== null}
                  onClick={() => void handleTransition('issue', t('proj.invDetail.invoiceIssued'))}
                >
                  {t('proj.invDetail.issueInvoice')}
                </Button>
              </span>
            )}
            {canPay && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setPaymentFormOpen(true)
                }}
              >
                {t('proj.invDetail.recordPayment')}
              </Button>
            )}
          </div>
        }
      />

      {/* The last rejection: live while the invoice is back in draft, history after it is resubmitted. */}
      {inv.rejectionReason && inv.status === 'draft' && (
        <div
          role="alert"
          style={{
            marginTop: '16px',
            background: '#ef444410',
            border: '1px solid #ef4444',
            borderRadius: '8px',
            padding: '10px 14px',
            fontSize: '13px',
            color: '#ef4444',
            whiteSpace: 'pre-wrap',
          }}
        >
          <strong>
            {t('proj.invDetail.sentBackBy', {
              name: inv.rejectedByName ?? t('fin.expLines.someone'),
            })}
          </strong>{' '}
          {inv.rejectionReason}
          <div style={{ marginTop: '6px', color: theme.textSecondary }}>
            {t('proj.invDetail.sentBackHint')}
          </div>
        </div>
      )}
      {inv.rejectionReason && inv.status !== 'draft' && (
        <div
          style={{
            marginTop: '16px',
            background: theme.bgCanvas,
            borderRadius: '8px',
            padding: '8px 12px',
            fontSize: '12px',
            color: theme.textSecondary,
            whiteSpace: 'pre-wrap',
          }}
        >
          <strong>{t('fin.expLines.previouslyRejected')}</strong> {inv.rejectionReason}
        </div>
      )}

      {/* Summary KPIs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: '12px',
          marginTop: '20px',
        }}
      >
        {[
          { label: t('proj.invDetail.grossTotal'), value: inv.grossTotal },
          {
            label:
              (inv.retentionPct ?? 0) > 0
                ? t('proj.invDetail.retentionWithPct', {
                    value: formatRetentionPct(inv.retentionPct),
                  })
                : t('proj.invDetail.retention'),
            value: inv.retentionAmount,
          },
          { label: t('proj.invDetail.netPayable'), value: inv.netPayable },
        ].map(({ label, value }) => (
          <Card key={label} style={{ padding: '16px' }}>
            <div style={{ fontSize: '11px', color: theme.textMuted, marginBottom: '4px' }}>
              {label}
            </div>
            <AmountDisplay amount={value} currency={cur} />
          </Card>
        ))}
      </div>

      {/* Retention, billed later on its own invoice (playbook #196). Shown in the system only: never on the printed invoice. */}
      {showRetentionNote && (
        <div
          data-testid="invoice-retention-note"
          style={{
            marginTop: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            fontSize: '13px',
            color: theme.textSecondary,
          }}
        >
          {inv.isRetentionInvoice && (
            <div>
              <strong style={{ color: theme.textPrimary }}>
                {t('proj.invDetail.retentionInvoice')}
              </strong>
              {' · '}
              {t('proj.invDetail.retentionInvoiceNote')}
            </div>
          )}
          {inv.retentionBilledInvoiceId ? (
            <div>
              {t('proj.invDetail.retentionBilledOn')}{' '}
              <Link
                to={`/projects/invoices/${inv.retentionBilledInvoiceId}`}
                style={{ color: theme.accentSolid, fontWeight: 600 }}
              >
                {inv.retentionBilledInvoiceNumber}
              </Link>
            </div>
          ) : (
            inv.retentionAmount > 0 &&
            !inv.isRetentionInvoice && (
              <div>
                {inv.retentionDueDate
                  ? t('proj.invDetail.retentionDue', { date: inv.retentionDueDate })
                  : inv.retentionDueDays != null
                    ? t('proj.invDetail.retentionDueAfter', { n: inv.retentionDueDays })
                    : null}
              </div>
            )
          )}
        </div>
      )}

      {bankProblem && !['issued', 'paid', 'void', 'cancelled'].includes(inv.status) && (
        <Card
          style={{
            padding: '12px 16px',
            marginTop: '14px',
            background: theme.dangerBg,
            border: `1px solid ${theme.dangerBorder}`,
          }}
        >
          <div style={{ fontSize: '13px', color: theme.danger }}>
            {bankProblem === 'none'
              ? t('proj.invDetail.bankMissingWarning')
              : t('proj.invDetail.bankInactiveWarning')}
          </div>
        </Card>
      )}

      {/* Payment type + bank account selectors (editable before issued) */}
      {!['issued', 'paid', 'void', 'cancelled'].includes(inv.status) ? (
        <Card
          style={{
            padding: '14px 16px',
            marginTop: '14px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <span style={{ fontSize: '12px', color: theme.textMuted, whiteSpace: 'nowrap' }}>
            {t('proj.invDetail.paymentType')}
          </span>
          <SearchableSelect
            value={inv.paymentType}
            onChange={(v) => void handleSetPaymentType(v)}
            disabled={settingPaymentType}
            options={[
              { value: 'wire_transfer', label: t('proj.invDetail.wireTransfer') },
              { value: 'cash', label: t('proj.invDetail.cash') },
            ]}
          />
          {inv.paymentType === 'wire_transfer' && (
            <>
              <span style={{ fontSize: '12px', color: theme.textMuted, whiteSpace: 'nowrap' }}>
                {t('proj.invDetail.bankAccount')}
              </span>
              <SearchableSelect
                value={inv.bankAccountId ?? ''}
                onChange={(v) => void handleSetBank(v || null)}
                disabled={settingBank}
                placeholder={t('proj.invDetail.noneSelected')}
                options={bankAccounts.map((a) => ({
                  value: a.id,
                  label: `${a.accountName} (${a.bankName} · ${a.currencyCode})`,
                }))}
              />
            </>
          )}
        </Card>
      ) : (
        <Card
          style={{
            padding: '14px 16px',
            marginTop: '14px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <Badge variant="neutral">{inv.paymentType === 'cash' ? t('proj.invDetail.cash') : t('proj.invDetail.wireTransfer')}</Badge>
          {selectedBank && (
            <>
              <span style={{ fontSize: '13px', fontWeight: 500, color: theme.textPrimary }}>
                {selectedBank.accountName}
              </span>
              <span style={{ fontSize: '12px', color: theme.textMuted }}>
                {selectedBank.bankName}
              </span>
              {selectedBank.iban && (
                <span style={{ fontSize: '12px', color: theme.textMuted, fontFamily: 'monospace' }}>
                  {selectedBank.iban}
                </span>
              )}
            </>
          )}
        </Card>
      )}

      {/* Tab bar */}
      <div style={{ marginTop: '14px', borderBottom: `1px solid ${theme.border}` }}>
        <TabBar tabs={TABS} active={tab} onChange={setTab} />
      </div>

      <div style={{ marginTop: '16px' }}>
        {/* Lines tab */}
        {tab === 'lines' && (
          <Card style={{ padding: '20px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px',
              }}
            >
              <div style={{ fontWeight: 600, color: theme.textPrimary, fontSize: '14px' }}>
                {t('proj.invDetail.invoiceLines')}
              </div>
              {editMode && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '12px', color: theme.textMuted }}>{t('proj.invDetail.invoiceDate')}</span>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => {
                        setEditDate(e.target.value)
                      }}
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: `1px solid ${theme.border}`,
                        background: theme.bgCanvas,
                        color: theme.textPrimary,
                        fontSize: '12px',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '12px', color: theme.textMuted }}>{t('proj.invDetail.dueDate')}</span>
                    <input
                      type="date"
                      value={editDueDate}
                      onChange={(e) => {
                        setEditDueDate(e.target.value)
                      }}
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: `1px solid ${theme.border}`,
                        background: theme.bgCanvas,
                        color: theme.textPrimary,
                        fontSize: '12px',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <label
                      htmlFor="invoice-edit-retention"
                      style={{ fontSize: '12px', color: theme.textMuted }}
                    >
                      {t('proj.invDetail.retentionPct')}
                    </label>
                    <input
                      id="invoice-edit-retention"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={editRetention}
                      onChange={(e) => {
                        setEditRetention(e.target.value)
                      }}
                      style={{
                        width: '80px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        border: `1px solid ${parseRetentionText(editRetention) === null ? theme.danger : theme.border}`,
                        background: theme.bgCanvas,
                        color: theme.textPrimary,
                        fontSize: '12px',
                      }}
                    />
                  </div>
                  {inv.status === 'draft' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: theme.textMuted }}>{t('proj.invDetail.currency')}</span>
                      <select
                        value={editCurrency}
                        onChange={(e) => {
                          setEditCurrency(e.target.value)
                        }}
                        style={{
                          padding: '4px 8px',
                          borderRadius: '6px',
                          border: `1px solid ${theme.border}`,
                          background: theme.bgCanvas,
                          color: theme.textPrimary,
                          fontSize: '12px',
                        }}
                      >
                        {['IQD', 'USD', 'EUR', 'GBP'].map((c) => (
                          <option key={c} value={c}>
                            {tlh('proj.invDetail', c)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
            {showReject && !editMode && (
              <div
                style={{
                  marginBottom: '16px',
                  padding: '16px',
                  border: `1px solid ${theme.border}`,
                  borderRadius: '10px',
                  background: theme.bgCanvas,
                }}
              >
                <div
                  style={{
                    fontWeight: 600,
                    color: theme.textPrimary,
                    fontSize: '14px',
                    marginBottom: '6px',
                  }}
                >
                  {t('proj.invDetail.rejectInvoice')}
                </div>
                <p style={{ fontSize: '12px', color: theme.textSecondary, margin: '0 0 10px' }}>
                  {t('proj.invDetail.rejectPanelHint')}
                </p>
                {flaggedCount > 0 && (
                  <div style={{ fontSize: '12px', color: theme.accent, marginBottom: '10px' }}>
                    {t('proj.invDetail.flaggedItemsCount', { n: flaggedCount })}
                  </div>
                )}
                {/* One reason field at a time: the whole-invoice reason while nothing is ticked, each
                    ticked item's own reason (under its row) once one is. */}
                {flaggedCount === 0 && (
                  <textarea
                    style={{ ...editInputStyle, height: '70px', resize: 'vertical' }}
                    value={rejectReason}
                    onChange={(e) => {
                      setRejectReason(e.target.value)
                    }}
                    placeholder={t('proj.invDetail.reasonForRejection')}
                    aria-label={t('proj.invDetail.reasonForRejection')}
                  />
                )}
                {flaggedCount > 0 && !everyFlagHasReason && (
                  <div style={{ fontSize: '12px', color: theme.danger, marginTop: '8px' }}>
                    {t('proj.invDetail.needReasonPerFlag')}
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    gap: '8px',
                    justifyContent: 'flex-end',
                    marginTop: '14px',
                  }}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={closeRejectPanel}
                    disabled={transitioning}
                  >
                    {t('proj.invDetail.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    loading={transitioning}
                    onClick={() => void submitReject()}
                    disabled={!canSubmitReject}
                  >
                    {t('proj.invDetail.rejectInvoice')}
                  </Button>
                </div>
              </div>
            )}
            {/* The printed header: every field with a tick box while rejecting, otherwise the fields an
                approver flagged (also in Edit mode, in front of the person fixing them). */}
            <InvoiceHeaderReview
              invoice={inv}
              flags={inv.headerFlags ?? []}
              rejecting={showReject && !editMode}
              ticked={flaggedHeader}
              onToggle={toggleHeaderFlag}
              onReason={(field, text) => {
                setFlaggedHeader((prev) => ({ ...prev, [field]: text }))
              }}
              onResolve={
                canReview && inv.status === 'review' ? (f) => void resolveHeaderFlag(f) : undefined
              }
              resolvingField={resolvingHeaderField}
            />
            {editMode ? (
              <LineItemEditor
                fields={editLineFields}
                rows={editLines}
                rowKey={(el) => el._key}
                onRemoveRow={(idx) => {
                  removeEditLine(editLines[idx]._key)
                }}
                onAddRow={addEditLine}
                addLabel={t('proj.invDetail.addLine')}
              />
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: theme.bgSurfaceHover }}>
                    {[
                      ...(showReject ? [t('proj.invDetail.flagColumn')] : []),
                      '#',
                      t('proj.invDetail.description'),
                      t('proj.invDetail.source'),
                      t('proj.invDetail.qty'),
                      t('invoiceUnit.label'),
                      t('proj.invDetail.unitCost'),
                      t('proj.invDetail.subtotal'),
                      t('proj.invDetail.margin'),
                      t('proj.invDetail.total'),
                    ].map((h, i) => (
                      <th
                        key={i}
                        style={{
                          padding: '8px 12px',
                          textAlign: 'start',
                          fontSize: '11px',
                          color: theme.textMuted,
                          fontWeight: 600,
                          borderBottom: `1px solid ${theme.border}`,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {inv.lines.map((l) => {
                    const ticked = l.id in flaggedLines
                    const flag = lineFlagState(flagFields(l))
                    const edgeColor = ticked
                      ? theme.accent
                      : flag === 'open'
                        ? theme.danger
                        : flag === 'fixed'
                          ? theme.warning
                          : null
                    // The person who may approve may also confirm a fix, once it is back in review.
                    const canConfirm = canReview && inv.status === 'review'
                    const rowStyle: React.CSSProperties = {
                      background: edgeColor ? `${edgeColor}0c` : undefined,
                      boxShadow: edgeColor ? `inset 4px 0 0 ${edgeColor}` : undefined,
                    }
                    return (
                      <Fragment key={l.id}>
                        <tr
                          data-testid="invoice-line-row"
                          style={{
                            ...rowStyle,
                            borderBottom:
                              ticked || flag !== 'none' ? undefined : `1px solid ${theme.border}`,
                          }}
                        >
                          {showReject && (
                            <td style={{ padding: '8px 12px', width: '36px' }}>
                              <input
                                type="checkbox"
                                checked={ticked}
                                onChange={() => {
                                  toggleFlag(l.id)
                                }}
                                aria-label={t('proj.invDetail.flagThisLine')}
                                title={t('proj.invDetail.flagThisLine')}
                              />
                            </td>
                          )}
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.textMuted,
                              fontSize: '12px',
                            }}
                          >
                            {l.lineNumber}
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.textPrimary,
                              fontSize: '13px',
                            }}
                          >
                            {l.description}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            <Badge variant="neutral">{enumLabel(l.sourceType)}</Badge>
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              fontFamily: 'monospace',
                              fontSize: '13px',
                              color: theme.textSecondary,
                            }}
                          >
                            {l.qty}
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              fontSize: '13px',
                              color: l.uom ? theme.textSecondary : theme.textMuted,
                            }}
                          >
                            {invoiceUnitText(l.uom)}
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            <AmountDisplay amount={l.unitCost} currency={cur} size="sm" />
                          </td>
                          <td style={{ padding: '8px 12px' }}>
                            <AmountDisplay amount={l.subtotal} currency={cur} size="sm" />
                          </td>
                          <td
                            style={{ padding: '8px 12px', fontSize: '12px', color: theme.success }}
                          >
                            {l.marginPct}%
                          </td>
                          <td style={{ padding: '8px 12px', fontWeight: 600 }}>
                            <AmountDisplay amount={l.lineTotal} currency={cur} size="sm" />
                          </td>
                        </tr>
                        {(ticked || flag !== 'none') && (
                          <tr style={{ ...rowStyle, borderBottom: `1px solid ${theme.border}` }}>
                            <td colSpan={showReject ? 10 : 9} style={{ padding: '4px 12px 12px' }}>
                              <ExpenseLineFlag
                                line={flagFields(l)}
                                flaggedByName={l.flaggedByName}
                                onResolve={canConfirm ? () => void resolveFlag(l.id) : undefined}
                                resolving={resolvingLineId === l.id}
                              />
                              {ticked && (
                                <div style={{ marginTop: flag !== 'none' ? '10px' : 0 }}>
                                  <textarea
                                    style={{
                                      ...editInputStyle,
                                      height: '56px',
                                      resize: 'vertical',
                                    }}
                                    value={flaggedLines[l.id] ?? ''}
                                    onChange={(e) => {
                                      setFlaggedLines((prev) => ({
                                        ...prev,
                                        [l.id]: e.target.value,
                                      }))
                                    }}
                                    placeholder={t('proj.invDetail.whatIsWrong')}
                                    aria-label={t('proj.invDetail.whatIsWrong')}
                                  />
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            )}
            {editMode && (
              <>
                <div
                  style={{
                    marginTop: '10px',
                    padding: '10px 12px',
                    background: theme.bgSurfaceHover,
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: theme.textMuted,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <span>⚠</span>
                  <span>
                    {t('proj.invDetail.editingRecalculatesTotalsFromQtyUnit')}
                  </span>
                </div>
                <div style={{ marginTop: '14px' }}>
                  <InvoiceHeaderFields
                    values={editHeader}
                    onChange={(patch) => {
                      setEditHeader((h) => ({ ...h, ...patch }))
                    }}
                  />
                </div>
              </>
            )}
          </Card>
        )}

        {/* Payments tab */}
        {tab === 'payments' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Running total + progress */}
            <Card style={{ padding: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '10px',
                }}
              >
                <div style={{ fontSize: '13px', color: theme.textPrimary, fontWeight: 500 }}>{t('proj.invDetail.paidOf', { currency: formatCurrency(totalPaid, cur), currency2: formatCurrency(inv.netPayable, cur) })}</div>
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 600,
                    color: outstanding > 0 ? theme.accent : theme.success,
                  }}
                >
                  {outstanding > 0
                    ? `${formatCurrency(outstanding, cur)} outstanding`
                    : t('proj.invDetail.fullyPaid')}
                </div>
              </div>
              <div
                style={{
                  height: '8px',
                  background: theme.border,
                  borderRadius: '999px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${paidPct}%`,
                    background: paidPct >= 100 ? theme.success : theme.accent,
                    borderRadius: '999px',
                    transition: 'width 0.4s ease',
                  }}
                />
              </div>
              {canPay && (
                <div style={{ marginTop: '12px' }}>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setPaymentFormOpen(true)
                    }}
                  >
                    {t('proj.invDetail.recordPayment')}
                  </Button>
                </div>
              )}
            </Card>

            {/* Payments table */}
            {payments.length > 0 ? (
              <Card style={{ padding: '20px' }}>
                <div
                  style={{
                    fontWeight: 600,
                    color: theme.textPrimary,
                    marginBottom: '12px',
                    fontSize: '14px',
                  }}
                >
                  {t('proj.invDetail.paymentHistory')}
                </div>
                <Table columns={paymentColumns} data={payments} rowKey="id" />
              </Card>
            ) : (
              <div
                style={{
                  textAlign: 'center',
                  padding: '40px',
                  color: theme.textMuted,
                  fontSize: '13px',
                }}
              >
                {t('proj.invDetail.noPaymentsRecordedYet')}
              </div>
            )}
          </div>
        )}

        {/* PDF tab */}
        {tab === 'pdf' && (
          <div>
            <InvoiceAttachmentPanel
              invoiceId={inv.id}
              attachment={printAttachment}
              pages={attachmentState}
              onRetry={retryAttachment}
              // The same key the server asks for when attaching or removing.
              canEdit={canReview}
              onChanged={() => {
                void refetch()
              }}
            />
            <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
              <span
                title={
                  attachmentHoldsPrint ? t('proj.invDetail.printAttachmentWaiting') : undefined
                }
              >
                <Button
                  variant="primary"
                  size="sm"
                  onClick={handlePrint}
                  disabled={attachmentHoldsPrint}
                >
                  {t('proj.invDetail.printSaveAsPdf')}
                </Button>
              </span>
            </div>
            <div
              style={{
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                overflow: 'hidden',
                background: '#f5f5f5',
              }}
            >
              <iframe
                ref={iframeRef}
                srcDoc={invoiceHtml}
                style={{ width: '100%', height: '820px', border: 'none', display: 'block' }}
                title={t('proj.invDetail.invoice', { invoiceNumber: inv.invoiceNumber })}
              />
            </div>
          </div>
        )}

        {/* Activity tab */}
        {tab === 'activity' && id && <ActivityLog recordId={id} tableName="project_invoices" />}
      </div>

      <ConfirmDialog
        open={showVoid}
        title={t('proj.invDetail.voidInvoice')}
        message={t('proj.invDetail.thisWillPermanentlyVoidTheInvoice')}
        confirmLabel={t('proj.invDetail.voidInvoice')}
        variant="danger"
        onConfirm={(...args: Parameters<typeof handleVoid>) => void handleVoid(...args)}
        onCancel={() => {
          setShowVoid(false)
        }}
        loading={voiding}
      />

      <InvoicePaymentForm
        open={paymentFormOpen}
        invoiceId={id ?? ''}
        invoiceNumber={inv.invoiceNumber}
        grossTotal={inv.grossTotal}
        retentionAmount={inv.retentionAmount}
        netPayable={inv.netPayable}
        totalPaid={totalPaid}
        currency={cur}
        whtApplies={inv.whtApplies}
        whtScenario={inv.whtScenario ?? null}
        whtAmount={inv.whtAmount}
        onClose={() => {
          setPaymentFormOpen(false)
        }}
        onSuccess={() => {
          setPaymentFormOpen(false)
          void refetch()
        }}
      />
    </div>
  )
}
