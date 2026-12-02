// The project of a rejected or draft expense claim can be set, changed or cleared when the claim is edited, for someone who forgot it.
// The box lists the same projects as the New Requisition form (PROJECTS_QUERY); the revise call carries project_id ONLY when the
// person changed it (null clears it), so saving a line edit never rewrites the stored project.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ApolloClientModule from '@apollo/client'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { ExpenseClaimEditor, type EditableClaim } from '../ExpenseClaimEditor'

const apiGet = vi.fn()
const apiPost = vi.fn()
const { projectsResult, queryOptions } = vi.hoisted(() => ({
  projectsResult: {
    data: {
      projects: {
        data: [
          { id: 'proj-1', code: 'PRJ-001', name: 'Erbil Tower' },
          { id: 'proj-2', code: 'PRJ-002', name: 'Basra Depot' },
        ],
      },
    },
    loading: false,
  },
  queryOptions: { last: undefined as unknown },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: (_doc: unknown, options: unknown) => {
      queryOptions.last = options
      return projectsResult
    },
  }
})
vi.mock('../../../lib/axios', () => ({
  api: {
    get: (...a: unknown[]): unknown => apiGet(...a),
    post: (...a: unknown[]): unknown => apiPost(...a),
  },
}))

const claim: EditableClaim = {
  id: 'claim-1',
  status: 'rejected',
  description: 'Site trip',
  notes: null,
  currency_code: 'IQD',
  project_id: null,
  lines: [
    {
      id: 'l1',
      line_number: 1,
      expense_date: '2026-03-03',
      category_id: 'cat-fuel',
      category_name: 'Fuel',
      description: 'Taxi',
      amount: '10000.00',
    },
  ],
}

function renderEditor(over: Partial<EditableClaim> = {}) {
  render(
    <ThemeProvider>
      <ExpenseClaimEditor claim={{ ...claim, ...over }} onSaved={vi.fn()} onCancel={vi.fn()} />
    </ThemeProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiGet.mockReset().mockImplementation((url: string) =>
    Promise.resolve({
      data: url === '/finance/expense-claims/cities/mine' ? [] : [{ id: 'cat-fuel', name: 'Fuel' }],
    }),
  )
  apiPost.mockReset().mockResolvedValue({ data: {} })
  queryOptions.last = undefined
})

const save = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
}
const postedBody = async (): Promise<Record<string, unknown>> => {
  await waitFor(() => {
    expect(apiPost).toHaveBeenCalledTimes(1)
  })
  return (apiPost.mock.calls[0] as [string, Record<string, unknown>])[1]
}
// The box is the shared searchable picker: it shows its current choice, opens on a click and chooses on mouse down.
const open = (shown: string) => {
  fireEvent.click(screen.getByText(shown))
}

describe('ExpenseClaimEditor: project', () => {
  it('has a Project box that says No project for a claim filed without one', () => {
    renderEditor()
    expect(screen.getByText('Project')).toBeInTheDocument()
    expect(screen.getByText('No project')).toBeInTheDocument()
  })

  it('asks for the same project list as the requisition form (all the projects the person can see)', () => {
    renderEditor()
    expect(queryOptions.last).toEqual({ variables: { includeAll: true, limit: 100 } })
  })

  it('does not send the project when it was not touched', async () => {
    renderEditor({ project_id: 'proj-1', project_code: 'PRJ-001', project_name: 'Erbil Tower' })
    save()
    expect('project_id' in (await postedBody())).toBe(false)
  })

  it('sends the project the person picks for a claim that had none', async () => {
    renderEditor()
    open('No project')
    fireEvent.mouseDown(screen.getByText('PRJ-002 — Basra Depot'))
    save()
    expect((await postedBody()).project_id).toBe('proj-2')
  })

  it('sends the new project when the person changes it', async () => {
    renderEditor({ project_id: 'proj-1', project_code: 'PRJ-001', project_name: 'Erbil Tower' })
    open('PRJ-001 — Erbil Tower')
    fireEvent.mouseDown(screen.getByText('PRJ-002 — Basra Depot'))
    save()
    expect((await postedBody()).project_id).toBe('proj-2')
  })

  it('sends null when the person clears it', async () => {
    renderEditor({ project_id: 'proj-1', project_code: 'PRJ-001', project_name: 'Erbil Tower' })
    open('PRJ-001 — Erbil Tower')
    fireEvent.mouseDown(screen.getByRole('option', { name: 'No project' }))
    save()
    expect((await postedBody()).project_id).toBeNull()
  })

  it('still names the claim project when the list does not hold it, and keeps it when saved untouched', async () => {
    renderEditor({ project_id: 'proj-9', project_code: 'PRJ-009', project_name: 'Old Yard' })
    expect(screen.getByText('PRJ-009 — Old Yard')).toBeInTheDocument()
    save()
    expect('project_id' in (await postedBody())).toBe(false)
  })

  it('reads in Arabic without raw keys', async () => {
    await i18n.changeLanguage('ar')
    renderEditor()
    expect(screen.getByText(i18n.t('fin.expEditor.project'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('fin.expEditor.noProject'))).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/fin\.expEditor\./)
  })
})
