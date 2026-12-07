import { useEffect, useState } from 'react'

/**
 * Whether a window is the one the person is looking at: visible and focused. Without a window (the conversation inside the page
 * itself) it is always true. A conversation left open on a second screen is NOT active until its window is clicked, so what
 * arrives in it stays unread, and the window's title can say so, instead of being marked read by a window nobody is looking at.
 */
export function useWindowActive(win: Window | undefined): boolean {
  const read = (w: Window | undefined) =>
    !w || (w.document.hasFocus() && w.document.visibilityState === 'visible')
  const [active, setActive] = useState(() => read(win))
  useEffect(() => {
    if (!win) {
      setActive(true)
      return
    }
    const update = () => {
      setActive(read(win))
    }
    update()
    win.addEventListener('focus', update)
    win.addEventListener('blur', update)
    win.document.addEventListener('visibilitychange', update)
    return () => {
      win.removeEventListener('focus', update)
      win.removeEventListener('blur', update)
      win.document.removeEventListener('visibilitychange', update)
    }
  }, [win])
  return active
}
