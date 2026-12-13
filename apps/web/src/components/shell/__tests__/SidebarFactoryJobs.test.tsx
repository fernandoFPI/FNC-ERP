// The Factory Jobs menu entry is the factory's own work list, so only the factory company sees it: Nishtimani Yakam and
// Al Watanyia (the requesters) do not (playbook #176). The same flag hides it from the Ctrl K search.
import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MockedProvider } from '@apollo/client/testing'
import { Sidebar } from '../Sidebar'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { MY_PO_QUEUE_QUERY } from '../../../graphql/procurement'
import { useAuthStore } from '../../../store/authStore'
import { useCompanyStore } from '../../../store/companyStore'

const poQueueMock = {
  request: { query: MY_PO_QUEUE_QUERY, variables: {} },
  result: { data: { myPOQueue: [] } },
}

beforeEach(() => {
  localStorage.clear()
  useCompanyStore.setState({ activeCompany: null, companies: [] })
  useAuthStore.setState({
    user: {
      id: 'u1',
      email: 'user@fnc.com',
      role: 'company_admin',
      mfaEnabled: false,
      system_admin: false,
    } as never,
    isAuthenticated: true,
    accessToken: 'tok',
    refreshToken: 'ref',
    mfaPending: false,
    tempToken: null,
    themePreference: null,
  })
})

function renderSidebar(companyName: string | null) {
  useCompanyStore.setState({
    activeCompany: companyName ? { id: 'c1', name: companyName } : null,
  })
  render(
    <MockedProvider mocks={[poQueueMock]} addTypename={false}>
      <MemoryRouter initialEntries={['/procurement/queue']}>
        <ThemeProvider>
          <Sidebar />
        </ThemeProvider>
      </MemoryRouter>
    </MockedProvider>,
  )
}

describe('the Factory Jobs menu entry', () => {
  it('is shown in the factory company', () => {
    renderSidebar('Nishtimani Factory')
    expect(screen.getByText('Factory Jobs')).toBeInTheDocument()
    // the rest of the Procurement section is still there
    expect(screen.getByText('My Queue')).toBeInTheDocument()
  })

  it.each(['Nishtimani Yakam', 'Al Watanyia'])('is not shown in %s', (name) => {
    renderSidebar(name)
    expect(screen.queryByText('Factory Jobs')).not.toBeInTheDocument()
    // the rest of the Procurement section is still there
    expect(screen.getByText('My Queue')).toBeInTheDocument()
  })

  it('is not shown before a company is known', () => {
    renderSidebar(null)
    expect(screen.queryByText('Factory Jobs')).not.toBeInTheDocument()
  })
})
