// "Edit dates" under the Start date / Completion date rows of the project Overview (playbook #188). The planned
// dates are asked for at the award step and used to be typed on the New RFQ form; this is where they are corrected
// afterwards. The project's manager, a holder of projects.edit and administrators may use it (the server checks
// again); a date left alone is not sent, a cleared one is sent as null.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation } from '@apollo/client'
import { useTheme } from '../../theme/ThemeContext'
import { useToastStore } from '../../store/toastStore'
import { SET_PROJECT_PLANNED_DATES } from '../../graphql/projects'
import { Input } from '../ui/Input'
import { ActionButton } from '../ui/ActionButton'

interface Props {
  projectId: string
  startDate?: string | null
  endDate?: string | null
  canEdit: boolean
}

export function PlannedDatesEditor({ projectId, startDate, endDate, canEdit }: Props) {
  const { t } = useTranslation()
  const { theme } = useTheme()
  const addToast = useToastStore((s) => s.addToast)
  const [setDates, { loading: saving }] = useMutation(SET_PROJECT_PLANNED_DATES)
  const [editing, setEditing] = useState(false)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')

  if (!canEdit) return null

  const open = () => {
    setStart(startDate ?? '')
    setEnd(endDate ?? '')
    setEditing(true)
  }

  const startChanged = start !== (startDate ?? '')
  const endChanged = end !== (endDate ?? '')
  // The server says the same, with the stored date for the one that was not touched.
  const orderBroken = start !== '' && end !== '' && end < start

  const save = async () => {
    if (orderBroken) return
    const variables: Record<string, unknown> = { projectId }
    if (startChanged) variables.plannedStartDate = start || null
    if (endChanged) variables.plannedEndDate = end || null
    try {
      await setDates({ variables })
      addToast({ type: 'success', message: t('proj.plannedDates.saved') })
      setEditing(false)
    } catch (err) {
      addToast({ type: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  if (!editing) {
    return (
      <div style={{ padding: '4px 0 2px' }}>
        <ActionButton variant="ghost" size="sm" onClick={open}>
          {t('proj.plannedDates.edit')}
        </ActionButton>
      </div>
    )
  }

  return (
    <div
      data-testid="planned-dates-editor"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '10px 12px',
        margin: '6px 0',
        borderRadius: '10px',
        border: `1px solid ${theme.border}`,
        background: theme.bgCanvas,
      }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
        }}
      >
        <Input
          field
          type="date"
          label={t('proj.form.plannedStartDate')}
          value={start}
          onChange={(e) => {
            setStart(e.target.value)
          }}
        />
        <Input
          field
          type="date"
          label={t('proj.form.plannedEndDate')}
          value={end}
          error={orderBroken ? t('proj.plannedDates.endBeforeStart') : undefined}
          onChange={(e) => {
            setEnd(e.target.value)
          }}
        />
      </div>
      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
        <ActionButton
          variant="outline"
          size="sm"
          disabled={saving}
          onClick={() => {
            setEditing(false)
          }}
        >
          {t('proj.statusBar.cancel')}
        </ActionButton>
        <ActionButton
          variant="solid"
          size="sm"
          loading={saving}
          disabled={saving || orderBroken || (!startChanged && !endChanged)}
          onClick={() => void save()}
        >
          {t('proj.plannedDates.save')}
        </ActionButton>
      </div>
    </div>
  )
}
