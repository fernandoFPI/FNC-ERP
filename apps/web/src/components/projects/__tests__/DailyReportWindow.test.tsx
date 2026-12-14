// The Daily Site Report window (playbook #182): the site engineer's report of the day, saved as a draft, a photo on every activity, then
// submitted and locked. The server decides what a report may hold and refuses a submission without photos; these tests pin the window's own
// part: what it sends and in what order (save, upload, attach, submit), what it says is missing, and what a locked report lets a person do.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock, MockInstance } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { DailyReportWindow } from '../DailyReportWindow'
import type { DailyReportRow, ReportPhoto } from '../../../lib/dailySiteReport'

type Fn = Mock<unknown[], unknown>
const mutationFns: Record<string, Fn> = {}
const clientQuery = vi.hoisted(() => vi.fn())
// the real client is one object for the whole app
const stableClient = vi.hoisted(() => ({ query: clientQuery }))
const operationName = (doc: unknown) =>
  (doc as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
    (d) => d.kind === 'OperationDefinition',
  )?.name?.value ?? 'unknown'
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useApolloClient: () => stableClient,
    useMutation: (doc: unknown) => {
      const name = operationName(doc)
      mutationFns[name] ??= vi.fn<unknown[], unknown>()
      return [mutationFns[name], { loading: false }]
    },
  }
})

