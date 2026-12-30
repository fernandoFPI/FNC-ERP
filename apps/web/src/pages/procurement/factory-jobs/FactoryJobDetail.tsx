import { useState } from 'react'
import { useMutation, useQuery } from '@apollo/client'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  APPROVE_FACTORY_JOB_MUTATION,
  COMPLETE_FACTORY_JOB_MUTATION,
  FACTORY_JOB_QUERY,
  RETURN_FACTORY_JOB_MUTATION,
  type FactoryJobDetailData,
  type FactoryJobRequisitionItem,
} from '../../../graphql/factoryJobs'
import { getRequisitionStatusLabel } from '../../../lib/requisition-constants'
import { usePermission } from '../../../hooks/usePermission'
import { useAuthStore } from '../../../store/authStore'
import { useEntityChanged } from '../../../hooks/useEntityChanged'
import { useToastStore } from '../../../store/toastStore'
import { useTheme } from '../../../theme/ThemeContext'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Badge } from '../../../components/ui/Badge'
import { Card } from '../../../components/ui/Card'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { Modal } from '../../../components/ui/Modal'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Table, type Column } from '../../../components/ui/Table'
import { Textarea } from '../../../components/ui/Textarea'
import type { FactoryJobLineItem, FactoryJobStockUseItem } from '../../../graphql/factoryJobs'
import { factoryJobStatusKey, factoryJobStatusVariant } from './factoryJobStatus'
import { FactoryJobInvoiceCard } from './FactoryJobInvoiceCard'

// An item's own description wins; an empty one falls back to the catalog name (so `||` would be wrong the other way round: it is a real test of emptiness).
function lineName(l: { description: string | null; product_name: string | null }): string {
  if (l.description) return l.description
  if (l.product_name) return l.product_name
  return '—'
}

function errorText(e: unknown, fallback: string): string {
  const m = e instanceof Error ? e.message : ''
  return m || fallback
}

