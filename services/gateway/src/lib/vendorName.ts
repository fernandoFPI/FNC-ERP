// One vendor, one record (playbook #154).
//
// A child purchase order is made per vendor RECORD (forkChildPurchaseOrders groups by vendor_id), so two records with the
// same name split what is one supplier into several purchase orders (AW-REQ-2026-0132: three "asnkar" records, three POs,
// all USD). Nothing stopped a second record with the same name, so creating and renaming a vendor now refuse a name an
// ACTIVE vendor of the same company already has. Names are compared the way a person reads them: ignoring capital letters
// and extra spaces. A deactivated vendor does not count (a supplier may be set up again), and a vendor that already shares
// its name with another one can still be edited as long as its own name is not changed, so the existing duplicates are not
// locked out of normal edits while they wait to be merged.
import { query } from '@fnc-erp/db'

const NORMALISED = (param: string) => `lower(regexp_replace(btrim(${param}), '[[:space:]]+', ' ', 'g'))`

/** The stored name of the vendor that already uses this name, or null when the name is free. */
export async function findVendorNameConflict(
  companyId: string,
  name: string,
  exceptVendorId?: string,
): Promise<string | null> {
  const r = await query<{ name: string }>(
    `SELECT v.name FROM vendors v
      WHERE v.company_id = $1 AND v.is_active
        AND ${NORMALISED('v.name')} = ${NORMALISED('$2::text')}
        AND ($3::uuid IS NULL OR v.id <> $3::uuid)
        AND NOT ($3::uuid IS NOT NULL AND EXISTS (
              SELECT 1 FROM vendors me
               WHERE me.id = $3::uuid AND me.company_id = $1 AND ${NORMALISED('me.name')} = ${NORMALISED('$2::text')}))
      ORDER BY v.created_at
      LIMIT 1`,
    [companyId, name, exceptVendorId ?? null],
  )
  return r.rows[0]?.name ?? null
}

export function vendorNameTakenMessage(existingName: string): string {
  return `A vendor named "${existingName}" already exists. Select it from the list instead, or use a different name if this is another supplier.`
}

/** Throws the plain message when the name belongs to another active vendor of the company. */
export async function assertVendorNameFree(
  companyId: string,
  name: unknown,
  exceptVendorId?: string,
): Promise<void> {
  if (typeof name !== 'string' || name.trim() === '') return // a missing name is the database's to refuse
  const existing = await findVendorNameConflict(companyId, name, exceptVendorId)
  if (existing !== null) throw new Error(vendorNameTakenMessage(existing))
}
