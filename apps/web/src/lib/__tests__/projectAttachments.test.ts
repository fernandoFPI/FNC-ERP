import { describe, it, expect } from 'vitest'
import {
  ATTACHMENTS_PAGE_SIZE,
  attachmentTotals,
  canRemoveFile,
  displayName,
  formatBytes,
  matchesFileSearch,
  pageOf,
  parseFileCategory,
  sortNewestFirst,
} from '../projectAttachments'
import type { ProjectFileItem } from '../projectFiles'

const f = (over: Partial<ProjectFileItem> = {}): ProjectFileItem => ({
  source: 'client_documents',
  tab: 'client_documents',
  fileId: 'f',
  filename: 'a.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 100,
  title: 'Tender drawing',
  detail: null,
  uploadedAt: '2026-11-01 10:00:00+00',
  attachmentId: null,
  ...over,
})

describe('parseFileCategory', () => {
  it('reads the category prefix of an upload and strips it from the name', () => {
    expect(parseFileCategory('[Technical] plan.pdf')).toEqual({ category: 'Technical', name: 'plan.pdf' })
  })
  it('an unknown prefix is part of the name; no prefix is General', () => {
    expect(parseFileCategory('[Other] x.pdf')).toEqual({ category: 'General', name: '[Other] x.pdf' })
    expect(parseFileCategory('x.pdf')).toEqual({ category: 'General', name: 'x.pdf' })
  })
})

describe('displayName', () => {
  it('drops the category prefix only for files uploaded through the Attachments tab', () => {
    expect(displayName(f({ source: 'attachments', title: '[HSE] a.pdf' }))).toBe('a.pdf')
    expect(displayName(f({ source: 'client_documents', title: '[HSE] a.pdf' }))).toBe('[HSE] a.pdf')
  })
})

describe('sortNewestFirst', () => {
  it('puts the newest first, undated last, and leaves the input alone', () => {
    const a = f({ fileId: 'a', uploadedAt: '2026-11-01 10:00:00+00' })
    const b = f({ fileId: 'b', uploadedAt: '2026-11-09 10:00:00+00' })
    const c = f({ fileId: 'c', uploadedAt: null })
    const input = [a, c, b]
    expect(sortNewestFirst(input).map((x) => x.fileId)).toEqual(['b', 'a', 'c'])
    expect(input.map((x) => x.fileId)).toEqual(['a', 'c', 'b'])
  })
  it('keeps the given order for the same date', () => {
    const x = f({ fileId: 'x' })
    const y = f({ fileId: 'y' })
    expect(sortNewestFirst([x, y]).map((r) => r.fileId)).toEqual(['x', 'y'])
  })
})

describe('matchesFileSearch', () => {
  it('needs every word, in any order, in the name, the file name or the detail', () => {
    const file = f({ title: 'Tender drawing', detail: 'CD-001 · Rev B', filename: 'WhatsApp Image.jpeg' })
    expect(matchesFileSearch(file, '')).toBe(true)
    expect(matchesFileSearch(file, 'drawing tender')).toBe(true)
    expect(matchesFileSearch(file, 'whatsapp')).toBe(true)
    expect(matchesFileSearch(file, 'cd-001')).toBe(true)
    expect(matchesFileSearch(file, 'tender boq')).toBe(false)
  })
  it('does not search the category prefix of an upload', () => {
    const file = f({ source: 'attachments', title: '[Technical] plan.pdf', filename: 'plan.pdf' })
    expect(matchesFileSearch(file, 'technical')).toBe(false)
    expect(matchesFileSearch(file, 'plan')).toBe(true)
  })
})

describe('attachmentTotals', () => {
  it('counts files, sources, uploaded here, from other tabs and adds the sizes it has', () => {
    const t = attachmentTotals([
      f({ source: 'attachments', tab: 'attachments', attachmentId: 'a1', sizeBytes: 10 }),
      f({ sizeBytes: 20 }),
      f({ tab: 'bidding', source: 'bid_technical', sizeBytes: 30 }),
    ])
    expect(t).toEqual({ files: 3, tabs: 3, own: 1, other: 2, totalBytes: 60, unknownSize: 0 })
  })
  it('leaves a file with no size out of the total and counts it, never guesses', () => {
    const t = attachmentTotals([f({ sizeBytes: 10 }), f({ sizeBytes: null })])
    expect(t.totalBytes).toBe(10)
    expect(t.unknownSize).toBe(1)
  })
  it('is all zeros for no files', () => {
    expect(attachmentTotals([])).toEqual({
      files: 0,
      tabs: 0,
      own: 0,
      other: 0,
      totalBytes: 0,
      unknownSize: 0,
    })
  })
})

describe('canRemoveFile', () => {
  it('needs the edit right and an attachment id (only files uploaded through the tab have one)', () => {
    expect(canRemoveFile(f({ attachmentId: 'x' }), true)).toBe(true)
    expect(canRemoveFile(f({ attachmentId: 'x' }), false)).toBe(false)
    expect(canRemoveFile(f({ attachmentId: null }), true)).toBe(false)
  })
})

describe('pageOf', () => {
  it('shows the first n and says how many more', () => {
    const list = Array.from({ length: 55 }, (_, i) => i)
    expect(ATTACHMENTS_PAGE_SIZE).toBe(50)
    expect(pageOf(list, 50).items).toHaveLength(50)
    expect(pageOf(list, 50).more).toBe(5)
    expect(pageOf(list, 100).more).toBe(0)
  })
})

describe('formatBytes', () => {
  it('uses B, KB and MB', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(1024 * 1024 * 3)).toBe('3.0 MB')
  })
})