// One factory job: what was asked for, what the factory takes from stock and buys, and the three things the factory's job
// managers decide: accept it, return it to the requester with a reason, or mark it done. Whether the viewer may decide comes
// from the server (caller_can_manage); the requester's people see the same page read only.
export default function FactoryJobDetail() {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const { data, loading, refetch } = useQuery<{ factoryJob: FactoryJobDetailData | null }>(
    FACTORY_JOB_QUERY,
    {
      variables: { id },
      skip: !id,
      fetchPolicy: 'cache-and-network',
    },
  )
  useEntityChanged('requisition', () => void refetch())
  const [confirm, setConfirm] = useState<'approve' | 'done' | null>(null)
  const [returning, setReturning] = useState(false)
  const [reason, setReason] = useState('')
  const [approve, { loading: approving }] = useMutation(APPROVE_FACTORY_JOB_MUTATION)
  const [giveBack, { loading: returningNow }] = useMutation(RETURN_FACTORY_JOB_MUTATION)
  const [complete, { loading: completing }] = useMutation(COMPLETE_FACTORY_JOB_MUTATION)
  const navigate = useNavigate()
  const { can } = usePermission()
  const currentCompanyId = useAuthStore((s) => s.user?.companyId ?? '')

  const job = data?.factoryJob ?? null
  if (!job) {
    return (
      <div>
        <PageHeader title={t('factoryJob.back')} backPath="/procurement/factory-jobs" />
        <Card>
          <div style={{ padding: 24, color: theme.textSecondary }}>
            {loading ? '…' : t('factoryJob.notFound')}
          </div>
        </Card>
      </div>
    )
  }

  const run = async (action: () => Promise<unknown>, doneMessage: string) => {
    try {
      await action()
      addToast({ type: 'success', message: doneMessage })
      setConfirm(null)
      setReturning(false)
      setReason('')
      await refetch()
    } catch (e) {
      addToast({ type: 'error', message: errorText(e, t('factoryJob.loadError')) })
    }
  }

  const statusKey = factoryJobStatusKey(job.status)
  const canDecidePending = job.caller_can_manage && job.status === 'pending_approval'
  const canFinish = job.caller_can_manage && job.status === 'approved'
  const lines = job.lines ?? []
  const stockUse = job.stock_use ?? []
  // The factory raises requisitions for an accepted job (playbook #212): the section is the factory's own, the requester does not see it.
  // Any factory person who may raise a requisition can, not only the job managers; the server checks the job and the permission again.
  const isFactorySide = currentCompanyId !== '' && currentCompanyId === job.factory_company_id
  const canRaise = isFactorySide && job.status === 'approved' && can('procurement.po.edit', 'edit')
  const linked = job.requisitions

  const lineColumns: Column<FactoryJobLineItem>[] = [
    {
      key: 'item',
      header: t('factoryJob.colItem'),
      wrap: true,
      minWidth: '200px',
      mobilePrimary: true,
      render: (l) => lineName(l),
    },
    {
      key: 'qty',
      header: t('factoryJob.colQty'),
      render: (l) => `${Number(l.qty)} ${l.uom ?? ''}`,
    },
  ]
  const requisitionColumns: Column<FactoryJobRequisitionItem>[] = [
    {
      key: 'number',
      header: t('factoryJob.colRequisition'),
      mobilePrimary: true,
      render: (r) => (
        <Link to={`/procurement/requisitions/${r.id}`} style={{ color: theme.accentSolid }}>
          {r.requisition_number}
        </Link>
      ),
    },
    {
      key: 'status',
      header: t('factoryJob.colStatus'),
      render: (r) => <Badge variant="neutral">{getRequisitionStatusLabel(r.status)}</Badge>,
    },
    { key: 'lines', header: t('factoryJob.colLines'), render: (r) => String(r.line_count) },
  ]
  const useColumns: Column<FactoryJobStockUseItem>[] = [
    {
      key: 'item',
      header: t('factoryJob.colItem'),
      wrap: true,
      minWidth: '200px',
      mobilePrimary: true,
      render: (u) => u.description ?? '—',
    },
    {
      key: 'qty',
      header: t('factoryJob.colQty'),
      render: (u) => `${Number(u.qty)} ${u.uom ?? ''}`,
    },
    {
      key: 'cost',
      header: t('factoryJob.colUnitCost'),
      render: (u) => `${Number(u.unit_cost)} ${u.currency_code}`,
    },
    {
      key: 'shelf',
      header: t('factoryJob.colShelf'),
      render: (u) => u.source_location_name ?? '—',
    },
  ]

  const fact = (label: string, value: React.ReactNode) => (
    <div style={{ minWidth: 160 }}>
      <div style={{ fontSize: 12, color: theme.textSecondary }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 600, color: theme.textPrimary }}>{value ?? '—'}</div>
    </div>
  )

  return (
    <div>
      <PageHeader
        title={job.job_number}
        subtitle={job.requester_company_name ?? undefined}
        backPath="/procurement/factory-jobs"
        backLabel={t('factoryJob.back')}
        status={
          <Badge variant={factoryJobStatusVariant(job.status)}>
            {statusKey ? t(statusKey) : job.status}
          </Badge>
        }
        actions={
          <>
            {canDecidePending && (
              <>
                <ActionButton
                  variant="outline"
                  onClick={() => {
                    setReturning(true)
                  }}
                >
                  {t('factoryJob.returnJob')}
                </ActionButton>
                <ActionButton
                  variant="solid"
                  onClick={() => {
                    setConfirm('approve')
                  }}
                >
                  {t('factoryJob.approve')}
                </ActionButton>
              </>
            )}
            {canFinish && (
              <ActionButton
                variant="solid"
                onClick={() => {
                  setConfirm('done')
                }}
              >
                {t('factoryJob.markDone')}
              </ActionButton>
            )}
          </>
        }
      />
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, padding: 16 }}>
          {fact(t('factoryJob.requester'), job.requester_company_name)}
          {fact(
            t('factoryJob.project'),
            job.project_code ? `${job.project_code} · ${job.project_name ?? ''}` : null,
          )}
          {fact(
            t('factoryJob.requisition'),
            job.requisition_number ? (
              <Link
                to={`/procurement/requisitions/${job.requisition_id}`}
                style={{ color: theme.accentSolid }}
              >
                {job.requisition_number}
              </Link>
            ) : null,
          )}
          {job.decided_by_name && fact(t('factoryJob.decidedBy'), job.decided_by_name)}
          {job.done_by_name && fact(t('factoryJob.doneBy'), job.done_by_name)}
        </div>
        {job.reason && (
          <div style={{ padding: '0 16px 16px' }}>
            <div style={{ fontSize: 12, color: theme.textSecondary }}>
              {t('factoryJob.purpose')}
            </div>
            <div style={{ fontSize: 14, color: theme.textPrimary, whiteSpace: 'pre-wrap' }}>
              {job.reason}
            </div>
          </div>
        )}
        {job.status === 'returned' && job.returned_reason && (
          <div style={{ padding: '0 16px 16px', color: theme.danger, fontSize: 14 }}>
            {t('factoryJob.returnedReason', { reason: job.returned_reason })}
          </div>
        )}
        {!job.caller_can_manage && job.status === 'pending_approval' && (
          <div style={{ padding: '0 16px 16px', color: theme.textSecondary, fontSize: 13 }}>
            {t('factoryJob.waitingNote')}
          </div>
        )}
        {!job.caller_can_manage && (
          <div style={{ padding: '0 16px 16px', color: theme.textSecondary, fontSize: 13 }}>
            {t('factoryJob.readOnly')}
          </div>
        )}
      </Card>
      {/* A job carries no lines of its own (its purpose says what is to be made); only a job made before that still lists some */}
      {lines.length > 0 && (
        <>
          <div style={{ height: 16 }} />
          <Card>
            <div style={{ padding: '12px 16px', fontWeight: 600, color: theme.textPrimary }}>
              {t('factoryJob.linesHeading')}
            </div>
            <Table columns={lineColumns} data={lines} mobileCard />
          </Card>
        </>
      )}
      {isFactorySide && (job.status === 'approved' || job.status === 'done') && (
        <>
          <div style={{ height: 16 }} />
          <Card>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: '12px 16px',
              }}
            >
              <div style={{ fontWeight: 600, color: theme.textPrimary }}>
                {t('factoryJob.requisitionsHeading')}
              </div>
              {canRaise && (
                <ActionButton
                  variant="solid"
                  size="sm"
                  onClick={() => {
                    navigate(`/procurement/requisitions/new?factoryJobId=${job.id}`)
                  }}
                >
                  {t('factoryJob.raiseRequisition')}
                </ActionButton>
              )}
            </div>
            {linked.length === 0 ? (
              <div style={{ padding: '0 16px 16px', color: theme.textSecondary, fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>{t('factoryJob.noRequisitions')}</div>
                {job.status === 'approved' && <div>{t('factoryJob.noRequisitionsHint')}</div>}
              </div>
            ) : (
              <Table columns={requisitionColumns} data={linked} mobileCard />
            )}
          </Card>
        </>
      )}
      {stockUse.length > 0 && (
        <>
          <div style={{ height: 16 }} />
          <Card>
            <div style={{ padding: '12px 16px', fontWeight: 600, color: theme.textPrimary }}>
              {t('factoryJob.stockHeading')}
            </div>
            <Table columns={useColumns} data={stockUse} mobileCard />
          </Card>
        </>
      )}
      {job.invoice && (
        <>
          <div style={{ height: 16 }} />
          <FactoryJobInvoiceCard
            key={`${job.invoice.id}-${job.invoice.status}-${job.invoice.markup_pct ?? ''}`}
            invoice={job.invoice}
            onChanged={() => refetch()}
          />
        </>
      )}
      <ConfirmDialog
        open={confirm === 'approve'}
        title={t('factoryJob.approveTitle')}
        message={t('factoryJob.approveMessage')}
        confirmLabel={t('factoryJob.approve')}
        loading={approving}
        onClose={() => {
          setConfirm(null)
        }}
        onConfirm={() =>
          void run(() => approve({ variables: { id: job.id } }), t('factoryJob.toastApproved'))
        }
      />
      <ConfirmDialog
        open={confirm === 'done'}
        title={t('factoryJob.doneTitle')}
        message={t('factoryJob.doneMessage')}
        confirmLabel={t('factoryJob.markDone')}
        loading={completing}
        onClose={() => {
          setConfirm(null)
        }}
        onConfirm={() =>
          void run(() => complete({ variables: { id: job.id } }), t('factoryJob.toastDone'))
        }
      />
      <Modal
        open={returning}
        onClose={() => {
          if (!returningNow) setReturning(false)
        }}
        title={t('factoryJob.returnTitle')}
        size="sm"
        footer={
          <>
            <ActionButton
              variant="outline"
              onClick={() => {
                setReturning(false)
              }}
              disabled={returningNow}
            >
              {t('ui.confirm.cancel')}
            </ActionButton>
            <ActionButton
              variant="danger"
              loading={returningNow}
              disabled={!reason.trim()}
              onClick={() =>
                void run(
                  () => giveBack({ variables: { id: job.id, reason: reason.trim() } }),
                  t('factoryJob.toastReturned'),
                )
              }
            >
              {t('factoryJob.returnConfirm')}
            </ActionButton>
          </>
        }
      >
        <Textarea
          field
          label={t('factoryJob.returnReason')}
          placeholder={t('factoryJob.returnPlaceholder')}
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
          }}
          rows={4}
        />
      </Modal>
    </div>
  )
}
