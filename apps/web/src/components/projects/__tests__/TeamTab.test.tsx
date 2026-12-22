// The project Team tab in the shared frame: a header (Add member, four totals), a search box, and one row per person with the project
// manager first and read-only, an Access button (the Permissions dialog with its twelve rows) and a Remove that asks first.
// Renders the real component with the member API mocked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import React from 'react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import type { TeamMember } from '../../../lib/projectTeam'

const get = vi.hoisted(() => vi.fn())
const post = vi.hoisted(() => vi.fn())
const put = vi.hoisted(() => vi.fn())
const del = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/axios', () => ({ api: { get, post, put, delete: del } }))
const view = vi.hoisted(() => ({ phone: false }))
vi.mock('../../../hooks/useBreakpoint', () => ({
  useBreakpoint: () => ({
    isPhone: view.phone,
    isTablet: false,
    isDesktop: !view.phone,
    width: view.phone ? 390 : 1280,
  }),
}))

import { TeamTab } from '../TeamTab'

const member = (over: Partial<TeamMember>): TeamMember => ({
  id: 'm1',
  employee_id: 'e1',
  employee_name: 'Omar Khalil',
  job_title: 'Civil engineer',
  member_type: 'technical',
  allocated_hours: 120,
  permissions: {},
  ...over,
})

const OMAR = member({})
const DANA = member({
  id: 'm2',
  employee_id: 'e2',
  employee_name: 'Dana Mahmoud',
  job_title: 'Electrical engineer',
  allocated_hours: 80,
  permissions: { bidding: 'none', execution: 'view' },
})
const ALI = member({
  id: 'm3',
  employee_id: 'e3',
  employee_name: 'Ali Rashid',
  job_title: 'Quantity surveyor',
  member_type: 'commercial',
  allocated_hours: 60,
})
const LAYLA = member({
  id: 'm4',
  employee_id: 'e4',
  employee_name: 'Layla Nouri',
  job_title: 'Planner',
  member_type: 'both',
  allocated_hours: 40,
})

const MANAGER = { id: 'mgr', name: 'Sara Hassan' }

function Harness({
  initial,
  canEdit = true,
  manager = MANAGER,
  loading = false,
  spy,
}: {
  initial: TeamMember[]
  canEdit?: boolean
  manager?: { id?: string | null; name?: string | null }
  loading?: boolean
  spy?: (m: TeamMember[]) => void
}) {
  const [members, setMembers] = React.useState(initial)
  React.useEffect(() => {
    spy?.(members)
  }, [members, spy])
  return (
    <TeamTab
      projectId="p-1"
      members={members}
      loading={loading}
      manager={manager}
      canEdit={canEdit}
      onMembersChange={setMembers}
    />
  )
}

function renderTab(props: Parameters<typeof Harness>[0]) {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <Harness {...props} />
      </ThemeProvider>
    </MemoryRouter>,
  )
}

const kpi = (id: string) => screen.getByTestId(`tm-kpi-${id}`)
const rows = () => screen.getAllByTestId('tm-row')

beforeEach(async () => {
  await i18n.changeLanguage('en')
  view.phone = false
  get.mockReset()
  post.mockReset()
  put.mockReset()
  del.mockReset()
  get.mockResolvedValue({ data: [] })
})
afterEach(() => {
  cleanup()
})

