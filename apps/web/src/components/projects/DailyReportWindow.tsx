// The Daily Site Report in a large window (playbook #182): the site engineer's report of the day. Header facts, then eight sections: today's
// activities (a photo is required on every one), company workers, daily-paid workers, equipment, stoppage hours with a reason from a list,
// problems, activities not completed and tomorrow's plan. A report is a DRAFT until submitted and then locked; an administrator can reopen it.
//
// The server is the authority for every rule (what a row may hold, that each activity needs a photo before Submit, that a submitted report
// cannot be changed); this window keeps no rule of its own beyond saying what is missing before a button is pressed. It is mounted only while
// it is open, so the list behind it asks for nothing until somebody opens a report.
import React from 'react'
import { useApolloClient, useMutation } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useTheme } from '../../theme/ThemeContext'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useReceiptUpload } from '../../hooks/useReceiptUpload' // uploads one file and gives back its id (named for the receipts it first served)
import { useToastStore } from '../../store/toastStore'
import { denseFormStyles } from '../ui/fieldStyles'
import { Modal } from '../ui/Modal'
import { ActionButton } from '../ui/ActionButton'
import { RowsSection, UNITS_LIST_ID, type RowColumn } from './DailyReportRows'
import {
  ADD_DAILY_REPORT_PHOTO,
  CREATE_DAILY_REPORT,
  DELETE_DAILY_REPORT_FILE,
  REOPEN_DAILY_REPORT,
  SUBMIT_DAILY_REPORT,
  UPDATE_DAILY_REPORT,
} from '../../graphql/projects'
import { FILE_DOWNLOAD_URL_QUERY } from '../../graphql/hr'
import {
  EQUIPMENT_OWNERSHIPS,
  PHOTOS_PER_ACTIVITY,
  PHOTO_MAX_MB,
  STOPPAGE_REASONS,
  UNIT_OPTIONS,
  emptyActivity,
  emptyEquipment,
  emptyIncomplete,
  emptyProblem,
  emptyReportForm,
  emptyStoppage,
  emptyTomorrow,
  emptyWorker,
  formSignature,
  formToInput,
  photosByActivity,
  reportToForm,
  stoppageHoursFromTimes,
  stoppageTotal,
  submissionCheck,
  workerTotal,
  type ActivityForm,
  type DailyReportForm,
  type DailyReportRow,
  type EquipmentForm,
  type IncompleteForm,
  type ProblemForm,
  type StoppageForm,
  type TomorrowForm,
  type WorkerForm,
} from '../../lib/dailySiteReport'

interface Props {
  projectId: string
  projectName?: string
  // the report being opened; null starts a new one
  report: DailyReportRow | null
  // whoever may edit the Execution tab; everyone else reads
  isEditable: boolean
  // the name a new report is prepared by
  currentUserName?: string
  onClose: () => void
  // the list behind the window reloads after every change
  onChanged: () => void
}

type Busy = null | 'save' | 'submit' | 'reopen' | `photo:${string}`

