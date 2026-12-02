import { gql } from '@apollo/client'

export const PO_FX_RATES_QUERY = gql`
  query POFxRates {
    poFxRates {
      base_currency
      rates {
        currency_code
        rate_to_base
        is_default
      }
    }
  }
`

export const VENDORS_QUERY = gql`
  query Vendors {
    vendors {
      id
      name
      legal_name
      tax_id
      currency_code
      payment_terms_days
      country_code
      is_active
      contact_email
      withholding_tax_rate
      is_cash_purchase
    }
  }
`

export const VENDOR_QUERY = gql`
  query Vendor($id: ID!) {
    vendor(id: $id) {
      id
      name
      legal_name
      tax_id
      currency_code
      payment_terms_days
      country_code
      city
      address
      contact_name
      contact_email
      contact_phone
      withholding_tax_rate
      bank_name
      is_active
    }
  }
`

export const CREATE_VENDOR = gql`
  mutation CreateVendor($input: VendorInput!) {
    createVendor(input: $input) {
      id
      name
    }
  }
`

export const UPDATE_VENDOR = gql`
  mutation UpdateVendor($id: ID!, $input: VendorInput!) {
    updateVendor(id: $id, input: $input) {
      id
      name
    }
  }
`

export const PURCHASE_ORDERS_QUERY = gql`
  query PurchaseOrders($status: String, $vendorId: ID, $projectId: ID, $productId: ID, $myPOsOnly: Boolean) {
    purchaseOrders(status: $status, vendor_id: $vendorId, project_id: $projectId, product_id: $productId, myPOsOnly: $myPOsOnly) {
      id
      po_number
      vendor_name
      vendor_id
      status
      priority
      total_amount
      viewerCanSeeTotals
      currency_code
      currencyTotals {
        currency_code
        subtotal
        line_count
      }
      created_at
      analytic_account_id
      expected_delivery_date
      assigned_to_email
      organizerName
      invoice_count
      project_id
      projectCode
      projectName
      requisitionNumber
      branch_id
      branch_name
      itemSearchText
    }
  }
`

// Used by Record Receipt and Create Return, not the PO detail page (that's
// PO_LIFECYCLE_QUERY) — deliberately points at purchaseOrderForAction, not
// purchaseOrder, since those two forms have their own authorization and
// shouldn't be subject to the PO detail page's viewerRestricted gate. See
// that resolver's comment in services/gateway for why.
export const PURCHASE_ORDER_QUERY = gql`
  query PurchaseOrder($id: ID!) {
    purchaseOrder: purchaseOrderForAction(id: $id) {
      id
      po_number
      status
      # set while Finance has sent the PO back to its requisition's Organizer Review (migration 337)
      returned_to_organizer_at
      returned_to_organizer_reason
      requisition_id
      currency_code
      total_amount
      subtotal
      tax_amount
      vendor_id
      vendor_name
      analytic_account_id
      analytic_account_name
      expected_delivery_date
      notes
      created_by_email
      created_at
      fx_rate
      pdf_path
      assigned_to_email
      assigned_receiver_name
      branch_id
      branch_name
      purpose
      delivery_destination
      linkedProjectId
      funding_source
      funding_advance_id
      funding_advance_number
      funding_employee_name
      lines {
        id
        line_number
        product_id
        product_name
        sku
        description
        qty
        unit_price
        currency_code
        total
        uom
        qty_received
        qty_from_stock
        account_id
        account_code
        account_name
        cost_center_id
        cost_center_name
        advance_settlement_id
      }
      receipts {
        id
        status
        receipt_date
        location_id
        location_name
        notes
        received_by_email
        received_by_name
        received_from_name
        location_notes
        created_at
        lines {
          id
          po_line_id
          description
          qty_received
          actual_unit_price
        }
        photos {
          id
          fileId
          label
          category
          originalFilename
          downloadUrl
          createdAt
        }
      }
      approval_log {
        id
        action
        user_email
        notes
        created_at
      }
    }
  }
`

