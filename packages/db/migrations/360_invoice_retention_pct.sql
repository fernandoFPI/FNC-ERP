-- Retention moves from the contract to the invoice (playbook #195).
--
-- Before, a project contract carried a retention % (a field of its form, its Revise form and the contract card), but the
-- invoices made through the app were always saved with retention 0, so the contract's figure changed nothing; production had
-- no invoice with retention and 17 draft contracts showing 10% only because the form pre-filled it. Now each invoice carries
-- its OWN retention percentage, set when it is created and editable on the invoice: retention = (gross - discount) x percent,
-- and the amount payable is the base minus the retention. The percentage is stored as a fraction (0.10 = 10%), like the
-- withholding tax rate. Existing invoices stay at 0. The contract's own retention_pct column is left in place (migrations are
-- forward-only) but nothing writes or shows it any more.
ALTER TABLE project_invoices
  ADD COLUMN retention_pct NUMERIC(5,4) NOT NULL DEFAULT 0
    CONSTRAINT project_invoices_retention_pct_check CHECK (retention_pct >= 0 AND retention_pct <= 1);
