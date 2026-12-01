// The opt-in "open in a window" icon of the TabBar (playbook #135). Without `onPopOut` the bar is exactly as it was (TabBar.test.tsx).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { TabBar } from '../TabBar'

const phone = vi.hoisted(() => ({ value: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({ isPhone: phone.value, isTablet: false, isDesktop: !phone.value }),
}))

const tabs = [
  { key: 'overview', label: 'Overview' },
  { key: 'execution', label: 'Execution' },
  { key: 'procurement', label: 'Procurement' },
]

function show(over: Partial<React.ComponentProps<typeof TabBar>> = {}) {
  const onChange = vi.fn()
  const onPopOut = vi.fn()
  render(
    <ThemeProvider>
      <TabBar
        tabs={tabs}
        active="execution"
        onChange={onChange}
        onPopOut={onPopOut}
        popOutLabel={(name) => `Open ${name} in a window`}
        {...over}
      />
    </ThemeProvider>,
  )
  return { onChange, onPopOut }
}
const icon = (key: string) =>
  document.querySelector<HTMLButtonElement>(`[data-tab-popout="${key}"]`)
const cell = (key: string) => document.querySelector<HTMLElement>(`[data-tab-cell="${key}"]`)
const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error('missing element')
  return v
}

// Say what the browser would answer for ':focus-visible' and leave every other selector alone.
const focusVisible = (answer: boolean) => {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = Element.prototype.matches
  return vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    return selector === ':focus-visible' ? answer : original.call(this, selector)
  })
}
beforeEach(() => {
  phone.value = false
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('TabBar with the open-in-a-window icon', () => {
  it('gives every tab an icon named for it', () => {
    show()
    for (const t of tabs) {
      expect(must(icon(t.key))).toHaveAccessibleName(`Open ${t.label} in a window`)
    }
    expect(screen.getByRole('button', { name: 'Open Procurement in a window' })).toHaveAttribute(
      'title',
      'Open Procurement in a window',
    )
  })

  it('falls back to the tab label when no name function is given', () => {
    show({ popOutLabel: undefined })
    expect(must(icon('overview'))).toHaveAccessibleName('Overview')
  })

  it('draws no icon at all without the option (the bar is as it was)', () => {
    show({ onPopOut: undefined, popOutLabel: undefined })
    expect(document.querySelector('[data-tab-popout]')).toBeNull()
    expect(document.querySelector('[data-tab-cell]')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(tabs.length)
  })

  it('shows the icon on the active tab and hides it, out of the way, on the others', () => {
    show()
    expect(must(icon('execution'))).toHaveStyle({ opacity: '1', pointerEvents: 'auto' })
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0', pointerEvents: 'none' })
    expect(must(icon('procurement'))).toHaveStyle({ opacity: '0', pointerEvents: 'none' })
  })

  it('shows the icon while the pointer is over a tab, and hides it again when it leaves', () => {
    show()
    fireEvent.mouseEnter(must(cell('procurement')))
    expect(must(icon('procurement'))).toHaveStyle({ opacity: '1', pointerEvents: 'auto' })
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0' })
    fireEvent.mouseLeave(must(cell('procurement')))
    expect(must(icon('procurement'))).toHaveStyle({ opacity: '0', pointerEvents: 'none' })
  })

  it('shows the icon while it has keyboard focus, and hides it when focus moves on', () => {
    focusVisible(true)
    show()
    fireEvent.focus(must(icon('overview')))
    expect(must(icon('overview'))).toHaveStyle({ opacity: '1' })
    fireEvent.blur(must(icon('overview')))
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0' })
  })

  it('opens the window for the tab whose icon is pressed, without switching tabs', () => {
    const { onChange, onPopOut } = show()
    fireEvent.click(must(icon('procurement')))
    expect(onPopOut).toHaveBeenCalledWith('procurement')
    expect(onPopOut).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('still switches tabs when the tab itself is pressed, without opening a window', () => {
    const { onChange, onPopOut } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
    expect(onChange).toHaveBeenCalledWith('overview')
    expect(onPopOut).not.toHaveBeenCalled()
  })

  it('keeps the icon beside the tab button, never inside it (a button inside a button is not valid)', () => {
    show()
    const c = must(cell('execution'))
    const tabButton = within(c).getByRole('button', { name: 'Execution' })
    expect(tabButton.contains(must(icon('execution')))).toBe(false)
    expect(c.contains(must(icon('execution')))).toBe(true)
    // the tab's own name is just its label, not the icon's
    expect(tabButton).toHaveAccessibleName('Execution')
  })

  it('leaves room at the end of the tab so the icon never sits on the label', () => {
    show()
    const tabButton = within(must(cell('overview'))).getByRole('button', { name: 'Overview' })
    expect(tabButton.style.paddingInlineEnd).toBe('30px')
  })

  it('on a phone, which has no hover, shows the icon on the active tab only', () => {
    phone.value = true
    show()
    expect(must(icon('execution'))).toHaveStyle({ opacity: '1' })
    fireEvent.mouseEnter(must(cell('overview')))
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0', pointerEvents: 'none' })
    fireEvent.focus(must(icon('overview')))
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0' })
  })

  it('does not show the icon or a ring for focus that came from a mouse click', () => {
    focusVisible(false)
    show()
    fireEvent.focus(must(icon('overview')))
    expect(must(icon('overview'))).toHaveStyle({ opacity: '0' })
    expect(must(icon('overview')).style.boxShadow).not.toContain('0 0 0 2px')
  })

  it('draws a ring round the icon while it has keyboard focus', () => {
    focusVisible(true)
    show()
    fireEvent.focus(must(icon('overview')))
    expect(must(icon('overview')).style.boxShadow).toContain('0 0 0 2px')
    fireEvent.blur(must(icon('overview')))
    expect(must(icon('overview')).style.boxShadow).not.toContain('0 0 0 2px')
  })
})
