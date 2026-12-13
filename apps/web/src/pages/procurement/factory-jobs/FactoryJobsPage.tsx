import { useMemo, useState } from 'react'
import { useQuery } from '@apollo/client'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FACTORY_JOBS_QUERY, type FactoryJobListItem } from '../../../graphql/factoryJobs'
import { useEntityChanged } from '../../../hooks/useEntityChanged'
import { Badge } from '../../../components/ui/Badge'
import { Card } from '../../../components/ui/Card'
import { Table, type Column } from '../../../components/ui/Table'
import {
  EmptyState,
  KpiRow,
  KpiTile,
  PageTitle,
  SearchBox,
} from '../../../components/procurement/ListKit'
import { factoryJobStatusKey, factoryJobStatusVariant } from './factoryJobStatus'

// The factory's jobs: what other companies asked it to make, once the requester has approved. A tile filters by status.
export default function FactoryJobsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [status, setStatus] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const { data, loading, refetch } = useQuery<{ factoryJobs: FactoryJobListItem[] }>(
    FACTORY_JOBS_QUERY,
    {
      fetchPolicy: 'cache-and-network',
    },
  )
  useEntityChanged('requisition', () => void refetch())
  const jobs = useMemo(() => data?.factoryJobs ?? [], [data])
  const count = (s: string) => jobs.filter((j) => j.status === s).length
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return jobs.filter(
      (j) =>
        (!status || j.status === status) &&
        (!q ||
          [
            j.job_number,
            j.requisition_number,
            j.requester_company_name,
            j.project_code,
            j.project_name,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q)),
    )
  }, [jobs, status, search])
  const toggle = (s: string) => {
    setStatus((cur) => (cur === s ? null : s))
  }

  const columns: Column<FactoryJobListItem>[] = [
    { key: 'job_number', header: t('factoryJob.colJob'), mobilePrimary: true },
    {
      key: 'requisition_number',
      header: t('factoryJob.colRequisition'),
      render: (j) => j.requisition_number ?? '—',
    },
    {
      key: 'requester_company_name',
      header: t('factoryJob.colRequester'),
      render: (j) => j.requester_company_name ?? '—',
    },
    {
      key: 'project',
      header: t('factoryJob.colProject'),
      render: (j) => (j.project_code ? `${j.project_code} · ${j.project_name ?? ''}` : '—'),
    },
    {
      key: 'status',
      header: t('factoryJob.colStatus'),
      mobileSecondary: true,
      render: (j) => {
        const key = factoryJobStatusKey(j.status)
        return <Badge variant={factoryJobStatusVariant(j.status)}>{key ? t(key) : j.status}</Badge>
      },
    },
    {
      key: 'created_at',
      header: t('factoryJob.colCreated'),
      render: (j) => j.created_at.slice(0, 10),
    },
  ]

  return (
    <div>
      <PageTitle
        icon="building"
        title={t('factoryJob.title')}
        subtitle={t('factoryJob.subtitle')}
      />
      <KpiRow>
        <KpiTile
          tone="warning"
          icon="clock"
          label={t('factoryJob.waiting')}
          value={count('pending_approval')}
          sub=""
          active={status === 'pending_approval'}
          onClick={() => {
            toggle('pending_approval')
          }}
        />
        <KpiTile
          tone="info"
          icon="truck"
          label={t('factoryJob.inProgress')}
          value={count('approved')}
          sub=""
          active={status === 'approved'}
          onClick={() => {
            toggle('approved')
          }}
        />
        <KpiTile
          tone="success"
          icon="check"
          label={t('factoryJob.done')}
          value={count('done')}
          sub=""
          active={status === 'done'}
          onClick={() => {
            toggle('done')
          }}
        />
        <KpiTile
          tone="danger"
          icon="x"
          label={t('factoryJob.returned')}
          value={count('returned')}
          sub=""
          active={status === 'returned'}
          onClick={() => {
            toggle('returned')
          }}
        />
      </KpiRow>
      <div style={{ margin: '12px 0' }}>
        <SearchBox value={search} onChange={setSearch} placeholder={t('factoryJob.search')} />
      </div>
      <Card>
        {!loading && shown.length === 0 ? (
          <EmptyState
            icon="building"
            title={t('factoryJob.empty')}
            hint={t('factoryJob.emptyHint')}
          />
        ) : (
          <Table
            columns={columns}
            data={shown}
            loading={loading && jobs.length === 0}
            onRowClick={(j) => {
              navigate(`/procurement/factory-jobs/${j.id}`)
            }}
            mobileCard
          />
        )}
      </Card>
    </div>
  )
}
