// The project's Team tab in the shared project-tab frame: a header (Add member and four totals), a search box and one compact row per
// person: the project manager first (read-only, full access), then the members with their type, hours, a plain access summary, an
// Access button (the per-tab permissions dialog, with the same twelve rows it always had) and a menu with Remove, which asks first.
// The page keeps the member list (other tabs read it too) and hands it in; this component does the add, permission and remove calls.
// The rules (rows, totals, search) are in lib/projectTeam.ts.

import React from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../lib/axios'
import {
  PERMISSION_TAB_KEYS,
  buildTeamRows,
  initials,
  matchesTeamSearch,
  teamTotals,
  type ProjectManagerRef,
  type TeamMember,
  type TeamRow,
} from '../../lib/projectTeam'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { ActionButton } from '../ui/ActionButton'
import { Badge, type BadgeVariant } from '../ui/Badge'
import { ChipButton } from '../ui/ChipButton'
import { Modal } from '../ui/Modal'
import { SearchableSelect } from '../ui/SearchableSelect'
import { RowMenu, SearchBox } from '../procurement/ListKit'
import { TabTotalsHeader } from './TabTotalsHeader'

interface Employee {
  id: string
  first_name: string
  last_name: string
  job_title?: string
}

interface Props {
  projectId: string
  members: TeamMember[]
  loading: boolean
  /** The project manager, from the project's own fields. Shown first and read-only. */
  manager: ProjectManagerRef
  /** `canEdit.team`: adding a member, changing access and removing. Unchanged from the page's own rule. */
  canEdit: boolean
  /** The page owns the member list; this replaces it after an add, a permission change or a removal. */
  onMembersChange: (updater: (prev: TeamMember[]) => TeamMember[]) => void
}

const TYPE_VARIANT: Record<TeamRow['type'], BadgeVariant> = {
  manager: 'success',
  technical: 'accent',
  commercial: 'warning',
  both: 'info',
}

type MemberTypeChoice = 'technical' | 'commercial' | 'both'
const EMPTY_FORM = { employee_id: '', allocated_hours: '', member_type: 'technical' as MemberTypeChoice }

