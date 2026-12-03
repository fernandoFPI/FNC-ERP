// The "Inventory cost" of a requisition or purchase order line, frozen at approval (migration 344, playbook #152).
//
// It used to be a live read of the product's own Cost, so buying and receiving the item changed the figure on a requisition that was
// already approved. Now: before approval a line still follows the product (the figure is a reference while the requisition is being
// worked on), and approval writes the Cost onto the line (`approved_inventory_cost`, with its currency and `inventory_cost_frozen_at`).
// A line that was never frozen (before approval, or approved before this existed and not rebuilt) keeps reading the live Cost.
//
// ONE place for the SQL, so the two line builders (purchase order lines, requisition lines) and every writer agree.

/**
 * The two SELECT expressions for a line aliased `line` joined to its product aliased `product`: the frozen value when the line was
 * frozen (even when it is NULL: "no cost was recorded at approval" is an answer), else the live Cost. A recorded cost of 0 is
 * "no cost" (a deliberate reset), so it comes back as NULL, exactly as before.
 */
export function inventoryCostSelectSql(line = 'pol', product = 'p'): string {
  return `CASE WHEN ${line}.inventory_cost_frozen_at IS NOT NULL
            THEN ${line}.approved_inventory_cost ELSE NULLIF(${product}.standard_cost, 0) END AS inventory_cost,
          CASE WHEN ${line}.inventory_cost_frozen_at IS NOT NULL
            THEN ${line}.approved_inventory_cost_currency ELSE ${product}.cost_currency END AS inventory_cost_currency`
}

/**
 * Freezes the Cost of every catalog line of a requisition that is not frozen yet, at this moment. Idempotent: a line already frozen
 * is left as it is (an approval, or a second path, never overwrites what was frozen first). A custom line has no product and no
 * cost to freeze. Run inside the approval's own transaction.
 */
export const FREEZE_REQUISITION_INVENTORY_COST_SQL = `UPDATE po_lines pol
     SET approved_inventory_cost = NULLIF(p.standard_cost, 0),
         approved_inventory_cost_currency = p.cost_currency,
         inventory_cost_frozen_at = NOW()
    FROM products p
   WHERE pol.requisition_id = $1 AND pol.product_id = p.id AND pol.inventory_cost_frozen_at IS NULL`

/**
 * The same for ONE line (an item the organizer adds in a review after approval): it is frozen when it is added. Deliberately not the
 * requisition-wide statement, which would also freeze older approved lines that could not be rebuilt at the Cost of today.
 */
export const FREEZE_LINE_INVENTORY_COST_SQL = `UPDATE po_lines pol
     SET approved_inventory_cost = NULLIF(p.standard_cost, 0),
         approved_inventory_cost_currency = p.cost_currency,
         inventory_cost_frozen_at = NOW()
    FROM products p
   WHERE pol.id = $1 AND pol.product_id = p.id AND pol.inventory_cost_frozen_at IS NULL`
