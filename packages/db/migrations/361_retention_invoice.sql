-- 361: the retention held on invoices is billed later, on a retention invoice (playbook #196).
--
-- project_contracts.retention_due_days   how many days AFTER THE PROJECT CLOSES the retention falls due (NULL: no date set).
--                                        The due date is worked out on read from the project's closing day, never stored.
-- project_invoices.is_retention_invoice  this invoice bills retention held on earlier invoices of the contract.
-- project_invoices.retention_billed_invoice_id
--                                        on a SOURCE invoice: the retention invoice that billed its retention. NULL = still held.
--                                        Cleared again (ON DELETE SET NULL, and by void / cancel) so a voided retention invoice
--                                        frees the retention it billed.
ALTER TABLE project_contracts
  ADD COLUMN retention_due_days INTEGER
    CONSTRAINT project_contracts_retention_due_days_check
    CHECK (retention_due_days IS NULL OR (retention_due_days >= 0 AND retention_due_days <= 3650));

ALTER TABLE project_invoices
  ADD COLUMN is_retention_invoice BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN retention_billed_invoice_id UUID REFERENCES project_invoices(id) ON DELETE SET NULL,
  ADD CONSTRAINT project_invoices_retention_link_check
    CHECK (retention_billed_invoice_id IS NULL OR (retention_billed_invoice_id <> id AND NOT is_retention_invoice));

CREATE INDEX idx_project_invoices_retention_billed
  ON project_invoices(retention_billed_invoice_id) WHERE retention_billed_invoice_id IS NOT NULL;
CREATE INDEX idx_project_invoices_retention_invoice
  ON project_invoices(contract_id) WHERE is_retention_invoice;
