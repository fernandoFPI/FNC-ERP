// Projects > Clients: the shared list (playbook #189).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import ClientsPage from '../ClientsPage'

const mocks = vi.hoisted(() => ({
  clients: [] as unknown[],
  error: undefined as Error | undefined,
  useQuery: vi.fn(),
  refetch: vi.fn(),
  perms: new Set<string>(),
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]) => {
      mocks.useQuery(...args)
      return {
        data: { clients: mocks.clients },
        error: mocks.error,
        loading: false,
        refetch: mocks.refetch,
      }
    },
  }
})
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: (key: string) => mocks.perms.has(key), isSystemLevel: false }),
}))

const CLIENTS = [
  {
    id: 'c1',
    name: 'TotalEnergies',
    legalName: 'TotalEnergies EP Iraq',
    city: 'Erbil',
    isActive: true,
    contactCount: 3,
    projectCount: 63,
    contacts: [{ id: 'k1', clientId: 'c1', name: 'Farah Kamil', isActive: true }],
  },
  {
    id: 'c2',
    name: 'Control Risks',
    legalName: 'Control Risks',
    city: 'Baghdad',
    isActive: true,
    contactCount: 2,
    projectCount: 26,
    contacts: [],
  },
  {
    id: 'c3',
    name: 'Old Co',
    legalName: null,
    city: null,
    isActive: false,
    contactCount: 0,
    projectCount: 0,
    contacts: [],
  },
]

function renderPage() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/projects/clients']}>
        <Routes>
          <Route path="/projects/clients" element={<ClientsPage />} />
          <Route path="/projects/clients/new" element={<div>new client page</div>} />
          <Route path="/projects/clients/:id" element={<div>client detail page</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const lastVariables = () =>
  (mocks.useQuery.mock.calls.at(-1) as [unknown, { variables: Record<string, unknown> }])[1]
    .variables

beforeEach(() => {
  mocks.clients = CLIENTS
  mocks.error = undefined
  mocks.useQuery.mockReset()
  mocks.refetch.mockReset()
  mocks.perms = new Set(['projects.clients.view', 'projects.clients.edit'])
})

describe('the list', () => {
  it('shows each client with its legal name, city, contacts, projects and status', () => {
    renderPage()
    expect(screen.getByText('Clients', { selector: 'h1, h2, div' })).toBeInTheDocument()
    const row = screen.getByText('TotalEnergies').closest('tr')
    if (!row) throw new Error('no row')
    expect(within(row).getByText('TotalEnergies EP Iraq')).toBeInTheDocument()
    expect(within(row).getByText('Erbil')).toBeInTheDocument()
    expect(within(row).getByText('3')).toBeInTheDocument()
    expect(within(row).getByText('63')).toBeInTheDocument()
    expect(within(row).getByText('Active')).toBeInTheDocument()
  })

  it('does not repeat a legal name that equals the name, and shows a dash for a missing city', () => {
    renderPage()
    expect(screen.getAllByText('Control Risks')).toHaveLength(1)
    const row = screen.getByText('Old Co').closest('tr')
    if (!row) throw new Error('no row')
    expect(within(row).getByText('—')).toBeInTheDocument()
    expect(within(row).getByText('Inactive')).toBeInTheDocument()
  })

  it('says how many are shown', () => {
    renderPage()
    expect(screen.getByText('3 shown')).toBeInTheDocument()
  })

  it('asks only for the active ones, and for the inactive too when ticked', () => {
    renderPage()
    expect(lastVariables()).toEqual({ includeInactive: false })
    fireEvent.click(screen.getByLabelText('Show inactive clients'))
    expect(lastVariables()).toEqual({ includeInactive: true })
  })
})

describe('searching', () => {
  const search = (text: string) => {
    fireEvent.change(screen.getByPlaceholderText('Search by name, city or contact'), {
      target: { value: text },
    })
  }

  it('narrows by name, legal name, city and contact', () => {
    renderPage()
    for (const [q, shown] of [
      ['control', 'Control Risks'],
      ['ep iraq', 'TotalEnergies'],
      ['baghdad', 'Control Risks'],
      ['farah', 'TotalEnergies'],
    ] as const) {
      search(q)
      expect(screen.getByText(shown), q).toBeInTheDocument()
      expect(screen.getByText('1 shown'), q).toBeInTheDocument()
    }
  })

  it('says so when nothing matches', () => {
    renderPage()
    search('zzz')
    expect(screen.getByText('No client matches. Add it with + New client.')).toBeInTheDocument()
    expect(screen.getByText('0 shown')).toBeInTheDocument()
  })
})

describe('opening and adding', () => {
  it('a row opens the client', () => {
    renderPage()
    fireEvent.click(screen.getByText('Control Risks'))
    expect(screen.getByText('client detail page')).toBeInTheDocument()
  })

  it('+ New client is offered to someone who may edit, and opens the empty form', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: '+ New client' }))
    expect(screen.getByText('new client page')).toBeInTheDocument()
  })

  it('someone who may only look has no + New client', () => {
    mocks.perms = new Set(['projects.clients.view'])
    renderPage()
    expect(screen.queryByRole('button', { name: '+ New client' })).not.toBeInTheDocument()
    expect(screen.getByText('TotalEnergies')).toBeInTheDocument()
  })
})

describe('when the list fails', () => {
  it('says so', () => {
    mocks.error = new Error('boom')
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent('The clients could not be loaded.')
  })
})

describe('in Arabic', () => {
  it('has its title and button in Arabic', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderPage()
      expect(screen.getAllByText('العملاء').length).toBeGreaterThan(0)
      expect(screen.getByRole('button', { name: '+ عميل جديد' })).toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/proj\.clients\./)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
