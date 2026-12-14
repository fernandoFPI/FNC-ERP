// A person arranges their own sidebar (playbook #183): a Pinned block at the top, hidden pages and sections, their own section order, and a
// Pinned / All pages view (an administrator who has pinned pages starts on Pinned). A preference only: it reorders and hides what the permission
// checks already show and never adds a page. Renders the real sidebar with a stand-in for the preferences hook that keeps its own state, so a
// click really changes what is drawn and the tests can read what each click saved.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { useAuthStore } from '../../../store/authStore'
import { useApprovalStore } from '../../../store/approvalStore'
import { Sidebar } from '../Sidebar'

interface Prefs {
  pinned: string[]
  hidden: string[]
  sectionOrder: string[]
  view: 'pinned' | 'all' | null
}
const NONE: Prefs = { pinned: [], hidden: [], sectionOrder: [], view: null }
const fake = vi.hoisted(() => ({ initial: null as unknown, saved: [] as unknown[], resets: 0 }))

vi.mock('../../../hooks/useMyQueueCount', () => ({ useMyQueueCount: () => 0 }))
vi.mock('../../../lib/axios', () => ({
  api: { get: vi.fn().mockRejectedValue(new Error('offline')), post: vi.fn() },
}))
vi.mock('../../../hooks/useSidebarPrefs', async () => {
  const React = await import('react')
  return {
    useSidebarPrefs: () => {
      const [prefs, setPrefs] = React.useState(fake.initial as Prefs)
      return {
        prefs,
        save: (change: Partial<Prefs>) => {
          fake.saved.push(change)
          setPrefs((p) => ({ ...p, ...change }))
        },
        reset: () => {
          fake.resets += 1
          setPrefs({ pinned: [], hidden: [], sectionOrder: [], view: null })
        },
      }
    },
  }
})

const setUser = (role: string, permissions: Record<string, string> = {}) => {
  useAuthStore.setState({
    user: {
      id: 'u1',
      email: 'user@fnc.com',
      role,
      mfaEnabled: false,
      system_admin: role === 'system_admin',
      permissions,
    } as never,
    isAuthenticated: true,
    accessToken: 'tok',
    refreshToken: 'ref',
  })
}

