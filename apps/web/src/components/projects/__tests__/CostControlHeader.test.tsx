// The top of the Cost Control tab: title, currency switch, the open section's action and the four figures (playbook #137).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import { CostControlHeader } from '../CostControlHeader'
import type { CostHeaderFigures } from '../../../lib/costControlFrame'

type Props = React.ComponentProps<typeof CostControlHeader>

const figures = (over: Partial<CostHeaderFigures> = {}): CostHeaderFigures => ({
  currency: 'USD',
  budget: 120000,
  committed: 18400,
  actual: 52300,
  remaining: 49300,
  usedPct: 58.9,
  actualPct: 43.6,
  committedPct: 15.3,
  ...over,
})

function show(over: Partial<Props> = {}) {
  const onCurrency = vi.fn()
  const view = render(
    <ThemeProvider>
      <CostControlHeader
        figures={figures()}
        currencies={['USD', 'IQD']}
        currency="USD"
        onCurrency={onCurrency}
        action={null}
        secondary={null}
        isPhone={false}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onCurrency, ...view }
}

describe('CostControlHeader', () => {
  it('names the tab and shows the four figures in the chosen currency', () => {
    show()
    expect(screen.getByRole('heading', { name: 'Cost Control' })).toBeInTheDocument()
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('120,000.00')
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('USD')
    expect(screen.getByTestId('cc-kpi-committed')).toHaveTextContent('18,400.00')
    expect(screen.getByTestId('cc-kpi-actual')).toHaveTextContent('52,300.00')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('49,300.00')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('59% used')
  })

  it('groups the totals for a screen reader and names the currency', () => {
    show()
    expect(screen.getByRole('group', { name: 'Cost totals in USD' })).toBeInTheDocument()
  })

  it('says what is missing instead of showing 0 when there is no budget', () => {
    show({
      figures: figures({
        budget: null,
        remaining: null,
        usedPct: null,
        actualPct: 0,
        committedPct: 0,
      }),
    })
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('—')
    expect(screen.getByTestId('cc-kpi-budget')).toHaveTextContent('No budget set')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('—')
    expect(screen.getByTestId('cc-kpi-remaining')).toHaveTextContent('Needs a budget')
  })

  it('draws the consumption bar only with a budget, split into actual and committed', () => {
    const { unmount } = show()
    expect(screen.getByTestId('cc-bar-actual')).toHaveStyle({ width: '43.6%' })
    expect(screen.getByTestId('cc-bar-committed')).toHaveStyle({ width: '15.3%' })
    unmount()
    show({ figures: figures({ budget: null, remaining: null, usedPct: null }) })
    expect(screen.queryByTestId('cc-bar')).not.toBeInTheDocument()
  })

  it('shows what is over budget in red', () => {
    show({ figures: figures({ remaining: -500, usedPct: 100.4 }) })
    expect(screen.getByTestId('cc-kpi-remaining').querySelectorAll('span')[1]).toHaveStyle({
      color: themes['light-flat'].danger,
    })
  })

  it('draws no figures without a cost summary, but keeps the title and the actions', () => {
    show({ figures: null, action: { label: '+ Add', onClick: vi.fn() } })
    expect(screen.queryByTestId('cc-totals')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Cost Control' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Add' })).toBeInTheDocument()
  })

  it('keeps the figures two to a row on a phone and four in a row on a desktop', () => {
    const { unmount } = show({ isPhone: true })
    expect(screen.getByTestId('cc-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
    unmount()
    show()
    expect(screen.getByTestId('cc-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
  })
})

describe('CostControlHeader: the currency switch', () => {
  it('is drawn when there is more than one currency, with the current one pressed', () => {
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

  it('is not drawn for a single currency, or for none', () => {
    const { unmount } = show({ currencies: ['USD'] })
    expect(screen.queryByTestId('cc-currency-switch')).not.toBeInTheDocument()
    unmount()
    show({ currencies: [] })
    expect(screen.queryByTestId('cc-currency-switch')).not.toBeInTheDocument()
  })

  it('tells the page which currency was picked', () => {
    const { onCurrency } = show()
    fireEvent.click(screen.getByRole('button', { name: 'IQD' }))
    expect(onCurrency).toHaveBeenCalledWith('IQD')
  })
})

describe('CostControlHeader: the actions', () => {
  it('draws the main action and the quieter one, and calls them', () => {
    const main = vi.fn()
    const side = vi.fn()
    show({
      action: { label: '+ Cost Code', onClick: main },
      secondary: { label: 'Sync POs', onClick: side },
    })
    fireEvent.click(within(screen.getByTestId('cc-header-action')).getByRole('button'))
    fireEvent.click(within(screen.getByTestId('cc-header-secondary')).getByRole('button'))
    expect(main).toHaveBeenCalledTimes(1)
    expect(side).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '+ Cost Code' })).toBeInTheDocument()
  })

  it('draws neither when there is none', () => {
    show()
    expect(screen.queryByTestId('cc-header-action')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cc-header-secondary')).not.toBeInTheDocument()
  })
})

describe('CostControlHeader in Arabic', () => {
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
