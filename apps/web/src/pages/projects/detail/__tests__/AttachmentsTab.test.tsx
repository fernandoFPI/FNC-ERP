// The project's Attachments tab lists every file uploaded for the project, not only the ones uploaded
// through itself (playbook #52): on AW-PRJ-2026-0080 a document in Client Documents left the tab at
// "0 documents". Since the shared project-tab frame it also has a header (Upload document and four totals),
// a search box and one row of source chips, the newest 50 files with "Show more", and a removal that asks first.
// Renders the real tab with the server's list mocked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { MockedProvider } from '@apollo/client/testing'
import i18n from '../../../../i18n'
import { ThemeProvider } from '../../../../theme/ThemeContext'
import { useTheme } from '../../../../theme/ThemeContext'
import { PROJECT_FILES_QUERY } from '../../../../graphql/projects'

const post = vi.hoisted(() => vi.fn())
const get = vi.hoisted(() => vi.fn())
const del = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/axios', () => ({ api: { post, get, delete: del } }))
const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

import { AttachmentsTab } from '../ProjectDetail'

const PROJECT_ID = 'p-1'

let seq = 0
const row = (over: Record<string, unknown>) => ({
  source: 'attachments',
  tab: 'attachments',
  fileId: `f-${++seq}`,
  filename: 'file.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  title: 'file.pdf',
  detail: null,
  uploadedAt: '2026-11-03 10:00:00+00',
  attachmentId: null,
  ...over,
})

const ownTechnical = row({
  title: '[Technical] plan.pdf',
  filename: 'plan.pdf',
  attachmentId: 'att-1',
  fileId: 'f-own1',
  uploadedAt: '2026-11-05 10:00:00+00',
})
const ownCommercial = row({
  title: '[Commercial] boq.xlsx',
  filename: 'boq.xlsx',
  attachmentId: 'att-2',
  fileId: 'f-own2',
})
const clientDoc = row({
  source: 'client_documents',
  tab: 'client_documents',
  title: 'Tender drawing',
  detail: 'CD-001 · Rev B',
  filename: 'WhatsApp Image.jpeg',
  mimeType: 'image/jpeg',
  fileId: 'f-cd',
  uploadedAt: '2026-11-01 10:00:00+00',
})
const bidPackage = row({
  source: 'bid_technical',
  tab: 'bidding',
  title: 'package.zip',
  filename: 'package.zip',
  mimeType: 'application/zip',
  fileId: 'f-bid',
  sizeBytes: 1024 * 1024,
  uploadedAt: '2026-11-04 10:00:00+00',
})

function Harness(props: {
  visibleTabs: string[]
  viewerRole?: 'admin' | 'pm' | 'technical' | 'commercial' | 'both' | 'none'
  isAdmin?: boolean
  onOpenTab?: (tab: string) => void
}) {
  const { theme } = useTheme()
  return (
    <AttachmentsTab
      projectId={PROJECT_ID}
      theme={theme}
      isAdmin={props.isAdmin ?? true}
      viewerRole={props.viewerRole ?? 'admin'}
      visibleTabs={props.visibleTabs}
      onOpenTab={props.onOpenTab ?? vi.fn()}
    />
  )
}

function renderTab(
  rows: unknown[],
  tabsAsked: string[],
  props: Parameters<typeof Harness>[0],
  rowsAfter?: unknown[],
) {
  const mk = (r: unknown[]) => ({
    request: { query: PROJECT_FILES_QUERY, variables: { projectId: PROJECT_ID, tabs: tabsAsked } },
    result: { data: { projectFiles: r } },
  })
  return render(
    <MockedProvider mocks={[mk(rows), mk(rowsAfter ?? rows), mk(rowsAfter ?? rows)]} addTypename={false}>
      <MemoryRouter>
        <ThemeProvider>
          <Harness {...props} />
        </ThemeProvider>
      </MemoryRouter>
    </MockedProvider>,
  )
}

const kpi = (id: string) => screen.getByTestId(`at-kpi-${id}`)
const rowsShown = () => screen.queryAllByTestId('at-row')