export const CREATE_PO = gql`
  mutation CreatePurchaseOrder($input: POInput!) {
    createPurchaseOrder(input: $input) {
      id
      po_number
      status
      assigned_receiver_id
      assigned_receiver_name
    }
  }
`

export const UPDATE_PO = gql`
  mutation UpdatePurchaseOrder($id: ID!, $input: POInput!) {
    updatePurchaseOrder(id: $id, input: $input) {
      id
      status
    }
  }
`

export const RECORD_RECEIPT = gql`
  mutation RecordReceipt($poId: ID!, $input: ReceiptInput!) {
    recordReceipt(poId: $poId, input: $input) {
      id
      status
      receipt_date
      received_by_name
      received_from_name
      location_notes
    }
  }
`

export const CONFIRM_RECEIPT = gql`
  mutation ConfirmReceipt($id: ID!, $bypassPhotos: Boolean, $bypassReason: String) {
    confirmReceipt(id: $id, bypassPhotos: $bypassPhotos, bypassReason: $bypassReason) {
      id
      status
    }
  }
`

export const CANCEL_RECEIPT = gql`
  mutation CancelReceipt($id: ID!) {
    cancelReceipt(id: $id) {
      id
      status
    }
  }
`

export const REVERSE_RECEIPT = gql`
  mutation ReverseReceipt($id: ID!, $reason: String!) {
    reverseReceipt(id: $id, reason: $reason) {
      id
      status
      reversed_at
      reversal_reason
      reversed_by_email
    }
  }
`

export const ADD_PO_LOG_NOTE = gql`
  mutation AddPOLogNote($poId: ID!, $note: String!) {
    addPOLogNote(poId: $poId, note: $note) {
      id
      action
      user_email
      notes
      created_at
    }
  }
`

// ── PO Returns (vendor returns) ───────────────────────────────────────────────
// Ported from the deleted services/procurement REST route; one fragment so the
// list, detail and every action return the same shape.
const PO_RETURN_FIELDS = gql`
  fragment POReturnFields on POReturn {
    id
    po_id
    po_number
    vendor_name
    return_number
    return_type
    status
    notes
    damage_description
    total_returned_value
    currency_code
    created_by_email
    approved_by_email
    created_at
    submitted_at
    approved_at
    credited_at
    credit_note_reference
    responsible_employee_id
    responsible_employee_name
    responsible_employee_number
    deduct_from_salary
    deduction_amount
    deduction_request_id
    deduction_status
    deduction_applied_at
    items {
      id
      po_line_id
      description
      quantity_returned
      original_unit_price
      assessed_unit_price
      line_total
      damage_notes
    }
  }
`

export const PO_RETURNS_QUERY = gql`
  ${PO_RETURN_FIELDS}
  query POReturns($poId: ID!) {
    poReturns(poId: $poId) {
      ...POReturnFields
    }
  }
`

export const PO_RETURN_QUERY = gql`
  ${PO_RETURN_FIELDS}
  query POReturn($id: ID!) {
    poReturn(id: $id) {
      ...POReturnFields
    }
  }
`

export const CREATE_PO_RETURN = gql`
  ${PO_RETURN_FIELDS}
  mutation CreatePOReturn($poId: ID!, $input: POReturnInput!) {
    createPOReturn(poId: $poId, input: $input) {
      ...POReturnFields
    }
  }
`

export const SUBMIT_PO_RETURN = gql`
  ${PO_RETURN_FIELDS}
  mutation SubmitPOReturn($id: ID!) {
    submitPOReturn(id: $id) {
      ...POReturnFields
    }
  }
`

export const APPROVE_PO_RETURN = gql`
  ${PO_RETURN_FIELDS}
  mutation ApprovePOReturn($id: ID!, $input: ApprovePOReturnInput) {
    approvePOReturn(id: $id, input: $input) {
      ...POReturnFields
    }
  }
`

