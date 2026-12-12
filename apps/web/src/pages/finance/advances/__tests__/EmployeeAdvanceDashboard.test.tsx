// The Employee Advances dashboard: company chips, one card per currency with the ticked companies added together, and one
// employee table across them (a Company column when more than one is ticked).
//
// Before: a Companies table showed one company at a time. A system administrator can now tick several companies and the page
// asks the server for them in one request. The server is the authority on who may see which company and refuses the whole
// request when one is not allowed; these tests cover what the page asks for, what it draws and what it does with a refusal.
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

const NY = 'co-ny' // the session's company: Nishtimani Yakam
const AW = 'co-aw'
const NF = 'co-nf'

const totals = (
  currency_code: string,
  o: Partial<{
    advance_count: number
    open_count: number
    employee_count: number
    waiting_count: number
    total_waiting: number
    total_issued: number
    total_settled: number
    total_returned: number
    total_outstanding: number
  }>,
) => ({
  currency_code,
  advance_count: 0,
  open_count: 0,
  employee_count: 0,
  waiting_count: 0,
  total_waiting: 0,
  total_issued: 0,
  total_settled: 0,
  total_returned: 0,
  total_outstanding: 0,
  ...o,
})
const emp = (
  company_id: string,
  company_name: string,
  employee_id: string,
  employee_name: string,
  currency_code: string,
  o: Partial<{
    advance_count: number
    open_count: number
    waiting_count: number
    total_waiting: number
    total_issued: number
    total_settled: number
    total_returned: number
    total_outstanding: number
  }>,
) => ({
  company_id,
  company_name,
  employee_id,
  employee_name,
  currency_code,
  advance_count: 0,
  open_count: 0,
  waiting_count: 0,
  total_waiting: 0,
  total_issued: 0,
  total_settled: 0,
  total_returned: 0,
  total_outstanding: 0,
  ...o,
})
const adv = (
  id: string,
  company_id: string,
  company_name: string,
  advance_number: string,
  employee_name: string,
  currency_code: string,
  status: string,
  amount: number,
  settled: number,
) => ({
  id,
  company_id,
  company_name,
  advance_number,
  employee_id: `e-${id}`,
  employee_name,
  amount,
  settled_amount: settled,
  returned_amount: 0,
  outstanding_amount: amount - settled,
  currency_code,
  status,
  approved_at: null,
})

const NY_NAME = 'Nishtimani Yakam'
const AW_NAME = 'Al Watanyia'
const NF_NAME = 'Nishtimani Factory'

