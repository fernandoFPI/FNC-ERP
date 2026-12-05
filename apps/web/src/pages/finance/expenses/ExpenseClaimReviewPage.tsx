import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../../theme/ThemeContext'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import { Textarea } from '../../../components/ui/Textarea'
import { ActionButton } from '../../../components/ui/ActionButton'
import { AmountDisplay } from '../../../components/ui/AmountDisplay'
import { EntityAttachments } from '../../../components/inventory/EntityAttachments'
import {
  DepartmentReviewNotice,
  type DepartmentReviewView,
} from '../../../components/procurement/DepartmentReviewNotice'
import { api } from '../../../lib/axios'
import { cityOptionLabel } from '../../../lib/cityOption'
import {
  ApprovalNotesCard,
  type ApprovalNote,
} from '../../../components/approval/ApprovalNotesCard'
import { useToastStore } from '../../../store/toastStore'

// "Assign to department" for an expense claim (migration 339, playbook #143): the page of the EMPLOYEE a claim was handed to.
// They usually hold no finance permission at all, and /finance needs finance.accounts.view, so this page lives outside it
// (like /my-advances) and the server's assignment is the only gate: the claim is readable by them only while their review is
// pending. They approve (it goes back to the approver for the final approval) or reject it outright with a reason.

interface ReviewLine {
  id: string
  line_number: number
  expense_date: string
  category_name: string | null
  description: string | null
  amount: number
  currency_code: string
}

interface ReviewClaim {
  id: string
  claim_number: string
  employee_name: string
  description: string | null
  total_amount: number
  currency_code: string
  status: string
  notes: string | null
  project_code: string | null
  project_name: string | null
  branch_name?: string | null
  branch_city?: string | null
  department_review: DepartmentReviewView | null
  can_decide_department: boolean
  // Notes approvers left when they approved (migration 348), oldest first.
  approval_notes?: ApprovalNote[]
  lines: ReviewLine[]
}

const serverMessage = (err: unknown, fallback: string): string => {
  const apiError = err as { response?: { data?: { error?: { message?: string } } } }
  return apiError.response?.data?.error?.message ?? fallback
}

type Outcome = 'approved' | 'rejected' | null

