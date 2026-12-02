// The figures of the Bidding Stage tab (playbook #139): what a viewer's totals count, and what they must leave out.
import { describe, it, expect } from 'vitest'
import { formatBidBytes, summariseBidFiles, type BidFileLike } from '../bidFiles'

const f = (over: Partial<BidFileLike>): BidFileLike => ({
  bidType: 'technical',
  sizeBytes: 1024,
  createdAt: '2026-11-10T10:00:00Z',
  title: 'File',
  filename: 'file.pdf',
  ...over,
})
const ALL = ['technical', 'commercial', 'cost_analysis', 'clarifications']

describe('summariseBidFiles', () => {
  it('counts the files and adds their sizes', () => {
    const s = summariseBidFiles(
      [f({ sizeBytes: 1000 }), f({ bidType: 'commercial', sizeBytes: 2500 })],
      ALL,
    )
    expect(s.count).toBe(2)
    expect(s.sizeBytes).toBe(3500)
    expect(s.areas).toBe(4)
  })

  it('leaves out the areas the viewer may not open, in the count, the size, the last upload and the empty list', () => {
    const files = [
      f({ title: 'Method', sizeBytes: 100 }),
      f({
        bidType: 'commercial',
        title: 'Price',
        sizeBytes: 5000,
        createdAt: '2026-11-20T10:00:00Z',
      }),
      f({
        bidType: 'cost_analysis',
        title: 'Rates',
        sizeBytes: 7000,
        createdAt: '2026-11-21T10:00:00Z',
      }),
    ]
    const s = summariseBidFiles(files, ['technical', 'clarifications'])
    expect(s.count).toBe(1)
    expect(s.sizeBytes).toBe(100)
    expect(s.areas).toBe(2)
    expect(s.last?.name).toBe('Method')
    expect(s.emptyKinds).toEqual(['clarifications'])
  })

  it('names the newest file as the last upload, by its title and else by its file name', () => {
    const s = summariseBidFiles(
      [
        f({ title: 'Older', createdAt: '2026-11-01T10:00:00Z' }),
        f({ title: null, filename: 'newest.pdf', createdAt: '2026-11-12T10:00:00Z' }),
        f({ title: 'Middle', createdAt: '2026-11-05T10:00:00Z' }),
      ],
      ALL,
    )
    expect(s.last).toEqual({ createdAt: '2026-11-12T10:00:00Z', name: 'newest.pdf' })
  })

  it('has no last upload without a file', () => {
    expect(summariseBidFiles([], ALL).last).toBeNull()
  })

  it('lists the empty areas in the order given', () => {
    const s = summariseBidFiles([f({ bidType: 'cost_analysis' })], ALL)
    expect(s.emptyKinds).toEqual(['technical', 'commercial', 'clarifications'])
    expect(summariseBidFiles([], ALL).emptyKinds).toEqual(ALL)
  })

  it('has no empty area when every area has a file', () => {
    const files = ALL.map((k) => f({ bidType: k }))
    expect(summariseBidFiles(files, ALL).emptyKinds).toEqual([])
  })

  it('counts a file with no recorded size as 0 bytes, never as broken', () => {
    const s = summariseBidFiles(
      [f({ sizeBytes: null }), f({ sizeBytes: Number.NaN }), f({ sizeBytes: 300 })],
      ALL,
    )
    expect(s.sizeBytes).toBe(300)
    expect(s.count).toBe(3)
  })

  it('ignores a file of an area that does not exist', () => {
    expect(summariseBidFiles([f({ bidType: 'mystery' })], ALL).count).toBe(0)
  })

  it('keeps an unreadable date from winning the last upload', () => {
    const s = summariseBidFiles(
      [
        f({ title: 'Good', createdAt: '2026-11-01T10:00:00Z' }),
        f({ title: 'Bad', createdAt: 'nonsense' }),
      ],
      ALL,
    )
    expect(s.last?.name).toBe('Good')
  })
})

describe('formatBidBytes', () => {
  it('reads bytes, kilobytes and megabytes', () => {
    expect(formatBidBytes(0)).toBe('0 B')
    expect(formatBidBytes(1023)).toBe('1023 B')
    expect(formatBidBytes(1024)).toBe('1.0 KB')
    expect(formatBidBytes(1536)).toBe('1.5 KB')
    expect(formatBidBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatBidBytes(48.9 * 1024 * 1024)).toBe('48.9 MB')
  })
})
