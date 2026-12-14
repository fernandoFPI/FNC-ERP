// The signed-in person's sidebar arrangement (playbook #183, migration 357): reads it from the server, applies a change at once and saves it,
// and puts the old arrangement back with a message if the save fails. It also keeps a copy in the browser (per person), so the sidebar draws in
// the person's arrangement on the first paint instead of flashing the default order until the answer arrives.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@apollo/client'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../store/authStore'
import { useToastStore } from '../store/toastStore'
import {
  MY_SIDEBAR_PREFERENCES_QUERY,
  RESET_MY_SIDEBAR_PREFERENCES,
  SET_MY_SIDEBAR_PREFERENCES,
} from '../graphql/sidebar'
import { NO_SIDEBAR_PREFS, type SidebarPrefs } from '../lib/sidebarPrefs'

// What a click sends: only the fields it changes (the server leaves the others alone).
export type SidebarChange = Partial<{
  pinned: string[]
  hidden: string[]
  sectionOrder: string[]
  view: 'pinned' | 'all' | null
}>

const mirrorKey = (userId: string) => `fnc-sidebar-prefs:${userId}`

function readMirror(userId: string | undefined): SidebarPrefs {
  if (!userId) return NO_SIDEBAR_PREFS
  try {
    const raw = localStorage.getItem(mirrorKey(userId))
    if (!raw) return NO_SIDEBAR_PREFS
    return fromServer(JSON.parse(raw) as Record<string, unknown>)
  } catch {
    return NO_SIDEBAR_PREFS
  }
}

// What came back, read with no trust: a stored copy or an answer that is not the shape expected is the default, never a broken sidebar.
function fromServer(v: Record<string, unknown> | null | undefined): SidebarPrefs {
  if (!v) return NO_SIDEBAR_PREFS
  const strings = (x: unknown): string[] =>
    Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []
  return {
    pinned: strings(v.pinned),
    hidden: strings(v.hidden),
    sectionOrder: strings(v.sectionOrder),
    view: v.view === 'pinned' || v.view === 'all' ? v.view : null,
  }
}

export function useSidebarPrefs(): {
  prefs: SidebarPrefs
  save: (change: SidebarChange) => void
  reset: () => void
} {
  const { t } = useTranslation()
  const userId = useAuthStore((s) => s.user?.id)
  const addToast = useToastStore((s) => s.addToast)
  const [prefs, setPrefsState] = useState<SidebarPrefs>(() => readMirror(userId))
  // the latest arrangement, so two quick clicks each build on the one before instead of on a stale render
  const latest = useRef(prefs)
  // which save is the newest, so a slow answer to an older click never overwrites a newer one
  const newest = useRef(0)
  // the saved answer goes into the cached query too, so a later read (a remount) starts from what was saved, not from an older copy
  const [saveMutation] = useMutation<{ setMySidebarPreferences: Record<string, unknown> }>(
    SET_MY_SIDEBAR_PREFERENCES,
    {
      update: (cache, { data: saved }) => {
        if (saved)
          cache.writeQuery({
            query: MY_SIDEBAR_PREFERENCES_QUERY,
            data: { mySidebarPreferences: saved.setMySidebarPreferences },
          })
      },
    },
  )
  const [resetMutation] = useMutation<{ resetMySidebarPreferences: Record<string, unknown> }>(
    RESET_MY_SIDEBAR_PREFERENCES,
    {
      update: (cache, { data: saved }) => {
        if (saved)
          cache.writeQuery({
            query: MY_SIDEBAR_PREFERENCES_QUERY,
            data: { mySidebarPreferences: saved.resetMySidebarPreferences },
          })
      },
    },
  )
  const { data } = useQuery<{ mySidebarPreferences: Record<string, unknown> }>(
    MY_SIDEBAR_PREFERENCES_QUERY,
    {
      fetchPolicy: 'cache-and-network',
      skip: !userId,
    },
  )

  const apply = useCallback(
    (next: SidebarPrefs) => {
      latest.current = next
      setPrefsState(next)
      if (userId) {
        try {
          localStorage.setItem(mirrorKey(userId), JSON.stringify(next))
        } catch {
          /* a full or blocked storage only loses the first-paint copy */
        }
      }
    },
    [userId],
  )

  // another person signing in on this browser: start from their own copy
  useEffect(() => {
    apply(readMirror(userId))
  }, [userId])

  // the server's answer is the truth
  useEffect(() => {
    if (data?.mySidebarPreferences) apply(fromServer(data.mySidebarPreferences))
  }, [data, apply])

  const save = useCallback(
    (change: SidebarChange) => {
      const before = latest.current
      const mine = ++newest.current
      apply({ ...before, ...change } as SidebarPrefs)
      saveMutation({ variables: { input: change } })
        .then((res) => {
          const saved = res.data?.setMySidebarPreferences
          // the answer holds the whole arrangement; take it only when nothing newer was clicked meanwhile
          if (saved && newest.current === mine) apply(fromServer(saved))
        })
        .catch((e: unknown) => {
          // only when nothing newer was clicked: otherwise the newer arrangement is the one on screen
          if (newest.current === mine) apply(before)
          addToast({
            type: 'error',
            message:
              `${t('shell.customize.saveFailed')} ${e instanceof Error ? e.message : ''}`.trim(),
          })
        })
    },
    [apply, saveMutation, addToast, t],
  )

  const reset = useCallback(() => {
    const before = latest.current
    apply(NO_SIDEBAR_PREFS)
    resetMutation().catch((e: unknown) => {
      apply(before)
      addToast({
        type: 'error',
        message: `${t('shell.customize.saveFailed')} ${e instanceof Error ? e.message : ''}`.trim(),
      })
    })
  }, [apply, resetMutation, addToast, t])

  return { prefs, save, reset }
}
