// The page's sidebar arrangement rules (playbook #183): what is drawn from the permitted pages and a person's preferences, which view they are in,
// and what each click changes. A preference is never an access rule: nothing here can add a page the permissions did not already allow.
import { describe, it, expect } from 'vitest'
import {
  NO_SIDEBAR_PREFS,
  arrangeSidebar,
  effectiveView,
  leavesOf,
  moveSectionChange,
  orderSections,
  sectionHiddenKey,
  toggleHiddenChange,
  togglePinChange,
  type SidebarPrefs,
  type VisibleSection,
} from '../sidebarPrefs'

const item = (label: string, path: string) => ({ label, path, icon: label })
const section = (
  name: string,
  items: { label: string; path: string; children?: { label: string; path: string }[] }[],
): VisibleSection => ({
  name,
  items: items.map((i) => ({ item: item(i.label, i.path), children: i.children ?? [] })),
})

// Overview: Dashboard.  Finance: a group with two pages, one top-level page.  People: one page.
const SECTIONS: VisibleSection[] = [
  section('Overview', [{ label: 'Dashboard', path: '/dashboard' }]),
  section('Finance', [
    {
      label: 'Receivables',
      path: '/finance/receivables',
      children: [
        { label: 'Accounts Receivable', path: '/finance/ar' },
        { label: 'Retention', path: '/finance/retention' },
      ],
    },
    { label: 'Journals', path: '/finance/journals' },
  ]),
  section('People', [{ label: 'Employees', path: '/hr/employees' }]),
]
const prefs = (over: Partial<SidebarPrefs> = {}): SidebarPrefs => ({ ...NO_SIDEBAR_PREFS, ...over })
const names = (a: ReturnType<typeof arrangeSidebar>) => a.sections.map((s) => s.name)
const labels = (a: ReturnType<typeof arrangeSidebar>) =>
  a.sections.flatMap((s) => s.items.map((i) => i.item.label))

describe('with nothing arranged', () => {
  it("draws every permitted page in the sidebar's own order, and nothing is pinned", () => {
    const a = arrangeSidebar(SECTIONS, prefs(), false)
    expect(names(a)).toEqual(['Overview', 'Finance', 'People'])
    expect(labels(a)).toEqual(['Dashboard', 'Receivables', 'Journals', 'Employees'])
    expect(a.pinned).toEqual([])
  })
})

describe('the Pinned block', () => {
  it("lists the pinned pages in the order they were pinned, a group page with its group's icon and name", () => {
    const a = arrangeSidebar(SECTIONS, prefs({ pinned: ['/hr/employees', '/finance/ar'] }), false)
    expect(a.pinned.map((p) => p.key)).toEqual(['/hr/employees', '/finance/ar'])
    expect(a.pinned[1]).toMatchObject({
      label: 'Accounts Receivable',
      icon: 'Receivables',
      parentLabel: 'Receivables',
    })
    expect(a.pinned[0]).toMatchObject({ label: 'Employees', parentLabel: null })
  })

  it('never shows a page the permissions did not allow: an unknown or no-longer-permitted path is dropped, silently', () => {
    const noFinance = SECTIONS.filter((s) => s.name !== 'Finance')
    const a = arrangeSidebar(
      noFinance,
      prefs({ pinned: ['/finance/ar', '/hr/employees', '/nowhere'] }),
      false,
    )
    expect(a.pinned.map((p) => p.key)).toEqual(['/hr/employees'])
  })

  it('does not pin a group itself (only its pages), and a group page is a pin of its own', () => {
    expect(
      arrangeSidebar(SECTIONS, prefs({ pinned: ['/finance/receivables'] }), false).pinned,
    ).toEqual([])
    expect(leavesOf(SECTIONS[1].items[0]).map((l) => l.key)).toEqual([
      '/finance/ar',
      '/finance/retention',
    ])
    expect(leavesOf(SECTIONS[1].items[1]).map((l) => l.key)).toEqual(['/finance/journals'])
  })

  it('lists a page once however often it is pinned', () => {
    expect(
      arrangeSidebar(SECTIONS, prefs({ pinned: ['/dashboard', '/dashboard'] }), false).pinned,
    ).toHaveLength(1)
  })

  it('keeps a pinned page that is also hidden: pinning is the clearer wish', () => {
    const a = arrangeSidebar(
      SECTIONS,
      prefs({ pinned: ['/hr/employees'], hidden: ['/hr/employees'] }),
      false,
    )
    expect(a.pinned).toHaveLength(1)
    expect(labels(a)).not.toContain('Employees')
  })
})

