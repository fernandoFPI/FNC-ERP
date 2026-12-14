// The hook behind a person's sidebar arrangement (playbook #183): reads it from the server, applies a click at once, saves it, and puts the old
// arrangement back with a message when the save fails. A copy kept in the browser means the first paint is already the person's own.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { useAuthStore } from '../../store/authStore'
import { useSidebarPrefs } from '../useSidebarPrefs'

const apollo = vi.hoisted(() => ({
  data: undefined as unknown,
  save: vi.fn(),
  reset: vi.fn(),
  updates: [] as unknown[],
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  const opName = (doc: unknown) =>
    (doc as { definitions?: { kind?: string; name?: { value?: string } }[] }).definitions?.find(
      (d) => d.kind === 'OperationDefinition',
    )?.name?.value
  return {
    ...actual,
    useQuery: () => ({ data: apollo.data }),
    useMutation: (
      doc: unknown,
      options?: { update?: (cache: unknown, result: unknown) => void },
    ) => {
      const fn = opName(doc) === 'ResetMySidebarPreferences' ? apollo.reset : apollo.save
      // run the cache update the way Apollo would after the call resolves
      const wrapped = (...args: unknown[]) =>
        (fn(...args) as Promise<{ data?: unknown }>).then((res) => {
          options?.update?.({ writeQuery: (w: unknown) => apollo.updates.push(w) }, res)
          return res
        })
      return [wrapped, { loading: false }]
    },
  }
})

const addToast = vi.fn()
vi.mock('../../store/toastStore', () => ({
  useToastStore: (selector: (s: { addToast: typeof addToast }) => unknown) =>
    selector({ addToast }),
}))

const stored = (): { pinned: string[] } => {
  const raw = localStorage.getItem('fnc-sidebar-prefs:u1')
  if (raw === null) throw new Error('nothing stored')
  return JSON.parse(raw) as { pinned: string[] }
}
const saved = (over: Record<string, unknown> = {}) => ({
  data: {
    setMySidebarPreferences: { pinned: [], hidden: [], sectionOrder: [], view: null, ...over },
  },
})

beforeEach(() => {
  localStorage.clear()
  apollo.data = undefined
  apollo.save.mockReset()
  apollo.reset.mockReset()
  apollo.updates = []
  addToast.mockClear()
  useAuthStore.setState({
    user: { id: 'u1', email: 'a@b.c', role: 'user', permissions: {} } as never,
    isAuthenticated: true,
  } as never)
})

describe('reading', () => {
  it('starts empty, then takes what the server says', async () => {
    const { result, rerender } = renderHook(() => useSidebarPrefs())
    expect(result.current.prefs).toEqual({ pinned: [], hidden: [], sectionOrder: [], view: null })
    apollo.data = {
      mySidebarPreferences: { pinned: ['/a'], hidden: ['/b'], sectionOrder: ['X'], view: 'pinned' },
    }
    rerender()
    await waitFor(() => {
      expect(result.current.prefs).toEqual({
        pinned: ['/a'],
        hidden: ['/b'],
        sectionOrder: ['X'],
        view: 'pinned',
      })
    })
  })

  it("draws the person's own arrangement on the first paint, from the copy kept in the browser", () => {
    localStorage.setItem(
      'fnc-sidebar-prefs:u1',
      JSON.stringify({ pinned: ['/a'], hidden: [], sectionOrder: [], view: 'all' }),
    )
    const { result } = renderHook(() => useSidebarPrefs())
    expect(result.current.prefs.pinned).toEqual(['/a'])
  })

  it('does not trust the copy or the answer: junk becomes the default, never a broken sidebar', async () => {
    localStorage.setItem('fnc-sidebar-prefs:u1', '{not json')
    const { result, rerender } = renderHook(() => useSidebarPrefs())
    expect(result.current.prefs.pinned).toEqual([])
    apollo.data = {
      mySidebarPreferences: {
        pinned: ['/ok', 5, null],
        hidden: 'x',
        sectionOrder: null,
        view: 'weird',
      },
    }
    rerender()
    await waitFor(() => {
      expect(result.current.prefs).toEqual({
        pinned: ['/ok'],
        hidden: [],
        sectionOrder: [],
        view: null,
      })
    })
  })

  it("keeps each person's copy apart", () => {
    localStorage.setItem(
      'fnc-sidebar-prefs:u1',
      JSON.stringify({ pinned: ['/mine'], hidden: [], sectionOrder: [], view: null }),
    )
    useAuthStore.setState({
      user: { id: 'u2', email: 'x@y.z', role: 'user', permissions: {} } as never,
    } as never)
    const { result } = renderHook(() => useSidebarPrefs())
    expect(result.current.prefs.pinned).toEqual([])
  })
})

describe('saving', () => {
  it('applies a click at once, sends only what it changes, and keeps the copy in the browser', async () => {
    apollo.save.mockResolvedValue(saved({ pinned: ['/a'] }))
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.save({ pinned: ['/a'] })
    })
    expect(result.current.prefs.pinned).toEqual(['/a']) // before the server answered
    expect(apollo.save).toHaveBeenCalledWith({ variables: { input: { pinned: ['/a'] } } })
    expect(stored().pinned).toEqual(['/a'])
    await waitFor(() => {
      expect(apollo.updates).toHaveLength(1)
    }) // the answer also goes into the cached query
  })

  it('builds each quick click on the one before it, not on a stale render', () => {
    apollo.save.mockImplementation(() => new Promise(() => undefined))
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.save({ pinned: ['/a'] })
      result.current.save({ hidden: ['/b'] })
    })
    expect(result.current.prefs).toMatchObject({ pinned: ['/a'], hidden: ['/b'] })
  })

  it('puts the old arrangement back and says so when the save fails', async () => {
    apollo.save.mockRejectedValue(new Error('Server down'))
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.save({ pinned: ['/a'] })
    })
    await waitFor(() => {
      expect(result.current.prefs.pinned).toEqual([])
    })
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Could not save your sidebar. Server down',
    })
    expect(stored().pinned).toEqual([])
  })

  it('does not let a slow answer to an older click overwrite a newer one', async () => {
    let first: (v: unknown) => void = () => undefined
    apollo.save.mockImplementationOnce(
      () =>
        new Promise((r) => {
          first = r
        }),
    )
    apollo.save.mockResolvedValueOnce(saved({ pinned: ['/a'], hidden: ['/b'] }))
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.save({ pinned: ['/a'] })
      result.current.save({ hidden: ['/b'] })
    })
    await act(async () => {
      first(saved({ pinned: ['/a'] })) // the older answer arrives last, holding no hidden page
      await Promise.resolve()
    })
    expect(result.current.prefs).toMatchObject({ pinned: ['/a'], hidden: ['/b'] })
  })

  it('a failed older save does not undo a newer click', async () => {
    let fail: (e: unknown) => void = () => undefined
    apollo.save.mockImplementationOnce(
      () =>
        new Promise((_r, rej) => {
          fail = rej
        }),
    )
    apollo.save.mockResolvedValueOnce(saved({ pinned: ['/a'], hidden: ['/b'] }))
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.save({ pinned: ['/a'] })
      result.current.save({ hidden: ['/b'] })
    })
    await act(async () => {
      fail(new Error('late failure'))
      await Promise.resolve()
    })
    expect(result.current.prefs.hidden).toEqual(['/b'])
  })
})

describe('resetting', () => {
  it('clears at once and asks the server to forget the arrangement', () => {
    apollo.reset.mockResolvedValue({
      data: { resetMySidebarPreferences: { pinned: [], hidden: [], sectionOrder: [], view: null } },
    })
    localStorage.setItem(
      'fnc-sidebar-prefs:u1',
      JSON.stringify({ pinned: ['/a'], hidden: ['/b'], sectionOrder: [], view: 'pinned' }),
    )
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.reset()
    })
    expect(result.current.prefs).toEqual({ pinned: [], hidden: [], sectionOrder: [], view: null })
    expect(apollo.reset).toHaveBeenCalledTimes(1)
  })

  it('brings the arrangement back and says so when the reset fails', async () => {
    apollo.reset.mockRejectedValue(new Error('nope'))
    localStorage.setItem(
      'fnc-sidebar-prefs:u1',
      JSON.stringify({ pinned: ['/a'], hidden: [], sectionOrder: [], view: null }),
    )
    const { result } = renderHook(() => useSidebarPrefs())
    act(() => {
      result.current.reset()
    })
    await waitFor(() => {
      expect(result.current.prefs.pinned).toEqual(['/a'])
    })
    expect(addToast).toHaveBeenCalled()
  })
})
