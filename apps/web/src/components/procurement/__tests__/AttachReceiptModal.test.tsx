// The dialog that gives a purchase with no receipt its photo, in the organizer review (playbook #140). It asks for one file, uploads
// it, then attaches it to the purchase. The server checks who, the stage, that the purchase has none and the file; these tests pin the
// dialog's own part: the order of the two calls, what it sends, and what it does when either fails.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { AttachReceiptModal } from '../AttachReceiptModal'

type Fn = Mock<unknown[], unknown>
const mutationFns: Record<string, Fn> = {}
const clientQuery = vi.hoisted(() => vi.fn())
// the real client is one object for the whole app: a fresh one on every render would re-run the photo hook's effect for ever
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
const onAttached = vi.fn()
const PURCHASE = { id: 'purchase-5', label: 'Circular Light: 3 @ 11,000.00 IQD' }
type Others = { id: string; caption: string }[]
function show(purchase: { id: string; label: string } | null = PURCHASE, others: Others = []) {
  return render(
    <ThemeProvider>
      <AttachReceiptModal
        purchase={purchase}
        others={others}
        onClose={onClose}
        onAttached={onAttached}
      />
    </ThemeProvider>,
  )
}

const photo = (name = 'bill.jpg', type = 'image/jpeg') => new File(['x'], name, { type })
const fileInput = () => {
  const el = document.querySelector('input[type="file"]')
  if (!(el instanceof HTMLInputElement)) throw new Error('no file input')
  return el
}
const pick = (f: File) => {
  fireEvent.change(fileInput(), { target: { files: [f] } })
}
const attachButton = () => screen.getByRole('button', { name: 'Attach' })
const callArg = (op: string): { variables: Record<string, unknown> } => {
  const call = mutationFns[op].mock.calls.at(0)
  if (!call) throw new Error(`${op} was not called`)
  return call[0] as { variables: Record<string, unknown> }
}

