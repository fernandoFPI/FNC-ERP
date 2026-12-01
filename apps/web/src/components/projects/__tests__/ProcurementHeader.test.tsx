// The top of the Procurement tab: title, the section's main action and the totals row (playbook #132).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ProcurementHeader } from '../ProcurementHeader'

type Props = React.ComponentProps<typeof ProcurementHeader>
const lines = (iqd: number, usd = 0) => [
  ...(iqd ? [{ currency_code: 'IQD', amount: iqd }] : []),
  ...(usd ? [{ currency_code: 'USD', amount: usd }] : []),
]
const pos = [
  { status: 'closed', line_totals: lines(6500000) },
  { status: 'closed', line_totals: lines(1000) },
  { status: 'closed', line_totals: lines(500) },
  { status: 'payment_pending', line_totals: lines(250000) },
  { status: 'payment_pending', line_totals: lines(0, 400) },
  { status: 'bought', line_totals: lines(12000) },
  { status: 'cancelled', line_totals: lines(999999) },
]
const reqs = [
  { status: 'pending_approval' },
  { status: 'pending_approval' },
  { status: 'sourcing' },
]

function show(over: Partial<Props> = {}) {
  const onClick = vi.fn()
  const view = render(
    <ThemeProvider>
      <ProcurementHeader
        pos={pos}
        requisitions={reqs}
        action={{ label: '+ New Requisition', onClick }}
        isPhone={false}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onClick, ...view }
}
const tile = (id: string) => screen.getByTestId(id)

describe('ProcurementHeader', () => {
  it('names the tab and carries its one main action', () => {
    const { onClick } = show()
    expect(screen.getByRole('heading', { name: 'Procurement' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('proc-header-action')).getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('draws no action for someone who may not use it', () => {
    show({ action: null })
    expect(screen.queryByTestId('proc-header-action')).not.toBeInTheDocument()
  })

  it('counts live purchase orders (cancelled left out) and how many are still open', () => {
    show()
    expect(tile('proc-kpi-pos')).toHaveTextContent('6')
    expect(tile('proc-kpi-pos')).toHaveTextContent('Open: 3')
  })

  it('shows the value ordered per currency, never added together, cancelled orders left out', () => {
    show()
    expect(screen.getByTestId('proc-ordered-IQD')).toHaveTextContent('6,763,500')
    expect(screen.getByTestId('proc-ordered-USD')).toHaveTextContent('400')
    expect(tile('proc-kpi-ordered').textContent).not.toContain('999')
  })

  it('says nothing was ordered instead of showing 0', () => {
    show({ pos: [{ status: 'draft', line_totals: [] }] })
    expect(tile('proc-kpi-ordered')).toHaveTextContent('Nothing ordered yet')
  })

  it('counts the orders waiting for payment', () => {
    show()
    expect(tile('proc-kpi-payment')).toHaveTextContent('2')
    expect(tile('proc-kpi-payment')).toHaveTextContent('At Payment pending')
  })

  it('counts the requisitions and the ones waiting for approval', () => {
    show()
    expect(tile('proc-kpi-reqs')).toHaveTextContent('3')
    expect(tile('proc-kpi-reqs')).toHaveTextContent('Waiting for approval: 2')
  })

  it('leaves the requisition tile out when the caller may not see requisitions', () => {
    show({ requisitions: null })
    expect(screen.queryByTestId('proc-kpi-reqs')).not.toBeInTheDocument()
    expect(screen.getByTestId('proc-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    })
  })

  it('keeps the totals on a phone, two to a row', () => {
    show({ isPhone: true })
    expect(screen.getByTestId('proc-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
    expect(tile('proc-kpi-pos')).toBeInTheDocument()
  })

  it('is named for a screen reader', () => {
    show()
    expect(screen.getByRole('group', { name: 'Procurement totals' })).toBeInTheDocument()
  })

  it('reads in Arabic with no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(container.textContent).not.toContain('{{')
      expect(tile('proc-kpi-pos')).toHaveTextContent('مفتوحة: 3')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
