-- ── MIGRATION 363: CANCEL AND REJECT A VENDOR RETURN (playbook #210) ──────────
-- A vendor return could only be deleted while it was a draft. Once submitted it could only go forward (approve, credit), so a return
-- raised by mistake had no way out. Two new end states, kept as history instead of deleting the row:
--   cancelled: the person who raised it withdraws it (submitted, nothing was booked yet);
--   rejected:  the approver refuses it, with a reason.
-- Neither counts as returned (only approved and credited returns take value off a project or what a PO pays), and neither holds
-- received quantity back from a later return. Forward-only: the enum values stay for ever.

ALTER TYPE po_return_status ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TYPE po_return_status ADD VALUE IF NOT EXISTS 'rejected';

ALTER TABLE po_returns
  ADD COLUMN IF NOT EXISTS cancelled_by        UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
  ADD COLUMN IF NOT EXISTS rejected_by         UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS rejected_at         TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason    TEXT;
