// The Client card of the project form (playbook #189): pick from the shared list, details fill in, pick a contact, add a
// client or a contact without leaving the form.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import i18n from '../../../i18n'
import { ClientPicker, type ClientChoice } from '../ClientPicker'
import type { ClientRecord } from '../../../lib/clients'

const mocks = vi.hoisted(() => ({
  clients: [] as unknown[],
  queryError: undefined as Error | undefined,
  refetch: vi.fn(),
  createClient: vi.fn(),
  createContact: vi.fn(),
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => ({
      data: { clients: mocks.clients },
      error: mocks.queryError,
      loading: false,
      refetch: mocks.refetch,
    }),
    useMutation: (doc: { definitions: { name?: { value: string } }[] }) => [
      doc.definitions[0]?.name?.value === 'CreateClientContact'
        ? mocks.createContact
        : mocks.createClient,
      { loading: false },
    ],
  }
})

const TOTAL: ClientRecord = {
  id: 'c-total',
  name: 'TotalEnergies',
  legalName: 'TotalEnergies EP Iraq',
  taxId: 'TIN 100234',
  address: 'Gulan Street',
  city: 'Erbil',
  phone: '+964 750 000 0000',
  email: 'ops@total.example',
  isActive: true,
  contacts: [
    {
      id: 'k-farah',
      clientId: 'c-total',
      name: 'Farah Kamil',
      role: 'Buyer',
      email: 'farah@total.example',
      phone: '+964 750 111 1111',
      isActive: true,
    },
    {
      id: 'k-noof',
      clientId: 'c-total',
      name: 'Noof Alkhamees',
      role: null,
      email: null,
      phone: null,
      isActive: true,
    },
    {
      id: 'k-old',
      clientId: 'c-total',
      name: 'Left The Company',
      role: null,
      email: null,
      phone: null,
      isActive: false,
    },
  ],
}
const DNO: ClientRecord = { id: 'c-dno', name: 'DNO', isActive: true, contacts: [] }
const OLD: ClientRecord = {
  id: 'c-old',
  name: 'Old Co',
  legalName: null,
  isActive: false,
  contacts: [],
}

function renderPicker(over: Partial<React.ComponentProps<typeof ClientPicker>> = {}) {
  const onChange = vi.fn<[ClientChoice], undefined>()
  const props = { value: { clientId: '', contactId: '' }, onChange, canCreate: true, ...over }
  const view = render(
    <ThemeProvider>
      <ClientPicker {...props} />
    </ThemeProvider>,
  )
  return { onChange, ...view }
}

const boxOf = (label: string): HTMLElement => {
  const el = screen
    .getByText(label)
    .parentElement?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
  if (!el) throw new Error(`no dropdown under "${label}"`)
  return el
}
const optionsOf = (label: string) =>
  within(screen.getByRole('listbox', { name: label }))
    .getAllByRole('option')
    .map((o) => o.textContent)
const choose = (label: string, option: string) => {
  fireEvent.click(boxOf(label))
  fireEvent.mouseDown(within(screen.getByRole('listbox', { name: label })).getByText(option))
}
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  mocks.clients = [TOTAL, DNO, OLD]
  mocks.queryError = undefined
  mocks.refetch.mockReset().mockResolvedValue({})
  mocks.createClient.mockReset()
  mocks.createContact.mockReset()
  useToastStore.setState({ toasts: [] })
})

describe('choosing a client', () => {
  it('lists none and the active clients, A to Z, and not a deactivated one', () => {
    renderPicker()
    fireEvent.click(boxOf('Client'))
    expect(optionsOf('Client')).toEqual(['— No client —', 'DNO', 'TotalEnergies'])
  })

  it('a deactivated client the project is already linked to is still shown and chosen', () => {
    renderPicker({ value: { clientId: 'c-old', contactId: '' } })
    expect(screen.getByText('Old Co')).toBeInTheDocument()
    fireEvent.click(boxOf('Client'))
    expect(optionsOf('Client')).toContain('Old Co')
  })

  it('choosing one reports the client and no contact', () => {
    const { onChange } = renderPicker({ value: { clientId: 'c-dno', contactId: '' } })
    choose('Client', 'TotalEnergies')
    expect(onChange).toHaveBeenCalledWith({ clientId: 'c-total', contactId: '' })
  })

  it('choosing "No client" reports an empty choice', () => {
    const { onChange } = renderPicker({ value: { clientId: 'c-total', contactId: 'k-farah' } })
    choose('Client', '— No client —')
    expect(onChange).toHaveBeenCalledWith({ clientId: '', contactId: '' })
  })
})

