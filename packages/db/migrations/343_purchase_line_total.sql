BEGIN;

-- A vendor often gives a TOTAL for a purchase that does not divide evenly by the quantity (67,000 for 30 pieces is 2,233.3333...).
-- The unit price is stored with four decimals, so quantity x price could never come back to exactly 67,000. The buyer can now type
-- the line total instead of the unit price: it is stored here as the exact money of the purchase (after any discount), and the unit
-- price becomes a derived, rounded reference. NULL means the buyer typed a unit price: the money is quantity x price, exactly as
-- before, so every purchase made before this column behaves unchanged.
ALTER TABLE po_line_purchases
  ADD COLUMN IF NOT EXISTS line_total NUMERIC(20,4);

ALTER TABLE po_line_purchases
  DROP CONSTRAINT IF EXISTS po_line_purchases_line_total_check;
ALTER TABLE po_line_purchases
  ADD CONSTRAINT po_line_purchases_line_total_check
  CHECK (line_total IS NULL OR line_total > 0);

-- A vendor return of a line that was bought for a typed total must take back exactly its share of that total, not quantity x a
-- rounded unit price. The column was GENERATED (quantity_returned x assessed_unit_price); it becomes a plain column that the
-- return writes itself. Existing rows keep the values they hold. A row inserted without a value (older code, a script) still gets
-- the old product through the trigger, so nothing that inserts return items can end up with a NULL.
ALTER TABLE po_return_items
  ALTER COLUMN line_total DROP EXPRESSION;

CREATE OR REPLACE FUNCTION po_return_items_default_line_total() RETURNS trigger AS $$
BEGIN
  IF NEW.line_total IS NULL THEN
    NEW.line_total := NEW.quantity_returned * NEW.assessed_unit_price;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_po_return_items_default_line_total ON po_return_items;
CREATE TRIGGER trg_po_return_items_default_line_total
  BEFORE INSERT ON po_return_items
  FOR EACH ROW EXECUTE FUNCTION po_return_items_default_line_total();

COMMIT;
