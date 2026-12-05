import i18n, { enumLabel, tlh } from '../../../i18n'
import { useTranslation } from 'react-i18next'
import { Fragment, useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTheme } from '../../../theme/ThemeContext'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { Badge } from '../../../components/ui/Badge'
import { AmountDisplay } from '../../../components/ui/AmountDisplay'
import { SearchableSelect } from '../../../components/ui/SearchableSelect'
import { LineItemEditor, type LineItemField } from '../../../components/ui/LineItemEditor'
import { api } from '../../../lib/axios'
import { usePermission } from '../../../hooks/usePermission'
import { useToastStore } from '../../../store/toastStore'
import { advanceStatusLabel } from '../../../lib/advanceStatus'
import { IssueAdvanceModal } from '../../../components/finance/IssueAdvanceModal'
import { MyAdvanceModal } from '../../../components/finance/MyAdvanceModal'
import { PrintPreviewModal } from '../../../components/finance/PrintPreviewModal'
import { buildAdvanceHTML } from '../../../lib/advanceHtml'
import { useCompany } from '../../../hooks/useCompany'
import { ApprovalNoteField } from '../../../components/approval/ApprovalNoteField'
import {
  ApprovalNotesCard,
  type ApprovalNote,
} from '../../../components/approval/ApprovalNotesCard'
import { noteToSend } from '../../../lib/approvalNote'

interface Settlement {
  id: string
  settlement_number: string
  settlement_date: string
  description: string | null
  total_amount: number
  currency_code: string
  status: string
  line_count: number
  rejection_reason: string | null
}

interface Return {
  id: string
  return_number: string
  return_date: string
  amount: number
  currency_code: string
  cash_account_id: string
  description: string | null
  status: string
}

interface LedgerEntry {
  type: 'issuance' | 'settlement' | 'return'
  ref_id: string
  reference: string
  date: string
  amount: number
  description: string | null
  running_balance: number
}

interface Advance {
  id: string
  advance_number: string
  employee_name: string
  purpose: string | null
  project_id: string | null
  cost_center_id: string | null
  amount: number
  settled_amount: number
  returned_amount: number
  outstanding_amount: number
  currency_code: string
  status: string
  cash_account_id: string
  advance_account_id: string
  notes: string | null
  rejection_reason: string | null
  void_reason: string | null
  journal_entry_id: string | null
  created_at: string
  submitted_at: string | null
  approved_at: string | null
  // Paid out by the cashbox handler (after the manager's approval), and from which cashbox.
  issued_at?: string | null
  cashbox_name?: string | null
  // Chosen by whoever paid it out (not by the approving manager); what settlements of this advance are booked against.
  cost_center_code?: string | null
  cost_center_name?: string | null
  project_code?: string | null
  project_name?: string | null
  // The filer (or an admin) may correct and resend a rejected request; the server decides.
  can_revise?: boolean
  // Notes approvers left when they approved (migration 348), oldest first. Absent on an older server.
  approval_notes?: ApprovalNote[]
  settlements: Settlement[]
  returns: Return[]
}

interface GLAccount {
  id: string
  code: string
  name: string
}
interface CostCenter {
  id: string
  code: string
  name: string
  is_active?: boolean
}
interface Project {
  id: string
  code: string
  name: string
}
interface Category {
  id: string
  name: string
  gl_account_id: string | null
  is_project_related: boolean
}
interface PendingPOLine {
  id: string
  description: string
  total_price: number
  po_id: string
  po_number: string
  gl_account_id?: string | null
  cost_center_id?: string | null
  account_code: string | null
  account_name: string | null
  // Why the line cannot be posted yet, from the server (null = it can). A header account such as 1000 Assets makes the
  // database refuse the settlement, so those lines are held back here and can be changed in place (playbook #91).
  account_problem?: 'missing' | 'not_found' | 'not_postable' | null
  cost_center_code: string | null
  cost_center_name: string | null
  cost_center_problem?: 'missing' | 'not_found' | null
  project_code: string | null
  project_name: string | null
}

// The server's own sentence for a refusal, else a fallback: the shared client shows nothing on error, so a handler that
// does not toast leaves a refused action looking like a dead button (the settlement used to fail this way).
const serverMessage = (err: unknown, fallback: string): string => {
  const apiError = err as { response?: { data?: { error?: { message?: string } } } }
  return apiError.response?.data?.error?.message ?? fallback
}

const lineHasProblem = (l: PendingPOLine): boolean => !!l.account_problem || !!l.cost_center_problem

const STATUS_BADGE: Record<string, 'neutral' | 'info' | 'success' | 'danger' | 'warning'> = {
  draft: 'neutral',
  pending_approval: 'info',
  pending_issue: 'warning',
  submitted: 'info',
  approved: 'warning',
  partially_settled: 'warning',
  settled: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
}

const FLOW = ['draft', 'pending_approval', 'pending_issue', 'approved', 'settled']

interface LineForm {
  line_date: string
  gl_account_id: string
  category_id: string
  category_name: string
  project_id: string
  cost_center_id: string
  description: string
  amount: string
}

const emptyLine = (): LineForm => ({
  line_date: new Date().toISOString().slice(0, 10),
  gl_account_id: '',
  category_id: '',
  category_name: '',
  project_id: '',
  cost_center_id: '',
  description: '',
  amount: '',
})

interface ReturnForm {
  return_date: string
  amount: string
  cash_account_id: string
  description: string
}

const LEDGER_TYPE_LABEL: Record<LedgerEntry['type'], string> = {
  get issuance() { return i18n.t('fin.advDetail.issuance', { defaultValue: "Issuance" }) },
  get settlement() { return i18n.t('fin.advDetail.settlement', { defaultValue: "Settlement" }) },
  get return() { return i18n.t('fin.advDetail.return', { defaultValue: "Return" }) },
}

