// Projects > Clients > a client: new, or edit with its contacts (playbook #189).
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'
import ClientForm from '../ClientForm'

const mocks = vi.hoisted(() => ({
  client: null as unknown,
  list: [] as unknown[],
  perms: new Set<string>(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
}))
// The documents start with a shared fragment, so the operation is the definition of kind OperationDefinition.
interface Doc {
  definitions: { kind: string; name?: { value: string } }[]
}
const opName = (doc: Doc) =>
  doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    // A skipped query returns no data (the new-client page asks for no client).
    useQuery: (doc: Doc, opts?: { skip?: boolean }) =>
      opName(doc) === 'Client'
        ? { data: opts?.skip ? undefined : { client: mocks.client }, loading: false }
        : { data: { clients: mocks.list }, loading: false },
    useMutation: (doc: Doc) => {
      const name = opName(doc)
      const fn =
        name === 'CreateClient'
          ? mocks.createClient
          : name === 'UpdateClient'
            ? mocks.updateClient
            : name === 'CreateClientContact'
              ? mocks.createContact
              : mocks.updateContact
      return [fn, { loading: false }]
    },
  }
})
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: (key: string) => mocks.perms.has(key), isSystemLevel: false }),
}))

const FARAH = {
  id: 'k1',
  clientId: 'c1',
  name: 'Farah Kamil',
  role: 'Buyer',
  email: 'farah@x.example',
  phone: '1',
  isActive: true,
}
const GONE = {
  id: 'k2',
  clientId: 'c1',
  name: 'Gone Person',
  role: null,
  email: null,
  phone: null,
  isActive: false,
}
const TOTAL = {
  id: 'c1',
  name: 'TotalEnergies',
  legalName: 'Total Legal',
  taxId: 'T-1',
  address: 'Gulan',
  city: 'Erbil',
  countryCode: 'IQ',
  phone: '9',
  email: 't@x.example',
  notes: 'n',
  isActive: true,
  projectCount: 5,
  contactCount: 1,
  contacts: [FARAH, GONE],
}
const DNO = { id: 'c2', name: 'DNO', isActive: true, contacts: [] }

function renderPage(path: string) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/projects/clients/new" element={<ClientForm />} />
          <Route path="/projects/clients/:id" element={<ClientForm />} />
          <Route path="/projects/clients" element={<div>clients list page</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const boxUnder = (label: string, nth = 0): HTMLInputElement | HTMLTextAreaElement => {
  const el = screen.getAllByText(label)[nth]?.closest('div')?.querySelector('input, textarea')
  if (!el) throw new Error(`no box under "${label}"`)
  return el as HTMLInputElement | HTMLTextAreaElement
}
const type = (label: string, value: string, nth = 0) => {
  fireEvent.change(boxUnder(label, nth), { target: { value } })
}
/** The text box that shares a block with a label (the shared Input does not tie its label to the box). */
const inputUnder = (label: HTMLElement): HTMLInputElement => {
  const el = label.closest('div')?.querySelector('input')
  if (!el) throw new Error('no box next to the label')
  return el
}
const saveBtn = () => screen.getByRole('button', { name: 'Save client' })
const firstArg = (m: Mock): unknown => (m.mock.calls as unknown[][])[0]?.[0]
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  mocks.client = TOTAL
  mocks.list = [TOTAL, DNO]
  mocks.perms = new Set(['projects.clients.view', 'projects.clients.edit'])
  for (const m of [
    mocks.createClient,
    mocks.updateClient,
    mocks.createContact,
    mocks.updateContact,
  ])
    m.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
})

describe('a new client', () => {
  it('starts empty with Save held back until there is a name, and explains the contacts', () => {
    renderPage('/projects/clients/new')
    expect(screen.getAllByText('New client').length).toBeGreaterThan(0)
    expect(saveBtn()).toBeDisabled()
    expect(screen.getByText(/Save the client first, then add its contacts/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Active')).not.toBeInTheDocument()
    type('Name', 'Fresh Co')
    expect(saveBtn()).toBeEnabled()
  })

  it('creates it sending only what was filled in, trimmed, then opens it', async () => {
    mocks.createClient.mockResolvedValue({ data: { createClient: { id: 'c9', name: 'Fresh Co' } } })
    renderPage('/projects/clients/new')
    type('Name', '  Fresh Co ')
    type('City', ' Basra ')
    type('Phone', '   ')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.createClient).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.createClient)).toEqual({
      variables: { input: { name: 'Fresh Co', city: 'Basra' } },
    })
    expect(toasts()).toContain('Client saved')
  })

  it('a name that is taken says so while it is typed, holds Save back and opens the existing client', () => {
    renderPage('/projects/clients/new')
    type('Name', '  totalenergies ')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A client named TotalEnergies already exists',
    )
    expect(saveBtn()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open TotalEnergies' }))
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('a refusal from the server is shown and the typed values stay', async () => {
    mocks.createClient.mockRejectedValue(new Error('A client named "X" already exists.'))
    renderPage('/projects/clients/new')
    type('Name', 'Zed')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(toasts()).toContain('A client named "X" already exists.')
    })
    expect(boxUnder('Name').value).toBe('Zed')
  })
})

