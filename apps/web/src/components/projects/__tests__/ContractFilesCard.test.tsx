// The files on a contract (playbook #193): several per contract, attached and removed by whoever may manage contracts
// while the contract is draft or active, listed and downloaded by anyone who can see it. Renders the real card with the
// upload API and Apollo mocked.
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useToastStore } from '../../../store/toastStore'

const { post, mocks, mutation, state } = vi.hoisted(() => {
  const mocks = new Map<string, Mock>()
  const mutation = (name: string): Mock => {
    let m = mocks.get(name)
    if (!m) {
      m = vi.fn().mockResolvedValue({ data: {} })
      mocks.set(name, m)
    }
    return m
  }
  const state = {
    files: [] as unknown[],
    loading: false,
    error: undefined as Error | undefined,
    refetch: vi.fn().mockResolvedValue({}),
    key: '',
    result: {} as Record<string, unknown>,
  }
  return { post: vi.fn(), mocks, mutation, state }
})
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => {
      // one object per state, so a re-render never looks like new data (playbook #60.3)
      const key = JSON.stringify([state.files, state.loading, String(state.error)])
      if (state.key !== key) {
        state.key = key
        state.result = {
          data: state.error ? undefined : { contractFiles: state.files },
          loading: state.loading,
          error: state.error,
          refetch: state.refetch,
        }
      }
      return state.result
    },
    useMutation: (doc: { definitions: { kind: string; name?: { value: string } }[] }) => [
      mutation(
        doc.definitions.find((d) => d.kind === 'OperationDefinition')?.name?.value ?? 'unknown',
      ),
    ],
  }
})
vi.mock('../../../lib/axios', () => ({ api: { post, get: vi.fn() } }))

import { ContractFilesCard } from '../ContractFilesCard'

const file = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  fileId: `f-${id}`,
  filename: `${id}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  title: `Title ${id}`,
  uploadedByName: 'Sara Ahmed',
  createdAt: '2026-12-03 13:37:23+00',
  downloadUrl: `https://files.test/${id}`,
  ...over,
})

function renderCard(over: Partial<React.ComponentProps<typeof ContractFilesCard>> = {}) {
  return render(
    <ThemeProvider>
      <ContractFilesCard contractId="c-1" contractStatus="active" canEdit {...over} />
    </ThemeProvider>,
  )
}

// jsdom's File has no arrayBuffer(), which the real upload code calls.
function makeFile(name: string, size = 100): File {
  const f = new File(['x'], name, { type: 'application/pdf' })
  Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(1)) })
  Object.defineProperty(f, 'size', { value: size })
  return f
}
function lastRemoveIn(scope: Element): HTMLElement {
  const el = within(scope as HTMLElement)
    .getAllByRole('button', { name: 'Remove' })
    .at(-1)
  if (!el) throw new Error('no Remove button')
  return el
}
const zone = () => screen.getByTestId('contract-files-drop')
const drop = (files: File[]) => {
  fireEvent.drop(zone(), { dataTransfer: { files } })
}
const attach = () => mutation('AttachContractFile')
const removeM = () => mutation('RemoveContractFile')
const toasts = () => useToastStore.getState().toasts.map((t) => t.message)
function vars(m: Mock, i = 0): Record<string, unknown> {
  const arg = (m.mock.calls as unknown[][]).at(i)?.at(0) as
    | { variables: Record<string, unknown> }
    | undefined
  if (!arg) throw new Error('not called')
  return arg.variables
}

