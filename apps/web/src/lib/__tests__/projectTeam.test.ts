import { describe, it, expect } from 'vitest'
import {
  PERMISSION_TAB_KEYS,
  buildTeamRows,
  initials,
  matchesTeamSearch,
  memberKind,
  overrideCount,
  teamTotals,
  type TeamMember,
} from '../projectTeam'

const m = (over: Partial<TeamMember> = {}): TeamMember => ({
  id: 'm1',
  employee_id: 'e1',
  employee_name: 'Omar Khalil',
  job_title: 'Civil engineer',
  member_type: 'technical',
  allocated_hours: 120,
  permissions: {},
  ...over,
})

describe('memberKind', () => {
  it('reads commercial and both, and anything else (or nothing) is technical', () => {
    expect(memberKind({ member_type: 'commercial' })).toBe('commercial')
    expect(memberKind({ member_type: 'both' })).toBe('both')
    expect(memberKind({ member_type: 'technical' })).toBe('technical')
    expect(memberKind({})).toBe('technical')
  })
})

describe('overrideCount', () => {
  it('counts every tab with a level set (none, view or edit), not unknown values', () => {
    expect(overrideCount({ bidding: 'none', team: 'view', execution: 'edit', x: '' })).toBe(3)
    expect(overrideCount({})).toBe(0)
    expect(overrideCount(undefined)).toBe(0)
  })
})

describe('buildTeamRows', () => {
  it('puts the project manager first, read-only, with no override count', () => {
    const rows = buildTeamRows([m()], { id: 'mgr', name: 'Sara Hassan' })
    expect(rows.map((r) => [r.kind, r.name])).toEqual([
      ['manager', 'Sara Hassan'],
      ['member', 'Omar Khalil'],
    ])
    expect(rows[0].overrides).toBeNull()
    expect(rows[0].type).toBe('manager')
    expect(rows[0].memberId).toBeUndefined()
  })

  it('has no manager row when the project has no manager', () => {
    const rows = buildTeamRows([m()], { id: null, name: null })
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('member')
  })

  it('folds a member row that is the manager into his row (keeps his hours), so nobody is listed twice', () => {
    const rows = buildTeamRows(
      [m({ id: 'm9', employee_id: 'mgr', employee_name: 'Sara Hassan', allocated_hours: 40 }), m()],
      { id: 'mgr', name: 'Sara Hassan' },
    )
    expect(rows).toHaveLength(2)
    expect(rows[0].kind).toBe('manager')
    expect(rows[0].hours).toBe(40)
    expect(rows[0].memberId).toBe('m9')
    expect(rows[1].name).toBe('Omar Khalil')
  })

  it('matches the manager by name when the project has only a name', () => {
    const rows = buildTeamRows([m({ employee_name: 'Sara Hassan' })], { name: 'Sara Hassan' })
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('manager')
  })

  it('counts a member\'s overrides and keeps the list order', () => {
    const rows = buildTeamRows(
      [m({ id: 'a', permissions: { bidding: 'none', team: 'edit' } }), m({ id: 'b', employee_name: 'B' })],
      {},
    )
    expect(rows.map((r) => r.key)).toEqual(['a', 'b'])
    expect(rows[0].overrides).toBe(2)
    expect(rows[1].overrides).toBe(0)
  })
})

describe('teamTotals', () => {
  it('counts the manager among the members and counts a "both" member in technical AND commercial', () => {
    const rows = buildTeamRows(
      [
        m({ id: '1', member_type: 'technical', allocated_hours: 100 }),
        m({ id: '2', employee_name: 'B', member_type: 'commercial', allocated_hours: 60 }),
        m({ id: '3', employee_name: 'C', member_type: 'both', allocated_hours: 40 }),
      ],
      { id: 'mgr', name: 'Sara' },
    )
    expect(teamTotals(rows)).toEqual({
      members: 4,
      hasManager: true,
      technical: 2,
      commercial: 2,
      both: 1,
      hours: 200,
    })
  })

  it('adds nothing for a row with no hours and says there is no manager', () => {
    const rows = buildTeamRows([m({ allocated_hours: undefined })], {})
    expect(teamTotals(rows)).toMatchObject({ hours: 0, members: 1, hasManager: false })
  })
})

describe('matchesTeamSearch', () => {
  it('needs every word in the name or the job title, in any order', () => {
    const row = { name: 'Omar Khalil', title: 'Civil engineer' }
    expect(matchesTeamSearch(row, '')).toBe(true)
    expect(matchesTeamSearch(row, 'engineer omar')).toBe(true)
    expect(matchesTeamSearch(row, 'planner')).toBe(false)
    expect(matchesTeamSearch({ name: 'A', title: null }, 'a')).toBe(true)
  })
})

describe('initials', () => {
  it('takes the first letters of the first two words, upper case', () => {
    expect(initials('omar khalil abdullah')).toBe('OK')
    expect(initials('Sara')).toBe('S')
  })
})

describe('PERMISSION_TAB_KEYS', () => {
  it('is exactly the twelve rows the Permissions dialog has always had', () => {
    expect([...PERMISSION_TAB_KEYS]).toEqual([
      'overview',
      'client_documents',
      'rfq_lines',
      'bidding',
      'team',
      'planning',
      'execution',
      'procurement',
      'cost_control',
      'variation_orders',
      'meetings',
      'attachments',
    ])
  })
})
