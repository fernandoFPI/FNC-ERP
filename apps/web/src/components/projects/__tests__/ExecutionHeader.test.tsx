// The top of the Execution tab: title, the open section's main action and the totals row (playbook #134).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ExecutionHeader } from '../ExecutionHeader'
import type { ExecutionSummary } from '../../../lib/executionSummary'

type Props = React.ComponentProps<typeof ExecutionHeader>
const summary: ExecutionSummary = {
  openRfis: 3,
  overdueRfis: 2,
  openNcrs: 4,
  seriousNcrs: 1,
  pendingInspections: 5,
  lastReportDate: '2026-11-12T00:00:00.000Z',
  lastReportDaysAgo: 2,
}

function show(over: Partial<Props> = {}) {
  const onClick = vi.fn()
  const view = render(
    <ThemeProvider>
      <ExecutionHeader
        summary={summary}
        action={{ label: '+ New RFI', onClick }}
        isPhone={false}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onClick, ...view }
}
const tile = (id: string) => screen.getByTestId(id)

describe('ExecutionHeader', () => {
  it("names the tab and carries the open section's main action", () => {
    const { onClick } = show()
    expect(screen.getByRole('heading', { name: 'Execution' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('exec-header-action')).getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('draws no action when there is none', () => {
    show({ action: null })
    expect(screen.queryByTestId('exec-header-action')).not.toBeInTheDocument()
  })

  it('shows the open RFIs and warns about the overdue ones', () => {
    show()
    expect(tile('exec-kpi-rfis')).toHaveTextContent('3')
    expect(screen.getByTestId('exec-kpi-rfis-overdue')).toHaveTextContent(
      '2 past their required date',
    )
  })

  it('says none are overdue instead of showing a warning of 0', () => {
    show({ summary: { ...summary, overdueRfis: 0 } })
    expect(screen.queryByTestId('exec-kpi-rfis-overdue')).not.toBeInTheDocument()
    expect(tile('exec-kpi-rfis')).toHaveTextContent('None overdue')
  })

  it('shows the open NCRs and how many are major or critical', () => {
    show()
    expect(tile('exec-kpi-ncrs')).toHaveTextContent('4')
    expect(screen.getByTestId('exec-kpi-ncrs-serious')).toHaveTextContent('1 major or critical')
  })

  it('says none are serious when none are', () => {
    show({ summary: { ...summary, seriousNcrs: 0 } })
    expect(screen.queryByTestId('exec-kpi-ncrs-serious')).not.toBeInTheDocument()
    expect(tile('exec-kpi-ncrs')).toHaveTextContent('None major or critical')
  })

  it('shows the inspections waiting', () => {
    show()
    expect(tile('exec-kpi-inspections')).toHaveTextContent('5')
  })

  it('shows the date of the last report as a date and how long ago it was', () => {
    show()
    expect(tile('exec-kpi-report')).toHaveTextContent('2026-11-12')
    expect(tile('exec-kpi-report')).not.toHaveTextContent('T00:00')
    expect(tile('exec-kpi-report')).toHaveTextContent('Days since: 2')
  })

  it('says "Filed today" for a report filed today', () => {
    show({ summary: { ...summary, lastReportDaysAgo: 0 } })
    expect(tile('exec-kpi-report')).toHaveTextContent('Filed today')
  })

  it('says no report was filed instead of showing a date', () => {
    show({ summary: { ...summary, lastReportDate: null, lastReportDaysAgo: null } })
    expect(tile('exec-kpi-report')).toHaveTextContent('No report filed yet')
  })

  it('keeps the four totals on a phone, two to a row', () => {
    show({ isPhone: true })
    expect(screen.getByTestId('exec-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
  })

  it('puts the four totals in one row on a desktop', () => {
    show()
    expect(screen.getByTestId('exec-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
  })

  it('is named for a screen reader', () => {
    show()
    expect(screen.getByRole('group', { name: 'Execution totals' })).toBeInTheDocument()
  })

  it('reads in Arabic with no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
      expect(screen.getByTestId('exec-kpi-rfis-overdue')).toHaveTextContent('2')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
