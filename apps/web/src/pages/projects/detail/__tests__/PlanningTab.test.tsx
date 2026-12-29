// The project Planning & Detailed Engineering tab in the shared frame (playbook #142): a header with the section's one main action and four
// figures, six sections as tabs, a "⋮" menu on every WBS node, activity, resource and baseline, CPM and levelling once (in the schedule),
// and Delete / Apply baseline / Level resources asking in the shared dialog instead of the browser's confirm box or a toast. Renders the
// real tab with the callbacks stubbed.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../../../../i18n'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

vi.mock('../../../../lib/axios', () => ({ api: { post: vi.fn(), get: vi.fn() } }))

import { PlanningTab } from '../ProjectDetail'

type Props = React.ComponentProps<typeof PlanningTab>

const act = (over: Record<string, unknown>) => ({
  id: 'a',
  projectId: 'p-1',
  wbsId: null,
  activityCode: 'A1000',
  name: 'Excavation',
  activityType: 'task',
  plannedStart: '2026-12-01',
  plannedFinish: '2026-12-10',
  durationDays: 9,
  baselineStart: null,
  baselineFinish: null,
  baselineDuration: null,
  actualStart: null,
  actualFinish: null,
  percentComplete: 0,
  earlyStart: null,
  earlyFinish: null,
  lateStart: null,
  lateFinish: null,
  totalFloat: 2,
  freeFloat: 0,
  isCritical: false,
  budgetAmount: 1000,
  actualCost: 0,
  responsible: null,
  location: null,
  remarks: null,
  sequence: 0,
  createdAt: '',
  updatedAt: '',
  predecessors: [],
  successors: [],
  resources: [],
  ...over,
})

const ACTIVITIES = [
  act({ id: 'a1', activityCode: 'A1', name: 'Excavation', isCritical: true, percentComplete: 30 }),
  act({ id: 'a2', activityCode: 'A2', name: 'Foundations', isCritical: true, percentComplete: 0 }),
  act({ id: 'a3', activityCode: 'A3', name: 'Cabling', isCritical: false, percentComplete: 10 }),
]
const WBS = [
  {
    id: 'w1',
    projectId: 'p-1',
    parentId: null,
    wbsCode: '1',
    name: 'Civil works',
    description: null,
    level: 1,
    sequence: 0,
    budgetAmount: 1500000,
    responsible: null,
    createdAt: '',
    updatedAt: '',
    children: [
      {
        id: 'w11',
        projectId: 'p-1',
        parentId: 'w1',
        wbsCode: '1.1',
        name: 'Foundations',
        description: null,
        level: 2,
        sequence: 0,
        budgetAmount: 400000,
        responsible: null,
        createdAt: '',
        updatedAt: '',
      },
    ],
  },
]
const BASELINES = [
  {
    id: 'b1',
    projectId: 'p-1',
    name: 'Baseline 1',
    description: null,
    baselineDate: '2026-11-01',
    isActive: true,
    createdAt: '',
  },
  {
    id: 'b2',
    projectId: 'p-1',
    name: 'Baseline 2',
    description: null,
    baselineDate: '2026-11-20',
    isActive: false,
    createdAt: '',
  },
]
const RESOURCES = [
  {
    id: 'r1',
    projectId: 'p-1',
    name: 'Crane',
    resourceType: 'equipment',
    unit: 'day',
    maxUnitsPerDay: 2,
    costPerUnit: 1200,
    currencyCode: 'IQD',
    createdAt: '',
    updatedAt: '',
  },
]
const EVM = {
  bac: 1_000_000,
  pv: 400_000,
  ev: 300_000,
  ac: 350_000,
  sv: -100_000,
  cv: -50_000,
  spi: 0.75,
  cpi: 0.86,
  eac: 1_160_000,
  etc: 810_000,
  vac: -160_000,
  tcpi: 1.08,
  criticalPathComplete: 20,
  statusDate: '2026-12-01',
}