const addToast = vi.fn()
vi.mock('../../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))

const onClose = vi.fn()
const onChanged = vi.fn()

const photo = (over: Partial<ReportPhoto> = {}): ReportPhoto => ({
  id: 'att-1',
  fileId: 'file-1',
  activityId: 'a1',
  filename: 'trench.jpg',
  mimeType: 'image/jpeg',
  sizeBytes: 1000,
  createdAt: '2026-12-13T10:00:00Z',
  ...over,
})

function report(over: Partial<DailyReportRow> = {}): DailyReportRow {
  return {
    id: 'rep-1',
    projectId: 'p-1',
    reportNumber: 'DPR-2026-0007',
    reportDate: '2026-12-13',
    preparedBy: 'Sara',
    weatherConditions: 'Clear',
    siteLocation: 'Block B',
    shift: 'Day',
    siteSupervisor: 'Rebin',
    clientRepresentative: 'Dana',
    status: 'draft',
    submittedAt: null,
    submittedByName: null,
    activities: [{ id: 'a1', name: 'Excavation', qty: 48, unit: 'm³', progress: 60 }],
    companyWorkers: [{ trade: 'Foreman', number: 2, hours: 10 }],
    dailyPaidWorkers: [],
    equipment: [],
    stoppages: [],
    problems: [],
    incompleteActivities: [],
    tomorrowPlan: [],
    createdByName: 'Sara',
    callerCanReopen: false,
    photos: [],
    createdAt: '2026-12-13T08:00:00Z',
    updatedAt: '2026-12-13T08:00:00Z',
    ...over,
  }
}

interface ShowOpts {
  report?: DailyReportRow | null
  isEditable?: boolean
}
function show(opts: ShowOpts = {}) {
  const rep = opts.report === undefined ? null : opts.report
  return render(
    <ThemeProvider>
      <DailyReportWindow
        projectId="p-1"
        projectName="Mr. Rizgar's House"
        report={rep}
        isEditable={opts.isEditable ?? true}
        currentUserName="Sara"
        onClose={onClose}
        onChanged={onChanged}
      />
    </ThemeProvider>,
  )
}

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const callArg = (op: string, n = 0): { variables: Record<string, unknown> } => {
  const call = mutationFns[op].mock.calls.at(n)
  if (!call) throw new Error(`${op} was not called`)
  return call[0] as { variables: Record<string, unknown> }
}
const section = (id: string) => within(screen.getByTestId(id))
// the footer's button: the window's own cross comes first
const closeButton = (): HTMLElement => {
  const all = screen.getAllByRole('button', { name: 'Close' })
  const last = all.at(-1)
  if (!last) throw new Error('no Close button')
  return last
}
const photoInput = () => screen.getByTestId<HTMLInputElement>('dsr-photo-input')
const pickPhoto = (file: File) => fireEvent.change(photoInput(), { target: { files: [file] } })
const jpeg = (name = 'wall.jpg') => new File(['x'], name, { type: 'image/jpeg' })

let fetchMock: Mock<unknown[], unknown>
let confirmSpy: MockInstance<[message?: string], boolean>
beforeEach(() => {
  for (const k of Object.keys(mutationFns)) Reflect.deleteProperty(mutationFns, k)
  clientQuery.mockReset()
  addToast.mockClear()
  onClose.mockClear()
  onChanged.mockClear()
  mutationFns.RequestUploadUrl = vi
    .fn<unknown[], unknown>()
    .mockResolvedValue({ data: { requestUploadUrl: { fileId: 'file-9' } } })
  fetchMock = vi
    .fn<unknown[], unknown>()
    .mockResolvedValue({ ok: true, statusText: 'OK', json: () => Promise.resolve({}) })
  vi.stubGlobal('fetch', fetchMock)
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  confirmSpy.mockRestore()
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('a new report', () => {
  it("opens as a draft with the proposal's sections, the project and one empty row to start", () => {
    show()
    expect(screen.getByText('Daily Site Report')).toBeInTheDocument()
    expect(screen.getByTestId('dsr-status')).toHaveTextContent('Draft')
    expect(screen.getAllByText('Assigned when first saved').length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Project')).toHaveValue("Mr. Rizgar's House")
    expect(screen.getByLabelText('Prepared by')).toHaveValue('Sara')
    for (const title of [
      "1. Today's activities",
      '2. Company workers',
      '3. Daily-paid workers',
      '4. Equipment used',
      '5. Stoppage hours and reason',
      '6. Problems faced',
      '7. Activities not completed',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    }
    expect(screen.getByLabelText('Activity / work description 1')).toBeInTheDocument()
    expect(screen.queryByLabelText('Activity / work description 2')).toBeNull()
  })

  it('saves a draft with what was typed, then shows the number it was given', async () => {
    mutationFns.CreateDailyReport = vi.fn<unknown[], unknown>().mockResolvedValue({
      data: { createDailyReport: report({ siteLocation: 'Yard', activities: [] }) },
    })
    show()
    type('Site / location', 'Yard')
    fireEvent.click(button('Save draft'))
    await waitFor(() => {
      expect(mutationFns.CreateDailyReport).toHaveBeenCalledTimes(1)
    })
    const { variables } = callArg('CreateDailyReport')
    expect(variables.projectId).toBe('p-1')
    expect((variables.input as { siteLocation: string }).siteLocation).toBe('Yard')
    await waitFor(() => {
      expect(screen.getAllByText('DPR-2026-0007').length).toBeGreaterThan(0)
    })
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Report saved', type: 'success' }),
    )
    expect(onChanged).toHaveBeenCalled()
  })

  it("shows the server's own words when a save is refused, and stays open", async () => {
    mutationFns.CreateDailyReport = vi
      .fn<unknown[], unknown>()
      .mockRejectedValue(new Error('Activity 1: progress must be between 0 and 100'))
    show()
    fireEvent.click(button('Save draft'))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        message: 'Activity 1: progress must be between 0 and 100',
        type: 'error',
      })
    })
    expect(screen.getByTestId('dsr-status')).toHaveTextContent('Draft')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the submission check', () => {
  it('says what is missing and keeps Submit disabled until every activity has a photo', () => {
    show()
    expect(screen.getByTestId('dsr-check')).toHaveTextContent(
      'Cannot submit: add at least one activity.',
    )
    expect(button('Submit report')).toBeDisabled()
    type('Activity / work description 1', 'Excavation')
    expect(screen.getByTestId('dsr-check')).toHaveTextContent(
      'Cannot submit: activities without a photo: 1.',
    )
    expect(button('Submit report')).toBeDisabled()
  })

  it('names an activity that has details but no description', () => {
    show()
    fireEvent.change(section('dsr-activities').getByLabelText('Qty 1'), { target: { value: '5' } })
    expect(screen.getByTestId('dsr-check')).toHaveTextContent('activities without a description: 1')
  })

  it('is ready when the saved report has a photo on its activity, and Submit saves nothing it does not have to', async () => {
    mutationFns.SubmitDailyReport = vi.fn<unknown[], unknown>().mockResolvedValue({
      data: {
        submitDailyReport: report({
          status: 'submitted',
          submittedAt: '2026-12-13T12:00:00Z',
          submittedByName: 'Sara',
          photos: [photo()],
        }),
      },
    })
    show({ report: report({ photos: [photo()] }) })
    expect(screen.getByTestId('dsr-check')).toHaveTextContent(
      'Ready to submit. All activities have photos.',
    )
    expect(screen.getByTestId('photo-status-a1')).toHaveTextContent('Photos: 1')
    fireEvent.click(button('Submit report'))
    await waitFor(() => {
      expect(mutationFns.SubmitDailyReport).toHaveBeenCalledTimes(1)
    })
    expect(callArg('SubmitDailyReport').variables).toEqual({ id: 'rep-1' })
    expect(mutationFns.UpdateDailyReport).not.toHaveBeenCalled() // nothing was changed, so nothing was saved first
  })

  it('saves what was changed before it submits, in that order', async () => {
    const order: string[] = []
    mutationFns.UpdateDailyReport = vi.fn<unknown[], unknown>().mockImplementation(() => {
      order.push('update')
      return Promise.resolve({
        data: { updateDailyReport: report({ siteLocation: 'Yard', photos: [photo()] }) },
      })
    })
    mutationFns.SubmitDailyReport = vi.fn<unknown[], unknown>().mockImplementation(() => {
      order.push('submit')
      return Promise.resolve({
        data: {
          submitDailyReport: report({
            status: 'submitted',
            submittedAt: '2026-12-13T12:00:00Z',
            photos: [photo()],
          }),
        },
      })
    })
    show({ report: report({ photos: [photo()] }) })
    type('Site / location', 'Yard')
    fireEvent.click(button('Submit report'))
    await waitFor(() => {
      expect(order).toEqual(['update', 'submit'])
    })
  })

  it('locks the report once it is submitted: a banner, a Submitted tag and no Save or Submit', async () => {
    mutationFns.SubmitDailyReport = vi.fn<unknown[], unknown>().mockResolvedValue({
      data: {
        submitDailyReport: report({
          status: 'submitted',
          submittedAt: '2026-12-13T12:00:00Z',
          submittedByName: 'Sara',
          photos: [photo()],
        }),
      },
    })
    show({ report: report({ photos: [photo()] }) })
    fireEvent.click(button('Submit report'))
    await waitFor(() => {
      expect(screen.getByTestId('dsr-status')).toHaveTextContent('Submitted')
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Submitted on 2026-12-13 by Sara. This report is locked.',
    )
    expect(screen.queryByRole('button', { name: 'Submit report' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    expect(screen.getByLabelText('Site / location')).toBeDisabled()
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Report submitted and locked.' }),
    )
  })
})

describe('photos', () => {
  it('will not take a photo for an activity that has no description yet', () => {
    show()
    fireEvent.click(button('Attach photo'))
    expect(addToast).toHaveBeenCalledWith({
      message: 'Describe the activity before attaching a photo.',
      type: 'error',
    })
  })

  it('saves the report first, uploads the picture, then attaches it to its activity', async () => {
    const calls: string[] = []
    mutationFns.CreateDailyReport = vi.fn<unknown[], unknown>().mockImplementation(() => {
      calls.push('create')
      return Promise.resolve({
        data: {
          createDailyReport: report({
            activities: [{ id: 'will-be-replaced', name: 'Excavation' }],
          }),
        },
      })
    })
    mutationFns.RequestUploadUrl = vi.fn<unknown[], unknown>().mockImplementation(() => {
      calls.push('upload-url')
      return Promise.resolve({ data: { requestUploadUrl: { fileId: 'file-9' } } })
    })
    mutationFns.AddDailyReportPhoto = vi
      .fn<unknown[], unknown>()
      .mockImplementation((arg: unknown) => {
        calls.push('attach')
        const act = (arg as { variables: { activityId: string } }).variables.activityId
        return Promise.resolve({
          data: {
            addDailyReportPhoto: report({
              activities: [{ id: act, name: 'Excavation' }],
              photos: [photo({ activityId: act })],
            }),
          },
        })
      })
    show()
    type('Activity / work description 1', 'Excavation')
    fireEvent.click(button('Attach photo'))
    pickPhoto(jpeg('trench.jpg'))
    await waitFor(() => {
      expect(mutationFns.AddDailyReportPhoto).toHaveBeenCalledTimes(1)
    })
    expect(calls).toEqual(['create', 'upload-url', 'attach'])
    const sent = callArg('AddDailyReportPhoto').variables
    expect(sent.reportId).toBe('rep-1')
    expect(sent.fileId).toBe('file-9')
    // the id of the activity is the one the form holds, the one the server stored with the report
    const created = (
      callArg('CreateDailyReport').variables.input as { activities: { id: string; name: string }[] }
    ).activities
    expect(sent.activityId).toBe(created[0]?.id)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shows how many photos an activity has, and takes one off', async () => {
    mutationFns.DeleteDailyReportFile = vi
      .fn<unknown[], unknown>()
      .mockResolvedValue({ data: { deleteDailyReportFile: true } })
    show({
      report: report({
        photos: [photo(), photo({ id: 'att-2', fileId: 'file-2', filename: 'second.jpg' })],
      }),
    })
    expect(screen.getByTestId('photo-status-a1')).toHaveTextContent('Photos: 2')
    fireEvent.click(button('Remove the photo: trench.jpg'))
    await waitFor(() => {
      expect(mutationFns.DeleteDailyReportFile).toHaveBeenCalledTimes(1)
    })
    expect(callArg('DeleteDailyReportFile').variables).toEqual({
      reportId: 'rep-1',
      attachmentId: 'att-1',
    })
    await waitFor(() => {
      expect(screen.getByTestId('photo-status-a1')).toHaveTextContent('Photos: 1')
    })
    expect(screen.queryByText('trench.jpg')).toBeNull()
  })

  it('refuses a file that is not a picture, and one over the size limit, before anything is uploaded', () => {
    show({ report: report() })
    fireEvent.click(button('Attach photo'))
    pickPhoto(new File(['x'], 'plan.pdf', { type: 'application/pdf' }))
    expect(addToast).toHaveBeenCalledWith({ message: 'Photos must be image files.', type: 'error' })
    fireEvent.click(button('Attach photo'))
    const big = new File(['x'], 'huge.jpg', { type: 'image/jpeg' })
    Object.defineProperty(big, 'size', { value: 16 * 1024 * 1024 })
    pickPhoto(big)
    expect(addToast).toHaveBeenCalledWith({
      message: 'That photo is larger than 15 MB.',
      type: 'error',
    })
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("shows the server's refusal of a photo and leaves the report as it was", async () => {
    mutationFns.AddDailyReportPhoto = vi
      .fn<unknown[], unknown>()
      .mockRejectedValue(new Error('An activity can have at most 10 photos'))
    show({ report: report() })
    fireEvent.click(button('Attach photo'))
    pickPhoto(jpeg())
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        message: 'An activity can have at most 10 photos',
        type: 'error',
      })
    })
    expect(screen.getByTestId('photo-status-a1')).toHaveTextContent('No photo – required')
  })

  it('opens a photo through a short-lived link, in a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    clientQuery.mockResolvedValue({
      data: { fileDownloadUrl: { downloadUrl: 'https://files.test/trench.jpg' } },
    })
    show({ report: report({ photos: [photo()] }) })
    fireEvent.click(button('trench.jpg'))
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith('https://files.test/trench.jpg', '_blank', 'noopener')
    })
    expect((clientQuery.mock.calls as unknown[][])[0]?.[0]).toMatchObject({
      variables: { fileId: 'file-1', disposition: 'inline' },
    })
    open.mockRestore()
  })
})

