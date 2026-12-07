import { useTranslation } from 'react-i18next'
import i18n, { enumLabel, useIsRtl } from '../../../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@apollo/client'
import { MY_PO_QUEUE_QUERY } from '../../../graphql/procurement'
import { MY_REQUISITION_QUEUE_QUERY } from '../../../graphql/requisitions'
import { MY_OPEN_QUESTIONS_QUERY, type MyOpenQuestionsQuery } from '../../../graphql/conversation'
import { useAuthStore } from '../../../store/authStore'
import { useTheme } from '../../../theme/ThemeContext'
import { Card } from '../../../components/ui/Card'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Badge, type BadgeVariant } from '../../../components/ui/Badge'
import type { Column } from '../../../components/ui/Table'
import { Table } from '../../../components/ui/Table'
import { getPOStatusVariant, getPOStatusLabel, PO_STATUS_ACTIONS } from '../../../lib/po-constants'
import {
  getRequisitionStatusVariant,
  getRequisitionStatusLabel,
  REQUISITION_STATUS_ACTIONS,
} from '../../../lib/requisition-constants'
import { useEntityChanged } from '../../../hooks/useEntityChanged'
import { usePermission } from '../../../hooks/usePermission'
import { api } from '../../../lib/axios'
import { denseFormStyles } from '../../../components/ui/fieldStyles'
import {
  FilterChips,
  FilterField,
  Icon,
  IconButton,
  KpiRow,
  KpiTile,
  MoreFilters,
  PageTitle,
  Pagination,
  PillSelect,
  SearchBox,
  daysSince,
  type FilterChip,
} from '../../../components/procurement/ListKit'
import type {
  MyPoQueueQuery,
  MyPoQueueQueryVariables,
  MyRequisitionApprovalQueueQuery,
  MyRequisitionApprovalQueueQueryVariables,
} from '../../../graphql/generated'

// One worklist for everything waiting on the signed-in user: requisitions,
// purchase orders, and (for approvers) expense claims and advance settlements.
// Replaces the separate My PO Queue, My Requisition Queue and Approval Queue
// pages. Each source keeps its own server-side rule for "who can act" — this
// page only merges and presents them.

type Kind = 'requisition' | 'po' | 'expense' | 'advance' | 'settlement' | 'question'

interface QueueItem {
  key: string
  kind: Kind
  id: string
  number: string
  headline: string
  sub: string
  status: string
  statusLabel: string
  statusVariant: BadgeVariant
  action: string
  role: string
  updatedAt: string
  href: string
  needsApproval: boolean
  priority: string | null
  // What the Purpose / Organizer / Project filters read. Optional: a kind that has none of them (an advance settlement has
  // no purpose or project) is simply left out when that filter is set, never guessed.
  purpose?: string | null
  organizer?: string | null
  projectId?: string | null
  projectLabel?: string | null
}

interface ExpenseClaimQueueApiRow {
  id: string
  claim_number: string
  employee_name: string
  status: string
  created_at: string
  project_id?: string | null
  // Assign to department (migration 339): 'pending' while the claim waits for the employee it was handed to
  dept_review_status?: string | null
}

// An advance REQUEST (migration 322): waiting for its manager (pending_approval) or, once approved, for the cashbox
// handler to pay it out (pending_issue). Not to be confused with a settlement of an advance already issued.
interface AdvanceQueueApiRow {
  id: string
  advance_number: string
  employee_name: string
  status: string
  created_at: string
  approved_at?: string | null
  project_id?: string | null
}

interface SettlementQueueApiRow {
  id: string
  settlement_number: string
  employee_name: string
  advance_id: string
  status: string
  created_at: string
}

const PAGE_SIZE = 200
const OVERDUE_DAYS = 3

const KIND_LABELS: Record<Kind, string> = {
  requisition: 'Requisition',
  po: 'Purchase order',
  expense: 'Expense claim',
  advance: 'Advance request',
  settlement: 'Advance settlement',
  question: 'Question',
}
const KIND_TAGS: Record<Kind, string> = {
  requisition: 'REQ',
  po: 'PO',
  expense: 'EXP',
  advance: 'ADV',
  settlement: 'SET',
  question: 'Q',
}
const KIND_OPTIONS = (Object.keys(KIND_LABELS) as Kind[]).map((k) => ({
  value: k,
  label: KIND_LABELS[k],
}))

const tAct = (label: string) => i18n.t(`queue.act.${label}`, { defaultValue: label })

