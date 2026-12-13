import type { BadgeVariant } from '../components/ui/Badge'
import i18n from '../i18n'

// Ordered active statuses shown in the StatusBar (terminal states excluded)
export const PO_STATUSES = [
  { key: 'draft', label: 'Draft', sequence: 0 },
  { key: 'inventory_check', label: 'Inventory check', sequence: 1 },
  { key: 'store_pricing', label: 'Store pricing', sequence: 2 },
  { key: 'market_pricing', label: 'Market pricing', sequence: 3 },
  { key: 'price_verification', label: 'Price verification', sequence: 4 },
  { key: 'pending_approval', label: 'Pending approval', sequence: 5 },
  { key: 'approved', label: 'Approved', sequence: 6 },
  { key: 'ready_to_issue', label: 'Ready to issue', sequence: 7 },
  { key: 'items_bought', label: 'Items bought', sequence: 8 },
  { key: 'goods_received', label: 'Goods received', sequence: 9 },
  { key: 'finance_audit', label: 'Finance audit', sequence: 10 },
  { key: 'invoiced', label: 'Invoiced', sequence: 11 },
  { key: 'completed', label: 'Completed', sequence: 12 },
] as const

export type POStatus = (typeof PO_STATUSES)[number]['key'] | 'rejected' | 'cancelled' | 'deleted'

export const PO_TERMINAL_STATUSES = ['completed', 'rejected', 'cancelled', 'deleted'] as const

// G1 Phase 3 Milestone A — a per-vendor child PO (po.requisition_id set)
// is forked directly at 'bought' (finishBuyingRequisition) and never
// itself occupies any pre-buying status — that whole progression (draft
// .. items_bought) already happened on the requisition side, which has
// its own StatusBar for it (REQUISITION_STATUSES in
// requisition-constants.ts). So this list only covers what a child PO
// actually goes through itself: bought -> goods_received ->
// finance_review -> payment_pending -> closed. Kept alongside PO_STATUSES
// rather than folding into it, since a single PO row is only ever in one
// vocabulary at a time — see getStatusesForPO below for the pick.
export const CHILD_PO_STATUSES = [
  { key: 'bought', label: 'Bought', sequence: 8.5 },
  { key: 'goods_received', label: 'Goods received', sequence: 9 },
  { key: 'finance_review', label: 'Finance review', sequence: 10 },
  // Finance sent a PO that failed its review back to the requisition's Organizer Review (migration 337); it keeps its number
  { key: 'returned_to_organizer', label: 'Returned to organizer', sequence: 10.5 },
  { key: 'payment_pending', label: 'Payment pending', sequence: 11 },
  { key: 'closed', label: 'Closed', sequence: 12 },
] as const

export const CHILD_PO_TERMINAL_STATUSES = ['closed', 'rejected', 'cancelled', 'deleted'] as const

// Statuses a vendor return can be created from: goods have been received and
// the PO isn't in Finance's audit (passing an audit needs every line fully
// received, so a return mid-audit would change what Finance is checking).
// Old vocabulary: goods_received, invoiced, completed. G1 child vocabulary:
// goods_received, payment_pending, closed. One list for the Create Return
// buttons and the return form so they can't drift apart; the gateway keeps its
// own copy (PO_RETURNABLE_STATUSES in services/gateway/src/graphql/resolvers.ts)
// — change both together.
export const PO_RETURNABLE_STATUSES: readonly string[] = [
  'goods_received',
  'invoiced',
  'completed',
  'payment_pending',
  'closed',
]

// Combined, de-duplicated list of every status a PO row can actually carry —
// parent vocabulary (draft..completed) interleaved by sequence with the
// child-PO-only statuses (bought, finance_review, payment_pending, closed).
// For list-page filters (chips, status dropdown), which show both
// vocabularies side by side in one table. NOT for StatusBar, which must
// stay vocabulary-specific — see getStatusesForPO.
export const ALL_PO_STATUSES = [...PO_STATUSES, ...CHILD_PO_STATUSES]
  .filter((s, i, arr) => arr.findIndex((x) => x.key === s.key) === i)
  .sort((a, b) => a.sequence - b.sequence)

/** Picks the right ordered status list for a StatusBar, based on whether this PO is a G1 child. */
export function getStatusesForPO(po: { requisition_id?: string | null }): typeof PO_STATUSES | typeof CHILD_PO_STATUSES {
  return po.requisition_id ? CHILD_PO_STATUSES : PO_STATUSES
}

