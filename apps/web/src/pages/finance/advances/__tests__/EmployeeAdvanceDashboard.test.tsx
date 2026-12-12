// The Employee Advances dashboard: every issued advance (open and settled) per employee, every currency in its own row, and for a
// system administrator a Companies table to read the other companies without switching company.
//
// Before: only open advances counted (an employee whose advances were all settled vanished), one currency was shown at a time
// behind a tab, and only the session's own company could be read. The server is the authority on who may see another company;
// these tests cover what the page asks for, what it draws and what it does with a refusal.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import i18n from '../../../../i18n'
import { useAuthStore } from '../../../../store/authStore'
import { useToastStore } from '../../../../store/toastStore'

type GetConfig = { params?: Record<string, string> } | undefined
const apiGet = vi.fn<[string, GetConfig?], Promise<unknown>>()
vi.mock('../../../../lib/axios', () => ({
  api: { get: (url: string, config?: GetConfig): Promise<unknown> => apiGet(url, config) },
}))

const COMPANY_A = 'co-a'
const COMPANY_B = 'co-b'

const totalsA = [
  {
    currency_code: 'IQD',
    advance_count: 3,
    open_count: 1,
    employee_count: 1,
    total_issued: 1_700_000,
    total_settled: 1_100_000,
    total_returned: 0,
    total_outstanding: 600_000,
  },
  {
    currency_code: 'USD',
    advance_count: 1,
    open_count: 1,
    employee_count: 1,
    total_issued: 1_000,
    total_settled: 0,
    total_returned: 0,
    total_outstanding: 1_000,
  },
]
const dashboardA = {
  company: { id: COMPANY_A, name: 'Company A' },
  advances: [
    {
      id: 'adv-1',
      advance_number: 'A-0001',
      employee_id: 'emp-ann',
      employee_name: 'Ann Dash',
      amount: 1_000_000,
      settled_amount: 400_000,
      returned_amount: 0,
      outstanding_amount: 600_000,
      currency_code: 'IQD',
      status: 'partially_settled',
      approved_at: null,
    },
    {
      id: 'adv-2',
      advance_number: 'A-0002',
      employee_id: 'emp-ann',
      employee_name: 'Ann Dash',
      amount: 1_000,
      settled_amount: 0,
      returned_amount: 0,
      outstanding_amount: 1_000,
      currency_code: 'USD',
      status: 'approved',
      approved_at: null,
    },
  ],
  by_employee: [
    {
      employee_id: 'emp-ann',
      employee_name: 'Ann Dash',
      currency_code: 'IQD',
      advance_count: 2,
      open_count: 1,
      total_issued: 1_500_000,
      total_settled: 900_000,
      total_returned: 0,
      total_outstanding: 600_000,
    },
    {
      employee_id: 'emp-bob',
      employee_name: 'Bob Dash',
      currency_code: 'IQD',
      advance_count: 1,
      open_count: 0,
      total_issued: 200_000,
      total_settled: 200_000,
      total_returned: 0,
      total_outstanding: 0,
    },
    {
      employee_id: 'emp-ann',
      employee_name: 'Ann Dash',
      currency_code: 'USD',
      advance_count: 1,
      open_count: 1,
      total_issued: 1_000,
      total_settled: 0,
      total_returned: 0,
      total_outstanding: 1_000,
    },
  ],
  totals: totalsA,
}
const dashboardB = {
  company: { id: COMPANY_B, name: 'Company B' },
  advances: [
    {
      id: 'adv-b1',
      advance_number: 'B-0001',
      employee_id: 'emp-carl',
      employee_name: 'Carl Dash',
      amount: 3_000_000,
      settled_amount: 1_000_000,
      returned_amount: 0,
      outstanding_amount: 2_000_000,
      currency_code: 'IQD',
      status: 'approved',
      approved_at: null,
    },
  ],
  by_employee: [
    {
      employee_id: 'emp-carl',
      employee_name: 'Carl Dash',
      currency_code: 'IQD',
      advance_count: 1,
      open_count: 1,
      total_issued: 3_000_000,
      total_settled: 1_000_000,
      total_returned: 0,
      total_outstanding: 2_000_000,
    },
  ],
  totals: [
    {
      currency_code: 'IQD',
      advance_count: 1,
      open_count: 1,
      employee_count: 1,
      total_issued: 3_000_000,
      total_settled: 1_000_000,
      total_returned: 0,
      total_outstanding: 2_000_000,
    },
  ],
}
const companiesData = {
  companies: [
    { company_id: COMPANY_A, company_name: 'Company A', ...totalsA[0] },
    { company_id: COMPANY_A, company_name: 'Company A', ...totalsA[1] },
    { company_id: COMPANY_B, company_name: 'Company B', ...dashboardB.totals[0] },
  ],
  accessibleCompanies: [
    { id: COMPANY_A, name: 'Company A' },
    { id: COMPANY_B, name: 'Company B' },
  ],
}