// The filters survive opening an item and coming back (playbook #70): the page unmounts when a row is opened, and the
// item's own Back goes to the bare path, so the choice is kept for the browser tab in sessionStorage, like the Products
// and Requisitions lists. Read defensively: a wrong type, an unknown tile or unavailable storage just means no filters.
const FILTERS_STORAGE_KEY = 'my-queue-filters'
interface SavedQueueFilters {
  search: string
  kindFilter: string
  actionFilter: string
  // the same four dropdowns the Requisitions list has, and its Priority box in More Filters
  statusFilter: string
  purposeFilter: string
  organizerFilter: string
  projectFilter: string
  priorityFilter: string
  quick: string
  page: number
}
const NO_QUEUE_FILTERS: SavedQueueFilters = {
  search: '',
  kindFilter: '',
  actionFilter: '',
  statusFilter: '',
  purposeFilter: '',
  organizerFilter: '',
  projectFilter: '',
  priorityFilter: '',
  quick: '',
  page: 1,
}

const QUEUE_PRIORITIES = ['low', 'high', 'emergency']

// "CODE — Name" for a project, or whichever of the two there is.
function projectOptionLabel(
  code: string | null | undefined,
  name: string | null | undefined,
): string | null {
  if (code && name) return `${code} — ${name}`
  return name ?? code ?? null
}

function loadSavedFilters(): SavedQueueFilters {
  try {
    const raw = sessionStorage.getItem(FILTERS_STORAGE_KEY)
    if (!raw) return NO_QUEUE_FILTERS
    const v = JSON.parse(raw) as Partial<Record<keyof SavedQueueFilters, unknown>> | null
    if (!v || typeof v !== 'object') return NO_QUEUE_FILTERS
    const str = (x: unknown) => (typeof x === 'string' ? x : '')
    const kind = str(v.kindFilter)
    const quick = str(v.quick)
    return {
      search: str(v.search),
      kindFilter: Object.keys(KIND_LABELS).includes(kind) ? kind : '',
      actionFilter: str(v.actionFilter),
      statusFilter: str(v.statusFilter),
      purposeFilter: str(v.purposeFilter),
      organizerFilter: str(v.organizerFilter),
      projectFilter: str(v.projectFilter),
      priorityFilter: QUEUE_PRIORITIES.includes(str(v.priorityFilter)) ? str(v.priorityFilter) : '',
      quick: quick === 'approval' || quick === 'overdue' ? quick : '',
      page: typeof v.page === 'number' && Number.isInteger(v.page) && v.page >= 1 ? v.page : 1,
    }
  } catch {
    return NO_QUEUE_FILTERS
  }
}

