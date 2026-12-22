// The pure rules of the project Team tab (shared project-tab frame). The page loads the members (`/projects/:id/members`); the project
// manager comes from the project's own fields, not from the member list, and is shown as the first, read-only row. Administrators are
// not members and are not listed. Nothing here is fetched.

export interface TeamMember {
  /** The project-member row id (what the permissions and remove calls use). */
  id: string
  employee_id: string
  employee_name: string
  job_title?: string
  role?: string
  member_type?: string
  allocated_hours?: number
  permissions?: Record<string, string>
}

export interface ProjectManagerRef {
  /** The manager's employee id (`projects.manager_id`), when the project has one. */
  id?: string | null
  name?: string | null
}

export type MemberKind = 'technical' | 'commercial' | 'both'

/** A member with no type is a technical member (as the tab always read it). */
export function memberKind(m: Pick<TeamMember, 'member_type'>): MemberKind {
  return m.member_type === 'commercial' ? 'commercial' : m.member_type === 'both' ? 'both' : 'technical'
}

export interface TeamRow {
  /** 'manager' is the project manager (read-only); 'member' is a project-member row. */
  kind: 'manager' | 'member'
  key: string
  /** The member row id; undefined for a manager who has no member row. */
  memberId?: string
  name: string
  title: string | null
  type: 'manager' | MemberKind
  hours: number | null
  /** How many tabs have a per-member override; null for the manager (full access). */
  overrides: number | null
}

/** A per-tab override is any permission level set for a tab (none, view or edit); no entry means the role default. */
export function overrideCount(perms: Record<string, string> | undefined): number {
  if (!perms) return 0
  return Object.values(perms).filter((v) => v === 'none' || v === 'view' || v === 'edit').length
}

function sameManager(m: TeamMember, mgr: ProjectManagerRef): boolean {
  if (mgr.id) return m.employee_id === mgr.id
  return !!mgr.name && m.employee_name === mgr.name
}

/**
 * The rows of the list: the project manager first (when the project has one), then the members. A member row that is the manager
 * himself is folded into the manager's row (it keeps his hours) so nobody is listed twice.
 */
export function buildTeamRows(members: readonly TeamMember[], manager: ProjectManagerRef): TeamRow[] {
  const hasManager = !!(manager.id || manager.name)
  const rows: TeamRow[] = []
  let managerMember: TeamMember | undefined
  if (hasManager) managerMember = members.find((m) => sameManager(m, manager))
  if (hasManager) {
    rows.push({
      kind: 'manager',
      key: `manager:${manager.id ?? manager.name ?? ''}`,
      memberId: managerMember?.id,
      name: manager.name ?? managerMember?.employee_name ?? '',
      title: managerMember?.job_title ?? null,
      type: 'manager',
      hours: managerMember?.allocated_hours ?? null,
      overrides: null,
    })
  }
  for (const m of members) {
    if (m === managerMember) continue
    rows.push({
      kind: 'member',
      key: m.id,
      memberId: m.id,
      name: m.employee_name,
      title: m.job_title ?? null,
      type: memberKind(m),
      hours: m.allocated_hours ?? null,
      overrides: overrideCount(m.permissions),
    })
  }
  return rows
}

export interface TeamTotals {
  /** Everybody in the list, the project manager included. */
  members: number
  hasManager: boolean
  /** Technical members, those who work on both teams counted here too. */
  technical: number
  /** Commercial members, those who work on both teams counted here too. */
  commercial: number
  /** Members who work on both teams (counted in technical AND commercial). */
  both: number
  /** The sum of the allocated hours the rows carry; rows with none add nothing. */
  hours: number
}

export function teamTotals(rows: readonly TeamRow[]): TeamTotals {
  let technical = 0
  let commercial = 0
  let both = 0
  let hours = 0
  for (const r of rows) {
    hours += r.hours ?? 0
    if (r.type === 'technical') technical += 1
    else if (r.type === 'commercial') commercial += 1
    else if (r.type === 'both') {
      technical += 1
      commercial += 1
      both += 1
    }
  }
  return {
    members: rows.length,
    hasManager: rows.some((r) => r.kind === 'manager'),
    technical,
    commercial,
    both,
    hours,
  }
}

/** Every word typed must be found in the name or the job title, in any order. Empty = everybody. */
export function matchesTeamSearch(row: Pick<TeamRow, 'name' | 'title'>, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${row.name} ${row.title ?? ''}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

/** The tabs a member's access can be overridden for. The same twelve rows the Permissions dialog has always had: do not add or rename. */
export const PERMISSION_TAB_KEYS = [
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
] as const
