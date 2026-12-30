import { gql } from '@apollo/client'

// G1 Phase 3 Milestone A screen 2 — the creation form. accountId/
// costCenterId per line are optional — createRequisition fills in a
// default (project's cost center for Project Supply, else the branch's;
// system_configuration's company-wide default account) when omitted.
export const CREATE_REQUISITION = gql`
  mutation CreateRequisition($input: RequisitionInput!) {
    createRequisition(input: $input) {
      id
      requisition_number
      status
    }
  }
`

// G1 Phase 3 Milestone A screen 2 — inventory-check panel. Company-wide
// scoped, same as poStockAvailability (not narrowed to the requisition's
// branch — see the resolver's own comment for why).
export const REQUISITION_STOCK_AVAILABILITY_QUERY = gql`
  query RequisitionStockAvailability($requisitionId: ID!) {
    requisitionStockAvailability(requisitionId: $requisitionId) {
      lineId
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
      }
    }
  }
`

// Reselect-item flow on the inventory-check panel — live preview of
// on-hand/available for whatever product the store keeper is considering
// swapping a line to, before they commit via confirmRequisitionInventoryCheck's
// own productId field. Batched (one call covers every line currently
// being reselected) since React hooks can't vary in count across renders.
export const REQUISITION_LINE_PRODUCT_AVAILABILITY_QUERY = gql`
  query RequisitionLineProductAvailability($requisitionId: ID!, $overrides: [LineProductOverrideInput!]!) {
    requisitionLineProductAvailability(requisitionId: $requisitionId, overrides: $overrides) {
      lineId
      productId
      productName
      productNameAr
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
      }
    }
  }
`

// The receipts window of a requisition in its organizer review (components/procurement/PoPhotoViewer.tsx): just the purchases,
// whose receipts are read one by one as attachments of the purchase.
export const REQUISITION_PHOTOS_QUERY = gql`
  query RequisitionPhotos($id: ID!) {
    requisition(id: $id) {
      id
      requisition_number
      status
      lines {
        id
        line_number
        description
        product_name
        purchases {
          id
          vendor_name
          qty
        }
      }
    }
  }
`

