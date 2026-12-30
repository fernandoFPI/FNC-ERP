import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation } from '@apollo/client'
import {
  PO_RETURN_QUERY,
  SUBMIT_PO_RETURN,
  APPROVE_PO_RETURN,
  CREDIT_PO_RETURN,
  DELETE_PO_RETURN,
  CANCEL_PO_RETURN,
  REJECT_PO_RETURN,
} from '../../../graphql/procurement'
import type {
  PoReturnQuery,
  PoReturnQueryVariables,
  SubmitPoReturnMutation,
  SubmitPoReturnMutationVariables,
  ApprovePoReturnMutation,
  ApprovePoReturnMutationVariables,
  CreditPoReturnMutation,
  CreditPoReturnMutationVariables,
  DeletePoReturnMutation,
  DeletePoReturnMutationVariables,
  CancelPoReturnMutation,
  CancelPoReturnMutationVariables,
  RejectPoReturnMutation,
  RejectPoReturnMutationVariables,
} from '../../../graphql/generated'
import { api } from '../../../lib/axios'
import { apiErrMsg } from '../../../lib/apiError'
import { useTheme } from '../../../theme/ThemeContext'
import type { ThemeTokens } from '../../../theme/tokens'
import { denseFormStyles } from '../../../components/ui/fieldStyles'
import { PageHeader } from '../../../components/ui/PageHeader'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Modal } from '../../../components/ui/Modal'
import { Textarea } from '../../../components/ui/Textarea'
import { useToastStore } from '../../../store/toastStore'
import { usePermission } from '../../../hooks/usePermission'
import type { Column } from '../../../components/ui/Table'
import { Table } from '../../../components/ui/Table'

interface ReturnItem {
  id: string
  description: string
  quantity_returned: string
  original_unit_price: string
  assessed_unit_price: string
  line_total: string
  damage_notes: string | null
}

interface DamagePhoto {
  id: string
  file_id: string
  original_filename: string
  mime_type: string
  download_url: string | null
}

interface POReturn {
  id: string
  return_number: string
  return_type: 'full_refund' | 'damage'
  status: 'draft' | 'submitted' | 'approved' | 'credited' | 'cancelled' | 'rejected'
  notes: string | null
  damage_description: string | null
  total_returned_value: string
  currency_code: string
  po_number: string
  vendor_name: string
  created_by_email: string | null
  approved_by_email: string | null
  submitted_at: string | null
  approved_at: string | null
  credited_at: string | null
  credit_note_reference: string | null
  cancelled_by_email: string | null
  cancelled_at: string | null
  cancellation_reason: string | null
  rejected_by_email: string | null
  rejected_at: string | null
  rejection_reason: string | null
  created_at: string
  items: ReturnItem[]
  // employee deduction fields
  responsible_employee_id: string | null
  responsible_employee_name: string | null
  responsible_employee_number: string | null
  deduct_from_salary: boolean
  deduction_amount: string | null
  deduction_request_id: string | null
  deduction_status: 'pending' | 'applied' | 'cancelled' | null
  deduction_applied_at: string | null
}

// The colours of a return's status chip, taken from the active theme (they were fixed light tints that read badly in the
// dark theme).
function statusColors(theme: ThemeTokens): Record<string, { bg: string; text: string; border: string }> {
  return {
    draft: { bg: theme.bgCanvas, text: theme.textSecondary, border: theme.borderInput },
    submitted: { bg: theme.warningBg, text: theme.warning, border: theme.warningBorder },
    approved: { bg: theme.successBg, text: theme.success, border: theme.successBorder },
    credited: { bg: theme.infoBg, text: theme.info, border: theme.infoBorder },
    cancelled: { bg: theme.bgCanvas, text: theme.textSecondary, border: theme.borderInput },
    rejected: { bg: theme.dangerBg, text: theme.danger, border: theme.dangerBorder },
  }
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved',
  credited: 'Credited',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
}

// The longest reason the server accepts (resolvers.ts, closePOReturnGW).
const CLOSE_REASON_MAX = 500

