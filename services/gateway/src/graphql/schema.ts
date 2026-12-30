export const typeDefs = `#graphql
  type Query {
    health: String

    # Finance
    accounts(type: String, is_active: Boolean): [Account]
    groupChartOfAccounts: [GroupAccount!]!
    journalEntries(status: String, from_date: String, to_date: String): [JournalEntry]
    trialBalance(as_of_date: String): [TrialBalanceLine]

    # Inventory
    # includeCentralWarehouse: also surface the group's central-warehouse
    # company's (Nishtimani Factory — companies.is_central_warehouse, see
    # migration 280) own products, not just this caller's company's own
    # catalog — for a line-item picker where the point is finding something
    # to source/request, not managing product master data. Ignored together
    # with the default (own-company) scoping when companyId targets a
    # specific foreign company outright. Defaults false so every existing
    # caller (the product catalog management page among them) keeps today's
    # own-company-only behavior unless it opts in.
    products(category: String, companyId: ID, includeCentralWarehouse: Boolean): [Product]
    stockBalances(product_id: ID, location_id: ID): [StockBalance]
    poStockAvailability(poId: ID!): [POLineAvailability!]!
    # G1 Phase 3 Milestone A screen 2 — requisition equivalent of
    # poStockAvailability, same formula and same POLineAvailability shape,
    # keyed on requisition_id/company_id instead of po_id. Company-wide
    # scoped exactly like poStockAvailability today — deliberately, per
    # review, since the byLocation breakdown already lets a store keeper
    # pick the right location by hand. Branch-subtree scoping is tracked
    # as G10 — see this query's resolver comment.
    requisitionStockAvailability(requisitionId: ID!): [POLineAvailability!]!
    # Live preview for the inventory-check reselect-item flow — same shape
    # and formula as requisitionStockAvailability's own per-line entry, but
    # computed against an arbitrary productId instead of the line's stored
    # one, so the panel can show real numbers for a candidate replacement
    # item before the store keeper commits to it via
    # confirmRequisitionInventoryCheck's own productId field. Batched (one
    # call for every line currently being reselected) rather than one query
    # per line, since the frontend can't call a variable number of hooks.
    requisitionLineProductAvailability(
      requisitionId: ID!
      overrides: [LineProductOverrideInput!]!
    ): [POLineAvailability!]!

    # Procurement
    vendors: [Vendor]
    purchaseOrders(status: String, vendor_id: ID, project_id: ID, product_id: ID, myPOsOnly: Boolean): [PurchaseOrder]
    purchaseOrder(id: ID!): PurchaseOrder
    requisition(id: ID!): Requisition
    # G1 Phase 3 Milestone A — list view (RequisitionsPage) and worklist
    # (myRequisitionApprovalQueue), mirroring purchaseOrders/myPOQueue.
    requisitions(status: String, projectId: ID, branchId: ID, myQueueOnly: Boolean): [Requisition!]!
    myRequisitionApprovalQueue: [Requisition!]!
    # G1 PR 4 — child POs Finish Buying forked for this requisition (or,
    # for pre-G1 data, the BECOMES_CHILD rows migration 258 kept in place).
    requisitionChildPurchaseOrders(requisitionId: ID!): [PurchaseOrder!]!
    # Same shape as purchaseOrder(id), but not subject to its viewerRestricted
    # gate — backs Record Receipt / Create Return, which have their own,
    # separate authorization (see the resolver's comment).
    purchaseOrderForAction(id: ID!): PurchaseOrder
    myPOQueue: [PurchaseOrder!]
    poPositions(projectId: ID, departmentId: ID, branchId: ID): [POPositionAssignment!]!
    poFxRates: POFxRatesResult!
    poReceipts: [POReceipt!]!
    poReceipt(id: ID!): POReceipt
    receivablePurchaseOrders(projectId: ID): [ReceivablePO!]!

    # Interco
    intercoTransactions(fromCompanyId: ID, toCompanyId: ID, status: String, transactionType: String, fromDate: String, toDate: String, page: Int, limit: Int): IntercoTransactionPage!

    # HR
    employees(department_id: ID, is_active: Boolean): [Employee]
    employee(id: ID!): Employee
    # The Performance tab of an employee (lib/employeePerformance.ts). days: 30, 90 or 365; left out means all time.
    employeePerformance(employeeId: ID!, days: Int): EmployeePerformance
    # Whether the caller may open that employee's Performance tab: the same rule the query enforces, so the page keeps no copy.
    canViewEmployeePerformance(employeeId: ID!): Boolean!
    findEmployeeAcrossCompanies(email: String!): EmployeeCrossCompanyMatch
    departments: [Department]
    workLocations(is_active: Boolean): [WorkLocation]
    attendanceLogs(employee_id: ID, from_date: String, to_date: String): [AttendanceLog]
    leaveRequests(employee_id: ID, status: String, from_date: String, to_date: String): [LeaveRequest]
    leaveRequest(id: ID!): LeaveRequest
    leaveTypes(is_active: Boolean): [LeaveType]
    leaveBalances(employee_id: ID!): [LeaveBalance]
    rechargeBundles(activeOnly: Boolean): [RechargeBundle!]!
    rechargeRequests(scope: String, status: String): [RechargeRequest!]!
    rechargeRequest(id: ID!): RechargeRequest
    rechargeCostCenter: RechargeCostCenterInfo
    rechargeAccounts: RechargeAccountsInfo!
    rechargeMonthlySummary(year: Int, month: Int): [RechargeMonthlySummaryEntry!]!
    bankDetailsSummary(employee_id: ID!): BankDetailsSummary
    shiftConfigs: [ShiftConfig]
    employeeCurrentShift(employee_id: ID!): EmployeeShift
    overtimeRequests(employee_id: ID, from_date: String, to_date: String): [OvertimeLog]
    payrollRuns(status: String): [PayrollRun]
    payrollRun(id: ID!): PayrollRun
    payslip(id: ID!): Payslip
    payslips(payroll_run_id: ID, employee_id: ID): [Payslip]
    employeeSalaryConfig(employee_id: ID!): SalaryConfig
    myPayslips: [Payslip]
    attendanceCalendar(employeeId: ID!, month: String!): [AttendanceDaySummary]
    attendanceSummary(employeeId: ID!, month: String!): EmployeeMonthSummary

    # Notifications
    notifications(is_read: Boolean, limit: Int): [Notification]
    unreadNotificationCount: Int!

    # Projects
    projects(status: [String], projectType: String, projectManagerId: ID, search: String, page: Int, limit: Int, includeAll: Boolean, myProjectsOnly: Boolean): ProjectList!
    project(id: ID!): Project

    # Rental
    equipmentAssets(status: String, category: String): [EquipmentAsset!]!
    rentalContracts(status: String, projectId: ID): [RentalContract!]!

    # Reporting
    projectProfitability(status: String): [ProjectProfitabilityRow!]!
    consolidatedTrialBalance(asOfDate: String!, currencyCode: String): ConsolidatedTBResult!

    # Invoicing
    projectContracts(projectId: ID, status: String): [ProjectContract!]!
    projectContract(id: ID!): ProjectContract
    projectInvoices(projectId: ID, contractId: ID, status: String): [ProjectInvoice!]!
    projectInvoice(id: ID!): ProjectInvoice
    contractRetention(contractId: ID!): ContractRetention
    projectInvoiceDefaults(contractId: ID!): ProjectInvoiceHeaderDefaults!
    materialIssues(projectId: ID, status: String, poId: ID, requisitionId: ID, receiptNumber: String): [MaterialIssue!]!
    materialIssue(id: ID!): MaterialIssue
    materialReturns(projectId: ID, poId: ID, productId: ID): [MaterialReturn!]!
    # At least one of poId/projectId must be given. poId is the primary,
    # real-world filter — "what's still returnable from this PO" — projectId
    # stays supported for any future project-wide view.
    returnableMaterialIssueLines(poId: ID, projectId: ID, productId: ID): [ReturnableIssueLine!]!
    returnableDirectDeliveryLines(poId: ID, projectId: ID, productId: ID): [ReturnableDirectDeliveryLine!]!
    # Equipment (returnable Store Out lines) still out with people, and what has come back.
    # status: open (default) | overdue | all. See lib/equipmentReturns.ts for the one rule behind the list and the summary.
    returnableItems(status: String, search: String): [ReturnableItem!]!
    returnableItemsSummary: ReturnableItemsSummary!
    # Transfers between two locations of the caller's company. status: in_transit | received | received_short | cancelled | all.
    storeTransfers(status: String, id: ID): [StoreTransfer!]!
    # What waits in the company's temporary stores and for how long; one rule behind the list and the summary (lib/storeTransfers.ts).
    tempStoreItems: [TempStoreItem!]!
    tempStoreSummary: TempStoreSummary!
    # One history of Store In, Store Out, transfers and equipment returns, newest first (lib/storeDocuments.ts). type: store_in | store_out | transfer | return.
    storeDocuments(type: String, locationId: ID, search: String): [StoreDocument!]!
    availableInvoiceCosts(invoiceId: ID!, sourceType: String): AvailableCosts!

    # Interco stock transfers
    intercoStockTransfers(fromCompanyId: ID, toCompanyId: ID, status: String, fromDate: String, toDate: String, page: Int, limit: Int): IntercoStockTransferPage!
    intercoStockTransfer(id: ID!): IntercoStockTransferDetail
    previewTransferPrice(productId: ID!, fromCompanyId: ID!, fromLocationId: ID!, qty: Float!, marketPrice: Float): TransferPricePreview!
    companyIntercoPricingSettings(companyId: ID!): CompanyIntercoPricingSettings

    # File & document management
    # disposition: 'inline' for in-page preview (image/PDF viewer), omitted or
    # anything else for a real download — validated server-side, never passed
    # through raw into the signed URL's Content-Disposition header.
    fileDownloadUrl(fileId: ID!, disposition: String): DownloadUrlPayload!
    entityAttachments(entityType: String!, entityId: ID!): [DocumentAttachment!]!

    # Variation Orders
    projectVariationOrders(projectId: ID!): [VariationOrder!]!
    projectVariationOrder(id: ID!): VariationOrder

    # Meetings / MOM
    projectMeetings(projectId: ID!): [Meeting!]!
    projectMeeting(id: ID!): Meeting
  }

  type Mutation {
    # File management
    requestUploadUrl(filename: String!, mimeType: String!, sizeBytes: Int!, category: String!): UploadUrlPayload!
    confirmUpload(fileId: ID!): GQLFile!
    attachFile(fileId: ID!, entityType: String!, entityId: ID!, label: String, isPrimary: Boolean): DocumentAttachment!
    detachFile(attachmentId: ID!, entityType: String!, entityId: ID!): Boolean!

    reachMilestone(contractId: ID!, milestoneId: ID!): ProjectMilestone!
    createContractMilestone(contractId: ID!, input: MilestoneInput!): ProjectMilestone!
    updateContractMilestone(id: ID!, input: MilestoneInput!): ProjectMilestone!
    deleteContractMilestone(id: ID!): Boolean!
    recordInvoicePayment(invoiceId: ID!, paymentDate: String!, amount: Float!, currencyCode: String, paymentReference: String, paymentMethod: String, notes: String): InvoicePayment!

    # G1 requisition lifecycle (PR 1: create + inventory check; PR 1b:
    # store/market pricing + verification. Single-approval-gate mutations
    # (approve/reject, Store Out draft creation) are PR 2)
    createRequisition(input: RequisitionInput!): Requisition!
    submitRequisitionToInventoryCheck(id: ID!, notes: String): Requisition!
    # Direct supply (purpose 'direct_supply', always tied to a project): straight from draft to the approver. No
    # inventory check and no pricing step; the Est. Unit Price typed at creation is the price. Refused for any
    # other purpose, and a direct supply is refused at submitRequisitionToInventoryCheck.
    submitRequisitionDirectSupply(id: ID!, notes: String): Requisition!
    submitRequisitionFactoryJob(id: ID!, notes: String): Requisition!
    confirmRequisitionInventoryCheck(id: ID!, lineStockQtys: [StockConfirmLineInput!]!, notes: String): Requisition!
    # The store keeper double-checked an item's Cost for this requisition: its 30-day clock restarts (products.cost_confirmed_at).
    # Store Keeper of the requisition or an admin; the product must be on one of the requisition's lines.
    confirmRequisitionStockCost(requisitionId: ID!, productId: ID!): Boolean!
    submitRequisitionStorePricing(id: ID!, linePrices: [RequisitionStorePriceInput!]): Requisition!
    # side: whose part of Market pricing is being submitted (migration 315). Omitted = PROCUREMENT, exactly the
    # single submit it always was. The requisition advances to Price verification once every side that has
    # lines to price has submitted.
    submitRequisitionMarketPricing(id: ID!, linePrices: [RequisitionMarketPriceInput!], side: MarketPricingSide): Requisition!
    # The owner (or procurement, stepping in) takes a line to price and buy himself, or hands it back.
    setRequisitionLineOwner(lineId: ID!, byOwner: Boolean!): POLine!
    verifyRequisitionPrices(id: ID!, verificationNotes: String, lineAdjustments: [RequisitionPriceVerificationAdjustment!]): Requisition!
    # note (all three approve mutations below): an optional note the approver leaves with the approval (migration 348); it is
    # kept with the requisition as approval_notes and never removed.
    approveRequisition(id: ID!, note: String): Requisition!
    # Assign to department (migration 339): a PO Admin / administrator hands a requisition at pending approval to one employee
    # who approves it first (or rejects it with rejectRequisitionApproval); the administrator's own approve waits for them.
    assignRequisitionToDepartment(requisitionId: ID!, employeeId: ID!): Requisition!
    # The organizer review before the approval (playbook #144): confirm it (it goes to Pending approval), or send it back to
    # draft, market_pricing or inventory_check with flagged lines and a reason.
    confirmOrganizerCheck(requisitionId: ID!, note: String): Requisition!
    sendBackOrganizerCheck(requisitionId: ID!, destination: String!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    withdrawRequisitionDepartmentAssignment(requisitionId: ID!): Requisition!
    approveRequisitionDepartmentReview(requisitionId: ID!, note: String): Requisition!
    rejectRequisitionApproval(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    # Mirrors rejectPOVerificationToMarketPricing/rejectPOVerificationToStorePricing —
    # same organizer/admin authorization as verifyRequisitionPrices itself,
    # no stock-reservation change (the from-stock portion confirmed at
    # inventory_check stays valid either way).
    rejectRequisitionVerificationToMarketPricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    rejectRequisitionVerificationToStorePricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    # Both release the requisition's existing stock reservations (same as
    # rejectRequisitionApproval does for pending_approval -> draft) since
    # they send it back past inventory_check, which will be redone.
    resetRequisitionToDraft(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    rejectRequisitionVerificationToInventoryCheck(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    # Mirrors rejectPOToMarketPricing — same dept-head/approver/admin
    # authorization as rejectRequisitionApproval itself.
    rejectRequisitionToMarketPricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!
    rejectRequisitionToInventoryCheck(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): Requisition!

    # G1 PR 3: Items Bought — record an actual purchase against a
    # requisition line (one call per vendor; call it more than once on the
    # same line, each against a different vendor, to split the line),
    # flag it over_tolerance against the line's approved_unit_price
    # snapshot, a supervisor override for that flag, and closing out a
    # line's unfulfillable remainder as short.
    recordLinePurchase(input: RecordLinePurchaseInput!): POLinePurchase!
    approveTolerancePurchase(purchaseId: ID!): POLinePurchase!
    # The reviewer's other option alongside approveTolerancePurchase — undoes
    # the recorded purchase entirely (and its receipts) instead of signing
    # off on the price, so the buyer records it again with a corrected one.
    rejectTolerancePurchase(purchaseId: ID!, reason: String!): Boolean!

    # The organizer review (migration 329): after Items Bought and before any purchase order exists, the organizer
    # double-checks what was bought. editReviewPurchase changes one purchase's quantity and/or price (organizer or an admin,
    # only in organizer_review). confirmReview creates the purchase orders when nothing was changed and the organizer did not
    # record any purchase himself; otherwise submitReviewForApproval asks a PO Admin, who approveReview's (creating the
    # purchase orders) or rejectReview's (back to the organizer, with a reason). sendBackToBuying returns the requisition
    # to the buyers, optionally removing purchases so they are recorded again.
    editReviewPurchase(purchaseId: ID!, qty: Float, actualUnitPrice: Float, discountedUnitPrice: Float, lineTotal: Float, currencyCode: String, reason: String): POLinePurchase!
    confirmReview(requisitionId: ID!): Requisition!
    submitReviewForApproval(requisitionId: ID!, notes: String): Requisition!
    approveReview(requisitionId: ID!, note: String): Requisition!
    # lineFlags (optional): the lines the approver marks as the problem, each with its own reason, like the other reject
    # mutations (migration 279). They show on those lines for the organizer, are marked addressed when he resubmits and
    # are resolved when the review ends (confirmed or approved).
    rejectReview(requisitionId: ID!, reason: String!, lineFlags: [LineFlagInput!]): Requisition!
    # Migration 335: while it waits in Re-approval, items the organizer took from stock need the store keeper's sign-off before
    # approveReview works. The store keeper cannot send the review back: a rejection is a reason the administrator reads.
    approveReviewStock(requisitionId: ID!): Requisition!
    rejectReviewStock(requisitionId: ID!, reason: String!): Requisition!
    sendBackToBuying(requisitionId: ID!, reason: String!, purchaseIds: [ID!]): Requisition!
    # Migration 330: in organizer_review the organizer can also add an item that was bought and forgotten (the line and its
    # purchase together, with the receipt) and remove a line with a reason. Both count as changes a PO Admin must approve.
    addReviewLine(input: AddReviewLineInput!): Requisition!
    # A purchase with no receipt photo cannot pass the review's receipt check and the review's receipts window is read-only, so the
    # organizer or an admin attaches one here, in organizer_review only, and only to a purchase that has none. fileId is a file the
    # caller uploaded (status uploaded) that nothing uses yet.
    # Exactly one of fileId (a new file) and reuseAttachmentId (a photo the requisition already has on another of its purchases:
    # one bill often covers several items).
    attachReviewPurchaseReceipt(purchaseId: ID!, fileId: ID, reuseAttachmentId: ID): Requisition!
    # The receipt of a purchase that already has one is replaced (migration 338): the organizer or an admin, in organizer_review only,
    # with the same arguments as attachReviewPurchaseReceipt. The old photo leaves this purchase only; the change needs a PO Admin's approval.
    replaceReviewPurchaseReceipt(purchaseId: ID!, fileId: ID, reuseAttachmentId: ID, reason: String): Requisition!
    removeReviewLine(requisitionId: ID!, lineId: ID!, reason: String!): Requisition!
    # Removes ONE purchase of an item that has several, in a review reopened for a purchase order Finance sent back (playbook #172):
    # the purchase, its receipt link and its line on the held purchase order go, the item and its other purchases stay. The organizer or
    # an admin, in organizer_review only; a reason is required; a PO Admin approves it with the other changes.
    removeReviewPurchase(requisitionId: ID!, purchaseId: ID!, reason: String): Requisition!
    # Migration 332: take the part of a line that was not bought from stock instead (it reserves the stock; the Store Out is
    # made when the purchase orders are), and put it back. A PO Admin approves it with the other changes.
    takeReviewLineFromStock(requisitionId: ID!, lineId: ID!, sourceLocationId: ID!, qty: Float!, reason: String): Requisition!
    putBackReviewStock(requisitionId: ID!, lineId: ID!): Requisition!
    # Migration 333: the line should come from stock instead of from what was bought: its purchases and receipts are removed (kept on
    # the line for the approver) and its whole remaining quantity is reserved from the shelf. A PO Admin approves it.
    # Migration 334: qty is optional. Left out it is the whole remaining quantity; less covers only that much from stock and takes it
    # off the purchases (newest first), so the rest stays bought.
    replaceReviewPurchasesWithStock(requisitionId: ID!, lineId: ID!, sourceLocationId: ID!, qty: Float, reason: String): Requisition!
    # Reverses the last replaceReviewPurchasesWithStock on the line: the stock is put back and the purchases restored whole.
    undoReviewStockInstead(requisitionId: ID!, lineId: ID!): Requisition!

    markRequisitionLineShort(lineId: ID!, reason: String!): POLine!
    # Stock arrived (anywhere in the group, including the central warehouse)
    # after this line's own Inventory Check already locked in "not
    # available" and sent it down the buy pipeline, but before it was
    # actually bought — lets a buyer close it out from that now-available
    # stock instead of going through with an unnecessary purchase. Same
    # accounting as Inventory Check's own from-stock lines (a reservation,
    # not an immediate stock move): the real deduction happens when the
    # requisition's items are later issued. Only usable on a line that
    # hasn't been marked short and still has something remaining to buy.
    resolveRequisitionLineFromStock(
      lineId: ID!
      qty: Float!
      sourceLocationId: ID!
    ): POLine!

    # G1 PR 4: Finish Buying — forks one child purchase_orders row per
    # distinct vendor among this requisition's recorded purchases, moving
    # the requisition from items_bought to sourcing.
    finishBuyingRequisition(id: ID!): Requisition!

    # G1 PR 5: completion evaluator + cancel guard.
    cancelChildPurchaseOrder(id: ID!, reason: String): PurchaseOrder!
    closeRequisitionLine(lineId: ID!, reason: String!): POLine!
    cancelRequisition(id: ID!, reason: String): Requisition!

    # PO lifecycle
    submitPOToInventoryCheck(id: ID!, notes: String): PurchaseOrder!
    confirmPOInventoryCheck(id: ID!, lineStockQtys: [StockConfirmLineInput!]!, notes: String): PurchaseOrder!
    approveStockIssuance(id: ID!, notes: String): PurchaseOrder!
    submitPOStorePricing(id: ID!, linePrices: [LinePriceInput!]): PurchaseOrder!
    submitPOMarketPricing(id: ID!, vendorId: ID, linePrices: [MarketPriceInput!]): PurchaseOrder!
    submitPOPriceVerification(id: ID!, verificationNotes: String, lineAdjustments: [PriceAdjustmentInput]): PurchaseOrder!
    rejectPOToMarketPricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): PurchaseOrder!
    rejectPOVerificationToMarketPricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): PurchaseOrder!
    rejectPOVerificationToStorePricing(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): PurchaseOrder!
    approvePO(id: ID!): PurchaseOrder!
    rejectPO(id: ID!, reason: String!, lineFlags: [LineFlagInput!]!): PurchaseOrder!
    resolveLineFlag(lineId: ID!): Boolean!
    reopenPO(id: ID!): PurchaseOrder!
    cancelPO(id: ID!, reason: String): PurchaseOrder!
    sendPOToAudit(id: ID!): PurchaseOrder!
    passPOAudit(id: ID!): PurchaseOrder!
    failPOAudit(id: ID!, notes: String): PurchaseOrder!
    # Migration 337: Finance sends a child PO that failed review back to the requisition's Organizer Review. The PO keeps its number.
    # lineFlags: the lines Finance found wrong, each with its own reason (at least one). They are highlighted for the organizer in the reopened review.
    returnPOToOrganizer(id: ID!, reason: String!, lineFlags: [LineFlagInput!]): PurchaseOrder!
    setPOLineAuditStatus(poId: ID!, lineId: ID!, auditStatus: String!, auditNote: String): POLine!
    setPOLineAccounting(poId: ID!, lineId: ID!, glAccountId: ID, costCenterId: ID): POLine!
    markPOLineBought(poId: ID!, lineId: ID!, bought: Boolean!): POLine!
    finishBuyingPO(poId: ID!): PurchaseOrder!
    # fundingAdvances: one advance per currency of the PO (what the page sends). fundingAdvanceId is the older single-advance
    # argument, still accepted for a PO with lines in one currency and refused, with a message, for a PO with several.
    setPOFunding(id: ID!, fundingSource: String!, fundingAdvanceId: ID, fundingAdvances: [POFundingAdvanceInput!]): PurchaseOrder!
    completePO(id: ID!, receiptNotes: String): PurchaseOrder!
    deletePO(id: ID!, reason: String): PurchaseOrder!
    adminSetPOStatus(id: ID!, status: String!): PurchaseOrder!
    setPOPriority(id: ID!, priority: String!): PurchaseOrder!
    setPOReceiver(id: ID!, employeeId: ID): PurchaseOrder!
    setPOVendor(id: ID!, vendorId: ID): PurchaseOrder!
    setPOLineActualPrice(poId: ID!, lineId: ID!, actualUnitPrice: Float): POLine!

    # PO edit requests — id/requisitionId mutually exclusive (exactly one
    # required, enforced in the resolver); requisitionId added in G1 Phase
    # 3 Milestone A alongside the original id-only signature.
    submitPOEditRequest(id: ID, requisitionId: ID, changes: String!, notes: String): POEditRequest!
    approvePOEditRequest(id: ID, requisitionId: ID, requestId: ID!, reviewNotes: String): POEditRequest!
    rejectPOEditRequest(id: ID, requisitionId: ID, requestId: ID!, reviewNotes: String!): POEditRequest!

    # Admin correction of a passed PO — system_admin only, single-actor, no
    # approval step. Reaches receiving/product/price/location fields the
    # edit-request flow above never touches, and reconciles the stock/AP
    # records they already produced.
    adminCorrectPO(id: ID!, changes: String!, reason: String!): PurchaseOrder!

    # PO position management
    assignPOPosition(input: POPositionInput!): POPositionAssignment!
    removePOPosition(id: ID!): Boolean!


    # HR – Employees
    createEmployee(input: EmployeeInput!): Employee
    updateEmployee(id: ID!, input: EmployeeInput!): Employee
    terminateEmployee(id: ID!, terminationDate: String!, reason: String!): Employee
    linkEmployeeUser(employee_id: ID!, user_id: ID): Employee

    # HR – Departments
    createDepartment(input: DepartmentInput!): Department
    updateDepartment(id: ID!, input: DepartmentInput!): Department

    # HR – Work Locations
    createWorkLocation(input: WorkLocationInput!): WorkLocation
    updateWorkLocation(id: ID!, input: WorkLocationInput!): WorkLocation

    # HR – Shift Configs
    createShiftConfig(input: ShiftConfigInput!): ShiftConfig
    updateShiftConfig(id: ID!, input: ShiftConfigInput!): ShiftConfig
    assignShift(employee_id: ID!, shift_id: ID!, effective_from: String!): EmployeeShift
    unassignShift(employee_id: ID!): Boolean

    # HR – Leave
    createLeaveType(input: LeaveTypeInput!): LeaveType
    deleteLeaveType(id: ID!): Boolean
    createLeaveRequest(input: LeaveRequestInput!): LeaveRequest
    approveLeaveRequest(id: ID!): LeaveRequest
    rejectLeaveRequest(id: ID!, reviewNotes: String): LeaveRequest
    cancelLeaveRequest(id: ID!): LeaveRequest

    # HR – Phone recharge
    createRechargeBundle(input: RechargeBundleInput!): RechargeBundle!
    updateRechargeBundle(id: ID!, input: RechargeBundleInput!): RechargeBundle!
    deleteRechargeBundle(id: ID!): Boolean!
    setRechargeCostCenter(costCenterId: ID!): Boolean!
    setRechargeAccounts(expenseAccountId: ID, fundingAccountId: ID): Boolean!
    createRechargeRequest(input: RechargeRequestInput!): RechargeRequest!
    cancelRechargeRequest(id: ID!): RechargeRequest!
    fulfillRechargeRequest(id: ID!, fileId: ID!): RechargeRequest!
    confirmRechargeReceipt(id: ID!): RechargeRequest!

    # HR – Payroll
    createPayrollRun(input: PayrollRunInput!): PayrollRun
    processPayrollRun(id: ID!): PayrollRun
    approvePayrollRun(id: ID!): PayrollRun
    postPayrollRun(id: ID!): PayrollRun
    cancelPayrollRun(id: ID!): PayrollRun

    # HR – Salary
    updateSalaryConfig(employee_id: ID!, input: SalaryConfigInput!): SalaryConfig

    # HR – Overtime (logs; approve/reject are stubs stored on the log)
    approveOvertimeRequest(id: ID!): OvertimeLog
    rejectOvertimeRequest(id: ID!, reviewNotes: String): OvertimeLog
    bulkApproveOvertime(ids: [ID!]!): [OvertimeLog]

    # HR – Bank details (stored as JSON in bank_account_encrypted)
    revealBankDetails(employee_id: ID!): BankDetailsResult
    updateBankDetails(employee_id: ID!, input: BankDetailsInput!): Employee
  }

  type Account {
    id: ID!
    code: String!
    name: String!
    account_type: String!
    is_active: Boolean!
    currency_code: String!
  }

  # G1/G2: one row per (company, role, optional currency) -- the account
  # every automated journal producer resolves through for that role, instead
  # of guessing by an old chart-code prefix. currencyCode is null for a
  # role's company-wide default; a non-null row is a currency-specific
  # override, preferred over the default when both exist.
  type CompanyPostingAccount {
    id: ID!
    role: String!
    currencyCode: String
    accountId: ID!
    accountCode: String!
    accountName: String!
    updatedAt: String!
  }

  type PostingAccountRoleStatus {
    role: String!
    configured: Boolean!
    hasDefault: Boolean!
    currencies: [String!]!
  }

  type PostingAccountReadiness {
    roles: [PostingAccountRoleStatus!]!
    missingRoles: [String!]!
    allConfigured: Boolean!
  }

  type JournalEntry {
    id: ID!
    reference: String!
    entry_date: String!
    status: String!
    description: String
  }

  type TrialBalanceLine {
    id: ID!
    code: String!
    name: String!
    account_type: String!
    currency_code: String!
    total_debit: String!
    total_credit: String!
    balance: String!
  }

  type Product {
    id: ID!
    sku: String!
    name: String!
    uom: String!
    valuation_method: String!
    average_cost: String!
    is_active: Boolean!
    qty_on_hand: String
    sub_category: String
  }

  type StockBalance {
    product_id: ID!
    location_id: ID!
    qty_on_hand: String!
    average_cost: String!
    product_name: String
    location_name: String
  }

  type POLineAvailability {
    lineId: ID!
    productId: ID
    productName: String
    productNameAr: String
    description: String
    qtyRequired: Float!
    qtyOnHand: Float!
    qtyAvailable: Float!
    isAvailable: Boolean!
    byLocation: [POLineLocationAvailability!]!
  }

  type POLineLocationAvailability {
    companyId: ID!
    companyName: String!
    locationId: ID!
    locationName: String!
    qtyOnHand: Float!
    qtyAvailable: Float!
    averageCost: Float
  }

  type Vendor {
    id: ID!
    name: String!
    currency_code: String!
    payment_terms_days: Int!
    is_active: Boolean!
  }

  type PurchaseOrder {
    id: ID!
    po_number: String!
    vendor_name: String
    status: String!
    # Migration 337: set while Finance has sent the PO back to its requisition's Organizer Review, and why (the last send-back is kept)
    returned_to_organizer_at: String
    returned_to_organizer_reason: String
    priority: String!
    # NULL for a PO whose lines span more than one currency, and for a PO with
    # no lines (recalcPOTotalsGW, migration 308): there is no single correct
    # figure. Read currencyTotals for the real per-currency amounts. Declared
    # non-null before this, which made the executor null the whole PO.
    total_amount: String
    currency_code: String!
    project_id: ID
    organizer_id: ID
    assigned_approver_id: ID
    store_keeper_id: ID
    store_pricing_id: ID
    procurement_officer_id: ID
    procurement_2nd_id: ID
    notes: String
    expected_delivery_date: String
    created_at: String!
    updated_at: String!
    invoice_count: Int!
    requisition_id: ID
    # G1 PR 4 — true only for a pre-G1 migrated child with zero real
    # po_line_purchases-backed entries; always false for anything
    # finishBuyingRequisition forks. Resolved lazily, not stored.
    isLegacyNoPurchaseRecord: Boolean!
  }

  type POPositionAssignment {
    id: ID!
    employeeId: ID!
    employeeName: String!
    position: String!
    projectId: ID
    projectName: String
    departmentId: ID
    departmentName: String
    branchId: ID
    branchName: String
    isActive: Boolean!
    createdAt: String!
  }

  input POPositionInput {
    # Who gets the position: an employee (the Positions page), or a user (the user's Roles tab), which the server turns into
    # that user's employee record in the company. One of the two is required.
    employeeId: ID
    userId: ID
    # The company the position belongs to. Omitted = the caller's own company, as before; another company needs system_admin.
    companyId: ID
    position: String!
    projectId: ID
    departmentId: ID
    branchId: ID
  }

  input LinePriceInput {
    lineId: ID!
    storePrice: Float!
    currencyCode: String!
    notes: String
  }

  input MarketPriceInput {
    lineId: ID!
    marketPrice: Float!
    vendorQuoteRef: String
    currencyCode: String!
  }

  input PriceAdjustmentInput {
    lineId: ID!
    verifiedPrice: Float!
    notes: String
  }

  type IntercoTransaction {
    id: ID!
    from_company_name: String
    to_company_name: String
    transaction_type: String!
    amount: String!
    currency_code: String!
    status: String!
    created_at: String!
  }

  type Employee {
    id: ID!
    employee_number: String
    first_name: String!
    last_name: String!
    email: String
    phone: String
    national_id: String
    passport_number: String
    nationality: String
    date_of_birth: String
    gender: String
    job_title: String
    department_id: ID
    department_name: String
    work_location_id: ID
    manager_id: ID
    employment_type: String
    hire_date: String
    termination_date: String
    status: String!
    user_id: ID
    linked_user_email: String
    photo_url: String
    is_active: Boolean
    advance_control_account_id: ID
    advance_control_account_code: String
    advance_control_account_name: String
  }

  # Prefill source for "Add existing person" on the employee create form —
  # a match found in one of the searching user's OTHER companies, keyed by
  # email. Deliberately excludes fields not useful for prefill (status,
  # department_id/work_location_id are company-specific, termination_date).
  type EmployeeCrossCompanyMatch {
    id: ID!
    companyId: ID!
    companyName: String!
    first_name: String!
    last_name: String!
    email: String
    phone: String
    national_id: String
    passport_number: String
    nationality: String
    date_of_birth: String
    gender: String
    job_title: String
    employment_type: String
    user_id: ID
    linked_user_email: String
  }

  input EmployeeInput {
    employee_number: String
    first_name: String!
    last_name: String!
    email: String
    phone: String
    national_id: String
    passport_number: String
    nationality: String
    date_of_birth: String
    gender: String
    job_title: String
    department_id: ID
    work_location_id: ID
    manager_id: ID
    employment_type: String
    hire_date: String
    status: String
    user_id: ID
  }

  type Department {
    id: ID!
    name: String!
    parent_id: ID
    manager_id: ID
    is_active: Boolean!
  }

  input DepartmentInput {
    name: String!
    parent_id: ID
    manager_id: ID
    is_active: Boolean
  }

  type WorkLocation {
    id: ID!
    name: String!
    address: String
    latitude: String
    longitude: String
    geofence_radius_m: Int
    is_active: Boolean!
  }

  input WorkLocationInput {
    name: String!
    address: String
    latitude: Float
    longitude: Float
    geofence_radius_m: Int
    is_active: Boolean
  }

  type EmployeeShift {
    id: ID!
    employee_id: ID!
    shift_id: ID!
    shift_name: String
    start_time: String
    end_time: String
    break_minutes: Int
    overtime_threshold_hours: String
    effective_from: String!
    effective_to: String
  }

  type ShiftConfig {
    id: ID!
    name: String!
    start_time: String
    end_time: String
    break_minutes: Int
    overtime_threshold_hours: String
    is_active: Boolean!
  }

  input ShiftConfigInput {
    name: String!
    start_time: String
    end_time: String
    break_minutes: Int
    overtime_threshold_hours: Float
  }

  type LeaveType {
    id: ID!
    name: String!
    is_paid: Boolean!
    max_days_per_year: Int
    requires_approval: Boolean!
    is_active: Boolean!
  }

  input LeaveTypeInput {
    name: String!
    is_paid: Boolean
    max_days_per_year: Int
    requires_approval: Boolean
  }

  type LeaveBalance {
    leave_type_id: ID!
    leave_type_name: String!
    days_allocated: Int
    days_used: Int
    days_remaining: Int
  }

  type OvertimeLog {
    id: ID!
    employee_id: ID!
    employee_name: String
    work_date: String!
    regular_hours: String
    overtime_hours: String!
    status: String!
    review_notes: String
    reviewed_by_email: String
    overtime_multiplier: Float
  }

  type SalaryConfig {
    id: ID!
    employee_id: ID!
    base_salary: String!
    currency_code: String!
    housing_allowance: String
    transport_allowance: String
    other_allowances: String
    income_tax_pct: String
    social_security_pct: String
    effective_from: String
    effective_to: String
  }

  input SalaryConfigInput {
    base_salary: Float!
    currency_code: String!
    housing_allowance: Float
    transport_allowance: Float
    other_allowances: Float
    income_tax_pct: Float
    social_security_pct: Float
    effective_from: String
  }

  input PayrollRunInput {
    period_name: String!
    start_date: String!
    end_date: String!
  }

  input LeaveRequestInput {
    employee_id: ID
    leave_type_id: ID!
    start_date: String!
    end_date: String!
    reason: String
  }

  type AttendanceDaySummary {
    date: String!
    hoursWorked: Float
    hasOvertime: Boolean!
    isAbsent: Boolean!
    isWeekend: Boolean!
    isLeave: Boolean!
    leaveTypeName: String
  }

  type EmployeeMonthSummary {
    days_present: Int
    days_absent: Int
    total_hours: Float
    overtime_hours: Float
    leave_days: Int
  }

  type BankDetailsSummary {
    bank_name: String
    currency_code: String
    has_account: Boolean!
  }

  type BankDetailsResult {
    bank_name: String
    account_number: String
    iban: String
    currency_code: String
  }

  input BankDetailsInput {
    bank_name: String
    account_number: String
    iban: String
    currency_code: String
  }

  type AttendanceLog {
    id: ID!
    employee_id: ID!
    employee_name: String
    punch_type: String!
    punched_at: String!
    geofence_valid: Boolean
    distance_from_location_m: String
    work_location_id: ID
  }

  type LeaveRequest {
    id: ID!
    employee_id: ID!
    employee_name: String
    leave_type_id: ID
    leave_type_name: String
    start_date: String!
    end_date: String!
    total_days: Int
    status: String!
    reason: String
    reviewed_by: ID
    reviewed_at: String
    created_at: String
  }

  # ── Phone recharge requests ──────────────────────────────────────────────────
  type RechargeBundle {
    id: ID!
    companyId: ID!
    name: String!
    amount: Float!
    currencyCode: String!
    isActive: Boolean!
    sortOrder: Int!
    createdAt: String!
  }

  input RechargeBundleInput {
    name: String!
    amount: Float!
    currencyCode: String
    isActive: Boolean
    sortOrder: Int
  }

  type RechargeRequest {
    id: ID!
    companyId: ID!
    companyName: String
    # Null when this request was filed for someone not yet in the system —
    # see requestedForName instead, and requestedByEmail still carries a
    # display label either way.
    requestedBy: ID
    requestedByEmail: String
    # Set only for a requestedBy-less request (a recharge admin typed a
    # plain name instead of picking an employee with a login).
    requestedForName: String
    # Who actually submitted the request — differs from requestedBy only
    # when a recharge admin files it on someone else's behalf.
    createdBy: ID!
    createdByEmail: String
    costCenterId: ID!
    costCenterName: String
    bundleId: ID!
    bundleName: String
    bundleAmount: Float
    bundleCurrencyCode: String
    phoneNumber: String!
    notes: String
    status: String!
    approvedBy: ID
    approvedByEmail: String
    approvedAt: String
    rejectionReason: String
    fulfilledBy: ID
    fulfilledByEmail: String
    fulfilledAt: String
    # Only populated once the requester has confirmed receipt (or the caller
    # is an admin/approver/the fulfiller — see resolver for the exact gate).
    photoDownloadUrl: String
    confirmedAt: String
    # True when the current caller specifically is still blocked from seeing
    # the photo (i.e. they're the requester and haven't confirmed yet) — lets
    # the UI distinguish "no photo yet" from "photo exists, confirm to view."
    photoPendingConfirmation: Boolean!
    createdAt: String!
    updatedAt: String!
  }

  input RechargeRequestInput {
    bundleId: ID!
    phoneNumber: String!
    notes: String
    # Recharge-admin only: file this request on behalf of a different
    # employee — see createRechargeRequest's authorization. Exactly one of
    # requestedForUserId / requestedForName may be given (never both).
    requestedForUserId: ID
    # Recharge-admin only: file this request for someone not yet in the
    # system at all (no employee record / no login) — a plain typed name
    # instead of picking an employee.
    requestedForName: String
  }

  # Distinct from the generic CostCenter type — carries the fulfiller info
  # the frontend needs (e.g. to decide whether to show the current user the
  # Monthly Summary tab) without probing rechargeMonthlySummary and reacting
  # to whether it errors.
  type RechargeCostCenterInfo {
    id: ID!
    name: String!
    code: String!
    defaultFulfillerId: ID
    defaultFulfillerEmail: String
    defaultFulfillerId2: ID
    defaultFulfillerEmail2: String
  }

  # The two accounts fulfillRechargeRequest posts a journal entry with —
  # either can be null if never configured, in which case posting is skipped.
  type RechargeAccountsInfo {
    expenseAccountId: ID
    expenseAccountCode: String
    expenseAccountName: String
    fundingAccountId: ID
    fundingAccountCode: String
    fundingAccountName: String
  }

  # Per-requester totals for a given month — the fulfiller's "who received
  # what" view, scoped to the currently configured recharge cost center.
  # requests carries the individual fulfilled/confirmed requests behind the
  # total, so the UI can drill into one and show its own activity/status.
  type RechargeMonthlySummaryEntry {
    # Null for a group of requests filed for someone not in the system at
    # all (see RechargeRequest.requestedBy) — requestedByEmail still carries
    # a display label (falls back to the typed name) either way.
    requestedBy: ID
    requestedByEmail: String
    requestCount: Int!
    totalAmount: Float!
    currencyCode: String!
    requests: [RechargeRequest!]!
  }

  type PayrollRun {
    id: ID!
    period_name: String!
    start_date: String
    end_date: String
    status: String!
    total_gross: String!
    total_net: String!
    total_deductions: String
    created_at: String!
  }

  type Payslip {
    id: ID!
    payroll_run_id: ID
    employee_id: ID
    employee_name: String
    employee_number: String
    base_salary: String
    housing_allowance: String
    transport_allowance: String
    other_allowances: String
    overtime_hours: String
    overtime_pay: String
    gross_salary: String!
    income_tax: String!
    social_security: String!
    other_deductions: String
    net_salary: String!
    currency_code: String
    working_days: Int
    absent_days: Int
    leave_days: Int
  }

  type Notification {
    id: ID!
    type: String!
    title: String!
    body: String!
    is_read: Boolean!
    created_at: String!
    priority: String
    entityRef: String
    entityType: String
    entityId: ID
    projectId: ID
  }

  type Project {
    id: ID!
    code: String!
    name: String!
    description: String
    projectType: String!
    status: String!
    companyId: ID!
    companyName: String

    rfqNumber: String
    contractName: String
    projectLocation: String
    receivingDate: String
    submissionDate: String
    submissionTime: String
    siteVisitDate: String
    siteVisitTime: String
    questionDate: String
    questionTime: String
    daysToSubmission: Int
    remarks: String

    projectValue: Float
    projectValueCurrency: String
    # Withholding tax on the project (migration 320), the same three settings an invoice carries.
    # whtAmount is calculated on read (projectValue x whtRate) and is null when WHT is off or there
    # is no bid price yet. All four are nullable: a non-null violation would null the whole project.
    whtApplies: Boolean
    whtScenario: String
    whtRate: Float
    whtAmount: Float

    clientName: String
    clientContact: String

    plannedStartDate: String
    plannedEndDate: String
    # Mirror the project's own primary (first/only) project_budgets row --
    # kept in sync with it by createProject/createRFQ/updateProject so a
    # single-currency project (the overwhelming majority) reads exactly as
    # before. The real per-currency source is the budgets/costSummary fields.
    budgetAmount: Float
    budgetCurrency: String
    budgets: JSON

    managerId: ID
    managerName: String
    costCenterId: ID
    analyticAccountId: ID
    analyticAccountName: String

    holdReason: String
    cancelReason: String
    submittedAt: String
    approvedAt: String
    completedAt: String
    cancelledAt: String

    overallCompletionPct: Int
    teamCount: Int
    openPoCount: Int
    stagesCompleted: Int
    stagesTotal: Int
    currentStageName: String

    stages: JSON
    team: JSON
    recentPos: JSON
    # One entry per currency with budget and/or cost activity -- see D2 in
    # docs/finance/currency-guard-allowlist.md. budgetRemaining/grossMargin
    # are null ("no budget"/"no margin") rather than a converted guess when
    # that currency has no matching project_budgets row or doesn't match
    # projectValueCurrency.
    costSummary: JSON
    statusHistory: JSON
    activityLog: JSON

    allowedActions: [String!]

    lifecyclePhase: String
    clientDocCount: Int
    rfqLineCount: Int
    openOverdueRfiCount: Int
    openSafetyIncidentCount: Int
    overdueCorrectiveActionCount: Int

    isRfq: Boolean!
    rfqEstimatedCost: Float
    # The client record the project is linked to (migration 358), when someone picked one. clientName / clientContact
    # stay the saved text, filled from the client at that moment.
    clientId: ID
    clientContactId: ID
    rfqOutcome: String
    rfqOutcomeReason: String
    rfqLines: [RFQLine!]

    createdAt: String!
    updatedAt: String
  }

  type RFQLine {
    id: ID!
    projectId: ID!
    sequence: Int!
    phaseLabel: String
    description: String!
    quantity: Float
    unit: String
    estimatedUnitCost: Float
    bidUnitPrice: Float
    notes: String
    discipline: String
    drawingRef: String
    engineeringRef: String
    specSection: String
  }

  input RFQLineInput {
    sequence: Int
    phaseLabel: String
    description: String!
    quantity: Float
    unit: String
    estimatedUnitCost: Float
    bidUnitPrice: Float
    notes: String
    discipline: String
    drawingRef: String
    engineeringRef: String
    specSection: String
  }

  # ── Engineering module ───────────────────────────────────────────

  type EngineeringRevision {
    id: ID!
    projectId: ID!
    revisionCode: String!
    status: String!
    notes: String
    issuedByName: String
    issuedAt: String!
    itemCount: Int!
    snapshotData: JSON
    createdAt: String!
  }

  type ProjectDrawing {
    id: ID!
    projectId: ID!
    drawingNumber: String!
    title: String!
    discipline: String
    scale: String
    paperSize: String
    revision: String
    status: String!
    issueDate: String
    notes: String
    fileId: ID
    parentDrawingId: ID
    uploadedByName: String
    downloadUrl: String
    filename: String
    revisions: [ProjectDrawing!]!
    createdAt: String!
  }

  extend type Query {
    engineeringRevisions(projectId: ID!): [EngineeringRevision!]!
    projectDrawings(projectId: ID!): [ProjectDrawing!]!
  }

  extend type Mutation {
    issueEngineeringRevision(projectId: ID!, revisionCode: String!, notes: String): EngineeringRevision!

    createProjectDrawing(
      projectId:     ID!
      fileId:        ID!
      drawingNumber: String!
      title:         String!
      discipline:    String
      scale:         String
      paperSize:     String
      revision:      String
      status:        String
      issueDate:     String
      notes:         String
    ): ProjectDrawing!

    reviseProjectDrawing(
      parentDrawingId: ID!
      fileId:          ID!
      revision:        String!
      notes:           String
    ): ProjectDrawing!

    updateProjectDrawingStatus(id: ID!, status: String!): ProjectDrawing!
    deleteProjectDrawing(id: ID!): Boolean!
  }

  type PaginationMeta {
    page: Int!
    limit: Int!
    total: Int!
    totalPages: Int!
  }

  type ProjectList {
    data: [Project!]!
    pagination: PaginationMeta!
  }

  type EquipmentAsset {
    id: ID!
    asset_number: String!
    name: String!
    category: String
    status: String!
    daily_rate: String!
    currency_code: String!
  }

  type RentalContract {
    id: ID!
    contract_number: String!
    rental_type: String!
    status: String!
    billing_cycle: String!
    rate_amount: String!
    start_date: String!
    client_name: String
  }

  type ProjectProfitabilityRow {
    project_id: ID!
    code: String!
    name: String!
    project_type: String!
    status: String!
    budget_amount: String!
    currency_code: String
    total_costs: String!
    total_revenue: String!
    gross_margin: String!
    budget_remaining: String
  }

  type ConsolidatedTrialBalanceLine {
    account_type: String!
    account_code: String!
    account_name: String!
    company_id: ID!
    company_name: String!
    total_debit_iqd: String!
    total_credit_iqd: String!
    balance_iqd: String!
  }

  type ProjectContract {
    id: ID!
    projectId: ID!
    projectCode: String!
    projectName: String!
    contractNumber: String!
    contractName: String!
    clientName: String!
    contractValue: Float!
    currencyCode: String!
    defaultBillingMethod: String!
    defaultMarginPct: Float!
    retentionPct: Float!
    retentionDueDays: Int
    status: String!
    revision: Int!
    milestones: [ProjectMilestone!]!
    invoices: [ProjectInvoice!]!
    revisions: [ContractRevision!]!
    totalInvoiced: Float!
    totalPaid: Float!
    outstanding: Float!
  }

  type ContractRevision {
    id: ID!
    revision: Int!
    contractValue: Float!
    currencyCode: String!
    retentionPct: Float!
    endDate: String
    changeSummary: String!
    effectiveDate: String
    createdByName: String
    createdAt: String!
  }

  type ProjectMilestone {
    id: ID!
    name: String!
    sequence: Float!
    billableAmount: Float!
    currencyCode: String!
    status: String!
    reachedAt: String
  }

  input MilestoneInput {
    name: String!
    sequence: Float
    billableAmount: Float!
    currencyCode: String
    description: String
  }

  type ProjectInvoice {
    id: ID!
    invoiceNumber: String!
    billingMethod: String!
    displayMode: String!
    grossTotal: Float!
    discountPct: Float!
    discountAmount: Float!
    retentionAmount: Float!
    netPayable: Float!
    whtApplies: Boolean!
    whtScenario: String
    whtRate: Float!
    whtAmount: Float!
    status: String!
    invoiceDate: String!
    dueDate: String!
    currencyCode: String!
    bankAccountId: ID
    paymentType: String!
    projectCode: String
    projectName: String
    contractNumber: String
    clientName: String
    retentionPct: Float
    companyName: String
    companyLegalName: String
    companyCountry: String
    companyStampImage: String
    companyLetterheadImage: String
    companyAddress: String
    companyPhone: String
    companyEmail: String
    companyBranchName: String
    companyBranchAddress: String
    companyBranchCity: String
    companyBranchPhone: String
    paymentTermsDays: Int
    verificationToken: String
    clientContractNo: String
    billToAddress: String
    deliverToAddress: String
    deliveryDate: String
    periodOfPerformance: String
    # The last time an approver sent this invoice back from review (migration 313). Kept after a
    # resubmit as history; all nullable, so an invoice that was never rejected reads null.
    rejectionReason: String
    rejectedAt: String
    rejectedByName: String
    # Fields of the printed header the approver flagged (migration 314). Nullable on purpose: the other
    # mutations that return a ProjectInvoice do not fill it, and a non-null list would null the invoice.
    headerFlags: [InvoiceHeaderFlag!]
    # The picture or PDF printed after the invoice's last page, or null. Nullable on purpose: it is read by its own
    # query and must never null the whole invoice (see headerFlags). Not on the public verification page.
    printAttachment: ProjectInvoicePrintAttachment
    # Retention billed later (migration 361): nullable on purpose, only the invoice page query fills them.
    isRetentionInvoice: Boolean
    retentionBilledInvoiceId: ID
    retentionBilledInvoiceNumber: String
    retentionDueDate: String
    retentionDueDays: Int
    lines: [ProjectInvoiceLine!]!
    payments: [InvoicePayment!]!
  }

  # The one file an invoice prints after its last page (JPG, PNG or PDF, at most 10 MB; a PDF prints one sheet per page).
  type ProjectInvoicePrintAttachment {
    id: ID!
    fileId: ID!
    filename: String!
    mimeType: String!
    sizeBytes: Int!
    uploadedAt: String
  }

  # A flagged field of the invoice's printed header: field is one of invoice_date, due_date, invoice_number,
  # deliver_to_address, bill_to_address, client_contract_no, job, period_of_performance, delivery_date, reference.
  type InvoiceHeaderFlag {
    field: String!
    reason: String!
    flaggedAt: String
    flaggedByName: String
    addressedAt: String
    resolvedAt: String
  }

  type ProjectInvoiceHeaderDefaults {
    clientContractNo: String
    billToAddress: String
    deliverToAddress: String
    deliveryDate: String
    periodOfPerformance: String
  }

  type ProjectInvoiceLine {
    id: ID!
    lineNumber: Int!
    description: String!
    sourceType: String!
    qty: Float!
    # Unit of measure (migration 318): Ea, M, Lot, Roll, ... Null for a line made before the column existed.
    uom: String
    unitCost: Float!
    subtotal: Float!
    marginPct: Float!
    marginAmount: Float!
    taxPct: Float!
    taxAmount: Float!
    lineTotal: Float!
    # Review flag raised when an approver rejected the invoice with this line ticked (migration 313):
    # open until the invoice is submitted again, then waiting for the approver to confirm the fix.
    flagReason: String
    flaggedAt: String
    flaggedByName: String
    flagAddressedAt: String
    flagResolvedAt: String
  }

  type InvoicePayment {
    id: ID!
    paymentDate: String!
    amount: Float!
    paymentReference: String
    paymentMethod: String
  }

  type MaterialIssue {
    id: ID!
    issueNumber: String!
    issueDate: String!
    status: String!
    notes: String
    poId: ID
    requisitionId: ID
    poNumber: String
    requisitionNumber: String
    projectCode: String
    projectName: String
    issuedByName: String
    # Who the Store Out was issued to (an employee, or a typed name for a contractor) and the department. All nullable:
    # a Store Out made before migration 326, or for a PO or requisition, has none (and a nullable field cannot null the issue).
    issuedToName: String
    issuedToEmployeeId: ID
    department: String
    createdAt: String!
    lines: [MaterialIssueLine!]!
  }

  type MaterialIssueLine {
    id: ID!
    productId: ID!
    productName: String
    productNameAr: String
    sku: String
    uom: String
    poLineId: ID
    fromLocationName: String
    toLocationName: String
    qtyIssued: Float!
    unitCost: Float!
    totalCost: Float!
    isInvoiced: Boolean!
    # Equipment that must come back (migration 326). Nullable: the readers that return a bare line leave them out.
    isReturnable: Boolean
    expectedReturnDate: String
    serialNote: String
    qtyReturned: Float
  }

  # One returnable Store Out line: what is still out, with whom, due when, and what has come back.
  type ReturnableItem {
    issueLineId: ID!
    issueId: ID!
    issueNumber: String!
    issueDate: String!
    productId: ID!
    productName: String
    productNameAr: String
    sku: String
    uom: String
    # The product is flagged Equipment (a line can also be ticked returnable by hand for any other product).
    isEquipment: Boolean!
    qtyIssued: Float!
    qtyReturned: Float!
    qtyLost: Float!
    qtyOutstanding: Float!
    expectedReturnDate: String
    daysOverdue: Int
    # out | overdue | returned
    status: String!
    serialNote: String
    issuedToName: String
    department: String
    # Only for the company that made the Store Out: a lender never sees the borrower's project.
    projectCode: String
    projectName: String
    storeName: String
    fromLocationId: ID
    # True when the stock came from another company's location (the central warehouse lending equipment): no price, no bill.
    isLoan: Boolean!
    ownerCompanyName: String
    borrowerCompanyName: String
    lastReturnDate: String
    # Only the company that holds the equipment takes it back; the screen keeps no copy of this rule.
    canReceiveBack: Boolean!
  }

  type ReturnableItemsSummary {
    openLines: Int!
    overdueLines: Int!
    dueSoonLines: Int!
    unitsOut: Float!
  }

  type EquipmentReturn {
    id: ID!
    returnNumber: String!
    returnDate: String!
    receivedByName: String
    notes: String
    lines: [EquipmentReturnLine!]!
  }

  type EquipmentReturnLine {
    id: ID!
    issueLineId: ID!
    productId: ID!
    productName: String
    qtyReturned: Float!
    # good | needs_repair | damaged | lost
    condition: String!
    toLocationName: String
    remarks: String
  }

  type StoreTransfer {
    id: ID!
    transferNumber: String!
    transferDate: String!
    # in_transit | received | received_short | cancelled
    status: String!
    fromLocationId: ID!
    fromLocationName: String
    toLocationId: ID!
    toLocationName: String
    driverName: String
    vehicleNo: String
    waybillNo: String
    reference: String
    notes: String
    daysInTransit: Int
    receivedDate: String
    receivedByName: String
    lines: [StoreTransferLine!]!
  }

  type StoreTransferLine {
    id: ID!
    productId: ID!
    productName: String
    sku: String
    uom: String
    qtySent: Float!
    qtyReceived: Float
    remarks: String
    receiveRemarks: String
  }

  input StoreTransferLineInput {
    productId: ID!
    qty: Float!
    remarks: String
  }

  input StoreTransferInput {
    fromLocationId: ID!
    toLocationId: ID!
    transferDate: String
    driverName: String
    vehicleNo: String
    waybillNo: String
    reference: String
    notes: String
    lines: [StoreTransferLineInput!]!
  }

  input ReceiveStoreTransferLineInput {
    lineId: ID!
    qtyReceived: Float!
    remarks: String
  }

  input ReceiveStoreTransferInput {
    receivedDate: String
    receivedByName: String
    lines: [ReceiveStoreTransferLineInput!]!
  }

  type TempStoreItem {
    productId: ID!
    productName: String
    productNameAr: String
    sku: String
    uom: String
    locationId: ID!
    locationName: String
    qty: Float!
    since: String
    daysWaiting: Int!
    # waiting longer than the limit (7 days)
    late: Boolean!
    poNumbers: String
    suppliers: String
    destinationLocationId: ID
    destinationName: String
  }

  type EmployeePerformance {
    employeeId: ID!
    linked: Boolean!
    days: Int
    since: String
    requisitions: PerformanceRequisitions!
    sentBackStages: [PerformanceStage!]!
    workSentBack: [PerformanceCount!]!
    trend: [PerformanceMonth!]!
    audit: PerformanceAudit!
    claims: [PerformanceClaims!]!
    approver: [PerformanceApprover!]!
  }
  type PerformanceRequisitions {
    organized: Int!
    completed: Int!
    inProgress: Int!
    cancelled: Int!
    sentBack: Int!
  }
  type PerformanceStage {
    key: String!
    count: Int!
    examples: [PerformanceExample!]!
  }
  type PerformanceExample {
    number: String!
    note: String
  }
  type PerformanceCount {
    key: String!
    count: Int!
  }
  type PerformanceMonth {
    month: String!
    total: Int!
    sentBack: Int!
  }
  type PerformanceAudit {
    passedFirst: Int!
    returned: Int!
    passedAfterReturn: Int!
  }
  type PerformanceClaims {
    key: String!
    filed: Int!
    rejected: Int!
  }
  type PerformanceApprover {
    key: String!
    approved: Int!
    sentBack: Int!
    medianHours: Float
  }

  type StoreDocument {
    id: ID!
    # store_in | store_out | transfer | return
    docType: String!
    number: String!
    date: String!
    storeId: ID
    storeName: String
    # the supplier (Store In), who it was issued to or the project (Store Out), the destination (transfer), who received it (return)
    party: String
    reference: String
    lineCount: Int!
    status: String!
  }

  type TempStoreSummary {
    itemsWaiting: Int!
    waitingTooLong: Int!
    inTransit: Int!
    oldestDays: Int!
  }

  input EquipmentReturnLineInput {
    issueLineId: ID!
    qtyReturned: Float!
    condition: String!
    # Required unless the condition is lost; a real warehouse or site of the company that holds the equipment.
    toLocationId: ID
    remarks: String
  }

  input EquipmentReturnInput {
    returnDate: String
    receivedByName: String
    notes: String
    lines: [EquipmentReturnLineInput!]!
  }

  # Material Return — unused, already-issued project material coming back
  # into real inventory. Not to be confused with POReturn (vendor/finance,
  # no stock interaction) — see migration 271's own header comment.
  type MaterialReturn {
    id: ID!
    returnNumber: String!
    returnDate: String!
    # Exactly one parent: a PO, or — for a Store Out made against a requisition
    # (no po_id since the G1 requisition split) — that requisition. The other
    # is null (migration 310).
    poId: ID
    poNumber: String
    requisitionId: ID
    requisitionNumber: String
    # Nullable — the originating PO (and therefore the Store Out it was
    # issued through) may have no project at all, e.g. a general-stock PO
    # (migration 213). Not every material return has project cost actuals
    # to offset.
    projectId: ID
    projectCode: String
    projectName: String
    notes: String
    createdByName: String
    createdAt: String!
    lines: [MaterialReturnLine!]!
  }

  type MaterialReturnLine {
    id: ID!
    # Exactly one of these two is set — mirrors project_material_return_lines'
    # own CHECK constraint (migration 273). issueLineId for material that was
    # in the warehouse and issued via a Store Out; poLineId for material that
    # was delivered straight to the jobsite and never touched stock at all.
    issueLineId: ID
    poLineId: ID
    productId: ID!
    productName: String
    sku: String
    toLocationId: ID!
    toLocationName: String
    qtyReturned: Float!
    unitCost: Float!
    totalCost: Float!
  }

  # One still-returnable line from a past Store Out — qtyReturnable is
  # qtyIssued minus whatever's already been returned against it via prior
  # MaterialReturns. Only ever computed for issue_id rows whose parent
  # Store Out is 'issued' (nothing to return from a draft or cancelled one).
  type ReturnableIssueLine {
    issueLineId: ID!
    issueId: ID!
    issueNumber: String!
    issueDate: String!
    # Which parent this line's Store Out belongs to: a PO, or a requisition
    # (the G1 flow issues stock-covered lines against the requisition, with no
    # po_id). Exactly one is set — a Store Out with neither can't be resolved
    # by createMaterialReturn, so those are excluded upstream. Needed once a
    # search can span more than one parent at a time (see productId below).
    poId: ID
    poNumber: String
    requisitionId: ID
    requisitionNumber: String
    productId: ID!
    productName: String
    sku: String
    uom: String
    qtyIssued: Float!
    qtyReturnedSoFar: Float!
    qtyReturnable: Float!
    unitCost: Float!
    fromLocationId: ID
    fromLocationName: String
  }

  # One still-returnable line from a PO delivered straight to a jobsite
  # (recordDirectDelivery / migration 209) — never in the warehouse, so
  # there's no Store Out to reverse; this is surplus purchased material
  # becoming real inventory for the first time. qtyReturnable nets out both
  # prior MaterialReturns and any vendor return (po_returns) already approved
  # against the line — material sent back to the vendor was never on site to
  # bring back. unitCost is the weighted-average cost across however many
  # partial direct deliveries were posted for this line, not the (possibly
  # stale, last-write-wins) po_lines.actual_unit_price.
  type ReturnableDirectDeliveryLine {
    poLineId: ID!
    poId: ID!
    poNumber: String
    productId: ID!
    productName: String
    sku: String
    uom: String
    qtyReceived: Float!
    qtyReturnedSoFar: Float!
    qtyVendorReturned: Float!
    qtyReturnable: Float!
    unitCost: Float!
  }

  input MaterialReturnLineInput {
    issueLineId: ID
    poLineId: ID
    toLocationId: ID!
    qtyReturned: Float!
  }

  input MaterialReturnInput {
    # Exactly one of poId / requisitionId (the resolver rejects neither/both).
    poId: ID
    requisitionId: ID
    returnDate: String
    notes: String
    lines: [MaterialReturnLineInput!]!
  }

  type AvailableCosts {
    milestones: [ProjectMilestone!]!
    purchase_orders: [AvailablePO!]!
    stock_issues: [AvailableStockIssue!]!
    rental: [AvailableRental!]!
  }

  type AvailablePO {
    id: ID!
    po_number: String!
    vendor_name: String!
  }

  type AvailableStockIssue {
    id: ID!
    product_name: String!
    qty_issued: Float!
    unit_cost: Float!
    issue_number: String!
  }

  type AvailableRental {
    id: ID!
    contract_number: String!
    days_billed: Float!
    amount: Float!
  }

  type IntercoStockTransfer {
    id: ID!
    transferNumber: String!
    fromCompanyId: ID!
    toCompanyId: ID!
    fromCompanyName: String
    toCompanyName: String
    transferDate: String!
    pricingMethod: String!
    status: String!
    totalTransferValue: Float!
    lines: [IntercoStockTransferLine!]!
  }

  type IntercoStockTransferLine {
    id: ID!
    productId: ID!
    productName: String
    qty: Float!
    avcoAtTransfer: Float!
    transferPrice: Float!
    markupPctApplied: Float
    totalTransferValue: Float!
  }

  type TransferPricePreview {
    method: String!
    avcoAtTransfer: Float!
    transferPrice: Float!
    markupPctApplied: Float
    totalTransferValue: Float!
    requiresManualInput: Boolean!
  }

  type CompanyIntercoPricingSettings {
    companyId: ID
    companyName: String
    method: String!
    costPlusMarkupPct: Float
    updatedAt: String
    updatedByEmail: String
    configHistory: [PricingConfigChange!]!
  }

  type PricingConfigChange {
    id: ID!
    previousMethod: String
    newMethod: String!
    previousMarkupPct: Float
    newMarkupPct: Float
    effectiveFrom: String!
    notes: String
  }

  type GQLFile {
    id: ID!
    originalFilename: String!
    mimeType: String!
    sizeBytes: Int!
    category: String!
    status: String!
    uploadedAt: String
  }

  type DocumentAttachment {
    id: ID!
    file: GQLFile!
    label: String
    isPrimary: Boolean!
    createdAt: String!
    uploadedByEmail: String
    # The entity_type this attachment is actually stored under — normally
    # equal to the entityType you queried with, except for
    # entityAttachments('purchase_order', ...), which also unions in a G1
    # child PO's per-vendor receipts (stored at entity_type
    # 'po_line_purchase', never 'purchase_order'). Callers that need to
    # replicate confirmReceipt's own acceptance rule (a direct-PO
    # attachment only counts if its category is 'po_receipt_document', but
    # any po_line_purchase-sourced one counts regardless of category) need
    # this field to tell the two apart — file.category alone can't, since
    # both branches can carry the same category value.
    sourceEntityType: String
    # Goes with sourceEntityType — the real entity_id this attachment is
    # stored under, needed to detach a po_line_purchase-sourced row (it
    # lives under a different id than the PO you queried with).
    sourceEntityId: ID
  }

  type UploadUrlPayload {
    uploadUrl: String!
    fileId: ID!
    fileKey: String!
    expiresInSeconds: Int!
  }

  type DownloadUrlPayload {
    downloadUrl: String!
    filename: String!
    mimeType: String!
    expiresInSeconds: Int!
  }

  # ── Outbox monitoring (system_admin only) ─────────────────────
  scalar JSON

  type OutboxMonitorSummary {
    health: String!
    counts: OutboxCounts!
    byEventType: [OutboxEventTypeSummary!]!
    pendingDLQ: [DLQEntry!]!
    stuckEvents: [OutboxEvent!]!
    generatedAt: String!
  }

  type OutboxCounts {
    pending: Int!
    failed: Int!
    dlq: Int!
    stuck: Int!
  }

  type OutboxEventTypeSummary {
    eventType: String!
    service: String!
    status: String!
    count: Int!
    maxAttemptsSeen: Int!
    oldest: String
  }

  type OutboxEvent {
    id: ID!
    service: String!
    eventType: String!
    status: String!
    attempts: Int!
    maxAttempts: Int!
    lastError: String
    nextRetryAt: String
    createdAt: String!
    processedAt: String
    eventPriority: String!
    payload: JSON
  }

  type DLQErrorEntry { attempt: Int! error: String! at: String! }

  type DLQEntry {
    id: ID!
    eventType: String!
    service: String!
    priority: String!
    status: String!
    totalAttempts: Int!
    lastError: String
    errorHistory: [DLQErrorEntry!]!
    createdAt: String!
    reviewedBy: String
    reviewedByEmail: String
    reviewNotes: String
    retryOutboxId: ID
    payload: JSON
  }

  type OutboxEventPage { items: [OutboxEvent!]! total: Int! page: Int! limit: Int! }
  type DLQPage { items: [DLQEntry!]! total: Int! page: Int! limit: Int! }

  type OutboxEventConfig {
    id: ID!
    eventType: String!
    maxAttempts: Int!
    initialRetryDelaySeconds: Int!
    backoffMultiplier: Float!
    maxRetryDelaySeconds: Int!
    dlqPriority: String!
    alertOnDlq: Boolean!
    description: String
  }

  extend type Query {
    outboxMonitor: OutboxMonitorSummary!
    outboxEvents(status: String, service: String, eventType: String, page: Int, limit: Int): OutboxEventPage!
    outboxDLQ(status: String, priority: String, eventType: String, page: Int, limit: Int): DLQPage!
    outboxDLQEntry(id: ID!): DLQEntry
    outboxEventConfigs: [OutboxEventConfig!]!
  }

  extend type Mutation {
    retryOutboxEvent(eventId: ID!): Boolean!
    retryDLQEntry(dlqId: ID!, notes: String): Boolean!
    dismissDLQEntry(dlqId: ID!, notes: String!): Boolean!
    resetStuckEvents: Int!
  }

  # ── FX Rate monitoring ────────────────────────────────────────
  type FXRateStalenessStatus {
    currencyPair: String!
    lastRateDate: String
    ageHours: Float
    status: String!
    lastRate: Float
    message: String!
  }

  type FXRateStalenessOverview {
    overall: String!
    pairs: [FXRateStalenessStatus!]!
  }

  type FXSyncLog {
    id: ID!
    syncType: String!
    source: String!
    status: String!
    ratesUpdated: Int!
    ratesSkipped: Int!
    errorMessage: String
    durationMs: Int
    triggeredByEmail: String
    createdAt: String!
  }

  type FXRateChange {
    id: ID!
    fromCurrency: String!
    toCurrency: String!
    rateDate: String!
    rate: Float!
    previousRate: Float
    changePct: Float
    source: String!
    createdAt: String!
  }

  extend type Query {
    fxRateStaleness: FXRateStalenessOverview!
    fxSyncHistory(page: Int, limit: Int): [FXSyncLog!]!
    fxRateChangeLog(fromCurrency: String, toCurrency: String, days: Int): [FXRateChange!]!
  }

  extend type Mutation {
    triggerFXSync: Boolean!
  }

  # ── Phase 2: Finance ─────────────────────────────────────────

  extend type Account {
    parent_id: ID
    parent_name: String
    is_reconcilable: Boolean
    has_posted_lines: Boolean
    group_account_id: ID
    group_code: String
    group_name: String
    is_header: Boolean
    is_postable: Boolean
    is_control_account: Boolean
    account_category: String
  }

  type GroupAccount {
    id: ID!
    code: String!
    name: String!
    account_type: String!
    parent_id: ID
    is_header: Boolean!
  }

  extend type JournalEntry {
    source_type: String
    source_id: ID
    total_debit: String
    total_credit: String
    payment_currency: String
    created_by_email: String
    created_at: String
    accountant_id: ID
    accountant_email: String
    audited_by: ID
    auditor_email: String
    audited_at: String
    cancel_reason: String
    company_name: String
    lines: [JournalLine!]
    linked_pos: [JournalLinkedPO!]
    journal_template_image: String
  }

  type AuditLogEntry {
    id: ID!
    action: String!
    tableName: String
    recordId: ID
    oldValues: String
    newValues: String
    userEmail: String
    createdAt: String!
  }

  type InvoiceActivityEntry {
    id: ID!
    kind: String!
    at: String!
    userName: String
    data: String!
  }

  type JournalLinkedPO {
    po_id: ID!
    po_number: String!
    vendor_name: String
    status: String
    total_amount: String
    currency_code: String
  }

  type PaymentVoucher {
    id: ID!
    voucher_number: String!
    voucher_date: String!
    received_from: String!
    reference_to: String
    bank_account_fund: String
    funding_source_type: String
    petty_cash_float_id: ID
    recon_bank_account_id: ID
    funding_source_label: String
    total_amount_iqd: String!
    total_amount_usd: String!
    status: String!
    receiver_name: String
    notes: String
    created_by_email: String
    cashier_email: String
    auditor_email: String
    audited_at: String
    created_at: String!
    journal_count: String
    pv_template_image: String
    lines: [PaymentVoucherLine!]
    journals: [PaymentVoucherJournal!]
  }

  type PaymentVoucherLine {
    id: ID!
    statement: String!
    acct_1: String
    acct_2: String
    acct_3: String
    acct_4: String
    acct_5: String
    amount_iqd: String!
    amount_usd: String!
    sequence: Int!
  }

  type PaymentVoucherJournal {
    id: ID!
    reference: String!
    entry_date: String!
    status: String!
    description: String
    audited_at: String
    linked_pos: [JournalLinkedPO!]
  }

  input PaymentVoucherLineInput {
    statement:  String!
    acct_1:     String
    acct_2:     String
    acct_3:     String
    acct_4:     String
    acct_5:     String
    amount_iqd: Float
    amount_usd: Float
    sequence:   Int
  }

  input CreatePaymentVoucherInput {
    voucher_number:        String
    voucher_date:          String!
    received_from:         String!
    reference_to:          String
    bank_account_fund:     String
    funding_source_type:   String
    petty_cash_float_id:   ID
    recon_bank_account_id: ID
    receiver_name:         String
    notes:                 String
    lines:                 [PaymentVoucherLineInput!]!
    journal_ids:           [ID!]
  }

  type JournalLine {
    id: ID!
    account_id: ID!
    account_code: String
    account_name: String
    analytic_account_id: ID
    cost_center_id: ID
    description: String
    currency_code: String
    debit: String!
    credit: String!
    fx_rate: String
  }

  type AccountLedgerLine {
    id: ID!
    date: String!
    reference: String
    description: String
    currency_code: String!
    debit: String!
    credit: String!
    running_balance: String!
    journal_entry_id: ID!
  }

  type AccountLedgerPage {
    items: [AccountLedgerLine!]!
    total: Int!
    page: Int!
    limit: Int!
    currencyCode: String!
    availableCurrencies: [String!]!
    totalDebit: String!
    totalCredit: String!
    netBalance: String!
  }

  type FXRate {
    id: ID!
    from_currency: String!
    to_currency: String!
    rate: String!
    rate_date: String!
    source: String
    created_at: String
  }

  type AccountingPeriod {
    id: ID!
    name: String!
    start_date: String!
    end_date: String!
    status: String!
    closed_by_email: String
    closed_at: String
  }

  type CurrencyAmount {
    currency_code: String!
    amount: String!
  }

  type PLLine {
    account_id: ID!
    code: String!
    name: String!
    currency_code: String!
    amount: String!
  }

  type ProfitLossReport {
    revenue: [PLLine!]!
    expenses: [PLLine!]!
    totalRevenue: [CurrencyAmount!]!
    totalExpenses: [CurrencyAmount!]!
    netProfit: [CurrencyAmount!]!
  }

  type BSLine {
    account_id: ID!
    code: String!
    name: String!
    currency_code: String!
    amount: String!
  }

  type BalanceSheetReport {
    assets: [BSLine!]!
    liabilities: [BSLine!]!
    equity: [BSLine!]!
    retainedEarnings: [CurrencyAmount!]!
    totalAssets: [CurrencyAmount!]!
    totalLiabilities: [CurrencyAmount!]!
    totalEquity: [CurrencyAmount!]!
    isBalanced: Boolean!
  }

  type AnalyticAccount {
    id: ID!
    name: String!
    code: String!
  }

  type CostCenter {
    id: ID!
    name: String!
    code: String!
  }

  input JournalLineInput {
    account_id: ID!
    analytic_account_id: ID
    cost_center_id: ID
    description: String
    currency_code: String
    debit: Float!
    credit: Float!
  }

  input JournalEntryInput {
    entry_date: String!
    description: String
    source_type: String
    lines: [JournalLineInput!]!
  }

  input AccountInput {
    code: String!
    name: String!
    account_type: String!
    parent_id: ID
    currency_code: String
    is_reconcilable: Boolean
    is_active: Boolean
    group_account_id: ID
    is_header: Boolean
    is_postable: Boolean
    is_control_account: Boolean
    account_category: String
  }

  input FXRateInput {
    from_currency: String!
    to_currency: String!
    rate: Float!
    rate_date: String!
    source: String
  }

  input PeriodInput {
    name: String!
    start_date: String!
    end_date: String!
  }

  extend type Query {
    account(id: ID!): Account
    accountLedger(accountId: ID!, fromDate: String, toDate: String, currencyCode: String, page: Int, limit: Int): AccountLedgerPage
    journalEntry(id: ID!): JournalEntry
    # tableName is restricted server-side to an explicit allow-list — never
    # trust it as a free-form lookup key into audit_log, which spans every
    # table in the system (some far more sensitive than a journal entry).
    auditTrail(tableName: String!, recordId: ID!): [AuditLogEntry!]!
    # The Activity tab of a project invoice (playbook #199): everything that happened to it, newest first, as kinds plus
    # plain data (the page words them). Needs the right that opens the invoice page; another company's invoice is empty.
    invoiceActivity(invoiceId: ID!): [InvoiceActivityEntry!]!
    fxRates(fromCurrency: String, toCurrency: String, fromDate: String, toDate: String): [FXRate!]!
    accountingPeriods: [AccountingPeriod!]!
    profitLoss(fromDate: String!, toDate: String!, costCenterId: ID): ProfitLossReport
    balanceSheet(asOfDate: String!): BalanceSheetReport
    analyticAccounts: [AnalyticAccount!]!
    costCenters: [CostCenter!]!
    paymentVouchers(status: String, fromDate: String, toDate: String): [PaymentVoucher!]!
    paymentVoucher(id: ID!): PaymentVoucher
    # G1/G2: the posting-account map every automated journal producer now
    # resolves through instead of guessing a GL account by old chart-code
    # prefixes. Always scoped to the caller's own company (session), never
    # a client-supplied company id.
    companyPostingAccounts: [CompanyPostingAccount!]!
    postingAccountRoles: [String!]!
    postingAccountReadiness: PostingAccountReadiness!
  }

  extend type Mutation {
    createJournalEntry(input: JournalEntryInput!): JournalEntry!
    postJournalEntry(id: ID!): JournalEntry!
    cancelJournalEntry(id: ID!, reason: String): JournalEntry!
    auditJournalEntry(id: ID!): JournalEntry!
    linkJournalPOs(id: ID!, poIds: [ID!]!): [JournalLinkedPO!]!
    combineJournalEntries(journalIds: [ID!]!, description: String): JournalEntry!
    createAccount(input: AccountInput!): Account!
    updateAccount(id: ID!, input: AccountInput!): Account!
    upsertFXRate(input: FXRateInput!): FXRate!
    createAccountingPeriod(input: PeriodInput!): AccountingPeriod!
    closeAccountingPeriod(id: ID!): AccountingPeriod!
    createPaymentVoucher(input: CreatePaymentVoucherInput!): PaymentVoucher!
    updatePaymentVoucher(id: ID!, input: CreatePaymentVoucherInput!): PaymentVoucher!
    approvePaymentVoucher(id: ID!): PaymentVoucher!
    markPaymentVoucherPaid(id: ID!): PaymentVoucher!
    upsertCompanyPostingAccount(role: String!, currencyCode: String, accountId: ID!): CompanyPostingAccount!
    deleteCompanyPostingAccount(role: String!, currencyCode: String): Boolean!
  }

  # ── Phase 2: Procurement ─────────────────────────────────────

  extend type Vendor {
    legal_name: String
    tax_id: String
    country_code: String
    city: String
    address: String
    contact_name: String
    contact_email: String
    contact_phone: String
    withholding_tax_rate: String
    bank_name: String
    # G1 Phase 3 Milestone A screen 3 — the one designated per-company
    # vendor ensureCashPurchaseVendor finds-or-creates, for a genuine cash
    # purchase with no real vendor to track. At most one true per company
    # (migration 268's partial unique index).
    is_cash_purchase: Boolean!
  }

  type POLine {
    id: ID!
    # 1-based position of the line on its PO / requisition (po_lines.line_number).
    line_number: Int
    product_id: ID
    product_name: String
    product_name_ar: String
    sku: String
    description: String
    qty: String!
    unit_price: String!
    initial_unit_price: String
    total: String!
    uom: String
    qty_received: String
    actual_unit_price: String
    currency_code: String
    fx_rate_to_base: Float
    requested_currency_code: String
    store_price: String
    store_price_currency: String
    # The item's own Cost in inventory (the catalog product's single Cost figure), for reference
    # only. Not store_price (what the store keeper typed on this line). Null for a custom line
    # with no catalog product, or when no cost is recorded; the currency can be null on old
    # figures that never had one recorded.
    inventory_cost: String
    inventory_cost_currency: String
    # Stale stock cost (playbook #111). How many whole days since the item's Cost was last changed or confirmed (null for a custom
    # line with no catalog product), and whether that is over 30 days while the requisition is in a stage where the price still
    # matters. Nullable on purpose: only the requisition reader fills them, and a non-null violation would null the whole line. Whether
    # the line is actually covered from stock is the reader's question (qty_from_stock, or the quantity being typed at the Inventory Check).
    cost_age_days: Int
    cost_stale: Boolean
    market_price: String
    market_price_currency: String
    verified_price: String
    verified_price_currency: String
    in_stock: Boolean
    qty_from_stock: String
    source_location_id: ID
    source_location_name: String
    source_company_id: ID
    source_company_name: String
    source_average_cost: Float
    audit_status: String
    audit_note: String
    audit_flagged_by_email: String
    audit_flagged_at: String
    account_id: ID
    account_code: String
    account_name: String
    cost_center_id: ID
    cost_center_name: String
    advance_settlement_id: ID
    is_bought: Boolean
    # Requisition lines only (migration 315): the owner ticked this line to price and buy himself instead
    # of procurement. false on every other line.
    owner_handles: Boolean
    # G1 PR 3 — snapshotted at approval (migration 262), the tolerance
    # check compares actual_unit_price on each po_line_purchases entry
    # against this, never a live/current price.
    approved_unit_price: String
    short_reason: String
    short_marked_by: ID
    short_marked_at: String
    # G1 PR 4 — set only on a line finishBuyingRequisition forked into a
    # new row (the mixed stock+vendor case, or a multi-vendor split
    # beyond the first entry); points back to the requisition line it
    # came from. Null for a requisition's own master lines, and for the
    # simple single-vendor-zero-stock case that gains po_id on its
    # existing row instead of forking a new one.
    origin_line_id: ID
    # G1 PR 5 — closeRequisitionLine's manual override: the completion
    # evaluator treats this line as resolved regardless of its normal
    # resolution rule once this is set. Sourcing-stage only, distinct
    # from short_marked_at (items_bought-stage, blocks further purchases).
    closed_at: String
    closed_reason: String
    closed_by: ID
    # Set on a line the organizer added in the review (migration 330): it never went through the inventory check or the
    # pricing steps, so a PO Admin signs it off. Null on every other line. Only filled by requisition(id).
    review_added_at: String
    # Organizer review (migration 332): the quantity he took from stock instead of buying it in this review; null when none.
    review_stock_qty: String
    # Migration 333: the purchases stock replaced on this line in the review, as they were; null when none.
    review_replaced: [RequisitionReviewRemovedPurchase!]
    # Migration 334: a "use stock instead" on this line can be undone (nullable, only filled by requisition(id)).
    review_can_undo_stock: Boolean
    # Line-level review flag (migration 279) — distinct from audit_status
    # above (that's the separate finance_audit-stage mechanism). Set when a
    # price_verification/pending_approval reviewer rejects with this line
    # flagged; flag_addressed_at auto-stamps the moment the flagged line is
    # next touched by whichever stage it was sent back to; flag_resolved_at/
    # flag_resolved_by only get set by the explicit resolveLineFlag mutation
    # — see that resolver's own comment for who's allowed to call it.
    flag_reason: String
    flagged_at: String
    flagged_by_name: String
    flagged_from_status: String
    flag_addressed_at: String
    flag_resolved_at: String
    flag_resolved_by_name: String
    # One row per vendor a line was bought from — more than one means the
    # line was split across vendors. Only populated when fetched via the
    # requisition(id) query; a bare RETURNING * from a line mutation (e.g.
    # markRequisitionLineShort) leaves this null, matching how POLine's
    # other joined-in fields (product_name, account_code, etc.) already
    # behave in that situation.
    purchases: [POLinePurchase!]
  }

  # G1 PR 3 — one row per (line, vendor) purchase actually recorded at
  # Items Bought. currency_code/qty/actual_unit_price are this specific
  # purchase's own — never converted against the line's original
  # currency_code, per the no-conversion policy.
  type POLinePurchase {
    id: ID!
    po_line_id: ID!
    vendor_id: ID!
    vendor_name: String
    currency_code: String!
    qty: String!
    actual_unit_price: String!
    # The unit price AFTER the vendor's discount (migration 336). When set it is the price that counts everywhere; the
    # quoted actual_unit_price then stays as information only. Null means no discount.
    discounted_unit_price: String
    # What the vendor charged for the whole quantity (migration 343), when the buyer typed a total instead of a unit price.
    # It IS the money of the purchase; the unit price is then a derived, rounded reference. Null = quantity x price.
    line_total: String
    receipt_attachment_id: ID
    receipt_file_id: ID
    receipt_filename: String
    bought_by: ID
    bought_by_name: String
    bought_at: String!
    over_tolerance: Boolean!
    tolerance_approved_by: ID
    tolerance_approved_by_name: String
    # Organizer review (migration 329): what the purchase held before the organizer changed it in this review; null when
    # it was not changed. Strings, like every exact decimal here.
    review_original_qty: String
    review_original_price: String
    review_original_currency: String
    # Migration 338: the receipt photo was replaced in this review: when, and the file name it had when the review began.
    review_receipt_changed_at: String
    review_receipt_was: String
    # When Finance sent the purchase order this purchase went into back to the organizer and flagged its line: why, who and when.
    # Null for every other purchase, and once the round has ended.
    finance_flag_reason: String
    finance_flagged_by: String
    finance_flagged_at: String
    # Playbook #172: this purchase can be removed on its own in the reopened review: its item has more than one purchase, this one is
    # not the item's first (the item itself on the order) and nothing was done with stock instead of purchases on the item. The
    # server still checks the rest (receipts, invoices, the order keeping a line) when the button is pressed.
    review_can_remove: Boolean
  }

  input RecordLinePurchaseInput {
    lineId: ID!
    vendorId: ID!
    qty: Float!
    # Exactly one of actualUnitPrice and lineTotal (migration 343): the server refuses neither or both. Nullable so a purchase
    # can be entered as the total the vendor charged when that does not divide evenly into a unit price.
    actualUnitPrice: Float
    discountedUnitPrice: Float
    lineTotal: Float
    currencyCode: String!
    receiptFileId: ID
  }

  type ReceivablePO {
    id: ID!
    po_number: String!
    vendor_name: String
    status: String!
    project_id: ID
    projectCode: String
    projectName: String
  }

  type POFxRate {
    currency_code: String!
    rate_to_base: Float!
    is_default: Boolean!
  }

  type POFxRatesResult {
    rates: [POFxRate!]!
    base_currency: String!
  }

  type POLineComment {
    id: ID!
    po_line_id: ID!
    comment: String!
    created_by_name: String!
    created_at: String!
    flag: String
    resolved: Boolean!
    resolved_by: ID
    resolved_at: String
    resolved_by_email: String
  }

  type POReceiptLine {
    id: ID
    po_line_id: ID!
    description: String
    product_name: String
    product_name_ar: String
    sku: String
    uom: String
    unit_price: String
    actual_unit_price: String
    currency_code: String
    fx_rate_to_base: String
    qty_received: String!
  }

  type ReceiptPhoto {
    id: ID!
    fileId: ID!
    label: String
    category: String!
    originalFilename: String!
    downloadUrl: String
    createdAt: String!
  }

  type POReceipt {
    id: ID!
    po_id: ID
    po_number: String
    vendor_name: String
    received_from_name: String
    base_currency_code: String
    receipt_number: String
    receipt_date: String
    location_id: ID
    location_name: String
    notes: String
    received_by_email: String
    received_by_name: String
    location_notes: String
    created_at: String
    is_invoiced: Boolean
    status: String!
    confirmed_at: String
    reversed_at: String
    reversal_reason: String
    reversed_by_email: String
    lines: [POReceiptLine!]!
    photos: [ReceiptPhoto!]!
  }

  type POApprovalLogEntry {
    id: ID!
    action: String!
    user_email: String
    notes: String
    created_at: String!
  }

  # Conversation per requisition and per purchase order (migration 346). One feed: the approval-log events of the
  # document and the messages people wrote, oldest first. Every field a reader could lack is nullable (a
  # non-null violation would null the whole conversation).
  # an open question put to the caller, for My Queue (migration 347)
  type MyOpenQuestion {
    id: ID!
    doc_type: String!
    doc_id: ID!
    doc_number: String!
    asker_name: String
    body: String!
    line_label: String
    created_at: String!
  }

  type ConversationFlag {
    line_label: String!
    reason: String!
    state: String!
  }

  type ConversationAttachment {
    id: ID!
    file_id: ID!
    filename: String!
    mime_type: String
    size_bytes: Float
  }

  type DocumentConversationEntry {
    id: ID!
    # 'event' (from the approval log) or 'message' (written by a person)
    source: String!
    # 'event', 'message' or 'question'
    kind: String
    action: String
    from_status: String
    to_status: String
    author_id: ID
    author_name: String
    author_position: String
    body: String
    po_line_id: ID
    line_label: String
    created_at: String!
    mine: Boolean
    # questions (migration 347): who is asked, open / answered / closed, and what the caller may do about it
    asked_user_id: ID
    asked_name: String
    # an answer or a closure: the question it settles
    reply_to_id: ID
    question_status: String
    can_answer: Boolean
    can_close: Boolean
    attachments: [ConversationAttachment!]
    # an event only: the lines the rejection flagged (migration 350); empty for rejections made before it
    flags: [ConversationFlag!]
  }

  type DocumentConversation {
    # the requisition or purchase order number: a detached window names itself with it
    doc_number: String
    entries: [DocumentConversationEntry!]
    total: Int
    truncated: Boolean
    unread: Int
    open_questions: Int
    my_open_questions: Int
  }

  type DocumentConversationSummary {
    unread: Int
    open_questions: Int
    my_open_questions: Int
  }

  type ConversationPerson {
    id: ID!
    name: String!
    detail: String
  }

  type EditImpactTotal {
    currency_code: String!
    before: String!
    after: String!
  }

  type EditImpactLine {
    id: ID!
    line_number: Int
    description: String
    currency_code: String!
    before: Float
    after: Float
  }

  type EditRequestImpact {
    totals: [EditImpactTotal!]!
    lines: [EditImpactLine!]!
    failure: String
  }

  type POEditRequest {
    id: ID!
    # G1 Phase 3 Milestone A — po_id/requisition_id mutually exclusive,
    # mirroring po_edit_requests' own XOR constraint; po_id widened from
    # ID! to ID here since a requisition-scoped row has it NULL.
    po_id: ID
    requisition_id: ID
    requested_by: ID
    requested_by_email: String
    requested_by_name: String
    status: String!
    changes: String!
    request_notes: String
    reviewed_by: ID
    reviewed_by_email: String
    reviewed_by_name: String
    review_notes: String
    reviewed_at: String
    created_at: String!
    # True for a request applied on submission because the PO had not been approved
    # yet (no one reviewed it). Only set by the purchase order queries.
    auto_applied: Boolean
  }

  # The advance that pays one currency of a purchase order (migration 324): a PO funded from advances has one per currency
  # it has lines in, and each line is settled against the advance of its own currency. Nothing is converted.
  type POFundingAdvance {
    currency_code: String!
    advance_id: ID!
    advance_number: String
    employee_name: String
    outstanding_amount: String
    status: String
  }

  input POFundingAdvanceInput {
    currencyCode: String!
    advanceId: ID!
  }

  extend type PurchaseOrder {
    # One entry per currency of the PO's lines once Finance has chosen the advances (null/empty otherwise). The nullable
    # list is deliberate: a failure here must not null the whole purchase order.
    fundingAdvances: [POFundingAdvance!]
    # Populated by purchaseOrders (the list query) — true when this caller is
    # an admin or on the finance team; false means total_amount on every row
    # in that list is a withheld placeholder ('0'), not a real figure. Not
    # meaningful on purchaseOrder(id)/purchaseOrderForAction(id), which have
    # their own, different total-visibility rules.
    viewerCanSeeTotals: Boolean
    # Organizer's display name — populated by purchaseOrders (the list query)
    # for the Buyer column; null elsewhere.
    organizerName: String
    # No-conversion policy, same as Requisition.currencyTotals: one entry per
    # currency actually used by this PO's lines, computed fresh from lines
    # (never summed across currencies). total_amount/subtotal remain the
    # separate, already-converted aggregate this doesn't replace.
    currencyTotals: [RequisitionCurrencyTotal!]!
    # Vendor returns already approved (or credited) on this PO, only for the currencies that have any. currencyTotals
    # stays as ordered; this carries the returned value and what is left after it, computed in SQL (never converted).
    returnedTotals: [POReturnTotal!]!
    vendor_id: ID
    base_currency_code: String
    analytic_account_id: ID
    analytic_account_name: String
    expected_delivery_date: String
    notes: String
    created_by_email: String
    fx_rate: String
    pdf_path: String
    assigned_to_email: String
    assigned_receiver_id: ID
    assigned_receiver_name: String
    subtotal: String
    tax_amount: String
    submitted_at: String
    purpose: String
    delivery_destination: String
    linkedProjectId: ID
    projectCode: String
    projectName: String
    # Set only when this PO was forked from a requisition (finishBuyingRequisition) —
    # null for a PO created directly, or for a legacy PO migrated with no requisition_id.
    requisitionNumber: String
    branch_id: ID
    branch_name: String
    company_name: String
    funding_source: String
    funding_decided: Boolean
    funding_advance_id: ID
    funding_advance_number: String
    funding_employee_name: String
    assigned_buyer_user_id: ID
    assigned_buyer_name: String
    buyerNames: [String!]
    callerIsBuyer: Boolean
    callerHasStorePricingPosition: Boolean
    callerHasMarketPricingPosition: Boolean
    callerHasStoreKeeperPosition: Boolean
    callerIsFinanceTeam: Boolean
    # True when the caller isn't the organizer, an admin, the finance team (once
    # at finance_audit+), or a position holder matching the PO's current stage —
    # every field below this point is withheld server-side, not just hidden by
    # the frontend, when this is true.
    viewerRestricted: Boolean
    lines: [POLine!]
    receipts: [POReceipt!]
    approval_log: [POApprovalLogEntry!]
    edit_requests: [POEditRequest!]
    # Populated only by purchaseOrders (the list query) — a search-friendly
    # blob of this PO's own line item names/name_ar/skus/descriptions, so the
    # list page's search box can match "which PO has this item" without a
    # separate item picker. Not meaningful on purchaseOrder(id)/
    # purchaseOrderForAction(id).
    itemSearchText: String
  }

  # G1: the pre-vendor document. Vendor is chosen only at Items Bought
  # (PR 3), one requisition line at a time, recorded on po_line_purchases
  # — there is no vendor field here. lines reuses the POLine type since
  # po_lines is the same underlying table for both a requisition's own
  # lines (po_id IS NULL, not yet assigned to a child) and a child PO's
  # lines (po_id set) — see the G1 schema design.
  type Requisition {
    id: ID!
    requisition_number: String!
    status: String!
    company_id: ID!
    branch_id: ID
    branch_name: String
    project_id: ID
    projectName: String
    projectCode: String
    purpose: String
    # A factory job (purpose factory_job, migration 352): the company that fulfils it, and its name. Null for every other purpose.
    fulfilling_company_id: ID
    fulfilling_company_name: String
    delivery_destination: String
    # Why the requisition is needed, in the creator's words (migration 342); null on older ones and on purposes that are not asked for it
    reason: String
    priority: String
    expected_delivery_date: String
    organizer_id: ID
    organizerName: String
    # The procurement officer who submitted procurement's part of Market pricing (requisitions.procurement_officer_id,
    # an employee); null until then, or when an admin without an employee record did it.
    procurementOfficerName: String
    assigned_approver_id: ID
    assigned_receiver_id: ID
    assigned_receiver_name: String
    notes: String
    created_at: String!
    updated_at: String!
    lines: [POLine!]
    # Populated only by requisitions (the list query) — same purpose as
    # PurchaseOrder.itemSearchText: lets the list search box match "which
    # requisition has this item" without a separate item picker.
    itemSearchText: String
    approval_log: [RequisitionApprovalLogEntry!]
    # No-conversion policy: one entry per currency actually used by this
    # requisition's lines, never summed across currencies into one number
    # (there is no subtotal/total_amount field on this type at all, unlike
    # PurchaseOrder — that's deliberate, see getRequisitionCurrencyTotals).
    # This is what the approval screen (PR 2) shows per currency.
    currencyTotals: [RequisitionCurrencyTotal!]!
    # G1 Phase 3 Milestone A screen 2 — reuses PurchaseOrder's own
    # POEditRequest type (po_edit_requests rows work for both parents, see
    # the widened submitPOEditRequest/approvePOEditRequest/
    # rejectPOEditRequest from PR #15). Only populated by requisition(id) —
    # requisitions (the list query) doesn't fetch it, same as PurchaseOrder's.
    edit_requests: [POEditRequest!]
    # G1 Phase 3 Milestone A screen 2 — per-status action panel gating,
    # only populated by requisition(id), mirroring PurchaseOrder's
    # callerHasStorePricingPosition/callerHasMarketPricingPosition/
    # callerHasStoreKeeperPosition (computed the same way, via
    # userHasPositionForRequisitionGW instead of userHasPositionGW).
    callerHasStoreKeeperPosition: Boolean
    callerHasStorePricingPosition: Boolean
    callerHasMarketPricingPosition: Boolean
    callerHasPriceVerificationPosition: Boolean
    # Market pricing is done in two parts that can run in parallel (migration 315): the owner's (lines he
    # ticked) and procurement's (the rest). null = that part has not been submitted yet.
    owner_pricing_submitted_at: String
    procurement_pricing_submitted_at: String
    # G1 Phase 3 Milestone A screen 3 — gates the Items Bought screen.
    callerHasBuyerPosition: Boolean
    # Mirrors approveRequisition/rejectRequisitionApproval's own
    # authorization exactly (admin OR dept head OR assigned approver OR
    # po_admin position) — gates the pending_approval panel, and (screen 3)
    # the over-tolerance override.
    callerCanApprove: Boolean
    # Assign to department (migration 339): who the requisition was handed to for a first approval, and what the CALLER may
    # do about it, decided on the server. All nullable on purpose (playbook #38): the other mutations that return a
    # requisition fill only some of them, and a non-null field would null the whole requisition.
    dept_review_employee_id: ID
    dept_review_status: String
    department_review: RequisitionDepartmentReview
    # Notes approvers left when they approved (migration 348), oldest first. Nullable on purpose (playbook #38).
    approval_notes: [ApprovalNote!]
    # The factory job this requisition was raised for (playbook #212); null for every other requisition.
    factory_job: RequisitionFactoryJobRef
    callerCanAssignDepartment: Boolean
    callerCanDecideDepartmentReview: Boolean
    # The organizer review BEFORE the approval (playbook #144): non-null only while a never-approved requisition waits in it, and says
    # whether the CALLER may confirm or send it back. in_organizer_check is the same fact on a list row (My Queue).
    organizer_check: OrganizerCheck
    in_organizer_check: Boolean
    # The organizer review (migration 329). Only filled by requisition(id), and only while the requisition is in
    # organizer_review or review_approval; null otherwise. Nullable on purpose: the other mutations that return a
    # requisition do not fill it, and a non-null field would null the whole requisition (playbook #38).
    review: RequisitionReview
  }

  # Everything the review page needs, decided on the server by the same functions the mutations use, so the page keeps no copy.
  input AddReviewLineInput {
    requisitionId: ID!
    # Either a catalog product, or a description (or both: the description then names the line)
    productId: ID
    description: String
    qty: Float!
    uom: String
    vendorId: ID!
    # Exactly one of actualUnitPrice and lineTotal (migration 343)
    actualUnitPrice: Float
    discountedUnitPrice: Float
    lineTotal: Float
    currencyCode: String!
    receiptFileId: ID!
    # Why the item is added. Required by the server (migration 341); nullable in the schema so an older browser tab gets the
    # sentence "Write the reason for this change" instead of a validation error.
    reason: String
  }

  type RequisitionReview {
    # A PO Admin has to approve before any purchase order is created, and why
    needs_approval: Boolean!
    approval_reason: String
    edited_count: Int!
    organizer_bought_count: Int!
    unsigned_tolerance_count: Int!
    # Migration 330: lines added and removed in this review, and the removed ones as they were when removed
    added_count: Int!
    # lines he took part of from stock instead of buying it in this review (migration 332)
    stocked_count: Int!
    # purchases whose receipt photo was replaced in this review (migration 338)
    receipt_changed_count: Int!
    removed_count: Int!
    removed_lines: [RequisitionReviewRemovedLine!]!
    # Why the organizer made each change of this review (migration 341), oldest first. Nullable so a failure cannot null the review.
    change_reasons: [RequisitionReviewChangeReason!]
    # THE CALLER may edit, confirm, submit or send back (organizer_review), or approve / reject (review_approval)
    caller_can_edit: Boolean!
    caller_can_approve: Boolean!
    # Migration 335: the store keeper's sign-off on items taken from stock (null when no item was taken from stock)
    stock_review: RequisitionStockReview
    # THE CALLER may sign off or reject the items taken from stock (a store keeper of this requisition, or an admin)
    caller_can_decide_stock: Boolean!
    last_rejection: RequisitionReviewRejection
    totals: [RequisitionReviewTotal!]!
    # Migration 337: the purchase orders Finance sent back, when this review was reopened for them. Only their purchases can be
    # changed in it; empty for an ordinary review. Nullable so a failure cannot null the whole review.
    reopened_pos: [RequisitionReviewReopenedPO!]
  }

  # kind is purchase_edit or receipt (target_id is the purchase) or line_added or stock (target_id is the line)
  type RequisitionReviewChangeReason {
    id: ID!
    kind: String!
    target_id: ID!
    reason: String!
    by_name: String
    at: String
  }

  type RequisitionReviewReopenedPO {
    id: ID!
    po_number: String!
    vendor_id: ID!
    vendor_name: String
    reason: String
    at: String
  }

  type RequisitionReviewRemovedLine {
    id: ID!
    line_number: Int
    description: String
    qty_ordered: String
    qty_from_stock: String
    uom: String
    currency_code: String
    unit_price: String
    purchases: [RequisitionReviewRemovedPurchase!]!
    reason: String!
    removed_by_name: String
    removed_at: String
  }

  type RequisitionReviewRemovedPurchase {
    vendor: String
    qty: String
    price: String
    currency: String
    had_receipt: Boolean
    bought_by: String
    # Playbook #172: only this purchase was removed, the item itself is still in the review.
    part: Boolean
  }

  type RequisitionStockReview {
    # pending | approved | rejected
    status: String!
    by_name: String
    at: String
    reason: String
  }

  # The employee a requisition was assigned to for a first approval before the administrator's final one. status is
  # 'pending' (waiting for them) or 'approved' (back with the administrator). Rejecting is the ordinary rejection.
  # A note an approver left with an approval; step says which approval (approve, organizer_check, review_approval, pass_audit).
  type ApprovalNote {
    id: ID!
    step: String!
    note: String!
    created_at: String!
    author_name: String
  }

  type RequisitionDepartmentReview {
    employee_id: ID!
    employee_name: String
    status: String!
    assigned_by_name: String
    assigned_at: String
    decided_at: String
    note: String
  }

  type OrganizerCheck {
    caller_can_act: Boolean!
  }

  type RequisitionReviewRejection {
    reason: String
    by_name: String
    at: String
  }

  # What was bought, per currency: what it came to when the review began and what it comes to now. Never added across currencies.
  type RequisitionReviewTotal {
    currency_code: String!
    was: String!
    now: String!
    purchases: Int!
  }

  type RequisitionCurrencyTotal {
    currency_code: String!
    subtotal: String!
    line_count: Int!
  }

  # One currency of a PO that has an approved (or credited) vendor return: what was ordered, what went back, and
  # what is left (ordered minus returned). All three come from SQL as exact decimals.
  type POReturnTotal {
    currency_code: String!
    ordered: String!
    returned: String!
    net: String!
  }

  type RequisitionApprovalLogEntry {
    id: ID!
    from_status: String!
    to_status: String!
    action: String!
    actor_id: ID!
    actor_name: String
    actor_position: String
    notes: String
    created_at: String!
  }

  input RequisitionLineInput {
    product_id: ID
    description: String
    qty: Float!
    unit_price: Float!
    uom: String
    requested_currency_code: String
    # G1 Phase 3 Milestone A screen 2 — optional; createRequisition fills
    # in a default (project's cost center for Project Supply, else the
    # branch's; system_configuration's default account) when omitted.
    accountId: ID
    costCenterId: ID
  }

  input RequisitionInput {
    project_id: ID
    purpose: String
    # The factory job this requisition is raised for (playbook #212): the factory's, accepted, and General Stock. Nullable so every
    # other requisition is unchanged.
    factory_job_id: ID
    delivery_destination: String
    priority: String
    branch_id: ID
    assigned_receiver_id: ID
    notes: String
    # Why the requisition is needed (migration 342). Required for General Stock and Project Supply, enforced by the server; nullable here so an
    # older browser tab gets the sentence "Write the purpose of this requisition" instead of a validation error.
    reason: String
    expected_delivery_date: String
    lines: [RequisitionLineInput!]!
  }

  input RequisitionStorePriceInput {
    lineId: ID!
    storePrice: Float!
    currencyCode: String!
    notes: String
  }

  # No vendor field — checked market price per line, per line currency;
  # vendor is chosen only at Items Bought (PR 3). No fx-rate field either
  # — G1's no-conversion policy means there is nothing to stamp a
  # conversion rate onto; a line's currency_code IS its real currency,
  # full stop.
  enum MarketPricingSide {
    OWNER
    PROCUREMENT
  }

  input RequisitionMarketPriceInput {
    lineId: ID!
    marketPrice: Float!
    vendorQuoteRef: String
    currencyCode: String!
  }

  input RequisitionPriceVerificationAdjustment {
    lineId: ID!
    verifiedPrice: Float!
    notes: String
  }

  # Migration 279 — required non-empty on every reject/send-back mutation:
  # at least one specific line, with its own reason, per line-level review
  # flags (see POLine.flag_reason's own comment).
  input LineFlagInput {
    lineId: ID!
    reason: String!
  }

  input StockConfirmLineInput {
    lineId: ID!
    qtyFromStock: Float!
    sourceLocationId: ID
    # Requisition-only: reselects the line's item right at inventory
    # check, the one point where no stock reservation exists yet for any
    # line — see confirmRequisitionInventoryCheck's own comment. Ignored
    # by confirmPOInventoryCheck.
    productId: ID
  }

  input LineProductOverrideInput {
    lineId: ID!
    productId: ID!
  }


  input POLineInput {
    product_id: ID
    description: String
    qty: Float!
    unit_price: Float!
    uom: String
    requested_currency_code: String
  }

  input POInput {
    vendor_id: ID
    currency_code: String
    analytic_account_id: ID
    expected_delivery_date: String
    notes: String
    assigned_to: ID
    assigned_receiver_id: ID
    fx_rate: Float
    purpose: String
    delivery_destination: String
    priority: String
    linkedProjectId: ID
    branch_id: ID
    lines: [POLineInput!]!
  }

  input ReceiptLineInput {
    po_line_id: ID!
    qty_received: Float!
    actual_unit_price: Float
  }

  input ReceiptInput {
    receipt_date: String!
    location_id: ID
    # Required when location_id is a TEMPORARY store (a warehouse or site of the same company); refused otherwise.
    final_destination_location_id: ID
    notes: String
    received_by_name: String
    received_from_name: String
    location_notes: String
    lines: [ReceiptLineInput!]!
  }

  input DirectDeliveryInput {
    received_date: String!
    notes: String
    lines: [ReceiptLineInput!]!
    # system_admin only; see confirmReceipt. The web form requires the photos itself, so this only
    # records that an administrator chose to skip them.
    bypassPhotos: Boolean
    bypassReason: String
  }

  type DirectDeliveryResult {
    poId: ID!
    status: String!
  }

  # One item of a jobsite delivery to take back, and why (playbook #150). The reason is nullable here so an older tab gets the
  # sentence "Write the reason for undoing this delivery" and not a validation error; the server requires it.
  input UndoDeliveryLineInput {
    po_line_id: ID!
    qty: Float!
  }

  input UndoDirectDeliveryInput {
    lines: [UndoDeliveryLineInput!]!
    reason: String
  }

  input VendorInput {
    name: String!
    legal_name: String
    tax_id: String
    currency_code: String
    payment_terms_days: Int
    country_code: String
    city: String
    address: String
    contact_name: String
    contact_email: String
    contact_phone: String
    withholding_tax_rate: Float
    bank_name: String
    email: String
    is_active: Boolean
  }

  extend type Query {
    vendor(id: ID!): Vendor
    poLineComments(poId: ID!): [POLineComment!]!
    # docType is 'requisition' or 'purchase_order'. Null when the document is not the caller's company's or the
    # caller may not open it (the same gate as the page).
    documentConversation(docType: String!, docId: ID!): DocumentConversation
    # Only the unread count, for the badge on the Conversation tab.
    documentConversationSummary(docType: String!, docId: ID!): DocumentConversationSummary
    # the open questions put to the caller on documents the caller can open, oldest first
    myOpenQuestions: [MyOpenQuestion!]!
    # who a question on this document may be put to; null where the conversation is not open to the caller
    conversationParticipants(docType: String!, docId: ID!): [ConversationPerson!]
  }

  extend type Mutation {
    createVendor(input: VendorInput!): Vendor!
    updateVendor(id: ID!, input: VendorInput!): Vendor!
    # G1 Phase 3 Milestone A screen 3 — idempotent find-or-create of the
    # caller's company's one cash-purchase vendor, for the Items Bought
    # vendor picker's pinned "Cash Purchase" option.
    ensureCashPurchaseVendor: Vendor!
    createPurchaseOrder(input: POInput!): PurchaseOrder!
    updatePurchaseOrder(id: ID!, input: POInput!): PurchaseOrder!
    recordReceipt(poId: ID!, input: ReceiptInput!): POReceipt!
    # bypassPhotos/bypassReason: system_admin only. Confirms without the vendor receipt / materials photos;
    # a reason is required and the override is logged (po_approval_log + audit_log).
    confirmReceipt(id: ID!, bypassPhotos: Boolean, bypassReason: String): POReceipt!
    cancelReceipt(id: ID!): POReceipt!
    reverseReceipt(id: ID!, reason: String!): POReceipt!
    addPOLogNote(poId: ID!, note: String!): POApprovalLogEntry!
    postDocumentMessage(docType: String!, docId: ID!, body: String!, lineId: ID, fileIds: [ID!]): DocumentConversationEntry!
    askQuestion(docType: String!, docId: ID!, askedUserId: ID!, body: String!, lineId: ID, fileIds: [ID!]): DocumentConversationEntry!
    answerQuestion(questionId: ID!, body: String!, fileIds: [ID!]): DocumentConversationEntry!
    closeQuestion(questionId: ID!, reason: String!): DocumentConversationEntry!
    markConversationRead(docType: String!, docId: ID!): Boolean!
    recordDirectDelivery(poId: ID!, input: DirectDeliveryInput!): DirectDeliveryResult!
    undoDirectDelivery(poId: ID!, input: UndoDirectDeliveryInput!): DirectDeliveryResult!
    attachReceiptPhoto(receiptId: ID!, fileId: ID!, label: String): ReceiptPhoto!
  }

  # ── PO Returns (goods sent back to the vendor) ───────────────
  # Ported from the deleted services/procurement REST route. Not to be
  # confused with MaterialReturn (unused project material coming back into
  # our own inventory). Money and quantities are strings (pg NUMERIC), same
  # as POLine.
  type POReturnItem {
    id: ID!
    po_line_id: ID
    description: String!
    quantity_returned: String!
    original_unit_price: String!
    assessed_unit_price: String!
    line_total: String!
    damage_notes: String
  }

  type POReturn {
    id: ID!
    po_id: ID!
    po_number: String
    vendor_name: String
    return_number: String!
    return_type: String!
    status: String!
    notes: String
    damage_description: String
    total_returned_value: String!
    currency_code: String!
    created_by_email: String
    approved_by_email: String
    created_at: String!
    submitted_at: String
    approved_at: String
    credited_at: String
    credit_note_reference: String
    # Playbook #210: a submitted return can be withdrawn by whoever raised it (cancelled) or refused by the approver (rejected).
    cancelled_by_email: String
    cancelled_at: String
    cancellation_reason: String
    rejected_by_email: String
    rejected_at: String
    rejection_reason: String
    responsible_employee_id: ID
    responsible_employee_name: String
    responsible_employee_number: String
    deduct_from_salary: Boolean!
    deduction_amount: String
    deduction_request_id: ID
    deduction_status: String
    deduction_applied_at: String
    items: [POReturnItem!]!
  }

  # The server prices each item from its PO line (original = the line's
  # unit price; full_refund assesses at original) and takes the currency
  # from the PO line, so neither is accepted from the client.
  input POReturnItemInput {
    po_line_id: ID!
    description: String!
    quantity_returned: Float!
    assessed_unit_price: Float
    damage_notes: String
  }

  input POReturnInput {
    return_type: String!
    notes: String
    damage_description: String
    items: [POReturnItemInput!]!
  }

  input ApprovePOReturnInput {
    responsible_employee_id: ID
    deduct_from_salary: Boolean
    deduction_amount: Float
  }

  extend type Query {
    poReturns(poId: ID!): [POReturn!]!
    poReturn(id: ID!): POReturn
  }

  extend type Mutation {
    createPOReturn(poId: ID!, input: POReturnInput!): POReturn!
    submitPOReturn(id: ID!): POReturn!
    approvePOReturn(id: ID!, input: ApprovePOReturnInput): POReturn!
    creditPOReturn(id: ID!, creditNoteReference: String): POReturn!
    deletePOReturn(id: ID!): Boolean!
    cancelPOReturn(id: ID!, reason: String): POReturn!
    rejectPOReturn(id: ID!, reason: String!): POReturn!
  }

  # ── Phase 2: Inventory ───────────────────────────────────────

  extend type Product {
    description: String
    name_ar: String
    category: String
    sub_category: String
    standard_cost: String
    cost_currency: String
    reorder_point: String
    reorder_qty: String
    # Equipment that must come back when issued (migration 326). default_return_days: how long it may be out; null = a week.
    is_returnable: Boolean
    default_return_days: Int
    # How much of this product is out with people right now (open returnable Store Out lines). Only the product page asks.
    qty_out: String
    has_stock_moves: Boolean
    balances: [ProductBalance!]
    costHistory: [ProductCostHistoryEntry!]
    pendingCostChanges: [ProductCostChangeRequest!]
  }

  # Every recorded change to this product's standard_cost (the one
  # per-product "Cost" figure — see recordProductCostChange in
  # resolvers.ts), newest first. old_cost is null only for a row with no
  # prior recorded cost to compare against.
  type ProductCostHistoryEntry {
    id: ID!
    old_cost: String
    new_cost: String!
    currency_code: String!
    source_type: String!
    source_id: ID
    source_label: String
    changed_by_name: String
    changed_at: String!
  }

  # A cost change big enough to trip company_price_tolerance, parked by
  # recordProductCostChange instead of writing products.standard_cost
  # immediately — see that function's own comment.
  type ProductCostChangeRequest {
    id: ID!
    product_id: ID!
    product_name: String
    product_name_ar: String
    sku: String
    old_cost: String
    new_cost: String!
    currency_code: String!
    source_type: String!
    source_id: ID
    source_label: String
    requested_by: ID
    requested_by_name: String
    status: String!
    reviewed_by: ID
    reviewed_by_name: String
    reviewed_at: String
    rejection_reason: String
    created_at: String!
    # Only set by the productCostChangeRequests queue (it depends on who is asking):
    # false when the caller raised this request themselves and isn't allowed to
    # clear their own (admins and the company-wide Store Keeper are).
    can_review: Boolean
  }

  extend type StockBalance {
    qty_reserved: String
    available: String
    location_type: String
    total_value: String
    is_low_stock: Boolean
    last_cost_currency: String
  }

  type ProductBalance {
    location_id: ID!
    location_name: String
    location_type: String
    qty_on_hand: String!
    qty_reserved: String!
    available: String!
    average_cost: String!
    last_cost_currency: String!
    total_value: String!
  }

  type StockLocation {
    id: ID!
    name: String!
    code: String
    type: String!
    parent_id: ID
    parent_name: String
    is_active: Boolean!
    address: String
  }

  type StockSnapshotRow {
    product_id: ID!
    sku: String!
    product_name: String!
    category: String
    location_id: ID!
    location_name: String!
    location_type: String!
    qty_on_hand: String!
    qty_reserved: String!
    available: String!
    average_cost: String!
    total_value: String!
    # The currency average_cost and total_value are in: the location's own last_cost_currency,
    # never converted. Nullable on purpose (a non-null violation would null the whole snapshot).
    currency_code: String
    is_low_stock: Boolean!
  }

  # What the stock in the snapshot is worth in ONE currency. Rows in different currencies are
  # never added together (there is no conversion), so there is one of these per currency.
  type StockSnapshotTotal {
    currency_code: String!
    total_value: String!
    row_count: Int!
  }

  type StockBalanceSnapshot {
    # Kept only for a tab still open on the previous release. It is now the total of the IQD rows
    # alone, labelled IQD, instead of every currency added into one number. Read totals instead.
    totalValue: String!
    currency: String!
    totals: [StockSnapshotTotal!]!
    rows: [StockSnapshotRow!]!
  }

  type StockMove {
    id: ID!
    move_date: String!
    product_id: ID!
    product_name: String
    sku: String
    from_location_id: ID
    from_location_name: String
    to_location_id: ID
    to_location_name: String
    qty: String!
    unit_cost: String
    total_cost: String
    source_type: String!
    reference: String
    lot_id: ID
    lot_number: String
    moved_by_email: String
  }

  type StockLotMove {
    id: ID!
    move_date: String!
    direction: String!
    from_location_name: String
    to_location_name: String
    qty: String!
    source_type: String!
    reference: String
    moved_by_email: String
  }

  type StockLot {
    id: ID!
    lot_number: String!
    product_id: ID!
    product_name: String
    sku: String
    expiry_date: String
    created_at: String!
    current_qty: String
    current_location_id: ID
    current_location_name: String
    moves: [StockLotMove!]
  }

  input ProductInput {
    sku: String
    name: String!
    name_ar: String
    description: String
    category: String
    sub_category: String
    uom: String!
    valuation_method: String
    standard_cost: Float
    cost_currency: String
    reorder_point: Float
    reorder_qty: Float
    is_active: Boolean
    is_returnable: Boolean
    default_return_days: Int
  }

  input LocationInput {
    name: String!
    code: String
    type: String!
    parent_id: ID
    address: String
    is_active: Boolean
  }

  input TransferLineInput {
    product_id: ID!
    qty: Float!
    unit_cost: Float
    lot_id: ID
  }

  input TransferInput {
    from_location_id: ID!
    to_location_id: ID!
    move_date: String!
    reference: String
    notes: String
    lines: [TransferLineInput!]!
  }

  input StockAdjustmentInput {
    product_id: ID!
    location_id: ID!
    new_qty: Float!
    unit_cost: Float
    # Only applied alongside a real unit_cost — changes the product's own
    # Cost Currency to match (see createStockAdjustment), since a location's
    # cost can never disagree with its product's currency. Ignored if
    # unit_cost isn't also given.
    currency_code: String
    notes: String
    adjustment_date: String
  }

  extend type Query {
    product(id: ID!): Product
    productCostChangeRequests(status: String): [ProductCostChangeRequest!]!
    # Money effect of an edit request on a PO or requisition: dry-run for a pending one,
    # as recorded for a reviewed one. Null when unavailable or the caller is not a reviewer.
    poEditRequestImpact(requestId: ID!): EditRequestImpact
    stockLocations(type: String, isActive: Boolean, companyId: ID): [StockLocation!]!
    # The group's central-warehouse company's own real locations (never the
    # caller's own) — lets any company's Material Return picker offer it as
    # a destination without needing a user_company_roles grant there, same
    # is_central_warehouse carve-out poStockAvailability/
    # requisitionStockAvailability already use for sourcing (migration 280).
    centralWarehouseLocations(type: String, isActive: Boolean): [StockLocation!]!
    stockBalanceSnapshot: StockBalanceSnapshot!
    stockMoves(productId: ID, fromLocationId: ID, toLocationId: ID, sourceType: String, fromDate: String, toDate: String, page: Int, limit: Int): [StockMove!]!
    stockLots(productId: ID): [StockLot!]!
    stockLot(id: ID!): StockLot
    pendingProductCatalogItems: [PendingProductCatalogItem!]!
  }

  type PendingProductCatalogItem {
    id: ID!
    po_id: ID!
    po_number: String!
    po_line_id: ID!
    description: String!
    qty: String
    uom: String
    unit_price: String
    currency_code: String
    source: String!
    created_at: String!
  }

  extend type Mutation {
    createProduct(input: ProductInput!): Product!
    updateProduct(id: ID!, input: ProductInput!): Product!
    approveProductCostChange(id: ID!): ProductCostChangeRequest!
    rejectProductCostChange(id: ID!, reason: String!): ProductCostChangeRequest!
    createStockLocation(input: LocationInput!): StockLocation!
    createManualTransfer(input: TransferInput!): StockMove!
    # Null when the adjustment was a true no-op — nothing was recorded,
    # since this location genuinely had nothing to correct (see
    # createStockAdjustment's own diff===0 handling).
    createStockAdjustment(input: StockAdjustmentInput!): StockMove
    createProductFromPendingCatalogItem(id: ID!, input: ProductInput!, companyId: ID): Product!
    linkPendingCatalogItemToProduct(id: ID!, productId: ID!, companyId: ID): Boolean!
    dismissPendingCatalogItem(id: ID!, reason: String): Boolean!
  }

  # ── Phase 4: Projects ────────────────────────────────────────

  type ProjectTeamMember {
    id: ID!
    employee_id: ID!
    employee_name: String!
    role: String!
  }

  type CostSegment {
    key: String!
    label: String!
    amount: Float!
  }

  input ProjectCreateInput {
    name: String!
    code: String
    projectType: String
    description: String
    clientName: String
    clientContact: String
    rfqNumber: String
    contractName: String
    projectLocation: String
    receivingDate: String
    submissionDate: String
    submissionTime: String
    siteVisitDate: String
    siteVisitTime: String
    questionDate: String
    questionTime: String
    projectValue: Float
    projectValueCurrency: String
    whtApplies: Boolean
    whtScenario: String
    whtRate: Float
    plannedStartDate: String
    plannedEndDate: String
    budgetAmount: Float
    budgetCurrency: String
    projectManagerId: ID
    costCenterId: ID
    remarks: String
    rfqEstimatedCost: Float
    clientId: ID
    clientContactId: ID
    rfqLines: [RFQLineInput!]
  }

  type Client {
    id: ID!
    name: String!
    legalName: String
    taxId: String
    address: String
    city: String
    countryCode: String
    phone: String
    email: String
    notes: String
    isActive: Boolean!
    # Projects of the CALLER'S company linked to this client (the list itself is shared by the whole group).
    projectCount: Int!
    contactCount: Int!
    createdAt: String
    updatedAt: String
    contacts: [ClientContact!]!
  }

  type ClientContact {
    id: ID!
    clientId: ID!
    name: String!
    role: String
    email: String
    phone: String
    isActive: Boolean!
  }

  # A key left out is unchanged on update; an empty text or null clears an optional one.
  input ClientInput {
    name: String
    legalName: String
    taxId: String
    address: String
    city: String
    countryCode: String
    phone: String
    email: String
    notes: String
    isActive: Boolean
  }

  input ClientContactInput {
    name: String
    role: String
    email: String
    phone: String
    isActive: Boolean
  }

  extend type Query {
    # The shared list of clients (needs projects.clients.view). Inactive ones only when asked for.
    clients(includeInactive: Boolean, search: String): [Client!]!
    client(id: ID!): Client
  }

  extend type Mutation {
    createClient(input: ClientInput!): Client!
    updateClient(id: ID!, input: ClientInput!): Client!
    createClientContact(clientId: ID!, input: ClientContactInput!): ClientContact!
    updateClientContact(id: ID!, input: ClientContactInput!): ClientContact!
  }

  input ProjectBidPricingInput {
    projectValue: Float
    rfqEstimatedCost: Float
    whtApplies: Boolean
    whtScenario: String
    whtRate: Float
  }

  input ProjectUpdateInput {
    name: String
    description: String
    projectType: String
    clientName: String
    clientContact: String
    rfqNumber: String
    contractName: String
    projectLocation: String
    receivingDate: String
    submissionDate: String
    submissionTime: String
    siteVisitDate: String
    siteVisitTime: String
    questionDate: String
    questionTime: String
    projectValue: Float
    projectValueCurrency: String
    whtApplies: Boolean
    whtScenario: String
    whtRate: Float
    plannedStartDate: String
    plannedEndDate: String
    budgetAmount: Float
    budgetCurrency: String
    projectManagerId: ID
    costCenterId: ID
    remarks: String
    rfqEstimatedCost: Float
    # A key left out leaves the link alone; an explicit null unlinks the project (its saved text is kept).
    clientId: ID
    clientContactId: ID
    rfqOutcome: String
    rfqOutcomeReason: String
  }

  type ProjectStage {
    id: ID!
    name: String!
    sequence: Int!
    status: String!
    completionPct: Int!
    plannedStartDate: String
    plannedEndDate: String
    actualStartDate: String
    actualEndDate: String
    notes: String
  }

  type ProjectMember {
    id: ID!
    employeeId: ID!
    name: String!
    role: String
    allocatedHours: Int
    startDate: String
    endDate: String
    isActive: Boolean!
  }

  type ProjectCompletionBlockers {
    canComplete: Boolean!
    blockers: [String!]!
  }

  # One entry of a project's cost ledger (project_cost_actuals, posted journals only), newest first. amount is NUMERIC kept
  # as text, in currencyCode; nothing is converted or added across currencies. reference is the PO / Store Out / return
  # number the cost came from, or the journal reference, when there is one.
  type ProjectCostLedgerEntry {
    id: ID!
    entryDate: String
    sourceType: String
    costCategory: String
    amount: String!
    currencyCode: String!
    reference: String
  }

  type ProjectCostLedgerTotal {
    currencyCode: String!
    amount: String!
  }

  # The same money as ProjectCostLedger.totals, split by kind of cost (sourceType: jobsite delivery, Store Out, return, posted
  # journal ...), per currency. Summed over ALL rows, so for each currency the kinds add up to that currency's total.
  type ProjectCostLedgerKindTotal {
    currencyCode: String!
    sourceType: String
    amount: String!
    entryCount: Int!
  }

  type ProjectCostLedger {
    entries: [ProjectCostLedgerEntry!]!
    totals: [ProjectCostLedgerTotal!]!
    byKind: [ProjectCostLedgerKindTotal!]!
    # more rows exist than are listed; the totals still count all of them
    truncated: Boolean!
  }

  input StageInput {
    name: String!
    sequence: Int
    plannedStartDate: String
    plannedEndDate: String
    notes: String
  }

  input UpdateStageInput {
    name: String
    status: String
    completionPct: Int
    plannedStartDate: String
    plannedEndDate: String
    actualStartDate: String
    actualEndDate: String
    notes: String
    assignedTo: ID
  }

  input MemberInput {
    employeeId: ID!
    role: String
    allocatedHours: Int
    startDate: String
    endDate: String
  }

  extend type Query {
    projectTeamMembers(projectId: ID!): [ProjectTeamMember!]!
    projectCompletionBlockers(id: ID!): ProjectCompletionBlockers!
    # The project's cost ledger as a list (the analytic account page). Needs the right to see the project.
    projectCostLedger(projectId: ID!): ProjectCostLedger!
  }

  extend type Query {
    rfqLines(projectId: ID!): [RFQLine!]!
  }

  type RFQPhaseFile {
    id: String!
    fileId: String!
    filename: String!
    mimeType: String!
    sizeBytes: Int!
    title: String
    description: String
    createdAt: String!
    downloadUrl: String
  }

  type RFQPhase {
    id: ID!
    projectId: ID!
    phaseType: String!
    serviceType: String!
    status: String!
    notes: String
    sequence: Int!
    fileCount: Int!
    files: [RFQPhaseFile!]!
  }

  extend type Query {
    rfqPhases(projectId: ID!): [RFQPhase!]!
  }

  # ── Lifecycle configuration (company-scoped) ──────────────────

  type LifecyclePhase {
    key:      String!
    label:    String!
    sequence: Int!
    optional: Boolean!
  }

  type LifecycleModuleGate {
    moduleKey:   String!
    minPhaseKey: String!
    label:       String
    sequence:    Int!
  }

  type LifecycleConfig {
    phases:               [LifecyclePhase!]!
    modules:              [LifecycleModuleGate!]!
    bidSimpleModeEnabled: Boolean!
    hideRiskRegister:     Boolean!
  }

  extend type Query {
    lifecycleConfig: LifecycleConfig!
  }

  extend type Mutation {
    updateLifecyclePhase(key: String!, label: String, sequence: Int, optional: Boolean): LifecyclePhase!
    updateLifecycleModule(moduleKey: String!, label: String, minPhaseKey: String): LifecycleModuleGate!
    updateBidSimpleMode(enabled: Boolean!): LifecycleConfig!
    updateHideRiskRegister(hidden: Boolean!): LifecycleConfig!
  }

  # ── Engineering Documents ─────────────────────────────────────

  type EngDocActivity {
    id:             ID!
    documentId:     ID!
    fromStatus:     String
    toStatus:       String!
    action:         String!
    actorName:      String
    responseCode:   String
    transmittalRef: String
    submittedTo:    String
    dueDate:        String
    notes:          String
    createdAt:      String!
  }

  type EngineeringDoc {
    id:              ID!
    projectId:       ID!
    refNumber:       String!
    discipline:      String!
    docType:         String!
    seqNo:           Int!
    title:           String!
    description:     String
    scale:           String
    paperSize:       String
    revision:        String
    status:          String!
    issueDate:       String
    notes:           String
    fileId:          ID
    docGroupId:      ID!
    isCurrent:       Boolean!
    uploadedByName:  String
    downloadUrl:     String
    filename:        String
    history:         [EngineeringDoc!]!
    activities:      [EngDocActivity!]!
    createdAt:       String!
    # Review metadata
    originatorName:  String
    checkerName:     String
    approverName:    String
    purposeOfIssue:  String
    commentCount:         Int!
    openCommentCount:     Int!
    clientCommentCount:     Int!
    openClientCommentCount: Int!
  }

  # ── Client Comment Register ───────────────────────────────────

  input EngClientCommentInput {
    description: String!
    clauseRef:   String
    category:    String
    raisedBy:    String
  }

  type EngClientComment {
    id:           ID!
    documentId:   ID!
    commentNo:    Int!
    description:  String!
    clauseRef:    String
    category:     String!
    status:       String!
    resolution:   String
    raisedBy:     String
    closedByName: String
    closedAt:     String
    createdAt:    String!
  }

  # ── Document Review Comments (Phase 1) ──────────────────────

  type DocComment {
    id:            ID!
    documentId:    ID!
    revision:      String!
    reviewerId:    ID!
    reviewerName:  String
    commentNumber: Int!
    locationRef:   String
    commentText:   String!
    category:      String!
    responseText:  String
    responseById:  ID
    responseName:  String
    responseDate:  String
    resolution:    String
    createdAt:     String!
  }

  # ── Document Distribution Matrix (Phase 1) ──────────────────

  type DocDistributionEntry {
    id:            ID!
    projectId:     ID!
    companyName:   String!
    contactName:   String
    contactEmail:  String
    discipline:    String
    docType:       String
    statusTrigger: String!
    copies:        Int!
    format:        String!
    autoTransmit:  Boolean!
    notes:         String
    createdAt:     String!
  }

  extend type Query {
    engineeringDocuments(projectId: ID!, discipline: String, docType: String, status: [String]): [EngineeringDoc!]!
    docComments(documentId: ID!): [DocComment!]!
    docDistributionMatrix(projectId: ID!): [DocDistributionEntry!]!
    engClientComments(documentId: ID!): [EngClientComment!]!
  }

  extend type Mutation {
    createEngineeringDoc(
      projectId:      ID!
      discipline:     String!
      docType:        String!
      title:          String!
      fileId:         ID
      revision:       String
      description:    String
      scale:          String
      paperSize:      String
      issueDate:      String
      notes:          String
      originatorName: String
      checkerName:    String
      approverName:   String
      purposeOfIssue: String
    ): EngineeringDoc!

    reviseEngineeringDoc(
      id:             ID!
      fileId:         ID
      revision:       String!
      notes:          String
      issueDate:      String
      originatorName: String
      checkerName:    String
      approverName:   String
      purposeOfIssue: String
    ): EngineeringDoc!

    updateEngineeringDocStatus(id: ID!, status: String!, purposeOfIssue: String, workflowNote: String): EngineeringDoc!

    performDocWorkflowAction(
      id:             ID!
      action:         String!
      submittedTo:    String
      dueDate:        String
      notes:          String
      transmittalRef: String
      issueType:      String
      responseCode:   String
      comments:       [EngClientCommentInput!]
    ): EngineeringDoc!

    addEngClientComment(documentId: ID!, description: String!, clauseRef: String, category: String, raisedBy: String): EngClientComment!
    updateEngClientComment(id: ID!, description: String, clauseRef: String, category: String, raisedBy: String): EngClientComment!
    closeEngClientComment(id: ID!, resolution: String!, closedByName: String): EngClientComment!
    reopenEngClientComment(id: ID!): EngClientComment!
    deleteEngClientComment(id: ID!): Boolean!

    updateEngineeringDocMeta(
      id:             ID!
      originatorName: String
      checkerName:    String
      approverName:   String
      purposeOfIssue: String
    ): EngineeringDoc!

    deleteEngineeringDoc(id: ID!): Boolean!

    # Review comments
    addDocComment(
      documentId:  ID!
      revision:    String!
      locationRef: String
      commentText: String!
      category:    String!
    ): DocComment!

    respondToComment(
      id:           ID!
      responseText: String!
      resolution:   String!
    ): DocComment!

    deleteDocComment(id: ID!): Boolean!

    # Distribution matrix
    upsertDistributionEntry(
      id:            ID
      projectId:     ID!
      companyName:   String!
      contactName:   String
      contactEmail:  String
      discipline:    String
      docType:       String
      statusTrigger: String!
      copies:        Int
      format:        String
      autoTransmit:  Boolean
      notes:         String
    ): DocDistributionEntry!

    deleteDistributionEntry(id: ID!): Boolean!
  }


  # ── Client Documents ──────────────────────────────────────────

  type ClientDocument {
    id:               ID!
    projectId:        ID!
    fileId:           ID
    category:         String!
    title:            String!
    documentNumber:   String
    revision:         String
    description:      String
    receivedFrom:     String
    transmissionDate: String
    status:           String!
    parentDocumentId: ID
    uploadedById:     ID
    uploadedByName:   String
    downloadUrl:      String
    previewUrl:       String
    filename:         String
    mimeType:         String
    sizeBytes:        Int
    revisions:        [ClientDocument!]!
    createdAt:        String!
  }

  extend type Query {
    clientDocuments(projectId: ID!, category: String): [ClientDocument!]!
  }

  # Every file uploaded for a project, from every tab that takes uploads (Attachments, Client
  # Documents, Preliminary Engineering, Bidding Stage, Meetings, Contracts, Handover, Execution).
  # 'tabs' names the project tabs to include (page tab keys: attachments, client_documents,
  # rfq_lines, bidding, meetings, contracts, handover, execution); omitted means just the
  # Attachments tab's own uploads. A tab's files are returned only to a caller who holds the
  # permission that tab's own queries require, and bid-pricing files are kept from technical
  # team members, so this never shows more than the tabs themselves.
  type ProjectFile {
    source:       String!
    tab:          String!
    fileId:       ID!
    filename:     String!
    mimeType:     String
    sizeBytes:    Float
    title:        String!
    detail:       String
    uploadedAt:   String
    attachmentId: ID
  }

  extend type Query {
    projectFiles(projectId: ID!, tabs: [String!]): [ProjectFile!]!
    # The files on one contract (several allowed), newest first. Needs View Contracts and the commercial-files rule.
    contractFiles(contractId: ID!): [ContractFile!]!
  }

  extend type Mutation {
    uploadClientDocument(
      projectId:        ID!
      fileId:           ID!
      category:         String!
      title:            String!
      documentNumber:   String
      revision:         String
      description:      String
      receivedFrom:     String
      transmissionDate: String
    ): ClientDocument!

    uploadClientDocumentRevision(
      parentDocumentId: ID!
      fileId:           ID!
      revision:         String!
      description:      String
    ): ClientDocument!

    updateClientDocument(
      id:               ID!
      title:            String
      category:         String
      documentNumber:   String
      revision:         String
      description:      String
      receivedFrom:     String
      transmissionDate: String
    ): ClientDocument!

    updateClientDocumentStatus(id: ID!, status: String!): ClientDocument!
    deleteClientDocument(id: ID!): Boolean!
  }

  extend type Mutation {
    createProject(input: ProjectCreateInput!): Project!
    createRFQ(input: ProjectCreateInput!): Project!
    updateProject(id: ID!, input: ProjectUpdateInput!): Project!
    # A project's budget in a currency other than its primary one -- the
    # rare multi-currency case (D2). The primary budget/currency is still
    # set via ProjectCreateInput/ProjectUpdateInput's budgetAmount/
    # budgetCurrency, same as before.
    addProjectBudget(projectId: ID!, currencyCode: String!, amount: Float!): JSON!
    removeProjectBudget(id: ID!): Boolean!
    startProject(id: ID!): Project!
    submitToTeam(
      id: ID!
      siteVisitDate: String
      siteVisitTime: String
      questionDate: String
      questionTime: String
    ): Project!
    holdProject(id: ID!, reason: String!): Project!
    resumeProject(id: ID!): Project!
    submitProject(id: ID!): Project!
    approveProject(id: ID!): Project!
    # plannedStartDate / plannedEndDate: optional, set at the award step (playbook #188). Left out = unchanged.
    approveRFQ(id: ID!, notes: String, plannedStartDate: String, plannedEndDate: String): Project!
    # The Bid pricing panel of the Bidding tab: Bid Price, Internal Cost Estimate and withholding tax.
    # A field left out of the input is unchanged; an explicit null clears it.
    setProjectBidPricing(projectId: ID!, input: ProjectBidPricingInput!): Project!
    # The planned start / end dates (Overview). A date left out is unchanged; an explicit null clears it.
    setProjectPlannedDates(projectId: ID!, plannedStartDate: String, plannedEndDate: String): Project!
    rejectRFQ(id: ID!, reason: String!): Project!
    rejectBackProject(id: ID!, reason: String!): Project!
    completeProject(id: ID!): Project!
    upsertRFQLines(projectId: ID!, lines: [RFQLineInput!]!): [RFQLine!]!
    updateRFQPhase(id: ID!, status: String, notes: String): RFQPhase!
    cancelProject(id: ID!, reason: String!): Project!
    cancelProjectAfterApproval(id: ID!, reason: String!): Project!
    adminSetProjectStatus(id: ID!, status: String!): Project!
    adminSetPhase(id: ID!, phase: String!): Project!
    advancePhase(id: ID!, targetPhase: String!): Project!
    createMaterialIssue(projectId: ID, poId: ID, issueDate: String!, notes: String, issuedToEmployeeId: ID, issuedToName: String, department: String): MaterialIssue!
    addMaterialIssueLine(issueId: ID!, productId: ID!, poLineId: ID, qtyIssued: Float!, unitCost: Float!, fromLocationId: ID, isReturnable: Boolean, expectedReturnDate: String, serialNote: String): MaterialIssueLine!
    createEquipmentReturn(input: EquipmentReturnInput!): EquipmentReturn!
    # Sends stock out of one location into transit; the other end receives it (full or short) or it is cancelled while in transit.
    createStoreTransfer(input: StoreTransferInput!): StoreTransfer!
    receiveStoreTransfer(id: ID!, input: ReceiveStoreTransferInput!): StoreTransfer!
    cancelStoreTransfer(id: ID!): StoreTransfer!
    deleteMaterialIssueLine(id: ID!, issueId: ID!): Boolean!
    issueMaterialIssue(id: ID!): MaterialIssue!
    cancelMaterialIssue(id: ID!): MaterialIssue!
    createMaterialReturn(input: MaterialReturnInput!): MaterialReturn!
    createProjectStage(projectId: ID!, input: StageInput!): ProjectStage!
    updateProjectStage(projectId: ID!, stageId: ID!, input: UpdateStageInput!): ProjectStage!
    addProjectMember(projectId: ID!, input: MemberInput!): ProjectMember!
    removeProjectMember(projectId: ID!, memberId: ID!): Boolean!
    addProjectTeamMember(projectId: ID!, employeeId: ID!, role: String!): ProjectTeamMember!
    removeProjectTeamMember(projectId: ID!, memberId: ID!): Boolean!
    createProjectContract(projectId: ID!, input: ProjectContractInput!): ProjectContract!
    updateProjectContract(id: ID!, input: ProjectContractInput!): ProjectContract!
    reviseContract(id: ID!, contractValue: Float!, retentionPct: Float, endDate: String, changeSummary: String!, effectiveDate: String): ProjectContract!
    createProjectInvoice(contractId: ID!, input: ProjectInvoiceInput!): ProjectInvoice!
    updateProjectInvoice(id: ID!, invoiceDate: String, dueDate: String, currencyCode: String, lines: [InvoiceLineEditInput!], clientContractNo: String, billToAddress: String, deliverToAddress: String, deliveryDate: String, periodOfPerformance: String, retentionPct: Float): ProjectInvoice!
    voidProjectInvoice(id: ID!, reason: String): ProjectInvoice!
    createRetentionInvoices(contractId: ID!): [ProjectInvoice!]!
  }

  input InvoiceLineEditInput {
    id: ID
    description: String
    qty: Float
    # Left out: the stored unit stays. Empty or null: the unit is cleared.
    uom: String
    unitCost: Float
  }

  type RetentionAmount {
    currencyCode: String!
    amount: Float!
    invoiceCount: Int!
  }

  type RetentionInvoiceRef {
    id: ID!
    invoiceNumber: String!
    status: String!
    currencyCode: String!
    amount: Float!
  }

  type ContractRetention {
    contractId: ID!
    dueDays: Int
    projectClosedOn: String
    dueDate: String
    isDue: Boolean!
    held: [RetentionAmount!]!
    billed: [RetentionInvoiceRef!]!
  }

  input ProjectContractInput {
    contractName: String!
    clientName: String!
    contractValue: Float!
    currencyCode: String
    defaultBillingMethod: String
    defaultMarginPct: Float
    retentionPct: Float
    retentionDueDays: Int
    status: String
  }

  input ProjectInvoiceInput {
    billingMethod: String!
    displayMode: String
    dueDate: String!
    notes: String
    discountPct: Float
    discountAmount: Float
    whtApplies: Boolean
    whtScenario: String
    whtRate: Float
    # The retention held back on this invoice, as a fraction (0.1 = 10%); left out means none (playbook #195).
    retentionPct: Float
    clientContractNo: String
    billToAddress: String
    deliverToAddress: String
    deliveryDate: String
    periodOfPerformance: String
    lines: [ProjectInvoiceLineInput!]!
  }

  input ProjectInvoiceLineInput {
    description: String!
    sourceType: String!
    qty: Float!
    # Unit of measure; left out means none (the web always sends one, Ea by default).
    uom: String
    unitCost: Float!
    marginPct: Float
    taxPct: Float
    sourceId: ID
  }

  # ── Phase 4: Equipment Rental ────────────────────────────────

  extend type EquipmentAsset {
    description: String
    serial_number: String
    purchase_date: String
    purchase_price: Float
    current_value: Float
    total_hours: Float
    total_mileage: Float
    maintenance_due_hours: Float
    last_maintenance_date: String
    maintenance_status: String
    condition_rating: Int
    usageLogs: [UsageLog!]
    maintenanceSchedules: [MaintenanceSchedule!]
    conditionReports: [ConditionReport!]
  }

  type UsageLog {
    id: ID!
    asset_id: ID!
    usage_date: String!
    hours_used: Float!
    mileage_km: Float
    operator_name: String!
    notes: String
    created_by_email: String
    created_at: String!
  }

  type MaintenanceSchedule {
    id: ID!
    asset_id: ID!
    asset_name: String
    maintenance_type: String!
    scheduled_date: String!
    description: String
    status: String!
    estimated_cost: Float
    assigned_to: String
  }

  type MaintenanceRecord {
    id: ID!
    asset_id: ID!
    maintenance_type: String!
    performed_date: String!
    description: String!
    cost: Float!
    performed_by: String!
    next_due_date: String
    notes: String
  }

  type ConditionReport {
    id: ID!
    asset_id: ID!
    report_date: String!
    rating: Int!
    checklist: JSON
    notes: String
    gps_lat: Float
    gps_lng: Float
    created_by_email: String
    created_at: String!
  }

  extend type RentalContract {
    asset_id: ID
    asset_name: String
    project_id: ID
    project_name: String
    client_name: String
    client_contact: String
    end_date: String
    deposit_amount: Float
    currency_code: String
    notes: String
    depreciation_method: String
    depreciation_per_day: Float
    useful_life_days: Int
    salvage_value: Float
    usageLogs: [UsageLog!]
    invoices: [RentalInvoice!]
  }

  type RentalInvoice {
    id: ID!
    invoice_number: String!
    contract_id: ID!
    billing_period_start: String!
    billing_period_end: String!
    days_billed: Float!
    rate_amount: Float!
    total_amount: Float!
    currency_code: String!
    whtApplies: Boolean!
    whtScenario: String
    whtRate: Float!
    whtAmount: Float!
    status: String!
    invoice_date: String!
    due_date: String!
    paid_at: String
  }

  input EquipmentAssetInput {
    asset_number: String
    name: String!
    description: String
    category: String
    serial_number: String
    purchase_date: String
    purchase_price: Float
    daily_rate: Float!
    currency_code: String
    maintenance_due_hours: Float
    status: String
  }

  input UsageLogInput {
    asset_id: ID!
    usage_date: String!
    hours_used: Float!
    mileage_km: Float
    operator_name: String!
    notes: String
  }

  input MaintenanceScheduleInput {
    asset_id: ID!
    maintenance_type: String!
    scheduled_date: String!
    description: String
    estimated_cost: Float
    assigned_to: String
  }

  input MaintenanceRecordInput {
    asset_id: ID!
    maintenance_type: String!
    performed_date: String!
    description: String!
    cost: Float!
    performed_by: String!
    next_due_date: String
    notes: String
  }

  input ConditionReportInput {
    asset_id: ID!
    report_date: String!
    rating: Int!
    checklist: JSON
    notes: String
    gps_lat: Float
    gps_lng: Float
  }

  input RentalContractInput {
    asset_id: ID!
    project_id: ID
    client_name: String!
    client_contact: String
    rental_type: String!
    billing_cycle: String!
    rate_amount: Float!
    currency_code: String
    start_date: String!
    end_date: String
    deposit_amount: Float
    notes: String
    depreciation_method: String
    depreciation_per_day: Float
    useful_life_days: Int
    salvage_value: Float
  }

  extend type Query {
    equipmentAsset(id: ID!): EquipmentAsset
    maintenanceSchedules(assetId: ID, status: String, fromDate: String, toDate: String): [MaintenanceSchedule!]!
    maintenanceRecords(assetId: ID): [MaintenanceRecord!]!
    rentalContract(id: ID!): RentalContract
    rentalInvoices(contractId: ID, status: String): [RentalInvoice!]!
    overdueMaintenanceCount: Int!
  }

  extend type Mutation {
    createEquipmentAsset(input: EquipmentAssetInput!): EquipmentAsset!
    updateEquipmentAsset(id: ID!, input: EquipmentAssetInput!): EquipmentAsset!
    logUsage(input: UsageLogInput!): UsageLog!
    scheduleMaintenanceItem(input: MaintenanceScheduleInput!): MaintenanceSchedule!
    recordMaintenance(input: MaintenanceRecordInput!): MaintenanceRecord!
    submitConditionReport(input: ConditionReportInput!): ConditionReport!
    createRentalContract(input: RentalContractInput!): RentalContract!
    updateRentalContract(id: ID!, input: RentalContractInput!): RentalContract!
    activateRentalContract(id: ID!): RentalContract!
    closeRentalContract(id: ID!, notes: String): RentalContract!
    generateRentalInvoice(contractId: ID!, periodStart: String!, periodEnd: String!, whtApplies: Boolean, whtScenario: String, whtRate: Float): RentalInvoice!
  }

  # ─── Phase 5: Reporting ───────────────────────────────────────────────────

  type RevenueTrendPoint { period: String! value: Float! }
  type EntityBreakdown { companyId: String! companyName: String! revenueThisMonth: Float! costThisMonth: Float! netThisMonth: Float! headcount: Int! }
  type RevenueByEntity { month: String! yakam: Float! factory: Float! watanyia: Float! }
  type ProjectScatter { id: ID! name: String! budget: Float! marginPct: Float! actualCost: Float! status: String! client_name: String }

  type ExecutiveDashboardData {
    currencyCode: String!
    availableCurrencies: [String!]!
    totalRevenue: Float!
    totalCosts: Float!
    netProfit: Float!
    activeProjects: Int!
    totalProjectBudget: Float!
    totalHeadcount: Int!
    openPOsValue: Float!
    revenueTrend: [RevenueTrendPoint!]!
    costsTrend: [RevenueTrendPoint!]!
    profitTrend: [RevenueTrendPoint!]!
    entityBreakdown: [EntityBreakdown!]!
    revenueByEntityMonthly: [RevenueByEntity!]!
    projectProfitabilityScatter: [ProjectScatter!]!
  }

  type ConsolidatedRow {
    accountType: String!
    accountCode: String!
    accountName: String!
    currency_code: String
    companies: JSON!
    consolidated: Float!
    eliminated: Float!
  }

  type CompanyRef { id: ID! name: String! requires_jobsite_delivery: Boolean is_central_warehouse: Boolean }

  type ConsolidatedPLResult {
    rows: [ConsolidatedRow!]!
    companies: [CompanyRef!]!
    currency: String!
    availableCurrencies: [String!]!
    totalRevenue: Float!
    totalExpenses: Float!
    netProfit: Float!
  }

  type ConsolidatedBSResult {
    rows: [ConsolidatedRow!]!
    companies: [CompanyRef!]!
    currency: String!
    availableCurrencies: [String!]!
    totalAssets: Float!
    totalLiabilities: Float!
    totalEquity: Float!
    isBalanced: Boolean!
  }

  type ConsolidatedTBResult {
    rows: [ConsolidatedRow!]!
    companies: [CompanyRef!]!
    currency: String!
    availableCurrencies: [String!]!
    totalDebits: Float!
    totalCredits: Float!
    isBalanced: Boolean!
  }

  type CostBreakdownItem { key: String! label: String! amount: Float! }

  type ProjectProfitRow {
    id: ID!
    code: String!
    name: String!
    projectType: String
    currencyCode: String
    companyName: String!
    budget: Float!
    actualCost: Float!
    revenue: Float!
    margin: Float!
    marginPct: Float!
    status: String!
    costBreakdown: [CostBreakdownItem!]!
  }

  type PayrollCostRow { companyName: String! costCenter: String period: String! headcount: Int! totalGross: Float! totalNet: Float! totalIQD: Float! }
  type ByCurrency { currency: String! amount: Float! fxRate: Float! iqdEquivalent: Float! }
  type MonthlyEntityTrend { month: String! yakam: Float factory: Float watanyia: Float }
  type PayrollCostReport {
    rows: [PayrollCostRow!]!
    totalHeadcount: Int!
    totalGross: Float!
    totalNet: Float!
    totalEmployerCost: Float!
    avgCostPerEmployee: Float!
    byCurrency: [ByCurrency!]!
    monthlyTrend: [MonthlyEntityTrend!]!
  }

  type AttendanceRow { employeeName: String! employeeNumber: String! department: String period: String totalPresent: Int! totalAbsent: Int! totalLeave: Int! totalOvertime: Float! attendancePct: Float! }
  type AttendanceSummary { rows: [AttendanceRow!]! totalEmployees: Int! avgAttendancePct: Float! }

  type InventoryValRow { productName: String! sku: String locationName: String! locationType: String! qtyOnHand: Float! avgCost: Float! totalValue: Float! currency: String! }
  type LocationValue { locationName: String! locationType: String! totalValue: Float! }
  type InventoryValuation { rows: [InventoryValRow!]! totalValue: Float! totalProducts: Int! totalLocations: Int! lowStockItems: Int! byLocation: [LocationValue!]! }

  type WHTRow { vendorName: String! taxId: String whtType: String! rate: Float! paymentAmount: Float! whtAmount: Float! period: String! }
  type WHTReport { rows: [WHTRow!]! totalWHT: Float! vendorCount: Int! totalPaymentsSubjectToWHT: Float! currencyCode: String! availableCurrencies: [String!]! }

  type FXExposureRow { currency: String! openAR: Float! openAP: Float! netExposure: Float! fxRate: Float! iqdEquivalent: Float! }
  type FXExposureReport { rows: [FXExposureRow!]! totalIQDExposure: Float! }

  type PayrollTaxRow { employeeName: String! employeeNumber: String! period: String! grossPay: Float! taxableIncome: Float! incomeTaxWithheld: Float! socialSecurity: Float! netPay: Float! }
  type PayrollTaxReport { rows: [PayrollTaxRow!]! currencyCode: String! availableCurrencies: [String!]! }

  # ─── Phase 5: Inter-company ───────────────────────────────────────────────

  type IntercoTransactionItem {
    id: ID!
    reference: String!
    transactionType: String!
    fromCompanyName: String!
    toCompanyName: String!
    amount: Float!
    currencyCode: String!
    status: String!
    createdAt: String!
  }

  type IntercoTransactionPage { items: [IntercoTransactionItem!]! total: Int! page: Int! limit: Int! }

  type IntercoTransactionDetail {
    id: ID!
    reference: String!
    transactionType: String!
    fromCompanyId: String!
    fromCompanyName: String!
    toCompanyId: String!
    toCompanyName: String!
    amount: Float!
    currencyCode: String!
    description: String
    fromAccountId: String
    fromAccountName: String
    toAccountId: String
    toAccountName: String
    status: String!
    postedAt: String
    postedBy: String
    fromJournalId: ID
    toJournalId: ID
    createdAt: String!
    fromCompanyApprovedBy: String
    fromCompanyApprovedAt: String
    toCompanyApprovedBy: String
    toCompanyApprovedAt: String
  }

  type IntercoTransactionCreated { id: ID! reference: String! status: String! }

  type IntercoStockTransferItem {
    id: ID!
    transferNumber: String!
    fromCompanyName: String!
    toCompanyName: String!
    totalValue: Float!
    # The currency totalValue (and every line's own values) is actually
    # denominated in — the from-company's own currency, since transfers are
    # always priced at ITS AVCO. Read this instead of assuming a fixed
    # currency: every company happens to be IQD today, but nothing else here
    # guarantees that stays true.
    currencyCode: String!
    pricingMethod: String!
    status: String!
    transferDate: String!
    # The linked bill (interco_transactions row) this transfer's value should
    # be charged through, if one exists — auto-created alongside the transfer
    # for Store-Out-triggered cross-company draws (see issueMaterialIssue).
    # Still pending/unposted until Finance reviews it via the normal Interco
    # Transactions approval flow; this never posts a journal entry itself.
    intercoTransactionId: ID
    intercoTransactionReference: String
    intercoTransactionStatus: String
  }

  type IntercoStockTransferPage { items: [IntercoStockTransferItem!]! total: Int! page: Int! limit: Int! }

  type IntercoTransferLine {
    id: ID!
    productName: String!
    sku: String
    qty: Float!
    avcoAtTransfer: Float!
    transferPrice: Float!
    markupPct: Float!
    totalValue: Float!
    currencyCode: String!
  }

  type IntercoStockTransferDetail {
    id: ID!
    transferNumber: String!
    fromCompanyId: String!
    fromCompanyName: String!
    toCompanyId: String!
    toCompanyName: String!
    pricingMethod: String!
    status: String!
    transferDate: String!
    fromStockMoveId: ID
    toStockMoveId: ID
    fromJournalId: ID
    toJournalId: ID
    # See IntercoStockTransferItem's own comment on this same field.
    intercoTransactionId: ID
    intercoTransactionReference: String
    intercoTransactionStatus: String
    lines: [IntercoTransferLine!]!
    currencyCode: String!
  }

  type IntercoPricingSettings {
    companyId: ID!
    companyName: String!
    method: String!
    costPlusMarkupPct: Float
    updatedAt: String
    updatedByEmail: String
  }

  type IntercoPricingHistory {
    previousMethod: String!
    newMethod: String!
    changedBy: String!
    changedAt: String!
    notes: String
  }

  input IntercoTransactionInput {
    fromCompanyId: ID!
    toCompanyId: ID!
    transactionType: String!
    amount: Float!
    currencyCode: String!
    description: String
    reference: String
    fromAccountId: ID
    toAccountId: ID
  }

  input IntercoPricingInput {
    method: String!
    costPlusMarkupPct: Float
    notes: String
  }

  # ─── Phase 5: Admin ────────────────────────────────────────────────────────

  type UserRole { id: ID! companyId: ID companyName: String module: String role: String! isActive: Boolean! }
  type UserItem { id: ID! email: String! isActive: Boolean! mfaEnabled: Boolean! lastLogin: String activeSessions: Int! companies: [String!]! roles: [UserRole!]! }
  type UserPage { items: [UserItem!]! total: Int! page: Int! limit: Int! }
  type UserDetail { id: ID! email: String! isActive: Boolean! mfaEnabled: Boolean! lastLogin: String failedLoginAttempts: Int! lockedUntil: String createdAt: String! roles: [UserRole!]! }
  type UserSession { id: ID! deviceName: String platform: String ipAddress: String! createdAt: String! expiresAt: String lastActive: String isCurrent: Boolean! }

  type OutboxMonitorStatus {
    status: String!
    pendingCount: Int!
    failedCount: Int!
    processingCount: Int!
    stuckCount: Int!
    deliveredToday: Int!
  }

  type EventConfig {
    eventType: String!
    service: String!
    maxAttempts: Int!
    initialRetryDelaySeconds: Int!
    backoffMultiplier: Float!
    maxRetryDelaySeconds: Int!
    dlqPriority: String!
    alertOnDlq: Boolean!
  }

  type ServiceChecks {
    database: String!
    redis: String!
    outbox: String!
  }

  type ServiceHealth {
    service: String!
    status: String!
    latencyMs: Int
    checks: ServiceChecks!
    uptime: Float
    lastChecked: String!
  }

  type AuditEntry {
    id: ID!
    createdAt: String!
    userEmail: String!
    companyName: String
    action: String!
    tableName: String
    recordId: String
    ipAddress: String
    oldValues: JSON
    newValues: JSON
  }

  type AuditLogPage { items: [AuditEntry!]! total: Int! page: Int! limit: Int! }

  input RoleInput { companyId: ID! module: String! role: String! isActive: Boolean }
  input UpdateRoleInput { role: String module: String isActive: Boolean }
  input EventConfigInput { maxAttempts: Int initialRetryDelaySeconds: Int backoffMultiplier: Float maxRetryDelaySeconds: Int dlqPriority: String alertOnDlq: Boolean }

  # ─── Phase 5: Settings ────────────────────────────────────────────────────

  type MyProfile { id: ID! email: String! mfaEnabled: Boolean! lastLogin: String createdAt: String! }
  type MyPreferences { themePreference: String dateFormat: String numberFormat: String notificationPreferences: JSON }
  type MySession { id: ID! deviceName: String platform: String ipAddress: String! createdAt: String! lastActive: String isCurrent: Boolean! }
  type MFASetup { secret: String! otpauthUrl: String! }

  input PreferencesInput { themePreference: String dateFormat: String numberFormat: String notificationPreferences: JSON }

  extend type Query {
    executiveDashboard(currencyCode: String): ExecutiveDashboardData!
    consolidatedPL(fromDate: String!, toDate: String!, showEliminations: Boolean, currencyCode: String): ConsolidatedPLResult!
    consolidatedBS(asOfDate: String!, showEliminations: Boolean, currencyCode: String): ConsolidatedBSResult!
    projectProfitabilityReport(companyId: ID, status: [String], projectType: String, fromDate: String, toDate: String): [ProjectProfitRow!]!
    payrollCostReport(fromDate: String!, toDate: String!, companyId: ID, departmentId: ID): PayrollCostReport!
    attendanceSummaryReport(fromDate: String!, toDate: String!, companyId: ID): AttendanceSummary!
    inventoryValuationReport(asOfDate: String!, companyId: ID, locationId: ID): InventoryValuation!
    whtReport(fromDate: String!, toDate: String!, companyId: ID, currencyCode: String): WHTReport!
    fxExposureReport(asOfDate: String!, companyId: ID): FXExposureReport!
    payrollTaxReport(fromDate: String!, toDate: String!, companyId: ID, currencyCode: String): PayrollTaxReport!

    intercoTransaction(id: ID!): IntercoTransactionDetail
    intercoPricingConfigHistory(companyId: ID!): [IntercoPricingHistory!]!

    users(search: String, isActive: Boolean, companyId: ID, page: Int, limit: Int): UserPage!
    user(id: ID!): UserDetail
    userSessions(userId: ID!): [UserSession!]!
    systemHealth: [ServiceHealth!]!
    auditLog(userId: ID, companyId: ID, tableName: String, action: String, recordId: ID, fromDate: String, toDate: String, page: Int, limit: Int): AuditLogPage!

    myProfile: MyProfile!
    myPreferences: MyPreferences!
    mySessions: [MySession!]!

    dashboardKPIs(companyId: ID!, currencyCode: String): DashboardKPIs!
    recentPurchaseOrders(companyId: ID!, limit: Int): [DashboardPO!]!
    activityFeed(companyId: ID!, limit: Int): [ActivityEvent!]!
    myActivityFeed(companyId: ID!, limit: Int): [ActivityEvent!]!
    myProjects(companyId: ID!): [MyProjectSummary!]!
    spendByCategory(companyId: ID!, currencyCode: String): [SpendCategory!]!
    revenueVsTarget(companyId: ID!, currencyCode: String): [RevenueMonth!]!
  }

  type DashboardKPIs {
    revenue: Float!
    openPOs: Int!
    activeProjects: Int!
    headcount: Int!
    revenueDelta: Float!
    openPOsDelta: Int!
  }

  type DashboardPO {
    id: ID!
    number: String!
    vendor: String!
    amount: Float!
    currency: String!
    status: String!
    date: String!
  }

  type ActivityEvent {
    id: ID!
    action: String!
    entity: String!
    user: String!
    timestamp: String!
  }

  type SpendCategory {
    category: String!
    amount: Float!
  }

  type RevenueMonth {
    month: String!
    revenue: Float!
  }

  type MyProjectSummary {
    id: ID!
    code: String!
    name: String!
    status: String!
    projectType: String!
  }

  input IntercoStockTransferLineInput {
    product_id: ID!
    from_location_id: ID!
    to_location_id: ID!
    qty: Float!
    unit_cost: Float
  }

  input IntercoStockTransferInput {
    # Defaults to the caller's own company when omitted. A different value
    # is only accepted for system_admin or the group's central-warehouse
    # company — see createIntercoStockTransfer's own comment.
    from_company_id: ID
    to_company_id: ID!
    transfer_date: String!
    notes: String
    lines: [IntercoStockTransferLineInput!]!
  }

  extend type Mutation {
    createIntercoStockTransfer(input: IntercoStockTransferInput!): IntercoStockTransferDetail!
    createIntercoTransaction(input: IntercoTransactionInput!): IntercoTransactionCreated!
    postIntercoTransaction(id: ID!): IntercoTransactionDetail!
    setIntercoTransactionAccount(id: ID!, accountId: ID!): IntercoTransactionDetail!
    approveIntercoCompany(id: ID!): IntercoTransactionDetail!
    cancelIntercoTransaction(id: ID!): IntercoTransactionDetail!
    updateIntercoPricing(companyId: ID!, input: IntercoPricingInput!): IntercoPricingSettings!

    addUserRole(userId: ID!, input: RoleInput!): UserRole!
    updateUserRole(roleId: ID!, input: UpdateRoleInput!): UserRole!
    removeUserRole(roleId: ID!): Boolean!
    deactivateUser(userId: ID!): UserDetail!
    unlockUser(userId: ID!): UserDetail!
    resetUserMFA(userId: ID!): Boolean!
    revokeUserSession(sessionId: ID!): Boolean!
    revokeAllUserSessions(userId: ID!): Boolean!
    adminSetUserPassword(userId: ID!, newPassword: String!): Boolean!
    updateOutboxEventConfig(eventType: String!, input: EventConfigInput!): EventConfig!

    updatePassword(currentPassword: String!, newPassword: String!): Boolean!
    updatePreferences(input: PreferencesInput!): MyPreferences!
    enableMFA: MFASetup!
    confirmMFA(totpCode: String!): Boolean!
    disableMFA(password: String!): Boolean!
    revokeMySession(sessionId: ID!): Boolean!
    revokeAllMySessions: Boolean!
  }

  # ─── Fix 2B: Admin Management ─────────────────────────────────────────────

  type InvitationCompany {
    companyId: ID!
    companyName: String!
    role: String!
    module: String!
  }

  type UserInvitation {
    id: ID!
    email: String!
    invitedByEmail: String
    companies: [InvitationCompany!]!
    status: String!
    expiresAt: String!
    acceptedAt: String
    createdAt: String!
  }

  type CompanyConfiguration {
    companyId: ID!
    fiscalYearStartMonth: Int!
    fiscalYearStartDay: Int!
    defaultCurrency: String!
    defaultPaymentTermsDays: Int!
    defaultPOCurrency: String!
    incomeTaxEnabled: Boolean!
    socialSecurityRate: Float!
    employerSocialSecurityRate: Float!
    defaultWHTRate: Float!
    companyEmailFrom: String
    companyEmailSignature: String
    setupCompleted: Boolean!
    advanceControlParentAccountId: ID
  }

  type CompanyDetail {
    id: ID!
    name: String!
    legalName: String
    countryCode: String
    city: String
    address: String
    phone: String
    email: String
    website: String
    registrationNumber: String
    vatNumber: String
    currencyCode: String!
    bankName: String
    bankAccount: String
    bankIban: String
    bankSwift: String
    intercoTransferPricingMethod: String
    isActive: Boolean!
    setupCompleted: Boolean!
    stampImage: String
    letterheadImage: String
    pvTemplateImage: String
    journalTemplateImage: String
    configuration: CompanyConfiguration
    userCount: Int
    createdAt: String!
  }

  type CompanyUserRole {
    id: ID!
    role: String!
    module: String
    isActive: Boolean!
  }

  type CompanyUser {
    id: ID!
    email: String!
    isActive: Boolean!
    lastLoginAt: String
    roles: [CompanyUserRole!]!
  }

  input CreateUserInput {
    email: String!
    password: String
    send_invitation: Boolean
    company_id: ID
    role: String
    module: String
  }

  input InviteUserCompanyInput {
    companyId: ID!
    role: String!
    module: String
  }

  input InviteUserInput {
    email: String!
    companies: [InviteUserCompanyInput!]!
  }

  input CreateCompanyInput {
    name: String!
    legal_name: String!
    country_code: String
    city: String
    address: String
    phone: String
    email: String
    website: String
    registration_number: String
    vat_number: String
    functional_currency: String
    bank_name: String
    bank_account: String
    bank_iban: String
    bank_swift: String
    interco_transfer_pricing_method: String
  }

  input UpdateCompanyInput {
    name: String
    legal_name: String
    country_code: String
    city: String
    address: String
    phone: String
    email: String
    website: String
    registration_number: String
    vat_number: String
    bank_name: String
    bank_account: String
    bank_iban: String
    bank_swift: String
    interco_transfer_pricing_method: String
    interco_cost_plus_markup_pct: Float
    is_active: Boolean
    stamp_image: String
    letterhead_image: String
    pv_template_image: String
    journal_template_image: String
  }

  input CompanyConfigInput {
    fiscal_year_start_month: Int
    fiscal_year_start_day: Int
    default_currency: String
    default_payment_terms_days: Int
    default_po_currency: String
    income_tax_enabled: Boolean
    social_security_rate: Float
    employer_social_security_rate: Float
    default_wht_rate: Float
    company_email_from: String
    company_email_signature: String
    advance_control_parent_account_id: ID
  }

  input AssignRoleInput {
    user_id: ID!
    company_id: ID!
    role: String!
    module: String
  }

  extend type Query {
    companies: [CompanyDetail!]!
    company(id: ID!): CompanyDetail
    companyUsers(companyId: ID!): [CompanyUser!]!
    userInvitations(companyId: ID, status: String): [UserInvitation!]!
    roleAssignments(userId: ID, companyId: ID): [UserRole!]!
  }

  extend type Mutation {
    createUser(input: CreateUserInput!): UserDetail!
    inviteUser(input: InviteUserInput!): UserInvitation!
    activateUser(userId: ID!): UserDetail!
    createCompany(input: CreateCompanyInput!): CompanyDetail!
    updateCompany(id: ID!, input: UpdateCompanyInput!): CompanyDetail!
    updateCompanyConfiguration(companyId: ID!, input: CompanyConfigInput!): CompanyConfiguration!
    assignRole(input: AssignRoleInput!): UserRole!
    toggleRole(roleId: ID!, isActive: Boolean!): UserRole!
    deleteRole(roleId: ID!): Boolean!
  }

  # ── Company branches ────────────────────────────────────────────────────────
  type CompanyBranch {
    id: ID!
    companyId: ID!
    name: String!
    address: String
    city: String
    countryCode: String!
    phone: String
    isActive: Boolean!
    createdAt: String!
    defaultProcurementUserId: ID
    defaultProcurementUserEmail: String
    # G1 Phase 3 Milestone A screen 2 — added by migration 258 (nullable,
    # not backfilled per-branch — set via the Settings screen Phase 4/
    # Milestone B adds), the requisition creation form's cost-center
    # default for this branch.
    defaultCostCenterId: ID
  }

  input CompanyBranchInput {
    name: String!
    address: String
    city: String
    countryCode: String
    phone: String
    isActive: Boolean
    defaultProcurementUserId: ID
  }

  # ── Bank accounts ───────────────────────────────────────────────────────────
  type BankAccount {
    id: ID!
    accountName: String!
    bankName: String!
    beneficiaryName: String
    accountNumber: String
    iban: String
    swift: String
    branchCode: String
    bankAddress: String
    intermediaryBankName: String
    intermediarySwift: String
    intermediaryCountry: String
    currencyCode: String!
    isActive: Boolean!
    createdAt: String!
  }

  input BankAccountInput {
    accountName: String!
    bankName: String!
    beneficiaryName: String
    accountNumber: String
    iban: String
    swift: String
    branchCode: String
    bankAddress: String
    intermediaryBankName: String
    intermediarySwift: String
    intermediaryCountry: String
    currencyCode: String
    isActive: Boolean
  }

  extend type Query {
    companyBranches(companyId: ID!): [CompanyBranch!]!
    bankAccounts: [BankAccount!]!
  }

  extend type Mutation {
    createCompanyBranch(companyId: ID!, input: CompanyBranchInput!): CompanyBranch!
    updateCompanyBranch(id: ID!, input: CompanyBranchInput!): CompanyBranch!
    deleteCompanyBranch(id: ID!): Boolean!
    createBankAccount(input: BankAccountInput!): BankAccount!
    updateBankAccount(id: ID!, input: BankAccountInput!): BankAccount!
    deleteBankAccount(id: ID!): Boolean!
    setInvoiceBankAccount(invoiceId: ID!, bankAccountId: ID): Boolean!
    setInvoicePaymentType(invoiceId: ID!, paymentType: String!): Boolean!
    # Needs projects.invoices.edit. fileId is a file the caller just uploaded; a new one replaces the old.
    setInvoicePrintAttachment(invoiceId: ID!, fileId: ID!): ProjectInvoicePrintAttachment!
    # Add a file to a contract (Manage Contracts; only while the contract is draft or active). The title defaults to the file name.
    attachContractFile(contractId: ID!, fileId: ID!, title: String): ContractFile!
    removeContractFile(id: ID!): Boolean!
    removeInvoicePrintAttachment(invoiceId: ID!): Boolean!
  }

  # ─── Permission System ────────────────────────────────────────────────────────

  type UserPermEntry {
    key: String!
    label: String!
    module: String!
    submodule: String!
    accessLevel: String!
  }

  type UserPermissionsResult {
    userId: ID!
    companyId: ID!
    isAdmin: Boolean!
    permissions: [UserPermEntry!]!
  }

  type RoleTemplatePermEntry {
    key: String!
    accessLevel: String!
  }

  type RoleTemplate {
    id: ID!
    name: String!
    description: String
    isSystem: Boolean!
    createdAt: String!
    permissions: [RoleTemplatePermEntry!]!
  }

  input SaveUserPermissionsInput {
    userId: ID!
    companyId: ID!
    permissions: JSON!
  }

  input RoleTemplateInput {
    name: String!
    description: String
    permissions: JSON!
  }

  extend type Query {
    userPermissions(userId: ID!, companyId: ID!): UserPermissionsResult!
    userCompanies(userId: ID!): [CompanyRef!]!
    # Every company the CALLING user (not an arbitrary userId, unlike
    # userCompanies above) has an active role in — used to populate
    # cross-company target pickers (e.g. resolving a pending catalog item
    # into a different company's product catalog).
    myCompanies: [CompanyRef!]!
    roleTemplates: [RoleTemplate!]!
    roleTemplate(id: ID!): RoleTemplate
    # companyId limits the list to that company's positions (another company than the caller's needs system_admin). Omitted =
    # every company's positions for this user, as before.
    userPOPositions(userId: ID!, companyId: ID): [POPositionAssignment!]!
  }

  extend type Mutation {
    saveUserPermissions(input: SaveUserPermissionsInput!): UserPermissionsResult!
    createRoleTemplate(input: RoleTemplateInput!): RoleTemplate!
    updateRoleTemplate(id: ID!, input: RoleTemplateInput!): RoleTemplate!
    deleteRoleTemplate(id: ID!): Boolean!
  }

  # ── Bidding module ────────────────────────────────────────────────────────

  type BidDeliverable {
    id:              ID!
    projectId:       ID!
    name:            String!
    deliverableType: String!
    discipline:      String
    status:          String!
    assignedTo:      String
    dueDate:         String
    notes:           String
    sequence:        Int!
    createdByName:   String
    fileCount:       Int!
    files:           [RFQPhaseFile!]!
    createdAt:       String!
    updatedAt:       String!
  }

  input BidCostItemInput {
    id:           ID
    costType:     String!
    description:  String!
    quantity:     Float
    unit:         String
    unitCost:     Float
    totalCost:    Float
    currencyCode: String
    supplierRef:  String
    notes:        String
    sequence:     Int
  }

  type BidCostItem {
    id:           ID!
    projectId:    ID!
    costType:     String!
    description:  String!
    quantity:     Float
    unit:         String
    unitCost:     Float
    totalCost:    Float
    currencyCode: String!
    supplierRef:  String
    notes:        String
    sequence:     Int!
    createdAt:    String!
  }

  type BidSupplierQuotation {
    id:              ID!
    projectId:       ID!
    supplierName:    String!
    itemDescription: String!
    amount:          Float
    currencyCode:    String!
    validityDate:    String
    fileId:          String
    downloadUrl:     String
    filename:        String
    notes:           String
    status:          String!
    createdAt:       String!
  }

  type BidCommercialSummary {
    id:                ID
    projectId:         ID!
    overheadPct:       Float!
    marginPct:         Float!
    discountPct:       Float!
    contingencyPct:    Float!
    currencyCode:      String!
    directCostTotal:   Float!
    overheadAmount:    Float!
    contingencyAmount: Float!
    marginAmount:      Float!
    discountAmount:    Float!
    bidPrice:          Float!
    approvalStatus:    String!
    submittedByName:   String
    submittedAt:       String
    approvedByName:    String
    approvedAt:        String
    rejectionReason:   String
    notes:             String
    updatedAt:         String
    revision:          Int!
    revisions:         [BidRevision!]!
  }

  type BidRevision {
    id:                ID!
    revision:          Int!
    directCostTotal:   Float!
    overheadPct:       Float!
    overheadAmount:    Float!
    contingencyPct:    Float!
    contingencyAmount: Float!
    marginPct:         Float!
    marginAmount:      Float!
    discountPct:       Float!
    discountAmount:    Float!
    bidPrice:          Float!
    currencyCode:      String!
    changeSummary:     String!
    createdByName:     String
    createdAt:         String!
  }

  type ContractFile {
    id:             ID!
    fileId:         String!
    filename:       String!
    mimeType:       String!
    sizeBytes:      Int!
    title:          String!
    uploadedByName: String
    createdAt:      String!
    downloadUrl:    String
  }

  type BidPackageFile {
    id:          ID!
    fileId:      String!
    bidType:     String!
    filename:    String!
    mimeType:    String!
    sizeBytes:   Int!
    title:       String
    description: String
    createdAt:   String!
    downloadUrl: String
    # Clarifications files only: 'fnc' (FNC sent it to the client) or 'client'. Null for older files and the other areas.
    sentBy:      String
  }

  extend type Query {
    bidDeliverables(projectId: ID!): [BidDeliverable!]!
    bidCostItems(projectId: ID!): [BidCostItem!]!
    bidSupplierQuotations(projectId: ID!): [BidSupplierQuotation!]!
    bidCommercialSummary(projectId: ID!): BidCommercialSummary
    bidPackageFiles(projectId: ID!): [BidPackageFile!]!
  }

  extend type Mutation {
    createBidDeliverable(projectId: ID!, name: String!, deliverableType: String!, discipline: String, dueDate: String, notes: String): BidDeliverable!
    updateBidDeliverable(id: ID!, name: String, status: String, assignedTo: String, dueDate: String, notes: String, discipline: String): BidDeliverable!
    deleteBidDeliverable(id: ID!): Boolean!
    uploadBidDeliverableFile(deliverableId: ID!, fileId: ID!, title: String, description: String): BidDeliverable!
    deleteBidDeliverableFile(attachmentId: ID!, deliverableId: ID!): Boolean!
    upsertBidCostItems(projectId: ID!, items: [BidCostItemInput!]!): [BidCostItem!]!
    createBidSupplierQuotation(projectId: ID!, supplierName: String!, itemDescription: String!, amount: Float, currencyCode: String, validityDate: String, fileId: ID, notes: String): BidSupplierQuotation!
    updateBidSupplierQuotation(id: ID!, status: String, supplierName: String, itemDescription: String, amount: Float, validityDate: String, notes: String): BidSupplierQuotation!
    deleteBidSupplierQuotation(id: ID!): Boolean!
    updateBidCommercialSummary(projectId: ID!, overheadPct: Float, marginPct: Float, discountPct: Float, contingencyPct: Float, currencyCode: String, notes: String): BidCommercialSummary!
    reviseBid(projectId: ID!, changeSummary: String!): BidCommercialSummary!
    submitBidForApproval(projectId: ID!): BidCommercialSummary!
    approveBid(projectId: ID!): BidCommercialSummary!
    rejectBid(projectId: ID!, reason: String!): BidCommercialSummary!
    # sentBy ('fnc' | 'client') is required for Clarifications and refused for the other areas.
    uploadBidPackageFile(projectId: ID!, bidType: String!, fileId: ID!, title: String, description: String, sentBy: String): [BidPackageFile!]!
    deleteBidPackageFile(attachmentId: ID!, projectId: ID!): Boolean!
  }

  # ── Execution module ────────────────────────────────────────────────────────

  type ProjectRFI {
    id:               ID!
    projectId:        ID!
    rfiNumber:        String!
    subject:          String!
    description:      String
    drawingRef:       String
    specRef:          String
    raisedByName:     String
    raisedDate:       String!
    requiredDate:     String
    respondedDate:    String
    status:           String!
    response:         String
    respondedByName:  String
    files:            [RFQPhaseFile!]!
    createdAt:        String!
    updatedAt:        String!
  }

  type ProjectSiteInstruction {
    id:                  ID!
    projectId:           ID!
    siNumber:            String!
    subject:             String!
    description:         String
    issuedBy:            String
    issuedDate:          String!
    acknowledgedByName:  String
    acknowledgedDate:    String
    potentialVo:         Boolean!
    voRef:               String
    status:              String!
    files:               [RFQPhaseFile!]!
    createdAt:           String!
    updatedAt:           String!
  }

  type ProjectITPItem {
    id:                 ID!
    itpId:              ID!
    sequence:           Int!
    activity:           String!
    inspectionType:     String!
    contractorRole:     String
    clientRole:         String
    referenceDoc:       String
    acceptanceCriteria: String
    result:             String
    inspectorName:      String
    inspectionDate:     String
    remarks:            String
  }

  type ProjectITP {
    id:             ID!
    projectId:      ID!
    title:          String!
    workPackage:    String
    discipline:     String
    revision:       String!
    status:         String!
    createdByName:  String
    items:          [ProjectITPItem!]!
    createdAt:      String!
    updatedAt:      String!
  }

  type ProjectInspectionRequest {
    id:               ID!
    projectId:        ID!
    irNumber:         String!
    title:            String!
    itpId:            ID
    workPackage:      String
    location:         String
    requestedDate:    String!
    requestedByName:  String
    inspectorName:    String
    actualDate:       String
    status:           String!
    result:           String
    remarks:          String
    files:            [RFQPhaseFile!]!
    createdAt:        String!
    updatedAt:        String!
  }

  type ProjectNCR {
    id:               ID!
    projectId:        ID!
    ncrNumber:        String!
    title:            String!
    description:      String!
    workPackage:      String
    location:         String
    raisedByName:     String
    raisedDate:       String!
    severity:         String!
    rootCause:        String
    correctiveAction: String
    preventiveAction: String
    dueDate:          String
    closedDate:       String
    closedByName:     String
    status:           String!
    files:            [RFQPhaseFile!]!
    createdAt:        String!
    updatedAt:        String!
  }

  type ProjectHSERecord {
    id:                    ID!
    projectId:             ID!
    recordType:            String!
    title:                 String!
    recordDate:            String!
    conductedBy:           String
    location:              String
    description:           String
    attendeeCount:         Int
    attendeeNames:         String
    incidentType:          String
    severity:              String
    injuredPerson:         String
    rootCause:             String
    correctiveAction:      String
    correctiveDueDate:     String
    correctiveClosedDate:  String
    observationType:       String
    ptwType:               String
    ptwNumber:             String
    validFrom:             String
    validTo:               String
    approvedBy:            String
    ptwStatus:             String
    status:                String!
    createdByName:         String
    files:                 [RFQPhaseFile!]!
    createdAt:             String!
    updatedAt:             String!
  }


  input ITPItemInput {
    id:                 ID
    sequence:           Int!
    activity:           String!
    inspectionType:     String!
    contractorRole:     String
    clientRole:         String
    referenceDoc:       String
    acceptanceCriteria: String
  }

  # ─── Daily Site Report (playbook #182, migration 356) ──────────────────────
  # The site engineer's report of the day. A DRAFT until submitted, then locked (an administrator can reopen it). The sections are
  # exchanged as JSON, each always read and written as part of one report; their shapes are checked by the gateway
  # (lib/dailySiteReport.ts) before anything is stored. A photo is an attachment tagged with the activity it proves.
  type ProjectDailyReport {
    id:                   ID!
    projectId:            ID!
    reportNumber:         String!
    reportDate:           String!
    preparedBy:           String
    weatherConditions:    String
    siteLocation:         String
    shift:                String
    siteSupervisor:       String
    clientRepresentative: String
    # 'draft' | 'submitted'
    status:               String!
    submittedAt:          String
    submittedByName:      String
    # [{ id, name, qty, unit, progress }]
    activities:           JSON
    # [{ trade, number, hours }]
    companyWorkers:       JSON
    dailyPaidWorkers:     JSON
    # [{ name, plateNo, qty, unit, worked, idle, ownership }]
    equipment:            JSON
    # [{ reason, from, to, hours, activity, remarks }]
    stoppages:            JSON
    # [{ problem, actionBy }]
    problems:             JSON
    # [{ activity, reason, newDate }]
    incompleteActivities: JSON
    # [{ activity, qty, unit, workersNeeded, equipment }]
    tomorrowPlan:         JSON
    createdByName:        String
    photos:               [DailyReportPhoto!]!
    # Decided on the server (administrators only), so the page keeps no copy of the rule.
    callerCanReopen:      Boolean!
    createdAt:            String!
    updatedAt:            String!
  }

  # One photo of one activity. Names and sizes only: a link is asked for when the photo is opened (fileDownloadUrl).
  type DailyReportPhoto {
    id:         ID!
    fileId:     ID!
    activityId: String!
    filename:   String!
    mimeType:   String!
    sizeBytes:  Int!
    createdAt:  String!
  }

  # The whole report as the form holds it; a header field that is left out stays empty and an omitted section is an empty list.
  input DailyReportInput {
    reportDate:           String
    preparedBy:           String
    weatherConditions:    String
    siteLocation:         String
    shift:                String
    siteSupervisor:       String
    clientRepresentative: String
    activities:           JSON
    companyWorkers:       JSON
    dailyPaidWorkers:     JSON
    equipment:            JSON
    stoppages:            JSON
    problems:             JSON
    incompleteActivities: JSON
    tomorrowPlan:         JSON
  }

  # ─── Sidebar preferences (playbook #183, migration 357) ───────────────────────
  # A person's own arrangement of the sidebar. A preference, never an access rule: it only reorders and hides pages the person's permissions
  # already show, so these operations need nothing but a login and only ever touch the caller's own row.
  type SidebarPreferences {
    # page paths, in the order pinned
    pinned:       [String!]!
    # page paths, or "section:<name>" for a whole section
    hidden:       [String!]!
    # section names, in the person's order
    sectionOrder: [String!]!
    # "pinned" | "all"; null = the default for the person's role
    view:         String
  }

  # A field that is left out stays as it is; one that is sent, even empty, replaces it. view: null goes back to the default.
  input SidebarPreferencesInput {
    pinned:       [String!]
    hidden:       [String!]
    sectionOrder: [String!]
    view:         String
  }

  extend type Query {
    mySidebarPreferences: SidebarPreferences!
  }

  extend type Mutation {
    setMySidebarPreferences(input: SidebarPreferencesInput!): SidebarPreferences!
    resetMySidebarPreferences: SidebarPreferences!
  }

  extend type Query {
    projectSiteInstructions(projectId: ID!):    [ProjectSiteInstruction!]!
    projectRFIs(projectId: ID!):               [ProjectRFI!]!
    projectITPs(projectId: ID!):               [ProjectITP!]!
    projectInspectionRequests(projectId: ID!): [ProjectInspectionRequest!]!
    projectNCRs(projectId: ID!):               [ProjectNCR!]!
    projectHSERecords(projectId: ID!, recordType: String): [ProjectHSERecord!]!
    projectDailyReports(projectId: ID!):       [ProjectDailyReport!]!
  }

  extend type Mutation {
    # RFIs
    createProjectRFI(projectId: ID!, rfiNumber: String!, subject: String!, description: String, drawingRef: String, specRef: String, requiredDate: String): ProjectRFI!
    updateProjectRFI(id: ID!, subject: String, description: String, drawingRef: String, specRef: String, requiredDate: String, status: String): ProjectRFI!
    respondToRFI(id: ID!, response: String!, respondedDate: String): ProjectRFI!
    deleteProjectRFI(id: ID!): Boolean!
    uploadRFIFile(rfiId: ID!, fileId: ID!, title: String): ProjectRFI!
    deleteRFIFile(attachmentId: ID!, rfiId: ID!): Boolean!

    # Site Instructions
    createSiteInstruction(projectId: ID!, siNumber: String!, subject: String!, description: String, issuedBy: String, issuedDate: String, potentialVo: Boolean): ProjectSiteInstruction!
    updateSiteInstruction(id: ID!, subject: String, description: String, issuedBy: String, acknowledgedByName: String, acknowledgedDate: String, status: String, potentialVo: Boolean, voRef: String): ProjectSiteInstruction!
    deleteSiteInstruction(id: ID!): Boolean!
    uploadSIFile(siId: ID!, fileId: ID!, title: String): ProjectSiteInstruction!
    deleteSIFile(attachmentId: ID!, siId: ID!): Boolean!

    # ITPs
    createProjectITP(projectId: ID!, title: String!, workPackage: String, discipline: String): ProjectITP!
    updateProjectITP(id: ID!, title: String, workPackage: String, discipline: String, revision: String, status: String): ProjectITP!
    deleteProjectITP(id: ID!): Boolean!
    upsertITPItems(itpId: ID!, items: [ITPItemInput!]!): ProjectITP!
    recordITPItemResult(itemId: ID!, result: String!, inspectorName: String, inspectionDate: String, remarks: String): ProjectITPItem!

    # Inspection Requests
    createInspectionRequest(projectId: ID!, irNumber: String!, title: String!, itpId: ID, workPackage: String, location: String, requestedDate: String!): ProjectInspectionRequest!
    updateInspectionRequest(id: ID!, title: String, location: String, requestedDate: String, inspectorName: String, actualDate: String, status: String, result: String, remarks: String): ProjectInspectionRequest!
    deleteInspectionRequest(id: ID!): Boolean!
    uploadIRFile(irId: ID!, fileId: ID!, title: String): ProjectInspectionRequest!
    deleteIRFile(attachmentId: ID!, irId: ID!): Boolean!

    # NCRs
    createProjectNCR(projectId: ID!, ncrNumber: String!, title: String!, description: String!, workPackage: String, location: String, severity: String, dueDate: String): ProjectNCR!
    updateProjectNCR(id: ID!, title: String, description: String, workPackage: String, location: String, severity: String, rootCause: String, correctiveAction: String, preventiveAction: String, dueDate: String, status: String, closedDate: String, closedByName: String): ProjectNCR!
    deleteProjectNCR(id: ID!): Boolean!
    uploadNCRFile(ncrId: ID!, fileId: ID!, title: String): ProjectNCR!
    deleteNCRFile(attachmentId: ID!, ncrId: ID!): Boolean!

    # HSE Records
    createHSERecord(projectId: ID!, recordType: String!, title: String!, recordDate: String!, conductedBy: String, location: String, description: String, attendeeCount: Int, attendeeNames: String, incidentType: String, severity: String, injuredPerson: String, observationType: String, ptwType: String, ptwNumber: String, validFrom: String, validTo: String, approvedBy: String): ProjectHSERecord!
    updateHSERecord(id: ID!, title: String, recordDate: String, conductedBy: String, location: String, description: String, attendeeCount: Int, attendeeNames: String, incidentType: String, severity: String, injuredPerson: String, rootCause: String, correctiveAction: String, correctiveDueDate: String, correctiveClosedDate: String, observationType: String, ptwType: String, ptwNumber: String, validFrom: String, validTo: String, approvedBy: String, ptwStatus: String, status: String): ProjectHSERecord!
    deleteHSERecord(id: ID!): Boolean!
    uploadHSEFile(hseId: ID!, fileId: ID!, title: String): ProjectHSERecord!
    deleteHSEFile(attachmentId: ID!, hseId: ID!): Boolean!

    # Daily Site Report: a draft until submitted. Submit needs at least one activity and a photo on every one; a submitted
    # report cannot be changed until an administrator reopens it.
    createDailyReport(projectId: ID!, input: DailyReportInput!): ProjectDailyReport!
    updateDailyReport(id: ID!, input: DailyReportInput!): ProjectDailyReport!
    submitDailyReport(id: ID!): ProjectDailyReport!
    reopenDailyReport(id: ID!): ProjectDailyReport!
    deleteDailyReport(id: ID!): Boolean!
    # The file must be a picture the caller uploaded and nothing else uses; the activity must already be saved on the report.
    addDailyReportPhoto(reportId: ID!, activityId: String!, fileId: ID!): ProjectDailyReport!
    deleteDailyReportFile(attachmentId: ID!, reportId: ID!): Boolean!

  }

  # ─── Planning ────────────────────────────────────────────────────────────────

  type WBSNode {
    id: ID!
    projectId: ID!
    parentId: ID
    wbsCode: String!
    name: String!
    description: String
    level: Int!
    sequence: Int!
    budgetAmount: Float!
    responsible: String
    children: [WBSNode!]!
    createdAt: String!
    updatedAt: String!
  }

  type ProjectActivity {
    id: ID!
    projectId: ID!
    wbsId: ID
    wbsCode: String
    activityCode: String!
    name: String!
    activityType: String!
    plannedStart: String
    plannedFinish: String
    durationDays: Int!
    baselineStart: String
    baselineFinish: String
    baselineDuration: Int
    actualStart: String
    actualFinish: String
    percentComplete: Float!
    earlyStart: String
    earlyFinish: String
    lateStart: String
    lateFinish: String
    totalFloat: Int
    freeFloat: Int
    isCritical: Boolean!
    budgetAmount: Float!
    actualCost: Float!
    responsible: String
    location: String
    remarks: String
    sequence: Int!
    predecessors: [ActivityDependency!]!
    successors: [ActivityDependency!]!
    resources: [ActivityResourceAssignment!]!
    createdAt: String!
    updatedAt: String!
  }

  type ActivityDependency {
    id: ID!
    predecessorId: ID!
    successorId: ID!
    dependencyType: String!
    lagDays: Int!
    predecessorCode: String
    successorCode: String
  }

  type ProjectBaseline {
    id: ID!
    projectId: ID!
    name: String!
    description: String
    baselineDate: String!
    isActive: Boolean!
    createdAt: String!
  }

  type ProjectResource {
    id: ID!
    projectId: ID!
    name: String!
    resourceType: String!
    unit: String!
    maxUnitsPerDay: Float!
    costPerUnit: Float!
    currencyCode: String!
    createdAt: String!
    updatedAt: String!
  }

  type ResourceCalendarDay {
    id: ID!
    resourceId: ID!
    workDate: String!
    availableUnits: Float!
    isHoliday: Boolean!
    note: String
  }

  type ActivityResourceAssignment {
    id: ID!
    activityId: ID!
    resourceId: ID!
    resourceName: String
    unit: String
    unitsPerDay: Float!
    totalUnits: Float
    budgetedCost: Float
    actualUnits: Float
    actualCost: Float
  }

  type ResourceDayLoading {
    date: String!
    totalUnits: Float!
    maxUnits: Float!
    isOverloaded: Boolean!
    activities: [String!]!
  }

  type EVMData {
    statusDate: String!
    bac: Float!
    pv: Float!
    ev: Float!
    ac: Float!
    sv: Float!
    cv: Float!
    spi: Float!
    cpi: Float!
    eac: Float!
    etc: Float!
    vac: Float!
    tcpi: Float!
    criticalPathComplete: Float!
    percentComplete: Float!
    percentSpent: Float!
  }

  input ActivityImportInput {
    activityCode: String!
    name: String!
    activityType: String
    plannedStart: String
    plannedFinish: String
    durationDays: Int
    responsible: String
    wbsCode: String
    budgetAmount: Float
    sequence: Int
  }

  input DependencyImportInput {
    predecessorCode: String!
    successorCode: String!
    dependencyType: String
    lagDays: Int
  }

  extend type Query {
    projectWBS(projectId: ID!): [WBSNode!]!
    projectActivities(projectId: ID!): [ProjectActivity!]!
    projectDependencies(projectId: ID!): [ActivityDependency!]!
    projectBaselines(projectId: ID!): [ProjectBaseline!]!
    projectResources(projectId: ID!): [ProjectResource!]!
    projectResourceCalendar(resourceId: ID!): [ResourceCalendarDay!]!
    projectResourceLoading(projectId: ID!, resourceId: ID!, startDate: String!, endDate: String!): [ResourceDayLoading!]!
    projectEVM(projectId: ID!, statusDate: String): EVMData!
  }

  extend type Mutation {
    # WBS
    createWBSNode(projectId: ID!, parentId: ID, wbsCode: String!, name: String!, description: String, level: Int, sequence: Int, budgetAmount: Float, responsible: String): WBSNode!
    updateWBSNode(id: ID!, wbsCode: String, name: String, description: String, sequence: Int, budgetAmount: Float, responsible: String): WBSNode!
    deleteWBSNode(id: ID!): Boolean!

    # Activities
    createActivity(projectId: ID!, wbsId: ID, activityCode: String!, name: String!, activityType: String, plannedStart: String, plannedFinish: String, durationDays: Int, responsible: String, location: String, remarks: String, budgetAmount: Float, sequence: Int): ProjectActivity!
    updateActivity(id: ID!, wbsId: ID, activityCode: String, name: String, activityType: String, plannedStart: String, plannedFinish: String, durationDays: Int, responsible: String, location: String, remarks: String, budgetAmount: Float, actualCost: Float, sequence: Int): ProjectActivity!
    updateActivityProgress(id: ID!, percentComplete: Float!, actualStart: String, actualFinish: String): ProjectActivity!
    deleteActivity(id: ID!): Boolean!
    bulkImportActivities(projectId: ID!, activities: [ActivityImportInput!]!, dependencies: [DependencyImportInput!], clearExisting: Boolean): Boolean!

    # Dependencies
    createDependency(projectId: ID!, predecessorId: ID!, successorId: ID!, dependencyType: String, lagDays: Int): ActivityDependency!
    deleteDependency(id: ID!): Boolean!

    # CPM + Leveling
    recalculateCPM(projectId: ID!): Boolean!
    levelResources(projectId: ID!): Boolean!

    # Baselines
    createBaseline(projectId: ID!, name: String!, description: String): ProjectBaseline!
    setActiveBaseline(id: ID!): ProjectBaseline!
    applyBaseline(id: ID!): Boolean!
    deleteBaseline(id: ID!): Boolean!

    # Resources
    createResource(projectId: ID!, name: String!, resourceType: String!, unit: String!, maxUnitsPerDay: Float!, costPerUnit: Float!, currencyCode: String): ProjectResource!
    updateResource(id: ID!, name: String, resourceType: String, unit: String, maxUnitsPerDay: Float, costPerUnit: Float): ProjectResource!
    deleteResource(id: ID!): Boolean!

    # Resource calendar
    setCalendarDay(resourceId: ID!, workDate: String!, availableUnits: Float!, isHoliday: Boolean!, note: String): ResourceCalendarDay!
    deleteCalendarDay(id: ID!): Boolean!

    # Activity-resource assignments
    assignResource(activityId: ID!, resourceId: ID!, unitsPerDay: Float!, budgetedCost: Float): ActivityResourceAssignment!
    updateResourceAssignment(id: ID!, unitsPerDay: Float, totalUnits: Float, budgetedCost: Float, actualUnits: Float, actualCost: Float): ActivityResourceAssignment!
    removeResourceAssignment(id: ID!): Boolean!
  }

  # ── Cost Control ───────────────────────────────────────────────────────────

  type CostCode {
    id: ID!
    projectId: ID!
    wbsId: ID
    analyticAccountId: ID
    code: String!
    name: String!
    category: String!
    budgetAmount: Float!
    sequence: Int!
    # Computed aggregates
    committedAmount: Float!
    actualAmount: Float!
    forecastEAC: Float!
    remainingBudget: Float!
    percentConsumed: Float!
    createdAt: String!
    updatedAt: String!
  }

  type CommittedCost {
    id: ID!
    projectId: ID!
    costCodeId: ID
    costCodeName: String
    commitmentType: String!
    referenceId: ID
    referenceNumber: String
    description: String!
    vendorName: String
    committedAmount: Float!
    invoicedAmount: Float!
    paidAmount: Float!
    currencyCode: String!
    commitmentDate: String
    expectedInvoiceDate: String
    status: String!
    notes: String
    createdAt: String!
    updatedAt: String!
  }

  type CashFlowPeriod {
    id: ID!
    projectId: ID!
    periodYear: Int!
    periodMonth: Int!
    label: String!
    plannedOutflow: Float!
    actualOutflow: Float!
    forecastOutflow: Float!
    plannedInflow: Float!
    actualInflow: Float!
    forecastInflow: Float!
    notes: String
    updatedAt: String!
    # Cumulative (computed)
    cumPlannedOutflow: Float!
    cumActualOutflow: Float!
    cumForecastOutflow: Float!
  }

  type Subcontract {
    id: ID!
    projectId: ID!
    costCodeId: ID
    subcontractNumber: String!
    subcontractorName: String!
    description: String
    scopeOfWork: String
    contractValue: Float!
    revisedValue: Float!
    retentionPercentage: Float!
    retentionReleased: Float!
    certifiedAmount: Float!
    paidAmount: Float!
    currencyCode: String!
    startDate: String
    endDate: String
    status: String!
    createdAt: String!
    updatedAt: String!
    billings: [SubcontractBilling!]!
  }

  type SubcontractBilling {
    id: ID!
    subcontractId: ID!
    billingNumber: String!
    billingDate: String!
    grossAmount: Float!
    retentionAmount: Float!
    netAmount: Float!
    certifiedAmount: Float
    certifiedDate: String
    paidAmount: Float!
    paidDate: String
    status: String!
    notes: String
    createdAt: String!
  }

  type LaborEntry {
    id: ID!
    projectId: ID!
    costCodeId: ID
    activityId: ID
    workDate: String!
    trade: String!
    workerName: String
    regularHours: Float!
    overtimeHours: Float!
    costPerHour: Float!
    totalCost: Float!
    notes: String
    createdAt: String!
  }

  type EquipmentLog {
    id: ID!
    projectId: ID!
    costCodeId: ID
    logDate: String!
    equipmentName: String!
    equipmentType: String
    ownership: String!
    workingHours: Float!
    standbyHours: Float!
    costPerHour: Float!
    standbyRate: Float!
    totalCost: Float!
    notes: String
    createdAt: String!
  }

  type CostForecast {
    id: ID!
    projectId: ID!
    costCodeId: ID
    costCodeName: String
    forecastDate: String!
    etcAmount: Float!
    eacAmount: Float!
    notes: String
    createdAt: String!
  }

  type ClientBilling {
    id: ID!
    projectId: ID!
    billingNumber: String!
    billingDate: String!
    periodFrom: String
    periodTo: String
    grossAmount: Float!
    retentionPercentage: Float!
    retentionAmount: Float!
    netAmount: Float!
    certifiedAmount: Float
    certifiedDate: String
    paidAmount: Float!
    paidDate: String
    status: String!
    notes: String
    createdAt: String!
    updatedAt: String!
  }

  type CostControlSummary {
    totalBudget: Float!
    totalCommitted: Float!
    totalActual: Float!
    totalForecastEAC: Float!
    totalRemaining: Float!
    totalVariance: Float!
    percentConsumed: Float!
    # Client billing summary
    totalBilled: Float!
    totalCertified: Float!
    totalPaidByClient: Float!
    totalRetentionHeld: Float!
    outstandingReceivable: Float!
    # Category breakdown
    byCategory: [CategoryCostSummary!]!
    currencyCode: String!
    availableCurrencies: [String!]!
  }

  type CategoryCostSummary {
    category: String!
    budgetAmount: Float!
    committedAmount: Float!
    actualAmount: Float!
    forecastEAC: Float!
    variance: Float!
  }

  extend type Query {
    projectCostCodes(projectId: ID!, currencyCode: String): [CostCode!]!
    projectCommittedCosts(projectId: ID!): [CommittedCost!]!
    projectCashFlow(projectId: ID!): [CashFlowPeriod!]!
    projectSubcontracts(projectId: ID!): [Subcontract!]!
    projectLaborEntries(projectId: ID!, startDate: String, endDate: String): [LaborEntry!]!
    projectEquipmentLog(projectId: ID!, startDate: String, endDate: String): [EquipmentLog!]!
    projectCostForecast(projectId: ID!): [CostForecast!]!
    projectClientBillings(projectId: ID!): [ClientBilling!]!
    projectCostSummary(projectId: ID!, currencyCode: String): CostControlSummary!
  }

  extend type Mutation {
    # Cost codes
    createCostCode(projectId: ID!, wbsId: ID, analyticAccountId: ID, code: String, name: String, category: String!, budgetAmount: Float!, sequence: Int): CostCode!
    updateCostCode(id: ID!, wbsId: ID, analyticAccountId: ID, code: String, name: String, category: String, budgetAmount: Float, sequence: Int): CostCode!
    deleteCostCode(id: ID!): Boolean!

    # Committed costs
    createCommittedCost(projectId: ID!, costCodeId: ID, commitmentType: String!, referenceNumber: String, description: String!, vendorName: String, committedAmount: Float!, currencyCode: String, commitmentDate: String, expectedInvoiceDate: String, notes: String): CommittedCost!
    updateCommittedCost(id: ID!, costCodeId: ID, description: String, vendorName: String, committedAmount: Float, invoicedAmount: Float, paidAmount: Float, commitmentDate: String, expectedInvoiceDate: String, status: String, notes: String): CommittedCost!
    deleteCommittedCost(id: ID!): Boolean!
    syncPOCommitments(projectId: ID!): Boolean!

    # Cash flow
    upsertCashFlowPeriod(projectId: ID!, periodYear: Int!, periodMonth: Int!, plannedOutflow: Float, actualOutflow: Float, forecastOutflow: Float, plannedInflow: Float, actualInflow: Float, forecastInflow: Float, notes: String): CashFlowPeriod!

    # Subcontracts
    createSubcontract(projectId: ID!, costCodeId: ID, subcontractNumber: String!, subcontractorName: String!, description: String, scopeOfWork: String, contractValue: Float!, retentionPercentage: Float, currencyCode: String, startDate: String, endDate: String): Subcontract!
    updateSubcontract(id: ID!, costCodeId: ID, subcontractorName: String, description: String, scopeOfWork: String, contractValue: Float, revisedValue: Float, retentionPercentage: Float, retentionReleased: Float, certifiedAmount: Float, paidAmount: Float, startDate: String, endDate: String, status: String): Subcontract!
    deleteSubcontract(id: ID!): Boolean!
    createSubcontractBilling(subcontractId: ID!, billingNumber: String!, billingDate: String!, grossAmount: Float!, retentionAmount: Float!, netAmount: Float!, notes: String): SubcontractBilling!
    updateSubcontractBilling(id: ID!, certifiedAmount: Float, certifiedDate: String, paidAmount: Float, paidDate: String, status: String, notes: String): SubcontractBilling!
    deleteSubcontractBilling(id: ID!): Boolean!

    # Labor
    createLaborEntry(projectId: ID!, costCodeId: ID, activityId: ID, workDate: String!, trade: String!, workerName: String, regularHours: Float!, overtimeHours: Float, costPerHour: Float!, notes: String): LaborEntry!
    updateLaborEntry(id: ID!, trade: String, workerName: String, regularHours: Float, overtimeHours: Float, costPerHour: Float, notes: String): LaborEntry!
    deleteLaborEntry(id: ID!): Boolean!

    # Equipment
    createEquipmentLog(projectId: ID!, costCodeId: ID, logDate: String!, equipmentName: String!, equipmentType: String, ownership: String, workingHours: Float!, standbyHours: Float, costPerHour: Float!, standbyRate: Float, notes: String): EquipmentLog!
    updateEquipmentLog(id: ID!, equipmentName: String, equipmentType: String, workingHours: Float, standbyHours: Float, costPerHour: Float, standbyRate: Float, notes: String): EquipmentLog!
    deleteEquipmentLog(id: ID!): Boolean!

    # Forecast
    upsertCostForecast(projectId: ID!, costCodeId: ID, forecastDate: String!, etcAmount: Float!, eacAmount: Float!, notes: String): CostForecast!

    # Client billing
    createClientBilling(projectId: ID!, billingNumber: String!, billingDate: String!, periodFrom: String, periodTo: String, grossAmount: Float!, retentionPercentage: Float, retentionAmount: Float, netAmount: Float!, notes: String): ClientBilling!
    updateClientBilling(id: ID!, billingDate: String, periodFrom: String, periodTo: String, grossAmount: Float, retentionPercentage: Float, retentionAmount: Float, netAmount: Float, certifiedAmount: Float, certifiedDate: String, paidAmount: Float, paidDate: String, status: String, notes: String): ClientBilling!
    deleteClientBilling(id: ID!): Boolean!

    # Variation Orders
    createVariationOrder(projectId: ID!, voNumber: String!, title: String!, description: String, changeType: String, initiatedBy: String, instructionDate: String, receivedDate: String, scheduleImpactDays: Int, voValue: Float!, currencyCode: String, clientRef: String, impactAnalysis: String, technicalNotes: String, contractId: ID): VariationOrder!
    updateVariationOrder(id: ID!, title: String, description: String, changeType: String, initiatedBy: String, instructionDate: String, receivedDate: String, scheduleImpactDays: Int, voValue: Float, currencyCode: String, clientRef: String, impactAnalysis: String, technicalNotes: String, contractId: ID): VariationOrder!
    deleteVariationOrder(id: ID!): Boolean!
    submitVariationOrder(id: ID!): VariationOrder!
    approveVariationOrder(id: ID!, approvedValue: Float!, contractId: ID): VariationOrder!
    rejectVariationOrder(id: ID!, reason: String!): VariationOrder!
    setVOStatus(id: ID!, status: String!): VariationOrder!
    createVOCostItem(voId: ID!, category: String!, description: String!, quantity: Float, unit: String, unitRate: Float!, amount: Float!, notes: String): VOCostItem!
    updateVOCostItem(id: ID!, category: String, description: String, quantity: Float, unit: String, unitRate: Float, amount: Float, notes: String): VOCostItem!
    deleteVOCostItem(id: ID!): Boolean!
    createVOCorrespondence(voId: ID!, correspondenceDate: String!, direction: String!, referenceNumber: String, subject: String!, description: String): VOCorrespondence!
    deleteVOCorrespondence(id: ID!): Boolean!
    addVODrawing(voId: ID!, drawingNumber: String!, revision: String, title: String, notes: String): VODrawing!
    removeVODrawing(id: ID!): Boolean!

    # Meetings / MOM
    createMeeting(projectId: ID!, meetingType: String!, title: String!, meetingDate: String!, location: String, chairperson: String, attendees: String, agenda: String, distributionList: String): Meeting!
    updateMeeting(id: ID!, meetingType: String, title: String, meetingDate: String, location: String, chairperson: String, attendees: String, agenda: String, minutes: String, distributionList: String): Meeting!
    deleteMeeting(id: ID!): Boolean!
    issueMeeting(id: ID!): Meeting!
    closeMeeting(id: ID!): Meeting!
    createMeetingAction(meetingId: ID!, description: String!, responsiblePerson: String, dueDate: String, priority: String, carryOverFrom: ID): MeetingAction!
    updateMeetingAction(id: ID!, description: String, responsiblePerson: String, dueDate: String, priority: String, status: String, remarks: String): MeetingAction!
    deleteMeetingAction(id: ID!): Boolean!
  }

  type VariationOrder {
    id: ID!
    projectId: ID!
    voNumber: String!
    title: String!
    description: String
    changeType: String!
    initiatedBy: String!
    instructionDate: String
    receivedDate: String
    scheduleImpactDays: Int!
    voValue: Float!
    approvedValue: Float
    currencyCode: String!
    clientRef: String
    impactAnalysis: String
    technicalNotes: String
    status: String!
    submittedAt: String
    decidedAt: String
    rejectionReason: String
    contractId: ID
    appliedValue: Float
    costItems: [VOCostItem!]!
    correspondence: [VOCorrespondence!]!
    drawings: [VODrawing!]!
    createdAt: String!
    updatedAt: String!
  }

  type VOCostItem {
    id: ID!
    voId: ID!
    category: String!
    description: String!
    quantity: Float!
    unit: String
    unitRate: Float!
    amount: Float!
    notes: String
    createdAt: String!
  }

  type VOCorrespondence {
    id: ID!
    voId: ID!
    correspondenceDate: String!
    direction: String!
    referenceNumber: String
    subject: String!
    description: String
    createdAt: String!
  }

  type VODrawing {
    id: ID!
    voId: ID!
    drawingNumber: String!
    revision: String
    title: String
    notes: String
    createdAt: String!
  }

  type Meeting {
    id: ID!
    projectId: ID!
    meetingNumber: String!
    meetingType: String!
    title: String!
    meetingDate: String!
    location: String
    chairperson: String
    attendees: String
    agenda: String
    minutes: String
    distributionList: String
    status: String!
    issuedAt: String
    actions: [MeetingAction!]!
    createdAt: String!
    updatedAt: String!
  }

  type MeetingAction {
    id: ID!
    meetingId: ID!
    actionNumber: Int!
    description: String!
    responsiblePerson: String
    dueDate: String
    priority: String!
    status: String!
    closedAt: String
    remarks: String
    carryOverFrom: ID
    createdAt: String!
  }

  # ── Phase 5: Punch List & Completions ────────────────────────────────────────

  type PunchPhoto {
    id: ID!
    punchId: ID!
    fileId: ID
    url: String
    caption: String
    uploadedBy: String
    createdAt: String!
  }

  type PunchItem {
    id: ID!
    projectId: ID!
    punchNo: String!
    category: String!
    discipline: String
    area: String
    title: String!
    description: String
    subcontractor: String
    responsible: String
    raisedBy: String
    raisedDate: String
    targetDate: String
    status: String!
    supervisorSignedBy: String
    supervisorSignedAt: String
    pmSignedBy: String
    pmSignedAt: String
    closedAt: String
    photos: [PunchPhoto!]!
    photoCount: Int!
    createdAt: String!
    updatedAt: String!
    isOverdue: Boolean!
  }

  extend type Query {
    projectPunchItems(
      projectId: ID!
      category: String
      status: String
      discipline: String
      subcontractor: String
    ): [PunchItem!]!
    projectPunchItem(id: ID!): PunchItem
  }

  extend type Mutation {
    createPunchItem(
      projectId: ID!
      category: String!
      discipline: String
      area: String
      title: String!
      description: String
      subcontractor: String
      responsible: String
      raisedBy: String
      raisedDate: String
      targetDate: String
    ): PunchItem!

    updatePunchItem(
      id: ID!
      category: String
      discipline: String
      area: String
      title: String
      description: String
      subcontractor: String
      responsible: String
      raisedBy: String
      raisedDate: String
      targetDate: String
    ): PunchItem!

    updatePunchStatus(id: ID!, status: String!): PunchItem!
    supervisorSignPunch(id: ID!, signedBy: String): PunchItem!
    pmSignPunch(id: ID!, signedBy: String): PunchItem!
    reopenPunch(id: ID!): PunchItem!
    deletePunchItem(id: ID!): Boolean!

    addPunchPhoto(punchId: ID!, url: String, caption: String, uploadedBy: String): PunchPhoto!
    deletePunchPhoto(id: ID!): Boolean!
  }

  # ── Phase 7: Risk Register ────────────────────────────────────────────────

  type RiskReview {
    id:          ID!
    riskId:      ID!
    probability: Int!
    impact:      Int!
    score:       Int!
    notes:       String
    reviewedBy:  String
    reviewedAt:  String!
  }

  type Risk {
    id:                  ID!
    projectId:           ID!
    riskNo:              String!
    category:            String!
    title:               String!
    description:         String
    cause:               String
    consequence:         String
    owner:               String
    probability:         Int!
    impact:              Int!
    riskScore:           Int!
    riskLevel:           String!
    mitigationPlan:      String
    contingencyPlan:     String
    residualProbability: Int
    residualImpact:      Int
    residualScore:       Int
    residualLevel:       String
    status:              String!
    raisedBy:            String
    raisedDate:          String
    reviewDate:          String
    createdAt:           String!
    updatedAt:           String!
    reviews:             [RiskReview!]!
  }

  extend type Query {
    projectRisks(projectId: ID!, category: String, status: String, level: String): [Risk!]!
    projectRisk(id: ID!): Risk
  }

  extend type Mutation {
    createRisk(
      projectId:           ID!
      category:            String!
      title:               String!
      description:         String
      cause:               String
      consequence:         String
      owner:               String
      probability:         Int!
      impact:              Int!
      mitigationPlan:      String
      contingencyPlan:     String
      residualProbability: Int
      residualImpact:      Int
      raisedBy:            String
      raisedDate:          String
      reviewDate:          String
    ): Risk!

    updateRisk(
      id:                  ID!
      category:            String
      title:               String
      description:         String
      cause:               String
      consequence:         String
      owner:               String
      probability:         Int
      impact:              Int
      mitigationPlan:      String
      contingencyPlan:     String
      residualProbability: Int
      residualImpact:      Int
      raisedBy:            String
      raisedDate:          String
      reviewDate:          String
    ): Risk!

    updateRiskStatus(id: ID!, status: String!): Risk!

    addRiskReview(
      riskId:      ID!
      probability: Int!
      impact:      Int!
      notes:       String
      reviewedBy:  String
    ): Risk!

    deleteRisk(id: ID!): Boolean!
  }

  # ── Handover ────────────────────────────────────────────────────────────────

  type HandoverItem {
    id:            ID!
    certificateId: ID!
    sequence:      Int!
    category:      String!
    description:   String!
    status:        String!
    verifiedBy:    String
    verifiedAt:    String
    notes:         String
    createdAt:     String!
  }

  type HandoverCertificate {
    id:                   ID!
    projectId:            ID!
    certificateNo:        String!
    title:                String!
    areaZone:             String
    handoverDate:         String
    acceptedDate:         String
    contractorRep:        String
    clientRep:            String
    status:               String!
    defectLiabilityStart: String
    defectLiabilityEnd:   String
    notes:                String
    createdAt:            String!
    updatedAt:            String!
    items:                [HandoverItem!]!
    completedItemCount:   Int!
    totalItemCount:       Int!
    files:                [RFQPhaseFile!]!
  }

  extend type Query {
    projectHandoverCertificates(projectId: ID!): [HandoverCertificate!]!
  }

  extend type Mutation {
    createHandoverCertificate(
      projectId:            ID!
      title:                String!
      areaZone:             String
      handoverDate:         String
      contractorRep:        String
      clientRep:            String
      defectLiabilityStart: String
      defectLiabilityEnd:   String
      notes:                String
    ): HandoverCertificate!

    updateHandoverCertificate(
      id:                   ID!
      title:                String
      areaZone:             String
      handoverDate:         String
      contractorRep:        String
      clientRep:            String
      defectLiabilityStart: String
      defectLiabilityEnd:   String
      notes:                String
    ): HandoverCertificate!

    issueHandoverCertificate(id: ID!): HandoverCertificate!
    acceptHandoverCertificate(id: ID!, acceptedDate: String, clientRep: String): HandoverCertificate!
    rejectHandoverCertificate(id: ID!, notes: String): HandoverCertificate!
    deleteHandoverCertificate(id: ID!): Boolean!
    uploadHandoverCertFile(certificateId: ID!, fileId: ID!, title: String): HandoverCertificate!
    deleteHandoverCertFile(attachmentId: ID!, certificateId: ID!): Boolean!

    createHandoverItem(
      certificateId: ID!
      category:      String!
      description:   String!
      sequence:      Int
      notes:         String
    ): HandoverItem!

    updateHandoverItem(
      id:          ID!
      category:    String
      description: String
      sequence:    Int
      status:      String
      notes:       String
    ): HandoverItem!

    verifyHandoverItem(id: ID!, verifiedBy: String!): HandoverItem!
    deleteHandoverItem(id: ID!): Boolean!

    # ── Notifications ─────────────────────────────────────────────────────────
    markNotificationRead(id: ID!): Notification!
    markAllNotificationsRead: Int!
  }

  # ── Live updates ─────────────────────────────────────────────────────────
  # Signal-only: payloads carry just enough to identify what changed. Clients
  # refetch the relevant query on receipt rather than relying on the
  # subscription payload to fully replace cached data.
  type SessionsChangedEvent {
    userId: ID!
  }

  type OutboxUpdatedEvent {
    updatedAt: String!
  }

  type PermissionsChangedEvent {
    userId: ID!
    companyId: ID!
  }

  type EntityChangedEvent {
    companyId: ID!
    entityType: String!
    entityId: ID!
    action: String!
    updatedAt: String!
  }

  # ─── Record locking ("someone else is editing this") ────────────────────────

  type RecordLock {
    entityType: String!
    entityId: ID!
    lockedBy: ID!
    lockedByName: String!
    lockedAt: String!
    lockedByMe: Boolean!
  }

  type LockChangedEvent {
    entityType: String!
    entityId: ID!
    lock: RecordLock
  }

  extend type Query {
    "Current lock on a record, or null if unlocked/expired. entityType is free-form (e.g. 'journal_entry', 'purchase_order', 'project_contract', 'project_variation_order')."
    recordLock(entityType: String!, entityId: ID!): RecordLock
  }

  extend type Mutation {
    "Acquire the edit lock. Fails if someone else already holds a non-expired lock; succeeds (taking over) if the record is unlocked or the existing lock is stale."
    acquireLock(entityType: String!, entityId: ID!): RecordLock!
    "Keep an already-held lock alive. Call every ~20s while the editor stays open."
    heartbeatLock(entityType: String!, entityId: ID!): Boolean!
    "Explicitly release a lock you hold (navigating away, closing the editor, saving)."
    releaseLock(entityType: String!, entityId: ID!): Boolean!
  }

  type Subscription {
    "Fires when a session is created or revoked. Pass userId to scope to one user; omit to hear about all users (e.g. an admin list view)."
    sessionsChanged(userId: ID): SessionsChangedEvent!
    "Fires whenever the worker finishes an outbox processing cycle that changed something, or an admin retries/dismisses/resets an event."
    outboxUpdated: OutboxUpdatedEvent!
    "Fires when an admin saves a user's permissions for a company. Scoped to the affected user so their client can refresh without a logout/login."
    permissionsChanged(userId: ID!): PermissionsChangedEvent!
    "Generic live-update signal for a given company + entity type (e.g. 'purchase_order', 'project', 'vendor'). Payload is signal-only — clients refetch their own query on receipt."
    entityChanged(companyId: ID!, entityType: String!): EntityChangedEvent!
    "Fires when a record's edit lock is acquired, released, or expires. lock is null when the record just became unlocked."
    lockChanged(entityType: String!, entityId: ID!): LockChangedEvent!
  }

  # Factory jobs (playbook #175, migration 353): the factory's side of a factory_job requisition the requester has approved.
  type FactoryJobLine {
    id: ID!
    line_number: Int
    description: String
    product_name: String
    sku: String
    uom: String
    qty: String!
  }

  type FactoryJobStockUse {
    id: ID!
    description: String
    uom: String
    qty: String!
    unit_cost: String!
    currency_code: String!
    source_location_name: String
  }

  type RequisitionFactoryJobRef {
    id: ID!
    job_number: String!
    status: String!
  }

  type FactoryJobRequisition {
    id: ID!
    requisition_number: String!
    status: String!
    line_count: Int!
    created_at: String
  }

  type FactoryJob {
    id: ID!
    job_number: String!
    # pending_approval | approved | done | returned
    status: String!
    requisition_id: ID!
    requisition_number: String
    requester_company_id: ID!
    requester_company_name: String
    factory_company_id: ID!
    project_code: String
    project_name: String
    reason: String
    organizer_name: String
    decided_by_name: String
    decided_at: String
    returned_reason: String
    # Retired (playbook #212): accepting a job no longer makes a requisition. Kept so an older browser tab still validates.
    mirror_requisition_id: ID
    mirror_requisition_number: String
    mirror_requisition_status: String
    # The factory's requisitions raised for this job. Empty for the requester, who does not see the factory's buying.
    requisitions: [FactoryJobRequisition!]!
    done_by_name: String
    done_at: String
    created_at: String!
    # whether the caller may approve, return and finish it (decided on the server)
    caller_can_manage: Boolean!
    lines: [FactoryJobLine!]
    stock_use: [FactoryJobStockUse!]
    # The invoice to the requester (slice 4): the factory sees it from the moment the job is done; the requester only once it is issued.
    invoice: FactoryJobInvoice
  }

  type FactoryJobInvoiceLine {
    id: ID!
    # stock | purchase
    kind: String!
    description: String
    uom: String
    qty: String!
    unit_cost: String
    cost_amount: String!
    currency_code: String!
  }

  type FactoryJobInvoiceTotal {
    currency_code: String!
    cost: String!
    markup: String!
    total: String!
    # the markup as a percentage of this currency's cost (worked out on the server, for display)
    markup_pct: String
    # in 'total' mode, the final total factory finance typed for this currency
    set_total: String
  }

  input FactoryJobInvoiceTotalInput {
    currencyCode: String!
    total: String!
  }

  type FactoryJobInvoiceTransaction {
    id: ID!
    reference: String
    currency_code: String!
    amount: String!
    status: String!
  }

  type FactoryJobInvoice {
    id: ID!
    invoice_number: String!
    # draft | issued | accepted
    status: String!
    job_id: ID!
    job_number: String
    # one percentage on the whole invoice; null until factory finance sets it
    markup_pct: String
    # percent | total: how the markup was given (one percentage, or a final total per currency)
    markup_mode: String!
    # whether the markup is decided (a percentage, 0 included, or a total for every currency): what issuing needs
    markup_set: Boolean!
    rejected_reason: String
    rejected_at: String
    issued_at: String
    accepted_at: String
    # decided on the server: factory finance may set the markup and issue a draft; the requester's finance may accept or reject an issued one
    caller_can_edit: Boolean!
    caller_can_decide: Boolean!
    lines: [FactoryJobInvoiceLine!]!
    totals: [FactoryJobInvoiceTotal!]!
    transactions: [FactoryJobInvoiceTransaction!]!
  }

  extend type Query {
    "The factory's jobs (members of the factory company only), newest first; optionally one status."
    factoryJobs(status: String): [FactoryJob!]!
    "One job: for the factory's people and, read only, for the requester's."
    factoryJob(id: ID!): FactoryJob
    "The live job of a factory job requisition (or its latest returned one), for either company's people."
    factoryJobForRequisition(requisitionId: ID!): FactoryJob
    "The invoice of a done job: the factory sees it always, the requester only once it is issued."
    factoryJobInvoice(jobId: ID!): FactoryJobInvoice
  }

  extend type Mutation {
    "The factory accepts a job. Whatever must be bought becomes the factory's own requisition."
    approveFactoryJob(id: ID!): FactoryJob!
    "The factory sends a job it has not accepted back to the requester's organizer review, with a reason."
    returnFactoryJob(id: ID!, reason: String!): FactoryJob!
    "The factory finishes the work: the stock it used leaves its shelves, the requisition completes and a draft invoice to the requester is made."
    completeFactoryJob(id: ID!): FactoryJob!
    "Factory finance sets the one markup percent on a draft invoice (0 for none)."
    setFactoryJobInvoiceMarkup(id: ID!, markupPct: String!): FactoryJobInvoice!
    "Factory finance sets the FINAL TOTAL of every currency on a draft invoice instead of a percentage; none may be below its cost."
    setFactoryJobInvoiceTotals(id: ID!, totals: [FactoryJobInvoiceTotalInput!]!): FactoryJobInvoice!
    "Factory finance issues a draft invoice to the requester."
    issueFactoryJobInvoice(id: ID!): FactoryJobInvoice!
    "The requester accepts an issued invoice: one inter-company transaction per currency, tagged to its project."
    acceptFactoryJobInvoice(id: ID!): FactoryJobInvoice!
    "The requester rejects an issued invoice with a reason; it goes back to factory finance as a draft."
    rejectFactoryJobInvoice(id: ID!, reason: String!): FactoryJobInvoice!
  }
`
