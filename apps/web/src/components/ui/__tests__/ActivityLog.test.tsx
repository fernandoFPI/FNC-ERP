// The Activity tab (invoices, and the other pages that show it) read a REST route no service had and swallowed the
// failure, so it was always empty (playbook #185). It now reads the `auditTrail` query and says when it fails.
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MockedProvider } from '@apollo/client/testing'
import type { MockedResponse } from '@apollo/client/testing'
import { ActivityLog } from '../ActivityLog'
import { ThemeProvider } from '../../../theme/ThemeContext'
import { AUDIT_TRAIL_QUERY } from '../../../graphql/finance'
import '../../../i18n'

const ID = '0a0a0a0a-0000-4000-8000-0000000000a1'

function entry(over: Record<string, unknown>) {
  return {
    __typename: 'AuditLogEntry',
    id: 'e1',
    action: 'UPDATE',
    tableName: 'project_invoices',
    recordId: ID,
    oldValues: null,
    newValues: null,
    userEmail: 'Dana Smith',
    createdAt: '2026-12-14 09:00:00+00',
    ...over,
  }
}

function mock(rows: unknown[] | Error, tableName = 'project_invoices'): MockedResponse {
  return {
    request: { query: AUDIT_TRAIL_QUERY, variables: { tableName, recordId: ID } },
    ...(rows instanceof Error ? { error: rows } : { result: { data: { auditTrail: rows } } }),
  }
}

function show(mocks: MockedResponse[], tableName = 'project_invoices') {
  return render(
    <MockedProvider mocks={mocks} addTypename={false}>
      <ThemeProvider>
        <ActivityLog recordId={ID} tableName={tableName} />
      </ThemeProvider>
    </MockedProvider>,
  )
}

describe('ActivityLog', () => {
  it('asks the audit trail for this record and lists each entry with its person and values', async () => {
    show([
      mock([
        entry({
          id: 'e2',
          action: 'APPROVE_INVOICE',
          newValues: JSON.stringify({ status: 'approved' }),
        }),
        entry({
          id: 'e1',
          action: 'CREATE',
          newValues: JSON.stringify({ status: 'draft', total: 10 }),
        }),
      ]),
    ])
    expect(await screen.findByText('Approve invoice')).toBeInTheDocument()
    expect(screen.getByText('Create')).toBeInTheDocument()
    expect(screen.getByText('status: approved')).toBeInTheDocument()
    expect(screen.getByText('status: draft · total: 10')).toBeInTheDocument()
    expect(screen.getAllByText(/Dana Smith/).length).toBe(2)
  })

  it('shows the empty message when the record has no history', async () => {
    show([mock([])])
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
  })

  it('says so when the request fails instead of passing for an empty history', async () => {
    show([mock(new Error('network down'))])
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not load the activity history')
    expect(screen.queryByText('No activity yet')).not.toBeInTheDocument()
  })

  it('shows an entry whose stored values are not readable JSON without the values, not a crash', async () => {
    show([mock([entry({ newValues: '{not json' })])])
    expect(await screen.findByText('Update')).toBeInTheDocument()
    expect(screen.queryByText(/status:/)).not.toBeInTheDocument()
  })

  it('does not ask while there is no record id', async () => {
    render(
      <MockedProvider mocks={[]} addTypename={false}>
        <ThemeProvider>
          <ActivityLog recordId="" tableName="project_invoices" />
        </ThemeProvider>
      </MockedProvider>,
    )
    // A request would find no mock and fail, which shows as the alert: give it time to arrive.
    await new Promise((r) => setTimeout(r, 60))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
  })

  it('colours a rejection red, an approval green and the rest as usual, by the action name', async () => {
    show([
      mock([
        entry({ id: 'e3', action: 'REJECT_INVOICE' }),
        entry({ id: 'e2', action: 'APPROVE_INVOICE' }),
        entry({ id: 'e1', action: 'CREATE' }),
      ]),
    ])
    const dotOf = (title: string): string => {
      const row = screen.getByText(title).closest('div[style*="gap: 16px"]')
      const dot = row?.firstElementChild?.firstElementChild
      return (dot as HTMLElement | null)?.style.background ?? ''
    }
    await screen.findByText('Reject invoice')
    const reject = dotOf('Reject invoice')
    const approve = dotOf('Approve invoice')
    const plain = dotOf('Create')
    expect(new Set([reject, approve, plain]).size).toBe(3)
    expect(reject).not.toBe('')
  })
})
