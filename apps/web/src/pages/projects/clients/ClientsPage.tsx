// Projects > Clients: the one shared list of clients for the whole group (playbook #189).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@apollo/client'
import { CLIENTS_QUERY } from '../../../graphql/clients'
import { useTheme } from '../../../theme/ThemeContext'
import { usePermission } from '../../../hooks/usePermission'
import { PageHeader } from '../../../components/ui/PageHeader'
import { Card } from '../../../components/ui/Card'
import { FilterBar } from '../../../components/ui/FilterBar'
import { Checkbox } from '../../../components/ui/Checkbox'
import { Badge } from '../../../components/ui/Badge'
import { ActionButton } from '../../../components/ui/ActionButton'
import { Table, type Column } from '../../../components/ui/Table'
import { clientMatchesSearch, type ClientRecord } from '../../../lib/clients'

export default function ClientsPage() {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const navigate = useNavigate()
  const { can } = usePermission()
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)

  const { data, loading, error, refetch } = useQuery<{ clients: ClientRecord[] }>(CLIENTS_QUERY, {
    variables: { includeInactive: showInactive },
    fetchPolicy: 'cache-and-network',
  })
  const rows = (data?.clients ?? []).filter((c) => clientMatchesSearch(c, search))

  const columns: Column<ClientRecord>[] = [
    {
      key: 'name',
      header: t('proj.clients.title'),
      render: (c) => (
        <div>
          <div style={{ color: theme.textPrimary, fontWeight: 600 }}>{c.name}</div>
          {c.legalName && c.legalName !== c.name && (
            <div style={{ color: theme.textSecondary, fontSize: '12px' }}>{c.legalName}</div>
          )}
        </div>
      ),
    },
    {
      key: 'city',
      header: t('proj.clients.city'),
      render: (c) => <span style={{ color: theme.textSecondary }}>{c.city ?? '—'}</span>,
    },
    {
      key: 'contactCount',
      header: t('proj.clients.contacts'),
      render: (c) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{c.contactCount ?? 0}</span>
      ),
    },
    {
      key: 'projectCount',
      header: t('proj.clients.projects'),
      render: (c) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{c.projectCount ?? 0}</span>
      ),
    },
    {
      key: 'isActive',
      header: t('proj.clients.status'),
      render: (c) => (
        <Badge variant={c.isActive ? 'success' : 'neutral'}>
          {c.isActive ? t('proj.clients.active') : t('proj.clients.inactive')}
        </Badge>
      ),
    },
  ]

  return (
    <div style={{ padding: '24px', margin: '0 auto', maxWidth: '1400px' }}>
      <PageHeader
        title={t('proj.clients.title')}
        subtitle={t('proj.clients.shown', { n: rows.length })}
        actions={
          can('projects.clients.edit', 'edit') ? (
            <ActionButton
              variant="solid"
              onClick={() => {
                navigate('/projects/clients/new')
              }}
            >
              {t('proj.clients.newClient')}
            </ActionButton>
          ) : undefined
        }
      />
      <Card style={{ marginTop: '20px' }}>
        <FilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder={t('proj.clients.search')}
          resultCount={rows.length}
          onRefresh={() => void refetch()}
        />
        <div style={{ padding: '4px 4px 12px' }}>
          <Checkbox
            label={t('proj.clients.showInactive')}
            checked={showInactive}
            onChange={setShowInactive}
          />
        </div>
        {error && (
          <div role="alert" style={{ color: theme.danger, fontSize: '13px', padding: '8px 4px' }}>
            {t('proj.clients.loadFailed')}
          </div>
        )}
        <Table
          columns={columns}
          data={rows}
          loading={loading}
          rowKey="id"
          readable
          emptyMessage={t('proj.clients.emptyList')}
          onRowClick={(c) => {
            navigate(`/projects/clients/${c.id}`)
          }}
        />
      </Card>
    </div>
  )
}