describe('TeamTab - the list', () => {
  it('lists the project manager first, as read-only with full access, then the members', () => {
    renderTab({ initial: [OMAR, DANA] })
    const r = rows()
    expect(r).toHaveLength(3)
    expect(within(r[0]).getByText('Sara Hassan')).toBeInTheDocument()
    expect(within(r[0]).getByText('Project manager')).toBeInTheDocument()
    expect(within(r[0]).getByText('Full access (manager)')).toBeInTheDocument()
    // the manager has no Access button and no menu
    expect(within(r[0]).queryByRole('button')).not.toBeInTheDocument()
    expect(within(r[1]).getByText('Omar Khalil')).toBeInTheDocument()
    expect(within(r[1]).getByText('Civil engineer')).toBeInTheDocument()
  })

  it('shows the type, the hours and a plain access summary', () => {
    renderTab({ initial: [OMAR, DANA, ALI, LAYLA] })
    const byName = (n: string): HTMLElement => {
      const found = rows().find((x) => within(x).queryByText(n))
      if (!found) throw new Error(`no row for ${n}`)
      return found
    }
    expect(within(byName('Omar Khalil')).getByText('Technical')).toBeInTheDocument()
    expect(within(byName('Omar Khalil')).getByText('120 h')).toBeInTheDocument()
    expect(within(byName('Omar Khalil')).getByText('Role defaults')).toBeInTheDocument()
    expect(within(byName('Dana Mahmoud')).getByText('Overrides: 2')).toBeInTheDocument()
    expect(within(byName('Ali Rashid')).getByText('Commercial')).toBeInTheDocument()
    expect(within(byName('Layla Nouri')).getByText('Both')).toBeInTheDocument()
  })

  it('does not list the manager when the project has none', () => {
    renderTab({ initial: [OMAR], manager: {} })
    expect(rows()).toHaveLength(1)
    expect(within(kpi('members')).getByText('No project manager set')).toBeInTheDocument()
  })

  it('does not list a manager twice when he is also a member', () => {
    renderTab({
      initial: [member({ id: 'mm', employee_id: 'mgr', employee_name: 'Sara Hassan' }), OMAR],
    })
    expect(screen.getAllByText('Sara Hassan')).toHaveLength(1)
    expect(rows()).toHaveLength(2)
  })

  it('says so while it loads and when there is nobody', () => {
    const a = renderTab({ initial: [], manager: {}, loading: true })
    expect(screen.getByText('Loading team…')).toBeInTheDocument()
    a.unmount()
    renderTab({ initial: [], manager: {} })
    expect(screen.getByText('No team members yet.')).toBeInTheDocument()
  })

  it('searches the name and the job title, and says when nobody matches', () => {
    renderTab({ initial: [OMAR, DANA, ALI] })
    const box = screen.getByPlaceholderText('Search by name or title')
    fireEvent.change(box, { target: { value: 'electrical' } })
    expect(rows()).toHaveLength(1)
    expect(screen.getByText('Dana Mahmoud')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'zzz' } })
    expect(screen.getByText('No members match')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: '' } })
    expect(rows()).toHaveLength(4)
  })

  it('draws the phone cards with the type under the name', () => {
    view.phone = true
    renderTab({ initial: [OMAR] })
    const omar = rows()[1]
    expect(within(omar).getByText('Technical')).toBeInTheDocument()
    expect(within(omar).getByText(/Role defaults/)).toBeInTheDocument()
  })
})

describe('TeamTab - the four figures', () => {
  it('counts members with the manager, technical and commercial (both counted in each) and the hours', () => {
    renderTab({ initial: [OMAR, DANA, ALI, LAYLA] })
    expect(within(kpi('members')).getByText('5')).toBeInTheDocument()
    expect(within(kpi('members')).getByText('Including the project manager')).toBeInTheDocument()
    // Omar, Dana and Layla (both)
    expect(within(kpi('technical')).getByText('3')).toBeInTheDocument()
    // Ali and Layla (both)
    expect(within(kpi('commercial')).getByText('2')).toBeInTheDocument()
    expect(within(kpi('technical')).getByText('Includes 1 on both teams')).toBeInTheDocument()
    expect(within(kpi('commercial')).getByText('Includes 1 on both teams')).toBeInTheDocument()
    // 120 + 80 + 60 + 40
    expect(within(kpi('hours')).getByText('300')).toBeInTheDocument()
    expect(within(kpi('hours')).getByText("Sum of the members' allocated hours")).toBeInTheDocument()
  })
})

describe('TeamTab - who may change it', () => {
  it('without the team edit right there is no Add member, Access or menu', () => {
    renderTab({ initial: [OMAR], canEdit: false })
    expect(screen.queryByRole('button', { name: 'Add Member' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Access for/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^More actions for/ })).not.toBeInTheDocument()
  })

  it('with the right, a member has Access and a menu', () => {
    renderTab({ initial: [OMAR] })
    expect(screen.getByRole('button', { name: 'Add Member' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Access for Omar Khalil' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions for Omar Khalil' })).toBeInTheDocument()
  })
})