export const CREDIT_PO_RETURN = gql`
  ${PO_RETURN_FIELDS}
  mutation CreditPOReturn($id: ID!, $creditNoteReference: String) {
    creditPOReturn(id: $id, creditNoteReference: $creditNoteReference) {
      ...POReturnFields
    }
  }
`

export const DELETE_PO_RETURN = gql`
  mutation DeletePOReturn($id: ID!) {
    deletePOReturn(id: $id)
  }
`

export const RECORD_DIRECT_DELIVERY = gql`
  mutation RecordDirectDelivery($poId: ID!, $input: DirectDeliveryInput!) {
    recordDirectDelivery(poId: $poId, input: $input) {
      poId
      status
    }
  }
`

// Take back (part of) a delivery that went straight to the jobsite: it has no receipt to reverse (playbook #150).
export const UNDO_DIRECT_DELIVERY = gql`
  mutation UndoDirectDelivery($poId: ID!, $input: UndoDirectDeliveryInput!) {
    undoDirectDelivery(poId: $poId, input: $input) {
      poId
      status
    }
  }
`

// ── Store In (PO receipts, company-wide) ──────────────────────────────────────

const PO_RECEIPT_FIELDS = gql`
  fragment POReceiptFields on POReceipt {
    id
    po_id
    po_number
    vendor_name
    received_from_name
    base_currency_code
    receipt_number
    receipt_date
    location_name
    notes
    received_by_email
    received_by_name
    location_notes
    created_at
    is_invoiced
    status
    confirmed_at
    reversed_at
    reversal_reason
    reversed_by_email
    lines {
      po_line_id
      description
      product_name
      product_name_ar
      sku
      uom
      unit_price
      currency_code
      fx_rate_to_base
      qty_received
    }
    photos {
      id
      fileId
      label
      category
      originalFilename
      downloadUrl
      createdAt
    }
  }
`

export const RECEIVABLE_PURCHASE_ORDERS_QUERY = gql`
  query ReceivablePurchaseOrders($projectId: ID) {
    receivablePurchaseOrders(projectId: $projectId) {
      id
      po_number
      vendor_name
      status
      project_id
      projectCode
      projectName
    }
  }
`

export const PO_RECEIPTS_QUERY = gql`
  ${PO_RECEIPT_FIELDS}
  query POReceipts {
    poReceipts {
      ...POReceiptFields
    }
  }
`

export const PO_RECEIPT_QUERY = gql`
  ${PO_RECEIPT_FIELDS}
  query POReceipt($id: ID!) {
    poReceipt(id: $id) {
      ...POReceiptFields
    }
  }
`

export const REQUEST_UPLOAD_URL = gql`
  mutation RequestUploadUrl(
    $filename: String!
    $mimeType: String!
    $sizeBytes: Int!
    $category: String!
  ) {
    requestUploadUrl(
      filename: $filename
      mimeType: $mimeType
      sizeBytes: $sizeBytes
      category: $category
    ) {
      fileId
      uploadUrl
      fileKey
      expiresInSeconds
    }
  }
`

export const CONFIRM_UPLOAD = gql`
  mutation ConfirmUpload($fileId: ID!) {
    confirmUpload(fileId: $fileId) {
      id
      originalFilename
      status
    }
  }
`

export const ATTACH_RECEIPT_PHOTO = gql`
  mutation AttachReceiptPhoto($receiptId: ID!, $fileId: ID!, $label: String) {
    attachReceiptPhoto(receiptId: $receiptId, fileId: $fileId, label: $label) {
      id
      fileId
      label
      category
      originalFilename
      createdAt
    }
  }
`

// ── PO Lifecycle (Fix 2A/2C) ──────────────────────────────────────────────────

export const MY_PO_QUEUE_QUERY = gql`
  query MyPOQueue {
    myPOQueue {
      id
      po_number
      requisitionNumber
      priority
      projectCode
      projectName
      organizerName
      status
      currency_code
      total_amount
      created_at
      updated_at
      organizer_id
      project_id
      vendor_id
      vendor_name
      delivery_destination
    }
  }
`

