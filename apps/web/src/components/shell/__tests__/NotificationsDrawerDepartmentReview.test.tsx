// Where a department-review notice leads (migration 339, playbook #143). The requisition notices carry { requisitionId } and link to the
// requisition; the expense claim notices carry their own `link` (the assignee's page outside /finance, or the claim for the approver),
// which the drawer has always honoured first. Before this, every REQ_* notice fell through to the dashboard.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { useNotificationStore, type AppNotification } from '../../../store/notificationStore'
import { NotificationsDrawer } from '../NotificationsDrawer'

vi.mock('../../../lib/axios', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: [] }),
    post: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
  },
}))

const note = (type: string, title: string, data?: Record<string, unknown>): AppNotification => ({
  id: `n-${type}-${title}`,
  type,
  title,
  body: 'Body',
  isRead: false,
  createdAt: new Date().toISOString(),
  data,
})

function Where() {
  const l = useLocation()
  return <span data-testid="where">{l.pathname + l.search}</span>
}

function show(list: AppNotification[]) {
  act(() => {
    useNotificationStore.setState({ notifications: list, unreadCount: list.length })
  })
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <ThemeProvider>
        <NotificationsDrawer open onClose={() => undefined} />
        <Where />
      </ThemeProvider>
    </MemoryRouter>,
  )
}
const where = () => screen.getByTestId('where').textContent

beforeEach(() => {
  document.body.style.overflow = ''
})
afterEach(async () => {
  await i18n.changeLanguage('en')
  act(() => {
    useNotificationStore.setState({ notifications: [], unreadCount: 0 })
  })
})

describe('requisition department-review notices', () => {
  it.each(['REQ_DEPT_REVIEW_REQUIRED', 'REQ_DEPT_REVIEW_DECIDED'])(
    '%s opens the requisition',
    (type) => {
      show([
        note(type, 'About a requisition', {
          requisitionId: 'req-42',
          requisitionNumber: 'REQ-2026-0042',
        }),
      ])
      fireEvent.click(screen.getByText('About a requisition'))
      expect(where()).toBe('/procurement/requisitions/req-42')
    },
  )

  it('reads the id under either casing', () => {
    show([note('REQ_DEPT_REVIEW_REQUIRED', 'Snake case', { requisition_id: 'req-7' })])
    fireEvent.click(screen.getByText('Snake case'))
    expect(where()).toBe('/procurement/requisitions/req-7')
  })

  it('falls back to My Queue when the notice names no requisition', () => {
    show([note('REQ_DEPT_REVIEW_REQUIRED', 'No id', {})])
    fireEvent.click(screen.getByText('No id'))
    expect(where()).toBe('/procurement/queue?filter=approval')
  })
})

describe('expense claim department-review notices', () => {
  it("opens the assignee's own page, not the finance claim page they may not open", () => {
    show([
      note('EXPENSE_DEPT_REVIEW_REQUIRED', 'Claim for you', {
        claimId: 'c1',
        link: '/expense-review/c1',
      }),
    ])
    fireEvent.click(screen.getByText('Claim for you'))
    expect(where()).toBe('/expense-review/c1')
  })

  it('opens the claim for the approver who is told the review is done', () => {
    show([
      note('EXPENSE_DEPT_REVIEW_DECIDED', 'Review done', {
        claimId: 'c1',
        link: '/finance/expense-claims/c1',
      }),
    ])
    fireEvent.click(screen.getByText('Review done'))
    expect(where()).toBe('/finance/expense-claims/c1')
  })
})