let fetchMock: Mock<unknown[], unknown>
beforeEach(() => {
  for (const k of Object.keys(mutationFns)) Reflect.deleteProperty(mutationFns, k)
  clientQuery.mockReset()
  addToast.mockClear()
  onClose.mockClear()
  onAttached.mockClear()
  mutationFns.RequestUploadUrl = vi
    .fn<unknown[], unknown>()
    .mockResolvedValue({ data: { requestUploadUrl: { fileId: 'file-9' } } })
  mutationFns.AttachReviewPurchaseReceipt = vi.fn<unknown[], unknown>().mockResolvedValue({
    data: { attachReviewPurchaseReceipt: { id: 'req-1', status: 'organizer_review' } },
  })
  fetchMock = vi
    .fn<unknown[], unknown>()
    .mockResolvedValue({ ok: true, statusText: 'OK', json: () => Promise.resolve({}) })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('what it shows', () => {
  it('names the purchase and says what attaching does', () => {
    show()
    expect(screen.getByText('Attach a receipt')).toBeInTheDocument()
    expect(
      screen.getByText(/Circular Light: 3 @ 11,000.00 IQD has no receipt photo/),
    ).toBeInTheDocument()
    expect(screen.getByText(/the review can then go on/)).toBeInTheDocument()
  })

  it('draws nothing while there is no purchase', () => {
    const { container } = show(null)
    expect(container.textContent).toBe('')
    expect(screen.queryByText('Attach a receipt')).toBeNull()
  })
})

describe('attaching', () => {
  it('asks for the file first and sends nothing without one', () => {
    show()
    fireEvent.click(attachButton())
    expect(addToast).toHaveBeenCalledWith({ message: 'Attach the receipt', type: 'error' })
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
    expect(mutationFns.AttachReviewPurchaseReceipt).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('uploads the file, then attaches it to THE purchase, then reads the page again and closes', async () => {
    show()
    pick(photo('bill.jpg'))
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    // what the upload asked for
    expect(callArg('RequestUploadUrl').variables).toMatchObject({
      filename: 'bill.jpg',
      mimeType: 'image/jpeg',
      category: 'attachment',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    // the attach names the purchase and the file the upload made
    expect(callArg('AttachReviewPurchaseReceipt').variables).toEqual({
      purchaseId: 'purchase-5',
      fileId: 'file-9',
    })
    expect(addToast).toHaveBeenCalledWith({ message: 'Receipt attached.', type: 'success' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('attaches only after the bytes are uploaded', async () => {
    const order: string[] = []
    mutationFns.RequestUploadUrl = vi.fn<unknown[], unknown>().mockImplementation(() => {
      order.push('url')
      return Promise.resolve({ data: { requestUploadUrl: { fileId: 'file-9' } } })
    })
    fetchMock.mockImplementation(() => {
      order.push('bytes')
      return Promise.resolve({ ok: true, statusText: 'OK', json: () => Promise.resolve({}) })
    })
    mutationFns.AttachReviewPurchaseReceipt = vi.fn<unknown[], unknown>().mockImplementation(() => {
      order.push('attach')
      return Promise.resolve({ data: {} })
    })
    show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalled()
    })
    expect(order).toEqual(['url', 'bytes', 'attach'])
  })

  it('takes one file even when several are chosen at once: the last one wins', async () => {
    show()
    fireEvent.change(fileInput(), { target: { files: [photo('first.jpg'), photo('second.jpg')] } })
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalled()
    })
    expect(callArg('RequestUploadUrl').variables).toMatchObject({ filename: 'second.jpg' })
  })

  it('takes one file: a second one replaces the first', async () => {
    show()
    pick(photo('first.jpg'))
    pick(photo('second.jpg'))
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalled()
    })
    expect(callArg('RequestUploadUrl').variables).toMatchObject({ filename: 'second.jpg' })
    expect(mutationFns.RequestUploadUrl.mock.calls).toHaveLength(1)
  })
})

describe('when something fails', () => {
  it('says why when the file cannot be uploaded, attaches nothing and stays open', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      statusText: 'Bad Request',
      json: () => Promise.resolve({ error: { message: 'File too large' } }),
    })
    show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(addToast).toHaveBeenCalled()
    })
    expect(addToast).toHaveBeenCalledWith({
      message: expect.stringContaining('File too large') as string,
      type: 'error',
    })
    expect(mutationFns.AttachReviewPurchaseReceipt).not.toHaveBeenCalled()
    expect(onAttached).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("shows the server's own words when it refuses the attach, and does not report success", async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockRejectedValue(new Error('This purchase already has a receipt.'))
    show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        message: 'This purchase already has a receipt.',
        type: 'error',
      })
    })
    expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }))
    expect(onAttached).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('Cancel closes without sending anything', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
  })

  it('cannot be closed or sent twice while it is working', async () => {
    let release: (v: unknown) => void = () => undefined
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockImplementation(() => new Promise((r) => (release = r)))
    show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(mutationFns.AttachReviewPurchaseReceipt).toHaveBeenCalled()
    })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).not.toHaveBeenCalled()
    release({ data: {} })
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    expect(mutationFns.AttachReviewPurchaseReceipt.mock.calls).toHaveLength(1)
  })

  it('cannot be closed with the keyboard while it is working either', async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockImplementation(() => new Promise(() => undefined))
    show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(mutationFns.AttachReviewPurchaseReceipt).toHaveBeenCalled()
    })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('is ready to be used again after a success: it is not left busy for the next purchase', async () => {
    const { rerender } = show()
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    rerender(
      <ThemeProvider>
        <AttachReceiptModal
          purchase={{ id: 'purchase-6', label: 'Another' }}
          others={[]}
          onClose={onClose}
          onAttached={onAttached}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    pick(photo('next.jpg'))
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(2)
    })
    expect(mutationFns.AttachReviewPurchaseReceipt.mock.calls.at(-1)?.[0]).toEqual({
      variables: { purchaseId: 'purchase-6', fileId: 'file-9' },
    })
  })

  it('forgets a chosen file when it is closed, so the next purchase does not inherit it', () => {
    const { rerender } = show()
    pick(photo('old.jpg'))
    expect(screen.getByText('old.jpg')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    rerender(
      <ThemeProvider>
        <AttachReceiptModal
          purchase={PURCHASE}
          others={[]}
          onClose={onClose}
          onAttached={onAttached}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByText('old.jpg')).toBeNull()
  })
})

