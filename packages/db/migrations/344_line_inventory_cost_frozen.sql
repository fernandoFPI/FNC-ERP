BEGIN;

-- The "Inventory cost" column on a requisition or purchase order line was a live read of the product's own Cost
-- (products.standard_cost). When an item is bought and received, that Cost is updated, so the figure on an
-- ALREADY APPROVED requisition changed under the people reading it. It is now frozen on the line at approval:
--   approved_inventory_cost           the product's Cost at that moment (NULL = no cost was recorded then)
--   approved_inventory_cost_currency  its currency (NULL = the cost had no currency)
--   inventory_cost_frozen_at          when it was frozen. NULL means "not frozen": the line still reads the live Cost
--                                     (every line before approval, and approved lines that could not be rebuilt).
-- A separate marker is needed because "no cost recorded at approval" is a real frozen answer (NULL cost), which a
-- NULL cost column alone could not tell apart from "never frozen".
ALTER TABLE po_lines
  ADD COLUMN IF NOT EXISTS approved_inventory_cost NUMERIC(20,4),
  ADD COLUMN IF NOT EXISTS approved_inventory_cost_currency VARCHAR(3),
  ADD COLUMN IF NOT EXISTS inventory_cost_frozen_at TIMESTAMPTZ;

COMMIT;
