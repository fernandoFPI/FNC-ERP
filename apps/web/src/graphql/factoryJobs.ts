import { gql } from '@apollo/client'

// Factory jobs (playbook #175, slice 3): the factory's side of a factory_job requisition the requester has approved.

export const FACTORY_JOBS_QUERY = gql`
  query FactoryJobs($status: String) {
    factoryJobs(status: $status) {
      id
      job_number
      status
      requisition_id
      requisition_number
      requester_company_name
      project_code
      project_name
      created_at
      caller_can_manage
    }
  }
`

export const FACTORY_JOB_QUERY = gql`
  query FactoryJob($id: ID!) {
    factoryJob(id: $id) {
      id
      job_number
      status
      requisition_id
      requisition_number
      requester_company_id
      requester_company_name
      factory_company_id
      project_code
      project_name
      reason
      organizer_name
      decided_by_name
      decided_at
      returned_reason
      requisitions {
        id
        requisition_number
        status
        line_count
        created_at
      }
      done_by_name
      done_at
      created_at
      caller_can_manage
      lines {
        id
        line_number
        description
        product_name
        sku
        uom
        qty
      }
      stock_use {
        id
        description
        uom
        qty
        unit_cost
        currency_code
        source_location_name
      }
      invoice {
        id
        invoice_number
        status
        job_id
        job_number
        markup_pct
        markup_mode
        markup_set
        rejected_reason
        rejected_at
        issued_at
        accepted_at
        caller_can_edit
        caller_can_decide
        lines {
          id
          kind
          description
          uom
          qty
          unit_cost
          cost_amount
          currency_code
        }
        totals {
          currency_code
          cost
          markup
          total
          markup_pct
          set_total
        }
        transactions {
          id
          reference
          currency_code
          amount
          status
        }
      }
    }
  }
`

export const FACTORY_JOB_FOR_REQUISITION_QUERY = gql`
  query FactoryJobForRequisition($requisitionId: ID!) {
    factoryJobForRequisition(requisitionId: $requisitionId) {
      id
      job_number
      status
      returned_reason
      caller_can_manage
      factory_company_id
    }
  }
`

export const APPROVE_FACTORY_JOB_MUTATION = gql`
  mutation ApproveFactoryJob($id: ID!) {
    approveFactoryJob(id: $id) {
      id
      status
    }
  }
`

export const RETURN_FACTORY_JOB_MUTATION = gql`
  mutation ReturnFactoryJob($id: ID!, $reason: String!) {
    returnFactoryJob(id: $id, reason: $reason) {
      id
      status
    }
  }
`

export const COMPLETE_FACTORY_JOB_MUTATION = gql`
  mutation CompleteFactoryJob($id: ID!) {
    completeFactoryJob(id: $id) {
      id
      status
    }
  }
`

// Hand-written shapes of what the operations above return (the pages read these, not generated types).
export type FactoryJobStatus = 'pending_approval' | 'approved' | 'done' | 'returned'

export interface FactoryJobListItem {
  id: string
  job_number: string
  status: FactoryJobStatus
  requisition_id: string
  requisition_number: string | null
  requester_company_name: string | null
  project_code: string | null
  project_name: string | null
  created_at: string
  caller_can_manage: boolean
}

export interface FactoryJobLineItem {
  id: string
  line_number: number | null
  description: string | null
  product_name: string | null
  sku: string | null
  uom: string | null
  qty: string
}

export interface FactoryJobStockUseItem {
  id: string
  description: string | null
  uom: string | null
  qty: string
  unit_cost: string
  currency_code: string
  source_location_name: string | null
}

export interface FactoryJobRequisitionItem {
  id: string
  requisition_number: string
  status: string
  line_count: number
  created_at: string | null
}

export interface FactoryJobDetailData extends FactoryJobListItem {
  requester_company_id: string
  factory_company_id: string
  reason: string | null
  organizer_name: string | null
  decided_by_name: string | null
  decided_at: string | null
  returned_reason: string | null
  // the factory's own requisitions raised for this job (empty for the requester, who does not see them)
  requisitions: FactoryJobRequisitionItem[]
  done_by_name: string | null
  done_at: string | null
  lines: FactoryJobLineItem[] | null
  stock_use: FactoryJobStockUseItem[] | null
  invoice: FactoryJobInvoiceData | null
}

export interface FactoryJobForRequisition {
  id: string
  job_number: string
  status: FactoryJobStatus
  returned_reason: string | null
  caller_can_manage: boolean
  factory_company_id: string
}

export const SET_FACTORY_JOB_INVOICE_MARKUP_MUTATION = gql`
  mutation SetFactoryJobInvoiceMarkup($id: ID!, $markupPct: String!) {
    setFactoryJobInvoiceMarkup(id: $id, markupPct: $markupPct) {
      id
      status
    }
  }
`
export const SET_FACTORY_JOB_INVOICE_TOTALS_MUTATION = gql`
  mutation SetFactoryJobInvoiceTotals($id: ID!, $totals: [FactoryJobInvoiceTotalInput!]!) {
    setFactoryJobInvoiceTotals(id: $id, totals: $totals) {
      id
      status
    }
  }
`
export const ISSUE_FACTORY_JOB_INVOICE_MUTATION = gql`
  mutation IssueFactoryJobInvoice($id: ID!) {
    issueFactoryJobInvoice(id: $id) {
      id
      status
    }
  }
`
export const ACCEPT_FACTORY_JOB_INVOICE_MUTATION = gql`
  mutation AcceptFactoryJobInvoice($id: ID!) {
    acceptFactoryJobInvoice(id: $id) {
      id
      status
    }
  }
`
export const REJECT_FACTORY_JOB_INVOICE_MUTATION = gql`
  mutation RejectFactoryJobInvoice($id: ID!, $reason: String!) {
    rejectFactoryJobInvoice(id: $id, reason: $reason) {
      id
      status
    }
  }
`

export type FactoryJobInvoiceStatus = 'draft' | 'issued' | 'accepted'

export interface FactoryJobInvoiceData {
  id: string
  invoice_number: string
  status: FactoryJobInvoiceStatus
  job_id: string
  job_number: string | null
  markup_pct: string | null
  markup_mode: 'percent' | 'total'
  markup_set: boolean
  rejected_reason: string | null
  rejected_at: string | null
  issued_at: string | null
  accepted_at: string | null
  caller_can_edit: boolean
  caller_can_decide: boolean
  lines: {
    id: string
    kind: string
    description: string | null
    uom: string | null
    qty: string
    unit_cost: string | null
    cost_amount: string
    currency_code: string
  }[]
  totals: {
    currency_code: string
    cost: string
    markup: string
    total: string
    markup_pct: string | null
    set_total: string | null
  }[]
  transactions: {
    id: string
    reference: string | null
    currency_code: string
    amount: string
    status: string
  }[]
}
