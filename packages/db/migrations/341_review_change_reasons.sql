BEGIN;

-- Why the organizer made each change in the review (playbook #147). Every change the organizer makes while a requisition is in
-- Organizer Review (a purchase's quantity / price / currency / discount, a replaced receipt, an added item, items taken from stock
-- or bought items replaced by stock) needs a reason, and the approver reads it next to that change. A removed item keeps its reason
-- in requisition_review_removed_lines (migration 330), so it is not repeated here.
--
-- One row per change (a purchase edited twice has two reasons, newest last). target_id is the purchase's id for 'purchase_edit' and
-- 'receipt', and the line's id for 'line_added' and 'stock'. Like the removed lines, a reason stops counting (closed_at) when the
-- review ends and the purchase orders exist, so a later review never shows an old one.
CREATE TABLE IF NOT EXISTS requisition_review_change_reasons (
  id             UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  requisition_id UUID        NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
  kind           VARCHAR(20) NOT NULL CHECK (kind IN ('purchase_edit', 'receipt', 'line_added', 'stock')),
  target_id      UUID        NOT NULL,
  reason         TEXT        NOT NULL CHECK (btrim(reason) <> ''),
  created_by     UUID        REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_review_change_reasons_open
  ON requisition_review_change_reasons (requisition_id) WHERE closed_at IS NULL;

COMMIT;
