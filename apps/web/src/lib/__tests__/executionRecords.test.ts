// The search over the Execution tab's record lists (playbook #134).
import { describe, it, expect } from 'vitest'
import { matchesQuery } from '../executionRecords'

describe('matchesQuery', () => {
  it('matches everything when the box is empty or only spaces', () => {
    expect(matchesQuery('', 'RFI-006', 'Slab thickness')).toBe(true)
    expect(matchesQuery('   ', 'RFI-006')).toBe(true)
  })

  it('finds the number or the title, ignoring case', () => {
    expect(matchesQuery('rfi-006', 'RFI-006', 'Slab thickness')).toBe(true)
    expect(matchesQuery('SLAB', 'RFI-006', 'Slab thickness')).toBe(true)
  })

  it('needs every word, in any order', () => {
    expect(matchesQuery('thickness slab', '006', 'Slab thickness at grid C-D')).toBe(true)
    expect(matchesQuery('slab paint', '006', 'Slab thickness at grid C-D')).toBe(false)
  })

  it('finds a part of a word', () => {
    expect(matchesQuery('thick', '006', 'Slab thickness')).toBe(true)
  })

  it('ignores accents on Latin letters', () => {
    expect(matchesQuery('cafe', '1', 'Café wall')).toBe(true)
  })

  it('treats a missing field as nothing, not as the word "null"', () => {
    expect(matchesQuery('null', '006', null, undefined)).toBe(false)
    expect(matchesQuery('006', null, '006')).toBe(true)
  })

  it('finds Arabic text as typed', () => {
    expect(matchesQuery('الخرسانة', '7', 'فحص الخرسانة')).toBe(true)
    expect(matchesQuery('الحديد', '7', 'فحص الخرسانة')).toBe(false)
  })
})
