// The Bidding tab has four file areas: Technical Bid, Commercial Bid, Cost Analysis and Clarifications Bid.
// Cost Analysis is new, and Clarifications stopped being the Technical Queries screen and became a plain file
// area like the other two (migration 321). Since playbook #139 the tab is in the shared frame: a header with the
// open area's Upload and four figures, the areas as tabs with their file counts, one list of files per area
// (Download on the row, Delete in a menu and only after a confirmation). Renders the real tab (simple bid mode, as
// all three companies run) with the upload API mocked, and checks which areas each viewer gets and where an upload goes.
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

const post = vi.hoisted(() => vi.fn())
const get = vi.hoisted(() => vi.fn())
vi.mock('../../../../lib/axios', () => ({ api: { post, get } }))
const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

import { BiddingTab } from '../ProjectDetail'

type Role = 'admin' | 'pm' | 'technical' | 'commercial' | 'both' | 'none'

const file = (id: string, bidType: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  fileId: `f-${id}`,
  bidType,
  filename: `${title}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  title,
  description: null,
  createdAt: '2026-11-10T10:00:00Z',
  downloadUrl: `https://files.test/${id}`,
  ...over,
})

const ALL_FILES = [
  file('a1', 'technical', 'Method statement'),
  file('a2', 'commercial', 'Price schedule'),
  file('a3', 'cost_analysis', 'Rate analysis'),
  file('a4', 'clarifications', 'Clarification log'),
]

interface Over {
  isEditable?: boolean
  isAdmin?: boolean
  viewerRole?: Role
  simpleBidMode?: boolean
  packageFiles?: ReturnType<typeof file>[]
}

function Harness({
  over,
  spies,
}: {
  over: Over
  spies: { upload: ReturnType<typeof vi.fn>; del: ReturnType<typeof vi.fn> }
}) {
  const { theme } = useTheme()
  const noop = vi.fn()
  return (
    <BiddingTab
      projectId="p-1"
      isEditable={over.isEditable ?? true}
      isAdmin={over.isAdmin ?? true}
      viewerRole={over.viewerRole ?? 'admin'}
      theme={theme}
      teamMembers={[]}
      simpleBidMode={over.simpleBidMode ?? true}
      deliverables={[]}
      creatingDeliverable={false}
      onCreateDeliverable={noop}
      onUpdateDeliverable={noop}
      onDeleteDeliverable={noop}
      onUploadDeliverableFile={noop}
      onDeleteDeliverableFile={noop}
      packageFiles={over.packageFiles ?? ALL_FILES}
      onUploadPackageFile={spies.upload}
      onDeletePackageFile={spies.del}
      costItems={[]}
      savingCosts={false}
      onSaveCosts={noop}
      quotations={[]}
      onCreateQuotation={noop}
      onUpdateQuotation={noop}
      onDeleteQuotation={noop}
      summary={null}
      savingSummary={false}
      onUpdateSummary={noop}
      submittingBid={false}
      onSubmitBid={noop}
      approvingBid={false}
      onApproveBid={noop}
      rejectingBid={false}
      onRejectBid={noop}
      revisingBid={false}
      onReviseBid={noop}
    />
  )
}

function renderTab(over: Over = {}) {
  const spies = { upload: vi.fn(), del: vi.fn() }
  const utils = render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness over={over} spies={spies} />
      </ThemeProvider>
    </MemoryRouter>,
  )
  return { ...utils, spies }
}

const nav = () => screen.getByRole('navigation', { name: 'Bid file areas' })
// the tabs' names without the file count the shared tabs add
const tabNames = () =>
  within(nav())
    .getAllByRole('button')
    .map((b) => b.textContent.replace(/\(\d+\)$/, '').trim())
