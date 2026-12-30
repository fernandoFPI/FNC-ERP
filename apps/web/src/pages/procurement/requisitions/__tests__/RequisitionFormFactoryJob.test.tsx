// Purpose: Factory Job on the New Requisition form (playbook #178). A company other than the factory asks the factory to
// make something for one of its own projects. It is always tied to a project, has no delivery destination to choose
// (the factory takes the job over after the approval) and must carry a written purpose. The factory itself is never
// offered the card: the server refuses a factory asking itself.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'
import { useAuthStore } from '../../../../store/authStore'
import i18n from '../../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import type * as ReactRouterDomModule from 'react-router-dom'

const mockUseQuery = vi.fn()
const mockUseMutation = vi.fn()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (...args: unknown[]): unknown => mockUseQuery(...args),
    useMutation: (...args: unknown[]): unknown => mockUseMutation(...args),
    gql: actual.gql,
  }
})

const mockNavigate = vi.fn()
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouterDomModule>()
  return { ...actual, useNavigate: () => mockNavigate }
})

const createRequisition = vi.fn()
const t = (key: string) => i18n.t(key)

let RequisitionFormLazy: React.ComponentType = () => null
function mount(path = '/procurement/requisitions/new?projectId=proj-1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <RequisitionFormLazy />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const projectsResult = {
  data: { projects: { data: [{ id: 'proj-1', code: 'PRJ-001', name: 'Erbil Tower' }] } },
  loading: false,
}
const emptyResult = { data: undefined, loading: false }
// One stable object per company setup, so a mocked query never hands back a new one on every render.
const requesterCompanies = {
  data: {
    myCompanies: [
      {
        id: 'co-req',
        name: 'Al Watanyia',
        requires_jobsite_delivery: false,
        is_central_warehouse: false,
      },
      {
        id: 'co-fac',
        name: 'Nishtimani Factory',
        requires_jobsite_delivery: false,
        is_central_warehouse: true,
      },
    ],
  },
  loading: false,
}
let companiesResult: unknown = requesterCompanies

const setCompany = (companyId: string) => {
  useAuthStore.setState({ user: { companyId } as never })
}

beforeEach(async () => {
  vi.clearAllMocks()
  useToastStore.setState({ toasts: [] })
  companiesResult = requesterCompanies
  setCompany('co-req')
  mockUseQuery.mockImplementation(
    (
      doc: { definitions?: { kind?: string; name?: { value?: string } }[] },
      options?: { skip?: boolean },
    ) => {
      // a skipped query returns nothing, as Apollo does: the form must not skip the project list for a factory job
      if (options?.skip) return emptyResult
      const op = doc.definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value
      if (op === 'Projects') return projectsResult
      if (op === 'MyCompanies') return companiesResult
      return emptyResult
    },
  )
  createRequisition.mockResolvedValue({ data: { createRequisition: { id: 'req-new' } } })
  mockUseMutation.mockReturnValue([createRequisition, { loading: false }])
  RequisitionFormLazy = (await import('../RequisitionForm')).default
})

afterEach(() => {
  useAuthStore.setState({ user: null })
})

const selects = (c: HTMLElement) => [...c.querySelectorAll('select')]
const choosePurpose = (name: string) => {
  fireEvent.click(screen.getByRole('radio', { name }))
}
const chooseFactoryJob = (path?: string) => {
  const view = mount(path)
  choosePurpose(t('req.form.factoryJob'))
  return view
}
const toasts = () => useToastStore.getState().toasts.map((x) => x.message)
const submit = () => {
  fireEvent.click(screen.getByRole('button', { name: /create requisition/i }))
}
const typeReason = (value: string) => {
  fireEvent.change(screen.getByPlaceholderText(t('req.form.reasonPlaceholder')), {
    target: { value },
  })
}
const typeLine = (description: string) => {
  fireEvent.change(screen.getAllByPlaceholderText('Description')[0], {
    target: { value: description },
  })
}

interface Sent {
  purpose: string
  project_id?: string
  delivery_destination?: string
  reason?: string
  lines: { description: string; requested_currency_code?: string }[]
}
const sentInput = (): Sent =>
  ((createRequisition.mock.calls as unknown[][])[0][0] as { variables: { input: Sent } }).variables
    .input