const cb = () => ({
  onCreateWBS: vi.fn(),
  onUpdateWBS: vi.fn(),
  onDeleteWBS: vi.fn(),
  onCreateActivity: vi.fn(),
  onUpdateActivity: vi.fn(),
  onUpdateProgress: vi.fn(),
  onDeleteActivity: vi.fn(),
  onBulkImport: vi.fn(),
  onCreateDependency: vi.fn(),
  onDeleteDependency: vi.fn(),
  onRecalculateCPM: vi.fn(),
  onLevelResources: vi.fn(),
  onCreateBaseline: vi.fn(),
  onSetActiveBaseline: vi.fn(),
  onApplyBaseline: vi.fn(),
  onDeleteBaseline: vi.fn(),
  onCreateResource: vi.fn(),
  onUpdateResource: vi.fn(),
  onDeleteResource: vi.fn(),
  onSetCalendarDay: vi.fn(),
  onDeleteCalendarDay: vi.fn(),
  onAssignResource: vi.fn(),
  onUpdateAssignment: vi.fn(),
  onRemoveAssignment: vi.fn(),
})
let calls = cb()

function Harness({ over }: { over: Partial<Props> }) {
  const { theme } = useTheme()
  return (
    <PlanningTab
      projectId="p-1"
      th={theme as unknown as Record<string, string>}
      isEditable
      isAdmin
      wbsNodes={WBS as unknown as Props['wbsNodes']}
      activities={ACTIVITIES as unknown as Props['activities']}
      baselines={BASELINES as unknown as Props['baselines']}
      resources={RESOURCES as unknown as Props['resources']}
      resourceLoading={[]}
      evm={EVM}
      projectCurrency="IQD"
      {...calls}
      {...over}
    />
  )
}
function show(over: Partial<Props> = {}) {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <Harness over={over} />
      </MemoryRouter>
    </ThemeProvider>,
  )
}
const section = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const kpi = (id: string) => screen.getByTestId(`pl-kpi-${id}`)
const openMenu = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${name}` }))
const menuItem = (name: string) => screen.getByRole('menuitem', { name })
const dialog = (name: string) => screen.getByRole('dialog', { name })

beforeEach(async () => {
  await i18n.changeLanguage('en')
  calls = cb()
})

describe('Planning: the header', () => {
  it('shows the four figures from the earned-value numbers and the activities', () => {
    show()
    expect(within(kpi('progress')).getByText('30%')).toBeTruthy()
    expect(within(kpi('spi')).getByText('0.75')).toBeTruthy()
    expect(within(kpi('spi')).getByText('Behind schedule')).toBeTruthy()
    expect(within(kpi('cpi')).getByText('0.86')).toBeTruthy()
    expect(within(kpi('cpi')).getByText('Over budget')).toBeTruthy()
    expect(within(kpi('critical')).getByText('2 of 3')).toBeTruthy()
    expect(within(kpi('critical')).getByText('1 started')).toBeTruthy()
  })

  it('shows dashes, not zeros, without schedule data', () => {
    show({ evm: null })
    expect(within(kpi('progress')).getByText('—')).toBeTruthy()
    expect(within(kpi('spi')).getByText('—')).toBeTruthy()
    expect(within(kpi('cpi')).getByText('—')).toBeTruthy()
    expect(within(kpi('spi')).getByText('Needs schedule data')).toBeTruthy()
  })

  it('the six sections are tabs, with counts', () => {
    show()
    const nav = screen.getByRole('navigation', { name: 'Planning sections' })
    expect(within(nav).getByRole('button', { name: /WBS/ }).textContent).toContain('(2)')
    expect(within(nav).getByRole('button', { name: /Schedule/ }).textContent).toContain('(3)')
    expect(within(nav).getByRole('button', { name: /Resources/ }).textContent).toContain('(1)')
    expect(within(nav).getByRole('button', { name: /Baselines/ }).textContent).toContain('(2)')
    expect(within(nav).getAllByRole('button')).toHaveLength(6)
  })

  it('the one main action follows the open section, for whoever may edit', () => {
    show()
    expect(screen.queryByTestId('pl-header-action')).toBeNull()
    const action = () =>
      within(screen.getByTestId('pl-header-action')).getByRole('button').textContent
    section(/^WBS/)
    expect(action()).toBe('+ Root Node')
    section(/^Schedule/)
    expect(action()).toBe('+ Activity')
    section(/^Resources/)
    expect(action()).toBe('+ Resource')
    section(/^Baselines/)
    expect(action()).toBe('Save Current as Baseline')
    section(/^Import/)
    expect(screen.queryByTestId('pl-header-action')).toBeNull()
  })

  it('a view-only person gets no action and no menus', () => {
    show({ isEditable: false, isAdmin: false })
    section(/^WBS/)
    expect(screen.queryByTestId('pl-header-action')).toBeNull()
    expect(screen.queryByRole('button', { name: 'More actions for Civil works' })).toBeNull()
  })

  it('the activity action opens the form', () => {
    show()
    section(/^Schedule/)
    fireEvent.click(within(screen.getByTestId('pl-header-action')).getByRole('button'))
    expect(screen.getByText('Add Activity')).toBeTruthy()
  })
})

describe('Planning: overview', () => {
  it('groups the earned-value numbers into a Cost and a Time panel, in the project currency', () => {
    show()
    expect(screen.getByTestId('pl-panel-cost')).toBeTruthy()
    expect(screen.getByTestId('pl-panel-time')).toBeTruthy()
    expect(within(screen.getByTestId('pl-evm-bac')).getByText('IQD 1.00M')).toBeTruthy()
    expect(document.body.textContent).not.toContain('$')
  })

  it('has no CPM or levelling buttons: they are in the schedule, once', () => {
    show()
    expect(screen.queryByRole('button', { name: /CPM/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Level/ })).toBeNull()
  })

  it('says what is missing without schedule data', () => {
    show({ evm: null })
    expect(screen.getByText(/No schedule data/)).toBeTruthy()
    expect(screen.queryByTestId('pl-panel-cost')).toBeNull()
  })
})

describe('Planning: WBS', () => {
  it('writes budgets in the project currency', () => {
    show({ projectCurrency: 'EUR' })
    section(/^WBS/)
    expect(screen.getByText('EUR 1,500,000')).toBeTruthy()
  })

  it('the menu offers add child, edit and delete', () => {
    show()
    section(/^WBS/)
    openMenu('Civil works')
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Add child node',
      'Edit',
      'Delete',
    ])
  })

  it("Delete asks first and deletes only on the dialog's Delete, never through the browser box", () => {
    const confirm = vi.spyOn(window, 'confirm')
    show()
    section(/^WBS/)
    openMenu('Civil works')
    fireEvent.click(menuItem('Delete'))
    const d = dialog('Delete WBS node')
    expect(calls.onDeleteWBS).not.toHaveBeenCalled()
    fireEvent.click(within(d).getByRole('button', { name: 'Delete' }))
    expect(calls.onDeleteWBS).toHaveBeenCalledWith('w1')
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })

  it('Cancel deletes nothing', () => {
    show()
    section(/^WBS/)
    openMenu('Civil works')
    fireEvent.click(menuItem('Delete'))
    fireEvent.click(within(dialog('Delete WBS node')).getByRole('button', { name: 'Cancel' }))
    expect(calls.onDeleteWBS).not.toHaveBeenCalled()
  })

  it('Add child opens the form one level down', () => {
    show()
    section(/^WBS/)
    openMenu('Civil works')
    fireEvent.click(menuItem('Add child node'))
    expect(screen.getByText('Add WBS Node')).toBeTruthy()
  })
})

describe('Planning: schedule', () => {
  it('has Run CPM and Level Resources once, only for whoever may edit', () => {
    show()
    section(/^Schedule/)
    expect(screen.getAllByRole('button', { name: /Run CPM/ })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /Level Resources/ })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /Run CPM/ }))
    expect(calls.onRecalculateCPM).toHaveBeenCalledTimes(1)
  })

  it('Level Resources asks first', () => {
    show()
    section(/^Schedule/)
    fireEvent.click(screen.getByRole('button', { name: /Level Resources/ }))
    expect(calls.onLevelResources).not.toHaveBeenCalled()
    fireEvent.click(
      within(dialog('Level resources')).getByRole('button', { name: 'Level Resources' }),
    )
    expect(calls.onLevelResources).toHaveBeenCalledTimes(1)
  })

  it('a view-only person has neither button', () => {
    show({ isEditable: false, isAdmin: false })
    section(/^Schedule/)
    expect(screen.queryByRole('button', { name: /Run CPM/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Level Resources/ })).toBeNull()
  })

  it('every activity has a menu: edit, update progress, add dependency, delete', () => {
    show()
    section(/^Schedule/)
    openMenu('Excavation')
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Edit',
      'Update progress',
      'Add dependency',
      'Delete',
    ])
  })

  it('Delete is for administrators only (the rule it always had) and asks first', () => {
    show({ isAdmin: false })
    section(/^Schedule/)
    openMenu('Excavation')
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
  })

  it('deleting an activity asks, then deletes', () => {
    show()
    section(/^Schedule/)
    openMenu('Excavation')
    fireEvent.click(menuItem('Delete'))
    expect(calls.onDeleteActivity).not.toHaveBeenCalled()
    fireEvent.click(within(dialog('Delete activity')).getByRole('button', { name: 'Delete' }))
    expect(calls.onDeleteActivity).toHaveBeenCalledWith('a1')
  })

  it('Update progress opens the progress form', () => {
    show()
    section(/^Schedule/)
    openMenu('Excavation')
    fireEvent.click(menuItem('Update progress'))
    expect(screen.getByText(/^Progress:/)).toBeTruthy()
  })

  it('Add dependency opens the dependency form', () => {
    show()
    section(/^Schedule/)
    openMenu('Excavation')
    fireEvent.click(menuItem('Add dependency'))
    expect(screen.getByText('Add Dependency')).toBeTruthy()
  })

  it('a view-only person cannot open an activity by clicking its row', () => {
    show({ isEditable: false, isAdmin: false })
    section(/^Schedule/)
    fireEvent.click(screen.getByText('Excavation'))
    expect(screen.queryByText('Edit Activity')).toBeNull()
  })
})

describe('Planning: resources', () => {
  it('has no levelling button of its own', () => {
    show()
    section(/^Resources/)
    expect(screen.queryByRole('button', { name: /Level/ })).toBeNull()
  })

  it('a resource can be edited by an editor and deleted by an administrator, after asking', () => {
    show({ isAdmin: false })
    section(/^Resources/)
    openMenu('Crane')
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Edit'])
    fireEvent.click(menuItem('Edit'))
    expect(screen.getByText('Edit Resource')).toBeTruthy()
  })

  it('deleting a resource asks, then deletes', () => {
    show()
    section(/^Resources/)
    openMenu('Crane')
    fireEvent.click(menuItem('Delete'))
    expect(calls.onDeleteResource).not.toHaveBeenCalled()
    fireEvent.click(within(dialog('Delete resource')).getByRole('button', { name: 'Delete' }))
    expect(calls.onDeleteResource).toHaveBeenCalledWith('r1')
  })
})

describe('Planning: baselines', () => {
  it('the menu has Set Active only for a baseline that is not active', () => {
    show()
    section(/^Baselines/)
    openMenu('Baseline 1')
    expect(screen.queryByRole('menuitem', { name: 'Set Active' })).toBeNull()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    openMenu('Baseline 2')
    fireEvent.click(menuItem('Set Active'))
    expect(calls.onSetActiveBaseline).toHaveBeenCalledWith('b2')
  })

  it('Apply asks in a dialog that names the baseline, then applies', () => {
    show()
    section(/^Baselines/)
    openMenu('Baseline 2')
    fireEvent.click(menuItem('Apply'))
    expect(calls.onApplyBaseline).not.toHaveBeenCalled()
    const d = dialog('Apply baseline')
    expect(within(d).getByText(/Baseline 2/)).toBeTruthy()
    fireEvent.click(within(d).getByRole('button', { name: 'Apply' }))
    expect(calls.onApplyBaseline).toHaveBeenCalledWith('b2')
  })

  it('Delete asks in a dialog, then deletes', () => {
    show()
    section(/^Baselines/)
    openMenu('Baseline 2')
    fireEvent.click(menuItem('Delete'))
    expect(calls.onDeleteBaseline).not.toHaveBeenCalled()
    fireEvent.click(within(dialog('Delete baseline')).getByRole('button', { name: 'Delete' }))
    expect(calls.onDeleteBaseline).toHaveBeenCalledWith('b2')
  })
})

describe('Planning: language', () => {
  it('draws no raw translation key in English or Arabic, in any section', async () => {
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng)
      const { unmount } = show()
      const nav = screen.getByRole('navigation')
      for (const b of within(nav).getAllByRole('button')) {
        fireEvent.click(b)
        expect(document.body.textContent).not.toMatch(/proj\.detail\./)
      }
      unmount()
    }
    await i18n.changeLanguage('en')
  })
})
