import { describe, it, expect } from 'vitest'
import {
  archiveTarget,
  clientDocCategoryCounts,
  clientDocDate,
  clientDocTone,
  fileTileLabel,
  filterClientDocs,
  summariseClientDocs,
  type ClientDocLike,
} from '../clientDocuments'

const d = (over: Partial<ClientDocLike>): ClientDocLike => ({
  category: 'rfq_tender',
  status: 'active',
  title: 'Doc',
  documentNumber: null,
  receivedFrom: null,
  transmissionDate: null,
  createdAt: '2026-09-01T08:00:00Z',
  revisions: [],
  ...over,
})

describe('clientDocDate', () => {
  it('is the transmission date, else the day it was uploaded', () => {
    expect(
      clientDocDate({ transmissionDate: '2026-10-02', createdAt: '2026-09-01T08:00:00Z' }),
    ).toBe('2026-10-02')
    expect(clientDocDate({ transmissionDate: null, createdAt: '2026-09-01T08:00:00Z' })).toBe(
      '2026-09-01',
    )
  })
})

describe('summariseClientDocs', () => {
  it('counts active, archived and documents with older revisions, and finds the newest', () => {
    const s = summariseClientDocs([
      d({ title: 'A', transmissionDate: '2026-09-14', revisions: [{}] }),
      d({ title: 'B', transmissionDate: '2026-10-18', status: 'archived' }),
      d({ title: 'C', createdAt: '2026-08-01T00:00:00Z', status: 'superseded' }),
    ])
    expect(s).toEqual({
      total: 3,
      active: 1,
      withRevisions: 1,
      archived: 1,
      lastDate: '2026-10-18',
      lastTitle: 'B',
    })
  })

  it('has no last document when there are none', () => {
    expect(summariseClientDocs([])).toEqual({
      total: 0,
      active: 0,
      withRevisions: 0,
      archived: 0,
      lastDate: null,
      lastTitle: null,
    })
  })

  it('the newest is found even when it is not the first or last in the list', () => {
    const s = summariseClientDocs([
      d({ title: 'old', transmissionDate: '2026-01-01' }),
      d({ title: 'new', transmissionDate: '2026-12-01' }),
      d({ title: 'mid', transmissionDate: '2026-06-01' }),
    ])
    expect(s.lastTitle).toBe('new')
  })
})

describe('category counts and filter', () => {
  const docs = [
    d({ title: 'Tender', category: 'rfq_tender', documentNumber: 'CD-0001', receivedFrom: 'MoH' }),
    d({
      title: 'Plans',
      category: 'drawings',
      documentNumber: 'CD-0002',
      receivedFrom: 'Consultant',
    }),
    d({ title: 'Plans 2', category: 'drawings' }),
  ]

  it('counts per category and for all', () => {
    expect(clientDocCategoryCounts(docs)).toEqual({ all: 3, rfq_tender: 1, drawings: 2 })
  })

  it('filters by category', () => {
    expect(filterClientDocs(docs, 'drawings', '').map((x) => x.title)).toEqual(['Plans', 'Plans 2'])
    expect(filterClientDocs(docs, 'all', '')).toHaveLength(3)
  })

  it('the search matches the title, the number and the sender, ignoring case and spaces around it', () => {
    expect(filterClientDocs(docs, 'all', ' tender ').map((x) => x.title)).toEqual(['Tender'])
    expect(filterClientDocs(docs, 'all', 'cd-0002').map((x) => x.title)).toEqual(['Plans'])
    expect(filterClientDocs(docs, 'all', 'consult').map((x) => x.title)).toEqual(['Plans'])
  })

  it('the category and the search work together', () => {
    expect(filterClientDocs(docs, 'rfq_tender', 'plans')).toEqual([])
  })
})

describe('status and archive rules', () => {
  it('colours: active green, superseded amber, anything else neutral', () => {
    expect(clientDocTone('active')).toBe('success')
    expect(clientDocTone('superseded')).toBe('warning')
    expect(clientDocTone('archived')).toBe('neutral')
    expect(clientDocTone('something_new')).toBe('neutral')
  })

  it('Archive moves to archived, Restore to active', () => {
    expect(archiveTarget('active')).toBe('archived')
    expect(archiveTarget('superseded')).toBe('archived')
    expect(archiveTarget('archived')).toBe('active')
  })

  it('the file tile shows up to four letters of the extension, or FILE', () => {
    expect(fileTileLabel('plan.pdf')).toBe('PDF')
    expect(fileTileLabel('model.dwgfile')).toBe('DWGF')
    expect(fileTileLabel('README')).toBe('FILE')
    expect(fileTileLabel(null)).toBe('FILE')
  })
})
