import { Trans, useTranslation } from 'react-i18next'
import { useState, useEffect, useRef } from 'react'
import { parseRetentionDaysText, retentionDaysText } from '../../../lib/retentionDays'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation } from '@apollo/client'
import {
  PROJECT_CONTRACT_QUERY,
  CREATE_PROJECT_CONTRACT,
  UPDATE_PROJECT_CONTRACT,
  PROJECTS_QUERY,
  CREATE_CONTRACT_MILESTONE,
  UPDATE_CONTRACT_MILESTONE,
  DELETE_CONTRACT_MILESTONE,
} from '../../../graphql/projects'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import { Input } from '../../../components/ui/Input'
import { Button } from '../../../components/ui/Button'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { useToastStore } from '../../../store/toastStore'
import { useTheme } from '../../../theme/ThemeContext'
import { SearchableSelect } from '../../../components/ui/SearchableSelect'
import { LineItemEditor, type LineItemField } from '../../../components/ui/LineItemEditor'
import { useBreakpoint } from '../../../hooks/useBreakpoint'
import {
  CONTRACT_BILLING_METHODS,
  DEFAULT_CONTRACT_BILLING_METHOD,
} from '../../../lib/contractBilling'
import type { CreateContractMilestoneMutation, CreateContractMilestoneMutationVariables, CreateProjectContractMutation, CreateProjectContractMutationVariables, DeleteContractMilestoneMutation, DeleteContractMilestoneMutationVariables, ProjectContractQuery, ProjectContractQueryVariables, ProjectsQuery, ProjectsQueryVariables, UpdateContractMilestoneMutation, UpdateContractMilestoneMutationVariables, UpdateProjectContractMutation, UpdateProjectContractMutationVariables } from '../../../graphql/generated'

const CURRENCIES = [
  { value: 'IQD', label: 'IQD' },
  { value: 'USD', label: 'USD' },
  { value: 'EUR', label: 'EUR' },
  { value: 'GBP', label: 'GBP' },
  { value: 'AED', label: 'AED' },
  { value: 'SAR', label: 'SAR' },
  { value: 'TRY', label: 'TRY' },
]

interface MilestoneRow {
  id?: string
  name: string
  sequence: string
  billableAmount: string
  currencyCode: string
  status?: string
}

const BLANK_MILESTONE: MilestoneRow = {
  name: '',
  sequence: '',
  billableAmount: '',
  currencyCode: 'IQD',
}

