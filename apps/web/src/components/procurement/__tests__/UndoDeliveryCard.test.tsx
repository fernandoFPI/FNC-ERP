// The card that takes a jobsite delivery back (playbook #150): what is listed, the dialog, what it refuses before sending anything,
// and what it sends.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type * as ApolloClientModule from '@apollo/client'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { useToastStore } from '../../../store/toastStore'
import { UndoDeliveryCard } from '../UndoDeliveryCard'

const hoisted = vi.hoisted(() => ({
  undo: vi.fn<[unknown], Promise<unknown>>(),
  options: {
    current: undefined as undefined | { onCompleted?: () => void; onError?: (e: Error) => void },
  },
  loading: { current: false },
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useMutation: (
      _doc: unknown,
      options: { onCompleted?: () => void; onError?: (e: Error) => void },
    ) => {
      hoisted.options.current = options
      return [hoisted.undo, { loading: hoisted.loading.current }]
    },
  }
})

const lines = [
  { id: 'l1', description: 'HDMI cable for the TV', qty_received: 3, uom: 'pc' },
  { id: 'l2', description: 'TV stand', qty_received: 6, uom: 'pc' },
]

function mount(
  props: Partial<{ disabled: boolean; onDone: () => void; lines: typeof lines }> = {},
) {
  const onDone = props.onDone ?? vi.fn()
  render(
    <ThemeProvider>
      <UndoDeliveryCard
        poId="po-1"
        lines={props.lines ?? lines}
        disabled={props.disabled}
        onDone={onDone}
      />
    </ThemeProvider>,
  )
  return { onDone }
}

const reasonBox = () =>
  screen.getByPlaceholderText<HTMLTextAreaElement>('Why is this delivery being undone?')
const qtyBox = () =>
  within(screen.getByRole('dialog', { hidden: true })).getByRole<HTMLInputElement>('spinbutton')
const dialog = () => screen.getByRole('dialog')
const confirm = () => within(dialog()).getByRole('button', { name: 'Undo delivery' })
const openFor = (index: number) => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Undo delivery' })[index])
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  hoisted.undo.mockReset().mockResolvedValue({})
  hoisted.options.current = undefined
  hoisted.loading.current = false
  useToastStore.setState({ toasts: [] })
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('the card', () => {
  it('lists every delivered item with its quantity and an Undo delivery button each', () => {
    mount()
    expect(screen.getByText('Delivered straight to the jobsite')).toBeInTheDocument()
    const rows = screen.getAllByTestId('undo-delivery-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('HDMI cable for the TV')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Delivered: 3 pc')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Delivered: 6 pc')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Undo delivery' })).toHaveLength(2)
  })

  it('is not drawn at all when nothing was delivered', () => {
    mount({ lines: [] })
    expect(screen.queryByTestId('undo-delivery-card')).not.toBeInTheDocument()
  })

  it('has its buttons switched off while someone else holds the edit lock', () => {
    mount({ disabled: true })
    for (const b of screen.getAllByRole('button', { name: 'Undo delivery' }))
      expect(b).toBeDisabled()
  })
})

describe('the dialog', () => {
  it('opens for the item chosen, with the whole delivered quantity filled in and no reason', () => {
    mount()
    openFor(0)
    expect(dialog()).toBeInTheDocument()
    expect(within(dialog()).getByText('HDMI cable for the TV')).toBeInTheDocument()
    expect(qtyBox().value).toBe('3')
    expect(reasonBox().value).toBe('')
    expect(within(dialog()).getByText('Up to 3 that were delivered.')).toBeInTheDocument()
  })

  it('starts from the second item quantity, not the first', () => {
    mount()
    openFor(1)
    expect(qtyBox().value).toBe('6')
  })

  it('forgets what was typed when it is opened again', () => {
    mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value: 'wrong count' } })
    fireEvent.change(qtyBox(), { target: { value: '1' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    openFor(0)
    expect(reasonBox().value).toBe('')
    expect(qtyBox().value).toBe('3')
  })

  it('Cancel closes it and sends nothing', () => {
    mount()
    openFor(0)
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(hoisted.undo).not.toHaveBeenCalled()
  })
})