describe('TeamTab - add member', () => {
  it('asks the scoped candidate list when the dialog opens and refuses to add with nobody chosen', async () => {
    get.mockImplementation((url: string) =>
      Promise.resolve({
        data: url.endsWith('/team-candidates')
          ? [{ id: 'e9', first_name: 'New', last_name: 'Person', job_title: 'Welder' }]
          : [],
      }),
    )
    renderTab({ initial: [OMAR] })
    expect(get).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add Member' }))
    await waitFor(() => {
      expect(get).toHaveBeenCalledWith('/projects/p-1/team-candidates')
    })
    const dialog = screen.getByRole('dialog', { name: 'Add Team Member' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Member' }))
    expect(post).not.toHaveBeenCalled()
  })

  it('posts the member with the chosen type and hours, reloads the list and closes', async () => {
    get.mockImplementation((url: string) => {
      if (url.endsWith('/team-candidates'))
        return Promise.resolve({
          data: [{ id: 'e9', first_name: 'New', last_name: 'Person', job_title: 'Welder' }],
        })
      return Promise.resolve({
        data: [OMAR, member({ id: 'm9', employee_id: 'e9', employee_name: 'New Person' })],
      })
    })
    post.mockResolvedValue({ data: member({ id: 'm9' }) })
    renderTab({ initial: [OMAR] })
    fireEvent.click(screen.getByRole('button', { name: 'Add Member' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Team Member' })
    await waitFor(() => {
      expect(get).toHaveBeenCalled()
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Commercial' }))
    // the picker opens on a click and chooses on a mouse down
    fireEvent.click(within(dialog).getByText('Select employee…'))
    fireEvent.mouseDown(await screen.findByText('New Person — Welder'))
    fireEvent.change(within(dialog).getByLabelText('Allocated Hours (optional)'), {
      target: { value: '12.5' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Member' }))

    await waitFor(() => {
      expect(post).toHaveBeenCalledWith('/projects/p-1/members', {
        employee_id: 'e9',
        member_type: 'commercial',
        allocated_hours: 12.5,
      })
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(await screen.findByText('New Person')).toBeInTheDocument()
  })
})

describe('TeamTab - access', () => {
  it('opens the Permissions dialog with exactly the twelve rows and saves the overrides', async () => {
    put.mockResolvedValue({ data: {} })
    renderTab({ initial: [DANA] })
    fireEvent.click(screen.getByRole('button', { name: 'Access for Dana Mahmoud' }))
    const dialog = screen.getByRole('dialog', { name: 'Permissions — Dana Mahmoud' })
    const keys = [
      'overview',
      'client_documents',
      'rfq_lines',
      'bidding',
      'team',
      'planning',
      'execution',
      'procurement',
      'cost_control',
      'variation_orders',
      'meetings',
      'attachments',
    ]
    for (const k of keys) expect(within(dialog).getByTestId(`tm-perm-${k}`)).toBeInTheDocument()
    expect(within(dialog).getAllByTestId(/^tm-perm-/)).toHaveLength(12)

    // Dana already has bidding: none and execution: view; give procurement edit and put bidding back to default
    const row = (k: string) => within(dialog).getByTestId(`tm-perm-${k}`)
    expect(within(row('bidding')).getByRole('button', { name: 'None' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(row('procurement')).getByRole('button', { name: 'Edit' }))
    fireEvent.click(within(row('bidding')).getByRole('button', { name: 'Default' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Permissions' }))

    await waitFor(() => {
      expect(put).toHaveBeenCalledWith('/projects/p-1/members/m2/permissions', {
        execution: 'view',
        procurement: 'edit',
      })
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    // the list now shows two overrides from the saved draft
    expect(screen.getByText('Overrides: 2')).toBeInTheDocument()
  })

  it('keeps the dialog open when saving fails', async () => {
    put.mockRejectedValue(new Error('no'))
    renderTab({ initial: [DANA] })
    fireEvent.click(screen.getByRole('button', { name: 'Access for Dana Mahmoud' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save Permissions' }))
    await waitFor(() => {
      expect(put).toHaveBeenCalled()
    })
    expect(screen.getByRole('dialog', { name: 'Permissions — Dana Mahmoud' })).toBeInTheDocument()
  })
})

describe('TeamTab - removing a member', () => {
  it('asks first, names the person, and only the confirmation removes', async () => {
    del.mockResolvedValue({ data: {} })
    renderTab({ initial: [OMAR, DANA] })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Omar Khalil' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    expect(del).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Remove this member?' })
    expect(within(dialog).getByText(/Omar Khalil will be removed/)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(del).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'More actions for Omar Khalil' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => {
      expect(del).toHaveBeenCalledWith('/projects/p-1/members/m1')
    })
    await waitFor(() => {
      expect(screen.queryByText('Omar Khalil')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Dana Mahmoud')).toBeInTheDocument()
  })

  it('keeps the member and the dialog when the removal fails', async () => {
    del.mockRejectedValue(new Error('no'))
    renderTab({ initial: [OMAR] })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Omar Khalil' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove…' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => {
      expect(del).toHaveBeenCalled()
    })
    expect(screen.getByRole('dialog', { name: 'Remove this member?' })).toBeInTheDocument()
    expect(screen.getByText('Omar Khalil')).toBeInTheDocument()
  })
})

describe('TeamTab - Arabic', () => {
  it('draws the header and rows without a raw key', async () => {
    await i18n.changeLanguage('ar')
    try {
      renderTab({ initial: [OMAR, DANA] })
      expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      expect(screen.getByText('وصول كامل (المدير)')).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
