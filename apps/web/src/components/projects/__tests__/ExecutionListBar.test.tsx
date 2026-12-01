// The row above an Execution list: status chips with counts on one side, a search box on the other (playbook #134).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ExecutionListBar } from '../ExecutionListBar'

type Props = React.ComponentProps<typeof ExecutionListBar>
const options = [
  { value: 'open', label: 'Open', count: 3 },
  { value: 'closed', label: 'Closed', count: 1 },
]

function show(over: Partial<Props> = {}) {
  const fns = { onToggle: vi.fn(), onClear: vi.fn(), onQuery: vi.fn() }
  render(
    <ThemeProvider>
      <ExecutionListBar
        options={options}
        selected={[]}
        total={4}
        shown={4}
        query=""
        {...fns}
        {...over}
      />
    </ThemeProvider>,
  )
  return fns
}

describe('ExecutionListBar', () => {
  it('draws All with the total and a chip per status with its count', () => {
    show()
    expect(screen.getByRole('button', { name: /^All 4/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Open 3/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Closed 1/ })).toBeInTheDocument()
  })

  it('reports a ticked status and the All chip', () => {
    const fns = show()
    fireEvent.click(screen.getByRole('button', { name: /^Closed/ }))
    expect(fns.onToggle).toHaveBeenCalledWith('closed')
    fireEvent.click(screen.getByRole('button', { name: /^All/ }))
    expect(fns.onClear).toHaveBeenCalledTimes(1)
  })

  it('shows which chip is ticked', () => {
    show({ selected: ['open'] })
    expect(screen.getByRole('button', { name: /^Open/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows the search text and reports typing', () => {
    const fns = show({ query: 'slab' })
    const box = screen.getByPlaceholderText('Search number or title')
    expect(box).toHaveValue('slab')
    fireEvent.change(box, { target: { value: 'slabs' } })
    expect(fns.onQuery).toHaveBeenCalledWith('slabs')
  })

  it('still offers the search when there is only one status to choose', () => {
    show({ options: [{ value: 'open', label: 'Open', count: 4 }] })
    expect(screen.queryByRole('button', { name: /^All/ })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search number or title')).toBeInTheDocument()
  })

  it('says nothing matches when records exist but none is shown', () => {
    show({ shown: 0 })
    expect(screen.getByTestId('exec-no-matches')).toHaveTextContent('Nothing matches the filter.')
  })

  it('says nothing while records are shown', () => {
    show({ shown: 2 })
    expect(screen.queryByTestId('exec-no-matches')).not.toBeInTheDocument()
  })

  it('draws nothing at all for an empty list (the section has its own "none yet" text)', () => {
    const { container } = render(
      <ThemeProvider>
        <ExecutionListBar
          options={[]}
          selected={[]}
          total={0}
          shown={0}
          query=""
          onToggle={vi.fn()}
          onClear={vi.fn()}
          onQuery={vi.fn()}
        />
      </ThemeProvider>,
    )
    expect(container.textContent).toBe('')
    expect(screen.queryByTestId('exec-no-matches')).not.toBeInTheDocument()
  })
})
