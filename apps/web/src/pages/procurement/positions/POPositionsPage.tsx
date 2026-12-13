import { useTranslation } from 'react-i18next'
import { useState, useEffect, useRef } from 'react'
import { useQuery, useMutation } from '@apollo/client'
import {
  PO_POSITIONS_QUERY,
  ASSIGN_PO_POSITION,
  REMOVE_PO_POSITION,
} from '../../../graphql/procurement'
import { EMPLOYEES_QUERY, DEPARTMENTS_QUERY } from '../../../graphql/hr'
import { PROJECTS_QUERY } from '../../../graphql/projects'
import { COMPANY_BRANCHES_QUERY } from '../../../graphql/admin'
import { useAuthStore } from '../../../store/authStore'
import { useTheme } from '../../../theme/ThemeContext'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import { Badge } from '../../../components/ui/Badge'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { Select } from '../../../components/ui/Select'
import type { Column } from '../../../components/ui/Table'
import { Table } from '../../../components/ui/Table'
import { PO_POSITIONS } from '../../../lib/po-constants'
import type { AssignPoPositionMutation, AssignPoPositionMutationVariables, CompanyBranchesQuery, CompanyBranchesQueryVariables, DepartmentsQuery, DepartmentsQueryVariables, EmployeesQuery, EmployeesQueryVariables, GetPoPositionsQuery, GetPoPositionsQueryVariables, ProjectsQuery, ProjectsQueryVariables, RemovePoPositionMutation, RemovePoPositionMutationVariables } from '../../../graphql/generated'

interface POPosition {
  id: string
  employeeId: string
  employeeName: string
  position: string
  projectId?: string | null
  projectName?: string | null
  departmentId?: string | null
  departmentName?: string | null
  branchId?: string | null
  branchName?: string | null
  isActive: boolean
  createdAt: string
}

const POSITION_VARIANT: Record<string, 'info' | 'warning' | 'accent' | 'neutral' | 'success'> = {
  buyer: 'success',
  store_keeper: 'info',
  store_pricing: 'info',
  procurement_officer: 'accent',
  procurement_2nd: 'warning',
  po_admin: 'accent',
  factory_job_manager: 'success',
}

// ── Searchable employee combobox ─────────────────────────────────────────────
interface EmployeeOption {
  id: string
  label: string
}

