import { useState, useEffect, useRef, type RefObject } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useSubscription } from '@apollo/client'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { BottomNav } from './BottomNav'
import { Toast } from '../ui/Toast'
import { HelpDrawer } from '../help/HelpDrawer'
import { TourModeBanner } from '../help/TourModeBanner'
import { ImpersonationBanner, IMPERSONATION_BANNER_HEIGHT } from './ImpersonationBanner'
import { SearchPalette } from '../search/SearchPalette'
import { useTheme } from '../../theme/ThemeContext'
import { useWebSocket } from '../../hooks/useWebSocket'
import { useBreakpoint } from '../../hooks/useBreakpoint'
import { useSwipeGesture } from '../../hooks/useSwipeGesture'
import { useAuthStore } from '../../store/authStore'
import { useCompanyStore } from '../../store/companyStore'
import { PERMISSIONS_CHANGED_SUBSCRIPTION } from '../../graphql/permissions'

interface PermissionsChangedData {
  permissionsChanged: { userId: string; companyId: string }
}

export function AppShell() {
  const { theme } = useTheme()
  const { isPhone, isTablet } = useBreakpoint()
  const location = useLocation()
  const [phoneDrawerOpen, setPhoneDrawerOpen] = useState(false)
  const [tabletSidebarExpanded, setTabletSidebarExpanded] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchPrefill, setSearchPrefill] = useState('')
  const pageRef = useRef<HTMLDivElement>(null)
  useWebSocket()

  // Live permission updates — when an admin changes this user's permissions for
  // whatever company they're currently in, refresh the sidebar without needing
  // a logout/login. Server scopes delivery to this user's own id; we scope
  // further to the currently active company to avoid a pointless refetch when
  // the change was for a company the user isn't even looking at right now.
  const currentUserId = useAuthStore((s) => s.user?.id)
  // Same condition as the banner itself: while it is drawn, the whole shell sits below it.
  const impersonating = useAuthStore((s) => Boolean(s.impersonatedBy && s.user))
  const bannerSpace = {
    boxSizing: 'border-box' as const,
    paddingTop: impersonating ? IMPERSONATION_BANNER_HEIGHT : 0,
    // read by the phone drawer, which is fixed and so ignores the padding
    '--banner-h': `${impersonating ? IMPERSONATION_BANNER_HEIGHT : 0}px`,
  }
  useSubscription<PermissionsChangedData>(PERMISSIONS_CHANGED_SUBSCRIPTION, {
    variables: { userId: currentUserId ?? '' },
    skip: !currentUserId,
    onData: ({ data }) => {
      const changed = data.data?.permissionsChanged
      const company = useCompanyStore.getState().activeCompany
      if (changed && company && changed.companyId === company.id) {
        void useAuthStore.getState().loadPermissionsForCompany(company.id)
      }
    },
  })

  // Close phone drawer on route change
  useEffect(() => {
    setPhoneDrawerOpen(false)
  }, [location.pathname])

  // BottomNav "More" button opens phone sidebar drawer
  useEffect(() => {
    const handler = (_e: Event) => {
      setPhoneDrawerOpen(true)
    }
    window.addEventListener('fnc:open-sidebar', handler)
    return () => {
      window.removeEventListener('fnc:open-sidebar', handler)
    }
  }, [])

  // Help button opens the help drawer
  useEffect(() => {
    const handler = (_e: Event) => {
      setHelpOpen(true)
    }
    window.addEventListener('fnc:open-help', handler)
    return () => {
      window.removeEventListener('fnc:open-help', handler)
    }
  }, [])

  // fnc:open-search event — Topbar button or any other trigger
  useEffect(() => {
    const handler = (e: Event) => {
      const prefill = (e as CustomEvent<{ prefill?: string }>).detail?.prefill ?? ''
      setSearchPrefill(prefill)
      setSearchOpen(true)
    }
    window.addEventListener('fnc:open-search', handler)
    return () => {
      window.removeEventListener('fnc:open-search', handler)
    }
  }, [])

  // "Type anywhere" — any printable keystroke outside an input opens search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Ctrl+K / Cmd+K always opens search
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault()
        setSearchPrefill('')
        setSearchOpen(true)
        return
      }
      // Single printable char with no modifier (Shift OK for uppercase)
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (searchOpen) return
        // A dialog is open (focus sits on its panel, not in a box): typing there must not open the search behind it.
        if (document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])')) return
        const el = document.activeElement
        const tag = (el?.tagName ?? '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return
        if ((el as HTMLElement)?.isContentEditable) return
        setSearchPrefill(e.key)
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', handler)
    return () => {
      document.removeEventListener('keydown', handler)
    }
  }, [searchOpen])

  // Escape closes the navigation drawers. The Help drawer and the search palette close themselves (they share the
  // Modal's rule: Escape closes the TOP overlay only), so this no longer closes them from under a dialog opened on top.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPhoneDrawerOpen(false)
        setTabletSidebarExpanded(false)
      }
    }
    document.addEventListener('keydown', handler)
    return () => {
      document.removeEventListener('keydown', handler)
    }
  }, [])

  // Body scroll lock when phone drawer is open
  useEffect(() => {
    if (isPhone && phoneDrawerOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isPhone, phoneDrawerOpen])

  // Swipe to open/close phone sidebar (no-op on tablet/desktop since callbacks guard isPhone)
  useSwipeGesture(pageRef as RefObject<HTMLElement>, {
    onSwipeRight: () => {
      if (isPhone && !phoneDrawerOpen) setPhoneDrawerOpen(true)
    },
    onSwipeLeft: () => {
      if (isPhone && phoneDrawerOpen) setPhoneDrawerOpen(false)
    },
  })

  // ── PHONE LAYOUT ────────────────────────────────────────────────────────────
  if (isPhone) {
    return (
      <div
        ref={pageRef}
        style={{
          ...bannerSpace,
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          position: 'relative',
          background: theme.bgCanvas,
          overflow: 'hidden',
        }}
      >
        {theme.hasOrbs && (
          <>
            <div className="orb orb-1" style={{ background: theme.orb1 }} />
            <div className="orb orb-2" style={{ background: theme.orb2 }} />
            <div className="orb orb-3" style={{ background: theme.orb3 }} />
          </>
        )}

        {/* Sidebar drawer + backdrop */}
        {phoneDrawerOpen && (
          <div
            onClick={() => {
              setPhoneDrawerOpen(false)
            }}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(0,0,0,0.45)',
              zIndex: 49,
            }}
          />
        )}
        <Sidebar
          mobile
          expanded={phoneDrawerOpen}
          onClose={() => {
            setPhoneDrawerOpen(false)
          }}
        />

        <Topbar
          compact
          onMenuToggle={() => {
            setPhoneDrawerOpen(true)
          }}
        />

        <main
          style={{
            flex: 1,
            overflow: 'auto',
            padding: '12px',
            paddingBottom: 'calc(64px + env(safe-area-inset-bottom) + 12px)',
            position: 'relative',
            zIndex: 1,
          }}
        >
          <Outlet />
        </main>

        <BottomNav />
        <Toast />
        <TourModeBanner />
        <ImpersonationBanner />
        <HelpDrawer
          open={helpOpen}
          onClose={() => {
            setHelpOpen(false)
          }}
        />
        <SearchPalette
          open={searchOpen}
          prefill={searchPrefill}
          onClose={() => {
            setSearchOpen(false)
          }}
        />
      </div>
    )
  }

  // ── TABLET LAYOUT ────────────────────────────────────────────────────────────
  if (isTablet) {
    return (
      <div
        style={{
          ...bannerSpace,
          height: '100dvh',
          display: 'flex',
          position: 'relative',
          background: theme.bgCanvas,
          overflow: 'hidden',
        }}
      >
        {theme.hasOrbs && (
          <>
            <div className="orb orb-1" style={{ background: theme.orb1 }} />
            <div className="orb orb-2" style={{ background: theme.orb2 }} />
            <div className="orb orb-3" style={{ background: theme.orb3 }} />
          </>
        )}

        <Sidebar
          rail={!tabletSidebarExpanded}
          onToggle={() => {
            setTabletSidebarExpanded((v) => !v)
          }}
        />

        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minWidth: 0,
            position: 'relative',
            zIndex: 1,
          }}
        >
          <Topbar
            compact
            onMenuToggle={() => {
              setTabletSidebarExpanded((v) => !v)
            }}
          />
          <main style={{ flex: 1, overflow: 'auto', padding: '16px' }}>
            <Outlet />
          </main>
        </div>

        <Toast />
        <TourModeBanner />
        <ImpersonationBanner />
        <HelpDrawer
          open={helpOpen}
          onClose={() => {
            setHelpOpen(false)
          }}
        />
        <SearchPalette
          open={searchOpen}
          prefill={searchPrefill}
          onClose={() => {
            setSearchOpen(false)
          }}
        />
      </div>
    )
  }

  // ── DESKTOP LAYOUT ── Keep exactly as it was — no changes ───────────────────
  return (
    <div
      style={{
        ...bannerSpace,
        display: 'flex',
        height: '100vh',
        position: 'relative',
        background: theme.bgCanvas,
        overflow: 'hidden',
      }}
    >
      {theme.hasOrbs && (
        <>
          <div className="orb orb-1" style={{ background: theme.orb1 }} />
          <div className="orb orb-2" style={{ background: theme.orb2 }} />
          <div className="orb orb-3" style={{ background: theme.orb3 }} />
        </>
      )}

      <Sidebar />

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          minWidth: 0,
          position: 'relative',
          zIndex: 1,
        }}
      >
        <Topbar />
        <main style={{ flex: 1, overflow: 'auto', padding: '20px' }}>
          <Outlet />
        </main>
      </div>

      <Toast />
      <TourModeBanner />
      <ImpersonationBanner />
      <HelpDrawer
        open={helpOpen}
        onClose={() => {
          setHelpOpen(false)
        }}
      />
      <SearchPalette
        open={searchOpen}
        prefill={searchPrefill}
        onClose={() => {
          setSearchOpen(false)
        }}
      />
    </div>
  )
}
