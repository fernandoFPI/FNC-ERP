// The "is the team assignment done and ready?" question on the Team tab (playbook #191, #202). Asked while the project is
// still in Client Enquiry and someone is on the team; Yes offers the tender schedule (every part optional, or Skip) and
// starts Scope Review; Not yet waits until another member is added.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'
import { TeamReadyPrompt } from '../TeamReadyPrompt'

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  // one stable tuple, so a re-render never looks like new data (playbook #60.3)
  const tuple = [submit]
  return { ...actual, useMutation: () => tuple }
})

type Props = React.ComponentProps<typeof TeamReadyPrompt>
const baseProps = (over: Partial<Props> = {}): Props => ({
  projectId: 'p-1',
  status: 'pending',
  phase: 'enquiry',
  teamCount: 1,
  canAct: true,
  timeline: {},
  onStarted: vi.fn(),
  ...over,
})
function renderPrompt(over: Partial<Props> = {}) {
  const props = baseProps(over)
  const utils = render(
    <ThemeProvider>
      <TeamReadyPrompt {...props} />
    </ThemeProvider>,
  )
  const again = (next: Partial<Props>) => {
    utils.rerender(
      <ThemeProvider>
        <TeamReadyPrompt {...props} {...next} />
      </ThemeProvider>,
    )
  }
  return { props, again, ...utils }
}

const prompt = () => screen.queryByTestId('team-ready-prompt')
function box(label: RegExp): HTMLInputElement {
  const el =
    screen.getByText(label).closest('label')?.querySelector('input') ??
    screen.getByText(label).parentElement?.querySelector('input')
  if (!el) throw new Error(`no box for ${String(label)}`)
  return el
}
const type = (label: RegExp, value: string) => {
  fireEvent.change(box(label), { target: { value } })
}
const yes = () => screen.getByRole('button', { name: 'Yes, start Scope Review' })
const startBtn = () => screen.getByRole('button', { name: 'Start Scope Review' })
const notYet = () => screen.getByRole('button', { name: 'Not yet' })
const skipBtn = () => screen.getByRole('button', { name: 'Skip' })
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)
function lastCall(): { variables: Record<string, unknown> } {
  const arg = submit.mock.calls.at(-1) as unknown[] | undefined
  const first = arg?.at(0) as { variables: Record<string, unknown> } | undefined
  if (!first) throw new Error('the mutation was not called')
  return first
}

beforeEach(() => {
  submit.mockReset().mockResolvedValue({ data: {} })
  useToastStore.setState({ toasts: [] })
  window.sessionStorage.clear()
})
afterEach(() => {
  window.sessionStorage.clear()
})

describe('when the question appears', () => {
  it('asks, with the team size, while the project is in Client Enquiry and someone is on the team', () => {
    renderPrompt({ teamCount: 3 })
    expect(screen.getByText('Is the team assignment done and ready?')).toBeInTheDocument()
    expect(prompt()).toHaveTextContent('3 on the team so far')
    expect(submit).not.toHaveBeenCalled()
  })

  it.each([
    ['the project is no longer pending', { status: 'ongoing' }],
    ['the project is past Client Enquiry', { phase: 'scope_review' }],
    ['nobody is on the team', { teamCount: 0 }],
    ['the viewer may not start Scope Review', { canAct: false }],
  ] as const)('is not drawn when %s', (_n, over) => {
    renderPrompt(over)
    expect(prompt()).toBeNull()
  })
})