describe('in Arabic', () => {
  it('has no raw key on screen', async () => {
    await i18n.changeLanguage('ar')
    show()
    expect(document.body.textContent).not.toMatch(/req\.review\./)
    expect(document.body.textContent).not.toContain('{{')
  })
})

describe('using a photo the requisition already has', () => {
  const OTHERS: Others = [
    { id: 'purchase-2', caption: 'Spout Light 18W · Cash Purchase' },
    { id: 'purchase-3', caption: 'Emergency Light · Cash Purchase' },
    // the purchase being given a receipt is never its own source, even if the page lists it
    { id: 'purchase-5', caption: 'Circular Light · Cash Purchase' },
  ]
  // purchase 2 has two photos (one of them not its linked receipt), purchase 3 has one and is a PDF
  const attachmentsOf: Record<
    string,
    { id: string; file: { id: string; originalFilename: string; mimeType: string } }[]
  > = {
    'purchase-2': [
      {
        id: 'att-2a',
        file: { id: 'file-2a', originalFilename: 'bill-1.jpg', mimeType: 'image/jpeg' },
      },
      {
        id: 'att-2b',
        file: { id: 'file-2b', originalFilename: 'bill-2.jpg', mimeType: 'image/jpeg' },
      },
    ],
    'purchase-3': [
      {
        id: 'att-3a',
        file: { id: 'file-3a', originalFilename: 'scan.pdf', mimeType: 'application/pdf' },
      },
    ],
    'purchase-5': [
      {
        id: 'att-5a',
        file: { id: 'file-5a', originalFilename: 'own.jpg', mimeType: 'image/jpeg' },
      },
    ],
  }
  beforeEach(() => {
    clientQuery.mockImplementation((arg: { query: unknown; variables: Record<string, string> }) => {
      const name = operationName(arg.query)
      if (name === 'EntityAttachments')
        return Promise.resolve({
          data: { entityAttachments: attachmentsOf[arg.variables.entityId] ?? [] },
        })
      if (name === 'FileDownloadUrl')
        return Promise.resolve({
          data: { fileDownloadUrl: { downloadUrl: `https://files.test/${arg.variables.fileId}` } },
        })
      return Promise.reject(new Error('unexpected query'))
    })
  })
  const chooseReuse = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Use a photo already here' }))
  }
  const entityIdsAsked = () =>
    clientQuery.mock.calls
      .map((c: unknown[]) => c[0] as { query: unknown; variables: Record<string, string> })
      .filter((c) => operationName(c.query) === 'EntityAttachments')
      .map((c) => c.variables.entityId)

  it('offers the choice only when the requisition has other purchases, starting on the upload', () => {
    const { unmount } = show(PURCHASE, [])
    expect(screen.queryByRole('button', { name: 'Use a photo already here' })).toBeNull()
    unmount()
    show(PURCHASE, OTHERS)
    expect(screen.getByRole('button', { name: 'Upload a photo' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Use a photo already here' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    // nothing is read until the person looks at that choice
    expect(clientQuery).not.toHaveBeenCalled()
  })

  it('reads the photos of the OTHER purchases only, and shows each with where it is', async () => {
    show(PURCHASE, OTHERS)
    chooseReuse()
    const tiles = await screen.findAllByTestId('existing-photo')
    expect(tiles).toHaveLength(3)
    expect(entityIdsAsked().sort()).toEqual(['purchase-2', 'purchase-3'])
    expect(screen.getAllByRole('radio', { name: 'Spout Light 18W · Cash Purchase' })).toHaveLength(
      2,
    )
    expect(
      screen.getByRole('radio', { name: 'Emergency Light · Cash Purchase' }),
    ).toBeInTheDocument()
    // a picture is drawn, a PDF is named
    expect(document.querySelectorAll('img[src="https://files.test/file-2a"]')).toHaveLength(1)
    expect(screen.getByText('scan.pdf')).toBeInTheDocument()
  })

  it('attaches the photo that was picked, by its attachment id, without uploading anything', async () => {
    show(PURCHASE, OTHERS)
    chooseReuse()
    const tiles = await screen.findAllByTestId('existing-photo')
    // the second photo of purchase 2 (the one that is not its linked receipt)
    fireEvent.click(tiles[1])
    expect(tiles[1]).toHaveAttribute('aria-checked', 'true')
    expect(tiles[0]).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    expect(callArg('AttachReviewPurchaseReceipt').variables).toEqual({
      purchaseId: 'purchase-5',
      reuseAttachmentId: 'att-2b',
    })
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith({ message: 'Receipt attached.', type: 'success' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks for a photo to be picked, and sends nothing without one', async () => {
    show(PURCHASE, OTHERS)
    chooseReuse()
    await screen.findAllByTestId('existing-photo')
    fireEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    expect(addToast).toHaveBeenCalledWith({ message: 'Pick the photo of the bill', type: 'error' })
    expect(mutationFns.AttachReviewPurchaseReceipt).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("shows the server's own words when it refuses, and stays open", async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockRejectedValue(new Error("That photo is not one of this requisition's receipts"))
    show(PURCHASE, OTHERS)
    chooseReuse()
    fireEvent.click((await screen.findAllByTestId('existing-photo'))[0])
    fireEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        message: "That photo is not one of this requisition's receipts",
        type: 'error',
      })
    })
    expect(onAttached).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says so when no other purchase has a photo', async () => {
    clientQuery.mockImplementation(() => Promise.resolve({ data: { entityAttachments: [] } }))
    show(PURCHASE, OTHERS)
    chooseReuse()
    expect(await screen.findByTestId('attach-no-photos')).toHaveTextContent(
      'No other purchase of this requisition has a receipt photo yet.',
    )
  })

  it('skips a purchase whose photos cannot be read, and keeps the others', async () => {
    clientQuery.mockImplementation((arg: { query: unknown; variables: Record<string, string> }) => {
      const name = operationName(arg.query)
      if (name === 'EntityAttachments') {
        if (arg.variables.entityId === 'purchase-2') return Promise.reject(new Error('boom'))
        return Promise.resolve({
          data: { entityAttachments: attachmentsOf[arg.variables.entityId] ?? [] },
        })
      }
      return Promise.resolve({ data: { fileDownloadUrl: { downloadUrl: 'https://files.test/x' } } })
    })
    show(PURCHASE, OTHERS)
    chooseReuse()
    expect(await screen.findAllByTestId('existing-photo')).toHaveLength(1)
  })

  it('still shows a photo whose link could not be made, named by its file', async () => {
    clientQuery.mockImplementation((arg: { query: unknown; variables: Record<string, string> }) => {
      if (operationName(arg.query) === 'EntityAttachments')
        return Promise.resolve({
          data: { entityAttachments: attachmentsOf[arg.variables.entityId] ?? [] },
        })
      return Promise.reject(new Error('no link'))
    })
    show(PURCHASE, [{ id: 'purchase-2', caption: 'Spout Light 18W' }])
    chooseReuse()
    await screen.findAllByTestId('existing-photo')
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('bill-1.jpg')).toBeInTheDocument()
  })

  it('starts on the upload again the next time it is opened, and forgets the photo picked', async () => {
    const { rerender } = show(PURCHASE, OTHERS)
    chooseReuse()
    fireEvent.click((await screen.findAllByTestId('existing-photo'))[0])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    rerender(
      <ThemeProvider>
        <AttachReceiptModal
          purchase={PURCHASE}
          others={OTHERS}
          onClose={onClose}
          onAttached={onAttached}
        />
      </ThemeProvider>,
    )
    expect(screen.getByRole('button', { name: 'Upload a photo' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    chooseReuse()
    const tiles = await screen.findAllByTestId('existing-photo')
    for (const tile of tiles) expect(tile).toHaveAttribute('aria-checked', 'false')
  })

  it('reads the photos as attachments of purchases, and says it is loading until they arrive', async () => {
    let release: (v: unknown) => void = () => undefined
    clientQuery.mockImplementation(
      () =>
        new Promise((r) => {
          release = r
        }),
    )
    show(PURCHASE, OTHERS)
    chooseReuse()
    expect(screen.getByText('Loading the photos…')).toBeInTheDocument()
    expect(screen.queryByTestId('attach-no-photos')).toBeNull()
    await waitFor(() => {
      expect(clientQuery).toHaveBeenCalled()
    })
    const calls = clientQuery.mock.calls as [{ variables: Record<string, string> }][]
    expect(calls.at(0)?.[0].variables.entityType).toBe('po_line_purchase')
    release({ data: { entityAttachments: [] } })
  })

  it('cannot switch to the photos while an upload is being sent', async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockImplementation(() => new Promise(() => undefined))
    show(PURCHASE, OTHERS)
    pick(photo())
    fireEvent.click(attachButton())
    await waitFor(() => {
      expect(mutationFns.AttachReviewPurchaseReceipt).toHaveBeenCalled()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use a photo already here' }))
    expect(screen.getByRole('button', { name: 'Upload a photo' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByText('Loading the photos…')).toBeNull()
  })

  it('cannot change the choice or the photo while it is working', async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockImplementation(() => new Promise(() => undefined))
    show(PURCHASE, OTHERS)
    chooseReuse()
    fireEvent.click((await screen.findAllByTestId('existing-photo'))[0])
    fireEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    await waitFor(() => {
      expect(mutationFns.AttachReviewPurchaseReceipt).toHaveBeenCalled()
    })
    expect(screen.getAllByTestId('existing-photo')[1]).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Upload a photo' }))
    expect(screen.getByRole('button', { name: 'Use a photo already here' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

// A purchase that already has a receipt gets another one (playbook #141): the same dialog in its replacing form.
describe('attaching a receipt to a purchase that has none asks for no reason', () => {
  it('has no reason box and sends no reason', async () => {
    mutationFns.AttachReviewPurchaseReceipt = vi.fn<unknown[], unknown>().mockResolvedValue({
      data: { attachReviewPurchaseReceipt: { id: 'req-1', status: 'organizer_review' } },
    })
    render(
      <ThemeProvider>
        <AttachReceiptModal
          purchase={PURCHASE}
          others={[]}
          onClose={onClose}
          onAttached={onAttached}
        />
      </ThemeProvider>,
    )
    expect(screen.queryByPlaceholderText('Say why, so the approver understands')).toBeNull()
    pick(photo('missing.jpg'))
    fireEvent.click(screen.getByRole('button', { name: /^attach/i }))
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    expect('reason' in callArg('AttachReviewPurchaseReceipt').variables).toBe(false)
  })
})

describe('replacing the receipt of a purchase that has one', () => {
  // Every replacement needs a reason (migration 341, playbook #147); the box is a textarea found by its placeholder.
  const typeReason = (value = 'The first photo was unreadable') => {
    fireEvent.change(screen.getByPlaceholderText('Say why, so the approver understands'), {
      target: { value },
    })
  }
  function showReplacing(others: Others = []) {
    return render(
      <ThemeProvider>
        <AttachReceiptModal
          purchase={PURCHASE}
          replacing
          others={others}
          onClose={onClose}
          onAttached={onAttached}
        />
      </ThemeProvider>,
    )
  }
  beforeEach(() => {
    mutationFns.ReplaceReviewPurchaseReceipt = vi.fn<unknown[], unknown>().mockResolvedValue({
      data: { replaceReviewPurchaseReceipt: { id: 'req-1', status: 'organizer_review' } },
    })
  })

  it('says it replaces a receipt, and that a PO Admin has to approve it', () => {
    showReplacing()
    expect(screen.getByText('Change the receipt')).toBeInTheDocument()
    expect(
      screen.getByText(/Circular Light: 3 @ 11,000.00 IQD already has a receipt/),
    ).toBeInTheDocument()
    expect(screen.getByText(/a PO Admin has to approve the change/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()
    expect(screen.queryByText('Attach a receipt')).toBeNull()
  })

  it('uploads the file, then REPLACES the receipt (never the attach mutation), and says it changed', async () => {
    showReplacing()
    pick(photo('right-bill.jpg'))
    typeReason('  The first photo was unreadable  ')
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    expect(callArg('ReplaceReviewPurchaseReceipt').variables).toEqual({
      purchaseId: 'purchase-5',
      fileId: 'file-9',
      reason: 'The first photo was unreadable',
    })
    expect(mutationFns.AttachReviewPurchaseReceipt).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith({ message: 'Receipt changed.', type: 'success' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['none', undefined],
    ['blank', '   '],
  ])('needs a reason: with %s it says so and uploads and sends nothing', (_name, reason) => {
    showReplacing()
    pick(photo('right-bill.jpg'))
    if (reason !== undefined) typeReason(reason)
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(addToast).toHaveBeenCalledWith({
      message: 'Write the reason for this change',
      type: 'error',
    })
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
    expect(mutationFns.ReplaceReviewPurchaseReceipt).not.toHaveBeenCalled()
  })

  it('asks for the new file first and sends nothing without one', () => {
    showReplacing()
    typeReason()
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(addToast).toHaveBeenCalledWith({ message: 'Attach the receipt', type: 'error' })
    expect(mutationFns.RequestUploadUrl).not.toHaveBeenCalled()
    expect(mutationFns.ReplaceReviewPurchaseReceipt).not.toHaveBeenCalled()
  })

  it('can take a photo another purchase already has, by its attachment id, through the replace mutation', async () => {
    clientQuery.mockImplementation((arg: { query: unknown; variables: Record<string, string> }) => {
      if (operationName(arg.query) === 'EntityAttachments')
        return Promise.resolve({
          data: {
            entityAttachments: [
              {
                id: 'att-2a',
                file: { id: 'file-2a', originalFilename: 'bill-1.jpg', mimeType: 'image/jpeg' },
              },
            ],
          },
        })
      return Promise.resolve({ data: { fileDownloadUrl: { downloadUrl: 'https://files.test/x' } } })
    })
    showReplacing([{ id: 'purchase-2', caption: 'Spout Light 18W · Cash Purchase' }])
    fireEvent.click(screen.getByRole('button', { name: 'Use a photo already here' }))
    fireEvent.click((await screen.findAllByTestId('existing-photo'))[0])
    typeReason()
    fireEvent.click(screen.getByRole('button', { name: 'Use this photo' }))
    await waitFor(() => {
      expect(onAttached).toHaveBeenCalledTimes(1)
    })
    expect(callArg('ReplaceReviewPurchaseReceipt').variables).toEqual({
      purchaseId: 'purchase-5',
      reuseAttachmentId: 'att-2a',
      reason: 'The first photo was unreadable',
    })
    expect(mutationFns.AttachReviewPurchaseReceipt).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith({ message: 'Receipt changed.', type: 'success' })
  })

  it("shows the server's own words when it refuses, and stays open", async () => {
    mutationFns.ReplaceReviewPurchaseReceipt = vi
      .fn<unknown[], unknown>()
      .mockRejectedValue(new Error("That photo is already this purchase's receipt"))
    showReplacing()
    pick(photo())
    typeReason()
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    await waitFor(() => {
      expect(addToast).toHaveBeenCalledWith({
        message: "That photo is already this purchase's receipt",
        type: 'error',
      })
    })
    expect(onAttached).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reads in Arabic too', async () => {
    await i18n.changeLanguage('ar')
    showReplacing()
    expect(screen.getByText(i18n.t('req.review.changeReceiptTitle'))).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: i18n.t('req.review.changeReceiptSave') }),
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/req\.review\./)
  })
})
