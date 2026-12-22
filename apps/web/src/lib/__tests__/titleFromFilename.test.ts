import { describe, it, expect } from 'vitest'
import { titleFromFilename } from '../titleFromFilename'

describe('titleFromFilename', () => {
  it('drops the extension', () => {
    expect(titleFromFilename('Site plan.pdf')).toBe('Site plan')
    expect(titleFromFilename('RFQ Package — Civil Works.docx')).toBe('RFQ Package — Civil Works')
  })

  it('drops only the last extension', () => {
    expect(titleFromFilename('BOQ.v2.final.xlsx')).toBe('BOQ.v2.final')
    expect(titleFromFilename('archive.tar.gz')).toBe('archive.tar')
  })

  it('keeps a name that has no extension', () => {
    expect(titleFromFilename('README')).toBe('README')
    expect(titleFromFilename('Drawing 12')).toBe('Drawing 12')
  })

  it('never returns an empty title: a name that is only an extension is kept whole', () => {
    expect(titleFromFilename('.gitignore')).toBe('.gitignore')
    expect(titleFromFilename('.pdf')).toBe('.pdf')
  })

  it('trims, and does not treat a dot inside a folder part as an extension', () => {
    expect(titleFromFilename('  Site plan.pdf  ')).toBe('Site plan')
    expect(titleFromFilename('C:\\files.v1\\notes')).toBe('C:\\files.v1\\notes')
    expect(titleFromFilename('a.b/c')).toBe('a.b/c')
  })

  it('reads an Arabic file name', () => {
    expect(titleFromFilename('مخطط الموقع.pdf')).toBe('مخطط الموقع')
  })

  it('returns an empty title for an empty name', () => {
    expect(titleFromFilename('')).toBe('')
    expect(titleFromFilename('   ')).toBe('')
  })
})
