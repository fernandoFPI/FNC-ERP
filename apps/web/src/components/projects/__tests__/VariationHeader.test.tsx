// The top of the Variation Orders tab: title, currency switch, the new-VO action and four figures (playbook #138).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import { VariationHeader } from '../VariationHeader'
import type { VOSummary } from '../../../lib/variationOrders'

type Props = React.ComponentProps<typeof VariationHeader>

const summary = (over: Partial<VOSummary> = {}): VOSummary => ({
  currency: 'USD',
  total: 6,
  waiting: 3,
  approved: { count: 1, value: 38500 },
  pending: { count: 2, value: 5400 },
  draft: { count: 1, value: 3100 },
  rejected: { count: 1, value: 21000 },
  grand: 100000,
  scheduleDays: 7,
  byChangeType: [],
  byInitiator: [],
  ...over,
})

function show(over: Partial<Props> = {}) {
  const onCurrency = vi.fn()
  const onNew = vi.fn()
  const view = render(
    <ThemeProvider>
      <VariationHeader
        summary={summary()}
        currencies={['USD', 'IQD']}
        currency="USD"
        onCurrency={onCurrency}
        onNew={onNew}
        isPhone={false}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onCurrency, onNew, ...view }
}

describe('VariationHeader', () => {
  it('names the tab and carries the new-VO action', () => {
    const { onNew } = show()
    expect(screen.getByRole('heading', { name: 'Variation Orders' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('vo-header-action')).getByRole('button'))
    expect(onNew).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '+ New VO' })).toBeInTheDocument()
  })

  it('draws no action when there is none', () => {
    show({ onNew: null })
    expect(screen.queryByTestId('vo-header-action')).not.toBeInTheDocument()
  })

  it('shows the four figures', () => {
    show()
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('6')
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('3 waiting for a decision')
    expect(screen.getByTestId('vo-kpi-approved')).toHaveTextContent('38,500.00')
    expect(screen.getByTestId('vo-kpi-approved')).toHaveTextContent('USD · VOs: 1')
    expect(screen.getByTestId('vo-kpi-pending')).toHaveTextContent('5,400.00')
    expect(screen.getByTestId('vo-kpi-pending')).toHaveTextContent('USD · VOs: 2')
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('+7 days')
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('Approved VOs only')
  })

  it('says when nothing is waiting', () => {
    show({ summary: summary({ waiting: 0 }) })
    expect(screen.getByTestId('vo-kpi-count')).toHaveTextContent('None waiting')
  })

  it('shows an acceleration with its minus sign and no days without a plus sign', () => {
    const { unmount } = show({ summary: summary({ scheduleDays: -3 }) })
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('-3 days')
    unmount()
    show({ summary: summary({ scheduleDays: 0 }) })
    expect(screen.getByTestId('vo-kpi-schedule')).toHaveTextContent('0 days')
    expect(screen.getByTestId('vo-kpi-schedule')).not.toHaveTextContent('+0')
  })

  it('shows a delay in the warning colour', () => {
    show({ summary: summary({ scheduleDays: 7 }) })
    expect(screen.getByTestId('vo-kpi-schedule').querySelectorAll('span')[1]).toHaveStyle({
      color: themes['light-flat'].warning,
    })
  })

  it('names the totals for a screen reader, with the currency', () => {
    show()
    expect(screen.getByRole('group', { name: 'Variation order totals in USD' })).toBeInTheDocument()
  })

  it('draws no figures for a project with no VOs, but keeps the title and the action', () => {
    show({ summary: summary({ total: 0, waiting: 0 }) })
    expect(screen.queryByTestId('vo-totals')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Variation Orders' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ New VO' })).toBeInTheDocument()
  })

  it('keeps the figures two to a row on a phone and four in a row on a desktop', () => {
    const { unmount } = show({ isPhone: true })
    expect(screen.getByTestId('vo-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
    unmount()
    show()
    expect(screen.getByTestId('vo-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
  })
})

describe('VariationHeader: the currency switch', () => {
  it('is drawn when the VOs are in more than one currency, with the current one pressed', () => {
    show()
    const group = screen.getByRole('group', { name: 'Currency' })
    expect(within(group).getByRole('button', { name: 'USD' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'IQD' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('is not drawn for one currency or none', () => {
    const { unmount } = show({ currencies: ['USD'] })
    expect(screen.queryByTestId('vo-currency-switch')).not.toBeInTheDocument()
    unmount()
    show({ currencies: [] })
    expect(screen.queryByTestId('vo-currency-switch')).not.toBeInTheDocument()
  })

  it('tells the page which currency was picked', () => {
    const { onCurrency } = show()
    fireEvent.click(screen.getByRole('button', { name: 'IQD' }))
    expect(onCurrency).toHaveBeenCalledWith('IQD')
  })
})

describe('VariationHeader in Arabic', () => {
  it('has no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
