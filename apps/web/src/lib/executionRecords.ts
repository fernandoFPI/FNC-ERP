// The search over the record lists of the Execution tab (RFIs, site instructions, inspection requests, NCRs, HSE records), playbook #134.
// A record matches when every word typed is found in its number or its title/subject, in any order, ignoring case and accents on
// the Latin letters. An empty box matches everything. Pure, so one test file pins it.

const normalise = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = normalise(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = normalise(fields.filter((f): f is string => typeof f === 'string').join(' '))
  return words.every((w) => haystack.includes(w))
}