// G1 Phase 3 Milestone A screen 2 — RequisitionDetail. purchases is only
// populated when a line is fetched via this query (see POLine.purchases'
// schema comment) — it's the Items Bought record, read-only here (the
// Items Bought *action* UI is screen 3).
export const REQUISITION_QUERY = gql`
  query Requisition($id: ID!) {
    requisition(id: $id) {
      id
      requisition_number
      status
      priority
      purpose
      delivery_destination
      project_id
      projectName
      projectCode
      branch_id
      branch_name
      organizer_id
      organizerName
      procurementOfficerName
      assigned_approver_id
      assigned_receiver_id
      assigned_receiver_name
      notes
      # why the requisition is needed (migration 342)
      reason
      expected_delivery_date
      created_at
      updated_at
      callerHasStoreKeeperPosition
      callerHasStorePricingPosition
      callerHasMarketPricingPosition
      callerHasPriceVerificationPosition
      callerHasBuyerPosition
      callerCanApprove
      callerCanAssignDepartment
      callerCanDecideDepartmentReview
      # the organizer review BEFORE the approval (playbook #144): non-null only in that mode
      organizer_check {
        caller_can_act
      }
      department_review {
        employee_id
        employee_name
        status
        assigned_by_name
        assigned_at
        decided_at
        note
      }
      # the factory job this requisition was raised for (playbook #212); null for every other requisition
      factory_job {
        id
        job_number
        status
      }
      # notes approvers left when they approved (migration 348), oldest first
      approval_notes {
        id
        step
        note
        created_at
        author_name
      }
      owner_pricing_submitted_at
      procurement_pricing_submitted_at
      currencyTotals {
        currency_code
        subtotal
        line_count
      }
      lines {
        id
        line_number
        description
        product_id
        product_name
        product_name_ar
        sku
        qty
        uom
        currency_code
        unit_price
        initial_unit_price
        qty_from_stock
        source_location_id
        source_location_name
        source_average_cost
        store_price
        store_price_currency
        inventory_cost
        inventory_cost_currency
        cost_age_days
        cost_stale
        market_price
        market_price_currency
        verified_price
        verified_price_currency
        total
        qty_received
        actual_unit_price
        short_reason
        short_marked_at
        closed_at
        closed_reason
        review_added_at
        review_stock_qty
        review_can_undo_stock
        # a line made from a purchase when the purchase orders were created (the fork); the reopened review shows the original line only
        origin_line_id
        review_replaced {
          vendor
          qty
          price
          currency
          had_receipt
          bought_by
        }
        flag_reason
        flagged_at
        flagged_by_name
        flagged_from_status
        flag_addressed_at
        flag_resolved_at
        flag_resolved_by_name
        owner_handles
        purchases {
          id
          vendor_id
          vendor_name
          currency_code
          qty
          actual_unit_price
          discounted_unit_price
          line_total
          bought_at
          bought_by
          bought_by_name
          over_tolerance
          tolerance_approved_by
          receipt_file_id
          review_original_qty
          review_original_price
          review_original_currency
          review_receipt_changed_at
          review_receipt_was
          # Finance flagged this purchase's line when it sent the purchase order back to the organizer
          finance_flag_reason
          finance_flagged_by
          finance_flagged_at
          # this purchase can be removed on its own in a reopened review (playbook #172)
          review_can_remove
        }
      }
      # The organizer review (migration 329): filled only while the requisition is in organizer_review or review_approval.
      review {
        needs_approval
        approval_reason
        edited_count
        organizer_bought_count
        unsigned_tolerance_count
        added_count
        stocked_count
        receipt_changed_count
        removed_count
        # why the organizer made each change (migration 341)
        change_reasons {
          id
          kind
          target_id
          reason
          by_name
          at
        }
        removed_lines {
          id
          line_number
          description
          qty_ordered
          uom
          currency_code
          unit_price
          reason
          removed_by_name
          removed_at
          purchases {
            vendor
            qty
            price
            currency
            had_receipt
            bought_by
            part
          }
        }
        caller_can_edit
        caller_can_approve
        # the store keeper's sign-off on items taken from stock (migration 335)
        stock_review {
          status
          by_name
          at
          reason
        }
        caller_can_decide_stock
        # the purchase orders Finance sent back when this review was reopened for them (migration 337)
        reopened_pos {
          id
          po_number
          vendor_id
          vendor_name
          reason
          at
        }
        last_rejection {
          reason
          by_name
          at
        }
        totals {
          currency_code
          was
          now
          purchases
        }
      }
      approval_log {
        id
        from_status
        to_status
        action
        actor_id
        actor_name
        actor_position
        notes
        created_at
      }
      edit_requests {
        id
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

// Requisition-scoped edit requests — same submitPOEditRequest/
// approvePOEditRequest/rejectPOEditRequest mutations the PO detail page
// uses (they accept id OR requisitionId, mutually exclusive), just called
// with requisitionId instead. See resolvers.ts's applyRequisitionEditChanges
// for the field whitelist these changes payloads must stay within: header
// notes/priority/delivery_destination/branch_id, line description/
// qty_ordered/unit_price/uom/product_id.
export const SUBMIT_REQUISITION_EDIT_REQUEST = gql`
  mutation SubmitRequisitionEditRequest($requisitionId: ID!, $changes: String!, $notes: String) {
    submitPOEditRequest(requisitionId: $requisitionId, changes: $changes, notes: $notes) {
      id
      status
      created_at
      requested_by_email
    }
  }
`

export const APPROVE_REQUISITION_EDIT_REQUEST = gql`
  mutation ApproveRequisitionEditRequest($requisitionId: ID!, $requestId: ID!, $reviewNotes: String) {
    approvePOEditRequest(requisitionId: $requisitionId, requestId: $requestId, reviewNotes: $reviewNotes) {
      id
      status
      reviewed_at
      reviewed_by_email
      review_notes
    }
  }
`

export const REJECT_REQUISITION_EDIT_REQUEST = gql`
  mutation RejectRequisitionEditRequest($requisitionId: ID!, $requestId: ID!, $reviewNotes: String!) {
    rejectPOEditRequest(requisitionId: $requisitionId, requestId: $requestId, reviewNotes: $reviewNotes) {
      id
      status
      reviewed_at
      reviewed_by_email
      review_notes
    }
  }