function ok(data: unknown) {
  return Promise.resolve({ data })
}
function refuse(status: number, message: string) {
  // what the axios client rejects with: an Error carrying the server's answer
  return Promise.reject(
    Object.assign(new Error(`HTTP ${status}`), {
      response: { status, data: { error: { message } } },
    }),
  )
}

let companiesResponse: () => Promise<unknown> = () => ok(companiesData)
function wireApi() {
  apiGet.mockImplementation((url: string, config?: { params?: Record<string, string> }) => {
    if (url === '/finance/advances/dashboard/companies') return companiesResponse()
    if (url === '/finance/advances/dashboard') {
      return config?.params?.company_id === COMPANY_B ? ok(dashboardB) : ok(dashboardA)
    }
    return Promise.reject(new Error(`unexpected GET ${url}`))
  })
}

function setUser(role: string) {
  useAuthStore.setState({
    user: {
      id: 'u-1',
      email: 'a@b.c',
      firstName: 'A',
      lastName: 'B',
      role,
      companyId: COMPANY_A,
      permissions: {},
    } as never,
  })
}

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}

async function open() {
  const Page = (await import('../EmployeeAdvanceDashboard')).default
  const view = render(
    <MemoryRouter initialEntries={['/finance/advances/dashboard']}>
      <ThemeProvider>
        <Routes>
          <Route path="/finance/advances/dashboard" element={<Page />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  )
  await waitFor(() => {
    expect(screen.queryByText('Loading...')).toBeNull()
  })
  return view
}

const toasts = () => useToastStore.getState().toasts.map((t) => t.message)
const calls = (url: string) => apiGet.mock.calls.filter((c) => c[0] === url)
// the config the page sent on a call (the last one by default)
const sentConfig = (url: string, which: 'first' | 'last' = 'last'): GetConfig => {
  const list = calls(url)
  const call = which === 'first' ? list.at(0) : list.at(-1)
  if (!call) throw new Error(`no GET ${url}`)
  return call[1]
}

beforeEach(async () => {
  vi.clearAllMocks()
  companiesResponse = () => ok(companiesData)
  wireApi()
  useToastStore.setState({ toasts: [] })
  setUser('system_admin')
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('what the employee table shows', () => {
  it('has a row for each employee and currency with advances, open ones, issued, settled and outstanding', async () => {
    await open()
    const annIqd = screen.getByTestId('employee-row-emp-ann-IQD')
    expect(within(annIqd).getByText('Ann Dash')).toBeInTheDocument()
    expect(annIqd.textContent).toContain('2· 1 open')
    expect(annIqd.textContent).toContain('1,500,000')
    expect(annIqd.textContent).toContain('900,000')
    expect(annIqd.textContent).toContain('600,000')
    const annUsd = screen.getByTestId('employee-row-emp-ann-USD')
    expect(annUsd.textContent).toContain('1,000')
    expect(annUsd.textContent).toContain('USD')
  })

  it('keeps an employee whose advances are all settled, with 0 open', async () => {
    await open()
    const bob = screen.getByTestId('employee-row-emp-bob-IQD')
    expect(bob.textContent).toContain('1· 0 open')
    expect(bob.textContent).toContain('200,000')
  })

  it('asks for every currency at once: no currency tab, no currency_code in the request', async () => {
    await open()
    expect(sentConfig('/finance/advances/dashboard', 'first')).toEqual({ params: {} })
    // the old currency tab bar is gone
    expect(screen.queryByRole('button', { name: 'USD' })).toBeNull()
  })

  it('says each currency has its own row and nothing is converted', async () => {
    await open()
    expect(
      screen.getByText(/Each currency has its own row; nothing is converted/),
    ).toBeInTheDocument()
  })

  it('says so when there are no issued advances', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? ok({
            company: { id: COMPANY_A, name: 'Company A' },
            advances: [],
            by_employee: [],
            totals: [],
          })
        : ok(companiesData),
    )
    await open()
    expect(screen.getByText('No issued advances.')).toBeInTheDocument()
    expect(screen.getByText('No open advances.')).toBeInTheDocument()
  })
})

describe('the cards', () => {
  it('give outstanding, issued and settled with one line per currency, never added together', async () => {
    await open()
    const card = (label: string) => {
      const el = screen.getByText(label).closest('div')
      if (!el) throw new Error(`no card ${label}`)
      return el
    }
    const out = card('Total Outstanding').textContent
    expect(out).toContain('600,000')
    expect(out).toContain('1,000')
    expect(out).not.toContain('601,000')
    const issued = card('Total Issued').textContent
    expect(issued).toContain('1,700,000')
    expect(issued).toContain('USD')
    const settled = card('Total Settled').textContent
    expect(settled).toContain('1,100,000')
  })

  it('count the open advances and the distinct employees holding one', async () => {
    await open()
    // Ann holds an open advance in two currencies: still one employee. Bob has none open.
    expect(screen.getByTestId('kpi-employees').textContent).toBe('1')
    expect(screen.getByTestId('kpi-open').textContent).toBe('2')
  })
})

describe('the Companies table (system administrators)', () => {
  it('asks the server for the companies only when the user is a system administrator', async () => {
    await open()
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(1)
  })

  it('is not asked for, and not drawn, for anyone else', async () => {
    setUser('company_admin')
    await open()
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(0)
    expect(screen.queryByText('Companies')).toBeNull()
    expect(screen.queryByTestId('company-row-co-b-IQD')).toBeNull()
    // their own company is the only one there is, and the page header already says which
    expect(screen.queryByTestId('viewing-company')).toBeNull()
    expect(screen.getByTestId('employee-row-emp-ann-IQD')).toBeInTheDocument()
  })

  it('Refresh reloads the employees and the companies together', async () => {
    await open()
    expect(calls('/finance/advances/dashboard')).toHaveLength(1)
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => {
      expect(calls('/finance/advances/dashboard')).toHaveLength(2)
    })
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(2)
  })

  it('has a row per company and currency with advances, issued, settled and outstanding', async () => {
    await open()
    const b = screen.getByTestId('company-row-co-b-IQD')
    expect(b.textContent).toContain('Company B')
    expect(b.textContent).toContain('1· 1 open')
    expect(b.textContent).toContain('3,000,000')
    expect(b.textContent).toContain('1,000,000')
    expect(b.textContent).toContain('2,000,000')
    // the other company, in each of its currencies
    expect(screen.getByTestId('company-row-co-a-IQD')).toBeInTheDocument()
    expect(screen.getByTestId('company-row-co-a-USD')).toBeInTheDocument()
  })

  it('marks the company being shown, starting with the session company', async () => {
    await open()
    expect(
      within(screen.getByTestId('company-row-co-a-IQD')).getByText('Showing'),
    ).toBeInTheDocument()
    expect(within(screen.getByTestId('company-row-co-b-IQD')).queryByText('Showing')).toBeNull()
    expect(screen.getByTestId('viewing-company').textContent).toBe('Company A')
  })

  it("shows another company's employees when its row is chosen, asking the server for exactly that company", async () => {
    await open()
    fireEvent.click(
      within(screen.getByTestId('company-row-co-b-IQD')).getByRole('button', { name: 'Company B' }),
    )
    await waitFor(() => {
      expect(screen.getByTestId('employee-row-emp-carl-IQD')).toBeInTheDocument()
    })
    expect(sentConfig('/finance/advances/dashboard')).toEqual({
      params: { company_id: COMPANY_B },
    })
    expect(screen.queryByTestId('employee-row-emp-ann-IQD')).toBeNull()
    expect(screen.getByTestId('viewing-company').textContent).toBe('Company B')
    expect(
      within(screen.getByTestId('company-row-co-b-IQD')).getByText('Showing'),
    ).toBeInTheDocument()
    expect(within(screen.getByTestId('company-row-co-a-IQD')).queryByText('Showing')).toBeNull()
  })

  it("goes back to the session company without sending a company id (the server's default)", async () => {
    await open()
    fireEvent.click(
      within(screen.getByTestId('company-row-co-b-IQD')).getByRole('button', { name: 'Company B' }),
    )
    await waitFor(() => {
      expect(screen.getByTestId('employee-row-emp-carl-IQD')).toBeInTheDocument()
    })
    fireEvent.click(
      within(screen.getByTestId('company-row-co-a-IQD')).getByRole('button', { name: 'Company A' }),
    )
    await waitFor(() => {
      expect(screen.getByTestId('employee-row-emp-ann-IQD')).toBeInTheDocument()
    })
    expect(sentConfig('/finance/advances/dashboard')).toEqual({ params: {} })
  })

  it('shows a refused company as a message, not an empty page', async () => {
    await open()
    apiGet.mockImplementation((url: string, config?: { params?: Record<string, string> }) => {
      if (url === '/finance/advances/dashboard' && config?.params?.company_id === COMPANY_B)
        return refuse(404, 'Company not found or not accessible to you')
      return url === '/finance/advances/dashboard' ? ok(dashboardA) : ok(companiesData)
    })
    fireEvent.click(
      within(screen.getByTestId('company-row-co-b-IQD')).getByRole('button', { name: 'Company B' }),
    )
    await waitFor(() => {
      expect(toasts()).toContain('Company not found or not accessible to you')
    })
  })

  it('shows why the Companies table could not load', async () => {
    companiesResponse = () =>
      refuse(403, 'Only a system administrator can see advances across companies')
    await open()
    await waitFor(() => {
      expect(toasts()).toContain('Only a system administrator can see advances across companies')
    })
    expect(screen.queryByText('Companies')).toBeNull()
  })

  it('is left out when the administrator has no issued advances anywhere', async () => {
    companiesResponse = () => ok({ companies: [], accessibleCompanies: [] })
    await open()
    expect(screen.queryByText('Companies')).toBeNull()
  })
})