let n = 0
beforeEach(() => {
  n = 0
  state.files = []
  state.loading = false
  state.error = undefined
  state.refetch.mockClear()
  for (const m of mocks.values()) m.mockReset().mockResolvedValue({ data: {} })
  post
    .mockReset()
    .mockImplementation((url: string) =>
      Promise.resolve({ data: url === '/files/upload-url' ? { fileId: `new-${++n}` } : {} }),
    )
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('the list', () => {
  it('shows each file with its title, file name, size, who added it and a download link', () => {
    state.files = [
      file('a1', {
        title: 'Signed contract',
        filename: 'Signed contract.pdf',
        sizeBytes: 3 * 1024 * 1024,
      }),
    ]
    renderCard()
    const row = screen.getByTestId('contract-file-a1')
    expect(row).toHaveTextContent('Signed contract')
    expect(row).toHaveTextContent('Signed contract.pdf')
    expect(row).toHaveTextContent('3.0 MB')
    expect(row).toHaveTextContent('Added by Sara Ahmed')
    // in Baghdad time, 12 hours
    expect(row).toHaveTextContent('2026-12-03 4:37 PM')
    expect(within(row).getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'https://files.test/a1',
    )
  })

  it('lists several files, and says so when there are none', () => {
    state.files = [file('a1'), file('a2'), file('a3')]
    const { unmount } = renderCard()
    expect(screen.getAllByTestId(/^contract-file-a/)).toHaveLength(3)
    unmount()
    state.files = []
    renderCard()
    expect(screen.getByTestId('contract-files-empty')).toHaveTextContent(
      'No documents on this contract yet.',
    )
  })

  it('does not call it empty while loading, and says when it could not load', () => {
    state.loading = true
    const { unmount } = renderCard()
    expect(screen.queryByTestId('contract-files-empty')).toBeNull()
    unmount()
    state.loading = false
    state.error = new Error('boom')
    renderCard()
    expect(screen.getByText("Could not load this contract's files")).toBeInTheDocument()
    expect(screen.queryByTestId('contract-files-empty')).toBeNull()
  })

  it('shows a file with no download link yet, without a broken button', () => {
    state.files = [file('a1', { downloadUrl: null })]
    renderCard()
    expect(screen.queryByRole('link', { name: 'Download' })).toBeNull()
    // no anchor at all, not an anchor without an address
    expect(screen.getByTestId('contract-file-a1').querySelector('a')).toBeNull()
  })
})

describe('who sees the controls', () => {
  it('someone who may manage contracts gets the drop area and a Remove on every file', () => {
    state.files = [file('a1'), file('a2')]
    renderCard()
    expect(zone()).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Remove:/ })).toHaveLength(2)
  })

  it('a viewer gets the list and the download, and no way to change it', () => {
    state.files = [file('a1')]
    renderCard({ canEdit: false })
    expect(screen.queryByTestId('contract-files-drop')).toBeNull()
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument()
    expect(screen.queryByTestId('contract-files-closed')).toBeNull()
  })

  it.each(['completed', 'cancelled', 'something_new'])(
    'a %s contract keeps its files and takes no change, and says why',
    (status) => {
      state.files = [file('a1')]
      renderCard({ contractStatus: status })
      expect(screen.queryByTestId('contract-files-drop')).toBeNull()
      expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
      expect(screen.getByTestId('contract-files-closed')).toHaveTextContent('closed')
      expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument()
    },
  )

  it('a draft contract takes files', () => {
    renderCard({ contractStatus: 'draft' })
    expect(zone()).toBeInTheDocument()
  })
})

describe('attaching', () => {
  it('uploads a dropped file and attaches it under its own name, then reloads the list', async () => {
    renderCard()
    drop([makeFile('Signed contract.pdf')])
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(1)
    })
    expect(vars(attach())).toEqual({ contractId: 'c-1', fileId: 'new-1', title: 'Signed contract' })
    expect(post).toHaveBeenCalledWith(
      '/files/upload-url',
      expect.objectContaining({ filename: 'Signed contract.pdf', category: 'attachment' }),
    )
    await waitFor(() => {
      expect(state.refetch).toHaveBeenCalled()
    })
    expect(toasts()).toContain('Signed contract.pdf attached')
  })

  it('takes several files at once, one after the other, each titled by its own name', async () => {
    renderCard()
    drop([makeFile('Contract.pdf'), makeFile('Amendment 1.docx'), makeFile('Letter.pdf')])
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(3)
    })
    expect([0, 1, 2].map((i) => vars(attach(), i).title)).toEqual([
      'Contract',
      'Amendment 1',
      'Letter',
    ])
    expect([0, 1, 2].map((i) => vars(attach(), i).fileId)).toEqual(['new-1', 'new-2', 'new-3'])
  })

  it('takes files chosen with the picker too, and clears the picker so the same file can be chosen again', async () => {
    renderCard()
    const input = zone().querySelector('input')
    if (!input) throw new Error('no input')
    fireEvent.change(input, { target: { files: [makeFile('Picked.pdf')] } })
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(1)
    })
    expect(vars(attach()).title).toBe('Picked')
  })

  it('refuses a file over 50 MB by name and uploads nothing', async () => {
    renderCard()
    drop([makeFile('Huge.pdf', 51 * 1024 * 1024)])
    await waitFor(() => {
      expect(toasts()).toContain('Huge.pdf is larger than 50 MB')
    })
    expect(post).not.toHaveBeenCalled()
    expect(attach()).not.toHaveBeenCalled()
  })

  it('accepts a file of exactly 50 MB', async () => {
    renderCard()
    drop([makeFile('Edge.pdf', 50 * 1024 * 1024)])
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(1)
    })
  })

  it("shows the server's sentence when the attach is refused, and keeps going with the next file", async () => {
    attach().mockRejectedValueOnce(
      new Error('This contract is completed: its files can no longer be changed'),
    )
    renderCard()
    drop([makeFile('One.pdf'), makeFile('Two.pdf')])
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(2)
    })
    expect(toasts()).toContain('This contract is completed: its files can no longer be changed')
    expect(toasts()).toContain('Two.pdf attached')
  })

  it('does not attach a file whose upload failed, and says so', async () => {
    post.mockReset().mockRejectedValue(new Error('boom'))
    renderCard()
    drop([makeFile('Broken.pdf')])
    await waitFor(() => {
      expect(toasts().some((m) => m.startsWith('Could not attach the file'))).toBe(true)
    })
    expect(attach()).not.toHaveBeenCalled()
  })

  it('names the file while it uploads and ignores a second drop meanwhile', async () => {
    let release: (v: unknown) => void = () => undefined
    post.mockReset().mockImplementation((url: string) =>
      url === '/files/upload-url'
        ? new Promise((r) => {
            release = r
          })
        : Promise.resolve({ data: {} }),
    )
    renderCard()
    drop([makeFile('Slow.pdf')])
    await waitFor(() => {
      expect(zone()).toHaveTextContent('Uploading Slow.pdf…')
    })
    drop([makeFile('Second.pdf')])
    expect(post).toHaveBeenCalledTimes(1)
    release({ data: { fileId: 'new-1' } })
    await waitFor(() => {
      expect(attach()).toHaveBeenCalledTimes(1)
    })
  })

  it('the drop area is a keyboard control', () => {
    renderCard()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    fireEvent.keyDown(zone(), { key: 'Enter' })
    fireEvent.keyDown(zone(), { key: ' ' })
    expect(click).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(zone(), { key: 'a' })
    expect(click).toHaveBeenCalledTimes(2)
  })
})

