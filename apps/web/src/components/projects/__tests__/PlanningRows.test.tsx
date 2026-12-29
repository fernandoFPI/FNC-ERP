// The lists of the Planning tab (WBS tree, schedule, resources, baselines): every row has a visible "⋮" menu for the items the tab hands
// it, a click on the menu does not open the row, money is in the project's currency, and a phone gets cards.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import i18n from '../../../i18n'
import { ThemeProvider } from '../../../theme/ThemeContext'
import {
  PlanningActivityList,
  PlanningBaselineList,
  PlanningResourceList,
  PlanningWbsTree,
  type PlanActivity,
  type PlanBaseline,
  type PlanResource,
  type PlanWbsNode,
} from '../PlanningRows'
import { PlanningEvmPanels } from '../PlanningEvmPanels'

const wrap = (ui: React.ReactElement) => render(<ThemeProvider>{ui}</ThemeProvider>)

const WBS: PlanWbsNode[] = [
  {
    id: 'w1',
    wbsCode: '1',
    name: 'Civil works',
    budgetAmount: 1500000,
    children: [{ id: 'w11', wbsCode: '1.1', name: 'Foundations', budgetAmount: 400000 }],
  },
  { id: 'w2', wbsCode: '2', name: 'Electrical', budgetAmount: 250000 },
]

const act = (over: Partial<PlanActivity>): PlanActivity => ({
  id: 'a',
  activityCode: 'A1000',
  name: 'Excavation',
  activityType: 'task',
  plannedStart: '2026-12-01',
  plannedFinish: '2026-12-10',
  durationDays: 9,
  totalFloat: 3,
  percentComplete: 40,
  isCritical: false,
  predecessors: [],
  ...over,
})

