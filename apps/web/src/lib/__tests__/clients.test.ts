import { describe, it, expect } from 'vitest'
import {
  clientMatchesSearch,
  findDuplicateClient,
  normalizeClientName,
  phoneAndEmail,
  pickableClients,
  pickableContacts,
  type ClientRecord,
} from '../clients'

const mk = (id: string, name: string, over: Partial<ClientRecord> = {}): ClientRecord => ({
  id,
  name,
  isActive: true,
  ...over,
})

describe('normalizeClientName', () => {
  it('ignores capitals and runs of spaces, as the server does', () => {
    expect(normalizeClientName('  Total   Energies ')).toBe('total energies')
    expect(normalizeClientName('TOTAL\tENERGIES')).toBe('total energies')
  })
})

describe('findDuplicateClient', () => {
  const list = [mk('1', 'Total Energies'), mk('2', 'Old Co', { isActive: false }), mk('3', 'DNO')]

  it('finds the active client that already has the name, in any capitals or spacing', () => {
    expect(findDuplicateClient('total  energies', list)?.id).toBe('1')
    expect(findDuplicateClient(' DNO ', list)?.id).toBe('3')
  })

  it('does not count a deactivated client, a different name or an empty name', () => {
    expect(findDuplicateClient('old co', list)).toBeNull()
    expect(findDuplicateClient('Total Energies Iraq', list)).toBeNull()
    expect(findDuplicateClient('   ', list)).toBeNull()
  })

  it('does not count the client that is being edited', () => {
    expect(findDuplicateClient('total energies', list, '1')).toBeNull()
    expect(findDuplicateClient('dno', list, '1')?.id).toBe('3')
  })
})

describe('pickableClients', () => {
  const list = [
    mk('1', 'zeta'),
    mk('2', 'Alpha'),
    mk('3', 'Off', { isActive: false }),
    mk('4', 'beta'),
  ]

  it('is the active clients, A to Z ignoring capitals', () => {
    expect(pickableClients(list, '').map((c) => c.name)).toEqual(['Alpha', 'beta', 'zeta'])
  })

  it('keeps the client the project is already linked to, even when switched off', () => {
    expect(pickableClients(list, '3').map((c) => c.name)).toEqual(['Alpha', 'beta', 'Off', 'zeta'])
  })

  it('does not change the list it was given', () => {
    const copy = list.map((c) => c.id)
    pickableClients(list, '')
    expect(list.map((c) => c.id)).toEqual(copy)
  })
})

describe('pickableContacts', () => {
  const client = mk('1', 'A', {
    contacts: [
      { id: 'a', clientId: '1', name: 'Active', isActive: true },
      { id: 'b', clientId: '1', name: 'Gone', isActive: false },
    ],
  })

  it('is the active contacts, plus the one already chosen', () => {
    expect(pickableContacts(client, '').map((k) => k.id)).toEqual(['a'])
    expect(pickableContacts(client, 'b').map((k) => k.id)).toEqual(['a', 'b'])
  })

  it('is empty for no client or a client with no contacts', () => {
    expect(pickableContacts(null, '')).toEqual([])
    expect(pickableContacts(mk('2', 'B'), '')).toEqual([])
  })
})

describe('clientMatchesSearch', () => {
  const c = mk('1', 'TotalEnergies', {
    legalName: 'Total EP Iraq',
    city: 'Erbil',
    contacts: [{ id: 'k', clientId: '1', name: 'Farah Kamil', isActive: true }],
  })

  it('matches the name, legal name, city and a contact, ignoring capitals', () => {
    for (const q of ['total', 'EP IRAQ', 'erbil', 'farah'])
      expect(clientMatchesSearch(c, q), q).toBe(true)
  })

  it('matches everything on an empty search and nothing on a stranger', () => {
    expect(clientMatchesSearch(c, '')).toBe(true)
    expect(clientMatchesSearch(c, '   ')).toBe(true)
    expect(clientMatchesSearch(c, 'basra')).toBe(false)
  })

  it('searching a client with no details does not fail', () => {
    expect(clientMatchesSearch(mk('2', 'DNO'), 'erbil')).toBe(false)
  })
})

describe('phoneAndEmail', () => {
  it('joins them with a dash for what is missing', () => {
    expect(phoneAndEmail({ phone: '1', email: 'a@b.co' })).toBe('1 / a@b.co')
    expect(phoneAndEmail({ phone: null, email: undefined })).toBe('— / —')
    expect(phoneAndEmail({ phone: '  ', email: 'a@b.co' })).toBe('— / a@b.co')
  })
})
