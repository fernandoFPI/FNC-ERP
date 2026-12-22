// The project Client Documents tab in the shared frame (playbook #140): a header with Upload Document and four figures, the six
// categories as tabs with their counts, one compact line per document (ONE visible button, Preview; the rest in a menu), a click that
// opens the details with every older revision, Archive / Restore that act at once with an Undo, and Delete that asks first with the
// shared dialog. Renders the real tab with the data and the API stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'
import { useToastStore } from '../../../../store/toastStore'

vi.mock('../../../../lib/axios', () => ({ api: { post: vi.fn(), get: vi.fn() } }))

type Fn = (...a: unknown[]) => unknown
const hoisted = vi.hoisted(() => ({
  docs: [] as unknown[],
  mutate: {} as Record<string, Fn>,
  refetch: (() => undefined) as Fn,
}))

interface Def {
  kind?: string
  name?: { value?: string }
}
const opName = (doc: { definitions?: Def[] }) =>
  doc.definitions?.find((d) => d.kind === 'OperationDefinition')?.name?.value

vi.mock('@apollo/client', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  const result = { data: undefined as unknown, loading: false, refetch: () => Promise.resolve({}) }
  return {
    ...actual,
    useQuery: (doc: { definitions?: Def[] }) => {
      if (opName(doc) === 'ClientDocuments') {
        result.data = { clientDocuments: hoisted.docs }
        result.refetch = hoisted.refetch as unknown as () => Promise<object>
        return result
      }
      return { data: undefined, loading: false, refetch: () => Promise.resolve({}) }
    },
    useLazyQuery: () => [vi.fn(), { data: undefined, loading: false }],
    useMutation: (doc: { definitions?: Def[] }) => {
      const name = opName(doc) ?? 'x'
      hoisted.mutate[name] ??= vi.fn(() => Promise.resolve({ data: {} }))
      return [hoisted.mutate[name], { loading: false }]
    },
  }
})

import { ClientDocumentsTab } from '../ProjectDetail'

const rev = (id: string, revision: string, date: string, status = 'superseded') => ({
  id,
  fileId: `f-${id}`,
  category: 'rfq_tender',
  title: 'Tender package',
  documentNumber: 'CD-0001',
  revision,
  description: null,
  receivedFrom: 'MoH',
  transmissionDate: date,
  status,
  uploadedByName: 'Sara',
  downloadUrl: `https://files.test/${id}`,
  previewUrl: null,
  filename: `${id}.pdf`,
  createdAt: `${date}T08:00:00Z`,
})
const doc = (over: Record<string, unknown>) => ({
  id: 'd',
  projectId: 'p-1',
  fileId: 'f',
  category: 'rfq_tender',
  title: 'Doc',
  documentNumber: null,
  revision: null,
  description: null,
  receivedFrom: null,
  transmissionDate: '2026-09-01',
  status: 'active',
  parentDocumentId: null,
  uploadedByName: 'Sara',
  downloadUrl: 'https://files.test/x',
  previewUrl: 'https://files.test/p',
  filename: 'x.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 10,
  revisions: [] as unknown[],
  createdAt: '2026-09-01T08:00:00Z',
  ...over,
})

const DOCS = [
  doc({
    id: 'd1',
    title: 'Tender package, Block B',
    documentNumber: 'CD-0001',
    revision: 'C',
    receivedFrom: 'MoH Directorate',
    transmissionDate: '2026-09-14',
    description: 'Final tender documents.',
    revisions: [rev('r2', 'B', '2026-08-30'), rev('r1', 'A', '2026-08-12')],
  }),
  doc({
    id: 'd2',
    category: 'drawings',
    title: 'Architectural drawings, set 1',
    documentNumber: 'CD-0002',
    revision: 'B',
    receivedFrom: 'Consultant ABC',
    transmissionDate: '2026-09-20',
    revisions: [rev('r3', 'A', '2026-09-02')],
  }),
  doc({
    id: 'd3',
    category: 'boq_specs',
    title: 'BOQ, civil works',
    documentNumber: 'CD-0003',
    receivedFrom: 'MoH Directorate',
    transmissionDate: '2026-10-18',
  }),
  doc({
    id: 'd4',
    category: 'other',
    title: 'Site photos, existing building',
    receivedFrom: 'Site team',
    transmissionDate: '2026-08-05',
    status: 'archived',
    downloadUrl: null,
    previewUrl: null,
  }),
]

