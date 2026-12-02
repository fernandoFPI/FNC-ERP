// The two shared pieces of "Assign to department" (migration 339, playbook #143): the picker dialog and the notice that says who has
// the document. The pages that use them (requisition, expense claim, the assignee's own page) are tested with them; these pin what
// belongs to the pieces themselves.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import type * as ApolloClientModule from '@apollo/client'
import { AssignToDepartmentModal } from '../AssignToDepartmentModal'
import { DepartmentReviewNotice, type DepartmentReviewView } from '../DepartmentReviewNotice'

const q = vi.hoisted(() => ({
  result: { data: undefined as unknown, loading: false },
  calls: 0,
}))
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return {
    ...actual,
    useQuery: () => {
      q.calls += 1
      return q.result
    },
  }
})

const EMPLOYEES = [
  {
    id: 'e1',
    first_name: 'Sara',
    last_name: 'Ali',
    job_title: 'Store clerk',
    department_name: 'Stores',
    user_id: 'u1',
  },
  {
    id: 'e2',
    first_name: 'Omar',
    last_name: 'Hassan',
    job_title: 'Engineer',
    department_name: 'Projects',
    user_id: 'u2',
  },
  {
    id: 'e3',
    first_name: 'Nora',
    last_name: 'Nologin',
    job_title: 'Clerk',
    department_name: 'Stores',
    user_id: null,
  },
  {
    id: 'e4',
    first_name: 'Hana',
    last_name: 'Kareem',
    job_title: null,
    department_name: null,
    user_id: 'u4',
  },
]

function modal(props: Partial<React.ComponentProps<typeof AssignToDepartmentModal>> = {}) {
  const onAssign = vi.fn()
  const onClose = vi.fn()
  const utils = render(
    <ThemeProvider>
      <AssignToDepartmentModal open onAssign={onAssign} onClose={onClose} {...props} />
    </ThemeProvider>,
  )
  return { ...utils, onAssign, onClose }
}
const trigger = () => screen.getByRole('button', { name: /search by name/i })
const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent)

beforeEach(() => {
  q.result = { data: { employees: EMPLOYEES }, loading: false }
  q.calls = 0
})
afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('the picker', () => {
  it('draws nothing and asks for nothing while closed', () => {
    render(
      <ThemeProvider>
        <AssignToDepartmentModal open={false} onAssign={vi.fn()} onClose={vi.fn()} />
      </ThemeProvider>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(q.calls).toBe(0)
  })

  it('is titled with the document number when it has one, and plainly when it does not', () => {
    const { unmount } = modal({ documentNumber: 'REQ-2026-0042' })
    expect(
      screen.getByRole('dialog', { name: 'Assign REQ-2026-0042 to department' }),
    ).toBeInTheDocument()
    unmount()
    modal()
    expect(screen.getByRole('dialog', { name: 'Assign to department' })).toBeInTheDocument()
  })

  it('offers every employee with a login, and not one without', () => {
    modal()
    fireEvent.click(trigger())
    const names = optionNames().join(' | ')
    for (const n of ['Sara Ali', 'Omar Hassan', 'Hana Kareem']) expect(names).toContain(n)
    expect(names).not.toContain('Nora Nologin')
  })

  it('leaves out the person who already has it (a reassignment), and no one else', () => {
    modal({ currentEmployeeId: 'e1' })
    fireEvent.click(trigger())
    const names = optionNames().join(' | ')
    expect(names).not.toContain('Sara Ali')
    expect(names).toContain('Omar Hassan')
    expect(names).toContain('Hana Kareem')
  })

  it('searches by job title and department as well as by name', () => {
    modal()
    fireEvent.click(trigger())
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'projects' } })
    expect(optionNames().join(' | ')).toContain('Omar Hassan')
    expect(optionNames().join(' | ')).not.toContain('Sara Ali')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'store clerk' } })
    expect(optionNames().join(' | ')).toContain('Sara Ali')
    expect(optionNames().join(' | ')).not.toContain('Omar Hassan')
  })

  it('hands back the id and the full name of the person chosen', () => {
    const { onAssign } = modal()
    fireEvent.click(trigger())
    fireEvent.mouseDown(screen.getByText('Omar Hassan'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign' }))
    expect(onAssign).toHaveBeenCalledTimes(1)
    expect(onAssign).toHaveBeenCalledWith({ id: 'e2', name: 'Omar Hassan' })
  })

  it('cannot assign until somebody is chosen', () => {
    const { onAssign } = modal()
    const assign = within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign' })
    expect(assign).toBeDisabled()
    fireEvent.click(assign)
    expect(onAssign).not.toHaveBeenCalled()
  })

  it('Cancel closes it', () => {
    const { onClose, onAssign } = modal()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onAssign).not.toHaveBeenCalled()
  })

  it('while the assignment is being sent it cannot be sent again or closed', () => {
    const { onClose } = modal({ busy: true })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    // Esc asks the modal to close; it must not while busy
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says when nobody can be chosen', () => {
    q.result = { data: { employees: [EMPLOYEES[2]] }, loading: false }
    modal()
    expect(screen.getByText('No employee with a login was found')).toBeInTheDocument()
  })

  it('says it is loading the first time, and not that nobody was found', () => {
    q.result = { data: undefined, loading: true }
    modal()
    expect(screen.getByRole('button', { name: 'Loading employees…' })).toBeInTheDocument()
    expect(screen.queryByText('No employee with a login was found')).toBeNull()
  })

  it('reads in Arabic with no raw key', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    modal({ documentNumber: 'REQ-2026-0042' })
    expect(document.body.textContent).not.toMatch(/deptReview\./)
    expect(
      screen.getByRole('dialog', { name: 'إحالة REQ-2026-0042 إلى القسم' }),
    ).toBeInTheDocument()
  })
})

