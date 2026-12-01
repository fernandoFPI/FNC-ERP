BEGIN;

-- "Assign to department" (playbook #143): before the final approval, a PO Admin / admin (requisitions) or an expense
-- approver (expense claims) may hand the document to ONE employee, who approves it first (or rejects it outright, which is the
-- ordinary rejection). When the employee approves it comes back to the admin approver for the final approve, which is blocked
-- while the review is pending. Same shape on both documents. NULL in both columns means "nobody assigned".
ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS dept_review_employee_id UUID REFERENCES employees(id),
  ADD COLUMN IF NOT EXISTS dept_review_status      VARCHAR(10),
  ADD COLUMN IF NOT EXISTS dept_review_assigned_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS dept_review_assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dept_review_decided_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dept_review_note        TEXT;

ALTER TABLE expense_claims
  ADD COLUMN IF NOT EXISTS dept_review_employee_id UUID REFERENCES employees(id),
  ADD COLUMN IF NOT EXISTS dept_review_status      VARCHAR(10),
  ADD COLUMN IF NOT EXISTS dept_review_assigned_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS dept_review_assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dept_review_decided_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dept_review_note        TEXT;

ALTER TABLE requisitions DROP CONSTRAINT IF EXISTS requisitions_dept_review_check;
ALTER TABLE requisitions
  ADD CONSTRAINT requisitions_dept_review_check
  CHECK (
    (dept_review_employee_id IS NULL AND dept_review_status IS NULL)
    OR (dept_review_employee_id IS NOT NULL AND dept_review_status IN ('pending', 'approved'))
  );

ALTER TABLE expense_claims DROP CONSTRAINT IF EXISTS expense_claims_dept_review_check;
ALTER TABLE expense_claims
  ADD CONSTRAINT expense_claims_dept_review_check
  CHECK (
    (dept_review_employee_id IS NULL AND dept_review_status IS NULL)
    OR (dept_review_employee_id IS NOT NULL AND dept_review_status IN ('pending', 'approved'))
  );

-- the assignee's worklist asks "what is waiting for me"
CREATE INDEX IF NOT EXISTS idx_requisitions_dept_review_employee
  ON requisitions (dept_review_employee_id) WHERE dept_review_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_expense_claims_dept_review_employee
  ON expense_claims (dept_review_employee_id) WHERE dept_review_status = 'pending';

COMMIT;
