BEGIN;

-- The organizer can change the receipt photo of a purchase in the review (playbook #141). A changed receipt counts as a change a PO
-- Admin has to approve, like a changed price or quantity, so the purchase remembers that it happened and what the receipt was when
-- the review began. NULL = the receipt was not changed. Cleared when the review ends, like the review_original_* marks.
ALTER TABLE po_line_purchases
  ADD COLUMN IF NOT EXISTS review_receipt_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_receipt_changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  -- the file name of the receipt it had when the review began (kept across several changes), for the approver to read
  ADD COLUMN IF NOT EXISTS review_receipt_was TEXT;

COMMIT;
