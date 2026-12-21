// Clients: one shared list for the group (migration 358, playbook #189). Small pure helpers shared by the Clients pages
// and the client picker of the project form.

export interface ClientContactRecord {
  id: string
  clientId: string
  name: string
  role?: string | null
  email?: string | null
  phone?: string | null
  isActive: boolean
}

export interface ClientRecord {
  id: string
  name: string
  legalName?: string | null
  taxId?: string | null
  address?: string | null
  city?: string | null
  countryCode?: string | null
  phone?: string | null
  email?: string | null
  notes?: string | null
  isActive: boolean
  projectCount?: number
  contactCount?: number
  contacts?: ClientContactRecord[]
}

/** A name the way a person compares it: capitals and runs of spaces do not matter (the server rule). */
export const normalizeClientName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The ACTIVE client that already owns this name, if any, so the form can say so while the name is being typed. The
 * server and the database refuse it too; this only saves the round trip. `exceptId` is the client being edited.
 */
export function findDuplicateClient(
  name: string,
  clients: readonly ClientRecord[],
  exceptId?: string,
): ClientRecord | null {
  const key = normalizeClientName(name)
  if (!key) return null
  return (
    clients.find((c) => c.isActive && c.id !== exceptId && normalizeClientName(c.name) === key) ??
    null
  )
}

/** The clients the picker may offer: the active ones, plus the one the project is already linked to (even if switched off). */
export function pickableClients(
  clients: readonly ClientRecord[],
  currentId: string,
): ClientRecord[] {
  return clients
    .filter((c) => c.isActive || c.id === currentId)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The contacts of a client the picker may offer: the active ones, plus the one already chosen. */
export function pickableContacts(
  client: ClientRecord | null | undefined,
  currentId: string,
): ClientContactRecord[] {
  return (client?.contacts ?? []).filter((k) => k.isActive || k.id === currentId)
}

/** What a client's list row matches against when someone searches (the server searches the same four things). */
export function clientMatchesSearch(client: ClientRecord, search: string): boolean {
  const q = search.trim().toLowerCase()
  if (!q) return true
  return (
    client.name.toLowerCase().includes(q) ||
    (client.legalName ?? '').toLowerCase().includes(q) ||
    (client.city ?? '').toLowerCase().includes(q) ||
    (client.contacts ?? []).some((k) => k.name.toLowerCase().includes(q))
  )
}

/** The text, or a dash when it is missing or blank. */
export function orDash(value: string | null | undefined): string {
  const v = value?.trim()
  return v ? v : '—'
}

/** "+964 750 ... / ops@x" with a dash for what is missing. */
export function phoneAndEmail(c: Pick<ClientRecord, 'phone' | 'email'>): string {
  return `${orDash(c.phone)} / ${orDash(c.email)}`
}
