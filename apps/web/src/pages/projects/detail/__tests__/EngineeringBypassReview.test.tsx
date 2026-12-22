// Skipping the internal review of a Preliminary Engineering document (playbook #197): an "Approve now (skip review)" button on a
// draft, a document under check and one under approval, for whoever may approve; it asks why (required) and sends the reason.
// Renders the real tab with Apollo mocked.
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

const h = vi.hoisted(() => {
  const mocks = new Map<string, Mock>()
  const mutation = (name: string): Mock => {
    let m = mocks.get(name)
    if (!m) {
      m = vi.fn().mockResolvedValue({ data: {} })
      mocks.set(name, m)
    }
    return m
  }
  const result = {
    data: {
      clientDocuments: [] as unknown[],
      engineeringDocuments: [] as unknown[],
      docComments: [] as unknown[],
    },
    loading: false,
    refetch: vi.fn(),
  }
  return { mocks, mutation, result }
})
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  const lazy = [vi.fn(), { data: undefined }]
  return {
    ...actual,
    useQuery: () => h.result,
    useLazyQuery: () => lazy,
    useMutation: (doc: { definitions: { kind: string; name?: { value: string } }[] }) => [
      h.mutation(
        doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? 'unknown',
      ),
    ],
  }
})
vi.mock('../../../../lib/axios', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('../../../../hooks/useRecordLock', () => ({
  useRecordLock: () => ({
    lockedByOther: false,
    lockedBy: null,
    acquire: vi.fn(),
    release: vi.fn(),
  }),
}))

import { EngineeringTab } from '../ProjectDetail'

const doc = (id: string, status: string) => ({
  id,
  projectId: 'p-1',
  refNumber: `REF-${id}`,
  discipline: 'civil',
  docType: 'drawing',
  seqNo: 1,
  title: `Title ${id}`,
  description: null,
  scale: null,
  paperSize: null,
  revision: 'A',
  status,
  issueDate: null,
  notes: null,
  fileId: null,
  docGroupId: `g-${id}`,
  isCurrent: true,
  uploadedByName: 'Ola',
  downloadUrl: null,
  filename: null,
  originatorName: 'Ola Author',
  checkerName: null,
  approverName: null,
  purposeOfIssue: null,
  commentCount: 0,
  openCommentCount: 0,
  clientCommentCount: 0,
  openClientCommentCount: 0,
  history: [],
  activities: [],
  createdAt: '2026-12-01T10:00:00Z',
})

function Harness({ canApprove }: { canApprove: boolean }) {
  const { theme } = useTheme()
  return (
    <EngineeringTab
      projectId="p-1"
      projectCode="PRJ-1"
      theme={theme}
      isAdmin
      canApprove={canApprove}
    />
  )
}
function show(statuses: string[], canApprove = true) {
  h.result.data.engineeringDocuments = statuses.map((s, i) => doc(String(i + 1), s))
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness canApprove={canApprove} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
// A row shows ONE main next step and keeps the rest in its "more actions" menu; the skip is a rare move, so it lives in that menu.
const BYPASS = 'Approve now (skip review)'
const openMenu = (n: number) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for Title ${n}` }))
}
const closeMenu = () => {
  fireEvent.mouseDown(document.body)
}
/** How many of the documents 1..count offer the skip in their menu. */
const offeredOn = (count: number) => {
  let offered = 0
  for (let n = 1; n <= count; n++) {
    openMenu(n)
    offered += screen.queryAllByRole('menuitem', { name: BYPASS }).length
    closeMenu()
  }
  return offered
}
/** Open document n's menu and choose the skip. */
const chooseBypass = (n: number) => {
  openMenu(n)
  fireEvent.click(screen.getByRole('menuitem', { name: BYPASS }))
}
const perform = () => h.mutation('PerformDocWorkflowAction')

beforeEach(() => {
  h.mocks.clear()
  h.result.data.engineeringDocuments = []
})

describe('Engineering documents: Approve now (skip review)', () => {
  it('is offered on a draft, a document under check and one under approval', () => {
    show(['draft', 'under_check', 'under_approval'])
    expect(offeredOn(3)).toBe(3)
  })

  it('is not offered once the document is past the internal track', () => {
    show(['ready_to_issue', 'IFA', 'AFC', 'as_built'])
    expect(offeredOn(4)).toBe(0)
  })

  it('is for whoever may approve: someone who can only edit does not see it', () => {
    show(['draft', 'under_check', 'under_approval'], false)
    expect(offeredOn(3)).toBe(0)
    // the ordinary buttons are still there for the editor
    expect(screen.getAllByRole('button', { name: 'Send for Check' }).length).toBeGreaterThan(0)
  })

  it('asks why, and holds Confirm back until a reason is written (spaces do not count)', () => {
    show(['draft'])
    chooseBypass(1)
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Skip review and approve' })
    expect(confirm).toBeDisabled()
    const box = within(dialog).getByPlaceholderText(/why is the review being skipped/i)
    fireEvent.change(box, { target: { value: '    ' } })
    expect(confirm).toBeDisabled()
    fireEvent.change(box, { target: { value: 'Client deadline' } })
    expect(confirm).toBeEnabled()
  })

  it('sends the action and the reason, and says the document was approved', async () => {
    show(['under_check'])
    chooseBypass(1)
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByPlaceholderText(/why is the review being skipped/i), {
      target: { value: 'Reviewed offline by the client' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip review and approve' }))
    await waitFor(() => {
      expect(perform()).toHaveBeenCalledTimes(1)
    })
    const call = perform().mock.calls[0] as [
      { variables: { id: string; action: string; notes: string } },
    ]
    expect(call[0].variables).toMatchObject({
      id: '1',
      action: 'bypass_to_ready',
      notes: 'Reviewed offline by the client',
    })
  })

  it('the reason box stops at 500 characters, the same limit as the server; the ordinary note box has none', () => {
    show(['draft', 'under_approval'])
    chooseBypass(1)
    const box = within(screen.getByRole('dialog')).getByPlaceholderText(
      /why is the review being skipped/i,
    )
    expect(box).toHaveAttribute('maxlength', '500')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve for Issue' })[0])
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).not.toHaveAttribute('maxlength')
  })

  it('Cancel sends nothing', () => {
    show(['draft'])
    chooseBypass(1)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(perform()).not.toHaveBeenCalled()
  })

  it('the normal Approve for Issue still needs no reason', () => {
    show(['under_approval'])
    fireEvent.click(screen.getByRole('button', { name: 'Approve for Issue' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Approve for Issue' })).toBeEnabled()
  })
})