export const PO_LIFECYCLE_QUERY = gql`
  query PurchaseOrderLifecycle($id: ID!) {
    purchaseOrder(id: $id) {
      id
      po_number
      status
      priority
      requisition_id
      requisitionNumber
      viewerRestricted
      currency_code
      base_currency_code
      total_amount
      subtotal
      currencyTotals {
        currency_code
        subtotal
        line_count
      }
      returnedTotals {
        currency_code
        ordered
        returned
        net
      }
      vendor_id
      vendor_name
      analytic_account_id
      project_id
      organizer_id
      assigned_approver_id
      store_keeper_id
      store_pricing_id
      procurement_officer_id
      procurement_2nd_id
      assigned_receiver_id
      assigned_receiver_name
      purpose
      delivery_destination
      linkedProjectId
      linkedMoId
      projectCode
      projectName
      branch_id
      branch_name
      company_name
      funding_source
      funding_decided
      funding_advance_id
      funding_advance_number
      funding_employee_name
      fundingAdvances {
        currency_code
        advance_id
        advance_number
        employee_name
      }
      assigned_buyer_user_id
      assigned_buyer_name
      buyerNames
      callerIsBuyer
      callerHasStorePricingPosition
      callerHasMarketPricingPosition
      callerHasStoreKeeperPosition
      callerIsFinanceTeam
      expected_delivery_date
      notes
      created_by_email
      created_at
      updated_at
      machineryPhotoAlert
      lines {
        id
        product_id
        product_name
        product_name_ar
        sku
        description
        qty
        uom
        qty_received
        actual_unit_price
        store_price
        store_price_currency
        inventory_cost
        inventory_cost_currency
        market_price
        market_price_currency
        fx_rate_to_base
        currency_code
        requested_currency_code
        verified_price
        verified_price_currency
        in_stock
        qty_from_stock
        source_location_id
        source_location_name
        source_company_id
        source_company_name
        source_average_cost
        unit_price
        initial_unit_price
        total
        audit_status
        audit_note
        audit_flagged_by_email
        audit_flagged_at
        flag_reason
        flagged_at
        flagged_by_name
        flagged_from_status
        flag_addressed_at
        flag_resolved_at
        flag_resolved_by_name
        account_id
        account_code
        account_name
        cost_center_id
        cost_center_name
        advance_settlement_id
        is_bought
      }
      receipts {
        id
        receipt_number
        status
        receipt_date
        location_id
        location_name
        received_by_email
        received_by_name
        received_from_name
        location_notes
        notes
        created_at
        lines {
          id
          po_line_id
          description
          qty_received
          actual_unit_price
        }
        photos {
          id
          fileId
          label
          category
          originalFilename
          downloadUrl
          createdAt
        }
      }
      approval_log {
        id
        action
        user_email
        notes
        created_at
      }
      edit_requests {
        id
        po_id
        status
        changes
        request_notes
        requested_by
        requested_by_email
        requested_by_name
        reviewed_by
        reviewed_by_email
        reviewed_by_name
        review_notes
        reviewed_at
        created_at
        auto_applied
      }
    }
  }
`

// The money effect of an edit request: dry-run for a pending one (reviewers only), as recorded
// for a reviewed one. Null when it is not available.
export const PO_EDIT_REQUEST_IMPACT_QUERY = gql`
  query POEditRequestImpact($requestId: ID!) {
    poEditRequestImpact(requestId: $requestId) {
      totals {
        currency_code
        before
        after
      }
      lines {
        id
        line_number
        description
        currency_code
        before
        after
      }
      failure
    }
  }
`

export const SUBMIT_PO_EDIT_REQUEST = gql`
  mutation SubmitPOEditRequest($id: ID!, $changes: String!, $notes: String) {
    submitPOEditRequest(id: $id, changes: $changes, notes: $notes) {
      id
      status
      created_at
      requested_by_email
    }
  }
`

