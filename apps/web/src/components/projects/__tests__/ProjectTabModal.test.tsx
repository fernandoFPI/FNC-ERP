// A project tab opened in a large window (playbook #135): the shared Modal, plus one rule: Escape does not close the window while a
// form is open inside it (the tab's forms draw their own `position: fixed` overlay), so nothing typed is lost.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { ProjectTabModal } from '../ProjectTabModal'

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
})

const Form = () => (
  <div style={{ position: 'fixed', inset: 0 }} data-testid="inner-form">
    <input aria-label="Subject" />
  </div>
)

function show(open = true, children: React.ReactNode = <p>Tab content</p>) {
  const onClose = vi.fn()
  const view = render(
    <ThemeProvider>
      <ProjectTabModal open={open} title="Execution" onClose={onClose}>
        {children}
      </ProjectTabModal>
    </ThemeProvider>,
  )
  const again = (nextOpen: boolean, nextChildren: React.ReactNode = <p>Tab content</p>) => {
    view.rerender(
      <ThemeProvider>
        <ProjectTabModal open={nextOpen} title="Execution" onClose={onClose}>
          {nextChildren}
        </ProjectTabModal>
      </ThemeProvider>,
    )
  }
  return { onClose, again }
}
const escape = () => fireEvent.keyDown(document, { key: 'Escape' })

describe('ProjectTabModal', () => {
  it('draws nothing while closed', () => {
    show(false)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Tab content')).not.toBeInTheDocument()
  })

  it('is a dialog named for the tab, holding the tab', () => {
    show()
    const dialog = screen.getByRole('dialog', { name: 'Execution' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveTextContent('Tab content')
  })

  it('closes on Escape when nothing is open inside it', () => {
    const { onClose } = show()
    escape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on the Close button', () => {
    const { onClose } = show()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does NOT close on Escape while a form of the tab is open inside it, so nothing typed is lost', () => {
    const { onClose } = show(true, <Form />)
    escape()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Subject')).toBeInTheDocument()
  })

  it('still closes on the Close button while a form is open inside it', () => {
    const { onClose } = show(true, <Form />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape again once the form has been closed', () => {
    const { onClose, again } = show(true, <Form />)
    escape()
    expect(onClose).not.toHaveBeenCalled()
    again(true, <p>Tab content</p>)
    escape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not mistake a later close for an Escape press', async () => {
    const { onClose } = show(true, <Form />)
    escape()
    await new Promise((resolve) => setTimeout(resolve, 150))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not count an overlay that is not inside the tab (a dialog the page itself draws)', () => {
    const { onClose } = show()
    const outside = document.createElement('div')
    outside.style.position = 'fixed'
    document.body.appendChild(outside)
    escape()
    outside.remove()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stops listening for Escape once closed', () => {
    const { onClose, again } = show(true)
    again(false)
    escape()
    expect(onClose).not.toHaveBeenCalled()
  })
})