beforeEach(async () => {
  await i18n.changeLanguage('en')
  view.phone = false
  post.mockReset()
  get.mockReset()
  del.mockReset()
})
afterEach(() => {
  cleanup()
})

describe('AttachmentsTab - every file uploaded for the project', () => {
  it('shows a Client Document and a bid package under Attachments, each with where it came from', async () => {
    renderTab(
      [ownTechnical, clientDoc, bidPackage],
      ['attachments', 'client_documents', 'bidding'],
      {
        visibleTabs: ['overview', 'client_documents', 'bidding', 'attachments', 'team'],
      },
    )

    expect(await screen.findByText('Tender drawing')).toBeInTheDocument()
    expect(screen.getByText('package.zip')).toBeInTheDocument()
    expect(screen.getByText('plan.pdf')).toBeInTheDocument()
    // The kind of file, as a link to its tab, and the document number and revision.
    expect(screen.getByRole('button', { name: 'Client document' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Technical bid package' })).toBeInTheDocument()
    expect(screen.getByText(/CD-001 · Rev B/)).toBeInTheDocument()
    expect(within(kpi('files')).getByText('3')).toBeInTheDocument()
  })

  it('asks the server only for the tabs this viewer can open', async () => {
    // The mock only answers a request for exactly these tabs: a different list would leave the tab
    // empty, so seeing the file proves the request carried just the visible, file-bearing tabs.
    renderTab([clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['overview', 'client_documents', 'attachments', 'procurement', 'team'],
    })
    expect(await screen.findByText('Tender drawing')).toBeInTheDocument()
  })

  it("clicking a file's source takes the user to that tab", async () => {
    const onOpenTab = vi.fn()
    renderTab([clientDoc, bidPackage], ['attachments', 'client_documents', 'bidding'], {
      visibleTabs: ['client_documents', 'bidding', 'attachments'],
      onOpenTab,
    })

    fireEvent.click(await screen.findByRole('button', { name: 'Technical bid package' }))

    expect(onOpenTab).toHaveBeenCalledWith('bidding')
  })

  it("keeps the source button on a phone card too", async () => {
    view.phone = true
    const onOpenTab = vi.fn()
    renderTab([clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
      onOpenTab,
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Client document' }))
    expect(onOpenTab).toHaveBeenCalledWith('client_documents')
  })

  it("narrows to one tab's files with the source chips (which only appear when several tabs have files)", async () => {
    renderTab(
      [ownTechnical, clientDoc, bidPackage],
      ['attachments', 'client_documents', 'bidding'],
      {
        visibleTabs: ['client_documents', 'bidding', 'attachments'],
      },
    )
    await screen.findByText('Tender drawing')

    const chips = screen.getByRole('group', { name: 'Filter by source' })
    fireEvent.click(within(chips).getByRole('button', { name: /^Bidding Stage/ }))

    expect(screen.getByText('package.zip')).toBeInTheDocument()
    expect(screen.queryByText('Tender drawing')).not.toBeInTheDocument()
    expect(screen.queryByText('plan.pdf')).not.toBeInTheDocument()
    // the old category chip row is gone from the list view
    expect(screen.queryByRole('button', { name: /^Technical\b(?!.*package)/ })).not.toBeInTheDocument()
  })

  it('has no source chips when only this tab has files', async () => {
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    expect(screen.queryByRole('group', { name: 'Filter by source' })).not.toBeInTheDocument()
  })

  it('says there are no documents when the project has none', async () => {
    renderTab([], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await waitFor(() => {
      expect(screen.getByText(/No documents found/i)).toBeInTheDocument()
    })
  })

  it('keeps a Commercial-tagged upload from a technical team member, and out of the totals', async () => {
    renderTab([ownTechnical, ownCommercial, clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
      viewerRole: 'technical',
      isAdmin: false,
    })
    await screen.findByText('Tender drawing')

    expect(screen.getByText('plan.pdf')).toBeInTheDocument()
    expect(screen.queryByText('boq.xlsx')).not.toBeInTheDocument()
    expect(within(kpi('files')).getByText('2')).toBeInTheDocument()
  })
})

describe('AttachmentsTab - header and totals', () => {
  it('shows four figures: files, uploaded here, from other tabs and the total size', async () => {
    renderTab(
      [ownTechnical, ownCommercial, clientDoc, bidPackage],
      ['attachments', 'client_documents', 'bidding'],
      { visibleTabs: ['client_documents', 'bidding', 'attachments'] },
    )
    await screen.findByText('Tender drawing')

    expect(within(kpi('files')).getByText('4')).toBeInTheDocument()
    expect(within(kpi('files')).getByText('Sources: 3')).toBeInTheDocument()
    expect(within(kpi('own')).getByText('2')).toBeInTheDocument()
    expect(within(kpi('other')).getByText('2')).toBeInTheDocument()
    // 2048 * 3 + 1 MB
    expect(within(kpi('size')).getByText('1.0 MB')).toBeInTheDocument()
    expect(within(kpi('size')).getByText('Added up from the file sizes')).toBeInTheDocument()
  })

  it('leaves a file with no size out of the total and says so, instead of guessing', async () => {
    renderTab(
      [ownTechnical, row({ title: 'no size', filename: 'n.bin', sizeBytes: null })],
      ['attachments', 'client_documents'],
      { visibleTabs: ['client_documents', 'attachments'] },
    )
    await screen.findByText('no size')
    expect(within(kpi('size')).getByText('2.0 KB')).toBeInTheDocument()
    expect(within(kpi('size')).getByText('1 without a size, not counted')).toBeInTheDocument()
  })

  it('does not change the totals when a source or a search narrows the list', async () => {
    renderTab([ownTechnical, clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('Tender drawing')
    fireEvent.change(screen.getByPlaceholderText('Search file names'), { target: { value: 'tender' } })
    expect(within(kpi('files')).getByText('2')).toBeInTheDocument()
  })
})

describe('AttachmentsTab - search, order and paging', () => {
  it('searches the file names (any order of words) and says so when nothing matches', async () => {
    renderTab(
      [ownTechnical, clientDoc, bidPackage],
      ['attachments', 'client_documents', 'bidding'],
      { visibleTabs: ['client_documents', 'bidding', 'attachments'] },
    )
    await screen.findByText('Tender drawing')
    const box = screen.getByPlaceholderText('Search file names')

    fireEvent.change(box, { target: { value: 'drawing tender' } })
    expect(rowsShown()).toHaveLength(1)
    expect(screen.getByText('Tender drawing')).toBeInTheDocument()

    // the category prefix of an upload is not part of the name that is searched
    fireEvent.change(box, { target: { value: 'technical' } })
    expect(rowsShown()).toHaveLength(0)
    expect(screen.getByText('No files match')).toBeInTheDocument()

    fireEvent.change(box, { target: { value: '' } })
    expect(rowsShown()).toHaveLength(3)
  })

  it('lists the newest file first', async () => {
    renderTab(
      [clientDoc, ownTechnical, bidPackage],
      ['attachments', 'client_documents', 'bidding'],
      { visibleTabs: ['client_documents', 'bidding', 'attachments'] },
    )
    await screen.findByText('Tender drawing')
    const names = rowsShown().map((r) => r.textContent ?? '')
    // plan.pdf 11-05, package.zip 11-04, Tender drawing 11-01
    expect(names[0]).toContain('plan.pdf')
    expect(names[1]).toContain('package.zip')
    expect(names[2]).toContain('Tender drawing')
  })

  it('shows the newest 50 and adds 50 more with Show more', async () => {
    const many = Array.from({ length: 55 }, (_, i) =>
      row({
        source: 'client_documents',
        tab: 'client_documents',
        title: `Doc ${String(i + 1).padStart(2, '0')}`,
        filename: `d${i}.pdf`,
        uploadedAt: `2026-10-${String((i % 28) + 1).padStart(2, '0')} 10:00:00+00`,
      }),
    )
    renderTab(many, ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findAllByTestId('at-row')
    expect(rowsShown()).toHaveLength(50)

    fireEvent.click(screen.getByRole('button', { name: 'Show more (5)' }))
    expect(rowsShown()).toHaveLength(55)
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument()
  })

  it('starts the paging again when the search changes', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      row({
        source: 'client_documents',
        tab: 'client_documents',
        title: `Doc ${i + 1}`,
        filename: `d${i}.pdf`,
      }),
    )
    renderTab(many, ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findAllByTestId('at-row')
    fireEvent.click(screen.getByRole('button', { name: 'Show more (10)' }))
    expect(rowsShown()).toHaveLength(60)
    fireEvent.change(screen.getByPlaceholderText('Search file names'), { target: { value: 'doc' } })
    expect(rowsShown()).toHaveLength(50)
  })
})

describe('AttachmentsTab - removing a file', () => {
  it('only a file uploaded through this tab has a menu with Remove', async () => {
    renderTab([ownTechnical, clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('Tender drawing')

    expect(screen.getAllByRole('button', { name: /^More actions for/ })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'More actions for plan.pdf' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More actions for Tender drawing' })).not.toBeInTheDocument()
  })

  it('does not offer removal to a viewer who cannot edit attachments', async () => {
    renderTab([ownTechnical, clientDoc], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
      isAdmin: false,
    })
    await screen.findByText('Tender drawing')
    expect(screen.queryByRole('button', { name: /^More actions for/ })).not.toBeInTheDocument()
  })

  it('asks first, names the file, and only the confirmation removes it', async () => {
    del.mockResolvedValue({})
    renderTab(
      [ownTechnical, clientDoc],
      ['attachments', 'client_documents'],
      { visibleTabs: ['client_documents', 'attachments'] },
      [clientDoc],
    )
    await screen.findByText('Tender drawing')

    fireEvent.click(screen.getByRole('button', { name: 'More actions for plan.pdf' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    // the menu item alone removes nothing
    expect(del).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Remove this file?' })
    expect(within(dialog).getByText(/plan\.pdf will be removed from the project/)).toBeInTheDocument()

    // Cancel keeps it
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(del).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'More actions for plan.pdf' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => {
      expect(del).toHaveBeenCalledTimes(1)
    })
    expect(del).toHaveBeenCalledWith('/files/attachments/att-1')
    await waitFor(() => {
      expect(screen.queryByText('plan.pdf')).not.toBeInTheDocument()
    })
  })

  it('does not stay on a source chip whose last file was just removed', async () => {
    del.mockResolvedValue({})
    renderTab(
      [ownTechnical, clientDoc],
      ['attachments', 'client_documents'],
      { visibleTabs: ['client_documents', 'attachments'] },
      [clientDoc],
    )
    await screen.findByText('Tender drawing')
    const chips = screen.getByRole('group', { name: 'Filter by source' })
    fireEvent.click(within(chips).getByRole('button', { name: /^Attachments/ }))
    expect(rowsShown()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'More actions for plan.pdf' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))

    // the Attachments source is gone, so the list falls back to everything instead of showing nothing
    expect(await screen.findByText('Tender drawing')).toBeInTheDocument()
    expect(screen.queryByText('No files match')).not.toBeInTheDocument()
  })

  it('keeps the dialog open and the file when the removal fails', async () => {
    del.mockRejectedValue(new Error('nope'))
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'More actions for plan.pdf' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => {
      expect(del).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Remove this file?' })).toBeInTheDocument()
    })
    expect(screen.getByText('plan.pdf')).toBeInTheDocument()
  })
})

describe('AttachmentsTab - uploading from the header', () => {
  // jsdom's File has no arrayBuffer(), which the real upload code calls.
  const small = () => {
    const f = new File(['hello'], 'site-plan.pdf', { type: 'application/pdf' })
    Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(1)) })
    return f
  }
  const FILE_INPUT = 'Choose a file to upload'

  it('has Upload document in the header, and not at the bottom of the list', async () => {
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    const header = screen.getByTestId('at-header-action')
    expect(within(header).getByRole('button', { name: 'Upload document' })).toBeInTheDocument()
    // the drop area is in a dialog that is closed until the button is pressed
    expect(screen.queryByTestId('at-dropzone')).not.toBeInTheDocument()
  })

  it('is open to everyone who can open the tab, as it always was (only removal needs edit rights)', async () => {
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
      isAdmin: false,
    })
    await screen.findByText('plan.pdf')
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeInTheDocument()
  })

  it('uploads the chosen file with the chosen category in its label, then closes the dialog', async () => {
    post.mockImplementation((url: string) => {
      if (url === '/files/upload-url') return Promise.resolve({ data: { uploadUrl: 'u', fileId: 'new-1' } })
      return Promise.resolve({ data: {} })
    })
    renderTab(
      [ownTechnical],
      ['attachments', 'client_documents'],
      { visibleTabs: ['client_documents', 'attachments'] },
      [ownTechnical],
    )
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    const dialog = screen.getByRole('dialog', { name: 'Upload document' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Legal' }))
    fireEvent.change(within(dialog).getByLabelText(FILE_INPUT), { target: { files: [small()] } })

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(
        '/files/attach',
        expect.objectContaining({
          fileId: 'new-1',
          entityType: 'project',
          entityId: PROJECT_ID,
          label: '[Legal] site-plan.pdf',
        }),
      )
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(post).toHaveBeenCalledWith(
      '/files/upload-url',
      expect.objectContaining({ filename: 'site-plan.pdf', category: 'attachment' }),
    )
  })

  it('a General file is labelled with its plain name', async () => {
    post.mockImplementation((url: string) => {
      if (url === '/files/upload-url') return Promise.resolve({ data: { uploadUrl: 'u', fileId: 'new-2' } })
      return Promise.resolve({ data: {} })
    })
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    fireEvent.change(screen.getByLabelText(FILE_INPUT), { target: { files: [small()] } })
    await waitFor(() => {
      expect(post).toHaveBeenCalledWith(
        '/files/attach',
        expect.objectContaining({ label: 'site-plan.pdf' }),
      )
    })
  })

  it('refuses a file over 50 MB before anything is sent', async () => {
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    const big = new File(['x'], 'huge.zip', { type: 'application/zip' })
    Object.defineProperty(big, 'size', { value: 52_428_801 })
    fireEvent.change(screen.getByLabelText(FILE_INPUT), { target: { files: [big] } })
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
    // the dialog stays so another file can be chosen
    expect(screen.getByRole('dialog', { name: 'Upload document' })).toBeInTheDocument()
  })

  it('cannot be closed while a file is being sent', async () => {
    post.mockImplementation(() => new Promise(() => undefined))
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
    })
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    fireEvent.change(screen.getByLabelText(FILE_INPUT), { target: { files: [small()] } })
    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Upload document' })).toBeInTheDocument()
  })

  it('keeps a Commercial category out of the upload choices for a technical member', async () => {
    renderTab([ownTechnical], ['attachments', 'client_documents'], {
      visibleTabs: ['client_documents', 'attachments'],
      viewerRole: 'technical',
      isAdmin: false,
    })
    await screen.findByText('plan.pdf')
    fireEvent.click(screen.getByRole('button', { name: 'Upload document' }))
    const dialog = screen.getByRole('dialog', { name: 'Upload document' })
    expect(within(dialog).queryByRole('button', { name: 'Commercial' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Technical' })).toBeInTheDocument()
  })
})

describe('AttachmentsTab - Arabic', () => {
  it('draws the header and the dialogs without a raw key', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderTab([ownTechnical, clientDoc], ['attachments', 'client_documents'], {
        visibleTabs: ['client_documents', 'attachments'],
      })
      await screen.findAllByTestId('at-row')
      fireEvent.click(within(screen.getByTestId('at-header-action')).getByRole('button'))
      expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      expect(screen.getByTestId('at-header-action').textContent).toBe(i18n.t('proj.detail.atUploadAction'))
      expect(i18n.t('proj.detail.atUploadAction')).not.toBe('Upload document')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