describe('a submitted report', () => {
  const submittedRow = (over: Partial<DailyReportRow> = {}) =>
    report({
      status: 'submitted',
      submittedAt: '2026-12-13T12:00:00Z',
      submittedByName: 'Sara',
      photos: [photo()],
      ...over,
    })

  it('cannot be changed: every box is off and there is no add, remove or attach', () => {
    show({ report: submittedRow() })
    expect(screen.getByLabelText('Activity / work description 1')).toBeDisabled()
    expect(screen.getByLabelText('Site / location')).toBeDisabled()
    for (const name of [/^\+ /, /Attach photo/, /Remove row/, /Remove the photo/]) {
      expect(screen.queryAllByRole('button', { name })).toHaveLength(0)
    }
    expect(closeButton()).toBeInTheDocument()
  })

  it('offers Reopen to the people the server says may reopen, and to nobody else', () => {
    const { unmount } = show({ report: submittedRow({ callerCanReopen: false }) })
    expect(screen.queryByRole('button', { name: 'Reopen report' })).toBeNull()
    unmount()
    show({ report: submittedRow({ callerCanReopen: true }) })
    expect(screen.getByRole('button', { name: 'Reopen report' })).toBeInTheDocument()
  })

  it('asks before it reopens, and turns the report back into an editable draft', async () => {
    mutationFns.ReopenDailyReport = vi
      .fn<unknown[], unknown>()
      .mockResolvedValue({ data: { reopenDailyReport: report({ photos: [photo()] }) } })
    show({ report: submittedRow({ callerCanReopen: true }) })
    confirmSpy.mockReturnValueOnce(false)
    fireEvent.click(button('Reopen report'))
    expect(mutationFns.ReopenDailyReport).not.toHaveBeenCalled()
    fireEvent.click(button('Reopen report'))
    await waitFor(() => {
      expect(mutationFns.ReopenDailyReport).toHaveBeenCalledTimes(1)
    })
    expect(callArg('ReopenDailyReport').variables).toEqual({ id: 'rep-1' })
    await waitFor(() => {
      expect(screen.getByTestId('dsr-status')).toHaveTextContent('Draft')
    })
    expect(screen.getByLabelText('Site / location')).toBeEnabled()
  })
})

