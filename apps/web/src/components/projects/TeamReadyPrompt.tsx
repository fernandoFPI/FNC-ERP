import { useState } from 'react'
import { useMutation } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { SUBMIT_TO_TEAM } from '../../graphql/projects'
import { ActionButton } from '../ui/ActionButton'
import { Input } from '../ui/Input'
import {
  readDismissedCount,
  shouldAskTeamReady,
  tenderScheduleMissing,
  tenderScheduleVariables,
  timeBoxValue,
  writeDismissedCount,
  type TenderScheduleForm,
} from '../../lib/tenderSchedule'

interface Props {
  projectId: string
  status: string
  phase: string
  teamCount: number
  /** The right the Start Scope Review button needs (projects.bidding.edit on this project). */
  canAct: boolean
  timeline: {
    siteVisitDate?: string | null
    siteVisitTime?: string | null
    questionDate?: string | null
    questionTime?: string | null
  }
  /** Called after the project moved, so the page reloads. */
  onStarted: () => void
}

/**
 * On the Team tab, while the project is still in Client Enquiry and somebody is on the team: asks whether the
 * team assignment is done and ready. "Yes" asks for the tender schedule (both days required) and starts Scope
 * Review; "Not yet" waits quietly until another member is added. The manual Start Scope Review button stays as the
 * fallback. The server is the authority on every rule (permission, status, the two days).
 */
export function TeamReadyPrompt({
  projectId,
  status,
  phase,
  teamCount,
  canAct,
  timeline,
  onStarted,
}: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [submitToTeam] = useMutation(SUBMIT_TO_TEAM)
  const [dismissedAt, setDismissedAt] = useState(() => readDismissedCount(projectId))
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<TenderScheduleForm>({
    siteVisitDate: timeline.siteVisitDate ?? '',
    siteVisitTime: timeBoxValue(timeline.siteVisitTime),
    questionDate: timeline.questionDate ?? '',
    questionTime: timeBoxValue(timeline.questionTime),
  })

  if (!shouldAskTeamReady({ status, phase, teamCount, canAct, dismissedAtCount: dismissedAt }))
    return null

  const missing = tenderScheduleMissing(form)
  const set = (k: keyof TenderScheduleForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }))
  }

  const notYet = () => {
    writeDismissedCount(projectId, teamCount)
    setDismissedAt(teamCount)
    setAsking(false)
  }

  const start = async () => {
    if (missing.length > 0 || saving) return
    setSaving(true)
    try {
      await submitToTeam({ variables: { id: projectId, ...tenderScheduleVariables(form) } })
      onStarted()
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      data-testid="team-ready-prompt"
      aria-label={t('proj.detail.teamReadyTitle')}
      style={{
        background: theme.accentBg,
        border: `1px solid ${theme.accentBorder}`,
        borderRadius: 12,
        padding: '14px 16px',
        marginBottom: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div>
        <div style={{ fontSize: 14, fontWeight: 700, color: theme.textPrimary }}>
          {t('proj.detail.teamReadyTitle')}
        </div>
        <div style={{ fontSize: 13, color: theme.textSecondary, marginTop: 4 }}>
          {t('proj.detail.teamReadyBody', { n: teamCount })}
        </div>
      </div>

      {asking && (
        <div
          data-testid="team-ready-schedule"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ fontSize: 13, fontWeight: 600, color: theme.textPrimary }}>
            {t('proj.statusBar.beforeStartingConfirmTheTenderSchedule')}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
              gap: 10,
            }}
          >
            <Input
              field
              label={`${t('proj.statusBar.siteVisitDate')} *`}
              type="date"
              value={form.siteVisitDate}
              onChange={set('siteVisitDate')}
            />
            <Input
              field
              label={t('proj.statusBar.siteVisitTime')}
              type="time"
              value={form.siteVisitTime}
              onChange={set('siteVisitTime')}
            />
            <Input
              field
              label={`${t('proj.statusBar.questionDeadlineDate')} *`}
              type="date"
              value={form.questionDate}
              onChange={set('questionDate')}
            />
            <Input
              field
              label={t('proj.statusBar.questionDeadlineTime')}
              type="time"
              value={form.questionTime}
              onChange={set('questionTime')}
            />
          </div>
          {missing.length > 0 && (
            <div style={{ fontSize: 12, color: theme.warning }}>
              {t('proj.statusBar.scheduleRequired')}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {asking ? (
          <ActionButton
            variant="solid"
            loading={saving}
            disabled={missing.length > 0}
            onClick={() => void start()}
          >
            {t('proj.detail.teamReadyConfirm')}
          </ActionButton>
        ) : (
          <ActionButton
            variant="solid"
            onClick={() => {
              setAsking(true)
            }}
          >
            {t('proj.detail.teamReadyYes')}
          </ActionButton>
        )}
        <ActionButton variant="outline" disabled={saving} onClick={notYet}>
          {t('proj.detail.teamReadyNotYet')}
        </ActionButton>
      </div>
    </section>
  )
}