export default function ContractForm() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const urlProjectId = searchParams.get('projectId') ?? ''
  const isEdit = !!id
  const addToast = useToastStore((s) => s.addToast)
  const { theme } = useTheme()
  const { isPhone } = useBreakpoint()

  const [selectedProjectId, setSelectedProjectId] = useState(urlProjectId)
  const [projectError, setProjectError] = useState('')
  const [projectSearch, setProjectSearch] = useState('')
  const [projectOpen, setProjectOpen] = useState(false)
  const projectRef = useRef<HTMLDivElement>(null)

  // Milestone state
  const [milestones, setMilestones] = useState<MilestoneRow[]>([])
  const [newMilestone, setNewMilestone] = useState<MilestoneRow>({ ...BLANK_MILESTONE })
  const [confirmDeleteMilestone, setConfirmDeleteMilestone] = useState<string | null>(null)
  const [savingMilestoneId, setSavingMilestoneId] = useState<string | null>(null)
  const [addingMilestone, setAddingMilestone] = useState(false)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (projectRef.current && !projectRef.current.contains(e.target as Node))
        setProjectOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => {
      document.removeEventListener('mousedown', handler)
    }
  }, [])

  const { data: projectsData } = useQuery<ProjectsQuery, ProjectsQueryVariables>(PROJECTS_QUERY, {
    variables: { limit: 200 },
    skip: isEdit || !!urlProjectId,
    fetchPolicy: 'cache-and-network',
  })
  const projectOptions: { id: string; name: string; code: string }[] =
    projectsData?.projects.data ?? []

  const [form, setForm] = useState({
    contractName: '',
    clientName: '',
    contractValue: '',
    currencyCode: 'IQD',
    defaultBillingMethod: DEFAULT_CONTRACT_BILLING_METHOD,
    defaultMarginPct: '0',
    retentionDueDays: '',
    status: 'draft',
  })

  const { data, refetch } = useQuery<ProjectContractQuery, ProjectContractQueryVariables>(PROJECT_CONTRACT_QUERY, {
    variables: { id: id ?? '' },
    skip: !isEdit,
    fetchPolicy: 'cache-and-network',
  })
  const [createContract, { loading: creating }] = useMutation<CreateProjectContractMutation, CreateProjectContractMutationVariables>(CREATE_PROJECT_CONTRACT)
  const [updateContract, { loading: updating }] = useMutation<UpdateProjectContractMutation, UpdateProjectContractMutationVariables>(UPDATE_PROJECT_CONTRACT)
  const [createMilestone] = useMutation<CreateContractMilestoneMutation, CreateContractMilestoneMutationVariables>(CREATE_CONTRACT_MILESTONE)
  const [updateMilestone] = useMutation<UpdateContractMilestoneMutation, UpdateContractMilestoneMutationVariables>(UPDATE_CONTRACT_MILESTONE)
  const [deleteMilestone] = useMutation<DeleteContractMilestoneMutation, DeleteContractMilestoneMutationVariables>(DELETE_CONTRACT_MILESTONE)

  useEffect(() => {
    const c = data?.projectContract
    if (c) {
      setForm({
        contractName: c.contractName,
        clientName: c.clientName,
        contractValue: String(c.contractValue),
        currencyCode: c.currencyCode,
        defaultBillingMethod: c.defaultBillingMethod,
        defaultMarginPct: String(c.defaultMarginPct),
        retentionDueDays: retentionDaysText(c.retentionDueDays),
        status: c.status,
      })
      const loaded: MilestoneRow[] = c.milestones.map((m: Record<string, unknown>) => ({
        id: String(m.id),
        name: String(m.name ?? ''),
        sequence: String(m.sequence ?? '0'),
        billableAmount: String(m.billableAmount ?? '0'),
        currencyCode: String(m.currencyCode ?? 'IQD'),
        status: String(m.status ?? 'pending'),
      }))
      setMilestones(loaded)
    }
  }, [data])

  const selectStyle: React.CSSProperties = {
    width: '100%',
    background: theme.bgSurface,
    color: theme.textPrimary,
    border: `1px solid ${theme.border}`,
    borderRadius: '6px',
    padding: '8px 12px',
    fontSize: '13px',
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isEdit && !selectedProjectId) {
      setProjectError(t('proj.contractForm.pleaseSelectAProject'))
      return
    }
    setProjectError('')
    const retentionDueDays = parseRetentionDaysText(form.retentionDueDays)
    if (retentionDueDays === undefined) return
    const input = {
      ...form,
      contractValue: parseFloat(form.contractValue) || 0,
      defaultMarginPct: parseFloat(form.defaultMarginPct) || 0,
      retentionDueDays,
    }
    try {
      if (isEdit) {
        await updateContract({ variables: { id, input } })
        addToast({ type: 'success', message: t('proj.contractForm.contractUpdated') })
        navigate(`/projects/contracts/${id}`)
      } else {
        const res = await createContract({ variables: { projectId: selectedProjectId, input } })
        if (!res.data?.createProjectContract) {
          addToast({ type: 'error', message: t('proj.contractForm.contractCreationDidNotReturnA') })
          return
        }
        addToast({ type: 'success', message: t('proj.contractForm.contractCreated') })
        navigate(`/projects/contracts/${res.data.createProjectContract.id}`)
      }
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    }
  }

  async function handleAddMilestone() {
    if (!newMilestone.name.trim() || !newMilestone.billableAmount) {
      addToast({ type: 'error', message: t('proj.contractForm.nameAndBillableAmountAreRequired') })
      return
    }
    setAddingMilestone(true)
    try {
      await createMilestone({
        variables: {
          contractId: id ?? '',
          input: {
            name: newMilestone.name.trim(),
            sequence: parseFloat(newMilestone.sequence) || 0,
            billableAmount: parseFloat(newMilestone.billableAmount),
            currencyCode: newMilestone.currencyCode,
          },
        },
      })
      addToast({ type: 'success', message: t('proj.contractForm.milestoneAdded') })
      setNewMilestone({ ...BLANK_MILESTONE })
      await refetch()
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    } finally {
      setAddingMilestone(false)
    }
  }

  async function handleSaveMilestone(m: MilestoneRow) {
    if (!m.id) return
    setSavingMilestoneId(m.id)
    try {
      await updateMilestone({
        variables: {
          id: m.id,
          input: {
            name: m.name,
            sequence: parseFloat(m.sequence) || 0,
            billableAmount: parseFloat(m.billableAmount),
            currencyCode: m.currencyCode,
          },
        },
      })
      addToast({ type: 'success', message: t('proj.contractForm.milestoneSaved') })
      await refetch()
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    } finally {
      setSavingMilestoneId(null)
    }
  }

  async function handleDeleteMilestone(milestoneId: string) {
    try {
      await deleteMilestone({ variables: { id: milestoneId } })
      addToast({ type: 'success', message: t('proj.contractForm.milestoneRemoved') })
      await refetch()
    } catch (err) {
      addToast({ type: 'error', message: (err as Error).message })
    }
  }

  const statusBadge = (status: string) => {
    const colors: Record<string, { bg: string; text: string }> = {
      pending: { bg: `${theme.accent}20`, text: theme.accent },
      reached: { bg: '#10b98120', text: '#10b981' },
      invoiced: { bg: '#0ea5e920', text: '#0ea5e9' },
      cancelled: { bg: '#ef444420', text: '#ef4444' },
    }
    const c = colors[status] ?? colors.pending
    return (
      <span
        style={{
          fontSize: '11px',
          fontWeight: 600,
          padding: '2px 8px',
          borderRadius: '4px',
          background: c.bg,
          color: c.text,
          textTransform: 'capitalize',
        }}
      >
        {status}
      </span>
    )
  }

  const milestoneFields: LineItemField<MilestoneRow>[] = [
    {
      key: 'sequence',
      label: '#',
      width: '50px',
      render: (m, idx) => {
        const isPending = !m.status || m.status === 'pending'
        return isPending ? (
          <input
            type="number"
            step="0.01"
            value={m.sequence}
            onChange={(e) => {
              setMilestones((ms) =>
                ms.map((x, i) => (i === idx ? { ...x, sequence: e.target.value } : x)),
              )
            }}
            style={{ ...selectStyle, padding: '4px 6px' }}
          />
        ) : (
          <span style={{ fontFamily: 'monospace', color: theme.textMuted }}>{m.sequence}</span>
        )
      },
    },
    {
      key: 'name',
      label: t('proj.contractForm.name'),
      render: (m, idx) => {
        const isPending = !m.status || m.status === 'pending'
        return isPending ? (
          <input
            value={m.name}
            onChange={(e) => {
              setMilestones((ms) =>
                ms.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
              )
            }}
            style={{ ...selectStyle, padding: '4px 8px' }}
          />
        ) : (
          <span>{m.name}</span>
        )
      },
    },
    {
      key: 'billableAmount',
      label: t('proj.contractForm.amount'),
      width: '160px',
      render: (m, idx) => {
        const isPending = !m.status || m.status === 'pending'
        return isPending ? (
          <input
            type="number"
            step="0.01"
            value={m.billableAmount}
            onChange={(e) => {
              setMilestones((ms) =>
                ms.map((x, i) => (i === idx ? { ...x, billableAmount: e.target.value } : x)),
              )
            }}
            style={{ ...selectStyle, padding: '4px 8px' }}
          />
        ) : (
          <span style={{ fontFamily: 'monospace' }}>
            {parseFloat(m.billableAmount).toLocaleString()}
          </span>
        )
      },
    },
    {
      key: 'currencyCode',
      label: t('proj.contractForm.currency'),
      width: '90px',
      render: (m, idx) => {
        const isPending = !m.status || m.status === 'pending'
        return isPending ? (
          <select
            value={m.currencyCode}
            onChange={(e) => {
              setMilestones((ms) =>
                ms.map((x, i) => (i === idx ? { ...x, currencyCode: e.target.value } : x)),
              )
            }}
            style={{ ...selectStyle, padding: '4px 8px' }}
          >
            {CURRENCIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        ) : (
          <span style={{ fontFamily: 'monospace' }}>{m.currencyCode}</span>
        )
      },
    },
    {
      key: 'status',
      label: t('proj.contractForm.status'),
      width: '90px',
      render: (m) => statusBadge(m.status ?? 'pending'),
    },
    {
      key: 'actions',
      label: '',
      width: '120px',
      render: (m) => {
        const isPending = !m.status || m.status === 'pending'
        return (
          isPending && (
            <div style={{ display: 'flex', gap: '6px' }}>
              <Button
                variant="ghost"
                size="sm"
                loading={savingMilestoneId === m.id}
                onClick={() => void handleSaveMilestone(m)}
              >
                {t('proj.contractForm.save')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (!m.id) return
                  setConfirmDeleteMilestone(m.id)
                }}
                style={{ color: '#ef4444' }}
              >
                {t('proj.contractForm.delete')}
              </Button>
            </div>
          )
        )
      },
    },
  ]

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '960px' }}>
      <PageHeader title={isEdit ? t('proj.contractForm.editContract') : t('proj.contractForm.newContract')} subtitle={t('proj.contractForm.projectContract')} />

      <Card style={{ marginTop: '20px' }}>
        <form
          onSubmit={(...args: Parameters<typeof handleSubmit>) => void handleSubmit(...args)}
          style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '24px' }}
        >
          {!isEdit && !urlProjectId && (
            <div ref={projectRef}>
              <label
                style={{
                  display: 'block',
                  fontSize: '12px',
                  color: projectError ? '#ef4444' : theme.textSecondary,
                  marginBottom: '4px',
                  fontWeight: 500,
                }}
              >
                {t('proj.contractForm.project')}
                {projectError && (
                  <span style={{ marginInlineStart: '6px', fontWeight: 400 }}>{projectError}</span>
                )}
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  value={
                    selectedProjectId
                      ? (() => {
                          const p = projectOptions.find((o) => o.id === selectedProjectId)
                          return p ? `${p.code} — ${p.name}` : ''
                        })()
                      : projectSearch
                  }
                  placeholder={t('proj.contractForm.searchProjects')}
                  onFocus={() => {
                    setProjectOpen(true)
                  }}
                  onChange={(e) => {
                    setProjectSearch(e.target.value)
                    setSelectedProjectId('')
                    setProjectOpen(true)
                    setProjectError('')
                  }}
                  onClick={() => {
                    setProjectOpen(true)
                  }}
                  style={{
                    ...selectStyle,
                    cursor: 'text',
                    paddingInlineEnd: '28px',
                    borderColor: projectError ? '#ef4444' : undefined,
                  }}
                />
                <span
                  style={{
                    position: 'absolute',
                    insetInlineEnd: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    pointerEvents: 'none',
                    color: theme.textMuted,
                    fontSize: '11px',
                  }}
                >
                  ▾
                </span>
                {projectOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 2px)',
                      left: 0,
                      right: 0,
                      background: theme.bgSurface,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '6px',
                      boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                      zIndex: 100,
                      maxHeight: '260px',
                      overflowY: 'auto',
                    }}
                  >
                    <div style={{ padding: '8px' }}>
                      <input
                        autoFocus
                        value={projectSearch}
                        onChange={(e) => {
                          setProjectSearch(e.target.value)
                          setSelectedProjectId('')
                        }}
                        placeholder={t('proj.contractForm.typeToSearch')}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          borderRadius: '5px',
                          border: `1px solid ${theme.border}`,
                          background: theme.bgCanvas,
                          color: theme.textPrimary,
                          fontSize: '13px',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                    {projectOptions
                      .filter(
                        (p) =>
                          !projectSearch ||
                          `${p.code} ${p.name}`.toLowerCase().includes(projectSearch.toLowerCase()),
                      )
                      .map((p) => (
                        <div
                          key={p.id}
                          onMouseDown={() => {
                            setSelectedProjectId(p.id)
                            setProjectSearch('')
                            setProjectOpen(false)
                            setProjectError('')
                          }}
                          style={{
                            padding: '8px 14px',
                            cursor: 'pointer',
                            fontSize: '13px',
                            color: p.id === selectedProjectId ? theme.accent : theme.textPrimary,
                            background:
                              p.id === selectedProjectId ? `${theme.accent}15` : 'transparent',
                          }}
                          onMouseEnter={(e) =>
                            (e.currentTarget.style.background = `${theme.accent}10`)
                          }
                          onMouseLeave={(e) =>
                            (e.currentTarget.style.background =
                              p.id === selectedProjectId ? `${theme.accent}15` : 'transparent')
                          }
                        >
                          <span
                            style={{
                              fontFamily: 'monospace',
                              fontSize: '12px',
                              color: theme.textMuted,
                              marginInlineEnd: '8px',
                            }}
                          >
                            {p.code}
                          </span>
                          {p.name}
                        </div>
                      ))}
                    {projectOptions.filter(
                      (p) =>
                        !projectSearch ||
                        `${p.code} ${p.name}`.toLowerCase().includes(projectSearch.toLowerCase()),
                    ).length === 0 && (
                      <div
                        style={{ padding: '12px 14px', fontSize: '13px', color: theme.textMuted }}
                      >
                        {t('proj.contractForm.noProjectsFound')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <Input field
            label={t('proj.contractForm.contractName')}
            value={form.contractName}
            onChange={(e) => {
              setForm((f) => ({ ...f, contractName: e.target.value }))
            }}
            required
          />
          <Input field
            label={t('proj.contractForm.clientName')}
            value={form.clientName}
            onChange={(e) => {
              setForm((f) => ({ ...f, clientName: e.target.value }))
            }}
            required
          />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isPhone ? '1fr' : '2fr 1fr',
              gap: '12px',
            }}
          >
            <Input field
              label={t('proj.contractForm.contractValue')}
              type="number"
              step="0.01"
              value={form.contractValue}
              onChange={(e) => {
                setForm((f) => ({ ...f, contractValue: e.target.value }))
              }}
              required
            />
            <div>
              <SearchableSelect field
                label={t('proj.contractForm.currency')}
                value={form.currencyCode}
                onChange={(v) => {
                  setForm((f) => ({ ...f, currencyCode: v }))
                }}
                options={CURRENCIES}
              />
            </div>
          </div>

          <div>
            <SearchableSelect field
              label={t('proj.contractForm.defaultBillingMethod')}
              value={form.defaultBillingMethod}
              onChange={(v) => {
                setForm((f) => ({ ...f, defaultBillingMethod: v }))
              }}
              options={CONTRACT_BILLING_METHODS}
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
            }}
          >
            <Input field
              label={t('proj.contractForm.defaultMargin')}
              type="number"
              step="0.1"
              value={form.defaultMarginPct}
              onChange={(e) => {
                setForm((f) => ({ ...f, defaultMarginPct: e.target.value }))
              }}
            />
            <div>
              <Input
                field
                label={t('proj.detail.retentionDueDays')}
                type="number"
                min="0"
                max="3650"
                step="1"
                placeholder="365"
                value={form.retentionDueDays}
                onChange={(e) => {
                  setForm((f) => ({ ...f, retentionDueDays: e.target.value }))
                }}
                error={
                  parseRetentionDaysText(form.retentionDueDays) === undefined
                    ? t('proj.detail.retentionDueDaysInvalid')
                    : undefined
                }
              />
              <div style={{ fontSize: '12px', color: theme.textSecondary, marginTop: '6px' }}>
                {t('proj.detail.retentionDueDaysHint')}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                navigate(-1)
              }}
            >
              {t('proj.contractForm.cancel')}
            </Button>
            <Button variant="primary" type="submit" loading={creating || updating}>
              {isEdit ? t('proj.contractForm.save') : t('proj.contractForm.create')}
            </Button>
          </div>
        </form>
      </Card>

      {/* Milestones section — only available when editing an existing contract */}
      {isEdit && (
        <Card style={{ marginTop: '20px' }}>
          <div style={{ padding: '20px 24px' }}>
            <div style={{ marginBottom: '16px' }}>
              <h3
                style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: theme.textPrimary }}
              >
                {t('proj.contractForm.milestones')}
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '12px', color: theme.textMuted }}><Trans i18nKey="proj.contractForm.definePaymentMilestonesForMilestoneBased" values={{ t: t('proj.contractForm.pending') }} components={[<strong />]} /></p>
            </div>

            {/* Existing milestones */}
            {milestones.length > 0 && (
              <div style={{ marginBottom: '20px' }}>
                <LineItemEditor
                  fields={milestoneFields}
                  rows={milestones}
                  rowKey={(m, idx) => m.id ?? String(idx)}
                />
              </div>
            )}

            {/* Add new milestone row */}
            <div
              style={{
                background: theme.bgCanvas,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '16px',
              }}
            >
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: theme.textSecondary,
                  marginBottom: '12px',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}
              >
                {t('proj.contractForm.addMilestone')}
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: isPhone ? '1fr' : '60px 1fr 150px 100px auto',
                  gap: '10px',
                  alignItems: isPhone ? 'stretch' : 'flex-end',
                }}
              >
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '11px',
                      color: theme.textMuted,
                      marginBottom: '4px',
                    }}
                  >
                    {t('proj.contractForm.seq')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0"
                    value={newMilestone.sequence}
                    onChange={(e) => {
                      setNewMilestone((m) => ({ ...m, sequence: e.target.value }))
                    }}
                    style={{ ...selectStyle, padding: '7px 8px' }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '11px',
                      color: theme.textMuted,
                      marginBottom: '4px',
                    }}
                  >
                    {t('proj.contractForm.name2')}
                  </label>
                  <input
                    placeholder={t('proj.contractForm.milestoneName')}
                    value={newMilestone.name}
                    onChange={(e) => {
                      setNewMilestone((m) => ({ ...m, name: e.target.value }))
                    }}
                    style={{ ...selectStyle, padding: '7px 10px' }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '11px',
                      color: theme.textMuted,
                      marginBottom: '4px',
                    }}
                  >
                    {t('proj.contractForm.billableAmount')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={newMilestone.billableAmount}
                    onChange={(e) => {
                      setNewMilestone((m) => ({ ...m, billableAmount: e.target.value }))
                    }}
                    style={{ ...selectStyle, padding: '7px 8px' }}
                  />
                </div>
                <div>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '11px',
                      color: theme.textMuted,
                      marginBottom: '4px',
                    }}
                  >
                    {t('proj.contractForm.currency')}
                  </label>
                  <select
                    value={newMilestone.currencyCode}
                    onChange={(e) => {
                      setNewMilestone((m) => ({ ...m, currencyCode: e.target.value }))
                    }}
                    style={{ ...selectStyle, padding: '7px 8px' }}
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={addingMilestone}
                    onClick={(...args: Parameters<typeof handleAddMilestone>) => void handleAddMilestone(...args)}
                    style={{ marginTop: '19px' }}
                  >
                    {t('proj.contractForm.add')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={!!confirmDeleteMilestone}
        title={t('proj.contractForm.deleteMilestone')}
        message={t('proj.contractForm.removeThisMilestoneThisCannotBe')}
        confirmLabel={t('proj.contractForm.delete')}
        confirmVariant="danger"
        onConfirm={() => void (async () => {
          if (confirmDeleteMilestone) await handleDeleteMilestone(confirmDeleteMilestone)
          setConfirmDeleteMilestone(null)
        })()}
        onCancel={() => {
          setConfirmDeleteMilestone(null)
        }}
      />
    </div>
  )
}