describe('someone who can only read', () => {
  it('sees the draft but cannot change, save or submit it', () => {
    show({ report: report({ photos: [photo()] }), isEditable: false })
    expect(screen.getByText('View only')).toBeInTheDocument()
    expect(screen.getByLabelText('Site / location')).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Submit report' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Attach photo' })).toBeNull()
  })
})

describe('the sections', () => {
  it('works the stoppage hours out from the two times, and adds them up', () => {
    show({ report: report() })
    fireEvent.click(button('+ Add stoppage'))
    const reason = screen.getByLabelText<HTMLSelectElement>('Reason 1')
    expect([...reason.options].map((o) => o.textContent)).toEqual([
      'Choose…',
      'Rain',
      'Wind / dust storm',
      'Genset damaged',
      'Equipment breakdown',
      'Power cut',
      'Material shortage',
      'Permit / PTW delay',
      'Client instruction',
      'Security',
      'Other',
    ])
    fireEvent.change(reason, { target: { value: 'genset_damaged' } })
    type('From 1', '10:00')
    type('To 1', '12:30')
    const hours = section('dsr-stoppages').getByLabelText('Hours 1')
    expect(hours).toHaveValue(2.5)
    expect(hours).toHaveAttribute('readonly')
    expect(within(screen.getByTestId('dsr-stoppages-totals')).getByText('2.5')).toBeInTheDocument()
  })

  it('lets the hours be typed while the times are not both there', () => {
    show({ report: report() })
    fireEvent.click(button('+ Add stoppage'))
    fireEvent.change(section('dsr-stoppages').getByLabelText('Hours 1'), {
      target: { value: '1.5' },
    })
    expect(section('dsr-stoppages').getByLabelText('Hours 1')).not.toHaveAttribute('readonly')
    expect(within(screen.getByTestId('dsr-stoppages-totals')).getByText('1.5')).toBeInTheDocument()
  })

  it('adds up the workers of each group on its own', () => {
    show({ report: report() })
    fireEvent.change(section('dsr-company-workers').getByLabelText('Number 1'), {
      target: { value: '2' },
    })
    const totals = screen.getByTestId('dsr-company-workers-totals')
    expect(within(totals).getByText('2')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('dsr-daily-workers-totals')).getByText('0'),
    ).toBeInTheDocument()
  })

  it('adds and removes rows', () => {
    show({ report: report() })
    fireEvent.click(button('+ Add problem'))
    type('Problem 1', 'Late truck')
    expect(screen.getByLabelText('Problem 1')).toHaveValue('Late truck')
    fireEvent.click(section('dsr-problems').getByRole('button', { name: 'Remove row 1' }))
    expect(screen.queryByLabelText('Problem 1')).toBeNull()
  })

  it("names tomorrow's date in the last section", () => {
    show({ report: report({ reportDate: '2026-12-31' }) })
    expect(
      screen.getByRole('heading', { name: '8. Planned activities for tomorrow (2027-01-01)' }),
    ).toBeInTheDocument()
  })
})

describe('closing', () => {
  it('closes at once when nothing was changed', () => {
    show({ report: report() })
    fireEvent.click(closeButton())
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks before throwing unsaved changes away, and stays open if the answer is no', () => {
    show({ report: report() })
    type('Site / location', 'Changed')
    confirmSpy.mockReturnValueOnce(false)
    fireEvent.click(closeButton())
    expect(confirmSpy).toHaveBeenCalledWith('Discard your unsaved changes?')
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('in Arabic', () => {
  it('draws the window in Arabic with no raw translation key on it', async () => {
    await i18n.changeLanguage('ar')
    const { baseElement } = show({ report: report({ photos: [photo()] }) })
    expect(screen.getByText('تقرير الموقع اليومي')).toBeInTheDocument()
    expect(screen.getByTestId('dsr-status')).toHaveTextContent('مسودة')
    expect(screen.getByTestId('dsr-check')).toHaveTextContent('جاهز للتسليم')
    expect(baseElement.textContent).not.toMatch(/\bdsr\./)
  })
})

// a pin on the one thing none of the cases above can see: the file input accepts pictures only
describe('the file picker', () => {
  it('offers pictures only', () => {
    show({ report: report() })
    expect(photoInput().accept).toBe('image/*')
  })
})
