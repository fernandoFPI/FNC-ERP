// The opt-in "tab" look of the overflow menu: the last tab of a tab row (the Procurement tab's "More"), playbook #132.
// The default square "⋯" button is tested in OverflowMenu.test.tsx and must not change.
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { themes } from '../../../theme/tokens'
import { OverflowMenu } from '../OverflowMenu'

const items = [{ key: 'a', label: 'Store Out', onSelect: () => undefined }]
function show(active: boolean, withTab = true) {
  render(
    <ThemeProvider>
      <OverflowMenu
        label="More sections"
        items={items}
        tab={withTab ? { text: 'More', active } : undefined}
      />
    </ThemeProvider>,
  )
  return screen.getByRole('button', { name: 'More sections' })
}

describe('OverflowMenu as a tab', () => {
  it('shows its text and a small arrow instead of the square "⋯" button', () => {
    const b = show(false)
    expect(b).toHaveTextContent('More')
    expect(b).toHaveTextContent('▾')
    expect(b).not.toHaveTextContent('⋯')
    expect(b).not.toHaveStyle({ width: '44px' })
  })

  it('is underlined in the solid accent while one of its sections is open, and plain otherwise', () => {
    const on = show(true)
    expect(on).toHaveStyle({
      borderBottom: `2px solid ${themes['light-flat'].accentSolid}`,
      fontWeight: '600',
    })
  })

  it('is accent coloured while a section of it is open and secondary grey otherwise', () => {
    const on = show(true)
    expect(on).toHaveStyle({ color: themes['light-flat'].accentSolid })
    cleanup()
    const off = show(false)
    expect(off).toHaveStyle({ color: themes['light-flat'].textSecondary })
  })

  it('has no underline while no section of it is open', () => {
    const off = show(false)
    // jsdom may drop a `transparent` shorthand, so check what must NOT be there
    expect(off.style.borderBottom).not.toContain('solid rgb')
    expect(off.style.borderBottom).not.toContain(themes['light-flat'].accentSolid)
    expect(off).toHaveStyle({ fontWeight: '400' })
  })

  it('still opens the menu and says it is one', () => {
    const b = show(false)
    expect(b).toHaveAttribute('aria-haspopup', 'menu')
    fireEvent.click(b)
    expect(b).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menuitem', { name: 'Store Out' })).toBeInTheDocument()
  })

  it('keeps the square button when no tab look is asked for', () => {
    const b = show(false, false)
    expect(b).toHaveStyle({ width: '44px', height: '44px' })
    expect(b).toHaveTextContent('⋯')
  })
})