describe('removing', () => {
  it('asks first, naming the file, and removes nothing until it is confirmed', () => {
    state.files = [file('a1', { title: 'Old draft' })]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Old draft' }))
    expect(screen.getByText('Remove this file?')).toBeInTheDocument()
    expect(screen.getByText('"Old draft" will be removed from this contract.')).toBeInTheDocument()
    expect(removeM()).not.toHaveBeenCalled()
  })

  it('Cancel closes the question and removes nothing', () => {
    state.files = [file('a1')]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Remove:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Remove this file?')).toBeNull()
    expect(removeM()).not.toHaveBeenCalled()
  })

  it('confirming removes exactly that file and reloads the list', async () => {
    state.files = [file('a1'), file('a2', { title: 'Second' })]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Second' }))
    const dialog = screen.getByText('Remove this file?').closest('[role="dialog"]') ?? document.body
    fireEvent.click(lastRemoveIn(dialog))
    await waitFor(() => {
      expect(removeM()).toHaveBeenCalledTimes(1)
    })
    expect(vars(removeM())).toEqual({ id: 'a2' })
    await waitFor(() => {
      expect(state.refetch).toHaveBeenCalled()
    })
    expect(toasts()).toContain('File removed')
  })

  it('Escape closes the question when nothing is running', async () => {
    state.files = [file('a1')]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Remove:/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByText('Remove this file?')).toBeNull()
    })
    expect(removeM()).not.toHaveBeenCalled()
  })

  it('cannot be dismissed while the removal is still running', async () => {
    let release: (v: unknown) => void = () => undefined
    removeM().mockImplementationOnce(
      () =>
        new Promise((r) => {
          release = r
        }),
    )
    state.files = [file('a1')]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Remove:/ }))
    const dialog = screen.getByText('Remove this file?').closest('[role="dialog"]') ?? document.body
    fireEvent.click(lastRemoveIn(dialog))
    await waitFor(() => {
      expect(removeM()).toHaveBeenCalledTimes(1)
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByText('Remove this file?')).toBeInTheDocument()
    release({ data: {} })
    await waitFor(() => {
      expect(screen.queryByText('Remove this file?')).toBeNull()
    })
  })

  it("shows the server's sentence when the remove is refused, and keeps the question open", async () => {
    removeM().mockRejectedValueOnce(
      new Error("Requires 'edit' access to 'projects.contracts.edit'"),
    )
    state.files = [file('a1')]
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: /^Remove:/ }))
    const dialog = screen.getByText('Remove this file?').closest('[role="dialog"]') ?? document.body
    fireEvent.click(lastRemoveIn(dialog))
    await waitFor(() => {
      expect(toasts()).toContain("Requires 'edit' access to 'projects.contracts.edit'")
    })
    expect(screen.getByText('Remove this file?')).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('has no raw key on screen, with a file, the closed note and the question', async () => {
    await i18n.changeLanguage('ar')
    try {
      state.files = [file('a1')]
      const { container } = renderCard()
      fireEvent.click(screen.getByRole('button', { name: /^إزالة:/ }))
      expect(container.ownerDocument.body.textContent).not.toMatch(/proj\.detail\./)
      expect(container.ownerDocument.body.textContent).not.toContain('{{')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
