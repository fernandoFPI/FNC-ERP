// Sidebar arrangement, the page's side (playbook #183): turns the sidebar's fixed list, the pages a person may see and their saved preferences
// into what is drawn, and works out the change a click makes. Pure functions, so the rules are tested without a screen.
//
// A preference is never an access rule. `arrangeSidebar` is handed only the pages the person's permissions ALREADY show; it can reorder and hide
// them and put some in a Pinned block, but it can never add one. A pinned path that is not among them (a page the person lost the permission for,
// one that was renamed, one that only exists in another company) is dropped silently, so a saved arrangement never shows a dead link.
import type { ReactNode } from 'react'

// The sidebar's own shapes (kept structural so this file does not depend on the component that draws them).
export interface PrefChild {
  label: string
  path: string
  badge?: number | 'overdue' | 'ap_pending' | undefined
}
export interface PrefItem {
  label: string
  icon: ReactNode
  path: string
  badge?: number | 'overdue' | 'queue' | 'ap_pending' | undefined
}

export interface SidebarPrefs {
  pinned: string[]
  hidden: string[]
  sectionOrder: string[]
  view: 'pinned' | 'all' | null
}
export const NO_SIDEBAR_PREFS: SidebarPrefs = {
  pinned: [],
  hidden: [],
  sectionOrder: [],
  view: null,
}

export const sectionHiddenKey = (name: string): string => `section:${name}`

// What the sidebar hands in: each section, its items, and for each item the children the person's permissions allow.
export interface VisibleItem<I extends PrefItem = PrefItem, C extends PrefChild = PrefChild> {
  item: I
  children: C[]
}
export interface VisibleSection<I extends PrefItem = PrefItem, C extends PrefChild = PrefChild> {
  name: string
  items: VisibleItem<I, C>[]
}

export interface ArrangedChild<C extends PrefChild = PrefChild> {
  child: C
  // hidden by itself, by its group or by its section (only ever true while the person is arranging; otherwise the row is not there at all)
  hidden: boolean
  // the person hid THIS page (what the eye button toggles)
  hiddenSelf: boolean
}
export interface ArrangedItem<I extends PrefItem = PrefItem, C extends PrefChild = PrefChild> {
  item: I
  children: ArrangedChild<C>[]
  hidden: boolean
  hiddenSelf: boolean
}
export interface ArrangedSection<I extends PrefItem = PrefItem, C extends PrefChild = PrefChild> {
  name: string
  items: ArrangedItem<I, C>[]
  hidden: boolean
  hiddenSelf: boolean
}
// A page in the Pinned block: a top-level page, or one page of a group (drawn with the group's icon).
export interface PinnedLeaf<I extends PrefItem = PrefItem, C extends PrefChild = PrefChild> {
  key: string
  label: string
  icon: ReactNode
  item: I
  child: C | null
  // the group a page belongs to, shown beside it so two "Overview" pages can be told apart
  parentLabel: string | null
}

// A page the person can pin: a top-level page with no visible children, or one visible child. A group itself is not pinnable.
export function leavesOf<I extends PrefItem, C extends PrefChild>(
  entry: VisibleItem<I, C>,
): { key: string; child: C | null }[] {
  return entry.children.length > 0
    ? entry.children.map((c) => ({ key: c.path, child: c }))
    : [{ key: entry.item.path, child: null }]
}

// The sections in the person's order: the ones they ordered first, in that order, then the rest as the sidebar lists them.
export function orderSections<T extends { name: string }>(
  sections: readonly T[],
  sectionOrder: readonly string[],
): T[] {
  const byName = new Map(sections.map((s) => [s.name, s]))
  const out: T[] = []
  for (const n of sectionOrder) {
    const s = byName.get(n)
    if (s && !out.includes(s)) out.push(s)
  }
  for (const s of sections) if (!out.includes(s)) out.push(s)
  return out
}