const open = (name: string) => {
  fireEvent.click(within(nav()).getByRole('button', { name: new RegExp(`^${name}`) }))
}
const row = (id: string) => screen.getByTestId(`bid-file-${id}`)
const openMenu = (title: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}` }))
}

// jsdom's File has no arrayBuffer(), which the real upload code calls.
function makeFile(name: string, type = 'application/pdf'): File {
  const f = new File(['x'], name, { type })
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(1)) })
  return f
}

function dropFile(f: File) {
  const zone = screen.getByTestId('bid-drop-zone')
  fireEvent.drop(zone, { dataTransfer: { files: [f] } })
}

beforeEach(() => {
  view.phone = false
  post.mockReset()
  post.mockResolvedValueOnce({ data: { fileId: 'new-file-1' } }).mockResolvedValue({ data: {} })
  get.mockReset()
})

describe('BiddingTab areas', () => {
  it('shows Technical, Commercial, Cost Analysis and Clarifications, in that order, to an administrator', () => {
    renderTab()
    expect(tabNames()).toEqual([
      'Technical Bid',
      'Commercial Bid',
      'Cost Analysis',
      'Clarifications Bid',
    ])
  })

  it.each(['pm', 'commercial', 'both'] as const)(
    'shows all four to a %s member who is not an administrator',
    (viewerRole) => {
      renderTab({ isAdmin: false, viewerRole })
      expect(tabNames()).toEqual([
        'Technical Bid',
        'Commercial Bid',
        'Cost Analysis',
        'Clarifications Bid',
      ])
    },
  )

  it('keeps Commercial and Cost Analysis from a technical-only member, who keeps Technical and Clarifications', () => {
    renderTab({ isAdmin: false, viewerRole: 'technical' })
    expect(tabNames()).toEqual(['Technical Bid', 'Clarifications Bid'])
  })

  it('opens on Technical Bid', () => {
    renderTab()
    expect(row('a1')).toHaveTextContent('Method statement')
    expect(screen.queryByTestId('bid-file-a3')).not.toBeInTheDocument()
  })

  it('shows how many files each area holds on its tab', () => {
    renderTab({
      packageFiles: [
        ...ALL_FILES,
        file('b1', 'technical', 'Drawings'),
        file('b2', 'technical', 'Datasheets'),
      ],
    })
    const names = within(nav())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names[0]).toBe('Technical Bid(3)')
    expect(names[1]).toBe('Commercial Bid(1)')
  })

  it('marks the open area as the current tab', () => {
    renderTab()
    expect(within(nav()).getByRole('button', { name: /^Technical Bid/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    open('Cost Analysis')
    expect(within(nav()).getByRole('button', { name: /^Cost Analysis/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('the file areas', () => {
  it.each([
    ['Technical Bid', 'a1', ['a2', 'a3', 'a4'], /drawings and datasheets/i],
    ['Commercial Bid', 'a2', ['a1', 'a3', 'a4'], /Priced offer/i],
    ['Cost Analysis', 'a3', ['a1', 'a2', 'a4'], /Pricing workings/i],
    ['Clarifications Bid', 'a4', ['a1', 'a2', 'a3'], /Questions to the client/i],
  ] as const)('%s lists only its own files, under its own hint', (tab, own, others, hint) => {
    renderTab()
    open(tab)
    expect(row(own)).toBeInTheDocument()
    for (const o of others) expect(screen.queryByTestId(`bid-file-${o}`)).not.toBeInTheDocument()
    expect(screen.getByText(hint)).toBeInTheDocument()
  })

  it('says so, in its own words, when Cost Analysis and Clarifications have no file yet', () => {
    renderTab({ packageFiles: [] })
    open('Cost Analysis')
    expect(screen.getByText('No cost analysis bid package uploaded yet.')).toBeInTheDocument()
    open('Clarifications Bid')
    expect(screen.getByText('No clarifications bid package uploaded yet.')).toBeInTheDocument()
  })

  it('offers a download on the row of a file', () => {
    renderTab()
    open('Cost Analysis')
    expect(within(row('a3')).getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'https://files.test/a3',
    )
  })

  it('shows a file as an icon, its title, its file name, its size and the date it was added', () => {
    renderTab()
    const r = row('a1')
    expect(r).toHaveTextContent('Method statement')
    expect(r).toHaveTextContent('Method statement.pdf')
    expect(r).toHaveTextContent('2.0 KB')
    expect(r).toHaveTextContent('10 Nov 2026')
  })

  it('shows a dash for a file whose size was never recorded, and its file name when it has no title', () => {
    renderTab({
      packageFiles: [
        file('n1', 'technical', 'x', { sizeBytes: null, title: null, filename: 'plain.dwg' }),
      ],
    })
    expect(row('n1')).toHaveTextContent('plain.dwg')
    expect(row('n1')).toHaveTextContent('—')
  })

  it('no longer shows the Technical Queries screen on Clarifications Bid', () => {
    // The old screen needed Apollo; this renders without a provider, and has none of its controls.
    renderTab()
    open('Clarifications Bid')
    expect(screen.queryByText(/Raise TQ/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Technical quer/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Under Review/i)).not.toBeInTheDocument()
  })

  it('tags the two pricing areas as not shown to technical members, and only those', () => {
    renderTab()
    expect(screen.queryByTestId('bid-hidden-tag')).not.toBeInTheDocument()
    open('Commercial Bid')
    expect(screen.getByTestId('bid-hidden-tag')).toHaveTextContent('Not shown to technical members')
    open('Cost Analysis')
    expect(screen.getByTestId('bid-hidden-tag')).toBeInTheDocument()
    open('Clarifications Bid')
    expect(screen.queryByTestId('bid-hidden-tag')).not.toBeInTheDocument()
  })
})

describe('an archive in a file area', () => {
  const zip = file('z1', 'technical', 'Package A', {
    mimeType: 'application/zip',
    filename: 'package-a.zip',
  })

  it('can be opened to read its contents, and says so when it cannot be read', async () => {
    get.mockRejectedValue(new Error('no'))
    renderTab({ packageFiles: [zip] })
    const toggle = screen.getByRole('button', { name: /View contents: Package A/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText(/read this archive/i)).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens from its name as well', () => {
    get.mockRejectedValue(new Error('no'))
    renderTab({ packageFiles: [zip] })
    fireEvent.click(within(row('z1')).getByText('Package A'))
    expect(screen.getByRole('button', { name: /View contents: Package A/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('is the only kind of file that has a contents button', () => {
    renderTab()
    expect(screen.queryByRole('button', { name: /View contents/ })).not.toBeInTheDocument()
  })
})

describe('the header figures', () => {
  it('counts the files in every area the viewer may open', () => {
    renderTab()
    expect(screen.getByRole('heading', { name: 'Bidding Stage' })).toBeInTheDocument()
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('4')
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('in 4 areas')
    expect(screen.getByTestId('bid-kpi-size')).toHaveTextContent('8.0 KB')
    expect(screen.getByTestId('bid-kpi-last')).toHaveTextContent('10 Nov')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('Every area has a file')
  })

  it("counts a technical-only member's own areas and not the pricing files they never see", () => {
    renderTab({ isAdmin: false, viewerRole: 'technical' })
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('2')
    expect(screen.getByTestId('bid-kpi-files')).toHaveTextContent('in 2 areas')
    expect(screen.getByTestId('bid-kpi-size')).toHaveTextContent('4.0 KB')
  })

  it('names the areas that are still empty', () => {
    renderTab({ packageFiles: [file('a1', 'technical', 'Method statement')] })
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent('3')
    expect(screen.getByTestId('bid-kpi-empty')).toHaveTextContent(
      'Commercial Bid, Cost Analysis, Clarifications Bid',
    )
  })

  it('keeps the figures two to a row on a phone', () => {
    view.phone = true
    renderTab()
    expect(screen.getByTestId('bid-totals')).toHaveStyle({
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    })
  })
})

describe('the Upload button in the header', () => {
  let click: MockInstance
  beforeEach(() => {
    click = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => undefined) as unknown as MockInstance
  })
  afterEach(() => {
    click.mockRestore()
  })

  const picker = () => {
    const input = document.querySelector('input[type="file"]')
    if (!input) throw new Error('no file input')
    return input
  }

  it('belongs to the open area and opens the file picker for it', () => {
    renderTab()
    fireEvent.click(screen.getByRole('button', { name: 'Upload to Technical Bid' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(picker().getAttribute('data-pkg-bidtype')).toBe('technical')
    open('Cost Analysis')
    fireEvent.click(screen.getByRole('button', { name: 'Upload to Cost Analysis' }))
    expect(picker().getAttribute('data-pkg-bidtype')).toBe('cost_analysis')
    expect(click).toHaveBeenCalledTimes(2)
  })

  it('is not drawn for someone who may not edit', () => {
    renderTab({ isEditable: false })
    expect(screen.queryByTestId('bid-header-action')).not.toBeInTheDocument()
  })

  it('is drawn in the full bid mode only on the two areas that are plain file areas', () => {
    renderTab({ simpleBidMode: false })
    expect(screen.queryByTestId('bid-header-action')).not.toBeInTheDocument()
    open('Cost Analysis')
    expect(screen.getByRole('button', { name: 'Upload to Cost Analysis' })).toBeInTheDocument()
    open('Clarifications Bid')
    expect(screen.getByRole('button', { name: 'Upload to Clarifications Bid' })).toBeInTheDocument()
  })

  it('opens the picker from the keyboard on the drop zone', () => {
    renderTab()
    fireEvent.keyDown(screen.getByTestId('bid-drop-zone'), { key: 'Enter' })
    expect(click).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByTestId('bid-drop-zone'), { key: ' ' })
    expect(click).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(screen.getByTestId('bid-drop-zone'), { key: 'a' })
    expect(click).toHaveBeenCalledTimes(2)
  })
})

describe('uploading', () => {
  it.each([
    ['Technical Bid', 'technical'],
    ['Commercial Bid', 'commercial'],
    ['Cost Analysis', 'cost_analysis'],
  ] as const)('a file dropped on %s is attached as %s', async (tab, bidType) => {
    const { spies } = renderTab({ packageFiles: [] })
    open(tab)

    dropFile(makeFile('report.pdf'))

    await waitFor(() => {
      expect(spies.upload).toHaveBeenCalledTimes(1)
    })
    expect(spies.upload).toHaveBeenCalledWith(bidType, 'new-file-1', 'report')
    expect(post).toHaveBeenCalledWith(
      '/files/upload-url',
      expect.objectContaining({ filename: 'report.pdf', category: 'attachment' }),
    )
  })

  it('takes any kind of file, not only a ZIP', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Cost Analysis')
    dropFile(makeFile('rates.xlsx', ''))

    await waitFor(() => {
      expect(spies.upload).toHaveBeenCalledWith('cost_analysis', 'new-file-1', 'rates')
    })
    // A type the PC did not report is sent as a generic one, so the server accepts it (playbook #50).
    expect(post).toHaveBeenCalledWith(
      '/files/upload-url',
      expect.objectContaining({ mimeType: 'application/octet-stream' }),
    )
  })

  it('says what the drop zone takes', () => {
    renderTab()
    expect(screen.getByTestId('bid-drop-zone')).toHaveTextContent(
      'Drop a file here or browse. Any file type, up to 50 MB.',
    )
  })

  it('attaches nothing when the upload itself fails', async () => {
    post.mockReset()
    post.mockRejectedValue(new Error('boom'))
    const { spies } = renderTab({ packageFiles: [] })
    open('Cost Analysis')

    dropFile(makeFile('report.pdf'))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })
    await new Promise((r) => setTimeout(r, 20)) // let the rejected upload settle
    expect(spies.upload).not.toHaveBeenCalled()
  })
})

describe('who can change files, and the confirmation before a delete', () => {
  it('asks first, and removes the right file only after it is confirmed', () => {
    const { spies } = renderTab()
    open('Cost Analysis')
    openMenu('Rate analysis')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    // nothing is removed yet
    expect(spies.del).not.toHaveBeenCalled()
    expect(screen.getByText('Delete this file?')).toBeInTheDocument()
    expect(
      screen.getByText('Rate analysis will be removed from the bid. This cannot be undone.'),
    ).toBeInTheDocument()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(spies.del).toHaveBeenCalledTimes(1)
    expect(spies.del).toHaveBeenCalledWith('a3')
    expect(screen.queryByText('Delete this file?')).not.toBeInTheDocument()
  })

  it('removes nothing when the confirmation is cancelled', () => {
    const { spies } = renderTab()
    openMenu('Method statement')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(spies.del).not.toHaveBeenCalled()
    expect(screen.queryByText('Delete this file?')).not.toBeInTheDocument()
  })

  it('deletes the file of the row whose menu was used, in each area', () => {
    const { spies } = renderTab()
    open('Clarifications Bid')
    openMenu('Clarification log')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(spies.del).toHaveBeenLastCalledWith('a4')
  })

  it('has Delete as the only menu choice of a file', () => {
    renderTab()
    openMenu('Method statement')
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Delete'])
  })

  it.each(['Technical Bid', 'Commercial Bid', 'Cost Analysis', 'Clarifications Bid'])(
    'someone who cannot edit sees the files on %s but gets no menu, no drop zone and no upload',
    (tab) => {
      renderTab({ isEditable: false })
      open(tab)
      expect(screen.queryByRole('button', { name: /More actions for/ })).not.toBeInTheDocument()
      expect(screen.queryByText('browse')).not.toBeInTheDocument()
      expect(screen.queryByTestId('bid-drop-zone')).not.toBeInTheDocument()
      expect(screen.queryByTestId('bid-header-action')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument()
    },
  )
})

describe('on a phone', () => {
  beforeEach(() => {
    view.phone = true
  })

  it('draws a short card per file: size and date under the name, no table heading', () => {
    renderTab()
    expect(row('a1')).toHaveTextContent('Method statement.pdf · 2.0 KB · 10 Nov 2026')
    expect(screen.queryByText('Size')).not.toBeInTheDocument()
    expect(screen.queryByText('Added')).not.toBeInTheDocument()
  })

  it('lays a card out as an icon, the name and the buttons, and a desktop row with its size and date columns', () => {
    renderTab()
    expect(row('a1').firstElementChild).toHaveStyle({
      gridTemplateColumns: '38px minmax(0, 1fr) auto',
    })
    cleanup()
    view.phone = false
    renderTab()
    expect(row('a1').firstElementChild).toHaveStyle({
      gridTemplateColumns: '22px 38px minmax(0, 1fr) 84px 110px auto',
    })
  })

  it('keeps Download and the menu on the card', () => {
    renderTab()
    expect(within(row('a1')).getByRole('link', { name: 'Download' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'More actions for Method statement' }),
    ).toBeInTheDocument()
  })

  it('has the table heading on a desktop', () => {
    view.phone = false
    renderTab()
    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Added')).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('has no raw key on screen, in any area', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = renderTab({ packageFiles: [] })
      expect(container.textContent).not.toMatch(/proj\.detail\./)
      // the tabs' name is Arabic too, so find the navigation without it
      for (const b of within(screen.getByRole('navigation')).getAllByRole('button')) {
        fireEvent.click(b)
        expect(container.textContent).not.toMatch(/proj\.detail\./)
        expect(container.textContent).not.toContain('{{')
      }
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})

describe('who sent a Clarifications file (playbook #190)', () => {
  const dialog = () => screen.getByText('Who sent this file?')
  const pickFile = (f: File) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error('no file input')
    fireEvent.change(input, { target: { files: [f] } })
  }

  it('asks who sent the file, naming it, and uploads nothing until the answer', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Clarifications Bid')
    dropFile(makeFile('report.pdf'))

    expect(dialog()).toBeInTheDocument()
    expect(screen.getByText('report.pdf')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 20))
    expect(post).not.toHaveBeenCalled()
    expect(spies.upload).not.toHaveBeenCalled()
  })

  it('uploads as sent by FNC', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Clarifications Bid')
    dropFile(makeFile('report.pdf'))
    fireEvent.click(screen.getByRole('button', { name: 'Sent by FNC' }))

    await waitFor(() => {
      expect(spies.upload).toHaveBeenCalledTimes(1)
    })
    expect(spies.upload).toHaveBeenCalledWith('clarifications', 'new-file-1', 'report', 'fnc')
    expect(screen.queryByText('Who sent this file?')).not.toBeInTheDocument()
  })

  it('uploads as sent by the client', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Clarifications Bid')
    dropFile(makeFile('report.pdf'))
    fireEvent.click(screen.getByRole('button', { name: 'Sent by the client' }))

    await waitFor(() => {
      expect(spies.upload).toHaveBeenCalledWith('clarifications', 'new-file-1', 'report', 'client')
    })
  })

  it('also asks when the file is chosen with the Browse picker', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Clarifications Bid')
    // the header Upload button points the shared input at the open area
    fireEvent.click(screen.getByRole('button', { name: 'Upload to Clarifications Bid' }))
    pickFile(makeFile('letter.pdf'))

    expect(dialog()).toBeInTheDocument()
    expect(spies.upload).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Sent by the client' }))
    await waitFor(() => {
      expect(spies.upload).toHaveBeenCalledWith('clarifications', 'new-file-1', 'letter', 'client')
    })
  })

  it('uploads nothing when the dialog is dismissed, and asks again for the next file', async () => {
    const { spies } = renderTab({ packageFiles: [] })
    open('Clarifications Bid')
    dropFile(makeFile('one.pdf'))
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('Who sent this file?')).not.toBeInTheDocument()
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(post).not.toHaveBeenCalled()
    expect(spies.upload).not.toHaveBeenCalled()

    dropFile(makeFile('two.pdf'))
    expect(dialog()).toBeInTheDocument()
    expect(screen.getByText('two.pdf')).toBeInTheDocument()
  })

  it.each([['Technical Bid'], ['Commercial Bid'], ['Cost Analysis']])(
    'does not ask on %s, and sends no sender',
    async (tab) => {
      const { spies } = renderTab({ packageFiles: [] })
      open(tab)
      dropFile(makeFile('report.pdf'))

      await waitFor(() => {
        expect(spies.upload).toHaveBeenCalledTimes(1)
      })
      expect(screen.queryByText('Who sent this file?')).not.toBeInTheDocument()
      expect(spies.upload.mock.calls[0]).toHaveLength(3)
    },
  )

  it('tags each Clarifications file with who sent it, and leaves an old file untagged', () => {
    renderTab({
      packageFiles: [
        file('c1', 'clarifications', 'From us', { sentBy: 'fnc' }),
        file('c2', 'clarifications', 'From them', { sentBy: 'client' }),
        file('c3', 'clarifications', 'Old one'),
        file('c4', 'clarifications', 'Old null', { sentBy: null }),
      ],
    })
    open('Clarifications Bid')

    expect(screen.getByTestId('bid-sent-by-c1')).toHaveTextContent('Sent by FNC')
    expect(screen.getByTestId('bid-sent-by-c2')).toHaveTextContent('Sent by the client')
    expect(screen.queryByTestId('bid-sent-by-c3')).not.toBeInTheDocument()
    expect(screen.queryByTestId('bid-sent-by-c4')).not.toBeInTheDocument()
  })

  it('does not tag files of other areas', () => {
    renderTab({
      packageFiles: [file('t1', 'technical', 'Method', { sentBy: 'fnc' })],
    })
    expect(screen.queryByTestId('bid-sent-by-t1')).not.toBeInTheDocument()
  })

  it('is in Arabic too, with no raw key', async () => {
    await i18n.changeLanguage('ar')
    try {
      const { container } = renderTab({
        packageFiles: [file('c1', 'clarifications', 'x', { sentBy: 'fnc' })],
      })
      for (const b of within(screen.getByRole('navigation')).getAllByRole('button')) {
        fireEvent.click(b)
      }
      expect(screen.getByTestId('bid-sent-by-c1')).toHaveTextContent('أرسلته FNC')
      dropFile(makeFile('report.pdf'))
      expect(screen.getByText('من أرسل هذا الملف؟')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'أرسله العميل' })).toBeInTheDocument()
      expect(container.textContent).not.toMatch(/proj\.detail\./)
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
