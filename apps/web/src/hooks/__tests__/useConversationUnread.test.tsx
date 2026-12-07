import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type * as ApolloClientModule from '@apollo/client'
import { useConversationSummary, useConversationUnread } from '../useConversationUnread'

const mockUseQuery = vi.fn<unknown[], unknown>()
vi.mock('@apollo/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ApolloClientModule>()
  return { ...actual, useQuery: (...args: unknown[]): unknown => mockUseQuery(...args) }
})

beforeEach(() => {
  mockUseQuery.mockReset()
})

describe('useConversationUnread', () => {
  it('gives the unread count the gateway answered', () => {
    mockUseQuery.mockReturnValue({ data: { documentConversationSummary: { unread: 4 } } })
    const { result } = renderHook(() => useConversationUnread('requisition', 'req-1'))
    expect(result.current).toBe(4)
  })

  it('is zero while loading, when the conversation is not open to the caller, and when the count is missing', () => {
    mockUseQuery.mockReturnValue({ data: undefined })
    expect(renderHook(() => useConversationUnread('requisition', 'req-1')).result.current).toBe(0)
    mockUseQuery.mockReturnValue({ data: { documentConversationSummary: null } })
    expect(renderHook(() => useConversationUnread('requisition', 'req-1')).result.current).toBe(0)
    mockUseQuery.mockReturnValue({ data: { documentConversationSummary: { unread: null } } })
    expect(renderHook(() => useConversationUnread('requisition', 'req-1')).result.current).toBe(0)
  })

  it('asks the summary for THIS document and again every minute', () => {
    mockUseQuery.mockReturnValue({ data: undefined })
    renderHook(() => useConversationUnread('purchase_order', 'po-7'))
    const [doc, options] = mockUseQuery.mock.calls[0] as [
      { definitions: { name?: { value?: string } }[] },
      Record<string, unknown>,
    ]
    expect(doc.definitions[0].name?.value).toBe('DocumentConversationSummary')
    expect(options).toMatchObject({
      variables: { docType: 'purchase_order', docId: 'po-7' },
      skip: false,
      pollInterval: 60_000,
    })
  })

  it('does not ask at all when there is no document id yet', () => {
    mockUseQuery.mockReturnValue({ data: undefined })
    renderHook(() => useConversationUnread('requisition', undefined))
    expect(mockUseQuery.mock.calls[0][1]).toMatchObject({ skip: true })
  })
})

describe('useConversationSummary', () => {
  const summaryOf = (s: Record<string, number | null>) => {
    mockUseQuery.mockReturnValue({ data: { documentConversationSummary: s } })
    return renderHook(() => useConversationSummary('requisition', 'req-1')).result.current
  }

  it('gives the three counts the gateway answered', () => {
    expect(summaryOf({ unread: 4, open_questions: 3, my_open_questions: 2 })).toMatchObject({
      unread: 4,
      openQuestions: 3,
      myOpenQuestions: 2,
    })
  })

  it('is all zero while loading, when the conversation is not open, and for missing counts', () => {
    const zero = { unread: 0, openQuestions: 0, myOpenQuestions: 0, attention: 0 }
    mockUseQuery.mockReturnValue({ data: undefined })
    expect(renderHook(() => useConversationSummary('requisition', 'req-1')).result.current).toEqual(
      zero,
    )
    mockUseQuery.mockReturnValue({ data: { documentConversationSummary: null } })
    expect(renderHook(() => useConversationSummary('requisition', 'req-1')).result.current).toEqual(
      zero,
    )
    expect(summaryOf({ unread: null, open_questions: null, my_open_questions: null })).toEqual(zero)
  })

  it('shows on the tab what needs the person: the larger of the unread messages and the questions waiting for them', () => {
    // a question put to them is also one of the unread messages until they read it, so the two are not added
    expect(summaryOf({ unread: 2, open_questions: 5, my_open_questions: 1 }).attention).toBe(2)
    // once read, a question stays on the tab until it is answered
    expect(summaryOf({ unread: 0, open_questions: 5, my_open_questions: 3 }).attention).toBe(3)
    // questions put to other people do not count for this person
    expect(summaryOf({ unread: 0, open_questions: 5, my_open_questions: 0 }).attention).toBe(0)
  })

  it('asks for THIS document and does not ask without an id', () => {
    mockUseQuery.mockReturnValue({ data: undefined })
    renderHook(() => useConversationSummary('purchase_order', 'po-3'))
    expect(mockUseQuery.mock.calls.at(-1)?.[1]).toMatchObject({
      variables: { docType: 'purchase_order', docId: 'po-3' },
      skip: false,
      pollInterval: 60_000,
    })
    renderHook(() => useConversationSummary('purchase_order', undefined))
    expect(mockUseQuery.mock.calls.at(-1)?.[1]).toMatchObject({ skip: true })
  })
})