describe('hiding', () => {
  it('leaves out a hidden page, a hidden group and a hidden section', () => {
    expect(
      labels(arrangeSidebar(SECTIONS, prefs({ hidden: ['/finance/journals'] }), false)),
    ).toEqual(['Dashboard', 'Receivables', 'Employees'])
    expect(
      labels(arrangeSidebar(SECTIONS, prefs({ hidden: ['/finance/receivables'] }), false)),
    ).toEqual(['Dashboard', 'Journals', 'Employees'])
    expect(
      names(arrangeSidebar(SECTIONS, prefs({ hidden: [sectionHiddenKey('Finance')] }), false)),
    ).toEqual(['Overview', 'People'])
  })

  it('leaves a group with one page hidden holding the other, and drops a group whose pages are all hidden', () => {
    const one = arrangeSidebar(SECTIONS, prefs({ hidden: ['/finance/retention'] }), false)
    expect(one.sections[1].items[0].children.map((c) => c.child.path)).toEqual(['/finance/ar'])
    const all = arrangeSidebar(
      SECTIONS,
      prefs({ hidden: ['/finance/ar', '/finance/retention'] }),
      false,
    )
    expect(labels(all)).toEqual(['Dashboard', 'Journals', 'Employees'])
  })

  it('drops a section left with nothing to show', () => {
    expect(names(arrangeSidebar(SECTIONS, prefs({ hidden: ['/hr/employees'] }), false))).toEqual([
      'Overview',
      'Finance',
    ])
  })

  it('keeps everything while arranging, flagging what is hidden and why (itself, or its group or section)', () => {
    const a = arrangeSidebar(
      SECTIONS,
      prefs({ hidden: ['/finance/receivables', sectionHiddenKey('People')] }),
      true,
    )
    expect(names(a)).toEqual(['Overview', 'Finance', 'People'])
    const group = a.sections[1].items[0]
    expect(group).toMatchObject({ hidden: true, hiddenSelf: true })
    expect(group.children.every((c) => c.hidden && !c.hiddenSelf)).toBe(true)
    expect(a.sections[2]).toMatchObject({ hidden: true, hiddenSelf: true })
    expect(a.sections[0]).toMatchObject({ hidden: false, hiddenSelf: false })
  })
})

describe('section order', () => {
  it('puts the ordered sections first, in that order, and the rest as listed', () => {
    expect(
      names(arrangeSidebar(SECTIONS, prefs({ sectionOrder: ['People', 'Finance'] }), false)),
    ).toEqual(['People', 'Finance', 'Overview'])
  })
  it('ignores a section that does not exist (or is not permitted) and a repeat', () => {
    expect(
      orderSections([{ name: 'A' }, { name: 'B' }], ['Z', 'B', 'B']).map((s) => s.name),
    ).toEqual(['B', 'A'])
  })
})

describe('the view', () => {
  it('is "all" when nothing is pinned, whatever was chosen: there is nothing to show alone', () => {
    expect(effectiveView(prefs({ view: 'pinned' }), 0, true)).toBe('all')
  })
  it('starts an administrator who has pinned pages on "pinned", and anyone else on "all"', () => {
    expect(effectiveView(prefs(), 3, true)).toBe('pinned')
    expect(effectiveView(prefs(), 3, false)).toBe('all')
  })
  it('follows an explicit choice for anyone', () => {
    expect(effectiveView(prefs({ view: 'all' }), 3, true)).toBe('all')
    expect(effectiveView(prefs({ view: 'pinned' }), 3, false)).toBe('pinned')
  })
})

describe('what a click changes', () => {
  it('pins a page at the end, unpins it, and brings a hidden page back when it is pinned', () => {
    expect(togglePinChange(prefs({ pinned: ['/a'] }), '/b')).toEqual({ pinned: ['/a', '/b'] })
    expect(togglePinChange(prefs({ pinned: ['/a', '/b'] }), '/a')).toEqual({ pinned: ['/b'] })
    expect(togglePinChange(prefs({ pinned: [], hidden: ['/b', '/c'] }), '/b')).toEqual({
      pinned: ['/b'],
      hidden: ['/c'],
    })
  })
  it('hides and shows a page or a section, leaving the pins alone', () => {
    expect(toggleHiddenChange(prefs({ hidden: [] }), '/x')).toEqual({ hidden: ['/x'] })
    expect(toggleHiddenChange(prefs({ hidden: ['/x', '/y'] }), '/x')).toEqual({ hidden: ['/y'] })
    expect(toggleHiddenChange(prefs(), sectionHiddenKey('Finance'))).toEqual({
      hidden: ['section:Finance'],
    })
  })
  it('moves a section one place, and not past either end', () => {
    expect(moveSectionChange(['A', 'B', 'C'], 'B', -1)).toEqual({ sectionOrder: ['B', 'A', 'C'] })
    expect(moveSectionChange(['A', 'B', 'C'], 'B', 1)).toEqual({ sectionOrder: ['A', 'C', 'B'] })
    expect(moveSectionChange(['A', 'B', 'C'], 'A', -1)).toBeNull()
    expect(moveSectionChange(['A', 'B', 'C'], 'C', 1)).toBeNull()
    expect(moveSectionChange(['A', 'B', 'C'], 'Z', 1)).toBeNull()
  })
})
