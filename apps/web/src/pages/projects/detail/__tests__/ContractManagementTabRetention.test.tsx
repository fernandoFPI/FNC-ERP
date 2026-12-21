// The Retention section of the Contract Management tab and the "retention due" days on the contract form (playbook #196).
// The card itself is tested in components/projects/__tests__/ContractRetentionCard.test.tsx.
import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

const { seen } = vi.hoisted(() => ({
  seen: [] as { contractId: string; canIssue: boolean; canOpenInvoices: boolean }[],
}))
vi.mock('../../../../components/projects/ContractRetentionCard', () => ({
  ContractRetentionCard: (p: {
    contractId: string
    canIssue: boolean
    canOpenInvoices: boolean
  }) => {
    seen.push(p)
    return (
      <div data-testid="retention-card">{`${p.contractId}|${String(p.canIssue)}|${String(p.canOpenInvoices)}`}</div>
    )
  },
}))
vi.mock('../../../../components/projects/ContractFilesCard', () => ({
  ContractFilesCard: () => <div data-testid="files-card" />,
}))

import { ContractManagementTab } from '../ProjectDetail'

type Props = React.ComponentProps<typeof ContractManagementTab>
type Contract = Props['contracts'][number]

const contract = (id: string, days: number | null): Contract => ({
  id,
  contractNumber: `CT-${id}`,
  contractName: `Contract ${id}`,
  clientName: 'Client',
  contractValue: 1000,
  currencyCode: 'USD',
  defaultBillingMethod: 'milestone',
  retentionDueDays: days,
  status: 'active',
  revision: 1,
  totalInvoiced: 0,
  totalPaid: 0,
  outstanding: 0,
  milestones: [],
  invoices: [],
  revisions: [],
})

function Harness({ over }: { over: Partial<Props> }) {
  const { theme } = useTheme()
  const props: Props = {
    projectId: 'p-1',
    projectName: 'Project',
    projectClientName: 'Client',
    projectCurrency: 'USD',
    contracts: [contract('c1', 365), contract('c2', null)],
    invoices: [],
    theme,
    isAdmin: true,
    onReachMilestone: vi.fn(),
    onCreateMilestone: vi.fn(),
    onUpdateMilestone: vi.fn(),
    onDeleteMilestone: vi.fn(),
    onCreateContract: vi.fn(),
    onUpdateContract: vi.fn(),
    onReviseContract: vi.fn(),
    ...over,
  }
  return <ContractManagementTab {...props} />
}
const show = (over: Partial<Props> = {}) =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <Harness over={over} />
      </MemoryRouter>
    </ThemeProvider>,
  )
const sections = () => screen.getByRole('navigation', { name: 'Contract sections' })
const tabNamed = (name: string) => within(sections()).getByRole('button', { name })
const daysBox = () => {
  const box = document.getElementById('contract-retention-due-days')
  if (!(box instanceof HTMLInputElement)) throw new Error('no retention due days box')
  return box
}

describe('the Retention section', () => {
  it('is not offered to someone who may not see invoices', () => {
    show()
    expect(within(sections()).queryByRole('button', { name: 'Retention' })).not.toBeInTheDocument()
  })

  it('is a tab for someone who may, and opens the card for the chosen contract with the rights passed in', () => {
    seen.length = 0
    show({ canViewRetention: true, canIssueRetention: true, canOpenInvoices: true })
    expect(screen.queryByTestId('retention-card')).not.toBeInTheDocument() // only while the section is open
    fireEvent.click(tabNamed('Retention'))
    expect(screen.getByTestId('retention-card')).toHaveTextContent('c1|true|true')
  })

  it('passes "may not issue" and "may not open invoices" through', () => {
    show({ canViewRetention: true })
    fireEvent.click(tabNamed('Retention'))
    expect(screen.getByTestId('retention-card')).toHaveTextContent('c1|false|false')
  })

  it('follows the contract that is picked', () => {
    show({ canViewRetention: true, canIssueRetention: true })
    fireEvent.click(tabNamed('Retention'))
    fireEvent.click(screen.getByRole('button', { name: /CT-c2/ }))
    expect(screen.getByTestId('retention-card')).toHaveTextContent('c2|true|false')
  })
})

describe('the retention due days on the contract form', () => {
  const openEdit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const save = () =>
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Save Changes|Update)/ }))

  it('shows the days the contract has, and an empty box when it has none', () => {
    const { unmount } = show()
    openEdit()
    expect(daysBox().value).toBe('365')
    unmount()
    show({ contracts: [contract('c2', null)] })
    openEdit()
    expect(daysBox().value).toBe('')
  })

  it('sends the days as a number, and null for an empty box (which clears them)', () => {
    const onUpdateContract = vi.fn()
    show({ onUpdateContract })
    openEdit()
    fireEvent.change(daysBox(), { target: { value: '180' } })
    save()
    expect(onUpdateContract).toHaveBeenLastCalledWith(
      'c1',
      expect.objectContaining({ retentionDueDays: 180 }),
    )
    openEdit()
    fireEvent.change(daysBox(), { target: { value: '' } })
    save()
    expect(onUpdateContract).toHaveBeenLastCalledWith(
      'c1',
      expect.objectContaining({ retentionDueDays: null }),
    )
  })

  it('refuses a figure the server would refuse: says why and holds Save back', () => {
    const onUpdateContract = vi.fn()
    show({ onUpdateContract })
    openEdit()
    for (const bad of ['-5', '3651', '1.5']) {
      fireEvent.change(daysBox(), { target: { value: bad } })
      expect(screen.getByText(/whole number of days from 0 to 3650/i)).toBeInTheDocument()
      const saveButton = screen.getByRole('button', { name: /^(Save|Save Changes|Update)/ })
      expect(saveButton).toBeDisabled()
    }
    expect(onUpdateContract).not.toHaveBeenCalled()
  })

  it('a new contract starts with no days', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /new contract/i }))
    expect(daysBox().value).toBe('')
  })
})