const R_NY = {
  companies: [{ id: NY, name: NY_NAME }],
  advances: [
    adv('a1', NY, NY_NAME, 'NY-ADV-0001', 'bashar kairo', 'IQD', 'approved', 100_000_000, 0),
    adv(
      'a2',
      NY,
      NY_NAME,
      'NY-ADV-0002',
      'Fernando Kakony',
      'IQD',
      'partially_settled',
      10_000_000,
      8_916_887.3,
    ),
  ],
  by_employee: [
    emp(NY, NY_NAME, 'emp-bashar', 'bashar kairo', 'IQD', {
      advance_count: 1,
      open_count: 1,
      total_issued: 100_000_000,
      total_outstanding: 100_000_000,
    }),
    emp(NY, NY_NAME, 'emp-fernando', 'Fernando Kakony', 'IQD', {
      // three advances were issued to him, two are still open
      advance_count: 3,
      open_count: 2,
      total_issued: 10_000_000,
      total_settled: 8_916_887.3,
      total_outstanding: 1_083_112.7,
    }),
    emp(NY, NY_NAME, 'emp-zain', 'zain ali', 'IQD', {
      waiting_count: 5,
      total_waiting: 11_099_000,
    }),
    emp(NY, NY_NAME, 'emp-fadi', 'Fadi William', 'USD', { waiting_count: 1, total_waiting: 440 }),
  ],
  totals: [
    totals('IQD', {
      advance_count: 4,
      open_count: 3,
      employee_count: 2,
      waiting_count: 12,
      total_waiting: 35_024_250,
      total_issued: 110_000_000,
      total_settled: 8_916_887.3,
      total_outstanding: 101_083_112.7,
    }),
    totals('USD', {
      advance_count: 1,
      open_count: 1,
      employee_count: 1,
      waiting_count: 1,
      total_waiting: 440,
      total_issued: 100_000,
      total_settled: 10_269.69,
      total_outstanding: 89_730.31,
    }),
  ],
}
const R_AW = {
  companies: [{ id: AW, name: AW_NAME }],
  advances: [adv('b1', AW, AW_NAME, 'AW-ADV-0001', 'Employee A', 'IQD', 'approved', 1_000_000, 0)],
  by_employee: [
    emp(AW, AW_NAME, 'emp-a', 'Employee A', 'IQD', {
      advance_count: 1,
      open_count: 1,
      total_issued: 1_000_000,
      total_outstanding: 1_000_000,
    }),
    emp(AW, AW_NAME, 'emp-b', 'Employee B', 'IQD', { waiting_count: 5, total_waiting: 8_760_000 }),
  ],
  totals: [
    totals('IQD', {
      advance_count: 1,
      open_count: 1,
      employee_count: 1,
      waiting_count: 5,
      total_waiting: 8_760_000,
      total_issued: 1_000_000,
      total_outstanding: 1_000_000,
    }),
    totals('USD', { waiting_count: 1, total_waiting: 2_000 }),
  ],
}
const R_NY_AW = {
  companies: [
    { id: AW, name: AW_NAME },
    { id: NY, name: NY_NAME },
  ],
  advances: [...R_NY.advances, ...R_AW.advances],
  by_employee: [...R_NY.by_employee.slice(0, 2), ...R_AW.by_employee, ...R_NY.by_employee.slice(2)],
  totals: [
    totals('IQD', {
      advance_count: 5,
      open_count: 4,
      employee_count: 3,
      waiting_count: 17,
      total_waiting: 43_784_250,
      total_issued: 111_000_000,
      total_settled: 8_916_887.3,
      total_outstanding: 102_083_112.7,
    }),
    totals('USD', {
      advance_count: 1,
      open_count: 1,
      employee_count: 1,
      waiting_count: 2,
      total_waiting: 2_440,
      total_issued: 100_000,
      total_settled: 10_269.69,
      total_outstanding: 89_730.31,
    }),
  ],
}
const R_ALL = {
  companies: [
    { id: AW, name: AW_NAME },
    { id: NF, name: NF_NAME },
    { id: NY, name: NY_NAME },
  ],
  advances: R_NY_AW.advances,
  by_employee: R_NY_AW.by_employee,
  totals: [
    totals('IQD', {
      advance_count: 5,
      open_count: 4,
      employee_count: 3,
      waiting_count: 21,
      total_waiting: 55_741_500,
      total_issued: 111_000_000,
      total_settled: 8_916_887.3,
      total_outstanding: 102_083_112.7,
    }),
    totals('USD', {
      advance_count: 1,
      open_count: 1,
      employee_count: 1,
      waiting_count: 6,
      total_waiting: 9_560,
      total_issued: 100_000,
      total_settled: 10_269.69,
      total_outstanding: 89_730.31,
    }),
  ],
}
const ACCESSIBLE = [
  { id: AW, name: AW_NAME },
  { id: NF, name: NF_NAME },
  { id: NY, name: NY_NAME },
]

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

let accessible = ACCESSIBLE
let companiesResponse: () => Promise<unknown> = () =>
  ok({ companies: [], accessibleCompanies: accessible })
