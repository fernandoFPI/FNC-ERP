-- Conversation phase 2b (CONVERSATION_PLAN.md): files on a conversation message.
--
-- A file attached to a message is a document_attachments row of entity type 'document_message' whose entity_id is the
-- message (document_messages.id, which has no foreign key here because document_attachments is polymorphic). The list below
-- is the one of migration 321 (the latest writer of this constraint, 348 does not touch it) plus the new value. Playbook #20.
-- Attaching and listing for this type go only through the conversation resolvers, never the generic attach routes: those
-- check no access beyond the company, and a message must stay as it was sent.
ALTER TABLE document_attachments DROP CONSTRAINT document_attachments_entity_type_check;
ALTER TABLE document_attachments ADD CONSTRAINT document_attachments_entity_type_check
  CHECK (entity_type IN (
    'purchase_order', 'po_receipt', 'project_contract', 'project_invoice', 'project',
    'vendor', 'employee', 'payroll_run', 'manufacturing_order', 'rental_contract',
    'interco_transaction', 'po_return', 'rfq_phase', 'rfi', 'submittal',
    'site_instruction', 'inspection_request', 'ncr', 'hse_record', 'transmittal',
    'bid_deliverable', 'bid_package_technical', 'bid_package_commercial',
    'bid_package_cost_analysis', 'bid_package_clarifications',
    'handover_cert', 'material_issue', 'tq', 'po_line_purchase', 'daily_report',
    'expense_claim', 'expense_claim_line', 'journal_entry', 'document_message'
  ));