export function arrangeSidebar<I extends PrefItem, C extends PrefChild>(
  sections: readonly VisibleSection<I, C>[],
  prefs: SidebarPrefs,
  editing: boolean,
): { sections: ArrangedSection<I, C>[]; pinned: PinnedLeaf<I, C>[] } {
  const hidden = new Set(prefs.hidden)

  // the Pinned block: only pages that are among the visible ones, in the order pinned
  const leafByKey = new Map<string, PinnedLeaf<I, C>>()
  for (const s of sections) {
    for (const entry of s.items) {
      for (const leaf of leavesOf(entry)) {
        leafByKey.set(leaf.key, {
          key: leaf.key,
          label: leaf.child ? leaf.child.label : entry.item.label,
          icon: entry.item.icon,
          item: entry.item,
          child: leaf.child,
          parentLabel: leaf.child ? entry.item.label : null,
        })
      }
    }
  }
  const pinned: PinnedLeaf<I, C>[] = []
  for (const key of prefs.pinned) {
    const leaf = leafByKey.get(key)
    if (leaf && !pinned.includes(leaf)) pinned.push(leaf)
  }

  const arranged: ArrangedSection<I, C>[] = orderSections(sections, prefs.sectionOrder).map((s) => {
    const sectionSelf = hidden.has(sectionHiddenKey(s.name))
    const items: ArrangedItem<I, C>[] = s.items.map((entry) => {
      const itemSelf = hidden.has(entry.item.path)
      const children: ArrangedChild<C>[] = entry.children.map((c) => {
        const self = hidden.has(c.path)
        return { child: c, hiddenSelf: self, hidden: self || itemSelf || sectionSelf }
      })
      // a group whose every page is hidden is gone, even though the group itself was not hidden
      const allChildrenHidden = children.length > 0 && children.every((c) => c.hidden)
      return {
        item: entry.item,
        children,
        hiddenSelf: itemSelf,
        hidden: itemSelf || sectionSelf || allChildrenHidden,
      }
    })
    return {
      name: s.name,
      items,
      hiddenSelf: sectionSelf,
      hidden: sectionSelf || (items.length > 0 && items.every((i) => i.hidden)),
    }
  })

  if (editing) return { sections: arranged, pinned }

  // normal use: what is hidden is not drawn, and a section left with nothing is not drawn either
  const shown = arranged
    .map((s) => ({
      ...s,
      items: s.items
        .filter((i) => !i.hidden)
        .map((i) => ({ ...i, children: i.children.filter((c) => !c.hidden) })),
    }))
    .filter((s) => s.items.length > 0)
  return { sections: shown, pinned }
}

// "pinned" shows only the Pinned block (and a way to the full list), "all" shows the sections too. With nothing pinned there is nothing to show
// alone, so the view is always "all"; with no choice made yet, an administrator who has pinned pages starts on "pinned".
export function effectiveView(
  prefs: SidebarPrefs,
  pinnedCount: number,
  isSystemLevel: boolean,
): 'pinned' | 'all' {
  if (pinnedCount === 0) return 'all'
  return prefs.view ?? (isSystemLevel ? 'pinned' : 'all')
}

// ── what a click changes: each returns only the fields it changes (the server leaves the others alone) ──

export function togglePinChange(
  prefs: SidebarPrefs,
  key: string,
): { pinned: string[]; hidden?: string[] } {
  if (prefs.pinned.includes(key)) return { pinned: prefs.pinned.filter((k) => k !== key) }
  // pinning a page the person had hidden is a clear wish to see it: it comes back
  return prefs.hidden.includes(key)
    ? { pinned: [...prefs.pinned, key], hidden: prefs.hidden.filter((k) => k !== key) }
    : { pinned: [...prefs.pinned, key] }
}

export function toggleHiddenChange(prefs: SidebarPrefs, key: string): { hidden: string[] } {
  return {
    hidden: prefs.hidden.includes(key)
      ? prefs.hidden.filter((k) => k !== key)
      : [...prefs.hidden, key],
  }
}

// The section order after moving one section a place: `current` is the order as drawn now (every section, hidden ones included).
export function moveSectionChange(
  current: readonly string[],
  name: string,
  direction: -1 | 1,
): { sectionOrder: string[] } | null {
  const i = current.indexOf(name)
  const j = i + direction
  if (i < 0 || j < 0 || j >= current.length) return null
  const next = [...current]
  next[i] = current[j]
  next[j] = name
  return { sectionOrder: next }
}
