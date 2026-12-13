import type { BadgeVariant } from '../../../components/ui/Badge'
import type { FactoryJobStatus } from '../../../graphql/factoryJobs'

/** The colour of a job's status badge. An unknown status (one added later) is neutral, never hidden. */
export function factoryJobStatusVariant(status: string): BadgeVariant {
  switch (status as FactoryJobStatus) {
    case 'pending_approval':
      return 'warning'
    case 'approved':
      return 'info'
    case 'done':
      return 'success'
    case 'returned':
      return 'danger'
    default:
      return 'neutral'
  }
}

/** The status key the page translates (factoryJob.status_<status>), or null for one the page does not know. */
export function factoryJobStatusKey(status: string): string | null {
  return ['pending_approval', 'approved', 'done', 'returned'].includes(status)
    ? `factoryJob.status_${status}`
    : null
}
