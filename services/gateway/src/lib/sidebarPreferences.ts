// Sidebar preferences rules (playbook #183, migration 357): what the gateway accepts for a person's own sidebar arrangement. A preference, never an
// access rule: it can only reorder and hide pages the person's permissions already show, so nothing here consults a permission. The shape and size
// are the whole check; the page paths are not matched against the sidebar's list (that lives in the web app, which ignores a path it does not know).

export const SIDEBAR_VIEWS = ['pinned', 'all'] as const
export type SidebarView = (typeof SIDEBAR_VIEWS)[number]

// More than a person has pages: a guard against a runaway client, not a business limit.
export const MAX_SIDEBAR_ENTRIES = 200
const MAX_ENTRY_LENGTH = 200

// A page path: starts with a slash and holds only the characters a route uses.
const PAGE_PATH = /^\/[A-Za-z0-9_\-/.:]*$/
// A section name as the sidebar spells it ("Finance", "People"), kept to plain characters.
const SECTION_NAME = /^[A-Za-z0-9][A-Za-z0-9 &_-]{0,59}$/
const HIDDEN_SECTION_PREFIX = 'section:'

export interface SidebarPreferences {
  pinned: string[]
  hidden: string[]
  sectionOrder: string[]
  view: SidebarView | null
}

export const DEFAULT_SIDEBAR_PREFERENCES: SidebarPreferences = { pinned: [], hidden: [], sectionOrder: [], view: null }

// What a save changes. A field that is LEFT OUT is undefined and stays as it is; one that is sent, even empty, replaces it (the same rule as the
// daily site report, playbook #182): a client that only toggles one pin can never wipe the rest of the arrangement.
export interface SidebarPreferencesChange {
  pinned?: string[] | undefined
  hidden?: string[] | undefined
  sectionOrder?: string[] | undefined
  // null clears it back to the role's default
  view?: SidebarView | null | undefined
}

type Raw = Record<string, unknown>
const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)

function list(v: unknown, label: string, valid: (s: string) => boolean, what: string): string[] {
  if (!Array.isArray(v)) throw new Error(`${label} must be a list`)
  if (v.length > MAX_SIDEBAR_ENTRIES) throw new Error(`${label} has ${v.length} entries, the limit is ${MAX_SIDEBAR_ENTRIES}`)
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of v) {
    if (typeof raw !== 'string') throw new Error(`${label} must hold text`)
    const s = raw.trim()
    if (s.length === 0 || s.length > MAX_ENTRY_LENGTH || !valid(s)) throw new Error(`${label}: "${s.slice(0, 40)}" is not ${what}`)
    // the same entry twice means once, in the place it first appeared
    if (!seen.has(s)) {
      seen.add(s)
      out.push(s)
    }
  }
  return out
}

const isHiddenEntry = (s: string): boolean =>
  s.startsWith(HIDDEN_SECTION_PREFIX) ? SECTION_NAME.test(s.slice(HIDDEN_SECTION_PREFIX.length)) : PAGE_PATH.test(s)

export function normaliseSidebarChange(input: unknown): SidebarPreferencesChange {
  const i: Raw = isRecord(input) ? input : {}
  const out: SidebarPreferencesChange = {}
  if (i.pinned !== undefined) out.pinned = list(i.pinned, 'Pinned pages', (s) => PAGE_PATH.test(s), 'a page path')
  if (i.hidden !== undefined) out.hidden = list(i.hidden, 'Hidden pages', isHiddenEntry, 'a page path or a section')
  if (i.sectionOrder !== undefined) out.sectionOrder = list(i.sectionOrder, 'Section order', (s) => SECTION_NAME.test(s), 'a section name')
  if (i.view !== undefined) {
    if (i.view === null) out.view = null
    else if (typeof i.view === 'string' && (SIDEBAR_VIEWS as readonly string[]).includes(i.view)) out.view = i.view as SidebarView
    else throw new Error(`View must be one of ${SIDEBAR_VIEWS.join(', ')}`)
  }
  return out
}

// The saved arrangement with a change applied: what is not in the change stays.
export function mergeSidebarPreferences(current: SidebarPreferences, change: SidebarPreferencesChange): SidebarPreferences {
  return {
    pinned: change.pinned ?? current.pinned,
    hidden: change.hidden ?? current.hidden,
    sectionOrder: change.sectionOrder ?? current.sectionOrder,
    view: change.view === undefined ? current.view : change.view,
  }
}

// A row as the database holds it, read back with no trust (a hand-edited row must not break the sidebar).
export function sidebarPreferencesFromRow(row: Raw | undefined): SidebarPreferences {
  if (!row) return { ...DEFAULT_SIDEBAR_PREFERENCES }
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const view = typeof row.view === 'string' && (SIDEBAR_VIEWS as readonly string[]).includes(row.view) ? (row.view as SidebarView) : null
  return { pinned: strings(row.pinned), hidden: strings(row.hidden), sectionOrder: strings(row.section_order), view }
}
