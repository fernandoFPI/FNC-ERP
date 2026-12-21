// The Client card of the New RFQ / Edit Project form (playbook #189): someone who may open the Clients list picks the
// client (the server fills the saved name and contact), anyone else types it as before. Only the ids that CHANGED are
// sent, so saving another field never rewrites the link.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import ProjectForm from '../ProjectForm'

interface MutationCall {
  variables: { id?: string; input: Record<string, unknown> }
}
const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  createRFQ: vi.fn<[MutationCall], Promise<unknown>>(),
  updateProject: vi.fn<[MutationCall], Promise<unknown>>(),
  get: vi.fn(),
  perms: new Set<string>(),
  pickerProps: null as null | {
    value: { clientId: string; contactId: string }
    typedName?: string
    typedContact?: string
    canCreate: boolean
  },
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
vi.mock('../../../../hooks/usePermission', () => ({
  usePermission: () => ({ can: (key: string) => mocks.perms.has(key), isSystemLevel: false }),
}))
// The picker is tested on its own (ClientPicker.test.tsx); here a stub stands for "the person chose something".
vi.mock('../../../../components/projects/ClientPicker', () => ({
  ClientPicker: (
    props: NonNullable<typeof mocks.pickerProps> & {
      onChange: (v: { clientId: string; contactId: string }) => void
    },
  ) => {
    mocks.pickerProps = props
    return (
      <div data-testid="client-picker">
        <button
          onClick={() => {
            props.onChange({ clientId: 'c-total', contactId: 'k-farah' })
          }}
        >
          pick total
        </button>
        <button
          onClick={() => {
            props.onChange({ clientId: 'c-total', contactId: 'k-noof' })
          }}
        >
          pick noof
        </button>
        <button
          onClick={() => {
            props.onChange({ clientId: '', contactId: '' })
          }}
        >
          pick none
        </button>
      </div>
    )
  },
}))

const PROJECT = {
  id: 'p-1',
  code: 'PRJ-1',
  name: 'Tagline Rope',
  status: 'ongoing',
  lifecyclePhase: 'scope_review',
  projectType: 'construction',
  contractName: null,
  projectLocation: null,
  clientName: 'Total energies',
  clientContact: 'farah',
  clientId: null,
  clientContactId: null,
  projectValue: null,
  budgetAmount: 0,
  budgetCurrency: 'USD',
  projectValueCurrency: 'USD',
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
function answerProject(over: Record<string, unknown> = {}) {
  const result = { data: { project: { ...PROJECT, ...over } }, loading: false }
  const skipped = { data: undefined, loading: false }
  mocks.useQuery.mockImplementation((_doc: unknown, opts?: { skip?: boolean }) =>
    opts?.skip ? skipped : result,
  )
}
const boxUnder = (label: string): HTMLInputElement => {
  const el = screen.getByText(label).closest('div')?.querySelector('input')
  if (!el) throw new Error(`no input under "${label}"`)
  return el
}
function fillRequired() {
  fireEvent.change(screen.getByPlaceholderText('Enter project name'), {
    target: { value: 'Pipe Supply' },
  })
  fireEvent.change(boxUnder('Receiving Date *'), { target: { value: '2026-11-10' } })
  fireEvent.change(boxUnder('Submission Deadline *'), { target: { value: '2026-11-30' } })
}
async function submitNew() {
  fireEvent.click(screen.getByRole('button', { name: 'Create RFQ' }))
  await waitFor(() => {
    expect(mocks.createRFQ).toHaveBeenCalledTimes(1)
  })
  return mocks.createRFQ.mock.calls[0][0].variables.input
}
async function submitEdit() {
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => {
    expect(mocks.updateProject).toHaveBeenCalledTimes(1)
  })
  return mocks.updateProject.mock.calls[0][0].variables.input
}
const loaded = async () => {
  await waitFor(() => {
    expect(screen.getByDisplayValue('Tagline Rope')).toBeInTheDocument()
  })
}

beforeEach(() => {
  mocks.useQuery.mockReset()
  answerProject()
  mocks.createRFQ.mockReset().mockResolvedValue({ data: { createRFQ: { id: 'new-1' } } })
  mocks.updateProject.mockReset().mockResolvedValue({ data: {} })
  mocks.get.mockReset().mockResolvedValue({ data: [] })
  mocks.perms = new Set()
  mocks.pickerProps = null
})

