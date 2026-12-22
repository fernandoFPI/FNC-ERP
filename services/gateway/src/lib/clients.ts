// Clients: one shared list for the group (migration 358, playbook #189).
//
// Rules in one place so the resolvers and the tests share them: what a client or a contact may hold, how a name is
// compared, which client already owns a name, and the one SELECT every reader of a client uses.
import { query } from '@fnc-erp/db'

const NORMALISED = (param: string) => `lower(regexp_replace(btrim(${param}), '[[:space:]]+', ' ', 'g'))`

/** The stored name of the ACTIVE client that already uses this name, or null when it is free. */
export async function findClientNameConflict(name: string, exceptClientId?: string): Promise<string | null> {
  const r = await query<{ name: string }>(
    `SELECT c.name FROM clients c
      WHERE c.is_active
        AND ${NORMALISED('c.name')} = ${NORMALISED('$1::text')}
        AND ($2::uuid IS NULL OR c.id <> $2::uuid)
      ORDER BY c.created_at
      LIMIT 1`,
    [name, exceptClientId ?? null],
  )
  return r.rows[0]?.name ?? null
}

export function clientNameTakenMessage(existingName: string): string {
  return `A client named "${existingName}" already exists. Select it from the list instead, or use a different name if this is another client.`
}

/** Throws the plain message when the name belongs to another active client. */
export async function assertClientNameFree(name: unknown, exceptClientId?: string): Promise<void> {
  if (typeof name !== 'string' || name.trim() === '') return // a missing name is refused by the input check
  const existing = await findClientNameConflict(name, exceptClientId)
  if (existing !== null) throw new Error(clientNameTakenMessage(existing))
}

// ── input ──────────────────────────────────────────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>

const CLIENT_FIELDS = {
  name: { column: 'name', max: 255, required: true, label: 'The name' },
  legalName: { column: 'legal_name', max: 255, label: 'The legal name' },
  taxId: { column: 'tax_id', max: 100, label: 'The tax ID' },
  address: { column: 'address', max: 1000, label: 'The address' },
  city: { column: 'city', max: 100, label: 'The city' },
  countryCode: { column: 'country_code', max: 2, label: 'The country code', upper: true },
  phone: { column: 'phone', max: 50, label: 'The phone' },
  email: { column: 'email', max: 255, label: 'The email', email: true },
  notes: { column: 'notes', max: 2000, label: 'The notes' },
} as const

const CONTACT_FIELDS = {
  name: { column: 'name', max: 255, required: true, label: 'The contact name' },
  role: { column: 'role', max: 100, label: 'The role' },
  email: { column: 'email', max: 255, label: 'The email', email: true },
  phone: { column: 'phone', max: 50, label: 'The phone' },
} as const

type FieldSpec = {
  column: string
  max: number
  label: string
  required?: boolean
  upper?: boolean
  email?: boolean
}

export interface ClientColumns {
  /** column -> value, only for the keys the input mentioned. null clears an optional text. */
  values: Record<string, string | boolean | null>
}

function clean(spec: FieldSpec, raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') throw new Error(`${spec.label} must be text`)
  let v = raw.trim().replace(/[ \t]+/g, ' ')
  if (spec.upper) v = v.toUpperCase()
  if (v === '') return null
  // Counted as a person sees them (an Arabic letter or an emoji is one), like the invoice description rule.
  const length = Array.from(v).length
  if (length > spec.max) {
    throw new Error(`${spec.label} is ${length} characters, the limit is ${spec.max}. Please shorten it.`)
  }
  if (spec.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error(`${spec.label} is not a valid email address`)
  if (spec.column === 'country_code' && !/^[A-Z]{2}$/.test(v)) {
    throw new Error('The country code must be a 2-letter ISO code (for example IQ, US)')
  }
  return v
}

function normalise(
  fields: Record<string, FieldSpec>,
  input: Row,
  creating: boolean,
): ClientColumns {
  const values: Record<string, string | boolean | null> = {}
  for (const [key, spec] of Object.entries(fields)) {
    if (!(key in input)) {
      if (creating && spec.required) throw new Error(`${spec.label} is required`)
      continue
    }
    const v = clean(spec, input[key])
    if (v === null && spec.required) throw new Error(`${spec.label} is required`)
    values[spec.column] = v
  }
  if ('isActive' in input) {
    if (typeof input.isActive !== 'boolean') throw new Error('isActive must be true or false')
    values.is_active = input.isActive
  }
  return { values }
}

/** A client input made ready to store. On create the name is required; on update a key left out is unchanged. */
export const normalizeClientInput = (input: Row, creating: boolean) =>
  normalise(CLIENT_FIELDS as unknown as Record<string, FieldSpec>, input, creating)

export const normalizeContactInput = (input: Row, creating: boolean) =>
  normalise(CONTACT_FIELDS as unknown as Record<string, FieldSpec>, input, creating)

// ── reading ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Every reader of a client uses this SELECT, so the project and contact counts cannot differ between the list and the
 * page. The list is shared by the whole group, but a client's PROJECT COUNT is the caller's company's only: nobody
 * learns from it what another company works on. Parameters: $1 = the caller's company id.
 */
export const CLIENT_SELECT = `
  SELECT c.*,
         (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id AND p.company_id = $1)::int AS project_count,
         (SELECT COUNT(*) FROM client_contacts k WHERE k.client_id = c.id AND k.is_active)::int AS contact_count
    FROM clients c`

export function clientRowToGQL(row: Row) {
  return {
    id: row.id,
    name: row.name,
    legalName: row.legal_name ?? null,
    taxId: row.tax_id ?? null,
    address: row.address ?? null,
    city: row.city ?? null,
    countryCode: row.country_code ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    notes: row.notes ?? null,
    isActive: row.is_active === true,
    projectCount: Number(row.project_count ?? 0),
    contactCount: Number(row.contact_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function contactRowToGQL(row: Row) {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    role: row.role ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    isActive: row.is_active === true,
  }
}
