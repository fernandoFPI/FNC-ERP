// A project tab opened in a large window over the page (playbook #135). It is the shared Modal (Escape, focus trap, focus back, a
// bottom sheet on a phone) with one extra rule: while a form is open INSIDE the tab (the RFI, NCR, milestone and similar forms draw
// their own full-screen overlay with `position: fixed`), pressing Escape must not close the window around it, or whatever was typed
// into the form would be lost. The cross and the Close button always close it.

import { useEffect, useRef, type ReactNode } from 'react'
import { Modal } from '../ui/Modal'

interface Props {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}

/** The tab's own forms are drawn with an inline `position: fixed`; the shared Modal's dialogs are portals and not inside the body. */
const INNER_OVERLAY_SELECTOR = '[style*="position: fixed"]'

/** How close in time, in milliseconds, a close request must be to an Escape key press to count as coming from it. */
const ESCAPE_WINDOW_MS = 100

export function ProjectTabModal({ open, title, onClose, children }: Props) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const escapeAt = useRef(Number.NEGATIVE_INFINITY)

  // Note when Escape was pressed (capture phase, before the Modal's own listener decides to close).
  useEffect(() => {
    if (!open) return
    const note = (e: KeyboardEvent) => {
      if (e.key === 'Escape') escapeAt.current = performance.now()
    }
    document.addEventListener('keydown', note, true)
    return () => {
      document.removeEventListener('keydown', note, true)
    }
  }, [open])

  const requestClose = () => {
    const fromEscape = performance.now() - escapeAt.current < ESCAPE_WINDOW_MS
    const formOpen = bodyRef.current?.querySelector(INNER_OVERLAY_SELECTOR) != null
    if (fromEscape && formOpen) return
    onClose()
  }

  return (
    <Modal open={open} onClose={requestClose} title={title} size="2xl">
      <div ref={bodyRef} data-testid="project-tab-modal-body">
        {children}
      </div>
    </Modal>
  )
}
