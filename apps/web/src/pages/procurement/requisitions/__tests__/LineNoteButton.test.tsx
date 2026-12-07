// The note button of a line (requisition and purchase order pages): a count or "+ Note", and a click. Flags are gone (migration 351).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { themes } from '../../../../theme/tokens'
import { LineNoteButton } from '../LineNoteButton'

const draw = (count: number, onClick = vi.fn()) => {
  render(
    <ThemeProvider>
      <LineNoteButton count={count} onClick={onClick} />
    </ThemeProvider>,
  )
  return onClick
}

describe('LineNoteButton', () => {
  it('says "+ Note" while nobody has written about the line', () => {
    draw(0)
    expect(screen.getByRole('button', { name: '+ Note' })).toBeInTheDocument()
  })

  it('shows the number of messages once there are some', () => {
    draw(3)
    expect(screen.getByRole('button', { name: '💬 3' })).toBeInTheDocument()
    expect(screen.queryByText('+ Note')).toBeNull()
  })

  it('calls onClick once per press', () => {
    const onClick = draw(2)
    fireEvent.click(screen.getByRole('button'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('has the accent edge only when there are messages', () => {
    draw(1)
    expect(screen.getByRole('button')).toHaveStyle({ color: themes['light-flat'].accent })
  })
})
