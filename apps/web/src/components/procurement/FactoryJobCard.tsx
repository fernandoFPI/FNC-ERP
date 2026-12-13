import { useQuery } from '@apollo/client'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  FACTORY_JOB_FOR_REQUISITION_QUERY,
  type FactoryJobForRequisition,
} from '../../graphql/factoryJobs'
import { useTheme } from '../../theme/ThemeContext'
import { Badge } from '../ui/Badge'
import { Card } from '../ui/Card'
import {
  factoryJobStatusKey,
  factoryJobStatusVariant,
} from '../../pages/procurement/factory-jobs/factoryJobStatus'

// Where a factory job requisition stands with the factory (playbook #175, slice 3). Drawn only for a requisition whose purpose is
// factory_job and only once the requester has approved it (the job exists then); the page it links to is read only for the
// requester's people and the working page for the factory's.
export function FactoryJobCard({
  requisitionId,
  isFactoryJob,
}: {
  requisitionId: string
  isFactoryJob: boolean
}) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { data } = useQuery<{ factoryJobForRequisition: FactoryJobForRequisition | null }>(
    FACTORY_JOB_FOR_REQUISITION_QUERY,
    { variables: { requisitionId }, skip: !isFactoryJob, fetchPolicy: 'cache-and-network' },
  )
  const job = data?.factoryJobForRequisition
  if (!isFactoryJob || !job) return null
  const key = factoryJobStatusKey(job.status)
  const note =
    job.status === 'pending_approval'
      ? t('factoryJob.waitingNote')
      : job.status === 'approved'
        ? t('factoryJob.acceptedNote')
        : job.status === 'done'
          ? t('factoryJob.doneNote')
          : job.returned_reason
            ? t('factoryJob.cardReturned', { reason: job.returned_reason })
            : ''
  return (
    <Card style={{ padding: '14px 20px', marginBottom: '16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: theme.textPrimary }}>
          {t('factoryJob.cardTitle')}
        </div>
        <Badge variant={factoryJobStatusVariant(job.status)}>{key ? t(key) : job.status}</Badge>
        <span style={{ fontSize: 13, color: theme.textSecondary }}>{job.job_number}</span>
        <Link
          to={`/procurement/factory-jobs/${job.id}`}
          style={{
            marginInlineStart: 'auto',
            fontSize: 13,
            color: theme.accentSolid,
            fontWeight: 600,
          }}
        >
          {t('factoryJob.cardOpen')}
        </Link>
      </div>
      {note && <div style={{ fontSize: 13, color: theme.textSecondary, marginTop: 4 }}>{note}</div>}
    </Card>
  )
}
