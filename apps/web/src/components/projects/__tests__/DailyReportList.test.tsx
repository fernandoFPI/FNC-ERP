// The Daily Reports section of the Execution tab (playbook #182): one card per report, its status, what it holds, and who sees which button.
// Delete asks first (a toast with the confirming button); the list asks the server for nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { DailyReportList } from '../DailyReportList'
import type { DailyReportRow } from '../../../lib/dailySiteReport'

const addToast = vi.fn()
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))

function row(over: Partial<DailyReportRow> = {}): DailyReportRow {
  return {
    id: 'r1',
    projectId: 'p-1',
    reportNumber: 'DPR-2026-0007',
    reportDate: '2026-12-13',
    preparedBy: 'Sara',
    weatherConditions: 'Clear, 18 °C',
    siteLocation: null,
    shift: null,
    siteSupervisor: null,
    clientRepresentative: null,
    status: 'draft',
    submittedAt: null,
    submittedByName: null,
    activities: [{ id: 'a' }, { id: 'b' }],
    companyWorkers: [],
    dailyPaidWorkers: [],
    equipment: [],
    stoppages: [],
    problems: [],
    incompleteActivities: [],
    tomorrowPlan: [],
    createdByName: 'Sara',
    callerCanReopen: false,
    photos: [
      {
        id: 'x',
        fileId: 'f',
        activityId: 'a',
        filename: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1,
        createdAt: '2026-12-13',
      },
    ],
    createdAt: '2026-12-13',
    updatedAt: '2026-12-13',
    ...over,
  }
}

const onOpen = vi.fn()
const onDelete = vi.fn()
function show(reports: DailyReportRow[], isEditable = true) {
  return render(
    <ThemeProvider>
      <DailyReportList
        reports={reports}
        isEditable={isEditable}
        onOpen={onOpen}
        onDelete={onDelete}
      />
    </ThemeProvider>,
  )
}
const card = (id: string) => within(screen.getByTestId(`dsr-card-${id}`))

beforeEach(() => {
  addToast.mockClear()
  onOpen.mockClear()
  onDelete.mockClear()
})
afterEach(async () => {
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('the Daily Reports list', () => {
  it('says so when there are none', () => {
    show([])
    expect(screen.getByText('No daily reports filed yet.')).toBeInTheDocument()
  })

  it('shows one card per report with its number, day, status, activities, photos, who prepared it and the weather', () => {
    show([row(), row({ id: 'r2', reportNumber: 'DPR-2026-0008', status: 'submitted', photos: [] })])
    const c = card('r1')
    expect(c.getByText('DPR-2026-0007')).toBeInTheDocument()
    expect(c.getByText('2026-12-13')).toBeInTheDocument()
    expect(c.getByText('Draft')).toBeInTheDocument()
    expect(c.getByText('Activities: 2')).toBeInTheDocument()
    expect(c.getByText('Photos: 1')).toBeInTheDocument()
    expect(c.getByText('By Sara')).toBeInTheDocument()
    expect(c.getByText('Clear, 18 °C')).toBeInTheDocument()
    expect(card('r2').getByText('Submitted')).toBeInTheDocument()
    expect(card('r2').getByText('Photos: 0')).toBeInTheDocument()
  })

  it('continues a draft for someone who can edit, and only views a submitted one', () => {
    show([row(), row({ id: 'r2', status: 'submitted' })])
    expect(card('r1').getByRole('button', { name: 'Continue' })).toBeInTheDocument()
    expect(card('r2').getByRole('button', { name: 'View' })).toBeInTheDocument()
    fireEvent.click(card('r1').getByRole('button', { name: 'Continue' }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
  })

  it('only views, for someone who cannot edit', () => {
    show([row()], false)
    expect(card('r1').getByRole('button', { name: 'View' })).toBeInTheDocument()
    expect(card('r1').queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('offers Delete on a draft, and on a submitted report only where the server says the person may (an administrator)', () => {
    show([
      row(),
      row({ id: 'r2', status: 'submitted', callerCanReopen: false }),
      row({ id: 'r3', status: 'submitted', callerCanReopen: true }),
    ])
    expect(card('r1').getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(card('r2').queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(card('r3').getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('asks before it deletes: the report goes only when the toast is confirmed', () => {
    show([row()])
    fireEvent.click(card('r1').getByRole('button', { name: 'Delete' }))
    expect(onDelete).not.toHaveBeenCalled()
    const toast = (addToast.mock.calls as unknown[][])[0]?.[0] as {
      message: string
      actions: { label: string; onClick: () => void }[]
    }
    expect(toast.message).toBe('Delete daily report DPR-2026-0007?')
    const confirm = toast.actions.find((a) => a.label === 'Delete')
    confirm?.onClick()
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
  })

  it('draws in Arabic with no raw key', async () => {
    await i18n.changeLanguage('ar')
    const { container } = show([row()])
    expect(screen.getByText('مسودة')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/\bdsr\./)
  })
})