`

export const REQUISITION_CHILD_POS_QUERY = gql`
  query RequisitionChildPurchaseOrders($requisitionId: ID!) {
    requisitionChildPurchaseOrders(requisitionId: $requisitionId) {
      id
      po_number
      status
      vendor_id
      vendor_name
      total_amount
      currency_code
      currencyTotals {
        currency_code
        subtotal
        line_count
      }
      created_at
    }
  }
`

export const SUBMIT_REQUISITION_TO_INVENTORY_CHECK = gql`
  mutation SubmitRequisitionToInventoryCheck($id: ID!, $notes: String) {
    submitRequisitionToInventoryCheck(id: $id, notes: $notes) {
      id
      status
    }
  }
`

// Direct supply: straight from draft to the approver, no inventory check and no pricing step.
export const SUBMIT_REQUISITION_DIRECT_SUPPLY = gql`
  mutation SubmitRequisitionDirectSupply($id: ID!, $notes: String) {
    submitRequisitionDirectSupply(id: $id, notes: $notes) {
      id
      status
    }
  }
`

// Factory job: straight from draft to the approval (the owner approves it), no inventory check and no pricing step.
export const SUBMIT_REQUISITION_FACTORY_JOB = gql`
  mutation SubmitRequisitionFactoryJob($id: ID!, $notes: String) {
    submitRequisitionFactoryJob(id: $id, notes: $notes) {
      id
      status
    }
  }
`

export const CONFIRM_REQUISITION_INVENTORY_CHECK = gql`
  mutation ConfirmRequisitionInventoryCheck(
    $id: ID!
    $lineStockQtys: [StockConfirmLineInput!]!
    $notes: String
  ) {
    confirmRequisitionInventoryCheck(id: $id, lineStockQtys: $lineStockQtys, notes: $notes) {
      id
      status
    }
  }
`

// The store keeper double-checked an item's Cost: its 30-day clock restarts (playbook #111).
export const CONFIRM_REQUISITION_STOCK_COST = gql`
  mutation ConfirmRequisitionStockCost($requisitionId: ID!, $productId: ID!) {
    confirmRequisitionStockCost(requisitionId: $requisitionId, productId: $productId)
  }
`

export const SUBMIT_REQUISITION_STORE_PRICING = gql`
  mutation SubmitRequisitionStorePricing($id: ID!, $linePrices: [RequisitionStorePriceInput!]) {
    submitRequisitionStorePricing(id: $id, linePrices: $linePrices) {
      id
      status
    }
  }
`

// Market pricing is done in two parts (migration 315): the owner's lines (side OWNER) and procurement's (side
// PROCUREMENT, also what an omitted side means). The requisition moves on when every side with lines has submitted.
export const SUBMIT_REQUISITION_MARKET_PRICING = gql`
  mutation SubmitRequisitionMarketPricing(
    $id: ID!
    $linePrices: [RequisitionMarketPriceInput!]
    $side: MarketPricingSide
  ) {
    submitRequisitionMarketPricing(id: $id, linePrices: $linePrices, side: $side) {
      id
      status
      owner_pricing_submitted_at
      procurement_pricing_submitted_at
    }
  }
`

// Take a line to price and buy yourself (byOwner true), or hand it back to procurement (false).
export const SET_REQUISITION_LINE_OWNER = gql`
  mutation SetRequisitionLineOwner($lineId: ID!, $byOwner: Boolean!) {
    setRequisitionLineOwner(lineId: $lineId, byOwner: $byOwner) {
      id
      owner_handles
    }
  }
`

export const VERIFY_REQUISITION_PRICES = gql`
  mutation VerifyRequisitionPrices(
    $id: ID!
    $verificationNotes: String
    $lineAdjustments: [RequisitionPriceVerificationAdjustment!]
  ) {
    verifyRequisitionPrices(id: $id, verificationNotes: $verificationNotes, lineAdjustments: $lineAdjustments) {
      id
      status
    }
  }
