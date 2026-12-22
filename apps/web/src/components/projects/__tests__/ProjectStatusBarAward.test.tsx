// Mark as Awarded now asks, optionally, for the planned execution dates (playbook #188). They used to be typed on the
// New RFQ form, long before anyone knew when the work would start. The dates travel WITH the award in one call
// (approveRFQ), so the approver's own permission is enough and a refused date awards nothing.
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import { ProjectStatusBar } from '../ProjectStatusBar'

const { mocks, mutation } = vi.hoisted(() => {
  const mocks = new Map<string, Mock>()
  const mutation = (name: string): Mock => {
    let m = mocks.get(name)
    if (!m) {
      m = vi.fn().mockResolvedValue({ data: {} })
      mocks.set(name, m)
    }
    return m
  }
  return { mocks, mutation }
})
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useMutation: (doc: { definitions: { name?: { value: string } }[] }) => [
      mutation(doc.definitions[0]?.name?.value ?? 'unknown'),
    ],
  }
})

function renderBar(over: Partial<React.ComponentProps<typeof ProjectStatusBar>> = {}) {
  const onTransitioned = vi.fn()
  render(
    <ThemeProvider>
      <ProjectStatusBar
        projectId="p-1"
        status="submitted"
        lifecyclePhase="client_approval"
        isRfq
        allowedActions={['approve_rfq', 'reject_rfq', 'cancel']}
        onTransitioned={onTransitioned}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onTransitioned }
}

const award = () => mutation('ApproveRFQ')
const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Mark as Awarded' }))
}
const start = () => screen.getByLabelText('Planned Start Date')
const end = () => screen.getByLabelText('Planned End Date')
const typeDate = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
}
const confirm = () => screen.getByRole('button', { name: /Confirm & Mark as Awarded/ })
/** The first argument of the first call, typed (a mock's own call list is `any`). */
const firstArg = (m: Mock): unknown => (m.mock.calls as unknown[][])[0]?.[0]
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  for (const m of mocks.values()) m.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
})

describe('Mark as Awarded asks for the planned dates first', () => {
  it('pressing it opens the two optional dates and calls nothing yet', () => {
    renderBar()
    openPanel()
    expect(screen.getByTestId('award-dates')).toBeInTheDocument()
    expect(screen.getByText('Planned dates for execution (optional)')).toBeInTheDocument()
    expect(start()).toHaveValue('')
    expect(end()).toHaveValue('')
    expect(award()).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Mark as Awarded' })).not.toBeInTheDocument()
  })

  it('confirming with both dates sends them with the award, once, and tells the page', async () => {
    const { onTransitioned } = renderBar()
    openPanel()
    typeDate(start(), '2027-01-10')
    typeDate(end(), '2027-09-30')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(award())).toEqual({
      variables: { id: 'p-1', plannedStartDate: '2027-01-10', plannedEndDate: '2027-09-30' },
    })
    await waitFor(() => {
      expect(onTransitioned).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByTestId('award-dates')).not.toBeInTheDocument()
  })

  it('confirming with nothing typed awards without dates', async () => {
    const { onTransitioned } = renderBar()
    openPanel()
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(award())).toEqual({ variables: { id: 'p-1' } })
    await waitFor(() => {
      expect(onTransitioned).toHaveBeenCalled()
    })
  })

  it('one date alone is fine and only that one is sent', async () => {
    renderBar()
    openPanel()
    typeDate(start(), '2027-01-10')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(award())).toEqual({ variables: { id: 'p-1', plannedStartDate: '2027-01-10' } })
  })

  it('Skip awards without the dates even when some were typed', async () => {
    renderBar()
    openPanel()
    typeDate(start(), '2027-01-10')
    typeDate(end(), '2027-09-30')
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(award())).toEqual({ variables: { id: 'p-1' } })
  })

  it('an end before the start is said, holds Confirm back and sends nothing; the same day is fine', async () => {
    renderBar()
    openPanel()
    typeDate(start(), '2027-03-01')
    typeDate(end(), '2027-02-01')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The planned end date cannot be before the planned start date.',
    )
    expect(confirm()).toBeDisabled()
    fireEvent.click(confirm())
    expect(award()).not.toHaveBeenCalled()

    typeDate(end(), '2027-03-01')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(confirm()).toBeEnabled()
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
  })

  it('Skip still works while the typed dates are in the wrong order', async () => {
    renderBar()
    openPanel()
    typeDate(start(), '2027-03-01')
    typeDate(end(), '2027-02-01')
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => {
      expect(award()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(award())).toEqual({ variables: { id: 'p-1' } })
  })

  it('Cancel closes the panel, awards nothing, and the next opening starts empty', () => {
    renderBar()
    openPanel()
    typeDate(start(), '2027-01-10')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('award-dates')).not.toBeInTheDocument()
    expect(award()).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mark as Awarded' })).toBeInTheDocument()

    openPanel()
    expect(start()).toHaveValue('')
  })

  it('a refusal from the server is shown as a message, the panel and the typed dates stay, and the page is not told', async () => {
    award().mockRejectedValue(
      new Error('The planned end date cannot be before the planned start date'),
    )
    const { onTransitioned } = renderBar()
    openPanel()
    typeDate(start(), '2027-01-10')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(toasts()).toContain('The planned end date cannot be before the planned start date')
    })
    expect(onTransitioned).not.toHaveBeenCalled()
    expect(screen.getByTestId('award-dates')).toBeInTheDocument()
    expect(start()).toHaveValue('2027-01-10')
    expect(confirm()).toBeEnabled()
  })

  it('the other buttons of the step are untouched: Reject Bid still asks for a reason and Cancel for a reason', () => {
    renderBar()
    expect(screen.getByRole('button', { name: 'Reject Bid' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reject Bid' }))
    expect(screen.queryByTestId('award-dates')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText(/reason/i)).toBeInTheDocument()
  })

  it('an older, non-RFQ project is awarded at once, as before: no dates to ask for', async () => {
    renderBar({ isRfq: false, allowedActions: ['approve', 'reject_back', 'cancel'] })
    fireEvent.click(screen.getByRole('button', { name: 'Mark as Awarded' }))
    await waitFor(() => {
      expect(mutation('ApproveProject')).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByTestId('award-dates')).not.toBeInTheDocument()
    expect(award()).not.toHaveBeenCalled()
  })
})