export default function EmployeeAdvanceDetail() {
  const { t } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const { can } = usePermission()
  const canEdit = can('finance.advances.edit', 'edit')
  const canApprove = can('finance.advances.approve', 'approve')
  // The cashbox handler: pays an approved advance out of a cashbox of their choice.
  const canIssue = can('finance.petty_cash.edit', 'edit')
  // Changing the GL account / cost center of a pending line: the same gate as the PO page's own account picker.
  const canClassify = can('finance.ap.approve', 'approve')
  // The postable-only account list serves both the line editor (canClassify) and the manual settlement form (canEdit).
  const needsPostableAccounts = canClassify || canEdit
  const addToast = useToastStore((s) => s.addToast)
  const [showIssue, setShowIssue] = useState(false)
  const [showRevise, setShowRevise] = useState(false)
  const [showPrint, setShowPrint] = useState(false)
  const { activeCompany } = useCompany()
  const [advance, setAdvance] = useState<Advance | null>(null)
  const [glAccounts, setGlAccounts] = useState<GLAccount[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [showReject, setShowReject] = useState(false)
  const [showApprove, setShowApprove] = useState(false)
  // The optional note typed in the approve dialog (migration 348); emptied every time the dialog opens.
  const [approveNote, setApproveNote] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [showSettlementForm, setShowSettlementForm] = useState(false)
  const [lines, setLines] = useState<LineForm[]>([emptyLine()])
  const [settlementDescription, setSettlementDescription] = useState('')
  const [savingSettlement, setSavingSettlement] = useState(false)
  const [rejectingSettlementId, setRejectingSettlementId] = useState<string | null>(null)
  const [settlementRejectReason, setSettlementRejectReason] = useState('')
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [showReturnForm, setShowReturnForm] = useState(false)
  const [returnForm, setReturnForm] = useState<ReturnForm>({
    return_date: new Date().toISOString().slice(0, 10),
    amount: '',
    cash_account_id: '',
    description: '',
  })
  const [savingReturn, setSavingReturn] = useState(false)
  const [showVoid, setShowVoid] = useState(false)
  const [voidReason, setVoidReason] = useState('')
  const [pendingPOLines, setPendingPOLines] = useState<PendingPOLine[]>([])
  const [selectedPOLineIds, setSelectedPOLineIds] = useState<Set<string>>(new Set())
  const [bundling, setBundling] = useState(false)
  // Only accounts a settlement can post to (active and not a header account), for the line editor.
  const [postableAccounts, setPostableAccounts] = useState<GLAccount[]>([])
  const [editingLine, setEditingLine] = useState<{
    lineId: string
    accountId: string
    costCenterId: string
  } | null>(null)
  const [savingAccounting, setSavingAccounting] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const [advRes, glRes, ccRes, projRes, catRes, ledgerRes, poLinesRes] = await Promise.all([
        api.get<Advance>(`/finance/advances/${id}`),
        api.get<GLAccount[]>('/finance/accounts?limit=500'),
        api.get<CostCenter[]>('/finance/cost-centers'),
        api.get<{ data: { id: string; code: string; name: string }[] }>('/projects', {
          params: { limit: 500 },
        }),
        api.get<Category[]>('/finance/expense-claims/categories'),
        api.get<LedgerEntry[]>(`/finance/advances/${id}/ledger`),
        api.get<PendingPOLine[]>(`/finance/advances/${id}/pending-po-lines`),
      ])
      // The accounts an editor may offer (postable and active), fetched only for someone who can use it.
      if (needsPostableAccounts) {
        const postableRes = await api.get<GLAccount[]>(
          '/finance/accounts?is_postable=true&is_active=true',
        )
        setPostableAccounts(postableRes.data)
      }
      setAdvance(advRes.data)
      setGlAccounts(glRes.data)
      setCostCenters(ccRes.data)
      setProjects(projRes.data.data)
      setCategories(catRes.data)
      setLedger(ledgerRes.data)
      setPendingPOLines(poLinesRes.data)
      setSelectedPOLineIds(new Set())
      setEditingLine(null)
    } catch {
      /* handled */
    } finally {
      setLoading(false)
    }
  }, [id, needsPostableAccounts])

  useEffect(() => {
    void load()
  }, [load])

  // True when the server accepted it, so the approve dialog can stay open (with the note) when it refuses.
  async function act(action: string, body?: Record<string, unknown>): Promise<boolean> {
    if (!id) return false
    setActing(true)
    try {
      await api.post(`/finance/advances/${id}/${action}`, body ?? {})
      void load()
      return true
    } catch (err: unknown) {
      // Show the server's reason: a refused approval or void used to leave a button that seemed to do nothing.
      const apiError = err as { response?: { data?: { error?: { message?: string } } } }
      addToast({
        type: 'error',
        message: apiError.response?.data?.error?.message ?? t('fin.advRequest.actionFailed'),
      })
      return false
    } finally {
      setActing(false)
    }
  }

  async function actOnSettlement(settlementId: string, action: string, body?: Record<string, unknown>) {
    setActing(true)
    try {
      await api.post(`/finance/advances/settlements/${settlementId}/${action}`, body ?? {})
      void load()
    } catch (err: unknown) {
      // Submit, approve and reject used to swallow a refusal (an approval onto a header account came back as a bare 500
      // that nobody saw): show the server's reason.
      addToast({ type: 'error', message: serverMessage(err, t('fin.advRequest.actionFailed')) })
    } finally {
      setActing(false)
    }
  }

  async function actOnReturn(returnId: string, action: string, body?: Record<string, unknown>) {
    setActing(true)
    try {
      await api.post(`/finance/advances/returns/${returnId}/${action}`, body ?? {})
      void load()
    } catch {
      /* handled */
    } finally {
      setActing(false)
    }
  }

  function openReturnForm() {
    setReturnForm({
      return_date: new Date().toISOString().slice(0, 10),
      amount: '',
      cash_account_id: advance?.cash_account_id ?? '',
      description: '',
    })
    setShowReturnForm(true)
  }

  async function handleCreateReturn() {
    if (!id || !returnForm.amount) return
    setSavingReturn(true)
    try {
      await api.post('/finance/advances/returns', {
        advance_id: id,
        return_date: returnForm.return_date,
        amount: Number(returnForm.amount),
        cash_account_id: returnForm.cash_account_id || undefined,
        description: returnForm.description || undefined,
      })
      setShowReturnForm(false)
      void load()
    } catch {
      /* handled */
    } finally {
      setSavingReturn(false)
    }
  }

  function updateLine(i: number, field: keyof LineForm, value: string) {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, [field]: value } : l)))
  }

  function applyCategory(i: number, catId: string) {
    const cat = categories.find((c) => c.id === catId)
    setLines((ls) =>
      ls.map((l, idx) =>
        idx === i
          ? {
              ...l,
              category_id: catId,
              category_name: cat?.name ?? '',
              gl_account_id: cat?.gl_account_id ?? l.gl_account_id,
            }
          : l,
      ),
    )
  }

  function lineIsProjectRequired(line: LineForm): boolean {
    const cat = categories.find((c) => c.id === line.category_id)
    return cat?.is_project_related ?? false
  }

  const linesValid =
    lines.length > 0 &&
    lines.every(
      (l) =>
        l.gl_account_id &&
        l.cost_center_id &&
        l.description &&
        Number(l.amount) > 0 &&
        (!lineIsProjectRequired(l) || l.project_id),
    )

  async function handleCreateSettlement() {
    if (!id || !linesValid) return
    setSavingSettlement(true)
    try {
      await api.post('/finance/advances/settlements', {
        advance_id: id,
        description: settlementDescription || undefined,
        lines: lines.map((l) => ({
          line_date: l.line_date,
          gl_account_id: l.gl_account_id,
          category_id: l.category_id || undefined,
          category_name: l.category_name || undefined,
          project_id: l.project_id || undefined,
          cost_center_id: l.cost_center_id,
          description: l.description,
          amount: Number(l.amount),
        })),
      })
      setShowSettlementForm(false)
      setLines([emptyLine()])
      setSettlementDescription('')
      void load()
    } catch (err: unknown) {
      // the form stays open with what was typed, and says why
      addToast({
        type: 'error',
        message: serverMessage(err, t('fin.advDetail.couldNotCreateSettlement')),
      })
    } finally {
      setSavingSettlement(false)
    }
  }

  function togglePOLine(lineId: string) {
    // A line the server says cannot be posted (a header account, no account, no cost center) cannot be ticked: it would only
    // be refused. Fix it with "Change" first.
    const line = pendingPOLines.find((l) => l.id === lineId)
    if (line && lineHasProblem(line)) return
    setSelectedPOLineIds((prev) => {
      const next = new Set(prev)
      if (next.has(lineId)) next.delete(lineId)
      else next.add(lineId)
      return next
    })
  }

  async function handleBundleSettlement() {
    if (!id || selectedPOLineIds.size === 0) return
    setBundling(true)
    try {
      await api.post('/finance/advances/settlements', {
        advance_id: id,
        po_line_ids: Array.from(selectedPOLineIds),
      })
      void load()
    } catch (err: unknown) {
      // This used to be swallowed: a refused settlement looked like a dead button and the reason was only in the browser's
      // Network tab. The selection stays so nothing has to be ticked again.
      addToast({
        type: 'error',
        message: serverMessage(err, t('fin.advDetail.couldNotCreateSettlement')),
      })
    } finally {
      setBundling(false)
    }
  }

  function openAccountingEditor(line: PendingPOLine) {
    setEditingLine({
      lineId: line.id,
      // a header or missing account is not offered back as the starting choice: the person has to pick a real one
      accountId: line.account_problem ? '' : (line.gl_account_id ?? ''),
      costCenterId: line.cost_center_problem ? '' : (line.cost_center_id ?? ''),
    })
  }

  async function handleSaveAccounting() {
    if (!id || !editingLine?.accountId || !editingLine.costCenterId) return
    setSavingAccounting(true)
    try {
      const res = await api.put<PendingPOLine | null>(
        `/finance/advances/${id}/po-lines/${editingLine.lineId}/accounting`,
        { gl_account_id: editingLine.accountId, cost_center_id: editingLine.costCenterId },
      )
      const fresh = res.data
      if (fresh) {
        setPendingPOLines((prev) => prev.map((l) => (l.id === fresh.id ? { ...l, ...fresh } : l)))
        setEditingLine(null)
      } else {
        void load()
      }
      addToast({ type: 'success', message: t('fin.advDetail.accountingSaved') })
    } catch (err: unknown) {
      // the editor stays open with what was chosen, and says why
      addToast({
        type: 'error',
        message: serverMessage(err, t('fin.advDetail.accountingCouldNotSave')),
      })
    } finally {
      setSavingAccounting(false)
    }
  }

  const inputStyle = {
    background: theme.bgSurface,
    border: `1px solid ${theme.border}`,
    borderRadius: '6px',
    padding: '5px 8px',
    fontSize: '12px',
    color: theme.textPrimary,
    fontFamily: 'inherit',
    width: '100%',
    boxSizing: 'border-box' as const,
  }
  const labelStyle = {
    fontSize: '11px',
    color: theme.textMuted,
    marginBottom: '3px',
    display: 'block' as const,
  }

  if (loading) return <div style={{ padding: '24px', color: theme.textMuted }}>{t('fin.advDetail.loading')}</div>
  if (!advance)
    return <div style={{ padding: '24px', color: theme.textMuted }}>{t('fin.advDetail.advanceNotFound')}</div>

  const canSettle = ['approved', 'partially_settled'].includes(advance.status)
  // An advance that is approved but not yet paid out can be cancelled (nothing to reverse); an issued one only while
  // nothing has been settled or returned against it.
  const canVoid =
    advance.status === 'pending_issue' ||
    (advance.status === 'approved' &&
      Number(advance.settled_amount) === 0 &&
      Number(advance.returned_amount) === 0)
  const stepStatus = ['partially_settled', 'settled'].includes(advance.status)
    ? 'settled'
    : advance.status
  const stepIdx = FLOW.indexOf(stepStatus)
  const totalLines = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0)
  const selectedPOTotal = pendingPOLines
    .filter((l) => selectedPOLineIds.has(l.id))
    .reduce((s, l) => s + Number(l.total_price), 0)

  const lineFields: LineItemField<LineForm>[] = [
    {
      key: 'line_date',
      label: t('fin.advDetail.date'),
      width: '120px',
      render: (line, i) => (
        <input
          type="date"
          style={inputStyle}
          value={line.line_date}
          onChange={(e) => {
            updateLine(i, 'line_date', e.target.value)
          }}
        />
      ),
    },
    {
      key: 'category_id',
      label: t('fin.advDetail.category'),
      width: '150px',
      render: (line, i) => (
        <select
          style={inputStyle}
          value={line.category_id}
          onChange={(e) => {
            applyCategory(i, e.target.value)
          }}
        >
          <option value="">{t('fin.advDetail.category2')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.is_project_related ? ' *' : ''}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: 'gl_account_id',
      label: t('fin.advDetail.glAccount'),
      width: '170px',
      render: (line, i) => (
        <select
          style={inputStyle}
          value={line.gl_account_id}
          onChange={(e) => {
            updateLine(i, 'gl_account_id', e.target.value)
          }}
        >
          <option value="">{t('fin.advDetail.account')}</option>
          {/* only accounts a journal can post to: the whole chart used to be listed here, header accounts included */}
          {postableAccounts.map((g) => (
            <option key={g.id} value={g.id}>
              {g.code} · {g.name}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: 'project_id',
      label: t('fin.advDetail.project'),
      width: '160px',
      render: (line, i) => (
        <select
          style={{
            ...inputStyle,
            borderColor: lineIsProjectRequired(line) && !line.project_id ? theme.danger : theme.border,
          }}
          value={line.project_id}
          onChange={(e) => {
            updateLine(i, 'project_id', e.target.value)
          }}
        >
          <option value="">{lineIsProjectRequired(line) ? t('fin.advDetail.required') : t('fin.advDetail.none')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: 'cost_center_id',
      label: t('fin.advDetail.costCenter'),
      width: '150px',
      render: (line, i) => (
        <select
          style={inputStyle}
          value={line.cost_center_id}
          onChange={(e) => {
            updateLine(i, 'cost_center_id', e.target.value)
          }}
        >
          <option value="">{t('fin.advDetail.required')}</option>
          {costCenters
            .filter((c) => c.is_active !== false)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
        </select>
      ),
    },
    {
      key: 'description',
      label: t('fin.advDetail.description'),
      width: '160px',
      render: (line, i) => (
        <input
          style={inputStyle}
          value={line.description}
          onChange={(e) => {
            updateLine(i, 'description', e.target.value)
          }}
          placeholder={t('fin.advDetail.whatWasThisFor')}
        />
      ),
    },
    {
      key: 'amount',
      label: t('fin.advDetail.amount'),
      width: '100px',
      render: (line, i) => (
        <input
          type="number"
          style={{ ...inputStyle, textAlign: 'end' }}
          value={line.amount}
          min="0.01"
          step="0.01"
          onChange={(e) => {
            updateLine(i, 'amount', e.target.value)
          }}
          placeholder="0.00"
        />
      ),
    },
  ]

  return (
    <div style={{ padding: '24px' }}>
      <PageHeader
        title={advance.advance_number}
        subtitle={`${advance.employee_name} · ${advance.currency_code}`}
        actions={
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <Badge variant={STATUS_BADGE[advance.status] ?? 'neutral'}>
              {advanceStatusLabel(advance.status)}
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                navigate(-1)
              }}
            >
              {t('fin.advDetail.back')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setShowPrint(true)
              }}
            >
              {t('fin.advRequest.print')}
            </Button>
            {canEdit && advance.status === 'draft' && (
              <Button variant="primary" size="sm" onClick={() => void act('submit')} disabled={acting}>
                {t('fin.advDetail.submitForApproval')}
              </Button>
            )}
            {advance.status === 'pending_approval' && (
              <>
                {canApprove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowReject(true)
                    }}
                  >
                    {t('fin.advDetail.reject')}
                  </Button>
                )}
                {canApprove && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setApproveNote('')
                      setShowApprove(true)
                    }}
                    disabled={acting}
                  >
                    {t('fin.advDetail.approve')}
                  </Button>
                )}
              </>
            )}
            {advance.status === 'pending_issue' && canIssue && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setShowIssue(true)
                }}
                disabled={acting}
              >
                {t('fin.advRequest.issueCash')}
              </Button>
            )}
            {advance.status === 'rejected' && advance.can_revise && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setShowRevise(true)
                }}
              >
                {t('fin.advRequest.editResubmit')}
              </Button>
            )}
            {canEdit && canSettle && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setShowSettlementForm(true)
                }}
              >
                {t('fin.advDetail.newSettlement')}
              </Button>
            )}
            {canEdit && canSettle && (
              <Button variant="secondary" size="sm" onClick={openReturnForm}>
                {t('fin.advDetail.newReturn')}
              </Button>
            )}
            {canEdit && canVoid && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setShowVoid(true)
                }}
              >
                {t('fin.advDetail.voidAdvance')}
              </Button>
            )}
          </div>
        }
      />

      {/* Progress stepper */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '24px', overflowX: 'auto' }}>
        {FLOW.map((step, i) => {
          const done = i < stepIdx
          const current = i === stepIdx
          return (
            <div key={step} style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: '90px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}>
                <div
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: done ? '#22c55e' : current ? theme.accent : theme.border,
                    color: done || current ? '#fff' : theme.textMuted,
                    fontSize: '11px',
                    fontWeight: 700,
                  }}
                >
                  {done ? '✓' : i + 1}
                </div>
                <span
                  style={{
                    fontSize: '10px',
                    color: current ? theme.accent : done ? '#22c55e' : theme.textMuted,
                    marginTop: '4px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {advanceStatusLabel(step)}
                </span>
              </div>
              {i < FLOW.length - 1 && (
                <div
                  style={{
                    flex: 1,
                    height: '2px',
                    background: done ? '#22c55e' : theme.border,
                    margin: '0 2px',
                    minWidth: '20px',
                  }}
                />
              )}
            </div>
          )
        })}
        {advance.status === 'rejected' && (
          <div style={{ marginInlineStart: '12px' }}>
            <Badge variant="danger">{t('fin.advDetail.rejected')}</Badge>
          </div>
        )}
        {advance.status === 'cancelled' && (
          <div style={{ marginInlineStart: '12px' }}>
            <Badge variant="neutral">{t('fin.advDetail.voided')}</Badge>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: '16px' }}>
        {/* Details panel */}
        <div>
          <Card padding="md">
            <p
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: theme.textMuted,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                marginBottom: '12px',
              }}
            >
              {t('fin.advDetail.advanceDetails')}
            </p>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <tbody>
                {[
                  [t('fin.advDetail.advance'), advance.advance_number],
                  [t('fin.advDetail.employee'), advance.employee_name],
                  [t('fin.advDetail.originalAmount'), null],
                  [t('fin.advDetail.settled'), null],
                  [t('fin.advDetail.returned'), null],
                  [t('fin.advDetail.outstanding'), null],
                  [t('fin.advDetail.created'), new Date(advance.created_at).toLocaleDateString()],
                  [
                    t('fin.advDetail.approved'),
                    advance.approved_at ? new Date(advance.approved_at).toLocaleDateString() : '—',
                  ],
                  ...(advance.cost_center_name
                    ? [
                        [
                          t('fin.advDetail.costCenter'),
                          `${advance.cost_center_code ?? ''} · ${advance.cost_center_name}`.trim(),
                        ],
                      ]
                    : []),
                  // Paid out of which cashbox, and when — only once the cashbox handler has issued it.
                  ...(advance.issued_at
                    ? [
                        [
                          t('fin.advRequest.issuedOn'),
                          new Date(advance.issued_at).toLocaleDateString(),
                        ],
                        [t('fin.advRequest.cashbox'), advance.cashbox_name ?? '—'],
                      ]
                    : []),
                ].map(([k, v]) => (
                  <tr key={k} style={{ borderBottom: `1px solid ${theme.border}` }}>
                    <td style={{ padding: '7px 0', color: theme.textMuted, width: '45%' }}>{k}</td>
                    <td style={{ padding: '7px 0', color: theme.textPrimary, fontWeight: 500 }}>
                      {k === t('fin.advDetail.originalAmount') ? (
                        <AmountDisplay amount={Number(advance.amount)} currency={advance.currency_code} size="sm" />
                      ) : k === t('fin.advDetail.settled') ? (
                        <AmountDisplay amount={Number(advance.settled_amount)} currency={advance.currency_code} size="sm" />
                      ) : k === t('fin.advDetail.returned') ? (
                        <AmountDisplay amount={Number(advance.returned_amount)} currency={advance.currency_code} size="sm" />
                      ) : k === t('fin.advDetail.outstanding') ? (
                        <AmountDisplay
                          amount={Number(advance.outstanding_amount)}
                          currency={advance.currency_code}
                          size="sm"
                          colored
                        />
                      ) : (
                        v
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {advance.purpose && (
              <div
                style={{
                  marginTop: '12px',
                  fontSize: '12px',
                  color: theme.textSecondary,
                  background: theme.bgCanvas,
                  borderRadius: '6px',
                  padding: '8px 10px',
                }}
              >
                {advance.purpose}
              </div>
            )}
            {(advance.rejection_reason ?? advance.void_reason) && (
              <div
                style={{
                  marginTop: '12px',
                  background: '#ef444410',
                  border: '1px solid #ef4444',
                  borderRadius: '6px',
                  padding: '8px 10px',
                  fontSize: '12px',
                  color: '#ef4444',
                }}
              >
                <strong>{advance.status === 'cancelled' ? t('fin.advDetail.voided2') : t('fin.advDetail.rejected2')}</strong>{' '}
                {advance.status === 'cancelled' ? advance.void_reason : advance.rejection_reason}
              </div>
            )}
            {advance.journal_entry_id && (
              <div
                style={{
                  marginTop: '12px',
                  background: theme.accent + '10',
                  border: `1px solid ${theme.accent}`,
                  borderRadius: '6px',
                  padding: '8px 10px',
                  fontSize: '12px',
                  color: theme.accent,
                }}
              >
                {t('fin.advDetail.issuanceJePosted')}{' '}
                <span style={{ fontFamily: 'monospace' }}>
                  {advance.journal_entry_id.slice(0, 8)}…
                </span>
              </div>
            )}
          </Card>
          {(advance.approval_notes?.length ?? 0) > 0 && (
            <div style={{ marginTop: '16px' }}>
              <ApprovalNotesCard notes={advance.approval_notes} />
            </div>
          )}
        </div>

        {/* Settlements table */}
        <div>
          {canSettle && pendingPOLines.length > 0 && (
            <Card padding="none" style={{ marginBottom: '16px' }}>
              <div
                style={{
                  padding: '12px 16px',
                  borderBottom: `1px solid ${theme.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <p
                  style={{
                    margin: 0,
                    fontSize: '11px',
                    fontWeight: 600,
                    color: theme.textMuted,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}
                >{t('fin.advDetail.pendingPoLineItems', { length: pendingPOLines.length })}</p>
                <span style={{ fontSize: '11px', color: theme.textMuted }}>
                  {t('fin.advDetail.completedPosFundedByThisAdvance')}
                </span>
              </div>
              {pendingPOLines.some(lineHasProblem) && (
                <div
                  role="note"
                  style={{
                    padding: '8px 16px',
                    fontSize: '12px',
                    color: theme.danger,
                    borderBottom: `1px solid ${theme.border}`,
                  }}
                >
                  {t('fin.advDetail.linesNeedAccounting')}
                </div>
              )}
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}>
                    {['', 'PO #', t('fin.advDetail.project'), t('fin.advDetail.description'), t('fin.advDetail.account2'), t('fin.advDetail.costCenter'), t('fin.advDetail.amount')].map(
                      (h, i) => (
                        <th
                          key={h}
                          style={{
                            padding: '8px 12px',
                            textAlign: i === 6 ? 'right' : 'left',
                            color: theme.textMuted,
                            fontWeight: 500,
                          }}
                        >
                          {tlh('fin.advDetail', h)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pendingPOLines.map((l) => {
                    const blocked = lineHasProblem(l)
                    const editing = editingLine?.lineId === l.id ? editingLine : null
                    const problemText = (kind: 'account' | 'cost_center'): string | null => {
                      const p = kind === 'account' ? l.account_problem : l.cost_center_problem
                      if (!p) return null
                      if (kind === 'account')
                        return p === 'missing'
                          ? t('fin.advDetail.accountProblemMissing')
                          : p === 'not_postable'
                            ? t('fin.advDetail.accountProblemNotPostable')
                            : t('fin.advDetail.accountProblemNotFound')
                      return p === 'missing'
                        ? t('fin.advDetail.costCenterProblemMissing')
                        : t('fin.advDetail.costCenterProblemNotFound')
                    }
                    return (
                      <Fragment key={l.id}>
                        <tr
                          data-line-id={l.id}
                          onClick={() => {
                            togglePOLine(l.id)
                          }}
                          style={{
                            borderBottom: editing ? 'none' : `1px solid ${theme.border}`,
                            cursor: blocked ? 'default' : 'pointer',
                          }}
                        >
                          <td style={{ padding: '8px 12px' }}>
                            <input
                              type="checkbox"
                              checked={selectedPOLineIds.has(l.id)}
                              disabled={blocked}
                              title={blocked ? t('fin.advDetail.lineNeedsFixing') : undefined}
                              onChange={() => {
                                togglePOLine(l.id)
                              }}
                              onClick={(e) => {
                                e.stopPropagation()
                              }}
                            />
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.accent,
                              fontFamily: 'monospace',
                              fontSize: '11px',
                            }}
                          >
                            {l.po_number}
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.textSecondary,
                              fontSize: '11px',
                            }}
                          >
                            {l.project_code ? (
                              `${l.project_code} · ${l.project_name ?? ''}`
                            ) : (
                              <span style={{ fontStyle: 'italic' }}>
                                {t('fin.advDetail.general')}
                              </span>
                            )}
                          </td>
                          <td style={{ padding: '8px 12px', color: theme.textSecondary }}>
                            {l.description}
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.textSecondary,
                              fontSize: '11px',
                            }}
                          >
                            {l.account_code ? `${l.account_code} · ${l.account_name ?? ''}` : '—'}
                            {problemText('account') && (
                              <div
                                data-testid="account-problem"
                                style={{ color: theme.danger, fontWeight: 600 }}
                              >
                                {problemText('account')}
                              </div>
                            )}
                            {canClassify && (
                              <span
                                onClick={(e) => {
                                  e.stopPropagation()
                                }}
                              >
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    openAccountingEditor(l)
                                  }}
                                >
                                  {t('fin.advDetail.accountingChange')}
                                </Button>
                              </span>
                            )}
                          </td>
                          <td
                            style={{
                              padding: '8px 12px',
                              color: theme.textSecondary,
                              fontSize: '11px',
                            }}
                          >
                            {l.cost_center_code
                              ? `${l.cost_center_code} · ${l.cost_center_name ?? ''}`
                              : '—'}
                            {problemText('cost_center') && (
                              <div
                                data-testid="cost-center-problem"
                                style={{ color: theme.danger, fontWeight: 600 }}
                              >
                                {problemText('cost_center')}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'end' }}>
                            <AmountDisplay
                              amount={Number(l.total_price)}
                              currency={advance.currency_code}
                              size="sm"
                            />
                          </td>
                        </tr>
                        {editing && (
                          <tr
                            style={{
                              borderBottom: `1px solid ${theme.border}`,
                              background: theme.bgSurface,
                            }}
                          >
                            <td colSpan={7} style={{ padding: '10px 12px' }}>
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                                  gap: '10px',
                                  alignItems: 'end',
                                }}
                              >
                                <SearchableSelect field
                                  label={t('fin.advDetail.glAccount')}
                                  required
                                  value={editing.accountId}
                                  onChange={(v) => {
                                    setEditingLine((prev) =>
                                      prev ? { ...prev, accountId: v } : prev,
                                    )
                                  }}
                                  options={postableAccounts.map((a) => ({
                                    value: a.id,
                                    label: `${a.code} — ${a.name}`,
                                  }))}
                                  placeholder={t('fin.advDetail.searchPostableAccounts')}
                                  minDropdownWidth={320}
                                />
                                <SearchableSelect field
                                  label={t('fin.advDetail.costCenter')}
                                  required
                                  value={editing.costCenterId}
                                  onChange={(v) => {
                                    setEditingLine((prev) =>
                                      prev ? { ...prev, costCenterId: v } : prev,
                                    )
                                  }}
                                  options={costCenters
                                    .filter((c) => c.is_active !== false)
                                    .map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))}
                                  placeholder={t('fin.advDetail.searchCostCenters')}
                                  minDropdownWidth={320}
                                />
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => void handleSaveAccounting()}
                                    disabled={
                                      savingAccounting ||
                                      !editing.accountId ||
                                      !editing.costCenterId
                                    }
                                  >
                                    {savingAccounting
                                      ? t('fin.advDetail.accountingSaving')
                                      : t('fin.advDetail.accountingSave')}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      setEditingLine(null)
                                    }}
                                    disabled={savingAccounting}
                                  >
                                    {t('fin.advDetail.cancel')}
                                  </Button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 16px',
                  borderTop: `1px solid ${theme.border}`,
                }}
              >
                <div style={{ fontSize: '12px', color: theme.textMuted }}>
                  {selectedPOLineIds.size} {t('fin.advDetail.selectedTotal')}{' '}
                  <span style={{ fontFamily: 'monospace', color: theme.accent, fontWeight: 700 }}>
                    {selectedPOTotal.toLocaleString()} {advance.currency_code}
                  </span>
                </div>
                {canEdit && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleBundleSettlement()}
                    disabled={bundling || selectedPOLineIds.size === 0}
                  >
                    {bundling ? t('fin.advDetail.creating') : t('fin.advDetail.createSettlementFromSelected')}
                  </Button>
                )}
              </div>
            </Card>
          )}

          <Card padding="none">
            <div style={{ padding: '12px 16px', borderBottom: `1px solid ${theme.border}` }}>
              <p
                style={{
                  margin: 0,
                  fontSize: '11px',
                  fontWeight: 600,
                  color: theme.textMuted,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}
              >{t('fin.advDetail.settlements', { length: advance.settlements.length })}</p>
            </div>
            {advance.settlements.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: theme.textMuted, fontSize: '12px' }}>
                {t('fin.advDetail.noSettlementsSubmittedYet')}
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}>
                    {[t('fin.advDetail.ref'), t('fin.advDetail.date'), t('fin.advDetail.lines'), t('fin.advDetail.total'), t('fin.advDetail.status'), ''].map((h) => (
                      <th
                        key={h}
                        style={{ padding: '8px 12px', textAlign: 'start', color: theme.textMuted, fontWeight: 500 }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {advance.settlements.map((s) => (
                    <tr key={s.id} style={{ borderBottom: `1px solid ${theme.border}` }}>
                      <td style={{ padding: '8px 12px', color: theme.accent, fontFamily: 'monospace', fontSize: '11px' }}>
                        {s.settlement_number}
                      </td>
                      <td style={{ padding: '8px 12px', color: theme.textSecondary, fontSize: '11px' }}>
                        {new Date(s.settlement_date).toLocaleDateString()}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'center', color: theme.textSecondary }}>
                        {s.line_count}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <AmountDisplay amount={Number(s.total_amount)} currency={s.currency_code} size="sm" />
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <Badge variant={STATUS_BADGE[s.status] ?? 'neutral'}>{enumLabel(s.status)}</Badge>
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          {canEdit && s.status === 'draft' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void actOnSettlement(s.id, 'submit')}
                              disabled={acting}
                            >
                              {t('fin.advDetail.submit')}
                            </Button>
                          )}
                          {s.status === 'submitted' && (
                            <>
                              {canApprove && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setRejectingSettlementId(s.id)
                                  }}
                                >
                                  {t('fin.advDetail.reject')}
                                </Button>
                              )}
                              {canApprove && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => void actOnSettlement(s.id, 'approve')}
                                  disabled={acting}
                                >
                                  {t('fin.advDetail.approve')}
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {/* Returns table */}
          <div style={{ marginTop: '16px' }}>
            <Card padding="none">
              <div style={{ padding: '12px 16px', borderBottom: `1px solid ${theme.border}` }}>
                <p
                  style={{
                    margin: 0,
                    fontSize: '11px',
                    fontWeight: 600,
                    color: theme.textMuted,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}
                >{t('fin.advDetail.returns', { length: advance.returns.length })}</p>
              </div>
              {advance.returns.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', color: theme.textMuted, fontSize: '12px' }}>
                  {t('fin.advDetail.noCashReturnedYet')}
                </div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}>
                      {[t('fin.advDetail.ref'), t('fin.advDetail.date'), t('fin.advDetail.amount'), t('fin.advDetail.status'), ''].map((h) => (
                        <th
                          key={h}
                          style={{ padding: '8px 12px', textAlign: 'start', color: theme.textMuted, fontWeight: 500 }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {advance.returns.map((ret) => (
                      <tr key={ret.id} style={{ borderBottom: `1px solid ${theme.border}` }}>
                        <td style={{ padding: '8px 12px', color: theme.accent, fontFamily: 'monospace', fontSize: '11px' }}>
                          {ret.return_number}
                        </td>
                        <td style={{ padding: '8px 12px', color: theme.textSecondary, fontSize: '11px' }}>
                          {new Date(ret.return_date).toLocaleDateString()}
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <AmountDisplay amount={Number(ret.amount)} currency={ret.currency_code} size="sm" />
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          <Badge variant={STATUS_BADGE[ret.status] ?? 'neutral'}>{enumLabel(ret.status)}</Badge>
                        </td>
                        <td style={{ padding: '8px 12px' }}>
                          {ret.status === 'draft' && (
                            <div style={{ display: 'flex', gap: '6px' }}>
                              {canEdit && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void actOnReturn(ret.id, 'cancel')}
                                  disabled={acting}
                                >
                                  {t('fin.advDetail.cancel')}
                                </Button>
                              )}
                              {canApprove && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => void actOnReturn(ret.id, 'approve')}
                                  disabled={acting}
                                >
                                  {t('fin.advDetail.approve')}
                                </Button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </div>
      </div>

      {/* Ledger */}
      <div style={{ marginTop: '16px' }}>
        <Card padding="none">
          <div style={{ padding: '12px 16px', borderBottom: `1px solid ${theme.border}` }}>
            <p
              style={{
                margin: 0,
                fontSize: '11px',
                fontWeight: 600,
                color: theme.textMuted,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
              }}
            >
              {t('fin.advDetail.ledger')}
            </p>
          </div>
          {ledger.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', color: theme.textMuted, fontSize: '12px' }}>
              {t('fin.advDetail.noPostedActivityYet')}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: theme.bgSurface, borderBottom: `1px solid ${theme.border}` }}>
                    {[t('fin.advDetail.date'), t('fin.advDetail.type'), t('fin.advDetail.reference'), t('fin.advDetail.description'), t('fin.advDetail.amount'), t('fin.advDetail.balance')].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          padding: '8px 12px',
                          textAlign: i >= 4 ? 'right' : 'left',
                          color: theme.textMuted,
                          fontWeight: 500,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.ref_id} style={{ borderBottom: `1px solid ${theme.border}` }}>
                      <td style={{ padding: '8px 12px', color: theme.textSecondary, fontSize: '11px' }}>
                        {new Date(entry.date).toLocaleDateString()}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <Badge
                          variant={
                            entry.type === 'issuance' ? 'info' : entry.type === 'settlement' ? 'warning' : 'success'
                          }
                          size="sm"
                        >
                          {LEDGER_TYPE_LABEL[entry.type]}
                        </Badge>
                      </td>
                      <td style={{ padding: '8px 12px', color: theme.accent, fontFamily: 'monospace', fontSize: '11px' }}>
                        {entry.reference}
                      </td>
                      <td style={{ padding: '8px 12px', color: theme.textSecondary, fontSize: '11px' }}>
                        {entry.description ?? '—'}
                      </td>
                      <td
                        style={{
                          padding: '8px 12px',
                          textAlign: 'end',
                          fontFamily: 'monospace',
                          color: entry.amount >= 0 ? theme.textPrimary : theme.danger,
                        }}
                      >
                        {entry.amount >= 0 ? '+' : ''}
                        {Number(entry.amount).toLocaleString()}
                      </td>
                      <td
                        style={{
                          padding: '8px 12px',
                          textAlign: 'end',
                          fontFamily: 'monospace',
                          fontWeight: 600,
                          color: theme.textPrimary,
                        }}
                      >
                        {Number(entry.running_balance).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Reject advance modal */}
      {/* Approve advance modal */}
      {showApprove && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <Card padding="lg" style={{ width: '420px' }}>
            <h3 style={{ margin: '0 0 12px', color: theme.textPrimary, fontSize: '15px' }}>
              {t('fin.advRequest.approveAdvance')}
            </h3>
            <p style={{ fontSize: '12px', color: theme.textSecondary, margin: '0 0 12px' }}>
              {t('fin.advRequest.approveHint')}
            </p>
            {advance.purpose && (
              <p style={{ fontSize: '12px', color: theme.textSecondary, marginBottom: '12px' }}>
                <strong>{t('fin.advDetail.purpose')}</strong> {advance.purpose}
              </p>
            )}
            <ApprovalNoteField
              value={approveNote}
              onChange={setApproveNote}
              disabled={acting}
              autoFocus
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowApprove(false)
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void (async () => {
                    // the dialog closes only when the approval went through, so a refused one keeps what was typed
                    if (await act('approve', noteToSend(approveNote))) setShowApprove(false)
                })()}
                disabled={acting}
              >
                {t('fin.advDetail.approve')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* The cashbox handler's step: choose the cashbox and pay the approved advance out. */}
      <IssueAdvanceModal
        advanceId={showIssue ? advance.id : null}
        onClose={() => {
          setShowIssue(false)
        }}
        onIssued={() => {
          setShowIssue(false)
          void load()
        }}
      />

      {showPrint && (
        <PrintPreviewModal
          open
          onClose={() => {
            setShowPrint(false)
          }}
          title={t('fin.advRequest.printAdvance', { advance_number: advance.advance_number })}
          iframeTitle={advance.advance_number}
          html={buildAdvanceHTML({
            advanceNumber: advance.advance_number,
            employeeName: advance.employee_name,
            currencyCode: advance.currency_code,
            amount: Number(advance.amount),
            statusLabel: advanceStatusLabel(advance.status),
            purpose: advance.purpose,
            projectLabel: advance.project_code
              ? `${advance.project_code} — ${advance.project_name ?? ''}`.trim()
              : null,
            costCenterLabel: advance.cost_center_name
              ? `${advance.cost_center_code ?? ''} · ${advance.cost_center_name}`.trim()
              : null,
            cashboxName: advance.cashbox_name,
            createdAt: advance.created_at,
            submittedAt: advance.submitted_at,
            approvedAt: advance.approved_at,
            issuedAt: advance.issued_at,
            settledAmount: Number(advance.settled_amount),
            returnedAmount: Number(advance.returned_amount),
            outstandingAmount: Number(advance.outstanding_amount),
            companyName: activeCompany?.name,
          })}
        />
      )}

      {/* A rejected request, corrected and sent again by whoever filed it (or an admin). */}
      <MyAdvanceModal
        advance={showRevise ? advance : null}
        statusLabel={advanceStatusLabel(advance.status)}
        statusVariant={STATUS_BADGE[advance.status] ?? 'neutral'}
        onClose={() => {
          setShowRevise(false)
        }}
        onChanged={() => {
          setShowRevise(false)
          void load()
        }}
      />

      {showReject && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <Card padding="lg" style={{ width: '400px' }}>
            <h3 style={{ margin: '0 0 12px', color: theme.textPrimary, fontSize: '15px' }}>
              {t('fin.advDetail.rejectAdvance')}
            </h3>
            <p style={{ fontSize: '12px', color: theme.textSecondary, marginBottom: '12px' }}>
              {t('fin.advDetail.provideAReasonThisWillBe')}
            </p>
            <textarea
              style={{ ...inputStyle, height: '80px', resize: 'vertical' as const }}
              value={rejectReason}
              onChange={(e) => {
                setRejectReason(e.target.value)
              }}
              placeholder={t('fin.advDetail.reasonForRejection')}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowReject(false)
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void (async () => {
                  await act('reject', { reason: rejectReason })
                  setShowReject(false)
                  setRejectReason('')
                })()}
                disabled={acting || !rejectReason}
              >
                {t('fin.advDetail.rejectAdvance')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Reject settlement modal */}
      {rejectingSettlementId && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <Card padding="lg" style={{ width: '400px' }}>
            <h3 style={{ margin: '0 0 12px', color: theme.textPrimary, fontSize: '15px' }}>
              {t('fin.advDetail.rejectSettlement')}
            </h3>
            <textarea
              style={{ ...inputStyle, height: '80px', resize: 'vertical' as const }}
              value={settlementRejectReason}
              onChange={(e) => {
                setSettlementRejectReason(e.target.value)
              }}
              placeholder={t('fin.advDetail.reasonForRejection')}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRejectingSettlementId(null)
                  setSettlementRejectReason('')
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void (async () => {
                  await actOnSettlement(rejectingSettlementId, 'reject', {
                    reason: settlementRejectReason,
                  })
                  setRejectingSettlementId(null)
                  setSettlementRejectReason('')
                })()}
                disabled={acting || !settlementRejectReason}
              >
                {t('fin.advDetail.rejectSettlement')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* New Settlement modal */}
      {showSettlementForm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
        >
          <Card padding="lg" style={{ width: '1150px', maxWidth: '96vw', maxHeight: '90vh', overflowY: 'auto' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '16px',
              }}
            >
              <h3 style={{ margin: 0, color: theme.textPrimary, fontSize: '15px' }}>{t('fin.advDetail.newSettlement2')}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowSettlementForm(false)
                }}
              >
                ✕
              </Button>
            </div>
            <p style={{ fontSize: '12px', color: theme.textMuted, marginBottom: '12px' }}>
              {t('fin.advDetail.outstandingBalance')}{' '}
              <AmountDisplay amount={Number(advance.outstanding_amount)} currency={advance.currency_code} size="sm" />
              {' · '}{t('fin.advDetail.categoriesMarkedWithRequireAProject')}{' '}
              <a
                href="/finance/categories"
                target="_blank"
                rel="noreferrer"
                style={{ color: theme.accent }}
              >
                {t('fin.advDetail.manageCategories')}
              </a>
            </p>
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>{t('fin.advDetail.description')}</label>
              <input
                style={inputStyle}
                value={settlementDescription}
                onChange={(e) => {
                  setSettlementDescription(e.target.value)
                }}
                placeholder={t('fin.advDetail.briefSummaryOfThisSettlement')}
              />
            </div>

            <div style={{ marginBottom: '8px' }}>
              <LineItemEditor
                fields={lineFields}
                rows={lines}
                onRemoveRow={(i) => {
                  setLines((ls) => ls.filter((_, idx) => idx !== i))
                }}
                removeDisabled={() => lines.length <= 1}
              />
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '20px',
              }}
            >
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setLines((ls) => [...ls, emptyLine()])
                }}
              >
                {t('fin.advDetail.addLine')}
              </Button>
              <div style={{ fontSize: '13px', fontWeight: 700, color: theme.textPrimary }}>
                {t('fin.advDetail.total2')}{' '}
                <span style={{ fontFamily: 'monospace', color: theme.accent }}>
                  {totalLines.toLocaleString()} {advance.currency_code}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowSettlementForm(false)
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleCreateSettlement()}
                disabled={savingSettlement || !linesValid}
              >
                {savingSettlement ? t('fin.advDetail.creating') : t('fin.advDetail.createSettlement')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* New Return modal */}
      {showReturnForm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <Card padding="lg" style={{ width: '420px' }}>
            <h3 style={{ margin: '0 0 12px', color: theme.textPrimary, fontSize: '15px' }}>
              {t('fin.advDetail.newReturn2')}
            </h3>
            <p style={{ fontSize: '12px', color: theme.textMuted, marginBottom: '12px' }}>
              {t('fin.advDetail.outstandingBalance')}{' '}
              <AmountDisplay amount={Number(advance.outstanding_amount)} currency={advance.currency_code} size="sm" />
            </p>
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>{t('fin.advDetail.date')}</label>
              <input
                type="date"
                style={inputStyle}
                value={returnForm.return_date}
                onChange={(e) => {
                  setReturnForm((p) => ({ ...p, return_date: e.target.value }))
                }}
              />
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>{t('fin.advDetail.amount')}</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                style={inputStyle}
                value={returnForm.amount}
                onChange={(e) => {
                  setReturnForm((p) => ({ ...p, amount: e.target.value }))
                }}
                placeholder="0.00"
              />
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>{t('fin.advDetail.cashAccount')}</label>
              <select
                style={inputStyle}
                value={returnForm.cash_account_id}
                onChange={(e) => {
                  setReturnForm((p) => ({ ...p, cash_account_id: e.target.value }))
                }}
              >
                <option value="">{t('fin.advDetail.account')}</option>
                {glAccounts.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code} · {g.name}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>{t('fin.advDetail.descriptionOptional')}</label>
              <input
                style={inputStyle}
                value={returnForm.description}
                onChange={(e) => {
                  setReturnForm((p) => ({ ...p, description: e.target.value }))
                }}
                placeholder={t('fin.advDetail.whatIsThisCashReturnFor')}
              />
            </div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowReturnForm(false)
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleCreateReturn()}
                disabled={savingReturn || !returnForm.amount || !returnForm.cash_account_id}
              >
                {savingReturn ? t('fin.advDetail.creating') : t('fin.advDetail.createReturn')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Void advance modal */}
      {showVoid && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
          }}
        >
          <Card padding="lg" style={{ width: '420px' }}>
            <h3 style={{ margin: '0 0 12px', color: theme.textPrimary, fontSize: '15px' }}>
              {t('fin.advDetail.voidAdvance')}
            </h3>
            <p style={{ fontSize: '12px', color: theme.textSecondary, marginBottom: '12px' }}>
              {t('fin.advDetail.reversesTheIssuanceJournalEntryAnd')}
            </p>
            <textarea
              style={{ ...inputStyle, height: '80px', resize: 'vertical' as const }}
              value={voidReason}
              onChange={(e) => {
                setVoidReason(e.target.value)
              }}
              placeholder={t('fin.advDetail.reasonForVoiding')}
            />
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowVoid(false)
                }}
              >
                {t('fin.advDetail.cancel')}
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => void (async () => {
                  await act('void', { reason: voidReason })
                  setShowVoid(false)
                  setVoidReason('')
                })()}
                disabled={acting || !voidReason}
              >
                {t('fin.advDetail.voidAdvance')}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
