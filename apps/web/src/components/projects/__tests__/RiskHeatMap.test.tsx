// The probability-by-impact map: 25 cells, rows probability 5 down to 1, each coloured by the level of its score and showing its count; a click
// reports the cell. And the score banner that shares the level function.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import '../../../i18n'
import { RiskHeatMap } from '../RiskHeatMap'
import { RiskScoreBanner } from '../RiskScoreBanner'

function show(counts: Record<string, number> = {}, selected: string | null = null) {
  const onSelect = vi.fn()
  render(
    <ThemeProvider>
      <RiskHeatMap counts={counts} selected={selected} onSelect={onSelect} />
    </ThemeProvider>,
  )
  return onSelect
}
const cell = (p: number, i: number) => screen.getByTestId(`risk-cell-${p}-${i}`)

describe('RiskHeatMap', () => {
  it('draws 25 cells', () => {
    show()
    expect(screen.getAllByTestId(/^risk-cell-/)).toHaveLength(25)
  })

  it("colours each cell by the level of its position's score (the server's cut-offs 17, 10, 5)", () => {
    show()
    expect(cell(5, 5)).toHaveAttribute('data-level', 'critical')
    expect(cell(4, 5)).toHaveAttribute('data-level', 'critical')
    expect(cell(4, 4)).toHaveAttribute('data-level', 'high')
    expect(cell(3, 5)).toHaveAttribute('data-level', 'high')
    expect(cell(2, 5)).toHaveAttribute('data-level', 'high')
    expect(cell(3, 3)).toHaveAttribute('data-level', 'medium')
    expect(cell(2, 4)).toHaveAttribute('data-level', 'medium')
    expect(cell(1, 5)).toHaveAttribute('data-level', 'medium')
    expect(cell(2, 2)).toHaveAttribute('data-level', 'low')
    expect(cell(1, 3)).toHaveAttribute('data-level', 'low')
  })

  it('shows how many risks sit in a cell and nothing in an empty one', () => {
    show({ '4,3': 2, '1,5': 1 })
    expect(cell(4, 3)).toHaveTextContent('2')
    expect(cell(1, 5)).toHaveTextContent('1')
    expect(cell(2, 2)).toHaveTextContent('')
  })

  it('names every cell for a screen reader with its probability, impact and count', () => {
    show({ '4,3': 2 })
    expect(cell(4, 3)).toHaveAccessibleName('Probability 4, impact 3: 2 risks')
    expect(cell(2, 2)).toHaveAccessibleName('Probability 2, impact 2: 0 risks')
  })

  it('reports the clicked cell as "probability,impact"', () => {
    const onSelect = show()
    fireEvent.click(cell(4, 3))
    expect(onSelect).toHaveBeenCalledWith('4,3')
  })

  it('marks the chosen cell as pressed and no other', () => {
    show({}, '4,3')
    expect(cell(4, 3)).toHaveAttribute('aria-pressed', 'true')
    expect(cell(4, 4)).toHaveAttribute('aria-pressed', 'false')
  })

  it('labels both axes with 1 to 5', () => {
    show()
    for (const n of ['1', '2', '3', '4', '5']) {
      // once on the probability axis and once on the impact axis
      expect(screen.getAllByText(n).length).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('RiskScoreBanner', () => {
  it('carries the level of the score it is given', () => {
    const { rerender } = render(
      <ThemeProvider>
        <RiskScoreBanner score={20}>Risk Score: 20</RiskScoreBanner>
      </ThemeProvider>,
    )
    expect(screen.getByTestId('risk-score-banner')).toHaveAttribute('data-level', 'critical')
    expect(screen.getByTestId('risk-score-banner')).toHaveTextContent('Risk Score: 20')
    rerender(
      <ThemeProvider>
        <RiskScoreBanner score={10}>x</RiskScoreBanner>
      </ThemeProvider>,
    )
    expect(screen.getByTestId('risk-score-banner')).toHaveAttribute('data-level', 'high')
    rerender(
      <ThemeProvider>
        <RiskScoreBanner score={9}>x</RiskScoreBanner>
      </ThemeProvider>,
    )
    expect(screen.getByTestId('risk-score-banner')).toHaveAttribute('data-level', 'medium')
    rerender(
      <ThemeProvider>
        <RiskScoreBanner score={4}>x</RiskScoreBanner>
      </ThemeProvider>,
    )
    expect(screen.getByTestId('risk-score-banner')).toHaveAttribute('data-level', 'low')
  })
})
