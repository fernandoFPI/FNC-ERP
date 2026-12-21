// A document's title starts as its file's name (playbook #192). The Client Documents and Engineering upload forms used
// to make people type a title that was nearly always the file's own name. The title box starts as the file name without
// its extension, until the person types something of their own; with several Client Documents files and no typed title
// every document keeps its own file name. Renders the real tabs with the upload API and Apollo mocked.
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'

const { post, mocks, mutation, queryResult } = vi.hoisted(() => {
  const mocks = new Map<string, Mock>()
  const mutation = (name: string): Mock => {
    let m = mocks.get(name)
    if (!m) {
      m = vi.fn().mockResolvedValue({ data: {} })
      mocks.set(name, m)
    }
    return m
  }
  // one stable result, so a re-render never looks like new data (playbook #60.3)
  const queryResult = {
    data: { clientDocuments: [], engineeringDocuments: [], docComments: [] },
    loading: false,
    refetch: vi.fn(),
  }
  return { post: vi.fn(), mocks, mutation, queryResult }
})
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  const lazy = [vi.fn(), { data: undefined }]
  return {
    ...actual,
    useQuery: () => queryResult,
    useLazyQuery: () => lazy,
    useMutation: (doc: { definitions: { kind: string; name?: { value: string } }[] }) => [
      // the operation, not a fragment that may come first in the document
      mutation(
        doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? 'unknown',
      ),
    ],
  }
})
vi.mock('../../../../lib/axios', () => ({ api: { post, get: vi.fn() } }))
vi.mock('../../../../hooks/useRecordLock', () => ({
  useRecordLock: () => ({
    lockedByOther: false,
    lockedBy: null,
    acquire: vi.fn(),
    release: vi.fn(),
  }),
}))

import { ClientDocumentsTab, EngineeringTab } from '../ProjectDetail'

function ClientHarness() {
  const { theme } = useTheme()
  return <ClientDocumentsTab projectId="p-1" theme={theme} isAdmin />
}
function EngineeringHarness() {
  const { theme } = useTheme()
  return <EngineeringTab projectId="p-1" projectCode="PRJ-1" theme={theme} isAdmin />
}
const renderIn = (ui: React.ReactElement) =>
  render(
    <MemoryRouter>
      <ThemeProvider>{ui}</ThemeProvider>
    </MemoryRouter>,
  )

// jsdom's File has no arrayBuffer(), which the real upload code calls.
function makeFile(name: string, type = 'application/pdf'): File {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(1)) })
  return f
}

/** Clicks the file zone, takes the <input type=file> the page makes for it and "chooses" the files in it. */
function chooseFiles(zoneText: RegExp, files: File[]) {
  const made: HTMLInputElement[] = []
  const original = document.createElement.bind(document)
  const spy = vi.spyOn(document, 'createElement').mockImplementation(((
    tag: string,
    opts?: ElementCreationOptions,
  ) => {
    const el = original(tag, opts)
    if (tag === 'input') made.push(el as HTMLInputElement)
    return el
  }) as typeof document.createElement)
  try {
    fireEvent.click(screen.getByText(zoneText))
  } finally {
    spy.mockRestore()
  }
  const input = made.at(-1)
  if (!input) throw new Error('the page made no file input')
  Object.defineProperty(input, 'files', { value: files })
  const handler = input.onchange as ((e: Event) => unknown) | null
  if (!handler) throw new Error('the file input has no change handler')
  void handler(new Event('change'))
}

function firstButton(name: RegExp): HTMLElement {
  const el = screen.getAllByRole('button', { name }).at(0)
  if (!el) throw new Error('no button')
  return el
}
function lastButton(name: RegExp): HTMLElement {
  const el = screen.getAllByRole('button', { name }).at(-1)
  if (!el) throw new Error('no button')
  return el
}
const titleBox = (placeholder: RegExp | string): HTMLInputElement => {
  const el = screen.getByPlaceholderText(placeholder)
  if (!(el instanceof HTMLInputElement)) throw new Error('not an input')
  return el
}
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)
function lastVariables(m: Mock): Record<string, unknown> {
  const arg = (m.mock.calls.at(-1) as unknown[] | undefined)?.at(0) as
    | { variables: Record<string, unknown> }
    | undefined
  if (!arg) throw new Error('not called')
  return arg.variables
}
const allTitles = (m: Mock): unknown[] =>
  (m.mock.calls as { variables: { title: unknown } }[][]).map((c) => c[0]?.variables.title)

