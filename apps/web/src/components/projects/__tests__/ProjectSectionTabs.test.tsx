// The sections of the Procurement tab: two tabs, and the rarely used ones under "More" (playbook #132).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ProjectSectionTabs } from '../ProjectSectionTabs'

type Key = 'purchase_orders' | 'requisitions' | 'manufacturing' | 'store_out'
const items = [
  { key: 'purchase_orders' as Key, label: 'Purchase Orders', count: 21 },
  { key: 'requisitions' as Key, label: 'Requisitions', count: 12 },
  { key: 'manufacturing' as Key, label: 'Manufacturing Requests', count: 0 },
  { key: 'store_out' as Key, label: 'Store Out', count: 3 },
]
function show(active: Key = 'purchase_orders', list = items) {
  const onChange = vi.fn<[Key], unknown>()
  const view = render(
    <ThemeProvider>
      <ProjectSectionTabs
        items={list}
        primaryKeys={['purchase_orders', 'requisitions']}
        active={active}
        onChange={onChange}
      />
    </ThemeProvider>,
  )
  return { onChange, ...view }
}
const more = () => screen.getByRole('button', { name: 'More sections' })

describe('ProjectSectionTabs', () => {
  it('draws Purchase Orders and Requisitions as tabs with their totals, the current one marked', () => {
    show('requisitions')
    const po = screen.getByRole('button', { name: /Purchase Orders/ })
    const rq = screen.getByRole('button', { name: /Requisitions/ })
    expect(po).toHaveTextContent('(21)')
    expect(rq).toHaveTextContent('(12)')
    expect(rq).toHaveAttribute('aria-current', 'page')
    expect(po).not.toHaveAttribute('aria-current')
  })

  it('changes the section when a tab is pressed', () => {
    const { onChange } = show()
    fireEvent.click(screen.getByRole('button', { name: /Requisitions/ }))
    expect(onChange).toHaveBeenCalledWith('requisitions')
  })

  it('keeps Manufacturing Requests and Store Out out of the tab row, under a More menu', () => {
    show()
    expect(screen.queryByRole('button', { name: /Manufacturing Requests/ })).not.toBeInTheDocument()
    expect(more()).toHaveTextContent('More')
    expect(more()).toHaveAttribute('aria-haspopup', 'menu')
    fireEvent.click(more())
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Manufacturing Requests',
      'Store Out (3)',
    ])
  })

  it('opens the chosen section from the menu', () => {
    const { onChange } = show()
    fireEvent.click(more())
    fireEvent.click(screen.getByRole('menuitem', { name: 'Store Out (3)' }))
    expect(onChange).toHaveBeenCalledWith('store_out')
  })

  it('names the open section on the More tab, with its total, while one of them is open', () => {
    show('store_out')
    expect(more()).toHaveTextContent('Store Out (3)')
    expect(screen.getByRole('button', { name: /Purchase Orders/ })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('shows plain More while a tab is open', () => {
    show('requisitions')
    expect(more()).toHaveTextContent(/^More/)
    expect(more()).toHaveStyle({ fontWeight: '400' })
  })

  it('marks the More tab as the current one while one of its sections is open', () => {
    show('manufacturing')
    expect(more()).toHaveStyle({ fontWeight: '600' })
  })

  it('draws no More tab when there is nothing to fold', () => {
    show('purchase_orders', items.slice(0, 2))
    expect(screen.queryByRole('button', { name: 'More sections' })).not.toBeInTheDocument()
  })

  it('leaves the Requisitions tab out when the caller may not see it', () => {
    show('purchase_orders', [items[0], items[2], items[3]])
    expect(screen.queryByRole('button', { name: /^Requisitions/ })).not.toBeInTheDocument()
    expect(more()).toBeInTheDocument()
  })

  it('is named for the tab it belongs to, Procurement unless told otherwise', () => {
    show()
    expect(screen.getByRole('navigation', { name: 'Procurement' })).toBeInTheDocument()
    cleanup()
    render(
      <ThemeProvider>
        <ProjectSectionTabs
          items={items}
          primaryKeys={['purchase_orders', 'requisitions', 'manufacturing', 'store_out']}
          active="purchase_orders"
          onChange={vi.fn()}
          ariaLabel="Execution"
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole('navigation', { name: 'Execution' })).toBeInTheDocument()
  })

  it('makes every section a tab, and draws no More, when every key is primary', () => {
    render(
      <ThemeProvider>
        <ProjectSectionTabs
          items={items}
          primaryKeys={['purchase_orders', 'requisitions', 'manufacturing', 'store_out']}
          active="store_out"
          onChange={vi.fn()}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole('button', { name: /Store Out/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('button', { name: /Manufacturing Requests/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More sections' })).not.toBeInTheDocument()
  })

  it('reads in Arabic with no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = show()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      expect(screen.getByRole('button', { name: 'أقسام أخرى' })).toHaveTextContent('المزيد')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