`

// price_verification-only reject destinations — mirror PurchaseOrderDetail's
// REJECT_PO_VERIFICATION_TO_MARKET_PRICING/REJECT_PO_VERIFICATION_TO_STORE_PRICING.
// RESET_REQUISITION_TO_DRAFT and REJECT_REQUISITION_VERIFICATION_TO_INVENTORY_CHECK
// have no PO equivalent.
// Migration 279 — every reject/send-back mutation now requires at least one
// flagged line (lineId + reason); see LineFlagInput's own schema comment.
export const REJECT_REQUISITION_VERIFICATION_TO_MARKET_PRICING = gql`
  mutation RejectRequisitionVerificationToMarketPricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionVerificationToMarketPricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REJECT_REQUISITION_VERIFICATION_TO_STORE_PRICING = gql`
  mutation RejectRequisitionVerificationToStorePricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionVerificationToStorePricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const RESET_REQUISITION_TO_DRAFT = gql`
  mutation ResetRequisitionToDraft($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    resetRequisitionToDraft(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REJECT_REQUISITION_VERIFICATION_TO_INVENTORY_CHECK = gql`
  mutation RejectRequisitionVerificationToInventoryCheck($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionVerificationToInventoryCheck(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const APPROVE_REQUISITION = gql`
  mutation ApproveRequisition($id: ID!, $note: String) {
    approveRequisition(id: $id, note: $note) {
      id
      status
    }
  }
`

// Assign to department (migration 339, playbook #143). Every reply carries the review, so the page cannot blank it.
// The organizer review BEFORE the approval (playbook #144)
export const CONFIRM_ORGANIZER_CHECK = gql`
  mutation ConfirmOrganizerCheck($requisitionId: ID!, $note: String) {
    confirmOrganizerCheck(requisitionId: $requisitionId, note: $note) {
      id
      status
    }
  }
`

export const SEND_BACK_ORGANIZER_CHECK = gql`
  mutation SendBackOrganizerCheck(
    $requisitionId: ID!
    $destination: String!
    $reason: String!
    $lineFlags: [LineFlagInput!]!
  ) {
    sendBackOrganizerCheck(
      requisitionId: $requisitionId
      destination: $destination
      reason: $reason
      lineFlags: $lineFlags
    ) {
      id
      status
    }
  }
`

export const ASSIGN_REQUISITION_TO_DEPARTMENT = gql`
  mutation AssignRequisitionToDepartment($requisitionId: ID!, $employeeId: ID!) {
    assignRequisitionToDepartment(requisitionId: $requisitionId, employeeId: $employeeId) {
      id
      status
      department_review {
        employee_id
        employee_name
        status
        assigned_by_name
        assigned_at
        decided_at
        note
      }
    }
  }
`

export const WITHDRAW_REQUISITION_DEPARTMENT_ASSIGNMENT = gql`
  mutation WithdrawRequisitionDepartmentAssignment($requisitionId: ID!) {
    withdrawRequisitionDepartmentAssignment(requisitionId: $requisitionId) {
      id
      status
      department_review {
        employee_id
        employee_name
        status
        assigned_by_name
        assigned_at
        decided_at
        note
      }
    }
  }
`

export const APPROVE_REQUISITION_DEPARTMENT_REVIEW = gql`
  mutation ApproveRequisitionDepartmentReview($requisitionId: ID!, $note: String) {
    approveRequisitionDepartmentReview(requisitionId: $requisitionId, note: $note) {
      id
      status
      department_review {
        employee_id
        employee_name
        status
        assigned_by_name
        assigned_at
        decided_at
        note
      }
    }
  }
`

export const REJECT_REQUISITION_APPROVAL = gql`
  mutation RejectRequisitionApproval($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionApproval(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

// pending_approval-only reject destinations — mirror REJECT_PO_TO_MARKET.
// REJECT_REQUISITION_TO_INVENTORY_CHECK has no PO equivalent.
export const REJECT_REQUISITION_TO_MARKET_PRICING = gql`
  mutation RejectRequisitionToMarketPricing($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionToMarketPricing(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const REJECT_REQUISITION_TO_INVENTORY_CHECK = gql`
  mutation RejectRequisitionToInventoryCheck($id: ID!, $reason: String!, $lineFlags: [LineFlagInput!]!) {
    rejectRequisitionToInventoryCheck(id: $id, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const CANCEL_REQUISITION = gql`
  mutation CancelRequisition($id: ID!, $reason: String) {
    cancelRequisition(id: $id, reason: $reason) {
      id
      status
    }
  }
`

export const REQUISITIONS_QUERY = gql`
  query Requisitions($status: String, $projectId: ID, $branchId: ID, $myQueueOnly: Boolean) {
    requisitions(status: $status, projectId: $projectId, branchId: $branchId, myQueueOnly: $myQueueOnly) {
      id
      requisition_number
      status
      priority
      purpose
      delivery_destination
      project_id
      projectName
      projectCode
      branch_id
      branch_name
      organizer_id
      organizerName
      notes
      expected_delivery_date
      created_at
      updated_at
      itemSearchText
    }
  }
`

// ── G1 Phase 3 Milestone A screen 3 — Items Bought ──────────────────────

// Dedicated to the buying screen rather than reusing REQUISITION_QUERY —
// needs richer per-purchase fields (who bought/approved it, the receipt)
// that screen 2's read-only summary has no use for.
export const REQUISITION_ITEMS_BOUGHT_QUERY = gql`
  query RequisitionItemsBought($id: ID!) {
    requisition(id: $id) {
      id
      requisition_number
      status
      organizer_id
      organizerName
      procurementOfficerName
      callerHasBuyerPosition
      callerCanApprove
      lines {
        id
        description
        owner_handles
        product_id
        product_name
        product_name_ar
        sku
        qty
        uom
        currency_code
        unit_price
        approved_unit_price
        qty_from_stock
        short_reason
        short_marked_by
        short_marked_at
        account_id
        account_code
        account_name
        cost_center_id
        cost_center_name
        purchases {
          id
          vendor_id
          vendor_name
          currency_code
          qty
          actual_unit_price
          discounted_unit_price
          line_total
          bought_by
          bought_by_name
          bought_at
          over_tolerance
          tolerance_approved_by
          tolerance_approved_by_name
          receipt_file_id
          receipt_filename
        }
      }
    }
  }
`

// ── The organizer review (migration 329, playbook #115) ──────────────────────────────────────────────────────
// After Items Bought the organizer double-checks what was bought: he may change a purchase's quantity or price, confirm,
// ask a PO Admin to approve what he changed, or send the requisition back to the buyers. A PO Admin approves or rejects.
export const EDIT_REVIEW_PURCHASE = gql`
  mutation EditReviewPurchase(
    $purchaseId: ID!
    $qty: Float
    $actualUnitPrice: Float
    $discountedUnitPrice: Float
    $lineTotal: Float
    $currencyCode: String
    $reason: String
  ) {
    editReviewPurchase(
      purchaseId: $purchaseId
      qty: $qty
      actualUnitPrice: $actualUnitPrice
      discountedUnitPrice: $discountedUnitPrice
      lineTotal: $lineTotal
      currencyCode: $currencyCode
      reason: $reason
    ) {
      id
      qty
      actual_unit_price
      discounted_unit_price
      line_total
      currency_code
      review_original_qty
      review_original_price
      review_original_currency
    }
  }
`

// Migration 330: in the review the organizer can also add an item that was bought and forgotten (the line and its purchase
// together, with the receipt) and remove a line with a reason. Both count as changes a PO Admin has to approve.
export const ADD_REVIEW_LINE = gql`
  mutation AddReviewLine($input: AddReviewLineInput!) {
    addReviewLine(input: $input) {
      id
      status
    }
  }
`

// A purchase with no receipt photo gets one in the review (playbook #140): the organizer or an admin, in Organizer Review only, either a new file (fileId) or a photo the requisition already has on another purchase (reuseAttachmentId).
export const ATTACH_REVIEW_PURCHASE_RECEIPT = gql`
  mutation AttachReviewPurchaseReceipt($purchaseId: ID!, $fileId: ID, $reuseAttachmentId: ID) {
    attachReviewPurchaseReceipt(
      purchaseId: $purchaseId
      fileId: $fileId
      reuseAttachmentId: $reuseAttachmentId
    ) {
      id
      status
    }
  }
`

// The receipt of a purchase that already has one is replaced (migration 338, playbook #141): same arguments, and it needs a PO Admin's approval.
export const REPLACE_REVIEW_PURCHASE_RECEIPT = gql`
  mutation ReplaceReviewPurchaseReceipt(
    $purchaseId: ID!
    $fileId: ID
    $reuseAttachmentId: ID
    $reason: String
  ) {
    replaceReviewPurchaseReceipt(
      purchaseId: $purchaseId
      fileId: $fileId
      reuseAttachmentId: $reuseAttachmentId
      reason: $reason
    ) {
      id
      status
    }
  }
`

export const REMOVE_REVIEW_LINE = gql`
  mutation RemoveReviewLine($requisitionId: ID!, $lineId: ID!, $reason: String!) {
    removeReviewLine(requisitionId: $requisitionId, lineId: $lineId, reason: $reason) {
      id
      status
    }
  }
`

// Playbook #172: one purchase of an item that has several, in a review reopened for a purchase order Finance sent back.
export const REMOVE_REVIEW_PURCHASE = gql`
  mutation RemoveReviewPurchase($requisitionId: ID!, $purchaseId: ID!, $reason: String!) {
    removeReviewPurchase(requisitionId: $requisitionId, purchaseId: $purchaseId, reason: $reason) {
      id
      status
    }
  }
`

// Migration 332: cover the part of a line that was not bought from stock instead (it reserves the stock; the Store Out is made when
// the purchase orders are), and put it back.
export const TAKE_REVIEW_LINE_FROM_STOCK = gql`
  mutation TakeReviewLineFromStock(
    $requisitionId: ID!
    $lineId: ID!
    $sourceLocationId: ID!
    $qty: Float!
    $reason: String
  ) {
    takeReviewLineFromStock(
      requisitionId: $requisitionId
      lineId: $lineId
      sourceLocationId: $sourceLocationId
      qty: $qty
      reason: $reason
    ) {
      id
      status
    }
  }
`

// Migration 333: the line should come from stock instead of from what was bought: its purchases and receipts are removed (kept on the
// line for the approver) and its whole remaining quantity is reserved from the shelf.
export const REPLACE_REVIEW_PURCHASES_WITH_STOCK = gql`
  mutation ReplaceReviewPurchasesWithStock(
    $requisitionId: ID!
    $lineId: ID!
    $sourceLocationId: ID!
    $qty: Float
    $reason: String
  ) {
    replaceReviewPurchasesWithStock(
      requisitionId: $requisitionId
      lineId: $lineId
      sourceLocationId: $sourceLocationId
      qty: $qty
      reason: $reason
    ) {
      id
      status
    }
  }
`

// Migration 334: reverses the last "use stock instead" on a line (the stock goes back, the purchases are restored whole).
export const UNDO_REVIEW_STOCK_INSTEAD = gql`
  mutation UndoReviewStockInstead($requisitionId: ID!, $lineId: ID!) {
    undoReviewStockInstead(requisitionId: $requisitionId, lineId: $lineId) {
      id
      status
    }
  }
`

export const PUT_BACK_REVIEW_STOCK = gql`
  mutation PutBackReviewStock($requisitionId: ID!, $lineId: ID!) {
    putBackReviewStock(requisitionId: $requisitionId, lineId: $lineId) {
      id
      status
    }
  }
`

export const CONFIRM_REVIEW = gql`
  mutation ConfirmReview($requisitionId: ID!) {
    confirmReview(requisitionId: $requisitionId) {
      id
      status
    }
  }
`

export const SUBMIT_REVIEW_FOR_APPROVAL = gql`
  mutation SubmitReviewForApproval($requisitionId: ID!, $notes: String) {
    submitReviewForApproval(requisitionId: $requisitionId, notes: $notes) {
      id
      status
    }
  }
`

export const APPROVE_REVIEW = gql`
  mutation ApproveReview($requisitionId: ID!, $note: String) {
    approveReview(requisitionId: $requisitionId, note: $note) {
      id
      status
    }
  }
`

export const APPROVE_REVIEW_STOCK = gql`
  mutation ApproveReviewStock($requisitionId: ID!) {
    approveReviewStock(requisitionId: $requisitionId) {
      id
      status
    }
  }
`

export const REJECT_REVIEW_STOCK = gql`
  mutation RejectReviewStock($requisitionId: ID!, $reason: String!) {
    rejectReviewStock(requisitionId: $requisitionId, reason: $reason) {
      id
      status
    }
  }
`

export const REJECT_REVIEW = gql`
  mutation RejectReview($requisitionId: ID!, $reason: String!, $lineFlags: [LineFlagInput!]) {
    rejectReview(requisitionId: $requisitionId, reason: $reason, lineFlags: $lineFlags) {
      id
      status
    }
  }
`

export const SEND_BACK_TO_BUYING = gql`
  mutation SendBackToBuying($requisitionId: ID!, $reason: String!, $purchaseIds: [ID!]) {
    sendBackToBuying(requisitionId: $requisitionId, reason: $reason, purchaseIds: $purchaseIds) {
      id
      status
    }
  }
`

export const RECORD_LINE_PURCHASE = gql`
  mutation RecordLinePurchase($input: RecordLinePurchaseInput!) {
    recordLinePurchase(input: $input) {
      id
      po_line_id
      vendor_id
      vendor_name
      currency_code
      qty
      actual_unit_price
      discounted_unit_price
      line_total
      bought_by
      bought_by_name
      bought_at
      over_tolerance
      tolerance_approved_by
      receipt_file_id
      receipt_filename
    }
  }
`

export const APPROVE_TOLERANCE_PURCHASE = gql`
  mutation ApproveTolerancePurchase($purchaseId: ID!) {
    approveTolerancePurchase(purchaseId: $purchaseId) {
      id
      tolerance_approved_by
      tolerance_approved_by_name
    }
  }
`

export const REJECT_TOLERANCE_PURCHASE = gql`
  mutation RejectTolerancePurchase($purchaseId: ID!, $reason: String!) {
    rejectTolerancePurchase(purchaseId: $purchaseId, reason: $reason)
  }
`

export const MARK_REQUISITION_LINE_SHORT = gql`
  mutation MarkRequisitionLineShort($lineId: ID!, $reason: String!) {
    markRequisitionLineShort(lineId: $lineId, reason: $reason) {
      id
      short_reason
      short_marked_at
    }
  }
`

export const RESOLVE_REQUISITION_LINE_FROM_STOCK = gql`
  mutation ResolveRequisitionLineFromStock($lineId: ID!, $qty: Float!, $sourceLocationId: ID!) {
    resolveRequisitionLineFromStock(lineId: $lineId, qty: $qty, sourceLocationId: $sourceLocationId) {
      id
      qty_from_stock
      in_stock
      source_location_id
      source_location_name
      source_company_name
    }
  }
`

export const FINISH_BUYING_REQUISITION = gql`
  mutation FinishBuyingRequisition($id: ID!) {
    finishBuyingRequisition(id: $id) {
      id
      status
    }
  }
`

export const ENSURE_CASH_PURCHASE_VENDOR = gql`
  mutation EnsureCashPurchaseVendor {
    ensureCashPurchaseVendor {
      id
      name
      is_cash_purchase
    }
  }
`

// Reuses the generic upload-then-attach flow (REQUEST_UPLOAD_URL from
// graphql/procurement.ts + a plain POST to /api/v1/files/:id/content) —
// no dedicated mutation needed here, recordLinePurchase's own
// receiptFileId argument does the attaching.

// ── G1 Phase 3 Milestone A screen 5 — My Requisition Queue ──────────────

export const MY_REQUISITION_QUEUE_QUERY = gql`
  query MyRequisitionApprovalQueue {
    myRequisitionApprovalQueue {
      id
      requisition_number
      status
      priority
      purpose
      project_id
      projectCode
      projectName
      branch_id
      branch_name
      organizer_id
      organizerName
      dept_review_status
      in_organizer_check
      created_at
      updated_at
    }
  }
`