describe('editing a client', () => {
  it('opens with its details, the name as the title, and Save held back', () => {
    renderPage('/projects/clients/c1')
    expect(boxUnder('Name').value).toBe('TotalEnergies')
    expect(boxUnder('Legal name').value).toBe('Total Legal')
    expect(boxUnder('Tax ID').value).toBe('T-1')
    expect(boxUnder('City').value).toBe('Erbil')
    expect(boxUnder('Notes').value).toBe('n')
    expect(screen.getAllByText('TotalEnergies').length).toBeGreaterThan(0)
    expect(saveBtn()).toBeDisabled()
  })

  it('sends only the fields that changed, an emptied one as an empty text', async () => {
    renderPage('/projects/clients/c1')
    type('City', 'Basra')
    type('Phone', '')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.updateClient).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.updateClient)).toEqual({
      variables: { id: 'c1', input: { city: 'Basra', phone: '' } },
    })
    expect(toasts()).toContain('Client saved')
  })

  it('can be deactivated, which is sent alone', async () => {
    renderPage('/projects/clients/c1')
    fireEvent.click(screen.getByLabelText('Active'))
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.updateClient).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.updateClient)).toEqual({
      variables: { id: 'c1', input: { isActive: false } },
    })
  })

  it('renaming onto another active client is said and held back; its own name in other capitals is fine', () => {
    renderPage('/projects/clients/c1')
    type('Name', 'dno')
    expect(screen.getByRole('alert')).toHaveTextContent('A client named DNO already exists')
    expect(saveBtn()).toBeDisabled()
    type('Name', 'TOTALENERGIES')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(saveBtn()).toBeEnabled()
  })

  it('someone who may only look sees the fields locked and no Save', () => {
    mocks.perms = new Set(['projects.clients.view'])
    renderPage('/projects/clients/c1')
    expect(boxUnder('Name').readOnly).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save client' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Add contact' })).not.toBeInTheDocument()
    expect(screen.getByText('Farah Kamil')).toBeInTheDocument()
  })
})

describe('contacts', () => {
  it('lists them with role, email and phone, the deactivated one dimmed and tagged', () => {
    renderPage('/projects/clients/c1')
    const rows = screen.getAllByTestId('client-contact')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Buyer · farah@x.example · 1')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Inactive')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('button', { name: 'Reactivate' })).toBeInTheDocument()
  })

  it('says when there are none', () => {
    mocks.client = { ...DNO, contacts: [] }
    renderPage('/projects/clients/c2')
    expect(screen.getByText('No contacts yet.')).toBeInTheDocument()
  })

  it('adds one, sending only what was filled in', async () => {
    renderPage('/projects/clients/c1')
    fireEvent.click(screen.getByRole('button', { name: '+ Add contact' }))
    const editor = within(screen.getByTestId('contact-editor'))
    expect(editor.getByRole('button', { name: 'Save contact' })).toBeDisabled()
    fireEvent.change(inputUnder(editor.getByText('Contact name')), {
      target: { value: ' Mohammed ' },
    })
    fireEvent.change(inputUnder(editor.getByText('Email')), {
      target: { value: 'm@x.example' },
    })
    fireEvent.click(editor.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => {
      expect(mocks.createContact).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.createContact)).toEqual({
      variables: { clientId: 'c1', input: { name: 'Mohammed', email: 'm@x.example' } },
    })
    await waitFor(() => {
      expect(toasts()).toContain('Contact saved')
    })
    expect(screen.queryByTestId('contact-editor')).not.toBeInTheDocument()
  })

  it('edits one, opening with its values', async () => {
    renderPage('/projects/clients/c1')
    fireEvent.click(
      within(screen.getAllByTestId('client-contact')[0]).getByRole('button', {
        name: 'Edit client',
      }),
    )
    const editor = within(screen.getByTestId('contact-editor'))
    const phone = inputUnder(editor.getByText('Phone'))
    expect(phone.value).toBe('1')
    fireEvent.change(phone, { target: { value: '2' } })
    fireEvent.click(editor.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => {
      expect(mocks.updateContact).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.updateContact)).toEqual({
      variables: {
        id: 'k1',
        input: { name: 'Farah Kamil', role: 'Buyer', email: 'farah@x.example', phone: '2' },
      },
    })
  })

  it('deactivates and reactivates with one click, sending only that', async () => {
    renderPage('/projects/clients/c1')
    fireEvent.click(
      within(screen.getAllByTestId('client-contact')[0]).getByRole('button', {
        name: 'Deactivate',
      }),
    )
    await waitFor(() => {
      expect(mocks.updateContact).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.updateContact)).toEqual({
      variables: { id: 'k1', input: { isActive: false } },
    })
    mocks.updateContact.mockClear()
    fireEvent.click(
      within(screen.getAllByTestId('client-contact')[1]).getByRole('button', {
        name: 'Reactivate',
      }),
    )
    await waitFor(() => {
      expect(mocks.updateContact).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(mocks.updateContact)).toEqual({
      variables: { id: 'k2', input: { isActive: true } },
    })
  })

  it('a refusal is shown and the editor stays open', async () => {
    mocks.createContact.mockRejectedValue(new Error('The email is not a valid email address'))
    renderPage('/projects/clients/c1')
    fireEvent.click(screen.getByRole('button', { name: '+ Add contact' }))
    const editor = within(screen.getByTestId('contact-editor'))
    fireEvent.change(inputUnder(editor.getByText('Contact name')), {
      target: { value: 'X' },
    })
    fireEvent.click(editor.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => {
      expect(toasts()).toContain('The email is not a valid email address')
    })
    expect(screen.getByTestId('contact-editor')).toBeInTheDocument()
  })

  it('Cancel closes the editor without sending', () => {
    renderPage('/projects/clients/c1')
    fireEvent.click(screen.getByRole('button', { name: '+ Add contact' }))
    fireEvent.click(
      within(screen.getByTestId('contact-editor')).getByRole('button', { name: 'Cancel' }),
    )
    expect(screen.queryByTestId('contact-editor')).not.toBeInTheDocument()
    expect(mocks.createContact).not.toHaveBeenCalled()
  })
})