function EmployeeCombobox({
  value,
  onChange,
}: {
  value: EmployeeOption | null
  onChange: (v: EmployeeOption | null) => void
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  const { data } = useQuery<EmployeesQuery, EmployeesQueryVariables>(EMPLOYEES_QUERY, {
    variables: { is_active: true },
    skip: !open,
    fetchPolicy: 'cache-and-network',
  })

  const allEmployees: EmployeeOption[] = (data?.employees ?? []).filter((v): v is NonNullable<typeof v> => v !== null).map(
    (e) => ({
      id: e.id,
      label: `${e.first_name} ${e.last_name}${e.employee_number ? ` (${e.employee_number})` : ''}`,
    }),
  )

  const options = search
    ? allEmployees.filter((e) => e.label.toLowerCase().includes(search.toLowerCase()))
    : allEmployees

  // close on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => {
      document.removeEventListener('mousedown', handler)
    }
  }, [])

  function select(opt: EmployeeOption) {
    onChange(opt)
    setSearch('')
    setOpen(false)
  }

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <input
        value={open ? search : (value?.label ?? '')}
        onFocus={() => {
          setOpen(true)
          setSearch('')
        }}
        onChange={(e) => {
          setSearch(e.target.value)
          onChange(null)
        }}
        placeholder={t('proc.positions.searchByNameOrEmployeeNumber')}
        style={{
          width: '100%',
          padding: '8px 10px',
          borderRadius: '6px',
          border: `1px solid ${open ? theme.accent : theme.border}`,
          background: theme.bgSurface,
          color: theme.textPrimary,
          fontSize: '13px',
          outline: 'none',
          boxSizing: 'border-box',
        }}
      />
      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            background: theme.bgSurface,
            border: `1px solid ${theme.border}`,
            borderRadius: '8px',
            boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
            zIndex: 100,
            maxHeight: '220px',
            overflowY: 'auto',
          }}
        >
          {options.length === 0 && (
            <div style={{ padding: '12px 14px', fontSize: '12px', color: theme.textMuted }}>
              {search ? t('proc.positions.noEmployeesFound') : t('proc.positions.typeToSearch')}
            </div>
          )}
          {options.map((opt) => (
            <div
              key={opt.id}
              onMouseDown={() => {
                select(opt)
              }}
              style={{
                padding: '9px 14px',
                fontSize: '13px',
                color: theme.textPrimary,
                cursor: 'pointer',
                background: value?.id === opt.id ? `${theme.accent}18` : 'transparent',
                borderBottom: `1px solid ${theme.border}22`,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = `${theme.accent}12`)}
              onMouseLeave={(e) =>
                (e.currentTarget.style.background =
                  value?.id === opt.id ? `${theme.accent}18` : 'transparent')
              }
            >
              {opt.label}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Main page ────────────────────────────────────────────────────────────────
export default function POPositionsPage() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const user = useAuthStore((s) => s.user)
  const [showAssignModal, setShowAssignModal] = useState(false)
  const [scopeFilter, setScopeFilter] = useState<'all' | 'project' | 'department' | 'branch'>(
    'all',
  )
  const [confirmRemovePosition, setConfirmRemovePosition] = useState<string | null>(null)

  // form state
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeOption | null>(null)
  const [position, setPosition] = useState('')
  const [scopeType, setScopeType] = useState<'none' | 'project' | 'department' | 'branch'>('none')
  const [projectId, setProjectId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [branchId, setBranchId] = useState('')

  function resetForm() {
    setSelectedEmployee(null)
    setPosition('')
    setScopeType('none')
    setProjectId('')
    setDepartmentId('')
    setBranchId('')
  }

  const { data, loading, refetch } = useQuery<GetPoPositionsQuery, GetPoPositionsQueryVariables>(PO_POSITIONS_QUERY, {
    fetchPolicy: 'cache-and-network',
  })

  // load projects + departments + branches for scope dropdowns
  const { data: projectsData } = useQuery<ProjectsQuery, ProjectsQueryVariables>(PROJECTS_QUERY, {
    variables: { limit: 200, includeAll: true },
    skip: !showAssignModal,
  })
  const { data: deptData } = useQuery<DepartmentsQuery, DepartmentsQueryVariables>(DEPARTMENTS_QUERY, { skip: !showAssignModal })
  const { data: branchesData } = useQuery<CompanyBranchesQuery, CompanyBranchesQueryVariables>(COMPANY_BRANCHES_QUERY, {
    variables: { companyId: (user?.companyId) ?? '' },
    skip: !showAssignModal || !user?.companyId,
  })

  const projects = (projectsData?.projects.data ?? []) as {
    id: string
    code: string
    name: string
  }[]
  const departments = (deptData?.departments ?? []) as {
    id: string
    name: string
    is_active: boolean
  }[]
  const branches = (branchesData?.companyBranches ?? []) as {
    id: string
    name: string
    isActive: boolean
  }[]

  const [assignPosition, { loading: assigning }] = useMutation<AssignPoPositionMutation, AssignPoPositionMutationVariables>(ASSIGN_PO_POSITION, {
    onCompleted: () => {
      setShowAssignModal(false)
      resetForm()
      void refetch()
    },
  })

  const [removePosition] = useMutation<RemovePoPositionMutation, RemovePoPositionMutationVariables>(REMOVE_PO_POSITION, {
    onCompleted: () => void refetch(),
  })

  const positions: POPosition[] = data?.poPositions ?? []
  const filtered = positions.filter((p) => {
    if (scopeFilter === 'project') return !!p.projectId
    if (scopeFilter === 'department') return !!p.departmentId
    if (scopeFilter === 'branch') return !!p.branchId
    return true
  })

  const canSubmit =
    !!selectedEmployee &&
    !!position &&
    (scopeType === 'none' ||
      (scopeType === 'project' && !!projectId) ||
      (scopeType === 'department' && !!departmentId) ||
      (scopeType === 'branch' && !!branchId))

  const columns: Column<POPosition>[] = [
    {
      key: 'employeeName',
      header: t('proc.positions.employee'),
      mobilePrimary: true,
      render: (p) => <span style={{ color: theme.textPrimary }}>{p.employeeName}</span>,
    },
    {
      key: 'position',
      header: t('proc.positions.position'),
      mobileSecondary: true,
      render: (p) => (
        <Badge variant={POSITION_VARIANT[p.position] ?? 'neutral'}>
          {PO_POSITIONS.find((pos) => pos.key === p.position)?.label ?? p.position}
        </Badge>
      ),
    },
    {
      key: 'isActive',
      header: t('proc.positions.active'),
      mobilePriority: 1,
      render: (p) => (
        <Badge variant={p.isActive ? 'success' : 'neutral'}>
          {p.isActive ? t('proc.positions.active') : t('proc.positions.inactive')}
        </Badge>
      ),
    },
    {
      key: 'scope',
      header: t('proc.positions.scope'),
      mobilePriority: 2,
      render: (p) => (
        <span style={{ color: theme.textMuted }}>
          {p.projectName
            ? t('proc.positions.project', { projectName: p.projectName })
            : p.departmentName
              ? `Dept: ${p.departmentName}`
              : p.branchName
                ? `Branch: ${p.branchName}`
                : t('proc.positions.companyWide')}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: t('proc.positions.assigned'),
      mobilePriority: 3,
      render: (p) => <span style={{ color: theme.textMuted }}>{p.createdAt.slice(0, 10)}</span>,
    },
    {
      key: 'actions',
      header: '',
      mobileAction: true,
      render: (p) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setConfirmRemovePosition(p.id)
          }}
        >
          {t('proc.positions.remove')}
        </Button>
      ),
    },
  ]

  function handleAssign() {
    if (!selectedEmployee) return
    void assignPosition({
      variables: {
        input: {
          employeeId: selectedEmployee.id,
          position,
          projectId: scopeType === 'project' ? projectId : undefined,
          departmentId: scopeType === 'department' ? departmentId : undefined,
          branchId: scopeType === 'branch' ? branchId : undefined,
        },
      },
    })
  }

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '1200px' }}>
      <PageHeader
        title={t('proc.positions.poPositions')}
        subtitle={t('proc.positions.assignEmployeesToProcurementRolesPer')}
        actions={
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setShowAssignModal(true)
            }}
          >
            {t('proc.positions.assignPosition')}
          </Button>
        }
      />

      <div style={{ display: 'flex', gap: '8px', marginTop: '16px', marginBottom: '16px' }}>
        {(['all', 'project', 'department', 'branch'] as const).map((s) => (
          <button
            key={s}
            onClick={() => {
              setScopeFilter(s)
            }}
            style={{
              padding: '6px 14px',
              borderRadius: '20px',
              border: `1px solid ${theme.border}`,
              cursor: 'pointer',
              fontSize: '12px',
              background: scopeFilter === s ? theme.accent : 'transparent',
              color: scopeFilter === s ? '#fff' : theme.textMuted,
            }}
          >
            {s.charAt(0).toUpperCase() + s.slice(1)}
          </button>
        ))}
      </div>

      <Card>
        <Table
          columns={columns}
          data={filtered}
          rowKey="id"
          loading={loading}
          emptyMessage={t('proc.positions.noPositionsAssigned')}
        />
      </Card>

      {showAssignModal && (
        <Modal
          open={showAssignModal}
          title={t('proc.positions.assignPoPosition')}
          onClose={() => {
            setShowAssignModal(false)
            resetForm()
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', width: '420px' }}>
            {/* Employee */}
            <div>
              <label
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: theme.textMuted,
                  display: 'block',
                  marginBottom: '6px',
                }}
              >
                {t('proc.positions.employee')}
              </label>
              <EmployeeCombobox value={selectedEmployee} onChange={setSelectedEmployee} />
            </div>

            {/* Position */}
            <div>
              <Select field
                label={t('proc.positions.position')}
                value={position}
                onChange={(e) => {
                  setPosition(e.target.value)
                }}
                options={PO_POSITIONS.map((p) => ({ value: p.key, label: p.label }))}
                placeholder={t('proc.positions.selectPosition')}
              />
              {position && (
                <p style={{ fontSize: '12px', color: theme.textMuted, lineHeight: 1.5, marginTop: '6px' }}>
                  {PO_POSITIONS.find((p) => p.key === position)?.description}
                </p>
              )}
            </div>

            {/* Scope */}
            <div>
              <label
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: theme.textMuted,
                  display: 'block',
                  marginBottom: '8px',
                }}
              >
                {t('proc.positions.scope')}
              </label>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                {(['none', 'project', 'department', 'branch'] as const).map((s) => {
                  const labels = {
                    none: t('proc.positions.companyWide'),
                    project: t('proc.positions.project'),
                    department: t('proc.positions.department'),
                    branch: t('proc.positions.branch'),
                  }
                  const active = scopeType === s
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setScopeType(s)
                        setProjectId('')
                        setDepartmentId('')
                        setBranchId('')
                      }}
                      style={{
                        flex: 1,
                        padding: '7px 0',
                        borderRadius: '6px',
                        border: `1px solid ${active ? theme.accent : theme.border}`,
                        background: active ? `${theme.accent}18` : 'transparent',
                        color: active ? theme.accent : theme.textMuted,
                        fontSize: '12px',
                        fontWeight: active ? 600 : 400,
                        cursor: 'pointer',
                      }}
                    >
                      {labels[s]}
                    </button>
                  )
                })}
              </div>

              {scopeType === 'none' && (
                <p style={{ fontSize: '12px', color: theme.textMuted, lineHeight: 1.5 }}>
                  {t('proc.positions.thisEmployeeSRoleWillApply')}
                </p>
              )}

              {scopeType === 'project' && (
                <Select field
                  label=""
                  value={projectId}
                  onChange={(e) => {
                    setProjectId(e.target.value)
                  }}
                  placeholder={t('proc.positions.selectProject')}
                  options={projects.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` }))}
                />
              )}

              {scopeType === 'department' && (
                <Select field
                  label=""
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value)
                  }}
                  placeholder={t('proc.positions.selectDepartment')}
                  options={departments
                    .filter((d) => d.is_active)
                    .map((d) => ({ value: d.id, label: d.name }))}
                />
              )}

              {scopeType === 'branch' && (
                <Select field
                  label=""
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value)
                  }}
                  placeholder={t('proc.positions.selectBranch')}
                  options={branches
                    .filter((b) => b.isActive)
                    .map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
            </div>

            <div
              style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '4px' }}
            >
              <Button
                variant="ghost"
                onClick={() => {
                  setShowAssignModal(false)
                  resetForm()
                }}
              >
                {t('proc.positions.cancel')}
              </Button>
              <Button
                variant="primary"
                loading={assigning}
                disabled={!canSubmit}
                onClick={handleAssign}
              >
                {t('proc.positions.assign')}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={!!confirmRemovePosition}
        onClose={() => {
          setConfirmRemovePosition(null)
        }}
        onConfirm={() => {
          if (confirmRemovePosition)
            void removePosition({ variables: { id: confirmRemovePosition } })
          setConfirmRemovePosition(null)
        }}
        title={t('proc.positions.removePosition')}
        message={t('proc.positions.removeThisPositionAssignmentTheEmployee')}
        confirmLabel={t('proc.positions.remove')}
        confirmVariant="danger"
      />
    </div>
  )
}
