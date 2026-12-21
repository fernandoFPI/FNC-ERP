// The new-RFQ / edit-project form.
//
//   * Budget Amount is gone (nothing sends budgetAmount any more; an edit keeps the budget the project has).
//   * Playbook #188: Financials (Bid Price, Internal Cost Estimate, withholding tax) and Execution Dates are NOT on the
//     form for a normal project: bid pricing lives on the Bidding tab, the planned dates are asked at the award step.
//     A Direct Supply project starts in Execution with no Bidding stage, so for that type, and only that type, the form
//     keeps both cards. The WHT and Bid Price tests below therefore run with Project Type = Direct Supply.
//   * Project Location is a dropdown of the governorates of Iraq (a legacy free-text value is kept, never blanked).
//   * A Withholding Tax block carries the three settings an invoice has (applies, scenario, rate), and shows
//     the estimate, Bid Price x rate, while the Bid Price is typed.
//   * The one Currency selector labels the Bid Price as well, so the tax carries the right currency.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import i18n from '../../../../i18n'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import ProjectForm from '../ProjectForm'

// What the form hands to a mutation. Typed, so the tests read the call without casts.
interface MutationCall {
  variables: { id?: string; input: Record<string, unknown> }
}
const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  createRFQ: vi.fn<[MutationCall], Promise<unknown>>(),
  updateProject: vi.fn<[MutationCall], Promise<unknown>>(),
  get: vi.fn(),
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mocks.useQuery(...args),
    useMutation: (doc: { definitions: { name?: { value: string } }[] }) => [
      doc.definitions[0]?.name?.value === 'CreateRFQ' ? mocks.createRFQ : mocks.updateProject,
      { loading: false },
    ],
  }
})
vi.mock('../../../../lib/axios', () => ({ api: { get: mocks.get } }))

const PROJECT = {
  id: 'p-1',
  code: 'PRJ-2026-0007',
  name: 'Tagline Rope',
  status: 'ongoing',
  lifecyclePhase: 'scope_review',
  projectType: 'construction',
  contractName: null,
  projectLocation: null,
  clientName: 'TAQA',
  clientContact: null,
  projectValue: 1000,
  budgetAmount: 5000,
  budgetCurrency: 'USD',
  projectValueCurrency: 'IQD', // the legacy label the old form left behind
  plannedStartDate: null,
  plannedEndDate: null,
  description: null,
  receivingDate: '2026-11-01',
  submissionDate: '2026-11-20',
  submissionTime: null,
  siteVisitDate: null,
  siteVisitTime: null,
  questionDate: null,
  questionTime: null,
  rfqEstimatedCost: null,
  managerId: null,
  whtApplies: false,
  whtScenario: null,
  whtRate: 0,
  whtAmount: null,
}