function wireApi() {
  apiGet.mockImplementation((url: string, config?: GetConfig) => {
    if (url === '/finance/advances/dashboard/companies') return companiesResponse()
    if (url === '/finance/advances/dashboard') {
      const key = (config?.params?.company_ids ?? '').split(',').filter(Boolean).sort().join(',')
      if (key === '') return ok(R_NY)
      if (key === AW) return ok(R_AW)
      if (key === [AW, NY].sort().join(',')) return ok(R_NY_AW)
      if (key === [AW, NF, NY].sort().join(',')) return ok(R_ALL)
      return refuse(404, `unexpected companies ${key}`)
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
      companyId: NY,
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
  // the chips arrive with their own request
  await waitFor(() => {
    expect(apiGet).toHaveBeenCalled()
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
const sentIds = () =>
  (sentConfig('/finance/advances/dashboard')?.params?.company_ids ?? '')
    .split(',')
    .filter(Boolean)
    .sort()
const chip = (id: string) => screen.getByTestId(`company-chip-${id}`)
const box = (id: string) => within(chip(id)).getByRole('checkbox')
const card = (cur: string) => screen.getByTestId(`currency-card-${cur}`)
const tick = async (id: string) => {
  const before = calls('/finance/advances/dashboard').length
  fireEvent.click(box(id))
  await waitFor(() => {
    expect(calls('/finance/advances/dashboard').length).toBeGreaterThan(before)
  })
  await waitFor(() => {
    expect(screen.queryByText('Loading...')).toBeNull()
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  accessible = ACCESSIBLE
  companiesResponse = () => ok({ companies: [], accessibleCompanies: accessible })
  wireApi()
  useToastStore.setState({ toasts: [] })
  setUser('system_admin')
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('the company chips (system administrators)', () => {
  it('shows one chip per company the administrator can see, with only the session company ticked', async () => {
    await open()
    await waitFor(() => {
      expect(chip(NY)).toBeInTheDocument()
    })
    expect(box(NY)).toBeChecked()
    expect(box(AW)).not.toBeChecked()
    expect(box(NF)).not.toBeChecked()
    expect(within(chip(AW)).getByText(AW_NAME)).toBeInTheDocument()
  })

  it('asks for the plain dashboard first (no company list in the request)', async () => {
    await open()
    expect(sentConfig('/finance/advances/dashboard', 'first')).toEqual({ params: {} })
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(1)
  })

  it('is not asked for, and not drawn, for anyone else', async () => {
    setUser('company_admin')
    await open()
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(0)
    expect(screen.queryByText('Companies')).toBeNull()
    expect(screen.queryByTestId(`company-chip-${AW}`)).toBeNull()
    // their own company still reads, and says whose it is
    expect(within(card('IQD')).getByText(NY_NAME)).toBeInTheDocument()
  })

  it('is left out when the administrator has only one company', async () => {
    accessible = [{ id: NY, name: NY_NAME }]
    await open()
    await waitFor(() => {
      expect(calls('/finance/advances/dashboard/companies')).toHaveLength(1)
    })
    expect(screen.queryByText('Companies')).toBeNull()
  })

  it('shows why the company list could not load', async () => {
    companiesResponse = () =>
      refuse(403, 'Only a system administrator can see advances across companies')
    await open()
    await waitFor(() => {
      expect(toasts()).toContain('Only a system administrator can see advances across companies')
    })
    expect(screen.queryByText('Companies')).toBeNull()
  })
})

describe('adding companies together', () => {
  it('asks the server for the ticked companies in ONE request', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    expect(sentIds()).toEqual([AW, NY].sort())
    expect(box(AW)).toBeChecked()
    expect(box(NY)).toBeChecked()
  })

  it('adds the companies together per currency in the cards, and says so', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    const iqd = card('IQD')
    expect(within(iqd).getByText('2 companies added together')).toBeInTheDocument()
    expect(within(iqd).getByTestId('outstanding-IQD').textContent).toContain('102,083,112.7')
    expect(iqd.textContent).toContain('111,000,000') // issued
    expect(iqd.textContent).toContain('43,784,250') // not paid out yet
    expect(iqd.textContent).toContain('17 waiting')
    // open advances and the employees holding them are counted over both companies
    expect(iqd.textContent).toContain('Open advances: 4 · Employees: 3')
    // a currency's card never mentions the other currency
    expect(iqd.textContent).not.toContain('USD')
    const usd = card('USD')
    expect(within(usd).getByTestId('outstanding-USD').textContent).toContain('89,730.31')
    expect(usd.textContent).toContain('2,440')
    expect(usd.textContent).not.toContain('IQD')
  })

  it('shows the company on every row once more than one is ticked', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    // one company: no Company column
    expect(screen.queryByRole('columnheader', { name: 'Company' })).toBeNull()
    await tick(AW)
    expect(screen.getAllByRole('columnheader', { name: 'Company' }).length).toBeGreaterThanOrEqual(
      1,
    )
    const a = screen.getByTestId(`employee-row-${AW}-emp-a-IQD`)
    expect(within(a).getByText(AW_NAME)).toBeInTheDocument()
    const bashar = screen.getByTestId(`employee-row-${NY}-emp-bashar-IQD`)
    expect(within(bashar).getByText(NY_NAME)).toBeInTheDocument()
    expect(screen.getByText('Across 2 companies')).toBeInTheDocument()
  })

  it('lists the open advances of every ticked company, each with its company', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    expect(screen.getByText('AW-ADV-0001')).toBeInTheDocument()
    expect(screen.getByText('NY-ADV-0001')).toBeInTheDocument()
  })

  it('adds all three with Select all', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    await waitFor(() => {
      expect(card('IQD')).toBeInTheDocument()
      expect(within(card('IQD')).getByText('3 companies added together')).toBeInTheDocument()
    })
    expect(sentIds()).toEqual([AW, NF, NY].sort())
    for (const id of [AW, NF, NY]) expect(box(id)).toBeChecked()
    expect(card('IQD').textContent).toContain('55,741,500')
  })

  it('goes back to the session company alone with "Only my company"', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    fireEvent.click(screen.getByRole('button', { name: 'Only my company' }))
    await waitFor(() => {
      expect(within(card('IQD')).getByText(NY_NAME)).toBeInTheDocument()
    })
    expect(sentConfig('/finance/advances/dashboard')).toEqual({ params: {} })
    expect(box(NY)).toBeChecked()
    expect(box(AW)).not.toBeChecked()
  })

  it('can drop the session company and look at another one alone', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    await tick(NY)
    expect(sentIds()).toEqual([AW])
    expect(within(card('IQD')).getByText(AW_NAME)).toBeInTheDocument()
    expect(box(NY)).not.toBeChecked()
  })

  it('keeps at least one company ticked: unticking the last one does nothing', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    const before = calls('/finance/advances/dashboard').length
    fireEvent.click(box(NY))
    expect(box(NY)).toBeChecked()
    expect(calls('/finance/advances/dashboard')).toHaveLength(before)
  })

  it("shows the server's reason when a company is refused, and keeps what it had", async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    apiGet.mockImplementation((url: string, config?: GetConfig) => {
      if (url === '/finance/advances/dashboard' && config?.params?.company_ids)
        return refuse(404, 'Company not found or not accessible to you')
      return url === '/finance/advances/dashboard'
        ? ok(R_NY)
        : ok({ companies: [], accessibleCompanies: accessible })
    })
    fireEvent.click(box(AW))
    await waitFor(() => {
      expect(toasts()).toContain('Company not found or not accessible to you')
    })
    // the figures of the last good answer are still on screen
    expect(card('IQD').textContent).toContain('101,083,112.7')
  })
})