describe('the details that fill in', () => {
  it('shows nothing of a client until one is chosen', () => {
    renderPicker()
    expect(screen.queryByTestId('client-autofill')).not.toBeInTheDocument()
    expect(screen.queryByText('Contact person')).not.toBeInTheDocument()
  })

  it('shows the legal name, tax ID, address with city, and phone with email of the chosen client', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    const panel = within(screen.getByTestId('client-autofill'))
    expect(panel.getByText('TotalEnergies EP Iraq')).toBeInTheDocument()
    expect(panel.getByText('TIN 100234')).toBeInTheDocument()
    expect(panel.getByText('Gulan Street, Erbil')).toBeInTheDocument()
    expect(panel.getByText('+964 750 000 0000 / ops@total.example')).toBeInTheDocument()
    expect(
      screen.getByText(/Renaming the client later does not change old projects/),
    ).toBeInTheDocument()
  })

  it('shows a dash for what the client does not have', () => {
    renderPicker({ value: { clientId: 'c-dno', contactId: '' } })
    const panel = within(screen.getByTestId('client-autofill'))
    expect(panel.getAllByText('—')).toHaveLength(3)
    expect(panel.getByText('— / —')).toBeInTheDocument()
  })
})

describe('choosing a contact', () => {
  it('lists the contacts of that client only, the active ones, with their role', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    fireEvent.click(boxOf('Contact person'))
    expect(optionsOf('Contact person')).toEqual([
      '— No client —',
      'Farah Kamil (Buyer)',
      'Noof Alkhamees',
    ])
  })

  it('a deactivated contact that is already chosen is still shown', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: 'k-old' } })
    fireEvent.click(boxOf('Contact person'))
    expect(optionsOf('Contact person')).toContain('Left The Company')
  })

  it('choosing one reports client and contact, and its email and phone are shown', () => {
    const { onChange } = renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    choose('Contact person', 'Farah Kamil (Buyer)')
    expect(onChange).toHaveBeenCalledWith({ clientId: 'c-total', contactId: 'k-farah' })
  })

  it('shows the chosen contact details', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: 'k-farah' } })
    const line = screen.getByTestId('contact-details')
    expect(line).toHaveTextContent('farah@total.example')
    expect(line).toHaveTextContent('+964 750 111 1111')
  })

  it('a contact with no email or phone shows dashes', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: 'k-noof' } })
    expect(screen.getByTestId('contact-details')).toHaveTextContent('— · —')
  })
})

describe('a project that is not linked yet', () => {
  it('says what the project holds now and how to link it', () => {
    renderPicker({ typedName: 'Total energies', typedContact: 'farah' })
    expect(
      screen.getByText('Current client on this project (typed, not linked): Total energies'),
    ).toBeInTheDocument()
    expect(screen.getByText('Contact: farah')).toBeInTheDocument()
    expect(screen.getByText(/Pick a client to link this project/)).toBeInTheDocument()
  })

  it('says nothing when there is no typed text, or once a client is chosen', () => {
    const { unmount } = renderPicker()
    expect(screen.queryByText(/Pick a client to link/)).not.toBeInTheDocument()
    unmount()
    renderPicker({ value: { clientId: 'c-dno', contactId: '' }, typedName: 'Old typed' })
    expect(screen.queryByText(/Pick a client to link/)).not.toBeInTheDocument()
  })
})

describe('who may add a client or a contact', () => {
  it('is offered the two buttons, the contact one only once a client is chosen and named after it', () => {
    renderPicker()
    expect(screen.getByRole('button', { name: '+ New client' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /New contact/ })).not.toBeInTheDocument()
  })

  it('names the client on the contact button', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    expect(
      screen.getByRole('button', { name: '+ New contact for TotalEnergies' }),
    ).toBeInTheDocument()
  })

  it('without the right to edit there are neither button, only the choices', () => {
    renderPicker({ canCreate: false, value: { clientId: 'c-total', contactId: '' } })
    expect(screen.queryByRole('button', { name: /New client/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /New contact/ })).not.toBeInTheDocument()
  })
})