let n = 0
beforeEach(() => {
  n = 0
  for (const m of mocks.values()) m.mockReset().mockResolvedValue({ data: {} })
  post
    .mockReset()
    .mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/files/upload-url' ? { fileId: `file-${++n}` } : {} }),
    )
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('Client Documents: the title starts as the file name', () => {
  const TITLE = /RFQ Package/
  const openUpload = () => {
    fireEvent.click(firstButton(/^Upload Document$/))
  }
  const ZONE = /Click to select files/
  const upload = () => mutation('UploadClientDocument')
  const submit = () => {
    fireEvent.click(lastButton(/^Upload Document$/))
  }

  it('fills the title from the chosen file, without its extension', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    expect(titleBox(TITLE)).toHaveValue('')
    chooseFiles(ZONE, [makeFile('Civil works BOQ.v2.xlsx')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Civil works BOQ.v2')
    })
  })

  it('saves the document under that title, so the person does not have to type it', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    chooseFiles(ZONE, [makeFile('Site plan.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Site plan')
    })
    submit()
    await waitFor(() => {
      expect(upload()).toHaveBeenCalledTimes(1)
    })
    expect(lastVariables(upload())).toMatchObject({ title: 'Site plan', fileId: 'file-1' })
  })

  it('keeps what the person typed, whatever file is chosen', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    fireEvent.change(titleBox(TITLE), { target: { value: 'My own title' } })
    chooseFiles(ZONE, [makeFile('Site plan.pdf')])
    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(screen.getByText(/Site plan\.pdf/)).toBeInTheDocument()
    })
    expect(titleBox(TITLE)).toHaveValue('My own title')
    submit()
    await waitFor(() => {
      expect(upload()).toHaveBeenCalled()
    })
    expect(lastVariables(upload()).title).toBe('My own title')
  })

  it('lets the person change the filled-in title, and clear it to type another', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    chooseFiles(ZONE, [makeFile('Site plan.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Site plan')
    })
    fireEvent.change(titleBox(TITLE), { target: { value: '' } })
    expect(titleBox(TITLE)).toHaveValue('')
    fireEvent.change(titleBox(TITLE), { target: { value: 'Revised site plan' } })
    expect(titleBox(TITLE)).toHaveValue('Revised site plan')
  })

  it('with several files and no typed title, every document keeps its own file name', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    chooseFiles(ZONE, [makeFile('Drawing A.pdf'), makeFile('Drawing B.dwg', 'application/acad')])
    await waitFor(() => {
      expect(screen.getByText(/Drawing B\.dwg/)).toBeInTheDocument()
    })
    // the box is empty and says what happens instead of asking for a title
    expect(titleBox(/Each file keeps its own name/)).toHaveValue('')
    submit()
    await waitFor(() => {
      expect(upload()).toHaveBeenCalledTimes(2)
    })
    expect(allTitles(upload())).toEqual(['Drawing A', 'Drawing B'])
  })

  it('with several files and a typed title, the title goes in front of every name', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    fireEvent.change(titleBox(TITLE), { target: { value: 'Tender set' } })
    chooseFiles(ZONE, [makeFile('Drawing A.pdf'), makeFile('Drawing B.dwg')])
    await waitFor(() => {
      expect(screen.getByText(/Drawing B\.dwg/)).toBeInTheDocument()
    })
    submit()
    await waitFor(() => {
      expect(upload()).toHaveBeenCalledTimes(2)
    })
    expect(allTitles(upload())).toEqual(['Tender set — Drawing A', 'Tender set — Drawing B'])
  })

  it('the Upload button stays held back until there is a file, and a title or several files', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    const last = () => lastButton(/^Upload Document$/)
    expect(last()).toBeDisabled()
    fireEvent.change(titleBox(TITLE), { target: { value: 'Typed but no file' } })
    expect(last()).toBeDisabled()
    chooseFiles(ZONE, [makeFile('a.pdf')])
    await waitFor(() => {
      expect(last()).toBeEnabled()
    })
  })

  it('a file name that is only an extension is used whole, never an empty title', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    chooseFiles(ZONE, [makeFile('.config')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('.config')
    })
  })

  it('after a typed title was abandoned, the next form starts from the file name again', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    fireEvent.change(titleBox(TITLE), { target: { value: 'Typed then cancelled' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    openUpload()
    expect(titleBox(TITLE)).toHaveValue('')
    chooseFiles(ZONE, [makeFile('Fresh start.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Fresh start')
    })
  })

  it('starts empty again the next time the form is opened', async () => {
    renderIn(<ClientHarness />)
    openUpload()
    chooseFiles(ZONE, [makeFile('Site plan.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Site plan')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    openUpload()
    expect(titleBox(TITLE)).toHaveValue('')
    expect(toasts()).toEqual([])
  })
})

describe('Engineering: the title starts as the file name', () => {
  const TITLE = 'Document title'
  const ZONE = /Click to browse or drop a file/
  const create = () => mutation('CreateEngineeringDoc')
  const openAdd = () => {
    fireEvent.click(firstButton(/Add Document/))
  }
  const submit = () => {
    fireEvent.click(lastButton(/^Add Document$/))
  }

  it('fills the title from the chosen file, without its extension', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    expect(titleBox(TITLE)).toHaveValue('')
    chooseFiles(ZONE, [makeFile('Pump layout rev B.dwg', 'application/acad')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Pump layout rev B')
    })
  })

  it('saves the document under that title with the file attached', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    chooseFiles(ZONE, [makeFile('Pump layout.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Pump layout')
    })
    submit()
    await waitFor(() => {
      expect(create()).toHaveBeenCalledTimes(1)
    })
    expect(lastVariables(create())).toMatchObject({ title: 'Pump layout', fileId: 'file-1' })
  })

  it('keeps what the person typed when a file is chosen afterwards', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    fireEvent.change(titleBox(TITLE), { target: { value: 'General arrangement' } })
    chooseFiles(ZONE, [makeFile('Pump layout.pdf')])
    await waitFor(() => {
      expect(screen.getByText(/Pump layout\.pdf/)).toBeInTheDocument()
    })
    expect(titleBox(TITLE)).toHaveValue('General arrangement')
    submit()
    await waitFor(() => {
      expect(create()).toHaveBeenCalled()
    })
    expect(lastVariables(create()).title).toBe('General arrangement')
  })

  it('follows the file when it is replaced, until the person types a title', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    chooseFiles(ZONE, [makeFile('First.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('First')
    })
    chooseFiles(/Click to replace/, [makeFile('Second.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Second')
    })
    fireEvent.change(titleBox(TITLE), { target: { value: 'Mine' } })
    chooseFiles(/Click to replace/, [makeFile('Third.pdf')])
    await waitFor(() => {
      expect(screen.getByText(/Third\.pdf/)).toBeInTheDocument()
    })
    expect(titleBox(TITLE)).toHaveValue('Mine')
  })

  it('still needs a title: with no file and nothing typed the document is not added', () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    expect(lastButton(/^Add Document$/)).toBeDisabled()
    expect(create()).not.toHaveBeenCalled()
  })

  it('after a typed title was abandoned, the next form starts from the file name again', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    fireEvent.change(titleBox(TITLE), { target: { value: 'Typed then cancelled' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    openAdd()
    expect(titleBox(TITLE)).toHaveValue('')
    chooseFiles(ZONE, [makeFile('Fresh start.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Fresh start')
    })
  })

  it('starts empty again the next time the form is opened', async () => {
    renderIn(<EngineeringHarness />)
    openAdd()
    chooseFiles(ZONE, [makeFile('Pump layout.pdf')])
    await waitFor(() => {
      expect(titleBox(TITLE)).toHaveValue('Pump layout')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    openAdd()
    expect(titleBox(TITLE)).toHaveValue('')
  })
})