function titleCase(s: string): string {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// Which hat the viewer is wearing for this row — mirrors the old queue pages.
function roleLabel(
  action: { isOrganizer?: boolean; requiredPosition?: string; requiredRole?: string } | undefined,
  organizerId: string | null | undefined,
  currentUserId: string | undefined,
): string {
  // inventory_check is the one status where both isOrganizer and
  // requiredPosition can apply — attribute the row to whichever one got it here.
  const role = (key: string, fallback: string) => i18n.t(`queue.role.${key}`, { defaultValue: fallback })
  if (action?.isOrganizer && organizerId === currentUserId) return role('organizer', 'Organizer')
  if (action?.requiredPosition) return role(action.requiredPosition, titleCase(action.requiredPosition))
  if (action?.isOrganizer) return role('organizer', 'Organizer')
  if (action?.requiredRole === 'finance') return role('finance', 'Finance')
  if (action?.requiredRole === 'dept_head_or_admin') return role('dept_head_or_admin', 'Dept head / Admin')
  return '—'
}

export default function MyQueuePage() {
  const { t } = useTranslation()
  const { theme, themeKey } = useTheme()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const currentUserId = useAuthStore((s) => s.user?.id)
  const { can } = usePermission()
  const canApproveExpenses = can('finance.expenses.approve', 'approve')
  const canApproveAdvances = can('finance.advances.approve', 'approve')
  // The cashbox handler pays approved advance requests out (the same key the server's issue step asks for).
  const canIssueAdvances = can('finance.petty_cash.edit', 'edit')

  const [saved] = useState(loadSavedFilters)
  const [search, setSearch] = useState(saved.search)
  const [kindFilter, setKindFilter] = useState(saved.kindFilter)
  const [actionFilter, setActionFilter] = useState(saved.actionFilter)
  const [statusFilter, setStatusFilter] = useState(saved.statusFilter)
  const [purposeFilter, setPurposeFilter] = useState(saved.purposeFilter)
  const [organizerFilter, setOrganizerFilter] = useState(saved.organizerFilter)
  const [projectFilter, setProjectFilter] = useState(saved.projectFilter)
  const [priorityFilter, setPriorityFilter] = useState(saved.priorityFilter)
  // '', 'approval' (needs my approval) or 'overdue' — set by the KPI tiles and by
  // the old Approval Queue's redirect (?filter=approval), which wins over a remembered choice.
  const [quick, setQuick] = useState(params.get('filter') === 'approval' ? 'approval' : saved.quick)
  const [page, setPage] = useState(saved.page)

  const {
    data: poData,
    loading: poLoading,
    refetch: refetchPO,
  } = useQuery<MyPoQueueQuery, MyPoQueueQueryVariables>(MY_PO_QUEUE_QUERY, {
    fetchPolicy: 'cache-and-network',
    pollInterval: 60_000,
  })
  const {
    data: reqData,
    loading: reqLoading,
    refetch: refetchReq,
  } = useQuery<MyRequisitionApprovalQueueQuery, MyRequisitionApprovalQueueQueryVariables>(
    MY_REQUISITION_QUEUE_QUERY,
    { fetchPolicy: 'cache-and-network', pollInterval: 60_000 },
  )
  // Questions put to this person in a conversation (migration 347): open until answered or closed, and a row opens the
  // document's Conversation tab, where they answer.
  const { data: questionData } = useQuery<MyOpenQuestionsQuery>(MY_OPEN_QUESTIONS_QUERY, {
    fetchPolicy: 'cache-and-network',
    pollInterval: 60_000,
  })
  useEntityChanged('purchase_order', () => void refetchPO())
  useEntityChanged('requisition', () => void refetchReq())

  // Expense claims / settlements live in the finance REST service; only
  // approvers have anything to act on there.
  const [expenseRows, setExpenseRows] = useState<ExpenseClaimQueueApiRow[]>([])
  // Expense claims handed to THIS person for a department review (migration 339). Not gated by any permission: the
  // assignment itself is the right, and the assignee usually holds no finance key.
  const [reviewRows, setReviewRows] = useState<ExpenseClaimQueueApiRow[]>([])
  const [settlementRows, setSettlementRows] = useState<SettlementQueueApiRow[]>([])
  const [advancePending, setAdvancePending] = useState<AdvanceQueueApiRow[]>([])
  const [advanceIssue, setAdvanceIssue] = useState<AdvanceQueueApiRow[]>([])
  const loadFinanceItems = useCallback(() => {
    api
      .get<ExpenseClaimQueueApiRow[]>('/finance/expense-claims/awaiting-my-review')
      .then((r) => {
        setReviewRows(r.data)
      })
      .catch(() => {
        /* handled — the queue just won't include claims assigned to this person this refresh */
      })
    if (canApproveExpenses) {
      // Two waits on this approver: 'submitted' (legitimacy approval) and
      // 'approved' (Finance's funding-source decision) — the list endpoint
      // only takes one exact status, so fetch both and merge.
      Promise.all([
        api.get<ExpenseClaimQueueApiRow[]>('/finance/expense-claims', {
          params: { status: 'submitted' },
        }),
        api.get<ExpenseClaimQueueApiRow[]>('/finance/expense-claims', {
          params: { status: 'approved' },
        }),
      ])
        .then(([submitted, approved]) => {
          // A claim handed to an employee for a department review (migration 339) is on THAT person's list until they
          // decide, and leaves the approvers' lists meanwhile (their own Approve is blocked). It returns when the employee
          // approves (the review is then 'approved', not 'pending').
          const handedOver = (c: ExpenseClaimQueueApiRow) =>
            c.status === 'submitted' && c.dept_review_status === 'pending'
          setExpenseRows([...submitted.data, ...approved.data].filter((c) => !handedOver(c)))
        })
        .catch(() => {
          /* handled — the queue just won't include expense claims this refresh */
        })
    }
    if (canApproveAdvances) {
      api
        .get<SettlementQueueApiRow[]>('/finance/advances/settlements', {
          params: { status: 'submitted' },
        })
        .then((r) => {
          setSettlementRows(r.data)
        })
        .catch(() => {
          /* handled — the queue just won't include settlements this refresh */
        })
      // Advance requests waiting for this approver. The list is the finance list filtered by one status.
      api
        .get<AdvanceQueueApiRow[]>('/finance/advances', { params: { status: 'pending_approval' } })
        .then((r) => {
          setAdvancePending(r.data)
        })
        .catch(() => {
          /* handled — the queue just won't include advance requests this refresh */
        })
    }
    if (canIssueAdvances) {
      // Approved advance requests waiting for the cashbox handler to pay them out.
      api
        .get<AdvanceQueueApiRow[]>('/finance/advances/awaiting-issue')
        .then((r) => {
          setAdvanceIssue(r.data)
        })
        .catch(() => {
          /* handled — the queue just won't include advances awaiting cash this refresh */
        })
    }
  }, [canApproveExpenses, canApproveAdvances, canIssueAdvances])
  useEffect(() => {
    loadFinanceItems()
    const timer = setInterval(loadFinanceItems, 60_000)
    return () => {
      clearInterval(timer)
    }
  }, [loadFinanceItems])

  const items: QueueItem[] = useMemo(() => {
    const out: QueueItem[] = []
    for (const r of reqData?.myRequisitionApprovalQueue ?? []) {
      const action = REQUISITION_STATUS_ACTIONS[r.status] as
        | (typeof REQUISITION_STATUS_ACTIONS)[string]
        | undefined
      out.push({
        key: `req-${r.id}`,
        kind: 'requisition',
        id: r.id,
        number: r.requisition_number,
        headline: r.projectName ?? r.purpose ?? '—',
        sub: [r.organizerName, r.branch_name].filter(Boolean).join(' · '),
        status: r.status,
        statusLabel: getRequisitionStatusLabel(r.status),
        statusVariant: getRequisitionStatusVariant(r.status),
        action:
          // the organizer's review BEFORE the approval (playbook #144), not the review of what was bought
          r.in_organizer_check
            ? t('orgCheck.queueAction')
            : r.dept_review_status === 'pending'
            ? // handed to an employee for a first approval (migration 339)
              t('deptReview.queueActionRequisition')
            : tAct(action?.label ?? 'Action needed'),
        role: roleLabel(action, r.organizer_id, currentUserId),
        updatedAt: r.updated_at,
        href:
          r.status === 'items_bought'
            ? `/procurement/requisitions/${r.id}/items-bought`
            : `/procurement/requisitions/${r.id}`,
        // a PO Admin's approval of the organizer's changes is an approval too
        needsApproval: r.status === 'pending_approval' || r.status === 'review_approval',
        priority: r.priority ?? null,
        purpose: r.purpose ?? null,
        organizer: r.organizerName ?? null,
        projectId: r.project_id ?? null,
        projectLabel: projectOptionLabel(r.projectCode, r.projectName),
      })
    }
    for (const p of poData?.myPOQueue ?? []) {
      const action = PO_STATUS_ACTIONS[p.status] as (typeof PO_STATUS_ACTIONS)[string] | undefined
      // A 'bought' PO marked delivery_destination='jobsite' goes straight to the
      // project as a direct delivery — a different action from the generic
      // "Record receipt" (into stock) every other 'bought' PO shares.
      const isJobsiteDelivery = p.status === 'bought' && p.delivery_destination === 'jobsite'
      out.push({
        key: `po-${p.id}`,
        kind: 'po',
        id: p.id,
        number: p.po_number,
        headline: p.vendor_name ?? p.projectName ?? '—',
        sub: [p.requisitionNumber, p.projectCode].filter(Boolean).join(' · '),
        status: p.status,
        statusLabel: getPOStatusLabel(p.status),
        statusVariant: getPOStatusVariant(p.status),
        action: isJobsiteDelivery
          ? tAct('Confirm jobsite delivery')
          : tAct(action?.label ?? 'Action needed'),
        role: roleLabel(action, p.organizer_id, currentUserId),
        updatedAt: p.updated_at,
        href: `/procurement/purchase-orders/${p.id}`,
        // "Needs My Approval" lists requisitions only.
        needsApproval: false,
        priority: p.priority,
        // a purchase order carries no purpose of its own here (it follows its requisition), so none is guessed
        purpose: null,
        organizer: p.organizerName ?? null,
        projectId: p.project_id ?? null,
        projectLabel: projectOptionLabel(p.projectCode, p.projectName),
      })
    }
    for (const c of expenseRows) {
      const funding = c.status === 'approved'
      out.push({
        key: `exp-${c.id}`,
        kind: 'expense',
        id: c.id,
        number: c.claim_number,
        headline: c.employee_name,
        sub: t('queue.expenseClaim'),
        status: c.status,
        statusLabel: funding ? tAct('Awaiting funding decision') : tAct('Pending approval'),
        statusVariant: 'warning',
        action: funding ? tAct('Decide expense funding source') : tAct('Approve expense claim'),
        role: i18n.t('queue.role.approver', { defaultValue: 'Approver' }),
        updatedAt: c.created_at,
        href: `/finance/expense-claims/${c.id}`,
        purpose: 'expense',
        organizer: c.employee_name,
        projectId: c.project_id ?? null,
        // A claim waiting for approval is a sign-off the person is asked for. The funding decision that follows approval is
        // Finance's own step, not a sign-off, so it stays out of the tile (it is still in the queue and the Overdue count).
        needsApproval: !funding,
        priority: null,
      })
    }
    // Claims handed to this person for a department review (migration 339). The approvers' rows above leave out a claim while
    // its review is pending, so a claim is never listed twice, even for a person who is both the assignee and an approver.
    for (const c of reviewRows) {
      out.push({
        key: `expr-${c.id}`,
        kind: 'expense',
        id: c.id,
        number: c.claim_number,
        headline: c.employee_name,
        sub: t('queue.expenseClaim'),
        status: c.status,
        statusLabel: t('deptReview.queueStatus'),
        statusVariant: 'warning',
        action: t('deptReview.queueActionClaim'),
        role: t('deptReview.queueRole'),
        // waiting since it was handed to them
        updatedAt: c.created_at,
        // their own page, outside /finance (which needs finance.accounts.view)
        href: `/expense-review/${c.id}`,
        purpose: 'expense',
        organizer: c.employee_name,
        projectId: c.project_id ?? null,
        // the sign-off asked of them
        needsApproval: true,
        priority: null,
      })
    }
    for (const a of advancePending) {
      out.push({
        key: `adv-${a.id}`,
        purpose: 'advance',
        organizer: a.employee_name,
        projectId: a.project_id ?? null,
        kind: 'advance',
        id: a.id,
        number: a.advance_number,
        headline: a.employee_name,
        sub: t('queue.advanceRequest'),
        status: a.status,
        statusLabel: tAct('Pending approval'),
        statusVariant: 'warning',
        action: tAct('Approve advance request'),
        role: i18n.t('queue.role.approver', { defaultValue: 'Approver' }),
        updatedAt: a.created_at,
        href: `/finance/advances/${a.id}`,
        // The manager's approval of an advance request is a sign-off.
        needsApproval: true,
        priority: null,
      })
    }
    for (const a of advanceIssue) {
      out.push({
        key: `advi-${a.id}`,
        purpose: 'advance',
        organizer: a.employee_name,
        projectId: a.project_id ?? null,
        kind: 'advance',
        id: a.id,
        number: a.advance_number,
        headline: a.employee_name,
        sub: t('queue.advanceRequest'),
        status: a.status,
        statusLabel: tAct('Awaiting cash issue'),
        statusVariant: 'warning',
        action: tAct('Issue advance cash'),
        role: i18n.t('queue.role.cashboxHandler', { defaultValue: 'Cashbox handler' }),
        // waiting since the manager approved it
        updatedAt: a.approved_at ?? a.created_at,
        href: `/finance/advances/${a.id}`,
        // Requisitions only under "Needs My Approval"; paying the cash out is a payment, not a sign-off.
        needsApproval: false,
        priority: null,
      })
    }
    for (const s of settlementRows) {
      out.push({
        key: `set-${s.id}`,
        organizer: s.employee_name,
        kind: 'settlement',
        id: s.id,
        number: s.settlement_number,
        headline: s.employee_name,
        sub: t('queue.advanceSettlement'),
        status: s.status,
        statusLabel: tAct('Pending approval'),
        statusVariant: 'warning',
        action: tAct('Approve advance settlement'),
        role: i18n.t('queue.role.approver', { defaultValue: 'Approver' }),
        updatedAt: s.created_at,
        href: `/finance/advances/${s.advance_id}`,
        // Approving an advance settlement is a sign-off.
        needsApproval: true,
        priority: null,
      })
    }
    for (const q of questionData?.myOpenQuestions ?? []) {
      const isReq = q.doc_type === 'requisition'
      out.push({
        key: `q-${q.id}`,
        kind: 'question',
        id: q.id,
        number: q.doc_number,
        headline: q.asker_name ?? '',
        sub: q.line_label ? `${q.line_label}: ${q.body}` : q.body,
        status: 'open',
        statusLabel: tAct('Open question'),
        statusVariant: 'warning',
        action: tAct('Answer question'),
        role: i18n.t('queue.role.asked', { defaultValue: 'Asked of you' }),
        updatedAt: q.created_at,
        href: isReq
          ? `/procurement/requisitions/${q.doc_id}?tab=conversation`
          : `/procurement/purchase-orders/${q.doc_id}?tab=conversation`,
        // a question is a request for an answer, not a sign-off
        needsApproval: false,
        priority: null,
      })
    }
    // Longest-waiting first — the oldest item is the most overdue.
    return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
  }, [
    reqData,
    poData,
    expenseRows,
    reviewRows,
    settlementRows,
    advancePending,
    advanceIssue,
    questionData,
    currentUserId,
    t,
  ])

  const loading = (poLoading || reqLoading) && items.length === 0
  const count = (k: Kind) => items.filter((i) => i.kind === k).length
  const approvalCount = items.filter((i) => i.needsApproval).length
  const overdueCount = items.filter((i) => daysSince(i.updatedAt) >= OVERDUE_DAYS).length

  const actionOptions = useMemo(
    () => [...new Set(items.map((i) => i.action))].sort().map((a) => ({ value: a, label: a })),
    [items],
  )

  // The same four dropdowns as the Requisitions list. Each offers only what is in the queue right now; an item that has no
  // value for a filter (an advance settlement has no purpose or project) drops out while that filter is set.
  const statusOptions = useMemo(() => {
    const byStatus = new Map<string, string>()
    for (const i of items) if (!byStatus.has(i.status)) byStatus.set(i.status, i.statusLabel)
    return [...byStatus]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [items])
  const purposeOptions = useMemo(
    () =>
      [...new Set(items.map((i) => i.purpose).filter((p): p is string => !!p))]
        .map((p) => ({ value: p, label: t(`req.purpose.${p}`, { defaultValue: titleCase(p) }) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [items, t],
  )
  const organizerOptions = useMemo(
    () =>
      [...new Set(items.map((i) => i.organizer).filter((o): o is string => !!o))]
        .sort((a, b) => a.localeCompare(b))
        .map((o) => ({ value: o, label: o })),
    [items],
  )
  const projectOptions = useMemo(() => {
    const byProject = new Map<string, string>()
    for (const i of items)
      if (i.projectId && i.projectLabel && !byProject.has(i.projectId))
        byProject.set(i.projectId, i.projectLabel)
    return [...byProject]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [items])

  const filtered = items.filter((i) => {
    if (kindFilter && i.kind !== kindFilter) return false
    if (actionFilter && i.action !== actionFilter) return false
    if (statusFilter && i.status !== statusFilter) return false
    if (purposeFilter && i.purpose !== purposeFilter) return false
    if (organizerFilter && i.organizer !== organizerFilter) return false
    if (projectFilter && i.projectId !== projectFilter) return false
    if (priorityFilter && i.priority !== priorityFilter) return false
    if (quick === 'approval' && !i.needsApproval) return false
    if (quick === 'overdue' && daysSince(i.updatedAt) < OVERDUE_DAYS) return false
    if (search) {
      const q = search.toLowerCase()
      if (
        !i.number.toLowerCase().includes(q) &&
        !i.headline.toLowerCase().includes(q) &&
        !i.sub.toLowerCase().includes(q) &&
        !i.action.toLowerCase().includes(q)
      )
        return false
    }
    return true
  })

  // A changed filter goes back to page 1; the first run must not, or a remembered page would be lost on return.
  const filterState = {
    search,
    kindFilter,
    actionFilter,
    statusFilter,
    purposeFilter,
    organizerFilter,
    projectFilter,
    priorityFilter,
    quick,
  }
  const filtersSeen = useRef(filterState)
  useEffect(() => {
    const prev = filtersSeen.current
    if (
      (Object.keys(filterState) as (keyof typeof filterState)[]).every(
        (k) => prev[k] === filterState[k],
      )
    )
      return
    filtersSeen.current = filterState
    setPage(1)
  }, [
    search,
    kindFilter,
    actionFilter,
    statusFilter,
    purposeFilter,
    organizerFilter,
    projectFilter,
    priorityFilter,
    quick,
  ])
  useEffect(() => {
    try {
      sessionStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify({ ...filterState, page }))
    } catch {
      // storage blocked: the filters just are not remembered
    }
  }, [
    search,
    kindFilter,
    actionFilter,
    statusFilter,
    purposeFilter,
    organizerFilter,
    projectFilter,
    priorityFilter,
    quick,
    page,
  ])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const moreFilterCount = (priorityFilter ? 1 : 0) + (quick ? 1 : 0)
  const anyFilter =
    !!(
      search ||
      kindFilter ||
      actionFilter ||
      statusFilter ||
      purposeFilter ||
      organizerFilter ||
      projectFilter
    ) || moreFilterCount > 0
  const clearAllFilters = () => {
    setSearch('')
    setKindFilter('')
    setActionFilter('')
    setStatusFilter('')
    setPurposeFilter('')
    setOrganizerFilter('')
    setProjectFilter('')
    setPriorityFilter('')
    setQuick('')
  }
  const rtl = useIsRtl()
  const filterBoxes = denseFormStyles(theme, { rtl, dark: themeKey === 'black' })
  const optionLabel = (options: { value: string; label: string }[], value: string) =>
    options.find((o) => o.value === value)?.label ?? value
  // The applied filters as chips: each can be taken off with one click, and a filter no visible box shows (a tile's quick
  // filter, Priority inside More Filters) is named too, so a short list is never a mystery.
  const filterChips: FilterChip[] = [
    ...(kindFilter
      ? [
          {
            key: 'kind',
            label: t('queue.type'),
            value: t(`queue.kind.${kindFilter}`, { defaultValue: kindFilter }),
            onRemove: () => {
              setKindFilter('')
            },
          },
        ]
      : []),
    ...(statusFilter
      ? [
          {
            key: 'status',
            label: t('req.list.status'),
            value: optionLabel(statusOptions, statusFilter),
            onRemove: () => {
              setStatusFilter('')
            },
          },
        ]
      : []),
    ...(purposeFilter
      ? [
          {
            key: 'purpose',
            label: t('req.list.purpose'),
            value: optionLabel(purposeOptions, purposeFilter),
            onRemove: () => {
              setPurposeFilter('')
            },
          },
        ]
      : []),
    ...(organizerFilter
      ? [
          {
            key: 'organizer',
            label: t('req.list.organizer'),
            value: organizerFilter,
            onRemove: () => {
              setOrganizerFilter('')
            },
          },
        ]
      : []),
    ...(projectFilter
      ? [
          {
            key: 'project',
            label: t('req.list.project'),
            value: optionLabel(projectOptions, projectFilter),
            onRemove: () => {
              setProjectFilter('')
            },
          },
        ]
      : []),
    ...(actionFilter
      ? [
          {
            key: 'action',
            label: t('queue.action'),
            value: actionFilter,
            onRemove: () => {
              setActionFilter('')
            },
          },
        ]
      : []),
    ...(priorityFilter
      ? [
          {
            key: 'priority',
            label: t('req.list.priority'),
            value: t(`req.priority.${priorityFilter}`, { defaultValue: titleCase(priorityFilter) }),
            onRemove: () => {
              setPriorityFilter('')
            },
          },
        ]
      : []),
    ...(quick
      ? [
          {
            key: 'quick',
            label: quick === 'approval' ? t('queue.needsMyApproval') : t('queue.overdue'),
            onRemove: () => {
              setQuick('')
            },
          },
        ]
      : []),
  ]

  const columns: Column<QueueItem>[] = [
    {
      key: 'number',
      header: t('queue.item'),
      mobilePrimary: true,
      render: (i) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              fontSize: '10px',
              fontWeight: 700,
              letterSpacing: '0.04em',
              color: theme.textSecondary,
              background: theme.bgSurfaceHover,
              border: `1px solid ${theme.border}`,
              borderRadius: '4px',
              padding: '1px 6px',
            }}
          >
            {KIND_TAGS[i.kind]}
          </span>
          <span style={{ fontWeight: 600, color: theme.accent, fontSize: '13px' }}>{i.number}</span>
          {(i.priority === 'emergency' || i.priority === 'high') && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                textTransform: 'uppercase',
                color: i.priority === 'emergency' ? '#dc2626' : '#d97706',
              }}
            >
              {i.priority}
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'headline',
      header: t('queue.details'),
      mobileSecondary: true,
      render: (i) => (
        <div>
          <div style={{ fontSize: '13px', color: theme.textPrimary }}>{i.headline}</div>
          {i.sub && <div style={{ fontSize: '11px', color: theme.textMuted }}>{i.sub}</div>}
        </div>
      ),
    },
    {
      key: 'action',
      header: t('queue.yourAction'),
      mobilePriority: 1,
      render: (i) => (
        <span style={{ fontSize: '13px', fontWeight: 600, color: theme.textPrimary }}>
          {i.action}
        </span>
      ),
    },
    {
      key: 'role',
      header: t('queue.yourRole'),
      mobileLabel: t('queue.mobileRole'),
      mobilePriority: 3,
      render: (i) => <span style={{ fontSize: '13px', color: theme.textSecondary }}>{enumLabel(i.role)}</span>,
    },
    {
      key: 'status',
      header: t('queue.status'),
      mobilePriority: 2,
      render: (i) => <Badge variant={i.statusVariant}>{i.statusLabel}</Badge>,
    },
    {
      key: 'waiting',
      header: t('queue.waiting'),
      mobilePriority: 4,
      render: (i) => {
        const d = daysSince(i.updatedAt)
        const late = d >= OVERDUE_DAYS
        return (
          <span
            style={{
              fontSize: '13px',
              whiteSpace: 'nowrap',
              fontWeight: late ? 600 : 400,
              color: late ? theme.danger : theme.textSecondary,
            }}
          >
            {d === 1 ? '1 day' : `${d} days`}
          </span>
        )
      },
    },
  ]

  const toggleQuick = (k: string) => {
    setQuick((q) => (q === k ? '' : k))
  }

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '2400px' }}>
      <PageTitle
        icon="doc"
        title={t('queue.myQueue')}
        subtitle={t('queue.everythingWaitingOnYouRequisitionsPurchase')}
      />

      <KpiRow>
        <KpiTile
          tone="accent"
          icon="doc"
          label={t('queue.myQueue')}
          value={items.length}
          sub={t('queue.actionsRequired')}
          loading={loading}
          active={!anyFilter}
          onClick={clearAllFilters}
        />
        <KpiTile
          tone="info"
          icon="doc"
          label={t('queue.requisitions')}
          value={count('requisition')}
          sub={t('queue.awaitingYourAction')}
          loading={loading}
          active={kindFilter === 'requisition'}
          onClick={() => {
            setKindFilter((k) => (k === 'requisition' ? '' : 'requisition'))
          }}
        />
        <KpiTile
          tone="success"
          icon="cart"
          label={t('queue.purchaseOrders')}
          value={count('po')}
          sub={t('queue.awaitingYourAction')}
          loading={loading}
          active={kindFilter === 'po'}
          onClick={() => {
            setKindFilter((k) => (k === 'po' ? '' : 'po'))
          }}
        />
        <KpiTile
          tone="warning"
          icon="clock"
          label={t('queue.needsMyApproval')}
          value={approvalCount}
          sub={t('queue.awaitingYourSignOff')}
          loading={loading}
          active={quick === 'approval'}
          onClick={() => {
            toggleQuick('approval')
          }}
        />
        <KpiTile
          tone="danger"
          icon="alert"
          label={t('queue.overdue')}
          value={overdueCount}
          sub={`Waiting ${OVERDUE_DAYS}+ days`}
          loading={loading}
          active={quick === 'overdue'}
          onClick={() => {
            toggleQuick('overdue')
          }}
        />
      </KpiRow>

      <Card padding="md" style={{ borderRadius: '14px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={t('queue.searchNumberProjectVendorAction')}
          />
          <PillSelect
            label={t('queue.type')}
            value={kindFilter}
            options={KIND_OPTIONS.map((o) => ({
              ...o,
              label: t(`queue.kind.${o.value}`, { defaultValue: o.label }),
            }))}
            onChange={setKindFilter}
          />
          <PillSelect
            label={t('req.list.status')}
            value={statusFilter}
            options={statusOptions}
            onChange={setStatusFilter}
          />
          <PillSelect
            label={t('req.list.purpose')}
            value={purposeFilter}
            options={purposeOptions}
            onChange={setPurposeFilter}
          />
          <PillSelect
            label={t('req.list.organizer')}
            value={organizerFilter}
            options={organizerOptions}
            onChange={setOrganizerFilter}
          />
          <PillSelect
            label={t('req.list.project')}
            value={projectFilter}
            options={projectOptions}
            onChange={setProjectFilter}
          />
          <PillSelect
            label={t('queue.action')}
            value={actionFilter}
            options={actionOptions}
            onChange={setActionFilter}
          />
          <MoreFilters activeCount={moreFilterCount}>
            <FilterField label={t('req.list.priority')}>
              <select
                value={priorityFilter}
                onChange={(e) => {
                  setPriorityFilter(e.target.value)
                }}
                style={filterBoxes.selectStyle}
              >
                <option value="">{t('req.list.all')}</option>
                {QUEUE_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`req.priority.${p}`, { defaultValue: titleCase(p) })}
                  </option>
                ))}
              </select>
            </FilterField>
            {anyFilter && (
              <ActionButton size="sm" variant="ghost" onClick={clearAllFilters}>
                {t('req.list.clearAllFilters')}
              </ActionButton>
            )}
          </MoreFilters>
          <IconButton
            title={t('queue.refresh')}
            onClick={() => {
              void refetchPO()
              void refetchReq()
              loadFinanceItems()
            }}
          >
            <Icon name="refresh" size={16} />
          </IconButton>
        </div>

        <FilterChips
          chips={filterChips}
          onClearAll={clearAllFilters}
          clearAllLabel={t('common.clearAll')}
        />

        <div style={{ marginTop: '14px' }}>
          {!loading && filtered.length === 0 ? (
            <div style={{ padding: '56px 16px', textAlign: 'center' }}>
              <div style={{ fontSize: '15px', fontWeight: 600, color: theme.textPrimary }}>
                {anyFilter ? t('queue.nothingMatchesTheseFilters') : t('queue.youReAllCaughtUp')}
              </div>
              <div style={{ fontSize: '13px', color: theme.textMuted, marginTop: '4px' }}>
                {anyFilter
                  ? t('queue.clearAFilterToSeeThe')
                  : t('queue.noRequisitionsPurchaseOrdersOrApprovals')}
              </div>
              {anyFilter && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  style={{
                    marginTop: '10px',
                    border: 'none',
                    background: 'none',
                    color: theme.accent,
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {t('queue.clearFilters')}
                </button>
              )}
            </div>
          ) : (
            <Table
              columns={columns}
              data={pageRows}
              loading={loading}
              rowKey="key"
              onRowClick={(i) => {
                navigate(i.href)
              }}
              getRowStyle={(i) =>
                daysSince(i.updatedAt) >= OVERDUE_DAYS
                  ? { borderInlineStart: `3px solid ${theme.danger}` }
                  : {}
              }
            />
          )}
        </div>
        {filtered.length > 0 && (
          <Pagination
            page={safePage}
            pageSize={PAGE_SIZE}
            total={filtered.length}
            onChange={setPage}
          />
        )}
      </Card>
    </div>
  )
}
