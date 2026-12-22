// The rules of the Handover tab (playbook, shared project-tab frame): the four header figures, the next step of a certificate and of a
// punch item, the tone of every status and the punch list filter.
import { describe, it, expect } from 'vitest'
import {
  canRejectCertificate,
  canVerifyItem,
  certificateNextStep,
  certificateStatusTone,
  checklistProgress,
  checklistStatusTone,
  filterPunchItems,
  isDlpActive,
  openPunchCount,
  punchCategoryCounts,
  punchCategoryTone,
  punchNextStep,
  punchStatusTone,
  summariseHandover,
} from '../projectHandover'

const cert = (
  status: string,
  defectLiabilityEnd: string | null,
  items: string[] = [],
): Parameters<typeof summariseHandover>[0][number] => ({
  status,
  defectLiabilityEnd,
  items: items.map((s) => ({ status: s })),
})

describe('summariseHandover', () => {
  const certs = [
    cert('accepted', '2027-01-01', ['completed', 'completed']),
    cert('accepted', '2026-01-01', ['completed']),
    cert('accepted', null, []),
    cert('issued', '2027-05-01', ['pending', 'in_progress']),
    cert('pending_acceptance', null, ['pending', 'waived']),
    cert('draft', null, ['pending']),
    cert('rejected', null, ['in_progress']),
  ]
  const s = summariseHandover(certs, '2026-06-15')

  it('counts every certificate and the accepted ones', () => {
    expect(s.total).toBe(7)
    expect(s.accepted).toBe(3)
  })
  it('counts issued and pending-acceptance certificates as waiting for the client', () => {
    expect(s.pending).toBe(2)
  })
  it('counts only ACCEPTED certificates whose defect liability has not ended', () => {
    // 2027-01-01 runs; 2026-01-01 ended; no end date; and the issued one with a late end date is not accepted
    expect(s.dlpActive).toBe(1)
  })
  it('counts a defect liability ending today as still active', () => {
    expect(summariseHandover([cert('accepted', '2026-06-15')], '2026-06-15').dlpActive).toBe(1)
    expect(summariseHandover([cert('accepted', '2026-06-14')], '2026-06-15').dlpActive).toBe(0)
  })
  it('counts open checklist items (pending or in progress) across all certificates', () => {
    // pending, in_progress, pending, pending, in_progress = 5; completed and waived are not open
    expect(s.openItems).toBe(5)
  })
  it('is all zero for a project with no certificates', () => {
    expect(summariseHandover([], '2026-06-15')).toEqual({
      total: 0,
      accepted: 0,
      pending: 0,
      dlpActive: 0,
      openItems: 0,
    })
  })
})

describe('certificate steps', () => {
  it('issues a draft, accepts an issued or pending one and has no step for the rest', () => {
    expect(certificateNextStep('draft')).toBe('issue')
    expect(certificateNextStep('issued')).toBe('accept')
    expect(certificateNextStep('pending_acceptance')).toBe('accept')
    expect(certificateNextStep('accepted')).toBeNull()
    expect(certificateNextStep('rejected')).toBeNull()
  })
  it('lets the client reject only while the client has it', () => {
    expect(canRejectCertificate('issued')).toBe(true)
    expect(canRejectCertificate('pending_acceptance')).toBe(true)
    expect(canRejectCertificate('draft')).toBe(false)
    expect(canRejectCertificate('accepted')).toBe(false)
    expect(canRejectCertificate('rejected')).toBe(false)
  })
  it('keeps the defect liability badge to accepted certificates', () => {
    expect(isDlpActive({ status: 'accepted', defectLiabilityEnd: '2027-01-01' }, '2026-06-15')).toBe(true)
    expect(isDlpActive({ status: 'issued', defectLiabilityEnd: '2027-01-01' }, '2026-06-15')).toBe(false)
  })
  it('colours each status', () => {
    expect(certificateStatusTone('draft')).toBe('neutral')
    expect(certificateStatusTone('issued')).toBe('accent')
    expect(certificateStatusTone('pending_acceptance')).toBe('warning')
    expect(certificateStatusTone('accepted')).toBe('success')
    expect(certificateStatusTone('rejected')).toBe('danger')
    expect(certificateStatusTone('something_new')).toBe('neutral')
  })
})

