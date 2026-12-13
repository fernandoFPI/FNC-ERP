-- Factory jobs (playbook #174/#175, slice 3). A requisition with purpose 'factory_job' (migration 352) that the requester has
-- approved becomes a job the FACTORY approves or returns on its own page. This table is the factory's side of it.
--
--   pending_approval  the requester approved; the factory has not decided
--   approved          the factory accepted; its own buying requisition (if anything must be bought) is mirror_requisition_id
--   done              the factory finished the work; stock it used is in factory_job_stock_use
--   returned          the factory sent it back to the requester's organizer review, with a reason (a later approval makes a new job)

-- the factory's job manager: approves and returns jobs, marks them done (held company-wide in the factory)
ALTER TABLE po_position_assignments DROP CONSTRAINT IF EXISTS po_position_assignments_position_check;
ALTER TABLE po_position_assignments
  ADD CONSTRAINT po_position_assignments_position_check
  CHECK (position IN (
    'store_keeper', 'store_pricing', 'procurement_officer',
    'procurement_2nd', 'po_admin', 'buyer', 'factory_job_manager'
  ));

CREATE TABLE IF NOT EXISTS factory_jobs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_number            VARCHAR(40) NOT NULL,
  requisition_id        UUID NOT NULL REFERENCES requisitions(id),
  requester_company_id  UUID NOT NULL REFERENCES companies(id),
  factory_company_id    UUID NOT NULL REFERENCES companies(id),
  status                VARCHAR(30) NOT NULL
    CHECK (status IN ('pending_approval', 'approved', 'done', 'returned')),
  -- who decided and when; plain ids, not foreign keys: a history outlives its people
  decided_by            UUID,
  decided_at            TIMESTAMPTZ,
  returned_reason       TEXT,
  -- the factory's own requisition for what it must buy (General Stock, delivered to its inventory); null when nothing is bought
  mirror_requisition_id UUID REFERENCES requisitions(id),
  done_by               UUID,
  done_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- one live job per requisition: a returned one stays as history and a new approval makes a new row
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_jobs_live_requisition
  ON factory_jobs (requisition_id) WHERE status <> 'returned';
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_jobs_number
  ON factory_jobs (factory_company_id, job_number);
CREATE INDEX IF NOT EXISTS idx_factory_jobs_factory_status
  ON factory_jobs (factory_company_id, status);

-- What the factory took from its own shelves for the job, written when it marks the job done: the quantity, the shelf's cost
-- and the stock move that took it, so the job invoice (slice 4) bills stock at what it cost.
CREATE TABLE IF NOT EXISTS factory_job_stock_use (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id             UUID NOT NULL REFERENCES factory_jobs(id),
  po_line_id         UUID REFERENCES po_lines(id) ON DELETE SET NULL,
  product_id         UUID,
  description        TEXT,
  uom                VARCHAR(30),
  qty                NUMERIC(20,4) NOT NULL CHECK (qty > 0),
  unit_cost          NUMERIC(20,4) NOT NULL,
  currency_code      VARCHAR(3) NOT NULL,
  source_location_id UUID,
  stock_move_id      UUID,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_factory_job_stock_use_job ON factory_job_stock_use (job_id);

-- numbering: FJ-<year>-NNNN for the factory (the central-warehouse company)
INSERT INTO document_sequences (company_id, doc_type, prefix, next_number, pad_length, year_in_number, separator)
SELECT id, 'factory_job', 'FJ', 1, 4, true, '-'
FROM companies WHERE is_central_warehouse
ON CONFLICT (company_id, doc_type) DO NOTHING;