function Harness({ isAdmin }: { isAdmin: boolean }) {
  const { theme } = useTheme()
  return <ClientDocumentsTab projectId="p-1" theme={theme} isAdmin={isAdmin} />
}
function show(isAdmin = true) {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <Harness isAdmin={isAdmin} />
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error('missing element')
  return v
}
const rowOf = (id: string) => screen.getByTestId(`cd-doc-${id}`)
const menuOf = (title: string) =>
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}` }))
const menuItems = () => screen.queryAllByRole('menuitem').map((m) => m.textContent)
const tabsNav = () => screen.getByRole('navigation', { name: 'Document categories' })
const kpi = (id: string) => screen.getByTestId(`cd-kpi-${id}`)

beforeEach(async () => {
  await i18n.changeLanguage('en')
  hoisted.docs = DOCS
  hoisted.mutate = {}
  hoisted.refetch = vi.fn(() => Promise.resolve({}))
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('Client Documents: the header', () => {
  it('shows Upload Document and the four figures', () => {
    show()
    expect(
      within(screen.getByTestId('cd-header-action')).getByRole('button', {
        name: 'Upload Document',
      }),
    ).toBeTruthy()
    expect(within(kpi('documents')).getByText('4')).toBeTruthy()
    expect(within(kpi('documents')).getByText('3 active')).toBeTruthy()
    // two documents carry older revisions
    expect(within(kpi('revisions')).getByText('2')).toBeTruthy()
    expect(within(kpi('archived')).getByText('1')).toBeTruthy()
    // the newest date is the BOQ's
    expect(within(kpi('last')).getByText('2026-10-18')).toBeTruthy()
    expect(within(kpi('last')).getByText('BOQ, civil works')).toBeTruthy()
  })

  it('Upload Document stays open to someone without edit rights (the gate it always had)', () => {
    show(false)
    expect(screen.getByTestId('cd-header-action')).toBeTruthy()
  })

  it('Upload Document opens the existing upload dialog', () => {
    show()
    fireEvent.click(within(screen.getByTestId('cd-header-action')).getByRole('button'))
    expect(screen.getByText('Upload Client Document')).toBeTruthy()
  })

  it('an empty project shows a dash and says nothing is there yet', () => {
    hoisted.docs = []
    show()
    expect(within(kpi('last')).getByText('—')).toBeTruthy()
    expect(within(kpi('last')).getByText('No documents yet')).toBeTruthy()
    expect(screen.getByTestId('cd-empty')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Upload First Document' })).toBeTruthy()
  })
})

describe('Client Documents: categories and search', () => {
  it('has All and the six categories as tabs with their counts', () => {
    show()
    const nav = tabsNav()
    expect(within(nav).getByRole('button', { name: /All Documents/ }).textContent).toContain('(4)')
    expect(within(nav).getByRole('button', { name: /Technical Drawings/ }).textContent).toContain(
      '(1)',
    )
    expect(within(nav).getByRole('button', { name: /RFQ \/ Tender/ }).textContent).toContain('(1)')
    // a category with nothing in it has no count
    expect(within(nav).getByRole('button', { name: /^Contracts$/ })).toBeTruthy()
  })

  it('a category tab shows only its documents', () => {
    show()
    fireEvent.click(within(tabsNav()).getByRole('button', { name: /Technical Drawings/ }))
    expect(screen.queryByTestId('cd-doc-d1')).toBeNull()
    expect(screen.getByTestId('cd-doc-d2')).toBeTruthy()
  })

  it('the search looks at the title, the number and who sent it', () => {
    show()
    const box = screen.getByPlaceholderText('Search title, number or sender')
    fireEvent.change(box, { target: { value: 'consultant' } })
    expect(screen.queryByTestId('cd-doc-d1')).toBeNull()
    expect(screen.getByTestId('cd-doc-d2')).toBeTruthy()
    fireEvent.change(box, { target: { value: 'CD-0003' } })
    expect(screen.getByTestId('cd-doc-d3')).toBeTruthy()
    expect(screen.queryByTestId('cd-doc-d2')).toBeNull()
  })

  it('a search with no match says so and offers no upload button', () => {
    show()
    fireEvent.change(screen.getByPlaceholderText('Search title, number or sender'), {
      target: { value: 'zzzz' },
    })
    expect(screen.getByText('No matching documents')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Upload First Document' })).toBeNull()
  })
})

describe('Client Documents: a line', () => {
  it('shows the title, who and when, the revision, the status and ONE visible button', () => {
    show()
    const row = rowOf('d1')
    expect(within(row).getByText('Tender package, Block B')).toBeTruthy()
    expect(within(row).getByText('MoH Directorate · 2026-09-14')).toBeTruthy()
    expect(within(row).getByText('Rev C')).toBeTruthy()
    expect(within(row).getByText('Active')).toBeTruthy()
    const visible = within(row)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent)
    // the toggle on the title, Preview and the menu button: Preview is the only action drawn
    expect(visible).toContain('Preview')
    expect(visible).not.toContain('Download')
    expect(visible).not.toContain('Archive document')
  })

  it('an archived document says Archived and a document with no file offers no Preview', () => {
    show()
    const row = rowOf('d4')
    expect(within(row).getByText('Archived')).toBeTruthy()
    expect(within(row).queryByRole('button', { name: 'Preview' })).toBeNull()
  })

  it('Preview opens the file in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    show()
    fireEvent.click(within(rowOf('d1')).getByRole('button', { name: 'Preview' }))
    expect(open).toHaveBeenCalledWith('https://files.test/p', '_blank')
  })

  it('an administrator finds every other action in the menu', () => {
    show()
    menuOf('Tender package, Block B')
    expect(menuItems()).toEqual([
      'Edit document',
      'Download',
      'Upload new revision',
      'Archive document',
      'Delete document',
    ])
  })

  it('an archived document offers Restore instead of Archive', () => {
    show()
    menuOf('Site photos, existing building')
    expect(menuItems()).toContain('Restore document')
    expect(menuItems()).not.toContain('Archive document')
  })

  it('without edit rights the menu keeps Download and Upload new revision (as before) and loses the rest', () => {
    show(false)
    menuOf('Tender package, Block B')
    expect(menuItems()).toEqual(['Download', 'Upload new revision'])
  })

  it('Edit document opens the existing edit dialog', () => {
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit document' }))
    expect(screen.getByDisplayValue('BOQ, civil works')).toBeTruthy()
  })

  it('Upload new revision opens the existing revision dialog', () => {
    show(false)
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Upload new revision' }))
    expect(screen.getAllByText(/revision/i).length).toBeGreaterThan(0)
    expect(screen.getByRole('dialog', { name: /revision/i })).toBeTruthy()
  })
})

describe('Client Documents: opening a document', () => {
  it('a click shows the details and every older revision with its date', () => {
    show()
    expect(screen.queryByTestId('cd-detail-d1')).toBeNull()
    fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
    const detail = screen.getByTestId('cd-detail-d1')
    expect(within(detail).getByText('CD-0001')).toBeTruthy()
    expect(within(detail).getByText('RFQ / Tender')).toBeTruthy()
    expect(within(detail).getByText('Final tender documents.')).toBeTruthy()
    expect(within(detail).getByText(/^Current/)).toBeTruthy()
    const b = within(detail).getByTestId('cd-revision-r2')
    expect(within(b).getByText('Rev B')).toBeTruthy()
    expect(within(b).getByText(/2026-08-30/)).toBeTruthy()
    expect(
      within(within(detail).getByTestId('cd-revision-r1')).getByText(/2026-08-12/),
    ).toBeTruthy()
  })

  it('a second click closes it', () => {
    show()
    const title = within(rowOf('d1')).getByText('Tender package, Block B')
    fireEvent.click(title)
    fireEvent.click(title)
    expect(screen.queryByTestId('cd-detail-d1')).toBeNull()
  })

  it('a document with no revision number says so', () => {
    show()
    fireEvent.click(within(rowOf('d3')).getByText('BOQ, civil works'))
    expect(screen.getByText('No revision numbers recorded.')).toBeTruthy()
  })

  it('an older revision keeps Preview and, for an administrator, its own menu', () => {
    show()
    fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
    const b = screen.getByTestId('cd-revision-r2')
    expect(within(b).getByRole('button', { name: 'Preview' })).toBeTruthy()
    fireEvent.click(within(b).getByRole('button', { name: 'More actions for Tender package B' }))
    expect(menuItems()).toEqual(['Download', 'Archive document', 'Delete document'])
  })
})

describe('Client Documents: older revisions in the details', () => {
  it('without edit rights an older revision offers only Download', () => {
    show(false)
    fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
    fireEvent.click(
      within(screen.getByTestId('cd-revision-r2')).getByRole('button', {
        name: 'More actions for Tender package B',
      }),
    )
    expect(menuItems()).toEqual(['Download'])
  })

  it('the current revision row repeats no Preview button or menu (the line above already has them)', () => {
    show()
    fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
    const current = within(screen.getByTestId('cd-detail-d1')).getByText(/^Current/).closest<HTMLElement>(
      '[data-testid^="cd-revision-"]',
    )
    const row = must(current)
    expect(within(row).queryByRole('button')).toBeNull()
  })
})

describe('Client Documents: Archive and Restore act at once, with an Undo', () => {
  it('Archive changes the status at once and offers Undo', async () => {
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive document' }))
    await waitFor(() => {
      expect(hoisted.mutate.UpdateClientDocumentStatus).toHaveBeenCalledWith({
        variables: { id: 'd3', status: 'archived' },
      })
    })
    await waitFor(() => {
      expect(useToastStore.getState().toasts.length).toBe(1)
    })
    const toast = useToastStore.getState().toasts[0]
    expect(toast.message).toBe('"BOQ, civil works" archived.')
    expect(toast.actions?.[0].label).toBe('Undo')
  })

  it('Undo puts the document back in the status it had', async () => {
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive document' }))
    await waitFor(() => {
      expect(useToastStore.getState().toasts.length).toBe(1)
    })
    const undo = must(useToastStore.getState().toasts[0].actions?.[0])
    act(() => {
      undo.onClick()
    })
    await waitFor(() => {
      expect(hoisted.mutate.UpdateClientDocumentStatus).toHaveBeenLastCalledWith({
        variables: { id: 'd3', status: 'active' },
      })
    })
  })

  it('Restore brings an archived document back, and its Undo archives it again', async () => {
    show()
    menuOf('Site photos, existing building')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restore document' }))
    await waitFor(() => {
      expect(hoisted.mutate.UpdateClientDocumentStatus).toHaveBeenCalledWith({
        variables: { id: 'd4', status: 'active' },
      })
    })
    await waitFor(() => {
      expect(useToastStore.getState().toasts.length).toBe(1)
    })
    const toast = useToastStore.getState().toasts[0]
    expect(toast.message).toBe('"Site photos, existing building" restored.')
    act(() => {
      must(toast.actions?.[0]).onClick()
    })
    await waitFor(() => {
      expect(hoisted.mutate.UpdateClientDocumentStatus).toHaveBeenLastCalledWith({
        variables: { id: 'd4', status: 'archived' },
      })
    })
  })

  it('a failed archive shows the error and no Undo', async () => {
    hoisted.mutate.UpdateClientDocumentStatus = vi.fn(() =>
      Promise.reject(new Error('Not allowed')),
    )
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive document' }))
    await waitFor(() => {
      expect(useToastStore.getState().toasts.length).toBe(1)
    })
    const toast = useToastStore.getState().toasts[0]
    expect(toast.message).toBe('Not allowed')
    expect(toast.actions).toBeUndefined()
  })
})

describe('Client Documents: Delete asks first', () => {
  it('chooses Delete, sees the question, and nothing is deleted until it is confirmed', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete document' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete document' })
    expect(within(dialog).getByText('Delete "BOQ, civil works"?')).toBeTruthy()
    expect(hoisted.mutate.DeleteClientDocument).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => {
      expect(hoisted.mutate.DeleteClientDocument).toHaveBeenCalledWith({ variables: { id: 'd3' } })
    })
    expect(confirm).not.toHaveBeenCalled()
  })

  it('Cancel leaves the document alone', () => {
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete document' }))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete document' })).getByRole('button', {
        name: 'Cancel',
      }),
    )
    expect(hoisted.mutate.DeleteClientDocument).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Delete document' })).toBeNull()
  })

  it('deleting an older revision asks first too and deletes that revision', async () => {
    show()
    fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
    fireEvent.click(
      within(screen.getByTestId('cd-revision-r1')).getByRole('button', {
        name: 'More actions for Tender package A',
      }),
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete document' }))
    expect(hoisted.mutate.DeleteClientDocument).not.toHaveBeenCalled()
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete document' })).getByRole('button', {
        name: 'Delete',
      }),
    )
    await waitFor(() => {
      expect(hoisted.mutate.DeleteClientDocument).toHaveBeenCalledWith({ variables: { id: 'r1' } })
    })
  })

  it('a refused delete keeps the dialog and shows the reason', async () => {
    hoisted.mutate.DeleteClientDocument = vi.fn(() => Promise.reject(new Error('Cannot delete')))
    show()
    menuOf('BOQ, civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete document' }))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Delete document' })).getByRole('button', {
        name: 'Delete',
      }),
    )
    await waitFor(() => {
      expect(useToastStore.getState().toasts.some((x) => x.message === 'Cannot delete')).toBe(true)
    })
    expect(screen.getByRole('dialog', { name: 'Delete document' })).toBeTruthy()
  })
})

describe('Client Documents: language', () => {
  it('draws no raw translation key in Arabic and English', async () => {
    for (const lng of ['en', 'ar']) {
      await act(async () => {
        await i18n.changeLanguage(lng)
      })
      const { unmount } = show()
      fireEvent.click(within(rowOf('d1')).getByText('Tender package, Block B'))
      expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      unmount()
    }
    await i18n.changeLanguage('en')
  })
})