export default function POReturnDetail() {
  const { id, returnId } = useParams<{ id: string; returnId: string }>()
  const navigate = useNavigate()
  const { theme, themeKey } = useTheme()
  // The raw boxes on this page share the PO forms' field look (36px, the readable edge).
  const { inputStyle } = denseFormStyles(theme, { dark: themeKey === 'black' })
  const addToast = useToastStore((s) => s.addToast)
  const { can } = usePermission()

  // The REST routes this page used to call went away with services/procurement;
  // the return and its actions now come from the gateway's GraphQL.
  const {
    data,
    loading: queryLoading,
    error: loadError,
    refetch,
  } = useQuery<PoReturnQuery, PoReturnQueryVariables>(PO_RETURN_QUERY, {
    variables: { id: returnId ?? '' },
    skip: !returnId,
    fetchPolicy: 'cache-and-network',
  })
  const ret = (data?.poReturn ?? null) as POReturn | null
  const loading = queryLoading && !ret
  const [submitReturn] = useMutation<SubmitPoReturnMutation, SubmitPoReturnMutationVariables>(
    SUBMIT_PO_RETURN,
  )
  const [approveReturn] = useMutation<ApprovePoReturnMutation, ApprovePoReturnMutationVariables>(
    APPROVE_PO_RETURN,
  )
  const [creditReturn] = useMutation<CreditPoReturnMutation, CreditPoReturnMutationVariables>(
    CREDIT_PO_RETURN,
  )
  const [deleteReturn] = useMutation<DeletePoReturnMutation, DeletePoReturnMutationVariables>(
    DELETE_PO_RETURN,
  )
  const [cancelReturn] = useMutation<CancelPoReturnMutation, CancelPoReturnMutationVariables>(
    CANCEL_PO_RETURN,
  )
  const [rejectReturn] = useMutation<RejectPoReturnMutation, RejectPoReturnMutationVariables>(
    REJECT_PO_RETURN,
  )
  // The dialog that cancels or rejects a submitted return: which one, and the reason typed so far.
  const [closing, setClosing] = useState<'cancel' | 'reject' | null>(null)
  const [closeReason, setCloseReason] = useState('')
  const [actionLoading, setActionLoading] = useState(false)
  const [creditRef, setCreditRef] = useState('')
  const [showCreditModal, setShowCreditModal] = useState(false)
  const [photos, setPhotos] = useState<DamagePhoto[]>([])

  // Approver: employee assignment state (shown on submitted damage returns)
  const [hasResponsibleEmployee, setHasResponsibleEmployee] = useState(false)
  const [employeeSearch, setEmployeeSearch] = useState('')
  const [employeeResults, setEmployeeResults] = useState<
    {
      id: string
      first_name: string
      last_name: string
      employee_number: string
      job_title?: string
    }[]
  >([])
  const [employeeDropdownOpen, setEmployeeDropdownOpen] = useState(false)
  const [selectedEmployee, setSelectedEmployee] = useState<{
    id: string
    first_name: string
    last_name: string
    employee_number: string
    job_title?: string
  } | null>(null)
  const [deductionAmount, setDeductionAmount] = useState('')

  useEffect(() => {
    if (loadError) addToast({ type: 'error', message: apiErrMsg(loadError, 'Failed to load return') })
  }, [loadError, addToast])

  // Damage photos live in the generic attachments store, not in the return
  const retId = ret?.id
  const retType = ret?.return_type
  useEffect(() => {
    if (!retId || retType !== 'damage') {
      setPhotos([])
      return
    }
    let cancelled = false
    api
      .get<DamagePhoto[]>(`/files/attachments?entityType=po_return&entityId=${retId}`)
      .then((r) => {
        if (!cancelled) setPhotos(r.data)
      })
      .catch(() => {
        if (!cancelled) setPhotos([])
      })
    return () => {
      cancelled = true
    }
  }, [retId, retType])

  // Employee search for approver
  useEffect(() => {
    if (!employeeSearch || employeeSearch.length < 2) {
      setEmployeeResults([])
      return
    }
    const t = setTimeout(() => {
      api
        .get<typeof employeeResults>(
          `/hr/employees?search=${encodeURIComponent(employeeSearch)}&status=active&limit=10`,
        )
        .then((r) => {
          setEmployeeResults(Array.isArray(r.data) ? r.data : [])
        })
        .catch(() => {
          /* ignore: search results just stay empty if the lookup fails */
        })
    }, 300)
    return () => {
      clearTimeout(t)
    }
  }, [employeeSearch])

  // Auto-fill deduction amount when employee is toggled on
  useEffect(() => {
    if (!hasResponsibleEmployee || !ret) return
    const totalLoss = ret.items.reduce((sum, it) => {
      const qty = parseFloat(it.quantity_returned) || 0
      const loss = parseFloat(it.original_unit_price) - parseFloat(it.assessed_unit_price)
      return sum + qty * loss
    }, 0)
    if (totalLoss > 0) setDeductionAmount(String(parseFloat(totalLoss.toFixed(2))))
  }, [hasResponsibleEmployee, ret])

  async function doApprove() {
    if (!id || !returnId) return
    if (hasResponsibleEmployee && !selectedEmployee) {
      addToast({ type: 'error', message: 'Select the responsible employee' })
      return
    }
    if (
      hasResponsibleEmployee &&
      (!parseFloat(deductionAmount) || parseFloat(deductionAmount) <= 0)
    ) {
      addToast({ type: 'error', message: 'Enter a valid deduction amount' })
      return
    }

    setActionLoading(true)
    try {
      await approveReturn({
        variables: {
          id: returnId,
          input: {
            responsible_employee_id:
              hasResponsibleEmployee && selectedEmployee ? selectedEmployee.id : undefined,
            deduct_from_salary: hasResponsibleEmployee && selectedEmployee ? true : false,
            deduction_amount:
              hasResponsibleEmployee && selectedEmployee ? parseFloat(deductionAmount) : undefined,
          },
        },
      })
      addToast({ type: 'success', message: 'Return approved' })
      await refetch()
    } catch (e) {
      addToast({ type: 'error', message: apiErrMsg(e, 'Failed to approve') })
    } finally {
      setActionLoading(false)
    }
  }

  async function doSubmit() {
    if (!id || !returnId) return
    setActionLoading(true)
    try {
      await submitReturn({ variables: { id: returnId } })
      addToast({ type: 'success', message: 'Return submitted successfully' })
      await refetch()
    } catch (e) {
      addToast({ type: 'error', message: apiErrMsg(e, 'Failed to submit') })
    } finally {
      setActionLoading(false)
    }
  }

  async function doCredit() {
    if (!id || !returnId) return
    setActionLoading(true)
    try {
      await creditReturn({
        variables: { id: returnId, creditNoteReference: creditRef || undefined },
      })
      addToast({ type: 'success', message: 'Return marked as credited' })
      setShowCreditModal(false)
      await refetch()
    } catch (e) {
      addToast({ type: 'error', message: apiErrMsg(e, 'Failed to mark as credited') })
    } finally {
      setActionLoading(false)
    }
  }

  function openClosing(kind: 'cancel' | 'reject') {
    setCloseReason('')
    setClosing(kind)
  }

  // Cancel (the person who raised it withdraws it) or reject (the approver refuses it): the server judges who may and what state
  // the return must be in, this only asks for the reason (required to reject, optional to cancel) and shows the server's answer.
  async function doClose() {
    if (!returnId || !closing) return
    const reason = closeReason.trim()
    if (closing === 'reject' && reason === '') {
      addToast({ type: 'error', message: 'Write the reason the return is rejected' })
      return
    }
    setActionLoading(true)
    try {
      if (closing === 'cancel') {
        await cancelReturn({
          variables: { id: returnId, reason: reason === '' ? undefined : reason },
        })
        addToast({ type: 'success', message: 'Return cancelled' })
      } else {
        await rejectReturn({ variables: { id: returnId, reason } })
        addToast({ type: 'success', message: 'Return rejected' })
      }
      setClosing(null)
      setCloseReason('')
      await refetch()
    } catch (e) {
      // the dialog stays open with what was typed
      addToast({
        type: 'error',
        message: apiErrMsg(
          e,
          closing === 'cancel' ? 'Failed to cancel the return' : 'Failed to reject the return',
        ),
      })
    } finally {
      setActionLoading(false)
    }
  }

  async function doDeleteFn() {
    // keep separate from doSubmit/doApprove
    if (!id || !returnId || !confirm('Delete this draft return? This cannot be undone.')) return
    try {
      await deleteReturn({ variables: { id: returnId } })
      addToast({ type: 'success', message: 'Return deleted' })
      navigate(`/procurement/purchase-orders/${id}`)
    } catch (e) {
      addToast({ type: 'error', message: apiErrMsg(e, 'Failed to delete return') })
    }
  }

  if (loading)
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: theme.textMuted }}>Loading…</div>
    )
  if (!ret)
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: theme.danger }}>
        Return not found.
      </div>
    )

  const statusPalette = statusColors(theme)
  const sc = statusPalette[ret.status] ?? statusPalette.draft
  const fmtNum = (n: string | number) =>
    parseFloat(String(n)).toLocaleString(undefined, { maximumFractionDigits: 2 })
  const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB') : '—')

  const cardStyle = {
    background: theme.bgSurface,
    border: `1px solid ${theme.border}`,
    borderRadius: '10px',
    padding: '20px',
    marginBottom: '16px',
  }

  const labelStyle: React.CSSProperties = {
    fontSize: '11px',
    fontWeight: 600,
    color: theme.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  }

  const loss = ret.items.reduce((sum, it) => {
    const diff =
      (parseFloat(it.original_unit_price) - parseFloat(it.assessed_unit_price)) *
      parseFloat(it.quantity_returned)
    return sum + diff
  }, 0)

  const itemColumns: Column<ReturnItem>[] = [
    {
      key: 'description',
      header: 'Description',
      mobilePrimary: true,
      render: (item) => <span style={{ color: theme.textPrimary }}>{item.description}</span>,
    },
    {
      key: 'quantity_returned',
      header: 'Qty Returned',
      mobileSecondary: true,
      render: (item) => (
        <span style={{ color: theme.textPrimary, fontVariantNumeric: 'tabular-nums' }}>
          {parseFloat(item.quantity_returned).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'original_unit_price',
      header: 'Original Price',
      render: (item) => (
        <span style={{ color: theme.textPrimary, fontVariantNumeric: 'tabular-nums' }}>
          {fmtNum(item.original_unit_price)}
        </span>
      ),
    },
    {
      key: 'assessed_unit_price',
      header: 'Assessed Price',
      render: (item) => (
        <span
          style={{
            fontVariantNumeric: 'tabular-nums',
            color:
              parseFloat(item.assessed_unit_price) < parseFloat(item.original_unit_price)
                ? theme.danger
                : theme.textPrimary,
          }}
        >
          {fmtNum(item.assessed_unit_price)}
        </span>
      ),
    },
    {
      key: 'line_total',
      header: 'Line Total',
      render: (item) => {
        const itemLoss =
          (parseFloat(item.original_unit_price) - parseFloat(item.assessed_unit_price)) *
          parseFloat(item.quantity_returned)
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: theme.accent }}>
            {ret.currency_code} {fmtNum(item.line_total)}
            {ret.return_type === 'damage' && itemLoss > 0 && (
              <div style={{ fontSize: '10px', color: theme.danger, fontWeight: 400 }}>
                −{fmtNum(itemLoss)} loss
              </div>
            )}
          </div>
        )
      },
    },
    ...(ret.return_type === 'damage'
      ? [
          {
            key: 'damage_notes',
            header: 'Damage Notes',
            render: (item: ReturnItem) => (
              <span style={{ color: theme.textMuted, fontSize: '11px' }}>
                {item.damage_notes ?? '—'}
              </span>
            ),
          } satisfies Column<ReturnItem>,
        ]
      : []),
  ]

  return (
    <div style={{ maxWidth: '820px', margin: '0 auto' }}>
      <PageHeader
        title={ret.return_number}
        subtitle={`${ret.po_number} · ${ret.vendor_name}`}
        backPath={`/procurement/purchase-orders/${id}`}
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {ret.status === 'draft' && can('procurement.po.edit', 'edit') && (
              <>
                <ActionButton
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigate(`/procurement/purchase-orders/${id}/returns/${returnId}/edit`)
                  }}
                >
                  Edit
                </ActionButton>
                <ActionButton variant="danger" size="sm" onClick={() => void doDeleteFn()}>
                  Delete
                </ActionButton>
                <ActionButton
                  variant="solid"
                  size="sm"
                  loading={actionLoading}
                  onClick={() => void doSubmit()}
                >
                  Submit for Approval
                </ActionButton>
              </>
            )}
            {ret.status === 'submitted' && can('procurement.po.edit', 'edit') && (
              <ActionButton
                variant="outline"
                size="sm"
                onClick={() => {
                  openClosing('cancel')
                }}
              >
                Cancel Return
              </ActionButton>
            )}
            {ret.status === 'submitted' && can('procurement.po.approve', 'approve') && (
              <>
                <ActionButton
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    openClosing('reject')
                  }}
                >
                  Reject
                </ActionButton>
                <ActionButton
                  variant="solid"
                  size="sm"
                  loading={actionLoading}
                  onClick={() => void doApprove()}
                >
                  Approve Return
                </ActionButton>
              </>
            )}
            {ret.status === 'approved' && can('finance.ap.edit', 'edit') && (
              <ActionButton
                variant="solid"
                size="sm"
                onClick={() => {
                  setShowCreditModal(true)
                }}
              >
                Mark as Credited
              </ActionButton>
            )}
          </div>
        }
      />

      {/* Status + summary */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
          <span
            style={{
              padding: '4px 12px',
              borderRadius: '12px',
              fontSize: '12px',
              fontWeight: 600,
              background: sc.bg,
              color: sc.text,
              border: `1px solid ${sc.border}`,
            }}
          >
            {STATUS_LABEL[ret.status]}
          </span>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 600,
              background: ret.return_type === 'damage' ? theme.warningBg : theme.successBg,
              color: ret.return_type === 'damage' ? theme.warning : theme.success,
              border: `1px solid ${ret.return_type === 'damage' ? theme.warningBorder : theme.successBorder}`,
            }}
          >
            {ret.return_type === 'damage' ? '⚠ Damage Return' : '↩ Full Refund'}
          </span>
          <div style={{ flex: 1 }} />
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '11px', color: theme.textMuted }}>Total Return Value</div>
            <div style={{ fontSize: '20px', fontWeight: 700, color: theme.accent }}>
              {ret.currency_code} {fmtNum(ret.total_returned_value)}
            </div>
            {ret.return_type === 'damage' && loss > 0 && (
              <div style={{ fontSize: '11px', color: theme.danger, marginTop: '2px' }}>
                Loss: {ret.currency_code} {fmtNum(loss)} (not recoverable)
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Timeline */}
      <div style={cardStyle}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
          {[
            { label: 'Created', value: fmtDate(ret.created_at), by: ret.created_by_email },
            { label: 'Submitted', value: fmtDate(ret.submitted_at), by: null },
            { label: 'Approved', value: fmtDate(ret.approved_at), by: ret.approved_by_email },
            {
              label: 'Credited',
              value: fmtDate(ret.credited_at),
              by: ret.credit_note_reference ? `Ref: ${ret.credit_note_reference}` : null,
            },
          ].map(({ label, value, by }) => (
            <div key={label}>
              <div style={labelStyle}>{label}</div>
              <div
                style={{
                  fontSize: '13px',
                  color: value === '—' ? theme.textMuted : theme.textPrimary,
                  marginTop: '4px',
                }}
              >
                {value}
              </div>
              {by && (
                <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '2px' }}>
                  {by}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Why it was cancelled or rejected, and by whom */}
      {(ret.status === 'cancelled' || ret.status === 'rejected') && (
        <div
          data-testid="return-closed-note"
          style={{
            ...cardStyle,
            background: ret.status === 'rejected' ? theme.dangerBg : theme.bgCanvas,
            border: `1px solid ${ret.status === 'rejected' ? theme.dangerBorder : theme.border}`,
          }}
        >
          <div
            style={{
              ...labelStyle,
              color: ret.status === 'rejected' ? theme.danger : theme.textSecondary,
              marginBottom: '6px',
            }}
          >
            {ret.status === 'rejected' ? 'Rejected' : 'Cancelled'}
            {' · '}
            {fmtDate(ret.status === 'rejected' ? ret.rejected_at : ret.cancelled_at)}
            {(ret.status === 'rejected' ? ret.rejected_by_email : ret.cancelled_by_email) &&
              ` · ${ret.status === 'rejected' ? (ret.rejected_by_email ?? '') : (ret.cancelled_by_email ?? '')}`}
          </div>
          <div style={{ fontSize: '13px', color: theme.textPrimary, whiteSpace: 'pre-wrap' }}>
            {(ret.status === 'rejected' ? ret.rejection_reason : ret.cancellation_reason) ??
              'No reason was given.'}
          </div>
          <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '8px' }}>
            This return took nothing off the project or the purchase order, and its quantity is free
            to be returned again.
          </div>
        </div>
      )}

      {/* Damage description */}
      {ret.return_type === 'damage' && ret.damage_description && (
        <div style={{ ...cardStyle, background: theme.warningBg, border: `1px solid ${theme.warningBorder}` }}>
          <div style={{ ...labelStyle, color: theme.warning, marginBottom: '8px' }}>Damage Report</div>
          <div style={{ fontSize: '13px', color: theme.warning, whiteSpace: 'pre-wrap' }}>
            {ret.damage_description}
          </div>
        </div>
      )}

      {/* Damage photos */}
      {ret.return_type === 'damage' && photos.length > 0 && (
        <div style={cardStyle}>
          <div style={{ ...labelStyle, marginBottom: '12px' }}>Damage Photos ({photos.length})</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
            {photos.map((photo) => (
              <a
                key={photo.id}
                href={photo.download_url ?? '#'}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'block',
                  width: '100px',
                  height: '100px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  border: `1px solid ${theme.border}`,
                  background: theme.bgCanvas,
                  textDecoration: 'none',
                }}
              >
                {photo.download_url ? (
                  <img
                    src={photo.download_url}
                    alt={photo.original_filename}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '10px',
                      color: theme.textMuted,
                      padding: '6px',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: '24px', marginBottom: '4px' }}>🖼</div>
                    {photo.original_filename}
                  </div>
                )}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Responsible employee & deduction */}
      {/* Approver: assign responsible employee (visible on submitted damage returns to finance/HR/admin) */}
      {ret.return_type === 'damage' &&
        ret.status === 'submitted' &&
        can('procurement.po.approve', 'approve') && (
          <div
            style={{
              ...cardStyle,
              border: `2px solid ${theme.accent}`,
              background: theme.accentBg,
            }}
          >
            <div style={{ ...labelStyle, color: theme.accent, marginBottom: '12px' }}>
              Responsible Employee (optional — Finance / HR Decision)
            </div>

            <div
              style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}
            >
              <input
                type="checkbox"
                id="approverHasResponsible"
                checked={hasResponsibleEmployee}
                onChange={(e) => {
                  setHasResponsibleEmployee(e.target.checked)
                  if (!e.target.checked) {
                    setSelectedEmployee(null)
                    setEmployeeSearch('')
                    setDeductionAmount('')
                  }
                }}
                style={{
                  width: '16px',
                  height: '16px',
                  accentColor: theme.accent,
                  cursor: 'pointer',
                }}
              />
              <label
                htmlFor="approverHasResponsible"
                style={{
                  fontSize: '13px',
                  fontWeight: 500,
                  color: theme.textPrimary,
                  cursor: 'pointer',
                }}
              >
                An employee is responsible for this damage
              </label>
            </div>

            {hasResponsibleEmployee && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                {/* Employee search */}
                <div>
                  <div style={{ ...labelStyle, marginBottom: '6px' }}>Responsible Employee *</div>
                  {selectedEmployee ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: `1px solid ${theme.accent}`,
                        background: theme.bgSurface,
                      }}
                    >
                      <div style={{ flex: 1 }}>
                        <div
                          style={{ fontSize: '13px', fontWeight: 500, color: theme.textPrimary }}
                        >
                          {selectedEmployee.first_name} {selectedEmployee.last_name}
                        </div>
                        <div style={{ fontSize: '11px', color: theme.textMuted }}>
                          {selectedEmployee.employee_number}
                          {selectedEmployee.job_title ? ` · ${selectedEmployee.job_title}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEmployee(null)
                          setEmployeeSearch('')
                        }}
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          color: theme.textMuted,
                          fontSize: '16px',
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ) : (
                    <div style={{ position: 'relative' }}>
                      <input
                        value={employeeSearch}
                        onChange={(e) => {
                          setEmployeeSearch(e.target.value)
                          setEmployeeDropdownOpen(true)
                        }}
                        onFocus={() => {
                          setEmployeeDropdownOpen(true)
                        }}
                        placeholder="Search by name or employee number…"
                        style={inputStyle}
                      />
                      {employeeDropdownOpen && employeeResults.length > 0 && (
                        <div
                          style={{
                            position: 'absolute',
                            top: '100%',
                            left: 0,
                            right: 0,
                            zIndex: 50,
                            background: theme.bgSurface,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '8px',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                            maxHeight: '200px',
                            overflowY: 'auto',
                            marginTop: '2px',
                          }}
                        >
                          {employeeResults.map((emp) => (
                            <div
                              key={emp.id}
                              onClick={() => {
                                setSelectedEmployee(emp)
                                setEmployeeSearch('')
                                setEmployeeDropdownOpen(false)
                                setEmployeeResults([])
                              }}
                              style={{
                                padding: '10px 14px',
                                cursor: 'pointer',
                                fontSize: '13px',
                                borderBottom: `1px solid ${theme.border}`,
                              }}
                              onMouseEnter={(e) =>
                                (e.currentTarget.style.background = theme.accentBg)
                              }
                              onMouseLeave={(e) =>
                                (e.currentTarget.style.background = 'transparent')
                              }
                            >
                              <div style={{ fontWeight: 500, color: theme.textPrimary }}>
                                {emp.first_name} {emp.last_name}
                              </div>
                              <div style={{ fontSize: '11px', color: theme.textMuted }}>
                                {emp.employee_number}
                                {emp.job_title ? ` · ${emp.job_title}` : ''}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Deduction amount */}
                <div>
                  <div style={{ ...labelStyle, marginBottom: '6px' }}>
                    Salary Deduction Amount ({ret.currency_code}) *
                  </div>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={deductionAmount}
                    onChange={(e) => {
                      setDeductionAmount(e.target.value)
                    }}
                    placeholder="Auto-filled from assessed loss"
                    style={inputStyle}
                  />
                  <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '4px' }}>
                    Auto-filled from total assessed loss · will apply on next payroll run
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

      {/* Approved: read-only employee deduction card */}
      {ret.return_type === 'damage' && ret.responsible_employee_name && (
        <div
          style={{
            ...cardStyle,
            background:
              ret.deduction_status === 'applied'
                ? theme.successBg
                : ret.deduction_status === 'cancelled'
                  ? theme.bgSurface
                  : theme.warningBg,
            border: `1px solid ${ret.deduction_status === 'applied' ? theme.successBorder : ret.deduction_status === 'cancelled' ? theme.border : theme.warningBorder}`,
          }}
        >
          <div style={{ ...labelStyle, color: theme.warning, marginBottom: '10px' }}>
            Employee Deduction
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <div>
              <div style={labelStyle}>Responsible Employee</div>
              <div
                style={{
                  fontSize: '13px',
                  fontWeight: 500,
                  color: theme.textPrimary,
                  marginTop: '4px',
                }}
              >
                {ret.responsible_employee_name}
              </div>
              <div style={{ fontSize: '11px', color: theme.textMuted }}>
                {ret.responsible_employee_number}
              </div>
            </div>
            <div>
              <div style={labelStyle}>Deduction Amount</div>
              <div
                style={{ fontSize: '15px', fontWeight: 700, color: theme.warning, marginTop: '4px' }}
              >
                {ret.currency_code} {ret.deduction_amount ? fmtNum(ret.deduction_amount) : '—'}
              </div>
            </div>
            <div>
              <div style={labelStyle}>Deduction Status</div>
              <div style={{ marginTop: '4px' }}>
                {ret.deduction_status ? (
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: '10px',
                      fontSize: '11px',
                      fontWeight: 600,
                      background:
                        ret.deduction_status === 'applied'
                          ? theme.successBg
                          : ret.deduction_status === 'cancelled'
                            ? theme.bgCanvas
                            : theme.warningBg,
                      color:
                        ret.deduction_status === 'applied'
                          ? theme.success
                          : ret.deduction_status === 'cancelled'
                            ? theme.textSecondary
                            : theme.warning,
                      border: `1px solid ${ret.deduction_status === 'applied' ? theme.successBorder : ret.deduction_status === 'cancelled' ? theme.borderInput : theme.warningBorder}`,
                    }}
                  >
                    {ret.deduction_status === 'applied'
                      ? 'Applied'
                      : ret.deduction_status === 'cancelled'
                        ? 'Cancelled'
                        : 'Pending — will apply on next payroll run'}
                  </span>
                ) : (
                  <span style={{ fontSize: '12px', color: theme.textMuted }}>No deduction</span>
                )}
                {ret.deduction_status === 'applied' && ret.deduction_applied_at && (
                  <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '4px' }}>
                    Applied {new Date(ret.deduction_applied_at).toLocaleDateString('en-GB')}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notes */}
      {ret.notes && (
        <div style={cardStyle}>
          <div style={{ ...labelStyle, marginBottom: '6px' }}>Notes</div>
          <div style={{ fontSize: '13px', color: theme.textSecondary }}>{ret.notes}</div>
        </div>
      )}

      {/* Items table */}
      <div style={cardStyle}>
        <div style={{ ...labelStyle, marginBottom: '12px' }}>Return Items</div>
        <Table
          columns={itemColumns}
          data={ret.items}
          rowKey="id"
          footerRow={{
            description: 'Total',
            line_total: (
              <span style={{ color: theme.accent }}>
                {ret.currency_code} {fmtNum(ret.total_returned_value)}
              </span>
            ),
          }}
        />
      </div>

      {/* Cancel / reject dialog */}
      <Modal
        open={closing !== null}
        onClose={() => {
          if (!actionLoading) setClosing(null)
        }}
        title={closing === 'reject' ? 'Reject this return?' : 'Cancel this return?'}
        description={
          closing === 'reject'
            ? 'It will not be approved and cannot be undone. The person who raised it sees your reason.'
            : 'It is withdrawn and cannot be undone; you can raise a new return if it is needed after all.'
        }
        size="sm"
        footer={
          <>
            <ActionButton
              variant="outline"
              disabled={actionLoading}
              onClick={() => {
                setClosing(null)
              }}
            >
              {closing === 'reject' ? 'Back' : 'Keep return'}
            </ActionButton>
            <ActionButton
              variant="danger"
              loading={actionLoading}
              disabled={closing === 'reject' && closeReason.trim() === ''}
              onClick={() => void doClose()}
            >
              {closing === 'reject' ? 'Reject return' : 'Cancel return'}
            </ActionButton>
          </>
        }
      >
        <Textarea
          field
          label={closing === 'reject' ? 'Reason (required)' : 'Reason (optional)'}
          placeholder={
            closing === 'reject' ? 'Why is this return refused?' : 'Why is it being cancelled?'
          }
          value={closeReason}
          rows={3}
          disabled={actionLoading}
          onChange={(e) => {
            setCloseReason(e.target.value.slice(0, CLOSE_REASON_MAX))
          }}
        />
      </Modal>

      {/* Credit modal */}
      {showCreditModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9200,
            background: 'rgba(8,14,32,0.55)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: theme.bgSurface,
              borderRadius: '12px',
              padding: '24px',
              width: '100%',
              maxWidth: '420px',
              border: `1px solid ${theme.border}`,
              boxShadow: '0 24px 64px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                fontSize: '16px',
                fontWeight: 700,
                color: theme.textPrimary,
                marginBottom: '8px',
              }}
            >
              Mark as Credited
            </div>
            <div style={{ fontSize: '13px', color: theme.textMuted, marginBottom: '16px' }}>
              Confirm that the vendor has issued a credit note for{' '}
              <strong>
                {ret.currency_code} {fmtNum(ret.total_returned_value)}
              </strong>
              .
            </div>
            <label style={{ ...labelStyle, marginBottom: '6px', display: 'block' }}>
              Vendor Credit Note Reference (optional)
            </label>
            <input
              value={creditRef}
              onChange={(e) => {
                setCreditRef(e.target.value)
              }}
              placeholder="e.g. CN-2024-001"
              style={inputStyle}
            />
            <div
              style={{
                display: 'flex',
                gap: '10px',
                marginTop: '20px',
                justifyContent: 'flex-end',
              }}
            >
              <ActionButton
                variant="outline"
                onClick={() => {
                  setShowCreditModal(false)
                }}
              >
                Cancel
              </ActionButton>
              <ActionButton variant="solid" loading={actionLoading} onClick={() => void doCredit()}>
                Confirm Credit
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
