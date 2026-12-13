-- Factory job requisitions (playbook #168 follow-up, slice 2a).
-- A requisition with purpose 'factory_job' is filed by Al Watanyia or Nishtimani Yakam (company_id)
-- and fulfilled by the central-warehouse company (fulfilling_company_id, Nishtimani Factory).
-- Factory users do the inventory check and the pricing steps before the requester's approval.
-- Additive and nullable: every existing requisition is unchanged (fulfilling_company_id IS NULL).

ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS fulfilling_company_id UUID REFERENCES companies(id);

-- A factory job names its fulfilling company, no other purpose may, and it is never the requester itself.
ALTER TABLE requisitions DROP CONSTRAINT IF EXISTS requisitions_factory_job_shape_check;
ALTER TABLE requisitions
  ADD CONSTRAINT requisitions_factory_job_shape_check CHECK (
    (purpose = 'factory_job' AND fulfilling_company_id IS NOT NULL AND fulfilling_company_id <> company_id)
    OR (COALESCE(purpose, '') <> 'factory_job' AND fulfilling_company_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS idx_requisitions_fulfilling_company
  ON requisitions (fulfilling_company_id)
  WHERE fulfilling_company_id IS NOT NULL;
