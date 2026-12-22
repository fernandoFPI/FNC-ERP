import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  EVENT_TYPES,
  HISTORY_GROUPS,
  HISTORY_PAGE_SIZE,
  PHASE_CHANGE_TYPES,
  dayKey,
  describeEventType,
  groupByDay,
  groupCounts,
  matchesHistorySearch,
  sortNewestFirst,
  summariseHistory,
  toHistoryEvents,
} from '../projectHistory'

const ROOT = path.resolve(__dirname, '../../../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

// The event types the backend writes to project_activity_log: every `logActivity(projectId, actor, 'type', summary)` call of the
// gateway resolvers, and the two raw INSERTs in the file routes and the projects service. A type written there that is not mapped in
// lib/projectHistory.ts would be shown as a generic "Event" and could not be filtered, so this fails until it is mapped.
function logActivityTypes(source: string): { types: Set<string>; dynamic: string[] } {
  const types = new Set<string>()
  const dynamic: string[] = []
  let i = 0
  while ((i = source.indexOf('logActivity(', i)) >= 0) {
    const before = source.slice(Math.max(0, i - 12), i)
    i += 'logActivity('.length
    if (/function\s$/.test(before)) continue
    let depth = 1
    let j = i
    const args: string[] = []
    let cur = ''
    let quote: string | null = null
    for (; j < source.length; j++) {
      const c = source[j]
      if (quote) {
        cur += c
        if (c === '\\') {
          cur += source[++j]
          continue
        }
        if (c === quote) quote = null
        continue
      }
      if (c === "'" || c === '"' || c === '`') {
        quote = c
        cur += c
        continue
      }
      if (c === '(' || c === '{' || c === '[') depth++
      if (c === ')' || c === '}' || c === ']') {
        depth--
        if (depth === 0) break
      }
      if (c === ',' && depth === 1) {
        args.push(cur.trim())
        cur = ''
        continue
      }
      cur += c
    }
    args.push(cur.trim())
    const third = args[2] ?? ''
    const m = /^'([a-z_]+)'$/.exec(third)
    if (m) types.add(m[1])
    else dynamic.push(third)
  }
  return { types, dynamic }
}

function rawInsertTypes(source: string): Set<string> {
  const types = new Set<string>()
  const marker = 'INSERT INTO project_activity_log'
  let i = 0
  while ((i = source.indexOf(marker, i)) >= 0) {
    // the first quoted snake_case literal after the SQL string's closing backtick is the event type
    const sqlEnd = source.indexOf('`', i)
    const m = /'([a-z_]+)'/.exec(source.slice(sqlEnd + 1, sqlEnd + 400))
    if (m) types.add(m[1])
    i += marker.length
  }
  return types
}

describe('every event type the backend writes is mapped', () => {
  const gateway = logActivityTypes(read('services/gateway/src/graphql/resolvers.ts'))
  const files = rawInsertTypes(read('services/gateway/src/routes/files.ts'))
  const projects = rawInsertTypes(read('services/projects/src/routes/projects.ts'))
  const written = new Set([...gateway.types, ...files, ...projects])

  it('finds the writers (so the check cannot pass on an empty scan)', () => {
    expect(gateway.types.size).toBeGreaterThan(50)
    expect(files.has('rfq_phase_file')).toBe(true)
    expect(projects.has('team_add')).toBe(true)
    expect(written.has('status_change')).toBe(true)
  })

  it('has no event type whose name is built at run time (it could not be checked here)', () => {
    expect(gateway.dynamic).toEqual([])
  })

  it('maps every type that is written', () => {
    const unmapped = [...written].filter((t) => !Object.prototype.hasOwnProperty.call(EVENT_TYPES, t))
    expect(unmapped).toEqual([])
  })

  it('has no mapped type that nothing writes any more (a dead entry hides a rename)', () => {
    const dead = Object.keys(EVENT_TYPES).filter((t) => !written.has(t))
    expect(dead).toEqual([])
  })

  it('puts every mapped type in a known group', () => {
    for (const [type, info] of Object.entries(EVENT_TYPES)) {
      expect(HISTORY_GROUPS, type).toContain(info.group)
    }
  })

  it('has every phase-change type mapped to Status and phase', () => {
    for (const t of PHASE_CHANGE_TYPES) expect(EVENT_TYPES[t].group).toBe('status')
  })
})

describe('describeEventType', () => {
  it('gives a mapped type its group, label and tone', () => {
    expect(describeEventType('rfi_created')).toMatchObject({ group: 'site', label: 'rfi', known: true })
    expect(describeEventType('team_remove').tone).toBe('danger')
    expect(describeEventType('status_change').tone).toBe('accent')
  })
  it('shows an unknown type as a generic Event, in no group', () => {
    expect(describeEventType('brand_new_thing')).toEqual({
      group: null,
      label: 'event',
      tone: 'neutral',
      known: false,
    })
    // a name that is on Object.prototype is not a type
    expect(describeEventType('constructor').known).toBe(false)
  })
})

const row = (over: Record<string, unknown>) => ({
  id: Math.random().toString(36).slice(2),
  eventType: 'status_change',
  actorName: 'S. Ali',
  summary: 'Something happened',
  createdAt: '2026-11-28T14:20:00Z',
  ...over,
})

describe('toHistoryEvents', () => {
  it('reads the rows, hides "System" and blank actors, and survives a missing or bad date', () => {
    const ev = toHistoryEvents([
      row({ actorName: 'System' }),
      row({ actorName: '  ' }),
      row({ actorName: null }),
      row({ createdAt: null }),
      row({ createdAt: 'not a date' }),
      row({ eventType: undefined }),
    ])
    expect(ev.map((x) => x.actor)).toEqual([null, null, null, 'S. Ali', 'S. Ali', 'S. Ali'])
    expect(ev[3].time).toBeNull()
    expect(ev[4].time).toBeNull()
    // an event with no type was always read as a status change
    expect(ev[5].type).toBe('status_change')
  })
})

describe('sortNewestFirst', () => {
  it('puts the newest first and the undated last, and leaves the input alone', () => {
    const a = toHistoryEvents([
      row({ id: 'old', createdAt: '2026-11-01T10:00:00Z' }),
      row({ id: 'none', createdAt: null }),
      row({ id: 'new', createdAt: '2026-11-20T10:00:00Z' }),
    ])
    expect(sortNewestFirst(a).map((e) => e.key)).toEqual(['new', 'old', 'none'])
    expect(a.map((e) => e.key)).toEqual(['old', 'none', 'new'])
  })
})

describe('summariseHistory', () => {
  const NOW = Date.parse('2026-12-01T12:00:00Z')
  const events = toHistoryEvents([
    row({ id: '1', eventType: 'phase_advance', summary: 'Phase advanced to Execution', actorName: 'A', createdAt: '2026-11-28T10:00:00Z' }),
    row({ id: '2', eventType: 'rfi_created', summary: 'RFI-012 raised', actorName: 'B', createdAt: '2026-11-20T10:00:00Z' }),
    row({ id: '3', eventType: 'status_change', summary: 'Status changed from Bidding to Approved', actorName: 'A', createdAt: '2026-10-01T10:00:00Z' }),
    row({ id: '4', eventType: 'ncr_created', summary: 'NCR-007', actorName: 'System', createdAt: '2026-11-25T10:00:00Z' }),
  ])

  it('counts the last 30 days, all phase changes, distinct named people and finds the newest', () => {
    const s = summariseHistory(events, NOW)
    expect(s.total).toBe(4)
    // 28 Nov, 20 Nov, 25 Nov are within 30 days of 1 Dec; 1 Oct is not
    expect(s.recent).toBe(3)
    expect(s.phaseChanges).toBe(2)
    expect(s.latestPhaseChange).toBe('Phase advanced to Execution')
    // A and B (System names nobody; the October event is outside the window)
    expect(s.peopleActive).toBe(2)
    expect(s.last?.key).toBe('1')
  })

  it('is all zeros for an empty log', () => {
    expect(summariseHistory([], NOW)).toEqual({
      total: 0,
      recent: 0,
      phaseChanges: 0,
      latestPhaseChange: null,
      peopleActive: 0,
      last: null,
    })
  })

  it('does not count an undated event as recent', () => {
    const s = summariseHistory(toHistoryEvents([row({ createdAt: null })]), NOW)
    expect(s.recent).toBe(0)
    expect(s.total).toBe(1)
  })
})

describe('groupCounts', () => {
  it('counts each group, and an unmapped type only under Everything', () => {
    const c = groupCounts(
      toHistoryEvents([
        row({ eventType: 'rfi_created' }),
        row({ eventType: 'ncr_created' }),
        row({ eventType: 'team_add' }),
        row({ eventType: 'mystery' }),
      ]),
    )
    expect(c.all).toBe(4)
    expect(c.byGroup.get('site')).toBe(2)
    expect(c.byGroup.get('team')).toBe(1)
    expect([...c.byGroup.values()].reduce((a, b) => a + b, 0)).toBe(3)
  })
})

describe('matchesHistorySearch', () => {
  const ev = toHistoryEvents([row({ summary: 'NCR-007 raised, major', actorName: 'Omar K.' })])[0]
  it('needs every word in the summary, the actor or the pill words', () => {
    expect(matchesHistorySearch(ev, '', 'NCR')).toBe(true)
    expect(matchesHistorySearch(ev, 'major omar', 'NCR')).toBe(true)
    expect(matchesHistorySearch(ev, 'ncr', 'NCR')).toBe(true)
    expect(matchesHistorySearch(ev, 'rfi', 'NCR')).toBe(false)
    // the pill's translated word is searchable
    expect(matchesHistorySearch(ev, 'daily', 'Daily report')).toBe(true)
  })
})

describe('days', () => {
  it('writes a local day key and none for a missing time', () => {
    const t = new Date(2026, 10, 28, 14, 20).getTime()
    expect(dayKey(t)).toBe('2026-11-28')
    expect(dayKey(null)).toBe('')
  })

  it('puts consecutive events of one day under one heading', () => {
    const ev = sortNewestFirst(
      toHistoryEvents([
        row({ id: 'a', createdAt: new Date(2026, 10, 28, 14).toISOString() }),
        row({ id: 'b', createdAt: new Date(2026, 10, 28, 9).toISOString() }),
        row({ id: 'c', createdAt: new Date(2026, 10, 27, 16).toISOString() }),
        row({ id: 'd', createdAt: null }),
      ]),
    )
    const days = groupByDay(ev)
    expect(days.map((d) => [d.day, d.events.map((e) => e.key)])).toEqual([
      ['2026-11-28', ['a', 'b']],
      ['2026-11-27', ['c']],
      ['', ['d']],
    ])
  })

  it('shows 50 events at a time', () => {
    expect(HISTORY_PAGE_SIZE).toBe(50)
  })
})
