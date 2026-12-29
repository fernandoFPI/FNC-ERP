// The small form dialog that replaces the browser's prompt() box (playbook #141).
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { TextPromptDialog } from '../TextPromptDialog'

const fields = [
  { key: 'description', label: 'What is the comment', multiline: true, required: true },
  { key: 'clauseRef', label: 'Clause' },
]

function show(props: Partial<React.ComponentProps<typeof TextPromptDialog>> = {}) {
  const onSubmit = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <ThemeProvider>
      <TextPromptDialog
        open
        title="Add comment"
        fields={fields}
        confirmLabel="Add"
        onSubmit={onSubmit}
        onClose={onClose}
        {...props}
      />
    </ThemeProvider>,
  )
  return { onSubmit, onClose, ...view }
}
const dialog = () => screen.getByRole('dialog', { name: 'Add comment' })
const box = (placeholderless: string) =>
  within(dialog()).getByText(placeholderless).closest('label')?.querySelector('input,textarea') ??
  within(dialog()).getByLabelText(placeholderless)

describe('TextPromptDialog', () => {
  it('draws nothing while closed', async () => {
    await i18n.changeLanguage('en')
    show({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the confirm button waits for the required box', () => {
    const { onSubmit } = show()
    const confirm = within(dialog()).getByRole('button', { name: 'Add' })
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(confirm)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('spaces only do not count as filled', () => {
    show()
    fireEvent.change(box('What is the comment'), { target: { value: '   ' } })
    expect(within(dialog()).getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('sends the trimmed values, the optional box too', () => {
    const { onSubmit } = show()
    fireEvent.change(box('What is the comment'), { target: { value: '  Rebar cover missing ' } })
    fireEvent.change(box('Clause'), { target: { value: ' 4.2 ' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Add' }))
    expect(onSubmit).toHaveBeenCalledWith({ description: 'Rebar cover missing', clauseRef: '4.2' })
  })

  it('an empty optional box is sent as an empty string', () => {
    const { onSubmit } = show()
    fireEvent.change(box('What is the comment'), { target: { value: 'x' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Add' }))
    expect(onSubmit).toHaveBeenCalledWith({ description: 'x', clauseRef: '' })
  })

  it('Cancel closes without sending', () => {
    const { onSubmit, onClose } = show()
    fireEvent.change(box('What is the comment'), { target: { value: 'x' } })
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('forgets what was typed when it is closed and opened again', () => {
    const { rerender, onSubmit, onClose } = show()
    fireEvent.change(box('What is the comment'), { target: { value: 'old text' } })
    rerender(
      <ThemeProvider>
        <TextPromptDialog
          open={false}
          title="Add comment"
          fields={fields}
          confirmLabel="Add"
          onSubmit={onSubmit}
          onClose={onClose}
        />
      </ThemeProvider>,
    )
    rerender(
      <ThemeProvider>
        <TextPromptDialog
          open
          title="Add comment"
          fields={fields}
          confirmLabel="Add"
          onSubmit={onSubmit}
          onClose={onClose}
        />
      </ThemeProvider>,
    )
    expect((box('What is the comment') as HTMLTextAreaElement).value).toBe('')
  })
})