const openMenu = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${name}` }))

beforeEach(async () => {
  await i18n.changeLanguage('en')
})

describe('PlanningWbsTree', () => {
  it('writes the budget in the currency it is given, not a dollar sign', () => {
    wrap(
      <PlanningWbsTree
        nodes={WBS}
        currency="IQD"
        isPhone={false}
        menuFor={() => []}
        emptyText="none"
      />,
    )
    expect(screen.getByText('IQD 1,500,000')).toBeTruthy()
    expect(screen.getByText('IQD 250,000')).toBeTruthy()
    expect(document.body.textContent).not.toContain('$')
  })

  it('opens and closes a node that has children', () => {
    wrap(
      <PlanningWbsTree
        nodes={WBS}
        currency="USD"
        isPhone={false}
        menuFor={() => []}
        emptyText="none"
      />,
    )
    expect(screen.queryByText('Foundations')).toBeNull()
    const toggle = screen.getByRole('button', { name: '1 Civil works' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByText('Foundations')).toBeTruthy()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(screen.queryByText('Foundations')).toBeNull()
  })

  it('every row has a menu with the items the tab gives it, and none without items', () => {
    const run = vi.fn()
    wrap(
      <PlanningWbsTree
        nodes={WBS}
        currency="USD"
        isPhone={false}
        menuFor={(n) =>
          n.id === 'w1'
            ? [
                {
                  label: 'Edit',
                  onClick: () => {
                    run(n.id)
                  },
                },
              ]
            : []
        }
        emptyText="none"
      />,
    )
    expect(screen.queryByRole('button', { name: 'More actions for Electrical' })).toBeNull()
    openMenu('Civil works')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(run).toHaveBeenCalledWith('w1')
  })

  it('says so when there are no nodes', () => {
    wrap(
      <PlanningWbsTree
        nodes={[]}
        currency="USD"
        isPhone={false}
        menuFor={() => []}
        emptyText="No WBS nodes yet."
      />,
    )
    expect(screen.getByText('No WBS nodes yet.')).toBeTruthy()
  })

  it('has no column header row on a phone', () => {
    wrap(<PlanningWbsTree nodes={WBS} currency="USD" isPhone menuFor={() => []} emptyText="none" />)
    expect(screen.queryByText('Code')).toBeNull()
  })
})

describe('PlanningActivityList', () => {
  const list = [
    act({
      id: 'a1',
      name: 'Excavation',
      isCritical: true,
      predecessors: [{ predecessorCode: 'A0900', predecessorId: 'x' }],
    }),
    act({
      id: 'a2',
      activityCode: 'M1',
      name: 'Handover',
      activityType: 'milestone',
      totalFloat: 0,
    }),
  ]

  it('shows the Critical and Milestone tags and the predecessor codes', () => {
    wrap(
      <PlanningActivityList
        activities={list}
        isPhone={false}
        menuFor={() => []}
        onOpen={null}
        emptyText="none"
      />,
    )
    expect(screen.getByText('Critical')).toBeTruthy()
    expect(screen.getByText('Milestone')).toBeTruthy()
    expect(screen.getByText(/A0900/)).toBeTruthy()
  })

  it('a click on the row opens the activity, a click on the menu does not', () => {
    const open = vi.fn()
    wrap(
      <PlanningActivityList
        activities={list}
        isPhone={false}
        menuFor={() => [{ label: 'Edit', onClick: vi.fn() }]}
        onOpen={open}
        emptyText="none"
      />,
    )
    fireEvent.click(screen.getByText('Excavation'))
    expect(open).toHaveBeenCalledTimes(1)
    open.mockClear()
    openMenu('Excavation')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(open).not.toHaveBeenCalled()
  })

  it('without an open handler the rows are not clickable', () => {
    wrap(
      <PlanningActivityList
        activities={list}
        isPhone={false}
        menuFor={() => []}
        onOpen={null}
        emptyText="none"
      />,
    )
    expect(screen.queryByRole('button', { name: 'Excavation' })).toBeNull()
  })

  it('a phone gets a card per activity with the dates, the days and the float', () => {
    wrap(
      <PlanningActivityList
        activities={list}
        isPhone
        menuFor={() => []}
        onOpen={null}
        emptyText="none"
      />,
    )
    const rows = screen.getAllByTestId('pl-activity-row')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText(/2026-12-01/)).toBeTruthy()
    expect(within(rows[0]).getByText(/Float: 3/)).toBeTruthy()
  })

  it('shows a dash for a float that was not calculated', () => {
    wrap(
      <PlanningActivityList
        activities={[act({ id: 'a3', totalFloat: null, plannedStart: null })]}
        isPhone
        menuFor={() => []}
        onOpen={null}
        emptyText="none"
      />,
    )
    expect(screen.getByText(/Float: —/)).toBeTruthy()
  })

  it('says so when there are no activities', () => {
    wrap(
      <PlanningActivityList
        activities={[]}
        isPhone={false}
        menuFor={() => []}
        onOpen={null}
        emptyText="No activities yet."
      />,
    )
    expect(screen.getByText('No activities yet.')).toBeTruthy()
  })
})

describe('PlanningResourceList', () => {
  const res: PlanResource[] = [
    {
      id: 'r1',
      name: 'Crane',
      resourceType: 'equipment',
      unit: 'day',
      maxUnitsPerDay: 2,
      costPerUnit: 1200,
      currencyCode: 'USD',
    },
  ]

  it('every resource has a menu', () => {
    const run = vi.fn()
    wrap(
      <PlanningResourceList
        resources={res}
        isPhone={false}
        menuFor={(r) => [
          {
            label: 'Edit',
            onClick: () => {
              run(r.id)
            },
          },
        ]}
      />,
    )
    openMenu('Crane')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(run).toHaveBeenCalledWith('r1')
  })

  it("a phone card shows the type, the unit, the daily maximum and the cost in the resource's own currency", () => {
    wrap(<PlanningResourceList resources={res} isPhone menuFor={() => []} />)
    const row = screen.getByTestId('pl-resource-row')
    expect(within(row).getByText(/equipment · day/)).toBeTruthy()
    expect(within(row).getByText(/Max 2 per day · USD 1\.2K/)).toBeTruthy()
  })
})

describe('PlanningBaselineList', () => {
  const bl: PlanBaseline[] = [
    {
      id: 'b1',
      name: 'Baseline 1',
      description: 'Approved plan',
      baselineDate: '2026-11-01',
      isActive: true,
    },
    {
      id: 'b2',
      name: 'Baseline 2',
      description: null,
      baselineDate: '2026-11-20',
      isActive: false,
    },
  ]

  it('marks the active baseline and gives every baseline a menu', () => {
    const run = vi.fn()
    wrap(
      <PlanningBaselineList
        baselines={bl}
        menuFor={(b) => [
          {
            label: 'Apply',
            onClick: () => {
              run(b.id)
            },
          },
        ]}
      />,
    )
    const rows = screen.getAllByTestId('pl-baseline-row')
    expect(within(rows[0]).getByText('Active')).toBeTruthy()
    expect(within(rows[1]).queryByText('Active')).toBeNull()
    openMenu('Baseline 2')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Apply' }))
    expect(run).toHaveBeenCalledWith('b2')
  })
})

describe('PlanningEvmPanels', () => {
  const evm = {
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

  it('draws a Cost panel and a Time panel with the twelve figures', () => {
    wrap(<PlanningEvmPanels evm={evm} currency="IQD" isPhone={false} />)
    expect(within(screen.getByTestId('pl-panel-cost')).getAllByTestId(/^pl-evm-/)).toHaveLength(9)
    expect(within(screen.getByTestId('pl-panel-time')).getAllByTestId(/^pl-evm-/)).toHaveLength(3)
  })

  it('writes the money in the project currency and marks the bad figures', () => {
    wrap(<PlanningEvmPanels evm={evm} currency="IQD" isPhone={false} />)
    expect(within(screen.getByTestId('pl-evm-bac')).getByText('IQD 1.00M')).toBeTruthy()
    expect(screen.getByTestId('pl-evm-cv').querySelector('dd')?.getAttribute('data-tone')).toBe(
      'bad',
    )
    expect(screen.getByTestId('pl-evm-bac').querySelector('dd')?.getAttribute('data-tone')).toBe(
      'none',
    )
  })

  it('names every figure in Arabic without a raw key', async () => {
    await i18n.changeLanguage('ar')
    wrap(<PlanningEvmPanels evm={evm} currency="IQD" isPhone />)
    expect(document.body.textContent).not.toMatch(/proj\.detail\./)
    await i18n.changeLanguage('en')
  })
})
