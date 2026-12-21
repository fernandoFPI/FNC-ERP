// Linking a project to a client (migration 358, playbook #189).
//
// A project keeps BOTH the link (client_id, client_contact_id) and the text it always had (client_name,
// client_contact). When a client is chosen the server fills the text from the client and its contact itself, never from
// what the browser sent, so the saved name always says what the link says at that moment; renaming the client later does
// not rewrite old projects or printed invoices. A project that is never linked keeps its typed text exactly as before.
import { query } from '@fnc-erp/db'

type Row = Record<string, unknown>

export interface ProjectClientChange {
  /** Change client_id and client_contact_id (to the values below, which may be null). */
  setLink: boolean
  clientId: string | null
  contactId: string | null
  /** Replace the saved client_name / client_contact text with the snapshot below. */
  setNameText: boolean
  clientName: string | null
  setContactText: boolean
  clientContact: string | null
}

export const NO_PROJECT_CLIENT_CHANGE: ProjectClientChange = {
  setLink: false,
  clientId: null,
  contactId: null,
  setNameText: false,
  clientName: null,
  setContactText: false,
  clientContact: null,
}

export interface CurrentProjectClient {
  client_id: string | null
  client_contact_id: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const norm = (s: unknown) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

async function loadClient(id: string): Promise<{ id: string; name: string; is_active: boolean } | null> {
  if (!UUID.test(id)) return null
  const r = await query<{ id: string; name: string; is_active: boolean }>(
    `SELECT id, name, is_active FROM clients WHERE id = $1`,
    [id],
  )
  return r.rows[0] ?? null
}

async function loadContact(
  id: string,
  clientId: string,
): Promise<{ id: string; name: string; is_active: boolean } | null> {
  if (!UUID.test(id)) return null
  const r = await query<{ id: string; name: string; is_active: boolean }>(
    `SELECT id, name, is_active FROM client_contacts WHERE id = $1 AND client_id = $2`,
    [id, clientId],
  )
  return r.rows[0] ?? null
}

/**
 * What a create or update input does to a project's client, judged BEFORE anything is written.
 *
 *   * `clientId` given: link the project to that client (it must exist and be active, unless the project is already
 *     linked to it), with `clientContactId` (a contact OF THAT client, or none). The saved name and contact text are
 *     taken from the client and the contact.
 *   * `clientId: null`: unlink. The saved text is kept (it is what the project says about its client).
 *   * only `clientContactId`: change the contact of the client the project is linked to.
 *   * neither, but the typed `clientName` / `clientContact` of an older form: when the typed name is not the linked
 *     client's any more the project is no longer that client's, so the link is dropped (a typed contact that differs
 *     drops only the contact). Nothing in the typed text is touched.
 *   * nothing about the client: no change.
 */
export async function resolveProjectClientChange(
  input: Row,
  current: CurrentProjectClient | null,
): Promise<ProjectClientChange> {
  const hasClient = 'clientId' in input
  const hasContact = 'clientContactId' in input
  const clientId = input.clientId
  const contactId = input.clientContactId

  if (hasClient && clientId !== null && clientId !== undefined) {
    if (typeof clientId !== 'string') throw new Error('Client not found')
    const client = await loadClient(clientId)
    if (!client) throw new Error('Client not found')
    if (!client.is_active && current?.client_id !== client.id) {
      throw new Error(`The client "${client.name}" is deactivated, so a project cannot be linked to it`)
    }
    let contact: { id: string; name: string; is_active: boolean } | null = null
    if (contactId !== null && contactId !== undefined) {
      if (typeof contactId !== 'string') throw new Error('Contact not found for this client')
      contact = await loadContact(contactId, client.id)
      if (!contact) throw new Error('Contact not found for this client')
      const unchanged = current?.client_contact_id === contact.id && current.client_id === client.id
      if (!contact.is_active && !unchanged) {
        throw new Error(`The contact "${contact.name}" is deactivated, so it cannot be chosen`)
      }
    }
    return {
      setLink: true,
      clientId: client.id,
      contactId: contact?.id ?? null,
      setNameText: true,
      clientName: client.name,
      setContactText: true,
      clientContact: contact?.name ?? null,
    }
  }

  if (hasClient) {
    // clientId: null (or undefined sent as a key): unlink and keep the saved text.
    return { ...NO_PROJECT_CLIENT_CHANGE, setLink: true }
  }

  if (hasContact) {
    if (!current?.client_id) throw new Error('Choose a client first, then its contact')
    if (contactId === null || contactId === undefined) {
      return { ...NO_PROJECT_CLIENT_CHANGE, setLink: true, clientId: current.client_id, setContactText: true }
    }
    if (typeof contactId !== 'string') throw new Error('Contact not found for this client')
    const contact = await loadContact(contactId, current.client_id)
    if (!contact) throw new Error('Contact not found for this client')
    if (!contact.is_active && current.client_contact_id !== contact.id) {
      throw new Error(`The contact "${contact.name}" is deactivated, so it cannot be chosen`)
    }
    return {
      ...NO_PROJECT_CLIENT_CHANGE,
      setLink: true,
      clientId: current.client_id,
      contactId: contact.id,
      setContactText: true,
      clientContact: contact.name,
    }
  }

  // An older form (or a user who may not open the Clients list) typed the client instead of choosing it.
  if (current?.client_id) {
    const typedName = typeof input.clientName === 'string' ? input.clientName : null
    const typedContact = typeof input.clientContact === 'string' ? input.clientContact : null
    if (typedName !== null) {
      const linked = await loadClient(current.client_id)
      if (!linked || norm(typedName) !== norm(linked.name)) return { ...NO_PROJECT_CLIENT_CHANGE, setLink: true }
    }
    if (typedContact !== null && current.client_contact_id) {
      const c = await loadContact(current.client_contact_id, current.client_id)
      if (!c || norm(typedContact) !== norm(c.name)) {
        return { ...NO_PROJECT_CLIENT_CHANGE, setLink: true, clientId: current.client_id }
      }
    }
  }
  return NO_PROJECT_CLIENT_CHANGE
}