describe('adding a client from the form', () => {
  const boxUnder = (label: string): HTMLInputElement => {
    const el = screen.getAllByText(label).at(-1)?.closest('div')?.querySelector('input')
    if (!el) throw new Error(`no box under "${label}"`)
    return el
  }
  const open = () => {
    fireEvent.click(screen.getByRole('button', { name: '+ New client' }))
  }

  it('opens a dialog with the basics, Save held back until there is a name', () => {
    renderPicker()
    open()
    expect(
      screen.getByText('Only the basics. Add the rest on the Clients page.'),
    ).toBeInTheDocument()
    expect(screen.getAllByText('New client').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Save client' })).toBeDisabled()
    fireEvent.change(boxUnder('Name'), { target: { value: 'New Oil Co' } })
    expect(screen.getByRole('button', { name: 'Save client' })).toBeEnabled()
  })

  it('creates it with only what was typed, then selects it', async () => {
    mocks.createClient.mockResolvedValue({
      data: { createClient: { id: 'c-new', name: 'New Oil Co', isActive: true, contacts: [] } },
    })
    const { onChange } = renderPicker()
    open()
    fireEvent.change(boxUnder('Name'), { target: { value: '  New Oil Co ' } })
    fireEvent.change(boxUnder('Phone'), { target: { value: '+964 1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save client' }))
    await waitFor(() => {
      expect(mocks.createClient).toHaveBeenCalledTimes(1)
    })
    expect((mocks.createClient.mock.calls as unknown[][])[0]?.[0]).toEqual({
      variables: {
        input: {
          name: 'New Oil Co',
          legalName: undefined,
          address: undefined,
          phone: '+964 1',
          email: undefined,
        },
      },
    })
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ clientId: 'c-new', contactId: '' })
    })
    expect(mocks.refetch).toHaveBeenCalled()
    expect(toasts()).toContain('Client saved')
  })

  it('a name that is taken says so, holds Save back and offers the existing client instead', () => {
    const { onChange } = renderPicker()
    open()
    fireEvent.change(boxUnder('Name'), { target: { value: '  TOTALENERGIES ' } })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'A client named TotalEnergies already exists',
    )
    expect(screen.getByRole('button', { name: 'Save client' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open TotalEnergies' }))
    expect(onChange).toHaveBeenCalledWith({ clientId: 'c-total', contactId: '' })
    expect(mocks.createClient).not.toHaveBeenCalled()
  })

  it('a deactivated client does not hold its name in the dialog', () => {
    renderPicker()
    open()
    fireEvent.change(boxUnder('Name'), { target: { value: 'old co' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save client' })).toBeEnabled()
  })

  it('a refusal from the server is shown and nothing is selected', async () => {
    mocks.createClient.mockRejectedValue(new Error('A client named "X" already exists.'))
    const { onChange } = renderPicker()
    open()
    fireEvent.change(boxUnder('Name'), { target: { value: 'Zed Co' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save client' }))
    await waitFor(() => {
      expect(toasts()).toContain('A client named "X" already exists.')
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('Cancel closes it and the next opening is empty', () => {
    renderPicker()
    open()
    fireEvent.change(boxUnder('Name'), { target: { value: 'Half Typed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    open()
    expect(boxUnder('Name').value).toBe('')
  })
})

describe('adding a contact from the form', () => {
  const boxUnder = (label: string): HTMLInputElement => {
    const el = screen.getAllByText(label).at(-1)?.closest('div')?.querySelector('input')
    if (!el) throw new Error(`no box under "${label}"`)
    return el
  }

  it('creates it for the chosen client and selects it', async () => {
    mocks.createContact.mockResolvedValue({
      data: {
        createClientContact: { id: 'k-new', clientId: 'c-total', name: 'Mohammed', isActive: true },
      },
    })
    const { onChange } = renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    fireEvent.click(screen.getByRole('button', { name: '+ New contact for TotalEnergies' }))
    fireEvent.change(boxUnder('Contact name'), { target: { value: ' Mohammed ' } })
    fireEvent.change(boxUnder('Email'), { target: { value: 'm@total.example' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => {
      expect(mocks.createContact).toHaveBeenCalledTimes(1)
    })
    expect((mocks.createContact.mock.calls as unknown[][])[0]?.[0]).toEqual({
      variables: {
        clientId: 'c-total',
        input: { name: 'Mohammed', role: undefined, email: 'm@total.example', phone: undefined },
      },
    })
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ clientId: 'c-total', contactId: 'k-new' })
    })
    expect(toasts()).toContain('Contact saved')
  })

  it('Save is held back until the contact has a name', () => {
    renderPicker({ value: { clientId: 'c-total', contactId: '' } })
    fireEvent.click(screen.getByRole('button', { name: '+ New contact for TotalEnergies' }))
    expect(screen.getByRole('button', { name: 'Save contact' })).toBeDisabled()
  })
})

describe('when the list cannot be loaded', () => {
  it('says so', () => {
    mocks.queryError = new Error('boom')
    renderPicker()
    expect(screen.getByRole('alert')).toHaveTextContent('The clients could not be loaded.')
  })
})

describe('in Arabic', () => {
  it('has its labels in Arabic and no raw key', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderPicker({ value: { clientId: 'c-total', contactId: '' } })
      expect(screen.getByText('العميل')).toBeInTheDocument()
      expect(screen.getByText('الشخص المسؤول')).toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/proj\.clients\./)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