// The progress bar on the PO page shows a few phases, not a dot per status. The status names and labels are
// unchanged: a phase only says which stretch of the process a status belongs to. Every status sits in exactly one
// phase, in order (poPhases.test.ts fails when a status is added to the lists above and not placed here).
// A whole-flow PO (no requisition) goes through all of them; a child PO (forked at Finish Buying) has only five
// statuses, so each is its own phase and its label is the status's own.
export const PO_PHASES = [
  { key: 'prepare', statuses: ['draft', 'inventory_check'] },
  { key: 'price', statuses: ['store_pricing', 'market_pricing', 'price_verification'] },
  { key: 'approve', statuses: ['pending_approval', 'approved', 'ready_to_issue'] },
  { key: 'buy', statuses: ['items_bought', 'goods_received'] },
  { key: 'finance', statuses: ['finance_audit', 'invoiced'] },
  { key: 'done', statuses: ['completed'] },
] as const

export const CHILD_PO_PHASES = [
  { key: 'bought', statuses: ['bought'] },
  { key: 'goods_received', statuses: ['goods_received'] },
  // a PO sent back to the organizer is still in Finance's stretch of the process: the bar does not move
  { key: 'finance_review', statuses: ['finance_review', 'returned_to_organizer'] },
  { key: 'payment_pending', statuses: ['payment_pending'] },
  { key: 'closed', statuses: ['closed'] },
] as const

/** The phases to draw for this PO: its own five for a forked child PO, the whole-flow six otherwise. */
export function getPhasesForPO(po: {
  requisition_id?: string | null
}): typeof PO_PHASES | typeof CHILD_PO_PHASES {
  return po.requisition_id ? CHILD_PO_PHASES : PO_PHASES
}

const PO_PHASE_LABELS: Record<string, string> = {
  prepare: 'Prepare',
  price: 'Price',
  approve: 'Approve',
  buy: 'Buy and receive',
  finance: 'Finance',
  done: 'Done',
}

/** A phase's label. A child PO's phases are its statuses, so they read as the status does. */
export function getPOPhaseLabel(key: string): string {
  if (CHILD_PO_STATUSES.some((s) => s.key === key)) return getPOStatusLabel(key)
  return i18n.t(`po.phase.${key}`, { defaultValue: PO_PHASE_LABELS[key] ?? key })
}

export const PO_POSITIONS = [
  {
    key: 'buyer',
    label: 'Buyer',
    description:
      'Ticks off PO lines as bought during the Items bought stage, once approved. Typically scoped by branch — the branch a PO belongs to determines whose buyer position applies.',
  },
  {
    key: 'store_keeper',
    label: 'Store Keeper',
    description:
      'Approves stock issuance (Store Out) and confirms Inventory Check (alongside the PO organizer).',
  },
  {
    key: 'store_pricing',
    label: 'Store Pricing',
    description: 'Enters internal stock pricing during the Store pricing stage.',
  },
  {
    key: 'procurement_officer',
    label: 'Procurement Officer',
    description: 'Adds vendor quotes during the Market pricing stage.',
  },
  {
    key: 'procurement_2nd',
    label: 'Procurement 2nd',
    description:
      'Cross-checks market prices and submits for approval during Requisitions’ Price verification stage. PO price verification stays organizer-or-admin only — this position does not apply there.',
  },
  {
    key: 'po_admin',
    label: 'PO Admin',
    description:
      'Manages PO Position assignments company-wide. Project/department scope has no effect on this position — it always acts company-wide.',
  },
  {
    key: 'factory_job_manager',
    label: 'Factory Job Manager',
    description:
      'In the factory company only, held company-wide: accepts or returns the jobs other companies ask the factory to make, and marks them done.',
  },
] as const

export type POPosition = (typeof PO_POSITIONS)[number]['key']

export const PO_STATUS_ACTIONS: Record<
  string,
  {
    label: string
    description: string
    requiredPosition?: string
    requiredRole?: string
    isOrganizer?: boolean
  }