let confirmSpy: { mockReturnValue: (v: boolean) => unknown; mockRestore: () => void }
beforeEach(() => {
  localStorage.clear()
  fake.initial = NONE
  fake.saved = []
  fake.resets = 0
  useApprovalStore.setState({ overdueMaintenanceCount: 0 })
  setUser('company_admin')
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(async () => {
  confirmSpy.mockRestore()
  await i18n.changeLanguage('en')
})

function show(
  prefs: Partial<Prefs> = {},
  props: Partial<React.ComponentProps<typeof Sidebar>> = {},
  path = '/dashboard',
) {
  fake.initial = { ...NONE, ...prefs }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <Sidebar {...props} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const nav = () => screen.getByRole('navigation', { name: 'Main navigation' })
const groupNamed = (name: string) => within(nav()).queryByRole('group', { name })
const pinnedBlock = () => {
  const g = groupNamed('Pinned')
  if (!g) throw new Error('no Pinned block')
  return within(g)
}
const link = (name: string) => within(nav()).queryByRole('link', { name })
// the Customize button is in the sidebar's header, beside the collapse arrow
const parentOf = (el: HTMLElement): HTMLElement => {
  const p = el.parentElement
  if (!p) throw new Error('no parent')
  return p
}
const customizeButton = () => screen.getByRole('button', { name: 'Customize sidebar' })
const bar = () => screen.getByRole('toolbar', { name: i18n.t('shell.customize.toolbar') })
const sectionNames = () =>
  within(nav())
    .getAllByRole('group')
    .map((g) => g.getAttribute('aria-label'))
    .filter((n) => n !== 'Pinned' && n !== 'Sidebar view')

describe('the default sidebar', () => {
  it('is unchanged when nothing is arranged: every section, no Pinned block, no bar, and a Customize button in the header', () => {
    show()
    expect(sectionNames()).toEqual([
      'Overview',
      'Finance',
      'Procurement',
      'Inventory',
      'Operations',
      'People',
      'Group',
    ])
    expect(groupNamed('Pinned')).toBeNull()
    // no bar of its own (it used to hold a lone icon): Customize sits in the header with the collapse arrow
    expect(screen.queryByRole('toolbar')).toBeNull()
    const header = parentOf(customizeButton())
    expect(within(header).getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument()
  })

  it('shows the Customize button in the phone drawer header, beside Close', () => {
    show({}, { mobile: true, expanded: true })
    const header = parentOf(customizeButton())
    expect(within(header).getByRole('button', { name: 'Close sidebar' })).toBeInTheDocument()
  })

  it('has no Customize button in the icon rail', () => {
    show({}, { rail: true })
    expect(screen.queryByRole('button', { name: 'Customize sidebar' })).toBeNull()
  })

  it('hides the Customize button while arranging: the bar has Done instead', () => {
    show()
    fireEvent.click(customizeButton())
    expect(screen.queryByRole('button', { name: 'Customize sidebar' })).toBeNull()
    expect(within(bar()).getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })
})

describe('the Pinned block', () => {
  it('shows the pinned pages first, in the order pinned, with a page of a group as a row of its own', () => {
    show({ pinned: ['/procurement/purchase-orders', '/finance/ar'], view: 'all' })
    const pinned = pinnedBlock()
    expect(pinned.getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Purchase Orders',
      'Accounts Receivable',
    ])
    // and the Pinned block comes before every section
    const groups = within(nav()).getAllByRole('group')
    expect(groups.findIndex((g) => g.getAttribute('aria-label') === 'Pinned')).toBeLessThan(
      groups.findIndex((g) => g.getAttribute('aria-label') === 'Finance'),
    )
  })

  it('opens the page it names', () => {
    show({ pinned: ['/procurement/purchase-orders'], view: 'all' })
    expect(pinnedBlock().getByRole('link', { name: 'Purchase Orders' })).toHaveAttribute(
      'href',
      '/procurement/purchase-orders',
    )
  })

  it('never shows a page the person has no permission for, even if it is pinned', () => {
    setUser('user', { 'procurement.po.view': 'view' })
    show({ pinned: ['/finance/ar', '/procurement/purchase-orders'], view: 'all' })
    const pinned = pinnedBlock()
    expect(pinned.getAllByRole('link').map((l) => l.textContent)).toEqual(['Purchase Orders'])
    expect(link('Accounts Receivable')).toBeNull()
    expect(groupNamed('Finance')).toBeNull()
  })

  it('drops a pinned path that is not a page of the sidebar, with no dead row', () => {
    show({ pinned: ['/gone/page', '/procurement/purchase-orders'], view: 'all' })
    expect(pinnedBlock().getAllByRole('link')).toHaveLength(1)
  })

  it('marks the pinned row of the page you are on', () => {
    show(
      { pinned: ['/procurement/purchase-orders'], view: 'all' },
      {},
      '/procurement/purchase-orders',
    )
    expect(pinnedBlock().getByRole('link', { name: 'Purchase Orders' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('the view', () => {
  it('starts an administrator who has pinned pages on Pinned: the pinned block and no sections, with an All pages button', () => {
    show({ pinned: ['/procurement/purchase-orders'] })
    expect(groupNamed('Pinned')).not.toBeNull()
    expect(groupNamed('Finance')).toBeNull()
    expect(within(bar()).getByRole('button', { name: 'Pinned' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(bar()).getByRole('button', { name: 'All pages' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('starts someone who is not an administrator on All pages: the Pinned block on top and the sections below', () => {
    setUser('user', { 'procurement.po.view': 'view', 'finance.ar.view': 'view' })
    show({ pinned: ['/procurement/purchase-orders'] })
    expect(groupNamed('Pinned')).not.toBeNull()
    expect(groupNamed('Finance')).not.toBeNull()
    expect(within(bar()).getByRole('button', { name: 'All pages' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('switches with the buttons, and saves the choice', () => {
    show({ pinned: ['/procurement/purchase-orders'] })
    fireEvent.click(within(bar()).getByRole('button', { name: 'All pages' }))
    expect(fake.saved).toEqual([{ view: 'all' }])
    expect(groupNamed('Finance')).not.toBeNull()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Pinned' }))
    expect(fake.saved).toEqual([{ view: 'all' }, { view: 'pinned' }])
    expect(groupNamed('Finance')).toBeNull()
  })

  it('follows what was saved, for an administrator too', () => {
    show({ pinned: ['/procurement/purchase-orders'], view: 'all' })
    expect(groupNamed('Finance')).not.toBeNull()
  })

  it('has nothing to switch between while nothing is pinned, and shows all pages', () => {
    show({ view: 'pinned' })
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(screen.queryByRole('button', { name: 'All pages' })).toBeNull()
    expect(groupNamed('Finance')).not.toBeNull()
  })
})

describe('hidden pages and the order of sections', () => {
  it('does not draw a hidden page, a hidden group or a hidden section', () => {
    show({ hidden: ['/procurement/vendors', 'section:Inventory'] })
    expect(link('Vendors')).toBeNull()
    expect(link('Requisitions')).not.toBeNull()
    expect(groupNamed('Inventory')).toBeNull()
  })

  it('draws the sections in the order the person chose, the rest after them', () => {
    show({ sectionOrder: ['People', 'Finance'] })
    expect(sectionNames().slice(0, 3)).toEqual(['People', 'Finance', 'Overview'])
  })

  it("leaves a hidden page reachable through Ctrl K: the search reads the sidebar's own list, not the arrangement", async () => {
    const source = (await import('node:fs')).readFileSync(
      (await import('node:path')).resolve(__dirname, '../../search/SearchPalette.tsx'),
      'utf8',
    )
    expect(source).toContain('NAV_SECTIONS')
    expect(source).not.toMatch(/useSidebarPrefs|sidebarPrefs/)
  })
})

describe('arranging', () => {
  it('opens with Customize, shows what to do with Reset and Done, and closes with Done', () => {
    show()
    fireEvent.click(customizeButton())
    expect(bar()).toHaveTextContent('Pin the pages you use most')
    expect(within(bar()).getByRole('button', { name: 'Reset' })).toBeInTheDocument()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Done' }))
    expect(customizeButton()).toBeInTheDocument()
  })

  it('pins a page with its star and unpins it, saving each change', () => {
    show()
    fireEvent.click(customizeButton())
    const stars = () => screen.getAllByRole('button', { name: 'Pin Purchase Orders' })
    expect(stars()).toHaveLength(1)
    expect(stars()[0]).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(stars()[0])
    expect(fake.saved).toEqual([{ pinned: ['/procurement/purchase-orders'] }])
    // the page now has a row in the Pinned block and its normal row, and both stars say it is pinned
    expect(stars()).toHaveLength(2)
    expect(stars().every((s) => s.getAttribute('aria-pressed') === 'true')).toBe(true)
    expect(pinnedBlock().getByRole('link', { name: 'Purchase Orders' })).toBeInTheDocument()
    fireEvent.click(stars()[0])
    expect(fake.saved.at(-1)).toEqual({ pinned: [] })
    expect(stars()).toHaveLength(1)
  })

  it('shows every page while arranging, even on the Pinned view, so there is something to pin from', () => {
    show({ pinned: ['/procurement/purchase-orders'] })
    expect(groupNamed('Finance')).toBeNull()
    fireEvent.click(customizeButton())
    expect(groupNamed('Finance')).not.toBeNull()
  })

  it('opens every group so its pages can be pinned', () => {
    show()
    fireEvent.click(customizeButton())
    expect(link('Accounts Receivable')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Pin Accounts Receivable' })).toBeInTheDocument()
  })

  it('hides a page with its eye, dims it while arranging, and brings it back', () => {
    show()
    fireEvent.click(customizeButton())
    fireEvent.click(screen.getByRole('button', { name: 'Hide Vendors' }))
    expect(fake.saved).toEqual([{ hidden: ['/procurement/vendors'] }])
    expect(link('Vendors')).not.toBeNull() // still listed while arranging, so it can be shown again
    expect(screen.getByRole('button', { name: 'Show Vendors' })).toBeInTheDocument()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Done' }))
    expect(link('Vendors')).toBeNull()
    fireEvent.click(customizeButton())
    fireEvent.click(screen.getByRole('button', { name: 'Show Vendors' }))
    expect(fake.saved.at(-1)).toEqual({ hidden: [] })
  })

  it('hides a whole section, and moves a section up or down, not past either end', () => {
    show()
    fireEvent.click(customizeButton())
    fireEvent.click(screen.getByRole('button', { name: 'Hide the Inventory section' }))
    expect(fake.saved).toEqual([{ hidden: ['section:Inventory'] }])
    expect(screen.getByRole('button', { name: 'Move Overview up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Group down' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Move People up' }))
    expect(fake.saved.at(-1)).toEqual({
      sectionOrder: [
        'Overview',
        'Finance',
        'Procurement',
        'Inventory',
        'People',
        'Operations',
        'Group',
      ],
    })
    expect(sectionNames().indexOf('People')).toBeLessThan(sectionNames().indexOf('Operations'))
  })

  it('pinning a hidden page brings it back at the same time', () => {
    show({ hidden: ['/procurement/vendors'] })
    fireEvent.click(customizeButton())
    fireEvent.click(screen.getByRole('button', { name: 'Pin Vendors' }))
    expect(fake.saved).toEqual([{ pinned: ['/procurement/vendors'], hidden: [] }])
  })

  it('resets only after the person confirms, and clears the arrangement', () => {
    show({ pinned: ['/procurement/purchase-orders'], hidden: ['/procurement/vendors'] })
    fireEvent.click(customizeButton())
    confirmSpy.mockReturnValue(false)
    fireEvent.click(within(bar()).getByRole('button', { name: 'Reset' }))
    expect(fake.resets).toBe(0)
    confirmSpy.mockReturnValue(true)
    fireEvent.click(within(bar()).getByRole('button', { name: 'Reset' }))
    expect(fake.resets).toBe(1)
    // while arranging the Pinned block stays, empty, with its hint
    expect(pinnedBlock().queryAllByRole('link')).toHaveLength(0)
    expect(screen.getByText('Pin a page with its star to keep it here.')).toBeInTheDocument()
  })

  it('names every control for the page it acts on, so a screen reader hears which one', () => {
    show()
    fireEvent.click(customizeButton())
    for (const name of [
      'Pin Requisitions',
      'Hide Requisitions',
      'Move Finance up',
      'Hide the Finance section',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
  })
})

describe('the icon rail and the phone drawer', () => {
  it('shows the pinned pages as icons in the rail and offers no arranging there', () => {
    show({ pinned: ['/procurement/purchase-orders'], view: 'all' }, { rail: true })
    expect(screen.queryByRole('toolbar')).toBeNull()
    expect(pinnedBlock().getByRole('link', { name: 'Purchase Orders' })).toBeInTheDocument()
  })

  it('stops arranging when the sidebar is collapsed to the icon rail, instead of drawing the buttons in the narrow strip', () => {
    show({ pinned: ['/procurement/purchase-orders'], view: 'all' })
    fireEvent.click(customizeButton())
    expect(screen.getAllByRole('button', { name: 'Pin Purchase Orders' }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryAllByRole('button', { name: 'Pin Purchase Orders' })).toHaveLength(0)
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('arranges in the phone drawer too, with the same controls', () => {
    show({}, { mobile: true, expanded: true })
    fireEvent.click(customizeButton())
    expect(screen.getByRole('button', { name: 'Pin Purchase Orders' })).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('draws the bar and the controls in Arabic with no raw key', async () => {
    await i18n.changeLanguage('ar')
    const { container } = show({ pinned: ['/procurement/purchase-orders'], view: 'all' })
    expect(i18n.t('shell.customize.toolbar')).not.toBe('Sidebar options')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('shell.customize.customize') }))
    expect(container.textContent).not.toMatch(/shell\.customize/)
    expect(screen.getAllByRole('button', { name: /^تثبيت / }).length).toBeGreaterThan(5)
  })
})

describe('permissions stay the only gate', () => {
  it('adds no page for a user with no permission: an empty arrangement and a full pin list still show only what is allowed', () => {
    setUser('user', {})
    show({
      pinned: ['/finance/ar', '/procurement/purchase-orders', '/inventory/products'],
      view: 'all',
    })
    expect(groupNamed('Pinned')).toBeNull()
    expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain(
      '/finance/ar',
    )
  })
})
