// The top of the Contract Management tab: title, the main action and the totals row (playbook #136).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ContractHeader } from '../ContractHeader'

type Props = React.ComponentProps<typeof ContractHeader>
const usd = {
  status: 'active',
  currencyCode: 'USD',
  contractValue: 1000,
  totalInvoiced: 400,
  outstanding: 100,
}
const iqd = {
  status: 'draft',
  currencyCode: 'IQD',
  contractValue: 5000,
  totalInvoiced: 0,
  outstanding: 0,
}

function show(over: Partial<Props> = {}) {
  const onNew = vi.fn()
  const view = render(
    <ThemeProvider>
      <ContractHeader contracts={[usd, iqd]} onNew={onNew} isPhone={false} {...over} />
    </ThemeProvider>,
  )
  return { onNew, ...view }
}

describe('ContractHeader', () => {
  it('names the tab and carries the main action', () => {
    const { onNew } = show()
    expect(screen.getByRole('heading', { name: 'Contract Management' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('contract-header-action')).getByRole('button'))
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('draws no action when there is none', () => {
    show({ onNew: null })
    expect(screen.queryByTestId('contract-header-action')).not.toBeInTheDocument()
  })

  it('shows four totals: contracts, value, invoiced and outstanding', () => {
    show()
    expect(screen.getByTestId('contract-kpi-count')).toHaveTextContent('2')
    expect(screen.getByTestId('contract-kpi-count')).toHaveTextContent('Active: 1')
    expect(screen.getByTestId('contract-kpi-value')).toHaveTextContent('Contract Value')
    expect(screen.getByTestId('contract-kpi-invoiced')).toHaveTextContent('Total Invoiced')
    expect(screen.getByTestId('contract-kpi-outstanding')).toHaveTextContent('Outstanding')
  })

  it('lists each currency on its own line', () => {
    show()
    expect(screen.getByTestId('contract-value-USD')).toHaveTextContent('USD')
    expect(screen.getByTestId('contract-value-IQD')).toHaveTextContent('IQD')
  })

  it('draws no totals for a project with nothing to total', () => {
    show({ contracts: [] })
    expect(screen.queryByTestId('contract-totals')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Contract Management' })).toBeInTheDocument()
  })

  it('keeps the totals on a phone, two to a row, and four in a row on a desktop', () => {
    const { unmount } = show({ isPhone: true })
    expect(screen.getByTestId('contract-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
    unmount()
    show()
    expect(screen.getByTestId('contract-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
  })

  it('is named for a screen reader', () => {
    show()
    expect(screen.getByRole('group', { name: 'Contract totals' })).toBeInTheDocument()
  })

  it('reads in Arabic with no raw key on screen', async () => {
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
