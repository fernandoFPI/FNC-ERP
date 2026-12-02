// The city list of an expense claim is the company's branches (company_branches, which carry a name and a city). A branch is
// usually named after its city, so the name stands alone; when the two differ ("Main office" in "Erbil") both are shown, so
// the person picks a place and not an ambiguous label.
export function cityOptionLabel(branch: { name: string; city?: string | null }): string {
  const city = (branch.city ?? '').trim()
  if (city === '' || city.toLowerCase() === branch.name.trim().toLowerCase()) return branch.name
  return `${branch.name} — ${city}`
}