describe('Yes', () => {
  it('asks for the tender schedule and starts nothing yet', () => {
    renderPrompt()
    fireEvent.click(yes())
    expect(screen.getByTestId('team-ready-schedule')).toBeInTheDocument()
    expect(screen.getByText('Site Visit Date')).toBeInTheDocument()
    expect(screen.getByText('Question Deadline Date')).toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()
  })

  it('marks nothing as required: Start is ready with no days, and Skip is offered', () => {
    renderPrompt()
    fireEvent.click(yes())
    expect(screen.queryByText(/\*/)).toBeNull()
    expect(screen.queryByText(/are required/)).toBeNull()
    expect(startBtn()).toBeEnabled()
    expect(skipBtn()).toBeEnabled()
    type(/^Site Visit Date/, '2026-12-20')
    expect(startBtn()).toBeEnabled()
  })

  it('Skip starts Scope Review with the id alone, even when days were typed, then tells the page', async () => {
    const { props } = renderPrompt()
    fireEvent.click(yes())
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(skipBtn())
    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1)
    })
    expect(lastCall().variables).toEqual({ id: 'p-1' })
    await waitFor(() => {
      expect(props.onStarted).toHaveBeenCalledTimes(1)
    })
  })

  it('Start with nothing typed sends the id alone; with one day it sends just that day', async () => {
    renderPrompt()
    fireEvent.click(yes())
    fireEvent.click(startBtn())
    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1)
    })
    expect(lastCall().variables).toEqual({ id: 'p-1' })
  })

  it('Start with one day typed sends just that day', async () => {
    renderPrompt()
    fireEvent.click(yes())
    type(/^Site Visit Date/, '2026-12-20')
    fireEvent.click(startBtn())
    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1)
    })
    expect(lastCall().variables).toEqual({ id: 'p-1', siteVisitDate: '2026-12-20' })
  })

  it("Skip shows the server's refusal, stays open and does not tell the page it started", async () => {
    submit.mockRejectedValueOnce(new Error('Requires edit access to projects.bidding.edit'))
    const { props } = renderPrompt()
    fireEvent.click(yes())
    fireEvent.click(skipBtn())
    await waitFor(() => {
      expect(toasts()).toContain('Requires edit access to projects.bidding.edit')
    })
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(prompt()).not.toBeNull()
  })

  it('is ready at once when the project already has both days, and shows them', () => {
    renderPrompt({
      timeline: {
        siteVisitDate: '2026-12-01',
        siteVisitTime: '08:30:00',
        questionDate: '2026-12-05',
        questionTime: null,
      },
    })
    fireEvent.click(yes())
    expect(box(/^Site Visit Date/)).toHaveValue('2026-12-01')
    expect(box(/^Site Visit Time/)).toHaveValue('08:30')
    expect(box(/^Question Deadline Date/)).toHaveValue('2026-12-05')
    expect(startBtn()).toBeEnabled()
  })

  it('starts Scope Review with the days, then tells the page', async () => {
    const { props } = renderPrompt()
    fireEvent.click(yes())
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(startBtn())
    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1)
    })
    expect(lastCall().variables).toEqual({
      id: 'p-1',
      siteVisitDate: '2026-12-20',
      questionDate: '2026-12-28',
    })
    await waitFor(() => {
      expect(props.onStarted).toHaveBeenCalledTimes(1)
    })
  })

  it('sends a time that was typed', async () => {
    renderPrompt()
    fireEvent.click(yes())
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Site Visit Time/, '09:30')
    type(/^Question Deadline Date/, '2026-12-28')
    type(/^Question Deadline Time/, '17:00')
    fireEvent.click(startBtn())
    await waitFor(() => {
      expect(submit).toHaveBeenCalled()
    })
    expect(lastCall().variables).toMatchObject({ siteVisitTime: '09:30', questionTime: '17:00' })
  })

  it("shows the server's refusal, stays open and does not tell the page it started", async () => {
    submit.mockRejectedValueOnce(new Error('Requires edit access to projects.bidding.edit'))
    const { props } = renderPrompt()
    fireEvent.click(yes())
    type(/^Site Visit Date/, '2026-12-20')
    type(/^Question Deadline Date/, '2026-12-28')
    fireEvent.click(startBtn())
    await waitFor(() => {
      expect(toasts()).toContain('Requires edit access to projects.bidding.edit')
    })
    expect(props.onStarted).not.toHaveBeenCalled()
    expect(prompt()).not.toBeNull()
    await waitFor(() => {
      expect(startBtn()).toBeEnabled()
    })
  })
})

describe('Not yet', () => {
  it('hides the question and starts nothing', () => {
    renderPrompt()
    fireEvent.click(notYet())
    expect(prompt()).toBeNull()
    expect(submit).not.toHaveBeenCalled()
  })

  it('also closes the schedule when it was open', () => {
    renderPrompt()
    fireEvent.click(yes())
    fireEvent.click(notYet())
    expect(prompt()).toBeNull()
  })

  it('comes back when another member is added, not before', () => {
    const { again } = renderPrompt({ teamCount: 2 })
    fireEvent.click(notYet())
    expect(prompt()).toBeNull()
    again({ teamCount: 2 })
    expect(prompt()).toBeNull()
    again({ teamCount: 3 })
    expect(prompt()).not.toBeNull()
  })

  it('comes back as the plain question, not with the schedule still open', () => {
    const { again } = renderPrompt({ teamCount: 2 })
    fireEvent.click(yes())
    expect(screen.getByTestId('team-ready-schedule')).toBeInTheDocument()
    fireEvent.click(notYet())
    again({ teamCount: 3 })
    expect(prompt()).not.toBeNull()
    expect(screen.queryByTestId('team-ready-schedule')).toBeNull()
    expect(yes()).toBeInTheDocument()
  })

  it('stays hidden after the page is reopened in the same tab, for that project only', () => {
    const first = renderPrompt({ teamCount: 2 })
    fireEvent.click(notYet())
    first.unmount()
    renderPrompt({ teamCount: 2 })
    expect(prompt()).toBeNull()
    renderPrompt({ projectId: 'p-2', teamCount: 2 })
    expect(screen.getAllByTestId('team-ready-prompt')).toHaveLength(1)
  })
})

describe('in Arabic', () => {
  it('has no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = renderPrompt({ teamCount: 2 })
      expect(container.textContent).not.toMatch(/proj\.(detail|statusBar)\./)
      fireEvent.click(screen.getByRole('button', { name: 'نعم، ابدأ مراجعة النطاق' }))
      expect(container.textContent).not.toMatch(/proj\.(detail|statusBar)\./)
      expect(container.textContent).not.toContain('{{')
      expect(screen.getByRole('button', { name: 'ليس بعد' })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