describe('what the cards show', () => {
  it('has one card per currency with outstanding, open advances, employees, issued, settled, returned and not paid out yet', async () => {
    await open()
    const iqd = card('IQD')
    expect(within(iqd).getByTestId('outstanding-IQD').textContent).toContain('101,083,112.7')
    expect(iqd.textContent).toContain('Open advances: 3 · Employees: 2')
    for (const label of ['Issued', 'Settled', 'Returned', 'Not Paid Out Yet'])
      expect(within(iqd).getByText(label)).toBeInTheDocument()
    expect(iqd.textContent).toContain('110,000,000')
    expect(iqd.textContent).toContain('8,916,887.3')
    expect(iqd.textContent).toContain('35,024,250')
    expect(iqd.textContent).toContain('12 waiting')
  })

  it('names the company on a single-company card, and has no "added together"', async () => {
    await open()
    expect(within(card('IQD')).getByText(NY_NAME)).toBeInTheDocument()
    expect(screen.queryByText(/added together/)).toBeNull()
  })

  it('shows a dash for not paid out yet when nothing is waiting in that currency', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? ok({
            ...R_NY,
            totals: [
              totals('IQD', {
                advance_count: 1,
                open_count: 1,
                employee_count: 1,
                total_issued: 5,
                total_outstanding: 5,
              }),
            ],
          })
        : ok({ companies: [], accessibleCompanies: accessible }),
    )
    await open()
    const stat = within(card('IQD')).getByText('Not Paid Out Yet').parentElement
    if (!stat) throw new Error('no stat')
    expect(stat.textContent).toContain('—')
  })

  it('has no cards and says so when there are no advances', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? ok({ companies: [{ id: NY, name: NY_NAME }], advances: [], by_employee: [], totals: [] })
        : ok({ companies: [], accessibleCompanies: accessible }),
    )
    await open()
    expect(screen.getByText('No advances.')).toBeInTheDocument()
    expect(screen.getByText('No open advances.')).toBeInTheDocument()
    expect(screen.queryByTestId('currency-card-IQD')).toBeNull()
  })
})

