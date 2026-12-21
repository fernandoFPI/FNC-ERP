// "Edit dates" on the project Overview (playbook #188).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import { PlannedDatesEditor } from '../PlannedDatesEditor'

const mocks = vi.hoisted(() => ({ set: vi.fn() }))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useMutation: () => [mocks.set, { loading: false }] }
})

function renderEditor(over: Partial<React.ComponentProps<typeof PlannedDatesEditor>> = {}) {
  return render(
    <ThemeProvider>
      <PlannedDatesEditor
        projectId="p-1"
        startDate="2026-12-20"
        endDate="2027-06-30"
        canEdit
        {...over}
      />
    </ThemeProvider>,
  )
}
const open = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit dates' }))
}
// The shared Input does not tie its label to the box: find the box under the label's text.
const boxUnder = (label: string): HTMLInputElement => {
  const el = screen.getByText(label).closest('div')?.querySelector('input')
  if (!el) throw new Error(`no box under "${label}"`)
  return el
}
const start = () => boxUnder('Planned Start Date')
const end = () => boxUnder('Planned End Date')
const typeDate = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
}
const saveBtn = () => screen.getByRole('button', { name: 'Save dates' })
/** The first argument of the first call, typed (a mock's own call list is `any`). */
const firstArg = (): unknown => (mocks.set.mock.calls as unknown[][])[0]?.[0]
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  mocks.set.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
})

describe('who sees it', () => {
  it('draws nothing for someone who may not change the dates', () => {
    const { container } = renderEditor({ canEdit: false })
    expect(container).toBeEmptyDOMElement()
  })

  it('offers Edit dates to someone who may, and nothing else yet', () => {
    renderEditor()
    expect(screen.getByRole('button', { name: 'Edit dates' })).toBeInTheDocument()
    expect(screen.queryByTestId('planned-dates-editor')).not.toBeInTheDocument()
  })
})

describe('editing', () => {
  it('opens with the stored dates and Save held back', () => {
    renderEditor()
    open()
    expect(start()).toHaveValue('2026-12-20')
    expect(end()).toHaveValue('2027-06-30')
    expect(saveBtn()).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Edit dates' })).not.toBeInTheDocument()
  })

  it('opens empty for a project with no dates', () => {
    renderEditor({ startDate: null, endDate: undefined })
    open()
    expect(start()).toHaveValue('')
    expect(end()).toHaveValue('')
  })

  it('sends only the date that changed, then says so and closes', async () => {
    renderEditor()
    open()
    typeDate(end(), '2027-07-31')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(firstArg()).toEqual({ variables: { projectId: 'p-1', plannedEndDate: '2027-07-31' } })
    await waitFor(() => {
      expect(toasts()).toContain('Dates saved')
    })
    expect(screen.queryByTestId('planned-dates-editor')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit dates' })).toBeInTheDocument()
  })

  it('a cleared date is sent as null, which is how the server clears it', async () => {
    renderEditor()
    open()
    typeDate(start(), '')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(firstArg()).toEqual({ variables: { projectId: 'p-1', plannedStartDate: null } })
  })

  it('a cleared end date is sent as null too, and the start is left out', async () => {
    renderEditor()
    open()
    typeDate(end(), '')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(firstArg()).toEqual({ variables: { projectId: 'p-1', plannedEndDate: null } })
  })

  it('both dates changed are both sent', async () => {
    renderEditor({ startDate: null, endDate: null })
    open()
    typeDate(start(), '2027-01-10')
    typeDate(end(), '2027-09-30')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
    expect(firstArg()).toEqual({
      variables: { projectId: 'p-1', plannedStartDate: '2027-01-10', plannedEndDate: '2027-09-30' },
    })
  })

  it('an end before the start is said, Save is held back and nothing is sent; the same day is fine', async () => {
    renderEditor()
    open()
    typeDate(end(), '2026-12-01')
    expect(
      screen.getByText('The planned end date cannot be before the planned start date.'),
    ).toBeInTheDocument()
    expect(saveBtn()).toBeDisabled()
    fireEvent.click(saveBtn())
    expect(mocks.set).not.toHaveBeenCalled()

    typeDate(end(), '2026-12-20')
    expect(screen.queryByText(/cannot be before/)).not.toBeInTheDocument()
    expect(saveBtn()).toBeEnabled()
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(mocks.set).toHaveBeenCalledTimes(1)
    })
  })

  it('a refusal from the server is shown and the editor stays open with what was typed', async () => {
    mocks.set.mockRejectedValue(
      new Error("Requires 'edit' access to 'projects.edit', or being this project's manager"),
    )
    renderEditor()
    open()
    typeDate(end(), '2027-07-31')
    fireEvent.click(saveBtn())
    await waitFor(() => {
      expect(toasts()).toContain(
        "Requires 'edit' access to 'projects.edit', or being this project's manager",
      )
    })
    expect(screen.getByTestId('planned-dates-editor')).toBeInTheDocument()
    expect(end()).toHaveValue('2027-07-31')
    expect(toasts()).not.toContain('Dates saved')
  })

  it('Cancel closes it without sending, and the next opening starts from the stored dates again', () => {
    renderEditor()
    open()
    typeDate(end(), '2027-07-31')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.set).not.toHaveBeenCalled()
    expect(screen.queryByTestId('planned-dates-editor')).not.toBeInTheDocument()
    open()
    expect(end()).toHaveValue('2027-06-30')
  })
})
