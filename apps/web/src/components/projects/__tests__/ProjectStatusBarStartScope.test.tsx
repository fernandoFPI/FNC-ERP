// Start Scope Review (playbook #191, #202): the site visit day and the question deadline day are OPTIONAL, with a Skip,
// and what was typed travels with the move in one submitToTeam call (no separate project update first).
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
        status="pending"
        lifecyclePhase="enquiry"
        isRfq
        allowedActions={['submit_to_team', 'start', 'hold', 'cancel']}
        onTransitioned={onTransitioned}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onTransitioned }
}

const submit = () => mutation('SubmitToTeam')
const updateProject = () => mutation('UpdateProject')
const open = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Start Scope Review' }))
}
/** The shared labels are not tied to their box, so find the box inside the label's own block. */
function box(label: RegExp): HTMLInputElement {
  const el = screen.getByText(label).parentElement?.querySelector('input')
  if (!el) throw new Error(`no box for ${String(label)}`)
  return el
}
const type = (label: RegExp, value: string) => {
  fireEvent.change(box(label), { target: { value } })
}
const confirm = () => screen.getByRole('button', { name: /Confirm & Start Scope Review/ })
const skip = () => screen.getByRole('button', { name: 'Skip' })
function firstArg(m: Mock): { variables: Record<string, unknown> } {
  const arg = (m.mock.calls as unknown[][]).at(0)?.at(0) as
    | { variables: Record<string, unknown> }
    | undefined
  if (!arg) throw new Error('the mutation was not called')
  return arg
}
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)

beforeEach(() => {
  for (const m of mocks.values()) m.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
})

describe('Start Scope Review asks for the tender schedule', () => {
  it('opens the schedule and calls nothing yet', () => {
    renderBar()
    open()
    expect(screen.getByText('Before starting — confirm the tender schedule')).toBeInTheDocument()
    expect(submit()).not.toHaveBeenCalled()
  })

  it('marks nothing as required and offers Skip beside Confirm and Cancel', () => {
    renderBar()
    open()
    expect(screen.getByText('Site Visit Date')).toBeInTheDocument()
    expect(screen.getByText('Question Deadline Date')).toBeInTheDocument()
    expect(screen.queryByText(/\*/)).not.toBeInTheDocument()
    expect(box(/^Site Visit Date/)).not.toBeRequired()
    expect(box(/^Question Deadline Date/)).not.toBeRequired()
    expect(skip()).toBeEnabled()
    expect(screen.queryByTestId('schedule-required')).not.toBeInTheDocument()
  })

  it('keeps Confirm ready with no days typed', () => {
    renderBar()
    open()
    expect(confirm()).toBeEnabled()
    type(/^Site Visit Date/, '2026-12-20')
    expect(confirm()).toBeEnabled()
  })

  it('Skip starts Scope Review with the id alone, even when days were typed, and reports the move', async () => {
    const { onTransitioned } = renderBar()
    open()
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(skip())
    await waitFor(() => {
      expect(submit()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(submit()).variables).toEqual({ id: 'p-1' })
    expect(updateProject()).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(onTransitioned).toHaveBeenCalledTimes(1)
    })
  })

  it('Confirm with nothing typed starts Scope Review with the id alone', async () => {
    renderBar()
    open()
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(submit()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(submit()).variables).toEqual({ id: 'p-1' })
  })

  it('Confirm with one day typed sends just that day', async () => {
    renderBar()
    open()
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(submit()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(submit()).variables).toEqual({ id: 'p-1', questionDate: '2026-12-28' })
  })

  it('opens with the days the project already has, so Confirm is ready', () => {
    renderBar({
      timeline: {
        siteVisitDate: '2026-12-01',
        siteVisitTime: '08:30:00',
        questionDate: '2026-12-05',
        questionTime: null,
      },
    })
    open()
    expect(box(/^Site Visit Date/)).toHaveValue('2026-12-01')
    expect(box(/^Site Visit Time/)).toHaveValue('08:30')
    expect(confirm()).toBeEnabled()
  })

  it('sends both days in the one submitToTeam call, with the project id and no times that were not typed', async () => {
    const { onTransitioned } = renderBar()
    open()
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(submit()).toHaveBeenCalledTimes(1)
    })
    expect(firstArg(submit()).variables).toEqual({
      id: 'p-1',
      siteVisitDate: '2026-12-20',
      questionDate: '2026-12-28',
    })
    // the schedule no longer goes through a separate project update
    expect(updateProject()).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(onTransitioned).toHaveBeenCalledTimes(1)
    })
  })

  it('sends a time that was typed', async () => {
    renderBar()
    open()
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Site Visit Time/, '09:30')
    type(/^Question Deadline Date/, '2026-12-28')
    type(/^Question Deadline Time/, '17:00')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(submit()).toHaveBeenCalled()
    })
    expect(firstArg(submit()).variables).toMatchObject({
      siteVisitTime: '09:30',
      questionTime: '17:00',
    })
  })

  it("Skip shows the server's refusal and does not report the project as moved", async () => {
    submit().mockRejectedValueOnce(new Error('Requires edit access to projects.bidding.edit'))
    const { onTransitioned } = renderBar()
    open()
    fireEvent.click(skip())
    await waitFor(() => {
      expect(toasts()).toContain('Requires edit access to projects.bidding.edit')
    })
    expect(onTransitioned).not.toHaveBeenCalled()
  })

  it("shows the server's refusal and does not report the project as moved", async () => {
    submit().mockRejectedValueOnce(new Error('Requires edit access to projects.bidding.edit'))
    const { onTransitioned } = renderBar()
    open()
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(confirm())
    await waitFor(() => {
      expect(toasts()).toContain('Requires edit access to projects.bidding.edit')
    })
    expect(onTransitioned).not.toHaveBeenCalled()
  })

  it('Cancel closes the schedule and calls nothing', () => {
    renderBar()
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(
      screen.queryByText('Before starting — confirm the tender schedule'),
    ).not.toBeInTheDocument()
    expect(submit()).not.toHaveBeenCalled()
  })
})
