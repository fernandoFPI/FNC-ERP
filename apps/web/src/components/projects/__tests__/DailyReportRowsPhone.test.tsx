// On a phone a report section is one card per row, not a table that scrolls sideways: the photo button of an activity sat off screen in the
// table (playbook #182). The cards hold every box and the extra cell, and the add, remove and totals still work.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { RowsSection, type RowColumn } from '../DailyReportRows'

const phone = vi.hoisted(() => ({ isPhone: true }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({ isPhone: phone.isPhone, isTablet: false, isDesktop: !phone.isPhone }),
}))

interface Row {
  name: string
  qty: string
}
const columns: RowColumn<Row>[] = [
  { key: 'name', label: 'Activity' },
  { key: 'qty', label: 'Qty', kind: 'number' },
]

function show(rows: Row[], onChange = vi.fn(), disabled = false) {
  return render(
    <ThemeProvider>
      <RowsSection<Row>
        testId="sec"
        title="Section"
        rows={rows}
        onChange={onChange}
        columns={columns}
        makeRow={() => ({ name: '', qty: '' })}
        addLabel="Add row"
        disabled={disabled}
        minWidth={600}
        extra={{
          label: 'Photos',
          width: 200,
          render: (r) => <span data-testid="extra">{`photo for ${r.name}`}</span>,
        }}
        totals={{ label: 'Total', labelSpan: 1, cells: [rows.length] }}
      />
    </ThemeProvider>,
  )
}

describe('a section on a phone', () => {
  it('draws one card per row with its labels, its boxes and the extra cell, and no table', () => {
    const { container } = show([
      { name: 'Excavation', qty: '5' },
      { name: 'Rebar', qty: '2' },
    ])
    expect(container.querySelector('table')).toBeNull()
    const cards = within(screen.getByTestId('sec'))
      .getAllByRole('listitem')
      .filter((li) => li.querySelector('input'))
    expect(cards).toHaveLength(2)
    expect(within(cards[0]).getByLabelText('Activity 1')).toHaveValue('Excavation')
    expect(within(cards[0]).getByText('Qty')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Photos')).toBeInTheDocument()
    expect(within(cards[0]).getByTestId('extra')).toHaveTextContent('photo for Excavation')
    expect(within(cards[1]).getByLabelText('Activity 2')).toHaveValue('Rebar')
  })

  it('types into a card, adds a row and removes one', () => {
    const onChange = vi.fn()
    show([{ name: 'Excavation', qty: '5' }], onChange)
    fireEvent.change(screen.getByLabelText('Activity 1'), { target: { value: 'Digging' } })
    expect(onChange).toHaveBeenLastCalledWith([{ name: 'Digging', qty: '5' }])
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }))
    expect(onChange).toHaveBeenLastCalledWith([
      { name: 'Excavation', qty: '5' },
      { name: '', qty: '' },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('shows the totals as a line under the cards', () => {
    show([
      { name: 'a', qty: '1' },
      { name: 'b', qty: '2' },
    ])
    expect(screen.getByTestId('sec-totals')).toHaveTextContent('Total2')
  })

  it('has no add or remove when the report is locked, and the boxes are off', () => {
    show([{ name: 'Excavation', qty: '5' }], vi.fn(), true)
    expect(screen.queryByRole('button', { name: /Add row|Remove row/ })).toBeNull()
    expect(screen.getByLabelText('Activity 1')).toBeDisabled()
  })

  it('says so when a section has no rows', () => {
    show([])
    expect(screen.getByText('Nothing added yet.')).toBeInTheDocument()
  })
})