describe('someone who may NOT open the Clients list types the client, as before', () => {
  it('sees the two text boxes and no picker', () => {
    renderForm()
    expect(screen.queryByTestId('client-picker')).not.toBeInTheDocument()
    expect(screen.getByText('Client Name')).toBeInTheDocument()
  })

  it('sends the typed name and contact, and no client ids', async () => {
    renderForm()
    fillRequired()
    fireEvent.change(boxUnder('Client Name'), { target: { value: 'Typed Co' } })
    const input = await submitNew()
    expect(input).toMatchObject({ clientName: 'Typed Co' })
    expect('clientId' in input).toBe(false)
    expect('clientContactId' in input).toBe(false)
  })

  it('editing sends the text, never an id', async () => {
    renderForm('/projects/p-1/edit')
    await loaded()
    const input = await submitEdit()
    expect(input).toMatchObject({ clientName: 'Total energies', clientContact: 'farah' })
    expect('clientId' in input).toBe(false)
  })
})

describe('someone who may open the Clients list picks the client', () => {
  beforeEach(() => {
    mocks.perms = new Set(['projects.clients.view'])
  })

  it('sees the picker instead of the text boxes, with what the project holds typed now', async () => {
    answerProject({ clientName: 'Total energies', clientContact: 'farah' })
    renderForm('/projects/p-1/edit')
    await loaded()
    expect(screen.getByTestId('client-picker')).toBeInTheDocument()
    expect(screen.queryByText('Client Name')).not.toBeInTheDocument()
    expect(mocks.pickerProps).toMatchObject({
      typedName: 'Total energies',
      typedContact: 'farah',
      value: { clientId: '', contactId: '' },
    })
  })

  it('is offered to add a client only with the Manage Clients right', () => {
    renderForm()
    expect(mocks.pickerProps?.canCreate).toBe(false)
    mocks.perms = new Set(['projects.clients.view', 'projects.clients.edit'])
    mocks.pickerProps = null
    renderForm()
    expect(mocks.pickerProps).toMatchObject({ canCreate: true })
  })

  it('a new RFQ sends the two ids and none of the typed text', async () => {
    renderForm()
    fillRequired()
    fireEvent.click(screen.getByText('pick total'))
    const input = await submitNew()
    expect(input).toMatchObject({ clientId: 'c-total', clientContactId: 'k-farah' })
    expect('clientName' in input).toBe(false)
    expect('clientContact' in input).toBe(false)
  })

  it('a new RFQ with nobody picked sends no client key at all', async () => {
    renderForm()
    fillRequired()
    const input = await submitNew()
    for (const key of ['clientId', 'clientContactId', 'clientName', 'clientContact'])
      expect(key in input, key).toBe(false)
  })

  it('editing without touching the client sends nothing about it, so the saved text is kept', async () => {
    renderForm('/projects/p-1/edit')
    await loaded()
    const input = await submitEdit()
    for (const key of ['clientId', 'clientContactId', 'clientName', 'clientContact'])
      expect(key in input, key).toBe(false)
  })

  it('editing a project already linked starts from its link, and an unchanged link is not sent', async () => {
    answerProject({ clientId: 'c-total', clientContactId: 'k-farah' })
    renderForm('/projects/p-1/edit')
    await loaded()
    expect(mocks.pickerProps?.value).toEqual({ clientId: 'c-total', contactId: 'k-farah' })
    const input = await submitEdit()
    expect('clientId' in input).toBe(false)
  })

  it('changing only the contact sends both ids', async () => {
    answerProject({ clientId: 'c-total', clientContactId: 'k-farah' })
    renderForm('/projects/p-1/edit')
    await loaded()
    fireEvent.click(screen.getByText('pick noof'))
    const input = await submitEdit()
    expect(input).toMatchObject({ clientId: 'c-total', clientContactId: 'k-noof' })
  })

  it('linking a project that was typed sends the ids', async () => {
    renderForm('/projects/p-1/edit')
    await loaded()
    fireEvent.click(screen.getByText('pick total'))
    expect(await submitEdit()).toMatchObject({ clientId: 'c-total', clientContactId: 'k-farah' })
  })

  it('choosing "No client" on a linked project unlinks it with an explicit null', async () => {
    answerProject({ clientId: 'c-total', clientContactId: 'k-farah' })
    renderForm('/projects/p-1/edit')
    await loaded()
    fireEvent.click(screen.getByText('pick none'))
    const input = await submitEdit()
    expect(input.clientId).toBeNull()
    expect(input.clientContactId).toBeNull()
  })

  it('choosing and then un-choosing is no change', async () => {
    renderForm('/projects/p-1/edit')
    await loaded()
    fireEvent.click(screen.getByText('pick total'))
    fireEvent.click(screen.getByText('pick none'))
    const input = await submitEdit()
    expect('clientId' in input).toBe(false)
  })
})
