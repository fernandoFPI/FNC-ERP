-- Factory job invoices (playbook #168/#170, slice 4). When the factory marks a job done it drafts an invoice to the requesting company:
-- the stock it took (at the shelf's cost) and what it bought (at what was actually paid), everything included, plus ONE markup
-- percent on the whole invoice that factory finance sets before issuing it. The requester then accepts it (an inter-company
-- transaction per currency, both approvals given, tagged to the requester's project) or rejects it with a reason (back to draft).
--
--   draft     factory finance is reviewing; the markup is set here; a rejection by the requester returns it to this state
--   issued    waiting for the requester to accept or reject
--   accepted  the inter-company transactions exist (one per currency); the invoice is closed

CREATE TABLE IF NOT EXISTS factory_job_invoices (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number       VARCHAR(40) NOT NULL,
  job_id               UUID NOT NULL REFERENCES factory_jobs(id),
  factory_company_id   UUID NOT NULL REFERENCES companies(id),
  requester_company_id UUID NOT NULL REFERENCES companies(id),
  status               VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'accepted')),
  -- one percentage on the whole invoice; null until factory finance sets it (0 is a real answer: no markup)
  markup_pct           NUMERIC(7,4) CHECK (markup_pct IS NULL OR (markup_pct >= 0 AND markup_pct <= 100)),
  -- the requester's last rejection, kept while the invoice is back in draft
  rejected_reason      TEXT,
  rejected_by          UUID,
  rejected_at          TIMESTAMPTZ,
  issued_by            UUID,
  issued_at            TIMESTAMPTZ,
  accepted_by          UUID,
  accepted_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_job_invoices_job ON factory_job_invoices (job_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_job_invoices_number ON factory_job_invoices (factory_company_id, invoice_number);

-- What the invoice bills, at cost: a line is stock the factory used or one purchase it made. Each line is in its own currency
-- and nothing is converted; the markup and the totals are worked out per currency from these.
CREATE TABLE IF NOT EXISTS factory_job_invoice_lines (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id    UUID NOT NULL REFERENCES factory_job_invoices(id),
  kind          VARCHAR(20) NOT NULL CHECK (kind IN ('stock', 'purchase')),
  description   TEXT,
  uom           VARCHAR(30),
  qty           NUMERIC(20,4) NOT NULL,
  unit_cost     NUMERIC(20,4),
  cost_amount   NUMERIC(20,4) NOT NULL,
  currency_code VARCHAR(3) NOT NULL,
  stock_use_id  UUID,
  purchase_id   UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_factory_job_invoice_lines_invoice ON factory_job_invoice_lines (invoice_id);

-- The inter-company transaction an invoice makes says which invoice and which project it is for; posting tags the receiving side's
-- expense line with the project, so the cost reaches that project's cost ledger once Finance posts the journal.
ALTER TABLE interco_transactions ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id);
ALTER TABLE interco_transactions ADD COLUMN IF NOT EXISTS factory_job_invoice_id UUID REFERENCES factory_job_invoices(id);

INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator)
SELECT id, 'factory_job_invoice', 'FJI', 1, 4, true, '-'
FROM companies WHERE is_central_warehouse
ON CONFLICT (company_id, doc_type) DO NOTHING;
