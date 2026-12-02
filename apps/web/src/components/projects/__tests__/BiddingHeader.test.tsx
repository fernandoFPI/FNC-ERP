// The top of the Bidding Stage tab: title, the open area's Upload and four figures (playbook #139).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import { BiddingHeader } from '../BiddingHeader'
import type { BidFileSummary } from '../../../lib/bidFiles'

type Props = React.ComponentProps<typeof BiddingHeader>

const summary = (over: Partial<BidFileSummary> = {}): BidFileSummary => ({
  count: 5,
  areas: 4,
  sizeBytes: 48.9 * 1024 * 1024,
  last: { createdAt: '2026-11-09T10:00:00Z', name: 'Cost workings v3' },
  emptyKinds: ['clarifications'],
  ...over,
})

function show(over: Partial<Props> = {}) {
  const onClick = vi.fn()
  const view = render(
    <ThemeProvider>
      <BiddingHeader
        summary={summary()}
        emptyNames={['Clarifications Bid']}
        action={{ label: 'Upload to Technical Bid', onClick }}
        isPhone={false}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onClick, ...view }
}

describe('BiddingHeader', () => {
  it('names the tab and carries the Upload action of the open area', () => {
    const { onClick } = show()
    expect(screen.getByRole('heading', { name: 'Bidding Stage' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('bid-header-action')).getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Upload to Technical Bid' })).toBeInTheDocument()
  })

  it('draws no action when there is none', () => {
    show({ action: null })
    expect(screen.queryByTestId('bid-header-action')).not.toBeInTheDocument()
  })

  it('shows the four figures', () => {
    show()
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('5')
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('in 4 areas')
    expect(screen.getByTestId('bid-kpi-size')).toHaveTextContent('48.9 MB')
    expect(screen.getByTestId('bid-kpi-size')).toHaveTextContent('All areas you can see')
    expect(screen.getByTestId('bid-kpi-last')).toHaveTextContent('09 Nov')
    expect(screen.getByTestId('bid-kpi-last')).toHaveTextContent('Cost workings v3')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('1')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('Clarifications Bid')
  })

  it('says nothing has been uploaded yet, with a dash for the date', () => {
    show({
      summary: summary({ count: 0, sizeBytes: 0, last: null, emptyKinds: ['a', 'b'] }),
      emptyNames: ['A', 'B'],
    })
    expect(screen.getByTestId('bid-kpi-last')).toHaveTextContent('—')
    expect(screen.getByTestId('bid-kpi-last')).toHaveTextContent('Nothing uploaded yet')
    expect(screen.getByTestId('bid-kpi-size')).toHaveTextContent('0 B')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('A, B')
  })

  it('says every area has a file, in the success colour, when none is empty', () => {
    show({ summary: summary({ emptyKinds: [] }), emptyNames: [] })
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('0')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('Every area has a file')
    expect(screen.getByTestId('bid-kpi-empty').querySelectorAll('span')[1]).toHaveStyle({
      color: themes['light-flat'].success,
    })
  })

  it('shows an empty area in the warning colour', () => {
    show()
    expect(screen.getByTestId('bid-kpi-empty').querySelectorAll('span')[1]).toHaveStyle({
      color: themes['light-flat'].warning,
    })
  })

  it('groups the figures for a screen reader', () => {
    show()
    expect(screen.getByRole('group', { name: 'Bid file totals' })).toBeInTheDocument()
  })

  it('keeps the figures two to a row on a phone and four in a row on a desktop', () => {
    const { unmount } = show({ isPhone: true })
    expect(screen.getByTestId('bid-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
    unmount()
    show()
    expect(screen.getByTestId('bid-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
    })
  })
})

describe('BiddingHeader in Arabic', () => {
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
