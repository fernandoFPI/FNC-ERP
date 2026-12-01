import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { ActionButton } from '../ui/ActionButton'

// "Assign to department" (migration 339, playbook #143): what the page says about the review. Shared by the requisition page
// and the expense claim page, which both read the same shape from the server. It shows who has it and what happens next;
// every rule (who may assign, withdraw or decide) is decided by the server and arrives as the three booleans.

export interface DepartmentReviewView {
  employee_id: string
  employee_name?: string | null
  status: string
  assigned_by_name?: string | null
  assigned_at?: string | null
  decided_at?: string | null
  note?: string | null
}

interface Props {
  review: DepartmentReviewView | null | undefined
  /** The caller may assign, withdraw or reassign (the approvers). */
  canAssign: boolean
  /** The caller is the assigned employee and has not decided yet. */
  canDecide: boolean
  busy?: boolean
  onWithdraw: () => void
  onReassign: () => void
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  // The server sends a full timestamp (timestamptz), shown as a date in the browser's own format.
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString()
}

export function DepartmentReviewNotice({
  review,
  canAssign,
  canDecide,
  busy = false,
  onWithdraw,
  onReassign,
}: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  if (!review) return null
  const name = review.employee_name ?? ''
  const by = review.assigned_by_name ?? ''
  const pending = review.status === 'pending'

  const tone = pending ? theme.warning : theme.success
  return (
    <div
      role="status"
      data-testid="department-review-notice"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '10px 16px',
        padding: '12px 16px',
        marginBottom: '12px',
        borderRadius: '12px',
        border: `1px solid ${tone}`,
        background: `${tone}14`,
      }}
    >
      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
        <div
          style={{
            fontSize: '11px',
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: theme.textSecondary,
            marginBottom: '2px',
          }}
        >
          {t('deptReview.heading')}
        </div>
        <div style={{ fontSize: '13px', color: theme.textPrimary, lineHeight: 1.5 }}>
          {pending
            ? canDecide
              ? t('deptReview.pendingForAssignee', { by })
              : t('deptReview.pendingForApprover', { name, by })
            : t('deptReview.approvedBy', { name, date: shortDate(review.decided_at) })}
        </div>
        {!pending && review.note && (
          <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '4px' }}>
            {t('deptReview.approvedNote', { note: review.note })}
          </div>
        )}
      </div>
      {pending && canAssign && (
        <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
          <ActionButton size="sm" variant="outline" onClick={onReassign} disabled={busy}>
            {t('deptReview.reassign')}
          </ActionButton>
          <ActionButton size="sm" variant="outline" onClick={onWithdraw} loading={busy}>
            {t('deptReview.withdraw')}
          </ActionButton>
        </div>
      )}
    </div>
  )
}
