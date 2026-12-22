// The header shared by the Handover, Risk Register and Meetings tabs: title, the one main action (absent when null) and four figures with
// an optional tone on the number.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider, useTheme } from '../../../theme/ThemeContext'
import { toneColors } from '../../../lib/frameTone'
import { FrameHeader } from '../FrameHeader'
import { TonePill } from '../TonePill'

type Props = React.ComponentProps<typeof FrameHeader>

const figures: Props['figures'] = [
  { id: 'a', label: 'Alpha', value: 3, sub: 'three of them' },
  { id: 'b', label: 'Beta', value: 0, tone: 'danger' },
  { id: 'c', label: 'Gamma', value: 9, tone: 'warning' },
  { id: 'd', label: 'Delta', value: 'x', tone: 'success' },
]

function show(over: Partial<Props> = {}) {
  const onClick = vi.fn()
  const view = render(
    <ThemeProvider>
      <FrameHeader
        title="Things"
        figuresLabel="Totals of things"
        action={{ label: 'New thing', onClick }}
        figures={figures}
        isPhone={false}
        testIdPrefix="t"
        {...over}
      />
    </ThemeProvider>,
  )
  return { onClick, ...view }
}

describe('FrameHeader', () => {
  it('names the tab and carries the one main action', () => {
    const { onClick } = show()
    expect(screen.getByRole('heading', { name: 'Things' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByTestId('t-action')).getByRole('button', { name: 'New thing' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('draws no action when there is none', () => {
    show({ action: null })
    expect(screen.queryByTestId('t-action')).not.toBeInTheDocument()
  })

  it('shows every figure with its label and sub-line, in a group a screen reader can name', () => {
    show()
    expect(screen.getByRole('group', { name: 'Totals of things' })).toBeInTheDocument()
    expect(screen.getByTestId('t-fig-a')).toHaveTextContent('Alpha')
    expect(screen.getByTestId('t-fig-a')).toHaveTextContent('3')
    expect(screen.getByTestId('t-fig-a')).toHaveTextContent('three of them')
    expect(screen.getByTestId('t-fig-d')).toHaveTextContent('x')
  })

  it('colours a number by its tone and leaves the others plain', () => {
    function Probe() {
      const { theme } = useTheme()
      return (
        <div data-testid="colours">
          {[theme.textPrimary, theme.danger, theme.warning, theme.success].join('|')}
        </div>
      )
    }
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    const [plain, danger, warning, success] = (screen.getByTestId('colours').textContent ?? '').split('|')
    show()
    const colourOf = (id: string) =>
      (within(screen.getByTestId(`t-fig-${id}`)).getAllByText(/./).find((e) => e.hasAttribute('data-tone')) as HTMLElement).style.color
    const norm = (c: string) => {
      const el = document.createElement('i')
      el.style.color = c
      return el.style.color
    }
    expect(colourOf('a')).toBe(norm(plain))
    expect(colourOf('b')).toBe(norm(danger))
    expect(colourOf('c')).toBe(norm(warning))
    expect(colourOf('d')).toBe(norm(success))
  })

  it('lays the figures two to a row on a phone and four on a desktop', () => {
    const { unmount } = show({ isPhone: true })
    expect(screen.getByTestId('t-figures').style.gridTemplateColumns).toContain('repeat(2')
    unmount()
    show({ isPhone: false })
    expect(screen.getByTestId('t-figures').style.gridTemplateColumns).toContain('repeat(4')
  })
})

describe('TonePill', () => {
  it('draws the word in the colours of its tone', () => {
    function Probe() {
      const { theme } = useTheme()
      const c = toneColors(theme, 'danger')
      return (
        <>
          <TonePill tone="danger" testId="pill">
            Overdue
          </TonePill>
          <span data-testid="expected">{c.fg}</span>
        </>
      )
    }
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    const pill = screen.getByTestId('pill')
    expect(pill).toHaveTextContent('Overdue')
    expect(pill).toHaveAttribute('data-tone', 'danger')
    const el = document.createElement('i')
    el.style.color = screen.getByTestId('expected').textContent ?? ''
    expect(pill.style.color).toBe(el.style.color)
  })

  it('gives every tone its own colours', () => {
    function Probe() {
      const { theme } = useTheme()
      const tones = ['neutral', 'accent', 'success', 'warning', 'danger'] as const
      return <div data-testid="all">{tones.map((t) => toneColors(theme, t).fg).join('|')}</div>
    }
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    const fgs = (screen.getByTestId('all').textContent ?? '').split('|')
    expect(new Set(fgs).size).toBe(5)
  })
})