export function TeamTab({ projectId, members, loading, manager, canEdit, onMembersChange }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()
  const addToast = useToastStore((s) => s.addToast)

  const [query, setQuery] = React.useState('')
  const [showAdd, setShowAdd] = React.useState(false)
  const [employees, setEmployees] = React.useState<Employee[]>([])
  const [addForm, setAddForm] = React.useState(EMPTY_FORM)
  const [adding, setAdding] = React.useState(false)
  const [permMemberId, setPermMemberId] = React.useState<string | null>(null)
  const [permDraft, setPermDraft] = React.useState<Record<string, string>>({})
  const [permSaving, setPermSaving] = React.useState(false)
  const [pendingRemove, setPendingRemove] = React.useState<TeamRow | null>(null)
  const [removing, setRemoving] = React.useState(false)

  const rows = React.useMemo(() => buildTeamRows(members, manager), [members, manager])
  const totals = teamTotals(rows)
  const shown = rows.filter((r) => matchesTeamSearch(r, query))

  // Uses the projects service's own scoped picker (gated by projects.edit, the same permission that lets this user add a member at
  // all) instead of the HR module's employee list: a project manager assigning a teammate should not need HR visibility.
  React.useEffect(() => {
    if (!showAdd) return
    api
      .get<Employee[]>(`/projects/${projectId}/team-candidates`)
      .then((r) => {
        setEmployees(Array.isArray(r.data) ? r.data : [])
      })
      .catch(() => {
        /* the picker just stays empty if this fails */
      })
  }, [showAdd, projectId])

  function closeAdd() {
    setShowAdd(false)
    setAddForm(EMPTY_FORM)
  }

  async function handleAddMember() {
    if (!addForm.employee_id) {
      addToast({ type: 'error', message: t('proj.detail.selectAnEmployee') })
      return
    }
    setAdding(true)
    try {
      const res = await api.post<TeamMember>(`/projects/${projectId}/members`, {
        employee_id: addForm.employee_id,
        member_type: addForm.member_type,
        allocated_hours: addForm.allocated_hours ? parseFloat(addForm.allocated_hours) : null,
      })
      // Reload the full list so the employee name is joined from the database.
      const refreshed = await api.get<TeamMember[]>(`/projects/${projectId}/members`)
      const next = Array.isArray(refreshed.data) ? refreshed.data : [res.data]
      onMembersChange(() => next)
      closeAdd()
      addToast({ type: 'success', message: t('proj.detail.teamMemberAdded') })
    } catch (e: unknown) {
      const msg =
        (e as { response?: { data?: { message?: string } } }).response?.data?.message ??
        t('proj.detail.failedToAddMember')
      addToast({ type: 'error', message: msg })
    } finally {
      setAdding(false)
    }
  }

  async function handleSavePerms() {
    if (!permMemberId) return
    setPermSaving(true)
    try {
      await api.put(`/projects/${projectId}/members/${permMemberId}/permissions`, permDraft)
      const saved = permMemberId
      onMembersChange((prev) =>
        prev.map((m) => (m.id === saved ? { ...m, permissions: { ...permDraft } } : m)),
      )
      setPermMemberId(null)
      addToast({ type: 'success', message: t('proj.detail.permissionsSaved') })
    } catch {
      addToast({ type: 'error', message: t('proj.detail.failedToSavePermissions') })
    } finally {
      setPermSaving(false)
    }
  }

  async function handleRemove() {
    const target = pendingRemove
    if (!target?.memberId) return
    const memberId = target.memberId
    setRemoving(true)
    try {
      await api.delete(`/projects/${projectId}/members/${memberId}`)
      onMembersChange((prev) => prev.filter((m) => m.id !== memberId))
      setPendingRemove(null)
      addToast({ type: 'success', message: t('proj.detail.memberRemoved') })
    } catch {
      addToast({ type: 'error', message: t('proj.detail.failedToRemoveMember') })
    } finally {
      setRemoving(false)
    }
  }

  const typeLabel = (type: TeamRow['type']): string =>
    type === 'manager'
      ? t('proj.detail.tmProjectManager')
      : type === 'commercial'
        ? t('proj.detail.commercial')
        : type === 'both'
          ? t('proj.detail.both')
          : t('proj.detail.technical')

  const accessText = (r: TeamRow): string =>
    r.overrides === null
      ? t('proj.detail.tmFullAccess')
      : r.overrides > 0
        ? t('proj.detail.tmOverrides', { n: r.overrides })
        : t('proj.detail.tmRoleDefaults')

  // The Permissions dialog keeps exactly its twelve rows and their names.
  const PERM_LABELS: Record<(typeof PERMISSION_TAB_KEYS)[number], string> = {
    overview: t('proj.detail.overview'),
    client_documents: t('proj.detail.clientDocuments'),
    rfq_lines: t('proj.detail.scopeOfWork'),
    bidding: t('proj.detail.bidding'),
    team: t('proj.detail.team'),
    planning: t('proj.detail.planning'),
    execution: t('proj.detail.execution'),
    procurement: t('proj.detail.procurement'),
    cost_control: t('proj.detail.costControl'),
    variation_orders: t('proj.detail.variationOrders'),
    meetings: t('proj.detail.meetings'),
    attachments: t('proj.detail.attachments'),
  }
  const LEVELS: { value: string; label: string; color: string }[] = [
    { value: 'none', label: t('proj.detail.none'), color: theme.textSecondary },
    { value: 'view', label: t('proj.detail.view'), color: theme.warning },
    { value: 'edit', label: t('proj.detail.edit'), color: theme.accentSolid },
  ]
  const editingMember = members.find((m) => m.id === permMemberId)

  const fieldLabel: React.CSSProperties = {
    fontSize: '12px',
    color: theme.textSecondary,
    display: 'block',
    marginBottom: '6px',
    fontWeight: 500,
  }

  return (
    <div>
      <TabTotalsHeader
        title={t('proj.detail.team')}
        totalsLabel={t('proj.detail.tmTotalsLabel')}
        testIdPrefix="tm"
        isPhone={isPhone}
        action={
          canEdit
            ? {
                label: t('proj.detail.addMember'),
                onClick: () => {
                  setShowAdd(true)
                },
              }
            : null
        }
        totals={[
          {
            id: 'members',
            label: t('proj.detail.tmKpiMembers'),
            value: totals.members,
            sub: totals.hasManager
              ? t('proj.detail.tmKpiMembersSub')
              : t('proj.detail.tmKpiMembersSubNoPm'),
          },
          {
            id: 'technical',
            label: t('proj.detail.technical'),
            value: totals.technical,
            sub:
              totals.both > 0
                ? t('proj.detail.tmKpiBothSub', { n: totals.both })
                : t('proj.detail.tmKpiTechnicalSub'),
          },
          {
            id: 'commercial',
            label: t('proj.detail.commercial'),
            value: totals.commercial,
            sub:
              totals.both > 0
                ? t('proj.detail.tmKpiBothSub', { n: totals.both })
                : t('proj.detail.tmKpiCommercialSub'),
          },
          {
            id: 'hours',
            label: t('proj.detail.tmKpiHours'),
            value: totals.hours,
            sub: t('proj.detail.tmKpiHoursSub'),
          },
        ]}
      />

      {rows.length > 0 && (
        <div style={{ display: 'flex', marginBottom: '12px' }}>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t('proj.detail.tmSearchPlaceholder')}
          />
        </div>
      )}

      {loading ? (
        <div
          style={{ color: theme.textSecondary, fontSize: '13px', padding: '24px 0', textAlign: 'center' }}
        >
          {t('proj.detail.loadingTeam')}
        </div>
      ) : rows.length === 0 ? (
        <div
          style={{
            color: theme.textSecondary,
            fontSize: '13px',
            padding: '48px 0',
            textAlign: 'center',
            background: theme.bgSurface,
            border: `1px solid ${theme.border}`,
            borderRadius: 10,
          }}
        >
          {t('proj.detail.noTeamMembersYet')}
        </div>
      ) : shown.length === 0 ? (
        <div role="status" style={{ textAlign: 'center', padding: '32px 16px', color: theme.textSecondary }}>
          <div style={{ fontSize: '14px', fontWeight: 600, color: theme.textPrimary, marginBottom: 4 }}>
            {t('proj.detail.tmNoMatch')}
          </div>
          <div style={{ fontSize: '13px' }}>{t('proj.detail.tmNoMatchSub')}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {shown.map((r) => {
            const canAct = canEdit && r.kind === 'member' && !!r.memberId
            const member = r.memberId ? members.find((m) => m.id === r.memberId) : undefined
            const badge = (
              <Badge variant={TYPE_VARIANT[r.type]} size="sm">
                {typeLabel(r.type)}
              </Badge>
            )
            return (
              <div
                key={r.key}
                data-testid="tm-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '10px 14px',
                  background: theme.bgSurface,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '8px',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    flexShrink: 0,
                    width: 36,
                    height: 36,
                    borderRadius: '50%',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px',
                    fontWeight: 700,
                    background: theme.accentBg,
                    color: theme.accentSolid,
                    border: `1px solid ${theme.accentBorder}`,
                  }}
                >
                  {initials(r.name)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '13px',
                      fontWeight: 600,
                      color: theme.textPrimary,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {r.name}
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      color: theme.textSecondary,
                      marginTop: 2,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {r.title ?? t('proj.detail.noTitle')}
                    {isPhone ? ` · ${accessText(r)}` : ''}
                    {isPhone && r.hours != null ? ` · ${t('proj.detail.tmHours', { n: r.hours })}` : ''}
                  </div>
                  {isPhone && <div style={{ marginTop: 6 }}>{badge}</div>}
                </div>
                {!isPhone && (
                  <>
                    <div style={{ width: 130, flexShrink: 0 }}>{badge}</div>
                    <div
                      style={{
                        width: 64,
                        flexShrink: 0,
                        fontSize: '12.5px',
                        color: theme.textPrimary,
                        fontVariantNumeric: 'tabular-nums',
                        textAlign: 'end',
                      }}
                    >
                      {r.hours != null ? t('proj.detail.tmHours', { n: r.hours }) : ''}
                    </div>
                    <div
                      style={{ width: 150, flexShrink: 0, fontSize: '12px', color: theme.textSecondary }}
                    >
                      {accessText(r)}
                    </div>
                  </>
                )}
                {canAct && (
                  <>
                    <ActionButton
                      size="sm"
                      ariaLabel={t('proj.detail.tmAccessFor', { name: r.name })}
                      onClick={() => {
                        setPermMemberId(r.memberId ?? null)
                        setPermDraft(member?.permissions ?? {})
                      }}
                    >
                      {t('proj.detail.tmAccess')}
                    </ActionButton>
                    <RowMenu
                      ariaLabel={t('proj.detail.tmRowActions', { name: r.name })}
                      items={[
                        {
                          label: t('proj.detail.tmRemoveItem'),
                          tone: 'danger',
                          onClick: () => {
                            setPendingRemove(r)
                          },
                        },
                      ]}
                    />
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Add member */}
      <Modal open={showAdd} onClose={closeAdd} title={t('proj.detail.addTeamMember')} size="sm">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <span style={fieldLabel}>{t('proj.detail.teamType')}</span>
            <div role="group" aria-label={t('proj.detail.teamType')} style={{ display: 'flex', gap: '6px' }}>
              {(['technical', 'commercial', 'both'] as const).map((tx) => (
                <ChipButton
                  key={tx}
                  selected={addForm.member_type === tx}
                  onClick={() => {
                    setAddForm((f) => ({ ...f, member_type: tx }))
                  }}
                >
                  {tx === 'technical'
                    ? t('proj.detail.technical')
                    : tx === 'commercial'
                      ? t('proj.detail.commercial')
                      : t('proj.detail.both')}
                </ChipButton>
              ))}
            </div>
          </div>
          <SearchableSelect
            field
            label={t('proj.detail.employee')}
            value={addForm.employee_id}
            onChange={(v) => {
              setAddForm((f) => ({ ...f, employee_id: v }))
            }}
            placeholder={t('proj.detail.selectEmployee')}
            options={employees.map((e) => ({
              value: e.id,
              label: `${e.first_name} ${e.last_name}${e.job_title ? ` — ${e.job_title}` : ''}`,
            }))}
          />
          <div>
            <label htmlFor="tm-hours" style={fieldLabel}>
              {t('proj.detail.allocatedHoursOptional')}
            </label>
            <input
              id="tm-hours"
              type="number"
              min="0"
              step="0.5"
              placeholder="0"
              value={addForm.allocated_hours}
              onChange={(e) => {
                setAddForm((f) => ({ ...f, allocated_hours: e.target.value }))
              }}
              style={{
                width: '100%',
                height: 40,
                padding: '0 12px',
                borderRadius: '10px',
                border: `1px solid ${theme.borderField}`,
                background: theme.bgCanvas,
                color: theme.textPrimary,
                fontSize: '13px',
                boxSizing: 'border-box',
              }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '4px' }}>
            <ActionButton onClick={closeAdd}>{t('proj.detail.cancel')}</ActionButton>
            <ActionButton
              variant="solid"
              loading={adding}
              onClick={() => {
                void handleAddMember()
              }}
            >
              {t('proj.detail.addMember')}
            </ActionButton>
          </div>
        </div>
      </Modal>

      {/* Permissions: per-tab overrides of the member's role defaults (the same twelve rows as ever) */}
      <Modal
        open={!!permMemberId}
        onClose={() => {
          setPermMemberId(null)
        }}
        title={t('proj.detail.permissions2', { value: editingMember?.employee_name ?? '' })}
        size="sm"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
          <p style={{ fontSize: '12px', color: theme.textSecondary, margin: '0 0 12px' }}>
            {t('proj.detail.overrideRoleDefaultsPerTabNone')}
          </p>
          {PERMISSION_TAB_KEYS.map((key) => {
            const current = permDraft[key] ?? ''
            return (
              <div
                key={key}
                data-testid={`tm-perm-${key}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 0',
                  borderBottom: `1px solid ${theme.border}`,
                }}
              >
                <span style={{ fontSize: '13px', color: theme.textPrimary }}>{PERM_LABELS[key]}</span>
                <div
                  style={{
                    display: 'flex',
                    border: `1px solid ${theme.borderField}`,
                    borderRadius: '6px',
                    overflow: 'hidden',
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={current === ''}
                    onClick={() => {
                      setPermDraft((d) => {
                        const n = { ...d }
                        Reflect.deleteProperty(n, key)
                        return n
                      })
                    }}
                    style={{
                      padding: '4px 10px',
                      fontSize: '11px',
                      fontWeight: 600,
                      border: 'none',
                      cursor: 'pointer',
                      background: current === '' ? theme.bgCanvas : 'transparent',
                      color: current === '' ? theme.textPrimary : theme.textSecondary,
                      borderInlineEnd: `1px solid ${theme.border}`,
                    }}
                  >
                    {t('proj.detail.default')}
                  </button>
                  {LEVELS.map((lv) => (
                    <button
                      key={lv.value}
                      type="button"
                      aria-pressed={current === lv.value}
                      onClick={() => {
                        setPermDraft((d) => ({ ...d, [key]: lv.value }))
                      }}
                      style={{
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 600,
                        border: 'none',
                        cursor: 'pointer',
                        background: current === lv.value ? `${lv.color}20` : 'transparent',
                        color: current === lv.value ? lv.color : theme.textSecondary,
                        borderInlineEnd: lv.value !== 'edit' ? `1px solid ${theme.border}` : 'none',
                      }}
                    >
                      {lv.label}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '14px' }}>
            <ActionButton
              onClick={() => {
                setPermMemberId(null)
              }}
            >
              {t('proj.detail.cancel')}
            </ActionButton>
            <ActionButton
              variant="solid"
              loading={permSaving}
              onClick={() => {
                void handleSavePerms()
              }}
            >
              {t('proj.detail.savePermissions')}
            </ActionButton>
          </div>
        </div>
      </Modal>

      {/* Remove: asks first */}
      <Modal
        open={pendingRemove !== null}
        onClose={() => {
          if (!removing) setPendingRemove(null)
        }}
        title={t('proj.detail.tmRemoveTitle')}
        description={pendingRemove ? t('proj.detail.tmRemoveBody', { name: pendingRemove.name }) : ''}
        size="sm"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <ActionButton
              disabled={removing}
              onClick={() => {
                setPendingRemove(null)
              }}
            >
              {t('proj.detail.cancel')}
            </ActionButton>
            <ActionButton
              variant="danger"
              loading={removing}
              onClick={() => {
                void handleRemove()
              }}
            >
              {t('proj.detail.tmRemoveConfirm')}
            </ActionButton>
          </div>
        }
      >
        <span />
      </Modal>
    </div>
  )
}