export const APPROVE_PO_EDIT_REQUEST = gql`
  mutation ApprovePOEditRequest($id: ID!, $requestId: ID!, $reviewNotes: String) {
    approvePOEditRequest(id: $id, requestId: $requestId, reviewNotes: $reviewNotes) {
      id
      status
      reviewed_at
      reviewed_by_email
      review_notes
    }
  }
`

export const REJECT_PO_EDIT_REQUEST = gql`
  mutation RejectPOEditRequest($id: ID!, $requestId: ID!, $reviewNotes: String!) {
    rejectPOEditRequest(id: $id, requestId: $requestId, reviewNotes: $reviewNotes) {
      id
      status
      reviewed_at
      reviewed_by_email
      review_notes
    }
  }
`

export const ADMIN_CORRECT_PO = gql`
  mutation AdminCorrectPO($id: ID!, $changes: String!, $reason: String!) {
    adminCorrectPO(id: $id, changes: $changes, reason: $reason) {
      id
    }
  }
`

export const PO_STOCK_AVAILABILITY_QUERY = gql`
  query POStockAvailability($poId: ID!) {
    poStockAvailability(poId: $poId) {
      lineId
      productId
      productName
      description
      qtyRequired
      qtyOnHand
      qtyAvailable
      isAvailable
      byLocation {
        companyId
        companyName
        locationId
        locationName
        qtyOnHand
        qtyAvailable
        averageCost
      }
    }
  }
`

export const SUBMIT_PO_TO_INVENTORY = gql`
  mutation SubmitPOToInventoryCheck($id: ID!, $notes: String) {
    submitPOToInventoryCheck(id: $id, notes: $notes) {
      id
      status
    }
  }
`

export const CONFIRM_PO_INVENTORY = gql`
  mutation ConfirmPOInventoryCheck(
    $id: ID!
    $lineStockQtys: [StockConfirmLineInput!]!
    $notes: String
  ) {
    confirmPOInventoryCheck(id: $id, lineStockQtys: $lineStockQtys, notes: $notes) {
      id
      status
    }
  }
`

export const APPROVE_STOCK_ISSUANCE = gql`
  mutation ApproveStockIssuance($id: ID!, $notes: String) {
    approveStockIssuance(id: $id, notes: $notes) {
      id
      status
    }
  }
`

export const MO_MISSING_COMPONENTS_QUERY = gql`
  query MOmissingComponents($moId: ID!) {
    moMissingComponents(moId: $moId) {
      bomLineId
      componentProductId
      productName
      uom
      qtyRequired
      qtyOnHand
      qtyAvailable
      qtyShortfall
      hasSufficientStock
    }
  }
`

export const SUBMIT_PO_STORE_PRICING = gql`
  mutation SubmitPOStorePricing($id: ID!, $linePrices: [LinePriceInput!]) {
    submitPOStorePricing(id: $id, linePrices: $linePrices) {
      id
      status
    }
  }
`

export const SUBMIT_PO_MARKET_PRICING = gql`
  mutation SubmitPOMarketPricing($id: ID!, $vendorId: ID, $linePrices: [MarketPriceInput!]) {
    submitPOMarketPricing(id: $id, vendorId: $vendorId, linePrices: $linePrices) {
      id
      status
    }
  }
`

export const SUBMIT_PO_PRICE_VERIFICATION = gql`
  mutation SubmitPOPriceVerification(
    $id: ID!
    $verificationNotes: String
    $lineAdjustments: [PriceAdjustmentInput]
  ) {
    submitPOPriceVerification(
      id: $id
      verificationNotes: $verificationNotes
      lineAdjustments: $lineAdjustments
    ) {
      id
      status
    }
  }
`

// Migration 279 — every reject/send-back mutation now requires at least one
// flagged line (lineId + reason); see LineFlagInput's own schema comment.
export const REJECT_PO_TO_MARKET = gql`
  mutation RejectPOToMarketPricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectPOToMarketPricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REJECT_PO_VERIFICATION_TO_MARKET_PRICING = gql`
  mutation RejectPOVerificationToMarketPricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectPOVerificationToMarketPricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REJECT_PO_VERIFICATION_TO_STORE_PRICING = gql`
  mutation RejectPOVerificationToStorePricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectPOVerificationToStorePricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

// Shared by both PO and requisition lines — po_lines is the one table both
// document types' lines live in, so this one mutation works for either.
export const RESOLVE_LINE_FLAG = gql`
  mutation ResolveLineFlag($lineId: ID!) {
    resolveLineFlag(lineId: $lineId)
  }