function renderForm(path = '/projects/new') {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/projects/new" element={<ProjectForm />} />
          <Route path="/projects/:id/edit" element={<ProjectForm />} />
          <Route path="/projects/:id" element={<div>project detail page</div>} />
          <Route path="/projects" element={<div>projects list page</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

/** The text input under a field's label (the form's labels are not tied to their inputs). */
function inputOf(label: string): HTMLInputElement {
  const el = screen.getByText(label).closest('div')?.querySelector('input')
  if (!el) throw new Error(`no input under "${label}"`)
  return el
}
const type = (label: string, value: string) => {
  fireEvent.change(inputOf(label), { target: { value } })
}
const tickWht = () => {
  fireEvent.click(screen.getByLabelText('Apply WHT to this project'))
}
const estimate = () => screen.getByTestId('estimated-wht').textContent
/** Project Type starts as Construction on a new form; Direct Supply is the one type that keeps the Financials card. */
const chooseDirectSupply = () => {
  fireEvent.click(screen.getByText('Construction'))
  fireEvent.mouseDown(screen.getByText('Direct Supply'))
}

function fillRequired() {
  fireEvent.change(screen.getByPlaceholderText('Enter project name'), {
    target: { value: 'Pipe Supply' },
  })
  type('Receiving Date *', '2026-11-10')
  type('Submission Deadline *', '2026-11-30')
}
async function submitNew() {
  fireEvent.click(screen.getByRole('button', { name: 'Create RFQ' }))
  await waitFor(() => {
    expect(mocks.createRFQ).toHaveBeenCalledTimes(1)
  })
  const call = mocks.createRFQ.mock.calls.at(0)
  if (!call) throw new Error('createRFQ was not called')
  return call[0].variables.input
}

// The form re-reads its fields in an effect that depends on the query's `data`, so the mock must hand back the SAME
// object on every render: a fresh one each time loops the component until the worker runs out of memory.
function answerProject(over: Record<string, unknown> = {}) {
  const result = { data: { project: { ...PROJECT, ...over } }, loading: false }
  const skipped = { data: undefined, loading: false }
  mocks.useQuery.mockImplementation((_doc: unknown, opts?: { skip?: boolean }) =>
    opts?.skip ? skipped : result,
  )
}

beforeEach(() => {
  mocks.useQuery.mockReset()
  answerProject()
  mocks.createRFQ.mockReset().mockResolvedValue({ data: { createRFQ: { id: 'new-1' } } })
  mocks.updateProject.mockReset().mockResolvedValue({ data: {} })
  mocks.get.mockReset().mockResolvedValue({ data: [] })
})

describe('Financials: Budget Amount is gone', () => {
  it('shows Bid Price and Internal Cost Estimate, and no Budget Amount', () => {
    renderForm()
    chooseDirectSupply()
    expect(screen.getByText('Bid Price (Project Value)')).toBeInTheDocument()
    expect(screen.getByText('Internal Cost Estimate')).toBeInTheDocument()
    expect(screen.queryByText(/budget amount/i)).not.toBeInTheDocument()
  })

  it('keeps the Currency selector, which now labels the Bid Price too', () => {
    renderForm()
    expect(screen.getByText('Currency')).toBeInTheDocument()
  })
})

describe('the withholding tax block', () => {
  it('starts off: a hint, and no scenario or rate to fill in', () => {
    renderForm()
    chooseDirectSupply()
    expect(screen.getByLabelText('Apply WHT to this project')).not.toBeChecked()
    expect(screen.getByText(/No withholding tax on this project/)).toBeInTheDocument()
    expect(screen.queryByText('WHT scenario')).not.toBeInTheDocument()
    expect(screen.queryByText('WHT rate (%)')).not.toBeInTheDocument()
  })

  it('ticking it shows the scenario (client withholds), a 3% rate like the invoice wizard, and no estimate yet', () => {
    renderForm()
    chooseDirectSupply()
    tickWht()
    expect(screen.getByText('WHT scenario')).toBeInTheDocument()
    expect(screen.getByText('Client withholds & pays tax authority')).toBeInTheDocument()
    expect(inputOf('WHT rate (%)').value).toBe('3')
    expect(estimate()).toBe('—')
    expect(screen.getByText('Enter the Bid Price to see the amount')).toBeInTheDocument()
  })

  it('the estimate follows the Bid Price, the rate and the currency as they are typed', () => {
    renderForm()
    chooseDirectSupply()
    tickWht()
    type('Bid Price (Project Value)', '200000')
    expect(estimate()).toMatch(/^6,?000(\.00)? IQD$/)
    expect(screen.getByText('Bid Price × rate')).toBeInTheDocument()

    type('WHT rate (%)', '5')
    expect(estimate()).toMatch(/^10,?000(\.00)? IQD$/)

    fireEvent.click(screen.getAllByText('IQD')[0])
    fireEvent.mouseDown(screen.getByText('USD'))
    expect(estimate()).toMatch(/ USD$/)
  })
})

describe('creating an RFQ', () => {
  it('sends the WHT settings, the currency on the Bid Price, and no Budget Amount', async () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    type('Bid Price (Project Value)', '200000')
    tickWht()
    type('WHT rate (%)', '3.25')
    fireEvent.click(screen.getAllByText('IQD')[0])
    fireEvent.mouseDown(screen.getByText('USD'))
    const input = await submitNew()
    expect(input).toMatchObject({
      name: 'Pipe Supply',
      projectType: 'direct_supply',
      projectValue: 200000,
      budgetCurrency: 'USD',
      projectValueCurrency: 'USD',
      whtApplies: true,
      whtScenario: 'client_withholds',
      whtRate: 0.0325,
    })
    expect('budgetAmount' in input).toBe(false)
    await waitFor(() => {
      expect(screen.getByText('project detail page')).toBeInTheDocument()
    })
  })

  it('sends the other scenario when it is chosen', async () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    tickWht()
    fireEvent.click(screen.getByText('Client withholds & pays tax authority'))
    fireEvent.mouseDown(screen.getByText('Client pays full — FNC remits annually'))
    const input = await submitNew()
    expect(input).toMatchObject({ whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.03 })
  })

  it('with WHT off it sends off, no scenario and a zero rate', async () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    tickWht()
    type('WHT rate (%)', '7')
    tickWht() // changed their mind
    const input = await submitNew()
    expect(input).toMatchObject({
      whtApplies: false,
      whtScenario: null,
      whtRate: 0,
      projectValueCurrency: 'IQD',
    })
  })

  it('refuses a rate the server would refuse, says so, and sends nothing', () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    tickWht()
    for (const bad of ['150', '3.456', '-1', '']) {
      type('WHT rate (%)', bad)
      fireEvent.click(screen.getByRole('button', { name: 'Create RFQ' }))
      expect(screen.getByText('0 to 100, up to 2 decimals'), `"${bad}"`).toBeInTheDocument()
      expect(mocks.createRFQ).not.toHaveBeenCalled()
    }
  })

  it('a bad rate does not matter while WHT is off', async () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    tickWht()
    type('WHT rate (%)', '999')
    tickWht()
    await submitNew()
  })
})

