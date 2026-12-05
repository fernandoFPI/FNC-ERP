// The Notes card (migration 348, playbook #157): the notes approvers left, shown with the document for good. It only draws them: there
// is no way to edit or remove a note, here or on the server.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, within, act } from '@testing-library/react'
import { ThemeProvider } from '../../../theme/ThemeContext'
import i18n from '../../../i18n'
import { ApprovalNotesCard, type ApprovalNote } from '../ApprovalNotesCard'

const notes: ApprovalNote[] = [
  {
    id: 'n1',
    step: 'organizer_check',
    note: 'Prices checked against the quote',
    created_at: '2026-12-03T13:37:23.011172+00:00',
    author_name: 'Sara Ali',
  },
  {
    id: 'n2',
    step: 'approve',
    note: 'Approved within budget.\nReceipt to follow.',
    created_at: '2026-12-04 23:00:08+00',
    author_name: 'Omar Hassan',
  },
]

const renderCard = (n: readonly ApprovalNote[] | null | undefined) =>
  render(
    <ThemeProvider>
      <ApprovalNotesCard notes={n} />
    </ThemeProvider>,
  )

afterEach(async () => {
  if (i18n.language !== 'en')
    await act(async () => {
      await i18n.changeLanguage('en')
    })
})

describe('ApprovalNotesCard', () => {
  it('draws nothing when there are no notes', () => {
    for (const empty of [undefined, null, []]) {
      const { container, unmount } = renderCard(empty)
      expect(container).toBeEmptyDOMElement()
      unmount()
    }
  })

  it('lists the notes in the order it is given (oldest first), each with who, which approval and when', () => {
    renderCard(notes)
    expect(screen.getByRole('region', { name: 'Approval notes' })).toBeInTheDocument()
    const items = screen.getAllByTestId('approval-note')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText('Sara Ali')).toBeInTheDocument()
    expect(within(items[0]).getByText('Organizer check')).toBeInTheDocument()
    expect(within(items[0]).getByText('Prices checked against the quote')).toBeInTheDocument()
    expect(within(items[1]).getByText('Omar Hassan')).toBeInTheDocument()
    expect(within(items[1]).getByText('Approved')).toBeInTheDocument()
  })

  it('shows the time in Baghdad time, 12 hours (the server sends UTC)', () => {
    renderCard(notes)
    // 13:37 UTC is 4:37 PM in Baghdad; 23:00 UTC is 2:00 AM the next day
    expect(screen.getByText('2026-12-03 4:37 PM')).toBeInTheDocument()
    expect(screen.getByText('2026-12-05 2:00 AM')).toBeInTheDocument()
    const times = document.querySelectorAll('time')
    expect(times[0].getAttribute('datetime')).toBe('2026-12-03T13:37:23.011Z')
  })

  it('keeps the line breaks of a note and breaks a long word instead of overflowing', () => {
    renderCard(notes)
    const text = screen.getByText(/Approved within budget/)
    expect(text.style.whiteSpace).toBe('pre-wrap')
    expect(text.style.overflowWrap).toBe('anywhere')
    expect(text.textContent).toBe('Approved within budget.\nReceipt to follow.')
  })

  it('has no button, input or link: a note cannot be edited or removed from here', () => {
    renderCard(notes)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('names the author as "Someone" when the account is gone or has no name', () => {
    renderCard([
      {
        id: 'n3',
        step: 'approve',
        note: 'ok',
        created_at: '2026-12-03T10:00:00Z',
        author_name: null,
      },
    ])
    expect(screen.getByText('Someone')).toBeInTheDocument()
    renderCard([
      {
        id: 'n4',
        step: 'approve',
        note: 'ok',
        created_at: '2026-12-03T10:00:00Z',
        author_name: '   ',
      },
    ])
    expect(screen.getAllByText('Someone')).toHaveLength(2)
  })

  it('says a step it has no sentence for in plain words, never as a raw key', () => {
    renderCard([
      {
        id: 'n5',
        step: 'future_step',
        note: 'ok',
        created_at: '2026-12-03T10:00:00Z',
        author_name: 'A',
      },
    ])
    expect(screen.getByTestId('approval-note-step').textContent).toBe('Future step')
    expect(document.body.textContent).not.toMatch(/approvalNotes\./)
  })

  it('reads in Arabic, with the step and the title translated and the note as written', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    renderCard(notes)
    expect(screen.getByRole('region', { name: 'ملاحظات الاعتماد' })).toBeInTheDocument()
    const items = screen.getAllByTestId('approval-note')
    expect(within(items[0]).getByText('مراجعة المنظِّم')).toBeInTheDocument()
    expect(within(items[1]).getByText('تم الاعتماد')).toBeInTheDocument()
    expect(within(items[0]).getByText('Prices checked against the quote')).toBeInTheDocument()
    // the time shows the Arabic AM / PM markers
    expect(document.body.textContent).toMatch(/[صم]/)
  })
})
