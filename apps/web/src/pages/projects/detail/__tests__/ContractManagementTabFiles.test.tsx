// The Contract Documents section of the Contract Management tab (playbook #193): a section next to Milestones, Invoices and
// Revisions that holds the chosen contract's files, opened for whoever sees the tab, with the attach and remove rights passed
// in by the page (Manage Contracts). The card itself is tested in components/projects/__tests__/ContractFilesCard.test.tsx.
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider, useTheme } from '../../../../theme/ThemeContext'

const { seen, mounts } = vi.hoisted(() => ({
  seen: [] as { contractId: string; contractStatus: string; canEdit: boolean }[],
  mounts: [] as string[],
}))
vi.mock('../../../../components/projects/ContractFilesCard', () => ({
  ContractFilesCard: (p: { contractId: string; contractStatus: string; canEdit: boolean }) => {
    seen.push(p)
    React.useEffect(() => {
      mounts.push(p.contractId)
    }, [])
    return (
      <div data-testid="files-card">{`${p.contractId}|${p.contractStatus}|${String(p.canEdit)}`}</div>
    )
  },
}))

import { ContractManagementTab } from '../ProjectDetail'

type Props = React.ComponentProps<typeof ContractManagementTab>
type Contract = Props['contracts'][number]

const contract = (id: string, status: string): Contract => ({
  id,
  contractNumber: `CT-${id}`,
  contractName: `Contract ${id}`,
  clientName: 'Client',
  contractValue: 1000,
  currencyCode: 'USD',
  defaultBillingMethod: 'milestone',
  status,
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
    contracts: [contract('c1', 'active'), contract('c2', 'completed')],
    invoices: [],
    theme,
    isAdmin: false,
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
const open = () => {
  fireEvent.click(within(sections()).getByRole('button', { name: 'Contract Documents' }))
}

beforeEach(() => {
  seen.length = 0
  mounts.length = 0
})

describe('the Contract Documents section', () => {
  it('is one of the contract tabs, after Revisions, and is not open to begin with', () => {
    show()
    const names = within(sections())
      .getAllByRole('button')
      .map((b) => b.textContent.replace(/\(\d+\)$/, '').trim())
    expect(names).toEqual(['Milestones', 'Invoices', 'Revisions', 'Contract Documents'])
    expect(screen.queryByTestId('files-card')).toBeNull()
    expect(seen).toHaveLength(0)
  })

  it('opens the files of the chosen contract, with its status', () => {
    show()
    open()
    expect(screen.getByTestId('files-card')).toHaveTextContent('c1|active|false')
  })

  it('follows the contract picker: another contract shows its own files and status', () => {
    show()
    open()
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Contracts' })).getByRole('button', {
        name: /Contract c2/,
      }),
    )
    expect(screen.getByTestId('files-card')).toHaveTextContent('c2|completed|false')
  })

  it('starts a fresh card for each contract, so a question left open on one never carries to the next', () => {
    show()
    open()
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Contracts' })).getByRole('button', {
        name: /Contract c2/,
      }),
    )
    expect(mounts).toEqual(['c1', 'c2'])
  })

  it('hands the page’s right to change files to the card, and defaults to no right', () => {
    const { unmount } = show({ canEditFiles: true })
    open()
    expect(screen.getByTestId('files-card')).toHaveTextContent('c1|active|true')
    unmount()
    show()
    open()
    expect(screen.getByTestId('files-card')).toHaveTextContent('c1|active|false')
  })

  it('is open to someone who is not an administrator (the tab is for the commercial team too)', () => {
    show({ isAdmin: false, canEditFiles: true })
    open()
    expect(screen.getByTestId('files-card')).toBeInTheDocument()
  })

  it('leaves the other sections as they were: the milestones still show until the section is opened', () => {
    show()
    expect(within(sections()).getByRole('button', { name: 'Milestones' })).toBeInTheDocument()
    open()
    fireEvent.click(within(sections()).getByRole('button', { name: 'Milestones' }))
    expect(screen.queryByTestId('files-card')).toBeNull()
  })
})