describe('editing a project', () => {
  const editWith = (over: Record<string, unknown>) => {
    answerProject({ projectType: 'direct_supply', ...over })
    renderForm('/projects/p-1/edit')
  }
  const submitEdit = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => {
      expect(mocks.updateProject).toHaveBeenCalledTimes(1)
    })
    const call = mocks.updateProject.mock.calls.at(0)
    if (!call) throw new Error('updateProject was not called')
    return call[0].variables
  }

  it('opens with the project’s WHT settings and the estimate they come to', async () => {
    editWith({ whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.0325, whtAmount: 32.5 })
    await waitFor(() => {
      expect(screen.getByLabelText('Apply WHT to this project')).toBeChecked()
    })
    expect(inputOf('WHT rate (%)').value).toBe('3.25')
    expect(screen.getByText('Client pays full — FNC remits annually')).toBeInTheDocument()
    expect(estimate()).toMatch(/^32\.5(0)? USD$/)
  })

  it('a project with WHT off opens unticked, and ticking it starts at 3%', async () => {
    editWith({})
    await waitFor(() => {
      expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
    })
    expect(screen.getByLabelText('Apply WHT to this project')).not.toBeChecked()
    tickWht()
    expect(inputOf('WHT rate (%)').value).toBe('3')
  })

  it('saving sends the settings and the currency, never a Budget Amount (so the stored budget is kept)', async () => {
    editWith({ whtApplies: true, whtScenario: 'fnc_pays', whtRate: 0.0325 })
    await waitFor(() => {
      expect(screen.getByLabelText('Apply WHT to this project')).toBeChecked()
    })
    type('WHT rate (%)', '4')
    const v = await submitEdit()
    expect(v.id).toBe('p-1')
    expect(v.input).toMatchObject({
      whtApplies: true,
      whtScenario: 'fnc_pays',
      whtRate: 0.04,
      budgetCurrency: 'USD',
      projectValueCurrency: 'USD',
    })
    expect('budgetAmount' in v.input).toBe(false)
    await waitFor(() => {
      expect(screen.getByText('project detail page')).toBeInTheDocument()
    })
  })

  it('unticking WHT and saving turns it off', async () => {
    editWith({ whtApplies: true, whtScenario: 'client_withholds', whtRate: 0.03 })
    await waitFor(() => {
      expect(screen.getByLabelText('Apply WHT to this project')).toBeChecked()
    })
    tickWht()
    const v = await submitEdit()
    expect(v.input).toMatchObject({ whtApplies: false, whtScenario: null, whtRate: 0 })
  })
})

// ── Playbook #188 ──────────────────────────────────────────────────────────────────────────────────────────────

const PRICING_LABELS = [
  'Bid Price (Project Value)',
  'Internal Cost Estimate',
  'Withholding Tax (WHT)',
  'Planned Start Date',
  'Planned End Date',
]
const PRICING_KEYS = [
  'projectValue',
  'rfqEstimatedCost',
  'whtApplies',
  'whtScenario',
  'whtRate',
  'plannedStartDate',
  'plannedEndDate',
]