describe('the employee table', () => {
  it('shows advances and how many are open, not paid out yet, issued, settled, returned and outstanding', async () => {
    await open()
    const row = within(screen.getByTestId(`employee-row-${NY}-emp-fernando-IQD`)).getAllByRole(
      'cell',
    )
    // Employee, Advances, Not paid out yet, Issued, Settled, Returned, Outstanding
    expect(row[0].textContent).toBe('Fernando Kakony')
    expect(row[1].textContent).toBe('3· 2 open')
    expect(row[2].textContent).toBe('—')
    expect(row[3].textContent).toContain('10,000,000')
    expect(row[4].textContent).toContain('8,916,887.3')
    expect(row[6].textContent).toContain('1,083,112.7')
  })

  it('shows an employee whose advances are all waiting for the cash, with nothing issued', async () => {
    await open()
    const zain = within(screen.getByTestId(`employee-row-${NY}-emp-zain-IQD`)).getAllByRole('cell')
    expect(zain[1].textContent).toBe('0· 0 open')
    expect(zain[2].textContent).toContain('11,099,000')
    expect(zain[2].textContent).toContain('5 waiting')
    for (const i of [3, 4, 5, 6]) expect(zain[i].textContent).toContain('0 IQD')
  })

  it('keeps each currency in its own row', async () => {
    await open()
    const fadi = screen.getByTestId(`employee-row-${NY}-emp-fadi-USD`)
    expect(fadi.textContent).toContain('440')
    expect(fadi.textContent).not.toContain('IQD')
  })

  it('explains the not-paid-out column on its header and its card', async () => {
    await open()
    const heads = screen.getAllByText('Not Paid Out Yet', { selector: 'th' })
    expect(heads).toHaveLength(1)
    expect(heads[0].getAttribute('title')).toMatch(/not part of Issued, Settled or Outstanding/)
  })
})

describe("another company's open advances", () => {
  it('are not links, and the page says why', async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    expect(screen.queryByText('Switch to this company to open an advance.')).toBeNull()
    await tick(AW)
    expect(screen.getByText('Switch to this company to open an advance.')).toBeInTheDocument()
    fireEvent.click(screen.getByText('AW-ADV-0001'))
    expect(screen.queryByTestId('path')).toBeNull()
  })

  it("the session company's open advances still open the advance, even next to another company's", async () => {
    await open()
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    fireEvent.click(screen.getByText('NY-ADV-0001'))
    await waitFor(() => {
      expect(screen.getByTestId('path').textContent).toBe('/finance/advances/a1')
    })
  })

  it('read in the shared advance status words', async () => {
    await open()
    expect(screen.getByText('Partly Settled')).toBeInTheDocument()
    expect(screen.getByText('Issued', { selector: 'span' })).toBeInTheDocument()
  })
})

describe('refresh and failures', () => {
  it('Refresh reloads the figures and the company list together', async () => {
    await open()
    expect(calls('/finance/advances/dashboard')).toHaveLength(1)
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => {
      expect(calls('/finance/advances/dashboard')).toHaveLength(2)
    })
    expect(calls('/finance/advances/dashboard/companies')).toHaveLength(2)
  })

  it("shows the server's reason when the dashboard cannot load", async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? refuse(500, 'Failed to load dashboard')
        : ok({ companies: [], accessibleCompanies: accessible }),
    )
    await open()
    expect(toasts()).toContain('Failed to load dashboard')
  })

  it('falls back to a plain sentence when the server gave none', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/advances/dashboard'
        ? Promise.reject(new Error('network'))
        : ok({ companies: [], accessibleCompanies: accessible }),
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
    await waitFor(() => {
      expect(chip(AW)).toBeInTheDocument()
    })
    await tick(AW)
    expect(screen.getByText('الشركات')).toBeInTheDocument()
    expect(screen.getByText('تحديد الكل')).toBeInTheDocument()
    expect(within(card('IQD')).getByText('مجموع 2 شركات')).toBeInTheDocument()
    expect(card('IQD').textContent).toContain('السلف المفتوحة: 4')
    expect(document.body.textContent).not.toMatch(/fin\.advDash\./)
    expect(screen.getByTestId(`employee-row-${NY}-emp-zain-IQD`).textContent).toContain(
      '5 بانتظار الصرف',
    )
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
