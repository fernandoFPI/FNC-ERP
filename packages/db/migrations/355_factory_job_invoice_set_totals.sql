-- Factory job invoices: a markup can also be given as the FINAL TOTAL per currency (playbook #181), not only as one percentage.
--
--   percent  (default, as before) one percentage on the whole invoice (markup_pct)
--   total    factory finance types the final total for each currency of the invoice; it can never be below that currency's cost,
--            and the markup is the difference. The rows below hold those totals.
--
-- Nothing is converted between currencies, so a fixed value is one figure per currency. Existing invoices stay on 'percent'.

ALTER TABLE factory_job_invoices
  ADD COLUMN IF NOT EXISTS markup_mode VARCHAR(10) NOT NULL DEFAULT 'percent' CHECK (markup_mode IN ('percent', 'total'));

CREATE TABLE IF NOT EXISTS factory_job_invoice_set_totals (
  invoice_id    UUID NOT NULL REFERENCES factory_job_invoices(id) ON DELETE CASCADE,
  currency_code VARCHAR(3) NOT NULL,
  total_amount  NUMERIC(20,4) NOT NULL CHECK (total_amount >= 0),
  PRIMARY KEY (invoice_id, currency_code)
);