describe("another company's open advances", () => {
  it("are not links (the advance page reads the session's own company) and the page says why", async () => {
    await open()
    fireEvent.click(
      within(screen.getByTestId('company-row-co-b-IQD')).getByRole('button', { name: 'Company B' }),
    )
    await waitFor(() => {
      expect(screen.getByText('B-0001')).toBeInTheDocument()
    })
    expect(screen.getByText('Switch to this company to open an advance.')).toBeInTheDocument()
    fireEvent.click(screen.getByText('B-0001'))
    expect(screen.queryByTestId('path')).toBeNull()
  })

  it("the session company's open advances still open the advance", async () => {
    await open()
    expect(screen.queryByText('Switch to this company to open an advance.')).toBeNull()
    fireEvent.click(screen.getByText('A-0001'))
    await waitFor(() => {
      expect(screen.getByTestId('path').textContent).toBe('/finance/advances/adv-1')
    })
  })

  it('read in the shared advance status words', async () => {
    await open()
    expect(screen.getByText('Partly Settled')).toBeInTheDocument()
    expect(screen.getByText('Issued', { selector: 'span' })).toBeInTheDocument()
  })
})

describe('a failed load', () => {
  it("shows the server's reason instead of an empty page", async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? refuse(500, 'Failed to load dashboard')
        : ok(companiesData),
    )
    await open()
    expect(toasts()).toContain('Failed to load dashboard')
  })

  it('falls back to a plain sentence when the server gave none', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? Promise.reject(new Error('network'))
        : ok(companiesData),
    )
    await open()
    expect(toasts()).toContain('Could not load the advances.')
  })
})

describe('Arabic', () => {
  it('reads in Arabic with no raw key on the page', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await open()
    expect(screen.getByText('الشركات')).toBeInTheDocument()
    expect(screen.getByText('إجمالي المصروف')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/fin\.advDash\./)
    expect(screen.getByTestId('employee-row-emp-bob-IQD').textContent).toContain('0 مفتوحة')
  })

  it('has the same keys in both languages for this page', async () => {
    const en = (await import('../../../../i18n/locales/en.json')).default as {
      fin: { advDash: Record<string, string> }
    }
    const ar = (await import('../../../../i18n/locales/ar.json')).default as {
      fin: { advDash: Record<string, string> }
    }
    expect(Object.keys(ar.fin.advDash).sort()).toEqual(Object.keys(en.fin.advDash).sort())
  })
})
