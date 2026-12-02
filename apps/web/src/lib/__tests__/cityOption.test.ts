import { describe, it, expect } from 'vitest'
import { cityOptionLabel } from '../cityOption'

describe('cityOptionLabel', () => {
  it('shows the name alone when the branch is named after its city', () => {
    expect(cityOptionLabel({ name: 'Erbil', city: 'Erbil' })).toBe('Erbil')
    expect(cityOptionLabel({ name: ' Erbil ', city: 'erbil' })).toBe(' Erbil ')
  })

  it('shows both when the name and the city differ', () => {
    expect(cityOptionLabel({ name: 'Main office', city: 'Basra' })).toBe('Main office — Basra')
  })

  it('shows the name alone when the branch has no city', () => {
    expect(cityOptionLabel({ name: 'Main office' })).toBe('Main office')
    expect(cityOptionLabel({ name: 'Main office', city: null })).toBe('Main office')
    expect(cityOptionLabel({ name: 'Main office', city: '   ' })).toBe('Main office')
  })
})
