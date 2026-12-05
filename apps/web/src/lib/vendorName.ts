// Two vendors count as the same supplier when their names match ignoring capital letters and extra spaces. This is the
// page's copy of the rule the gateway enforces (services/gateway/src/lib/vendorName.ts), used only to offer "use the vendor
// that already exists" before a create is refused (playbook #154); the server stays the authority.

export function normalizeVendorName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

type NamedVendor = { id: string; name: string; is_active?: boolean | null }

/** The ACTIVE vendor that already uses this name, if any (a deactivated one does not count). */
export function findExistingVendor<T extends NamedVendor>(vendors: readonly T[], name: string): T | undefined {
  const wanted = normalizeVendorName(name)
  if (wanted === '') return undefined
  return vendors.find((v) => v.is_active !== false && normalizeVendorName(v.name) === wanted)
}