`


export const APPROVE_PO = gql`
  mutation ApprovePO($id: ID!) {
    approvePO(id: $id) {
      id
      status
    }
  }
`

export const REJECT_PO = gql`
  mutation RejectPO($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectPO(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REOPEN_PO = gql`
  mutation ReopenPO($id: ID!) {
    reopenPO(id: $id) {
      id
      status
    }
  }
`

export const CANCEL_PO = gql`
  mutation CancelPO($id: ID!, $reason: String) {
    cancelPO(id: $id, reason: $reason) {
      id
      status
    }
  }
`

export const SEND_PO_TO_AUDIT = gql`
  mutation SendPOToAudit($id: ID!) {
    sendPOToAudit(id: $id) {
      id
      status
    }
  }
`

export const PASS_PO_AUDIT = gql`
  mutation PassPOAudit($id: ID!) {
    passPOAudit(id: $id) {
      id
      status
    }
  }
`

// Finance sends a PO that failed its review back to the requisition's Organizer Review; the PO keeps its number (migration 337)
export const RETURN_PO_TO_ORGANIZER = gql`
  mutation ReturnPOToOrganizer($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]) {
    returnPOToOrganizer(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const FAIL_PO_AUDIT = gql`
  mutation FailPOAudit($id: ID!, $notes: String) {
    failPOAudit(id: $id, notes: $notes) {
      id
      status
    }
  }
`

export const SET_PO_LINE_AUDIT_STATUS = gql`
  mutation SetPOLineAuditStatus(
    $poId: ID!
    $lineId: ID!
    $auditStatus: String!
    $auditNote: String
  ) {
    setPOLineAuditStatus(
      poId: $poId
      lineId: $lineId
      auditStatus: $auditStatus
      auditNote: $auditNote
    ) {
      id
      audit_status
      audit_note
    }
  }
`

export const SET_PO_LINE_ACCOUNTING = gql`
  mutation SetPOLineAccounting($poId: ID!, $lineId: ID!, $glAccountId: ID, $costCenterId: ID) {
    setPOLineAccounting(
      poId: $poId
      lineId: $lineId
      glAccountId: $glAccountId
      costCenterId: $costCenterId
    ) {
      id
      account_id
      account_code
      account_name
      cost_center_id
      cost_center_name
    }
  }
`

export const MARK_PO_LINE_BOUGHT = gql`
  mutation MarkPOLineBought($poId: ID!, $lineId: ID!, $bought: Boolean!) {
    markPOLineBought(poId: $poId, lineId: $lineId, bought: $bought) {
      id
      is_bought
      actual_unit_price
    }
  }
`

export const FINISH_BUYING_PO = gql`
  mutation FinishBuyingPO($poId: ID!) {
    finishBuyingPO(poId: $poId) {
      id
      status
    }
  }
`

export const SET_PO_FUNDING = gql`
  mutation SetPOFunding(
    $id: ID!
    $fundingSource: String!
    $fundingAdvanceId: ID
    $fundingAdvances: [POFundingAdvanceInput!]
  ) {
    setPOFunding(
      id: $id
      fundingSource: $fundingSource
      fundingAdvanceId: $fundingAdvanceId
      fundingAdvances: $fundingAdvances
    ) {
      id
      funding_source
      funding_decided
      funding_advance_id
      funding_advance_number
      funding_employee_name
      fundingAdvances {
        currency_code
        advance_id
        advance_number
        employee_name
      }
    }
  }
`

export const COMPLETE_PO = gql`
  mutation CompletePO($id: ID!, $receiptNotes: String) {
    completePO(id: $id, receiptNotes: $receiptNotes) {
      id
      status
    }
  }
`

export const DELETE_PO = gql`
  mutation DeletePO($id: ID!, $reason: String) {
    deletePO(id: $id, reason: $reason) {
      id
      status
    }
  }
`

export const ADMIN_SET_PO_STATUS = gql`
  mutation AdminSetPOStatus($id: ID!, $status: String!) {
    adminSetPOStatus(id: $id, status: $status) {
      id
      status
    }
  }
`

// ── PO Positions ──────────────────────────────────────────────────────────────

export const PO_POSITIONS_QUERY = gql`
  query GetPOPositions($projectId: ID, $departmentId: ID, $branchId: ID) {
    poPositions(projectId: $projectId, departmentId: $departmentId, branchId: $branchId) {
      id
      employeeId
      employeeName
      position
      projectId
      projectName
      departmentId
      departmentName
      branchId
      branchName
      isActive
      createdAt
    }
  }
`

export const ASSIGN_PO_POSITION = gql`
  mutation AssignPOPosition($input: POPositionInput!) {
    assignPOPosition(input: $input) {
      id
      employeeName
      position
      branchId
      branchName
    }
  }
`

export const REMOVE_PO_POSITION = gql`
  mutation RemovePOPosition($id: ID!) {
    removePOPosition(id: $id)
  }
`

export const SET_PO_PRIORITY = gql`
  mutation SetPOPriority($id: ID!, $priority: String!) {
    setPOPriority(id: $id, priority: $priority) {
      id
      priority
    }
  }
`

export const SET_PO_RECEIVER = gql`
  mutation SetPOReceiver($id: ID!, $employeeId: ID) {
    setPOReceiver(id: $id, employeeId: $employeeId) {
      id
      assigned_receiver_id
      assigned_receiver_name
    }
  }
`

export const SET_PO_VENDOR = gql`
  mutation SetPOVendor($id: ID!, $vendorId: ID) {
    setPOVendor(id: $id, vendorId: $vendorId) {
      id
      vendor_id
      vendor_name
    }
  }
`

export const SET_PO_LINE_ACTUAL_PRICE = gql`
  mutation SetPOLineActualPrice($poId: ID!, $lineId: ID!, $actualUnitPrice: Float) {
    setPOLineActualPrice(poId: $poId, lineId: $lineId, actualUnitPrice: $actualUnitPrice) {
      id
      actual_unit_price
    }
  }
`

export const PO_LINE_COMMENTS_QUERY = gql`
  query POLineComments($poId: ID!) {
    poLineComments(poId: $poId) {
      id
      po_line_id
      comment
      created_by_name
      created_at
      flag
      resolved
      resolved_by
      resolved_at
      resolved_by_email
    }
  }
`

export const ADD_PO_LINE_COMMENT = gql`
  mutation AddPOLineComment($poId: ID!, $lineId: ID!, $comment: String!, $flag: String) {
    addPOLineComment(poId: $poId, lineId: $lineId, comment: $comment, flag: $flag) {
      id
      po_line_id
      comment
      created_by_name
      created_at
      flag
      resolved
    }
  }
`

export const RESOLVE_PO_LINE_COMMENT = gql`
  mutation ResolvePOLineComment($poId: ID!, $commentId: ID!) {
    resolvePOLineComment(poId: $poId, commentId: $commentId) {
      id
      resolved
      resolved_at
    }
  }
`

// The pictures of one purchase order's receipts, for the viewer window (pages/procurement/purchase-orders/PoPhotoViewerPage.tsx).
// The buyers' receipts and the delivery photos come from entityAttachments(purchase_order); these are the ones on the receipts.
export const PO_PHOTOS_QUERY = gql`
  query POPhotos($id: ID!) {
    purchaseOrder(id: $id) {
      id
      po_number
      status
      receipts {
        id
        status
        receipt_date
        photos {
          id
          fileId
          label
          category
          originalFilename
          downloadUrl
          createdAt
        }
      }
    }
  }
`