export default function ExpenseClaimReviewPage() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const { id } = useParams<{ id: string }>()
  const addToast = useToastStore((s) => s.addToast)
  const [claim, setClaim] = useState<ReviewClaim | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  // What the person just did here: afterwards the claim is no longer theirs to open, so the page says what happened.
  const [outcome, setOutcome] = useState<Outcome>(null)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const res = await api.get<ReviewClaim>(`/finance/expense-claims/${id}`)
      setClaim(res.data)
    } catch {
      // not (or no longer) assigned to them: the page says so below
      setClaim(null)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  async function decide(kind: 'approved' | 'rejected') {
    if (!id) return
    setActing(true)
    try {
      if (kind === 'approved') {
        await api.post(`/finance/expense-claims/${id}/department-review/approve`, {})
        addToast({ type: 'success', message: t('deptReview.approvedToast') })
      } else {
        await api.post(`/finance/expense-claims/${id}/reject`, { reason: reason.trim() })
        addToast({ type: 'success', message: t('deptReview.rejectedToast') })
      }
      setOutcome(kind)
      setClaim(null)
    } catch (err) {
      addToast({ type: 'error', message: serverMessage(err, t('deptReview.actionFailed')) })
    } finally {
      setActing(false)
    }
  }

  const cardText: React.CSSProperties = {
    fontSize: '13px',
    color: theme.textPrimary,
    lineHeight: 1.5,
  }
  const th: React.CSSProperties = {
    textAlign: 'start',
    padding: '8px 10px',
    fontSize: '12px',
    fontWeight: 600,
    color: theme.textSecondary,
    borderBottom: `1px solid ${theme.border}`,
  }
  const td: React.CSSProperties = {
    padding: '8px 10px',
    fontSize: '13px',
    color: theme.textPrimary,
    borderBottom: `1px solid ${theme.border}`,
    verticalAlign: 'top',
  }

  if (loading) {
    return (
      <div style={{ padding: '24px', color: theme.textSecondary }}>
        {t('deptReview.claim.loading')}
      </div>
    )
  }

  // Nothing to review: just decided here, or it is not (or no longer) assigned to this person.
  if (!claim) {
    return (
      <div style={{ padding: '24px', maxWidth: '720px' }}>
        <PageHeader title={t('deptReview.claim.title')} />
        <Card padding="md">
          <p style={cardText} role="status">
            {outcome === 'approved'
              ? t('deptReview.claim.doneApproved')
              : outcome === 'rejected'
                ? t('deptReview.claim.doneRejected')
                : t('deptReview.claim.notYours')}
          </p>
          <div style={{ marginTop: '12px' }}>
            <ActionButton
              variant="outline"
              onClick={() => {
                navigate('/dashboard')
              }}
            >
              {t('deptReview.claim.backToDashboard')}
            </ActionButton>
          </div>
        </Card>
      </div>
    )
  }

  const canDecide = claim.can_decide_department && claim.status === 'submitted'
  return (
    <div style={{ padding: '24px', maxWidth: '960px' }}>
      <PageHeader
        title={t('deptReview.claim.titleFor', { number: claim.claim_number })}
        subtitle={`${claim.employee_name} · ${claim.currency_code}`}
      />

      <DepartmentReviewNotice
        review={claim.department_review}
        canAssign={false}
        canDecide={canDecide}
        onWithdraw={() => undefined}
        onReassign={() => undefined}
      />

      <Card padding="md">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 32px', marginBottom: '12px' }}>
          <div>
            <div style={{ fontSize: '11px', color: theme.textSecondary }}>
              {t('deptReview.claim.total')}
            </div>
            <AmountDisplay amount={claim.total_amount} currency={claim.currency_code} size="lg" />
          </div>
          {claim.project_code && (
            <div>
              <div style={{ fontSize: '11px', color: theme.textSecondary }}>
                {t('deptReview.claim.project')}
              </div>
              <div style={cardText}>
                {claim.project_code}
                {claim.project_name ? ` · ${claim.project_name}` : ''}
              </div>
            </div>
          )}
          {claim.branch_name && (
            <div>
              <div style={{ fontSize: '11px', color: theme.textSecondary }}>
                {t('fin.expDetail.city')}
              </div>
              <div style={cardText}>
                {cityOptionLabel({ name: claim.branch_name, city: claim.branch_city })}
              </div>
            </div>
          )}
        </div>
        {claim.description && (
          <p style={{ ...cardText, marginBottom: '8px' }}>{claim.description}</p>
        )}
        {claim.notes && (
          <p style={{ ...cardText, color: theme.textSecondary, marginBottom: '8px' }}>
            {claim.notes}
          </p>
        )}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={th}>#</th>
                <th style={th}>{t('deptReview.claim.date')}</th>
                <th style={th}>{t('deptReview.claim.category')}</th>
                <th style={th}>{t('deptReview.claim.description')}</th>
                <th style={{ ...th, textAlign: 'end' }}>{t('deptReview.claim.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {claim.lines.map((l) => (
                <tr key={l.id}>
                  <td style={td}>{l.line_number}</td>
                  <td style={td}>{l.expense_date}</td>
                  <td style={td}>{l.category_name ?? '—'}</td>
                  <td style={td}>{l.description ?? '—'}</td>
                  <td style={{ ...td, textAlign: 'end' }}>
                    <AmountDisplay amount={Number(l.amount)} currency={l.currency_code} size="sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ApprovalNotesCard notes={claim.approval_notes} style={{ marginTop: '16px' }} />

      {/* The receipts, read only: the attachment query is scoped to the claim's company and asks for no finance permission, so the
          person reviewing can check them even though they cannot open the finance claim page. */}
      <div style={{ marginTop: '16px' }}>
        <EntityAttachments
          entityType="expense_claim"
          entityId={claim.id}
          readOnly
          title={t('fin.expDetail.receipts')}
          emptyMessage={t('fin.expDetail.noReceiptsAttached')}
          groupBy={[
            { match: 'expense_claim', title: t('fin.expDetail.sharedReceiptWholeClaim') },
            { match: 'expense_claim_line', title: t('fin.expDetail.perLineReceipts') },
          ]}
        />
      </div>

      {canDecide && (
        <Card padding="md" style={{ marginTop: '16px' }}>
          {rejecting ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Textarea
                field
                autoFocus
                label={t('deptReview.claim.reasonLabel')}
                placeholder={t('deptReview.claim.reasonPlaceholder')}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                }}
                rows={3}
              />
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                <ActionButton
                  variant="outline"
                  disabled={acting}
                  onClick={() => {
                    setRejecting(false)
                    setReason('')
                  }}
                >
                  {t('deptReview.cancel')}
                </ActionButton>
                <ActionButton
                  variant="danger"
                  loading={acting}
                  disabled={!reason.trim() || acting}
                  onClick={() => void decide('rejected')}
                >
                  {t('deptReview.claim.confirmReject')}
                </ActionButton>
              </div>
            </div>
          ) : (
            <div
              style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}
            >
              <ActionButton
                variant="outline"
                disabled={acting}
                onClick={() => {
                  setRejecting(true)
                }}
              >
                {t('deptReview.rejectReview')}
              </ActionButton>
              <ActionButton
                variant="solid"
                loading={acting}
                onClick={() => void decide('approved')}
              >
                {t('deptReview.approveReview')}
              </ActionButton>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
