import React, { useMemo } from 'react'
import { useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { Timeline } from './Timeline'
import type { TimelineEvent } from './Timeline'
import { useTheme } from '../../theme/ThemeContext'
import { AUDIT_TRAIL_QUERY } from '../../graphql/finance'
import type { AuditTrailQuery, AuditTrailQueryVariables } from '../../graphql/generated'

interface ActivityLogProps {
  recordId: string
  tableName: string
}

// The gateway sends the stored values as JSON text. Unreadable text is shown as nothing, never as an error.
function parseValues(text: string | null): Record<string, unknown> | null {
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

// Reads the record's audit history through the gateway's `auditTrail` query. Which tables it answers for, and
// under which permission, is decided on the server (an unlisted table is an empty list). A failed request is
// said out loud: it used to be swallowed, which is how a tab pointing at a route that did not exist stayed
// empty for everyone without anybody being told (playbook #185).
export function ActivityLog({ recordId, tableName }: ActivityLogProps) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const { data, loading, error } = useQuery<AuditTrailQuery, AuditTrailQueryVariables>(
    AUDIT_TRAIL_QUERY,
    {
      variables: { tableName, recordId },
      skip: !recordId || !tableName,
      fetchPolicy: 'cache-and-network',
    },
  )

  const events = useMemo<TimelineEvent[]>(
    () =>
      (data?.auditTrail ?? []).map((e) => {
        const newValues = parseValues(e.newValues)
        return {
          id: e.id,
          title: e.action
            .replace(/_/g, ' ')
            .toLowerCase()
            .replace(/^\w/, (c) => c.toUpperCase()),
          description: newValues
            ? Object.entries(newValues)
                .slice(0, 3)
                .map(([k, v]) => `${k}: ${String(v ?? '')}`)
                .join(' · ')
            : undefined,
          user: e.userEmail ?? undefined,
          timestamp: e.createdAt,
          variant:
            e.action.includes('CANCEL') || e.action.includes('REJECT')
              ? 'danger'
              : e.action.includes('APPROV') ||
                  e.action.includes('POST') ||
                  e.action.includes('COMPLET')
                ? 'success'
                : 'default',
        }
      }),
    [data],
  )

  if (error && !data) {
    return (
      <p
        role="alert"
        style={{ color: theme.danger, fontSize: '13px', textAlign: 'center', padding: '24px 0' }}
      >
        {t('ui.timeline.loadFailed')}
      </p>
    )
  }

  return <Timeline events={events} loading={loading && !data} />
}
