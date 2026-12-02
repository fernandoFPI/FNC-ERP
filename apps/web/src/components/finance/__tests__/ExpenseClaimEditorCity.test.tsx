// The city of a rejected expense claim can be kept, changed or cleared when the claim is edited and resubmitted
// (migration 340). The box lists the company's active branches (GET /finance/expense-claims/cities/mine); the revise call
// carries branch_id ONLY when the person changed it, so saving a line edit never rewrites the stored city.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type * as ApolloClientModule from '@apollo/client'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ExpenseClaimEditor, type EditableClaim } from '../ExpenseClaimEditor'

const apiGet = vi.fn()
const apiPost = vi.fn()
// The editor asks Apollo for the project list (the same query as the requisition form): one stable result.
const { projectsResult } = vi.hoisted(() => ({
  projectsResult: {
    data: { projects: { data: [{ id: 'proj-1', code: 'PRJ-001', name: 'Erbil Tower' }] } },
    loading: false,
  },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useQuery: () => projectsResult }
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
  branch_id: 'br-erbil',
  branch_name: 'Erbil',
  branch_city: 'Erbil',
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

let cities: { id: string; name: string; city?: string | null }[] = []

function renderEditor(over: Partial<EditableClaim> = {}) {
  const onSaved = vi.fn()
  render(
    <ThemeProvider>
      <ExpenseClaimEditor claim={{ ...claim, ...over }} onSaved={onSaved} onCancel={vi.fn()} />
    </ThemeProvider>,
  )
  return { onSaved }
}

beforeEach(() => {
  cities = [
    { id: 'br-erbil', name: 'Erbil', city: 'Erbil' },
    { id: 'br-main', name: 'Main office', city: 'Basra' },
  ]
  apiGet.mockReset().mockImplementation((url: string) =>
    Promise.resolve({
      data:
        url === '/finance/expense-claims/cities/mine' ? cities : [{ id: 'cat-fuel', name: 'Fuel' }],
    }),
  )
  apiPost.mockReset().mockResolvedValue({ data: {} })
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
const openCity = async (shown: string) => {
  fireEvent.click(await screen.findByText(shown))
}

describe('ExpenseClaimEditor: city', () => {
  it('asks for the company branches and shows the claim city in the box', async () => {
    renderEditor()
    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith('/finance/expense-claims/cities/mine')
    })
    expect(await screen.findByText('City')).toBeInTheDocument()
    expect(await screen.findByText('Erbil')).toBeInTheDocument()
  })

  it('does not send the city when it was not touched', async () => {
    renderEditor()
    await screen.findByText('Erbil')
    save()
    expect('branch_id' in (await postedBody())).toBe(false)
  })

  it('sends the new branch when the person changes it', async () => {
    renderEditor()
    await openCity('Erbil')
    fireEvent.mouseDown(screen.getByText('Main office — Basra'))
    save()
    expect((await postedBody()).branch_id).toBe('br-main')
  })

  it('sends null when the person clears it, and the box says no city', async () => {
    renderEditor()
    await openCity('Erbil')
    fireEvent.mouseDown(screen.getByRole('option', { name: 'No city' }))
    expect(screen.getByText('No city')).toBeInTheDocument()
    save()
    expect((await postedBody()).branch_id).toBeNull()
  })

  it('sends the first city chosen for a claim that had none', async () => {
    renderEditor({ branch_id: null, branch_name: null, branch_city: null })
    await openCity('No city')
    fireEvent.mouseDown(screen.getByText('Main office — Basra'))
    save()
    expect((await postedBody()).branch_id).toBe('br-main')
  })

  it('still names a city whose branch was switched off since, and keeps it when saved untouched', async () => {
    cities = [{ id: 'br-main', name: 'Main office', city: 'Basra' }]
    renderEditor({ branch_id: 'br-old', branch_name: 'Closed office', branch_city: 'Mosul' })
    expect(await screen.findByText('Closed office — Mosul')).toBeInTheDocument()
    save()
    expect('branch_id' in (await postedBody())).toBe(false)
  })

  it('draws no city box when the company has no branches, and still saves', async () => {
    cities = []
    renderEditor({ branch_id: null, branch_name: null, branch_city: null })
    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith('/finance/expense-claims/cities/mine')
    })
    expect(screen.queryByText('City')).not.toBeInTheDocument()
    save()
    expect('branch_id' in (await postedBody())).toBe(false)
  })

  it('draws no city box when the answer is not a list (an error page, an empty body)', async () => {
    apiGet.mockImplementation((url: string) =>
      Promise.resolve({
        data:
          url === '/finance/expense-claims/cities/mine'
            ? { error: 'nope' }
            : [{ id: 'cat-fuel', name: 'Fuel' }],
      }),
    )
    // the claim has a city, so a list that is not an array would break the box if it were used as one
    renderEditor()
    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith('/finance/expense-claims/cities/mine')
    })
    expect(screen.getByTestId('expense-claim-editor')).toBeInTheDocument()
    // the claim's own city is still named, as the only choice
    expect(await screen.findByText('Erbil')).toBeInTheDocument()
    save()
    expect('branch_id' in (await postedBody())).toBe(false)
  })

  it('draws no city box and keeps the stored city when the list cannot be loaded', async () => {
    apiGet.mockImplementation((url: string) =>
      url === '/finance/expense-claims/cities/mine'
        ? Promise.reject(new Error('down'))
        : Promise.resolve({ data: [{ id: 'cat-fuel', name: 'Fuel' }] }),
    )
    renderEditor({ branch_id: null, branch_name: null, branch_city: null })
    await waitFor(() => {
      expect(apiGet).toHaveBeenCalledWith('/finance/expense-claims/cities/mine')
    })
    expect(screen.queryByText('City')).not.toBeInTheDocument()
    save()
    expect('branch_id' in (await postedBody())).toBe(false)
  })
})
