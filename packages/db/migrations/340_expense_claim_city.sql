BEGIN;

-- City of an expense claim: the person filing picks one of their company's branches (company_branches, which carries the
-- city) on the New Requisition form (Purpose: Expense). Optional: NULL means "none chosen", which is every claim made
-- before this column existed. A branch deleted later clears the claim's city instead of blocking the delete.
ALTER TABLE expense_claims
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES company_branches(id) ON DELETE SET NULL;

COMMIT;