describe('a normal project no longer has Financials or Execution Dates on the form', () => {
  it('a new RFQ shows neither card, but keeps the Currency, the RFQ dates and the rest', () => {
    renderForm()
    for (const label of PRICING_LABELS)
      expect(screen.queryByText(label), label).not.toBeInTheDocument()
    expect(screen.queryByText('Financials')).not.toBeInTheDocument()
    expect(screen.queryByText('Execution Dates')).not.toBeInTheDocument()
    expect(screen.getByText('Currency')).toBeInTheDocument()
    expect(screen.getByText('RFQ Dates')).toBeInTheDocument()
    expect(screen.getByText('Project Manager')).toBeInTheDocument()
  })

  it('choosing Direct Supply brings both cards back, choosing another type takes them away again', () => {
    renderForm()
    chooseDirectSupply()
    for (const label of PRICING_LABELS) expect(screen.getByText(label), label).toBeInTheDocument()

    fireEvent.click(screen.getByText('Direct Supply'))
    fireEvent.mouseDown(screen.getByText('Supply'))
    for (const label of PRICING_LABELS)
      expect(screen.queryByText(label), label).not.toBeInTheDocument()
  })

  it('creating one sends no bid price, estimate, tax or planned date, only the currency that labels the project', async () => {
    renderForm()
    fillRequired()
    const input = await submitNew()
    expect(input).toMatchObject({
      name: 'Pipe Supply',
      projectType: 'construction',
      budgetCurrency: 'IQD',
      projectValueCurrency: 'IQD',
    })
    for (const key of PRICING_KEYS) expect(key in input, key).toBe(false)
  })

  it('a Direct Supply typed value is not sent if the type is changed back before saving', async () => {
    renderForm()
    chooseDirectSupply()
    fillRequired()
    type('Bid Price (Project Value)', '5000')
    fireEvent.click(screen.getByText('Direct Supply'))
    fireEvent.mouseDown(screen.getByText('Construction'))
    const input = await submitNew()
    for (const key of PRICING_KEYS) expect(key in input, key).toBe(false)
  })

  it('editing one leaves what is stored alone: nothing about price, tax or dates is sent', async () => {
    answerProject({
      whtApplies: true,
      whtScenario: 'fnc_pays',
      whtRate: 0.05,
      plannedStartDate: '2026-12-01',
      plannedEndDate: '2027-03-01',
      rfqEstimatedCost: 700,
    })
    renderForm('/projects/p-1/edit')
    await waitFor(() => {
      expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
    })
    expect(screen.queryByText('Execution Dates')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => {
      expect(mocks.updateProject).toHaveBeenCalledTimes(1)
    })
    const input = mocks.updateProject.mock.calls.at(0)?.[0].variables.input ?? {}
    expect(input).toMatchObject({ name: 'Tagline Rope', budgetCurrency: 'USD' })
    for (const key of PRICING_KEYS) expect(key in input, key).toBe(false)
  })

  it('a stored tax rate the form would refuse (150%) cannot stop a normal project from being saved', async () => {
    answerProject({ whtApplies: true, whtScenario: 'fnc_pays', whtRate: 1.5 })
    renderForm('/projects/p-1/edit')
    await waitFor(() => {
      expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => {
      expect(mocks.updateProject).toHaveBeenCalledTimes(1)
    })
  })
})

describe('Project Location is a dropdown of the governorates of Iraq', () => {
  const box = (): HTMLElement => {
    const el = screen
      .getByText('Project Location')
      .parentElement?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
    if (!el) throw new Error('no Project Location dropdown')
    return el
  }
  const optionTexts = () =>
    within(screen.getByRole('listbox', { name: 'Project Location' }))
      .getAllByRole('option')
      .map((o) => o.textContent)
  const pick = (name: string) => {
    fireEvent.click(box())
    fireEvent.mouseDown(
      within(screen.getByRole('listbox', { name: 'Project Location' })).getByText(name),
    )
  }

  it('is a dropdown, not a text box', () => {
    renderForm()
    expect(box()).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/location/i)).not.toBeInTheDocument()
  })

  it('lists none, then the 18 governorates and Halabja, in English', () => {
    renderForm()
    fireEvent.click(box())
    const texts = optionTexts()
    expect(texts).toHaveLength(20)
    expect(texts[0]).toBe('— None —')
    expect(texts.slice(1)).toContain('Halabja')
    expect(texts.slice(1)).toEqual(
      expect.arrayContaining([
        'Baghdad',
        'Basra',
        'Erbil',
        'Sulaymaniyah',
        'Duhok',
        'Wasit',
        'Salah ad-Din',
      ]),
    )
  })

  it('what is chosen is what is sent: the English name', async () => {
    renderForm()
    fillRequired()
    pick('Basra')
    const input = await submitNew()
    expect(input.projectLocation).toBe('Basra')
  })

  it('left alone it sends no location', async () => {
    renderForm()
    fillRequired()
    const input = await submitNew()
    expect(input.projectLocation).toBeNull()
  })

  it('opening an old project whose location is free text keeps it, named as the current value, and saving does not change it', async () => {
    answerProject({ projectLocation: 'Hamrin' })
    renderForm('/projects/p-1/edit')
    await waitFor(() => {
      expect(screen.getByText('Hamrin (current value)')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => {
      expect(mocks.updateProject).toHaveBeenCalledTimes(1)
    })
    expect(mocks.updateProject.mock.calls.at(0)?.[0].variables.input.projectLocation).toBe('Hamrin')
  })

  it('the old free text stays a choice while the box is open, next to the governorates', async () => {
    answerProject({ projectLocation: 'DDP Basra' })
    renderForm('/projects/p-1/edit')
    await waitFor(() => {
      expect(screen.getByText('DDP Basra (current value)')).toBeInTheDocument()
    })
    fireEvent.click(box())
    expect(optionTexts()).toEqual(
      expect.arrayContaining(['DDP Basra (current value)', 'Basra', 'Baghdad']),
    )
  })

  it('a location that is a governorate in other capitals or another spelling becomes the governorate', async () => {
    for (const [stored, shown] of [
      ['basra', 'Basra'],
      [' BAGHDAD ', 'Baghdad'],
      ['Basrah', 'Basra'],
      ['Hawler', 'Erbil'],
    ] as const) {
      mocks.updateProject.mockClear()
      answerProject({ projectLocation: stored })
      const { unmount } = renderForm('/projects/p-1/edit')
      await waitFor(() => {
        expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
      })
      expect(screen.queryByText(/current value/), stored).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
      await waitFor(() => {
        expect(mocks.updateProject).toHaveBeenCalledTimes(1)
      })
      expect(
        mocks.updateProject.mock.calls.at(0)?.[0].variables.input.projectLocation,
        stored,
      ).toBe(shown)
      unmount()
    }
  })

  it('a site or an incoterm is NOT guessed into a governorate', async () => {
    for (const stored of ['Tawke', 'Ankawa', 'EXW', 'Iraq, Kurdistan', 'Jordan']) {
      answerProject({ projectLocation: stored })
      const { unmount } = renderForm('/projects/p-1/edit')
      await waitFor(() => {
        expect(screen.getByText(`${stored} (current value)`)).toBeInTheDocument()
      })
      unmount()
    }
  })

  it('a project whose location is empty or unset shows none', async () => {
    answerProject({ projectLocation: null })
    renderForm('/projects/p-1/edit')
    await waitFor(() => {
      expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
    })
    expect(screen.queryByText(/current value/)).not.toBeInTheDocument()
  })

  describe('in Arabic', () => {
    afterEach(async () => {
      await i18n.changeLanguage('en')
    })

    it('the names are shown in Arabic and the English name is still what is sent', async () => {
      await i18n.changeLanguage('ar')
      renderForm()
      fireEvent.change(screen.getByPlaceholderText(i18n.t('proj.form.enterProjectName')), {
        target: { value: 'Pipe Supply' },
      })
      const label = i18n.t('proj.form.projectLocation')
      const field = screen
        .getByText(label)
        .parentElement?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
      if (!field) throw new Error('no dropdown')
      fireEvent.click(field)
      const list = screen.getByRole('listbox', { name: label })
      expect(within(list).getByText('البصرة')).toBeInTheDocument()
      expect(within(list).getByText('حلبجة')).toBeInTheDocument()
      expect(within(list).queryByText('Basra')).not.toBeInTheDocument()
      fireEvent.mouseDown(within(list).getByText('البصرة'))
      for (const el of document.querySelectorAll<HTMLInputElement>('input[type="date"]')) {
        fireEvent.change(el, { target: { value: '2026-11-10' } })
      }
      fireEvent.click(screen.getByRole('button', { name: i18n.t('proj.form.createRfq') }))
      await waitFor(() => {
        expect(mocks.createRFQ).toHaveBeenCalledTimes(1)
      })
      expect(mocks.createRFQ.mock.calls.at(0)?.[0].variables.input.projectLocation).toBe('Basra')
    })
  })
})