describe('checklist', () => {
  it('colours each item status and verifies until completed or waived', () => {
    expect(checklistStatusTone('pending')).toBe('neutral')
    expect(checklistStatusTone('in_progress')).toBe('warning')
    expect(checklistStatusTone('completed')).toBe('success')
    expect(checklistStatusTone('waived')).toBe('accent')
    expect(canVerifyItem('pending')).toBe(true)
    expect(canVerifyItem('in_progress')).toBe(true)
    expect(canVerifyItem('completed')).toBe(false)
    expect(canVerifyItem('waived')).toBe(false)
  })
  it('works out progress, with 0 for an empty checklist', () => {
    expect(checklistProgress(1, 4)).toBe(25)
    expect(checklistProgress(2, 3)).toBe(67)
    expect(checklistProgress(0, 0)).toBe(0)
  })
})

describe('punch list', () => {
  const items = [
    { category: 'A', status: 'open', punchNo: 'P-001', title: 'Fire door closer', area: 'Block A', isOverdue: true },
    { category: 'B', status: 'in_progress', punchNo: 'P-002', title: 'Paint touch-up', area: 'Corridor', isOverdue: false },
    { category: 'B', status: 'closed', punchNo: 'P-003', title: 'Ceiling tile', area: null, isOverdue: false },
    { category: 'C', status: 'supervisor_signed', punchNo: 'P-004', title: 'Balance HVAC', area: 'Roof', isOverdue: false },
  ]

  it('counts the open items as everything not closed', () => {
    expect(openPunchCount(items)).toBe(3)
  })
  it('counts per category and in all', () => {
    expect(punchCategoryCounts(items)).toEqual({ all: 4, A: 1, B: 2, C: 1 })
    expect(punchCategoryCounts([])).toEqual({ all: 0, A: 0, B: 0, C: 0 })
  })
  it('signs off the supervisor first, then the PM, then nothing', () => {
    expect(punchNextStep('open')).toBe('supervisor')
    expect(punchNextStep('in_progress')).toBe('supervisor')
    expect(punchNextStep('supervisor_signed')).toBe('pm')
    expect(punchNextStep('closed')).toBeNull()
  })
  it('colours the categories and statuses', () => {
    expect(punchCategoryTone('A')).toBe('danger')
    expect(punchCategoryTone('B')).toBe('warning')
    expect(punchCategoryTone('C')).toBe('accent')
    expect(punchStatusTone('open')).toBe('danger')
    expect(punchStatusTone('in_progress')).toBe('warning')
    expect(punchStatusTone('supervisor_signed')).toBe('accent')
    expect(punchStatusTone('closed')).toBe('success')
  })

  it('filters by category, ticked statuses and a search over number, title and area', () => {
    const f = (o: Partial<Parameters<typeof filterPunchItems>[1]>) =>
      filterPunchItems(items, { category: 'all', statuses: [], query: '', ...o }).map((i) => i.punchNo)
    expect(f({})).toEqual(['P-001', 'P-002', 'P-003', 'P-004'])
    expect(f({ category: 'B' })).toEqual(['P-002', 'P-003'])
    expect(f({ statuses: ['open', 'closed'] })).toEqual(['P-001', 'P-003'])
    expect(f({ category: 'B', statuses: ['closed'] })).toEqual(['P-003'])
    expect(f({ query: 'p-004' })).toEqual(['P-004'])
    expect(f({ query: 'paint touch' })).toEqual(['P-002'])
    expect(f({ query: 'roof' })).toEqual(['P-004'])
    expect(f({ query: 'nothing like this' })).toEqual([])
  })
})