describe('the notice', () => {
  const PENDING: DepartmentReviewView = {
    employee_id: 'e1',
    employee_name: 'Sara Ali',
    status: 'pending',
    assigned_by_name: 'Adam Admin',
    assigned_at: '2026-03-05T08:00:00.000Z',
    decided_at: null,
    note: null,
  }
  const APPROVED: DepartmentReviewView = {
    ...PENDING,
    status: 'approved',
    decided_at: '2026-03-06T09:00:00.000Z',
    note: 'Receipts match',
  }
  function notice(
    review: DepartmentReviewView | null | undefined,
    over: Partial<React.ComponentProps<typeof DepartmentReviewNotice>> = {},
  ) {
    const onWithdraw = vi.fn()
    const onReassign = vi.fn()
    const utils = render(
      <ThemeProvider>
        <DepartmentReviewNotice
          review={review}
          canAssign={false}
          canDecide={false}
          onWithdraw={onWithdraw}
          onReassign={onReassign}
          {...over}
        />
      </ThemeProvider>,
    )
    return { ...utils, onWithdraw, onReassign }
  }

  it.each([null, undefined])('draws nothing when there is no review (%s)', (review) => {
    const { container } = notice(review)
    expect(container).toBeEmptyDOMElement()
  })

  it('tells an approver who has it, who assigned it, and that the final approval waits', () => {
    notice(PENDING)
    const n = screen.getByRole('status')
    expect(n).toHaveTextContent('Department review')
    expect(n).toHaveTextContent(
      'Assigned to Sara Ali by Adam Admin. The final approval waits for their review.',
    )
  })

  it('tells the assignee who asked them, in their own words', () => {
    notice(PENDING, { canDecide: true })
    const n = screen.getByRole('status')
    expect(n).toHaveTextContent('Adam Admin asked you to review this before the final approval.')
    expect(n).not.toHaveTextContent('Assigned to Sara Ali')
  })

  it('tells what happened once the employee approved, with the day and their note', () => {
    notice(APPROVED)
    const n = screen.getByRole('status')
    expect(n).toHaveTextContent('Sara Ali approved this on')
    expect(n).toHaveTextContent(new Date('2026-03-06T09:00:00.000Z').toLocaleDateString())
    expect(n).toHaveTextContent('It is back with the approvers for the final approval.')
    expect(n).toHaveTextContent('Their note: Receipts match')
  })

  it('does not print a note while the review is still pending (a leftover is not their answer)', () => {
    notice({ ...PENDING, note: 'left over from an earlier round' })
    expect(screen.getByRole('status')).not.toHaveTextContent('Their note')
    expect(screen.getByRole('status')).not.toHaveTextContent('left over from an earlier round')
  })

  it('leaves out the note line when they left none', () => {
    notice({ ...APPROVED, note: null })
    expect(screen.getByRole('status')).not.toHaveTextContent('Their note')
  })

  it('Reassign and Withdraw are for the approvers, only while pending, and call their handlers', () => {
    const { onWithdraw, onReassign } = notice(PENDING, { canAssign: true })
    fireEvent.click(screen.getByRole('button', { name: 'Reassign' }))
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }))
    expect(onReassign).toHaveBeenCalledTimes(1)
    expect(onWithdraw).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a viewer who may not assign', PENDING, { canAssign: false }],
    ['the assignee', PENDING, { canAssign: false, canDecide: true }],
    ['an approver once the employee approved', APPROVED, { canAssign: true }],
  ])('has no buttons for %s', (_label, review, over) => {
    notice(review, over)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('looks different while it waits and once it is done', () => {
    const { unmount } = notice(PENDING)
    const waiting = getComputedStyle(screen.getByRole('status')).borderColor
    unmount()
    notice(APPROVED)
    const done = getComputedStyle(screen.getByRole('status')).borderColor
    expect(waiting).not.toBe('')
    expect(done).not.toBe('')
    expect(waiting).not.toBe(done)
  })

  it('reads in Arabic with no raw key', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    notice(PENDING, { canAssign: true })
    expect(document.body.textContent).not.toMatch(/deptReview\./)
    expect(screen.getByRole('status')).toHaveTextContent('مراجعة القسم')
    expect(screen.getByRole('button', { name: 'سحب الإحالة' })).toBeInTheDocument()
  })
})
