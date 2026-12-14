// While an administrator is viewing as someone else, a 40px banner is pinned over the top of the screen. The shell has to leave room
// for it, or it covers the sidebar header (collapse, Customize) and the top bar's search, bell and menu: the report was "I cannot
// apply the new sidebar feature during impersonation" (the Customize button was there, under the banner).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { useAuthStore } from '../../../store/authStore'
import { AppShell } from '../AppShell'
import { ImpersonationBanner, IMPERSONATION_BANNER_HEIGHT } from '../ImpersonationBanner'

vi.mock('@apollo/client', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal()
  return { ...actual, useSubscription: () => ({}) }
})
vi.mock('../../../hooks/useWebSocket', () => ({ useWebSocket: () => undefined }))
vi.mock('../../../hooks/useSwipeGesture', () => ({ useSwipeGesture: () => undefined }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ exitImpersonation: vi.fn() }) }))
vi.mock('../Sidebar', () => ({ Sidebar: () => <div data-testid="sidebar" /> }))
vi.mock('../Topbar', () => ({ Topbar: () => <div data-testid="topbar" /> }))
vi.mock('../BottomNav', () => ({ BottomNav: () => null }))
vi.mock('../../ui/Toast', () => ({ Toast: () => null }))
vi.mock('../../help/HelpDrawer', () => ({ HelpDrawer: () => null }))
vi.mock('../../help/TourModeBanner', () => ({ TourModeBanner: () => null }))
vi.mock('../../search/SearchPalette', () => ({ SearchPalette: () => null }))

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value')
  return value
}

const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
}

const user = {
  id: 'u1',
  email: 'bashar@example.com',
  firstName: 'Bashar',
  lastName: 'Kiryo',
  permissions: {},
} as never

function renderShell() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<div>page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

// the layout root is the sidebar's parent in every layout (phone: the drawer is a child of the root too)
const shellRoot = () => must(screen.getByTestId('sidebar').parentElement)

beforeEach(() => {
  useAuthStore.setState({ user, isAuthenticated: true, accessToken: 'tok', impersonatedBy: null })
})
afterEach(() => {
  setWidth(1024)
  useAuthStore.setState({ impersonatedBy: null })
})

describe.each([
  ['desktop', 1440],
  ['tablet', 900],
  ['phone', 390],
])('the %s layout', (_name, width) => {
  it('leaves room under the impersonation banner', () => {
    setWidth(width)
    useAuthStore.setState({ impersonatedBy: 'admin-1' })
    renderShell()
    const root = shellRoot()
    expect(root.style.paddingTop).toBe(`${IMPERSONATION_BANNER_HEIGHT}px`)
    expect(root.style.boxSizing).toBe('border-box')
    expect(root.style.getPropertyValue('--banner-h')).toBe(`${IMPERSONATION_BANNER_HEIGHT}px`)
  })

  it('reserves nothing when nobody is being impersonated', () => {
    setWidth(width)
    renderShell()
    const root = shellRoot()
    expect(root.style.paddingTop).toBe('0px')
    expect(root.style.getPropertyValue('--banner-h')).toBe('0px')
  })
})

describe('the banner and the room left for it', () => {
  it('are the same height, so nothing is covered and no gap is left', () => {
    useAuthStore.setState({ impersonatedBy: 'admin-1' })
    const { container } = render(
      <ThemeProvider>
        <MemoryRouter>
          <ImpersonationBanner />
        </MemoryRouter>
      </ThemeProvider>,
    )
    const banner = must(container.firstElementChild as HTMLElement | null)
    expect(banner.style.height).toBe(`${IMPERSONATION_BANNER_HEIGHT}px`)
    expect(banner.style.position).toBe('fixed')
  })

  it('needs both an impersonation and a signed-in user, like the banner itself', () => {
    setWidth(1440)
    useAuthStore.setState({ impersonatedBy: 'admin-1', user: null })
    renderShell()
    expect(shellRoot().style.paddingTop).toBe('0px')
  })
})