const nextDay = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() + 86_400_000).toISOString().slice(0, 10)
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function DailyReportWindow({
  projectId,
  projectName,
  report,
  isEditable,
  currentUserName = '',
  onClose,
  onChanged,
}: Props) {
  const { t } = useTranslation()
  const { theme, themeKey } = useTheme()
  const { isPhone } = useBreakpoint()
  const client = useApolloClient()
  const upload = useReceiptUpload()
  const addToast = useToastStore((s) => s.addToast)
  const { inputStyle, labelStyle } = denseFormStyles(theme, { dark: themeKey === 'black' })

  const [createReport] = useMutation(CREATE_DAILY_REPORT)
  const [updateReport] = useMutation(UPDATE_DAILY_REPORT)
  const [submitReport] = useMutation(SUBMIT_DAILY_REPORT)
  const [reopenReport] = useMutation(REOPEN_DAILY_REPORT)
  const [addPhoto] = useMutation(ADD_DAILY_REPORT_PHOTO)
  const [deletePhoto] = useMutation(DELETE_DAILY_REPORT_FILE)

  // the latest copy the server gave us; null until the first save of a new report
  const [current, setCurrent] = React.useState<DailyReportRow | null>(report)
  const [form, setForm] = React.useState<DailyReportForm>(() =>
    report ? reportToForm(report) : emptyReportForm(currentUserName),
  )
  const [baseSig, setBaseSig] = React.useState(() =>
    formSignature(report ? reportToForm(report) : form),
  )
  const [busy, setBusy] = React.useState<Busy>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const pickFor = React.useRef<ActivityForm | null>(null)

  const submitted = current?.status === 'submitted'
  const locked = submitted || !isEditable
  const dirty = !locked && formSignature(form) !== baseSig
  const working = busy !== null
  const photos = current?.photos ?? []
  const counts = photosByActivity(photos)
  const check = submissionCheck(form.activities, photos)

  const toast = (message: string, type: 'error' | 'success' = 'error') => {
    addToast({ message, type })
  }

  function adopt(row: DailyReportRow) {
    const next = reportToForm(row)
    setCurrent(row)
    setForm(next)
    setBaseSig(formSignature(next))
    onChanged()
  }

  // Saves what is on the screen: creates the report the first time, updates it after. Resolves to the saved report.
  async function saveNow(): Promise<DailyReportRow> {
    const input = formToInput(form)
    if (current) {
      const res = await updateReport({ variables: { id: current.id, input } })
      const row = (res.data as { updateDailyReport: DailyReportRow }).updateDailyReport
      adopt(row)
      return row
    }
    const res = await createReport({ variables: { projectId, input } })
    const row = (res.data as { createDailyReport: DailyReportRow }).createDailyReport
    adopt(row)
    return row
  }

  async function onSaveDraft() {
    setBusy('save')
    try {
      await saveNow()
      toast(t('dsr.saved'), 'success')
    } catch (e) {
      toast(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function onSubmit() {
    if (!check.ok) return
    setBusy('submit')
    try {
      const saved = dirty || !current ? await saveNow() : current
      const res = await submitReport({ variables: { id: saved.id } })
      adopt((res.data as { submitDailyReport: DailyReportRow }).submitDailyReport)
      toast(t('dsr.submitted'), 'success')
    } catch (e) {
      toast(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function onReopen() {
    if (!current) return
    if (!window.confirm(t('dsr.reopenConfirm'))) return
    setBusy('reopen')
    try {
      const res = await reopenReport({ variables: { id: current.id } })
      adopt((res.data as { reopenDailyReport: DailyReportRow }).reopenDailyReport)
      toast(t('dsr.reopened'), 'success')
    } catch (e) {
      toast(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  function requestClose() {
    if (dirty && !window.confirm(t('dsr.discard'))) return
    onClose()
  }

  // ── photos ────────────────────────────────────────────────────────────────

  function startAttach(a: ActivityForm) {
    if (a.name.trim() === '') {
      toast(t('dsr.describeFirst'))
      return
    }
    pickFor.current = a
    fileInput.current?.click()
  }

  async function onPicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const activity = pickFor.current
    e.target.value = ''
    pickFor.current = null
    if (!file || !activity) return
    if (!file.type.startsWith('image/')) {
      toast(t('dsr.notAPicture'))
      return
    }
    if (file.size > PHOTO_MAX_MB * 1024 * 1024) {
      toast(t('dsr.photoTooLarge', { mb: PHOTO_MAX_MB }))
      return
    }
    if ((counts.get(activity.id) ?? 0) >= PHOTOS_PER_ACTIVITY) {
      toast(t('dsr.tooManyPhotos', { n: PHOTOS_PER_ACTIVITY }))
      return
    }
    setBusy(`photo:${activity.id}`)
    try {
      // the activity has to be saved on the report before a photo can hang on it
      const saved = dirty || !current ? await saveNow() : current
      const fileId = await upload(file)
      const res = await addPhoto({
        variables: { reportId: saved.id, activityId: activity.id, fileId },
      })
      const row = (res.data as { addDailyReportPhoto: DailyReportRow }).addDailyReportPhoto
      // only the photos change: what the person typed meanwhile stays on the screen
      setCurrent(row)
      onChanged()
    } catch (err) {
      toast(messageOf(err))
    } finally {
      setBusy(null)
    }
  }

  async function onRemovePhoto(attachmentId: string) {
    if (!current) return
    setBusy('save')
    try {
      await deletePhoto({ variables: { reportId: current.id, attachmentId } })
      setCurrent({ ...current, photos: current.photos.filter((p) => p.id !== attachmentId) })
      onChanged()
    } catch (err) {
      toast(messageOf(err))
    } finally {
      setBusy(null)
    }
  }

  async function onOpenPhoto(fileId: string) {
    try {
      const res = await client.query<{ fileDownloadUrl: { downloadUrl: string } }>({
        query: FILE_DOWNLOAD_URL_QUERY,
        variables: { fileId, disposition: 'inline' },
        fetchPolicy: 'network-only',
      })
      window.open(res.data.fileDownloadUrl.downloadUrl, '_blank', 'noopener')
    } catch (err) {
      toast(messageOf(err))
    }
  }

  // ── pieces ────────────────────────────────────────────────────────────────

  const unitOptions = UNIT_OPTIONS.map((u) => <option key={u} value={u} />)
  const set =
    <K extends keyof DailyReportForm>(key: K) =>
    (rows: DailyReportForm[K]) => {
      setForm((f) => ({ ...f, [key]: rows }))
    }

  const header = (
    label: string,
    id: string,
    value: string,
    onChange?: (v: string) => void,
    opts: { type?: string; readOnly?: boolean; placeholder?: string } = {},
  ) => (
    <div>
      <label htmlFor={id} style={labelStyle}>
        {label}
      </label>
      <input
        id={id}
        type={opts.type ?? 'text'}
        value={value}
        readOnly={opts.readOnly ?? false}
        disabled={locked || working}
        placeholder={opts.placeholder}
        onChange={(e) => onChange?.(e.target.value)}
        style={{
          ...inputStyle,
          width: '100%',
          ...(opts.readOnly ? { background: theme.bgCanvas } : {}),
        }}
      />
    </div>
  )

  const activityColumns: RowColumn<ActivityForm>[] = [
    { key: 'name', label: t('dsr.colActivity'), maxLength: 500 },
    { key: 'qty', label: t('dsr.colQty'), kind: 'number', width: 100 },
    { key: 'unit', label: t('dsr.colUnit'), kind: 'unit', width: 110, maxLength: 20 },
    { key: 'progress', label: t('dsr.colProgress'), kind: 'number', width: 100, max: 100 },
  ]
  const workerColumns = (first: string): RowColumn<WorkerForm>[] => [
    { key: 'trade', label: first, maxLength: 255 },
    { key: 'number', label: t('dsr.colNumber'), kind: 'number', width: 90, step: 1 },
    { key: 'hours', label: t('dsr.colHours'), kind: 'number', width: 100, max: 24 },
  ]
  const equipmentColumns: RowColumn<EquipmentForm>[] = [
    { key: 'name', label: t('dsr.colEquipment'), maxLength: 255 },
    { key: 'plateNo', label: t('dsr.colPlate'), width: 140, maxLength: 50 },
    { key: 'qty', label: t('dsr.colQty'), kind: 'number', width: 80 },
    { key: 'unit', label: t('dsr.colUnit'), kind: 'unit', width: 100, maxLength: 20 },
    { key: 'worked', label: t('dsr.colWorked'), kind: 'number', width: 100, max: 24 },
    { key: 'idle', label: t('dsr.colIdle'), kind: 'number', width: 100, max: 24 },
    {
      key: 'ownership',
      label: t('dsr.colOwnership'),
      kind: 'select',
      width: 150,
      options: EQUIPMENT_OWNERSHIPS.map((o) => ({ value: o, label: t(`dsr.own.${o}`) })),
    },
  ]
  const stoppageColumns: RowColumn<StoppageForm>[] = [
    {
      key: 'reason',
      label: t('dsr.colReason'),
      kind: 'select',
      width: 200,
      options: STOPPAGE_REASONS.map((r) => ({ value: r, label: t(`dsr.reason.${r}`) })),
    },
    { key: 'from', label: t('dsr.colFrom'), kind: 'time', width: 120 },
    { key: 'to', label: t('dsr.colTo'), kind: 'time', width: 120 },
    {
      key: 'hours',
      label: t('dsr.colHours'),
      kind: 'number',
      width: 100,
      max: 24,
      // the times are the truth: with both given, the hours are worked out and cannot be typed over
      readOnlyWhen: (r) => stoppageHoursFromTimes(r.from, r.to) !== null,
      show: (r) => String(stoppageHoursFromTimes(r.from, r.to) ?? ''),
    },
    { key: 'activity', label: t('dsr.colAffected'), maxLength: 500 },
    { key: 'remarks', label: t('dsr.colRemarks'), maxLength: 500 },
  ]
  const problemColumns: RowColumn<ProblemForm>[] = [
    { key: 'problem', label: t('dsr.colProblem'), maxLength: 500 },
    { key: 'actionBy', label: t('dsr.colActionBy'), width: 170, maxLength: 255 },
  ]
  const incompleteColumns: RowColumn<IncompleteForm>[] = [
    { key: 'activity', label: t('dsr.colActivityShort'), maxLength: 500 },
    { key: 'reason', label: t('dsr.colReasonText'), maxLength: 500 },
    { key: 'newDate', label: t('dsr.colNewDate'), kind: 'date', width: 150 },
  ]
  const tomorrowColumns: RowColumn<TomorrowForm>[] = [
    { key: 'activity', label: t('dsr.colActivityShort'), maxLength: 500 },
    { key: 'qty', label: t('dsr.colQty'), kind: 'number', width: 90 },
    { key: 'unit', label: t('dsr.colUnit'), kind: 'unit', width: 110, maxLength: 20 },
    { key: 'workersNeeded', label: t('dsr.colWorkersNeeded'), kind: 'number', width: 150, step: 1 },
    { key: 'equipment', label: t('dsr.colEquipmentNeeded'), maxLength: 500 },
  ]

  const photoCell = (a: ActivityForm) => {
    const mine = photos.filter((p) => p.activityId === a.id)
    const n = mine.length
    const uploading = busy === `photo:${a.id}`
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {!locked && (
            <ActionButton
              variant="solid"
              size="sm"
              loading={uploading}
              disabled={working && !uploading}
              onClick={() => {
                startAttach(a)
              }}
            >
              {t('dsr.attachPhoto')}
            </ActionButton>
          )}
          <span
            data-testid={`photo-status-${a.id}`}
            style={{ fontSize: 13, fontWeight: 600, color: n > 0 ? theme.success : theme.danger }}
          >
            {n > 0 ? t('dsr.photosCount', { n }) : t('dsr.noPhoto')}
          </span>
        </div>
        {n > 0 && (
          <ul
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            {mine.map((p) => (
              <li
                key={p.id}
                style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}
              >
                <button
                  type="button"
                  title={t('dsr.openPhoto')}
                  onClick={() => void onOpenPhoto(p.fileId)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: theme.accentSolid,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    textAlign: 'start',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {p.filename}
                </button>
                {!locked && (
                  <button
                    type="button"
                    aria-label={`${t('dsr.removePhoto')}: ${p.filename}`}
                    title={t('dsr.removePhoto')}
                    disabled={working}
                    onClick={() => void onRemovePhoto(p.id)}
                    style={{
                      border: 'none',
                      background: 'none',
                      color: theme.textSecondary,
                      cursor: 'pointer',
                    }}
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  const message = check.noActivities
    ? t('dsr.check.noActivities')
    : check.unnamed > 0
      ? t('dsr.check.unnamed', { n: check.unnamed })
      : check.missingPhotos > 0
        ? t('dsr.check.missing', { n: check.missingPhotos })
        : t('dsr.check.ready')

  const statusPill = (
    <span
      data-testid="dsr-status"
      style={{
        fontSize: 12,
        fontWeight: 600,
        padding: '5px 12px',
        borderRadius: 999,
        background: submitted ? theme.successBg : theme.warningBg,
        color: submitted ? theme.success : theme.warning,
      }}
    >
      {submitted ? t('dsr.statusSubmitted') : t('dsr.statusDraft')}
    </span>
  )

  const footer = locked ? (
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
      <ActionButton variant="outline" onClick={requestClose}>
        {t('dsr.close')}
      </ActionButton>
    </div>
  ) : (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
        flexWrap: 'wrap',
        width: '100%',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: theme.textPrimary }}>
          {t('dsr.check.title')}
        </div>
        <div
          data-testid="dsr-check"
          style={{ fontSize: 13, fontWeight: 600, color: check.ok ? theme.success : theme.danger }}
        >
          {message}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <ActionButton variant="outline" onClick={requestClose} disabled={working}>
          {t('dsr.close')}
        </ActionButton>
        <ActionButton
          variant="outline"
          loading={busy === 'save'}
          disabled={working && busy !== 'save'}
          onClick={() => void onSaveDraft()}
        >
          {t('dsr.saveDraft')}
        </ActionButton>
        <ActionButton
          variant="solid"
          loading={busy === 'submit'}
          disabled={!check.ok || (working && busy !== 'submit')}
          onClick={() => void onSubmit()}
        >
          {t('dsr.submit')}
        </ActionButton>
      </div>
    </div>
  )

  return (
    <Modal
      open
      onClose={requestClose}
      title={t('dsr.title')}
      description={t('dsr.subtitle')}
      size="2xl"
      footer={footer}
    >
      <datalist id={UNITS_LIST_ID}>{unitOptions}</datalist>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        data-testid="dsr-photo-input"
        onChange={(e) => void onPicked(e)}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span
            style={{
              fontFamily: 'monospace',
              fontWeight: 700,
              fontSize: 14,
              color: theme.textPrimary,
            }}
          >
            {current ? current.reportNumber : t('dsr.newNumber')}
          </span>
          {statusPill}
          {!isEditable && (
            <span style={{ fontSize: 12, color: theme.textSecondary }}>{t('dsr.viewOnly')}</span>
          )}
        </div>

        {submitted && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              padding: '10px 14px',
              borderRadius: 10,
              background: theme.successBg,
              color: theme.success,
              fontSize: 13,
              fontWeight: 600,
            }}
          >
            <span>
              {t('dsr.locked', {
                when: (current.submittedAt ?? '').slice(0, 10),
                name: current.submittedByName ?? '',
              })}
            </span>
            {current.callerCanReopen && (
              <ActionButton
                variant="outline"
                size="sm"
                loading={busy === 'reopen'}
                disabled={working && busy !== 'reopen'}
                onClick={() => void onReopen()}
              >
                {t('dsr.reopen')}
              </ActionButton>
            )}
          </div>
        )}

        <section
          aria-label={t('dsr.generalInfo')}
          style={{
            background: theme.bgSurface,
            border: `1px solid ${theme.border}`,
            borderRadius: 12,
            padding: '16px 18px',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: isPhone
                ? 'repeat(2, minmax(0, 1fr))'
                : 'repeat(6, minmax(0, 1fr))',
              gap: 14,
            }}
          >
            {header(
              t('dsr.reportNo'),
              'dsr-no',
              current ? current.reportNumber : t('dsr.newNumber'),
              undefined,
              { readOnly: true },
            )}
            {header(
              t('dsr.date'),
              'dsr-date',
              form.reportDate,
              (v) => {
                setForm((f) => ({ ...f, reportDate: v }))
              },
              { type: 'date' },
            )}
            <div style={{ gridColumn: 'span 2' }}>
              {header(t('dsr.project'), 'dsr-project', projectName ?? '', undefined, {
                readOnly: true,
              })}
            </div>
            {header(t('dsr.site'), 'dsr-site', form.siteLocation, (v) => {
              setForm((f) => ({ ...f, siteLocation: v }))
            })}
            {header(
              t('dsr.shift'),
              'dsr-shift',
              form.shift,
              (v) => {
                setForm((f) => ({ ...f, shift: v }))
              },
              { placeholder: t('dsr.shiftPlaceholder') },
            )}
            {header(t('dsr.weather'), 'dsr-weather', form.weatherConditions, (v) => {
              setForm((f) => ({ ...f, weatherConditions: v }))
            })}
            {header(t('dsr.supervisor'), 'dsr-supervisor', form.siteSupervisor, (v) => {
              setForm((f) => ({ ...f, siteSupervisor: v }))
            })}
            <div style={{ gridColumn: 'span 2' }}>
              {header(t('dsr.clientRep'), 'dsr-client', form.clientRepresentative, (v) => {
                setForm((f) => ({ ...f, clientRepresentative: v }))
              })}
            </div>
            {header(t('dsr.preparedBy'), 'dsr-prepared', form.preparedBy, (v) => {
              setForm((f) => ({ ...f, preparedBy: v }))
            })}
          </div>
        </section>

        <RowsSection<ActivityForm>
          testId="dsr-activities"
          title={t('dsr.s1')}
          badge={
            <span style={{ fontSize: 12, fontWeight: 600, color: theme.danger }}>
              {t('dsr.photoRequired')}
            </span>
          }
          rows={form.activities}
          onChange={set('activities')}
          columns={activityColumns}
          makeRow={emptyActivity}
          addLabel={t('dsr.addActivity')}
          disabled={locked || working}
          minWidth={980}
          extra={{ label: t('dsr.colPhotos'), width: 300, render: (row) => photoCell(row) }}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isPhone ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
            gap: 16,
          }}
        >
          <RowsSection<WorkerForm>
            testId="dsr-company-workers"
            title={t('dsr.s2')}
            rows={form.companyWorkers}
            onChange={set('companyWorkers')}
            columns={workerColumns(t('dsr.colTrade'))}
            makeRow={emptyWorker}
            addLabel={t('dsr.addTrade')}
            disabled={locked || working}
            minWidth={420}
            totals={{
              label: t('dsr.totalCompany'),
              labelSpan: 1,
              cells: [workerTotal(form.companyWorkers)],
            }}
          />
          <RowsSection<WorkerForm>
            testId="dsr-daily-workers"
            title={t('dsr.s3')}
            rows={form.dailyPaidWorkers}
            onChange={set('dailyPaidWorkers')}
            columns={workerColumns(t('dsr.colTradeSupplier'))}
            makeRow={emptyWorker}
            addLabel={t('dsr.addTrade')}
            disabled={locked || working}
            minWidth={420}
            totals={{
              label: t('dsr.totalDaily'),
              labelSpan: 1,
              cells: [workerTotal(form.dailyPaidWorkers)],
            }}
          />
        </div>

        <RowsSection<EquipmentForm>
          testId="dsr-equipment"
          title={t('dsr.s4')}
          rows={form.equipment}
          onChange={set('equipment')}
          columns={equipmentColumns}
          makeRow={emptyEquipment}
          addLabel={t('dsr.addEquipment')}
          disabled={locked || working}
          minWidth={980}
        />

        <RowsSection<StoppageForm>
          testId="dsr-stoppages"
          title={t('dsr.s5')}
          hint={t('dsr.reasonHint')}
          rows={form.stoppages}
          onChange={set('stoppages')}
          columns={stoppageColumns}
          makeRow={emptyStoppage}
          addLabel={t('dsr.addStoppage')}
          disabled={locked || working}
          minWidth={980}
          totals={{
            label: t('dsr.totalStoppage'),
            labelSpan: 3,
            cells: [stoppageTotal(form.stoppages)],
          }}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isPhone ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
            gap: 16,
          }}
        >
          <RowsSection<ProblemForm>
            testId="dsr-problems"
            title={t('dsr.s6')}
            rows={form.problems}
            onChange={set('problems')}
            columns={problemColumns}
            makeRow={emptyProblem}
            addLabel={t('dsr.addProblem')}
            disabled={locked || working}
            minWidth={460}
          />
          <RowsSection<IncompleteForm>
            testId="dsr-incomplete"
            title={t('dsr.s7')}
            rows={form.incompleteActivities}
            onChange={set('incompleteActivities')}
            columns={incompleteColumns}
            makeRow={emptyIncomplete}
            addLabel={t('dsr.addIncomplete')}
            disabled={locked || working}
            minWidth={520}
          />
        </div>

        <RowsSection<TomorrowForm>
          testId="dsr-tomorrow"
          title={t('dsr.s8', { date: nextDay(form.reportDate) })}
          rows={form.tomorrowPlan}
          onChange={set('tomorrowPlan')}
          columns={tomorrowColumns}
          makeRow={emptyTomorrow}
          addLabel={t('dsr.addPlanned')}
          disabled={locked || working}
          minWidth={900}
        />
      </div>
    </Modal>
  )
}
