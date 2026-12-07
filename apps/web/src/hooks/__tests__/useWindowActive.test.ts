import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useWindowActive } from '../useWindowActive'

function fakeWindow(focused: boolean, visibility: DocumentVisibilityState = 'visible') {
  const doc = document.implementation.createHTMLDocument('')
  const state = { focused, visibility }
  Object.defineProperty(doc, 'hasFocus', { value: () => state.focused })
  Object.defineProperty(doc, 'visibilityState', { get: () => state.visibility })
  const listeners = new Map<string, Set<() => void>>()
  const win = {
    document: doc,
    addEventListener: (n: string, f: () => void) => {
      if (!listeners.has(n)) listeners.set(n, new Set())
      listeners.get(n)?.add(f)
    },
    removeEventListener: (n: string, f: () => void) => {
      listeners.get(n)?.delete(f)
    },
  } as unknown as Window
  const fire = (n: string) => {
    listeners.get(n)?.forEach((f) => {
      f()
    })
  }
  return { win, state, fire, listeners, doc }
}

describe('useWindowActive', () => {
  it('is always active without a window (the conversation in the page itself)', () => {
    expect(renderHook(() => useWindowActive(undefined)).result.current).toBe(true)
  })

  it('is active only while the window is focused and visible', () => {
    expect(renderHook(() => useWindowActive(fakeWindow(true).win)).result.current).toBe(true)
    expect(renderHook(() => useWindowActive(fakeWindow(false).win)).result.current).toBe(false)
    expect(renderHook(() => useWindowActive(fakeWindow(true, 'hidden').win)).result.current).toBe(
      false,
    )
  })

  it('follows focus and blur', () => {
    const f = fakeWindow(false)
    const { result } = renderHook(() => useWindowActive(f.win))
    expect(result.current).toBe(false)
    act(() => {
      f.state.focused = true
      f.fire('focus')
    })
    expect(result.current).toBe(true)
    act(() => {
      f.state.focused = false
      f.fire('blur')
    })
    expect(result.current).toBe(false)
  })

  it('follows the window being hidden and shown', () => {
    const f = fakeWindow(true)
    const { result } = renderHook(() => useWindowActive(f.win))
    act(() => {
      f.state.visibility = 'hidden'
      f.doc.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current).toBe(false)
    act(() => {
      f.state.visibility = 'visible'
      f.doc.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current).toBe(true)
  })

  it('stops listening when it goes away', () => {
    const f = fakeWindow(true)
    const { unmount } = renderHook(() => useWindowActive(f.win))
    expect([...f.listeners.values()].reduce((n, s) => n + s.size, 0)).toBe(2)
    unmount()
    expect([...f.listeners.values()].reduce((n, s) => n + s.size, 0)).toBe(0)
    void vi
  })
})
