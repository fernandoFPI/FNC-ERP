// The "approve, and leave a note" dialog (migration 348, playbook #157): an optional note, then the approval.
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ApproveWithNoteDialog } from '../ApproveWithNoteDialog'
import { APPROVAL_NOTE_MAX_LENGTH } from '../../../lib/approvalNote'

type Props = React.ComponentProps<typeof ApproveWithNoteDialog>

function setup(over: Partial<Props> = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const props: Props = {
    open: true,
    title: 'Approve EXP-1',
    confirmLabel: 'Approve',
    onConfirm,
    onClose,
    ...over,
  }
  const view = render(
    <ThemeProvider>
      <ApproveWithNoteDialog {...props} />
    </ThemeProvider>,
  )
  const rerender = (next: Partial<Props>) => {
    view.rerender(
      <ThemeProvider>
        <ApproveWithNoteDialog {...props} {...next} />
      </ThemeProvider>,
    )
  }
  return { onConfirm, onClose, rerender }
}

const box = (): HTMLTextAreaElement =>
  screen.getByPlaceholderText(/approved, the receipt will follow/i)

describe('ApproveWithNoteDialog', () => {
  it('draws nothing while closed', () => {
    setup({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is a named dialog with an optional note box, and says the note stays with the document', () => {
    setup()
    expect(screen.getByRole('dialog', { name: 'Approve EXP-1' })).toBeInTheDocument()
    expect(screen.getByText('Note (optional)')).toBeInTheDocument()
    expect(screen.getByText(/stays with this document for good/i)).toBeInTheDocument()
    expect(screen.getByTestId('approval-note-count').textContent).toBe('0 of 1000 characters')
  })

  it('confirms with what was typed, untouched (the caller trims it)', () => {
    const { onConfirm } = setup()
    fireEvent.change(box(), { target: { value: '  Receipt to follow  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledWith('  Receipt to follow  ')
  })

  it('confirms with nothing when no note was typed: the approval never needs one', () => {
    const { onConfirm } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onConfirm).toHaveBeenCalledWith('')
  })

  it('stops at the limit and counts what is left', () => {
    setup()
    fireEvent.change(box(), { target: { value: 'x'.repeat(APPROVAL_NOTE_MAX_LENGTH + 20) } })
    expect(box().value).toHaveLength(APPROVAL_NOTE_MAX_LENGTH)
    expect(screen.getByTestId('approval-note-count').textContent).toBe('1000 of 1000 characters')
  })

  it('Cancel closes without approving', () => {
    const { onConfirm, onClose } = setup()
    fireEvent.change(box(), { target: { value: 'never mind' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('while busy: the box and Cancel are held, Escape does not close it, and nothing is sent twice', () => {
    const { onConfirm, onClose } = setup({ busy: true })
    expect(box()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    // the confirm button shows a spinner while busy, so find it as the disabled button that is not Cancel
    const confirm = screen
      .getAllByRole('button')
      .find(
        (b) =>
          (b as HTMLButtonElement).disabled &&
          !/cancel/i.test(b.textContent) &&
          !/close/i.test(b.getAttribute('aria-label') ?? ''),
      )
    expect(confirm).toBeDefined()
    if (confirm) fireEvent.click(confirm)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('starts empty every time it opens: a note typed for one document never shows on the next', () => {
    const { rerender } = setup()
    fireEvent.change(box(), { target: { value: 'for the first one' } })
    rerender({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender({ open: true })
    expect(box().value).toBe('')
  })

  it('uses the words it is given for the title and the confirm button', () => {
    setup({ title: 'Pass audit for EXP-9', confirmLabel: 'Pass Audit' })
    expect(screen.getByRole('dialog', { name: 'Pass audit for EXP-9' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pass Audit' })).toBeInTheDocument()
  })
})