> = {
  draft: {
    label: 'Submit for inventory check',
    description: 'The organizer submits the PO to verify stock availability',
    isOrganizer: true,
  },
  inventory_check: {
    label: 'Confirm inventory check',
    description: 'A Store Keeper confirms which items are available in stock',
    requiredPosition: 'store_keeper',
  },
  store_pricing: {
    label: 'Submit store pricing',
    description: 'Store pricing adds internal prices for available items',
    requiredPosition: 'store_pricing',
  },
  market_pricing: {
    label: 'Submit market pricing',
    description: 'Procurement officer adds external vendor quotes',
    requiredPosition: 'procurement_officer',
  },
  price_verification: {
    label: 'Submit for approval',
    description: 'The organizer cross-checks market prices and submits directly for approval',
    isOrganizer: true,
  },
  pending_approval: {
    label: 'Approve',
    description: 'Department head or admin approves the PO',
    requiredRole: 'dept_head_or_admin',
  },
  approved: {
    label: 'Record receipt',
    description: 'Record goods received — auto-transitions PO to goods_received',
    isOrganizer: true,
  },
  items_bought: {
    label: 'Mark items bought',
    description:
      'The assigned buyer ticks each line as bought and uploads the vendor receipt, then clicks Finish Buying to move the PO on to Goods Received.',
    requiredPosition: 'buyer',
  },
  ready_to_issue: {
    label: 'Issue stock',
    description:
      'Every line is fully covered from stock — the store keeper approves the issuance to complete the PO.',
    requiredPosition: 'store_keeper',
  },
  goods_received: {
    label: 'Record receipt / send to audit',
    description:
      'Organizer records the goods receipt, then sends the PO to finance for three-way match audit once every line is fully received.',
    isOrganizer: true,
  },
  finance_audit: {
    label: 'Audit lines / Pass or Fail audit',
    description:
      'Finance audits each line (qty, price). Pass → invoiced. Fail → back to goods_received.',
    requiredRole: 'finance',
  },
  invoiced: {
    label: 'Complete',
    description: 'Finance marks PO as completed after payment voucher is paid',
    requiredRole: 'finance',
  },
  // G1 Phase 3 Milestone A — child-vocabulary counterparts of the entries
  // above (bought instead of items_bought/approved, finance_review
  // instead of finance_audit, payment_pending instead of invoiced).
  // 'bought' itself is the child-PO equivalent of 'approved', not
  // 'items_bought' — the buying already happened on the requisition side
  // (recordLinePurchase, per vendor), so there's nothing left to tick off
  // here; the organizer just records the goods receipt.
  bought: {
    label: 'Record receipt',
    description:
      'Items for this purchase order were already bought at the requisition’s Items Bought stage. Record a goods receipt to advance it to Goods Received.',
    isOrganizer: true,
  },
  finance_review: {
    label: 'Audit lines / Pass or Fail audit',
    description:
      'Finance audits each line (qty, price). Pass → payment_pending. Fail → back to goods_received.',
    requiredRole: 'finance',
  },
  payment_pending: {
    label: 'Complete',
    description: 'Finance marks the child PO as closed after payment voucher is paid',
    requiredRole: 'finance',
  },
  returned_to_organizer: {
    label: 'Waiting for the organizer',
    description:
      'Finance sent this purchase order back to its requisition’s Organizer Review. It keeps its number and is locked until that review is approved again.',
    isOrganizer: true,
  },
}

export function getPOStatusVariant(status: string): BadgeVariant {
  switch (status) {
    case 'draft':
      return 'neutral'
    case 'inventory_check':
      return 'info'
    case 'store_pricing':
      return 'info'
    case 'market_pricing':
      return 'info'
    case 'price_verification':
      return 'warning'
    case 'pending_approval':
      return 'warning'
    case 'approved':
      return 'accent'
    case 'ready_to_issue':
      return 'accent'
    case 'items_bought':
      return 'accent'
    case 'goods_received':
      return 'success'
    case 'finance_audit':
      return 'warning'
    case 'invoiced':
      return 'info'
    case 'completed':
      return 'success'
    case 'rejected':
      return 'danger'
    case 'cancelled':
      return 'neutral'
    case 'deleted':
      return 'danger'
    // G1 Phase 3 Milestone A — child vocabulary from 'bought' onward.
    case 'bought':
      return 'accent'
    case 'finance_review':
      return 'warning'
    case 'returned_to_organizer':
      return 'danger'
    case 'payment_pending':
      return 'info'
    case 'closed':
      return 'success'
    default:
      return 'neutral'
  }
}

/**
 * What an entry of the PO's Approval Log is called on its timeline: the action's name with spaces and a capital letter,
 * or a translation when `po.logAction.<action>` exists. The action itself is data from the server and stays English.
 */
export function getPOLogActionLabel(action: string): string {
  const plain = action.replace(/_/g, ' ')
  return i18n.t(`po.logAction.${action}`, {
    defaultValue: plain.charAt(0).toUpperCase() + plain.slice(1),
  })
}

/** The colour of an entry's dot, decided from the action's NAME (never from a translated sentence). */
export function getPOLogActionTone(action: string): 'success' | 'danger' | 'info' {
  if (action === 'approved') return 'success'
  if (action.startsWith('reject')) return 'danger'
  return 'info'
}

export function getPOStatusLabel(status: string): string {
  const found = PO_STATUSES.find((s) => s.key === status) ?? CHILD_PO_STATUSES.find((s) => s.key === status)
  const fallback = (() => {
    if (found) return found.label
    switch (status) {
      case 'rejected':
        return 'Rejected'
      case 'cancelled':
        return 'Cancelled'
      case 'deleted':
        return 'Deleted'
      default:
        return status.replace(/_/g, ' ')
    }
  })()
  return i18n.t(`po.status.${status}`, { defaultValue: fallback })
}