describe('what it refuses before sending anything', () => {
  it.each([['0'], ['-1'], ['4'], ['']])('a quantity of "%s" (3 were delivered)', (value) => {
    mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value: 'reason' } })
    fireEvent.change(qtyBox(), { target: { value } })
    fireEvent.click(confirm())
    expect(screen.getByTestId('undo-delivery-error')).toHaveTextContent(
      'Enter a quantity above 0 and no more than 3.',
    )
    expect(hoisted.undo).not.toHaveBeenCalled()
  })

  it.each([[''], ['   ']])('a reason of "%s"', (value) => {
    mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value } })
    fireEvent.click(confirm())
    expect(screen.getByTestId('undo-delivery-error')).toHaveTextContent(
      'Write the reason for undoing this delivery.',
    )
    expect(hoisted.undo).not.toHaveBeenCalled()
  })
})

describe('what it sends', () => {
  it('the whole quantity, with the trimmed reason, for the item chosen', () => {
    mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value: '  Only 2 arrived  ' } })
    fireEvent.click(confirm())
    expect(hoisted.undo).toHaveBeenCalledTimes(1)
    expect(hoisted.undo).toHaveBeenCalledWith({
      variables: {
        poId: 'po-1',
        input: { lines: [{ po_line_id: 'l1', qty: 3 }], reason: 'Only 2 arrived' },
      },
    })
  })

  it('part of it, as a number', () => {
    mount()
    openFor(1)
    fireEvent.change(qtyBox(), { target: { value: '1.5' } })
    fireEvent.change(reasonBox(), { target: { value: 'counted again' } })
    fireEvent.click(confirm())
    expect(hoisted.undo).toHaveBeenCalledWith({
      variables: {
        poId: 'po-1',
        input: { lines: [{ po_line_id: 'l2', qty: 1.5 }], reason: 'counted again' },
      },
    })
  })

  it('accepts exactly the delivered quantity', () => {
    mount()
    openFor(0)
    fireEvent.change(qtyBox(), { target: { value: '3' } })
    fireEvent.change(reasonBox(), { target: { value: 'r' } })
    fireEvent.click(confirm())
    expect(hoisted.undo).toHaveBeenCalledTimes(1)
  })
})

describe('when the server answers', () => {
  it('on success it says so, closes the dialog and tells the page to reload', () => {
    const { onDone } = mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value: 'r' } })
    fireEvent.click(confirm())
    act(() => {
      hoisted.options.current?.onCompleted?.()
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(useToastStore.getState().toasts.map((x) => x.message)).toContain('Delivery undone')
  })

  it("on a refusal it shows the server's sentence and keeps the dialog open with what was typed", () => {
    const { onDone } = mount()
    openFor(0)
    fireEvent.change(reasonBox(), { target: { value: 'my reason' } })
    fireEvent.click(confirm())
    act(() => {
      hoisted.options.current?.onError?.(
        new Error(
          '"HDMI cable" also has a receipt: reverse that receipt from its Store In page instead',
        ),
      )
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(reasonBox().value).toBe('my reason')
    expect(onDone).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts.map((x) => x.message)).toContain(
      '"HDMI cable" also has a receipt: reverse that receipt from its Store In page instead',
    )
  })

  it('cannot be closed or sent twice while it is working', () => {
    hoisted.loading.current = true
    mount()
    openFor(0)
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('stays open when Escape is pressed while it is working (the disabled Cancel is not the only way out)', () => {
    hoisted.loading.current = true
    mount()
    openFor(0)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('in Arabic', () => {
  it('reads without raw keys', async () => {
    await i18n.changeLanguage('ar')
    mount()
    fireEvent.click(
      screen.getAllByRole('button', { name: i18n.t('po.detail.undoDeliveryButton') })[0],
    )
    expect(screen.getByText(i18n.t('po.detail.undoDeliveryTitle'))).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/po\.detail\./)
  })
})