describe('RequisitionForm: purpose Factory Job', () => {
  it('is offered right after Direct Supply to a company that is not the factory', () => {
    mount()
    const values = screen.getAllByRole('radio').map((o) => o.getAttribute('value'))
    expect(values).toContain('factory_job')
    expect(values.indexOf('factory_job')).toBe(values.indexOf('direct_supply') + 1)
    expect(screen.getByRole('radio', { name: t('req.form.factoryJob') })).toBeInTheDocument()
  })

  it('is not offered to the factory itself', () => {
    setCompany('co-fac')
    mount()
    const values = screen.getAllByRole('radio').map((o) => o.getAttribute('value'))
    expect(values).not.toContain('factory_job')
    expect(values).toEqual(['stock', 'project', 'direct_supply', 'expense', 'advance'])
  })

  it('is offered while the company list has not loaded (the server is the authority)', () => {
    companiesResult = emptyResult
    mount()
    expect(screen.getAllByRole('radio').map((o) => o.getAttribute('value'))).toContain(
      'factory_job',
    )
  })

  it('asks for a project, shows who makes it as a fixed answer and asks for no delivery destination', () => {
    const { container } = chooseFactoryJob()
    expect(screen.getByText('PRJ-001 — Erbil Tower')).toBeInTheDocument()
    const madeBy = selects(container).find((s) => s.querySelector('option[value="factory"]'))
    if (!madeBy) throw new Error('no "made by" box on the form')
    expect(madeBy).toBeDisabled()
    expect(madeBy).toHaveValue('factory')
    expect(screen.getByText(t('req.form.factoryJobFlowHint'))).toBeInTheDocument()
    // Project Supply's destination is a required choice; a factory job has none, and no jobsite-only box either.
    expect(screen.queryByText(/delivery destination/i)).not.toBeInTheDocument()
    expect(selects(container).some((s) => s.querySelector('option[value="jobsite"]'))).toBe(false)
  })

  it('has no lines and no price: the purpose says what to make and the factory prices it', () => {
    const { container } = chooseFactoryJob()
    expect(screen.queryByText(t('req.form.estUnitPrice'))).not.toBeInTheDocument()
    expect(screen.queryByText(t('req.form.estTotal'))).not.toBeInTheDocument()
    // the Lines card, its Add Line button and every line box are gone
    expect(container.querySelector('[data-tour="req-lines-card"]')).toBeNull()
    expect(screen.queryByText(t('req.form.lines'))).not.toBeInTheDocument()
    expect(screen.queryAllByPlaceholderText('Description')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /add line/i })).not.toBeInTheDocument()
    // the summary does not count lines or quantity either
    expect(screen.queryByText(t('req.form.lineItems'))).not.toBeInTheDocument()
    expect(screen.queryByText(t('req.form.totalQty'))).not.toBeInTheDocument()
    // another purpose still has the card, the price and the totals
    choosePurpose(t('req.form.projectSupply'))
    expect(container.querySelector('[data-tour="req-lines-card"]')).not.toBeNull()
    expect(screen.getByText(t('req.form.estUnitPrice'))).toBeInTheDocument()
    expect(screen.getByText(t('req.form.estTotal'))).toBeInTheDocument()
    expect(screen.getByText(t('req.form.lineItems'))).toBeInTheDocument()
  })

  it('asks for the purpose, like General Stock and Project Supply', () => {
    chooseFactoryJob()
    expect(screen.getByPlaceholderText(t('req.form.reasonPlaceholder'))).toBeInTheDocument()
  })

  it('has no line currency box: the factory sets the currency when it prices the job', () => {
    const { container } = chooseFactoryJob()
    expect(selects(container).some((s) => s.querySelector('option[value="USD"]'))).toBe(false)
  })

  it('says where it goes after it is created', () => {
    chooseFactoryJob()
    expect(screen.getByText(t('req.form.factoryJobSubmitHint'))).toBeInTheDocument()
  })

  it('does not create one with no project', () => {
    chooseFactoryJob('/procurement/requisitions/new')
    typeReason('A frame for the gate')
    submit()
    expect(createRequisition).not.toHaveBeenCalled()
    expect(toasts()).toContain(t('req.form.pleaseSelectAProject'))
  })

  it('does not create one with no written purpose', () => {
    chooseFactoryJob()
    submit()
    expect(createRequisition).not.toHaveBeenCalled()
    expect(toasts()).toContain(t('req.form.pleaseWriteThePurpose'))
    // spaces only is no purpose either
    typeReason('   ')
    submit()
    expect(createRequisition).not.toHaveBeenCalled()
  })

  it('is created with a project and a purpose alone: no line is asked for or sent', () => {
    chooseFactoryJob()
    typeReason('A frame for the gate')
    submit()
    expect(toasts()).not.toContain(t('req.form.addAtLeastOneLine'))
    expect(createRequisition).toHaveBeenCalledTimes(1)
    expect(sentInput().lines).toEqual([])
  })

  it('does not send lines typed under another purpose', () => {
    mount()
    choosePurpose(t('req.form.projectSupply'))
    typeLine('Steel frame')
    choosePurpose(t('req.form.factoryJob'))
    typeReason('A frame for the gate')
    submit()
    expect(createRequisition).toHaveBeenCalledTimes(1)
    expect(sentInput().purpose).toBe('factory_job')
    expect(sentInput().lines).toEqual([])
  })

  it('sends the purpose, the project and the trimmed purpose text, and no destination or currency', () => {
    chooseFactoryJob()
    typeReason('  A frame for the gate  ')
    submit()
    expect(createRequisition).toHaveBeenCalledTimes(1)
    const input = sentInput()
    expect(input.purpose).toBe('factory_job')
    expect(input.project_id).toBe('proj-1')
    expect(input.reason).toBe('A frame for the gate')
    expect(input.delivery_destination).toBeUndefined()
    expect(input.lines).toEqual([])
  })

  it('lists the project and the purpose, not lines, as what is still to do', () => {
    chooseFactoryJob('/procurement/requisitions/new')
    expect(screen.getByText(t('req.form.checkProject'))).toBeInTheDocument()
    expect(screen.getByText(t('req.form.checkReason'))).toBeInTheDocument()
    expect(screen.queryByText(t('req.form.checkLines'))).not.toBeInTheDocument()
    expect(screen.queryByText(t('req.form.checkDestination'))).not.toBeInTheDocument()
  })

  it('has its text in English and in Arabic', () => {
    const keys = [
      'req.form.factoryJob',
      'req.form.purposeFactoryJobDesc',
      'req.form.factoryJobMadeBy',
      'req.form.factoryJobMadeByValue',
      'req.form.factoryJobFlowHint',
      'req.form.factoryJobSubmitHint',
      'req.purpose.factory_job',
      'enum.factory_job',
    ]
    for (const lng of ['en', 'ar']) {
      for (const key of keys) {
        const text = i18n.t(key, { lng })
        expect(text, `${lng} ${key}`).not.toBe(key)
        expect(text, `${lng} ${key}`).not.toBe('')
      }
    }
    expect(i18n.t('req.form.factoryJob', { lng: 'ar' })).not.toBe(
      i18n.t('req.form.factoryJob', { lng: 'en' }),
    )
  })
})
