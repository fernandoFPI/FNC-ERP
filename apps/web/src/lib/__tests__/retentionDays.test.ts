import { describe, it, expect } from 'vitest'
import { MAX_RETENTION_DUE_DAYS, parseRetentionDaysText, retentionDaysText } from '../retentionDays'

describe('the retention due days box', () => {
  it('an empty box is no due date', () => {
    expect(parseRetentionDaysText('')).toBeNull()
    expect(parseRetentionDaysText('   ')).toBeNull()
  })

  it('reads a whole number from 0 to 3650', () => {
    expect(parseRetentionDaysText('0')).toBe(0)
    expect(parseRetentionDaysText('365')).toBe(365)
    expect(parseRetentionDaysText(' 90 ')).toBe(90)
    expect(parseRetentionDaysText('3650')).toBe(MAX_RETENTION_DUE_DAYS)
  })

  it('refuses what the server would refuse', () => {
    for (const bad of ['-1', '3651', '1.5', '1e2', 'ten', '10 days', '+5'])
      expect(parseRetentionDaysText(bad), bad).toBeUndefined()
  })

  it('shows stored days as the person typed them, and none as an empty box', () => {
    expect(retentionDaysText(365)).toBe('365')
    expect(retentionDaysText(0)).toBe('0')
    expect(retentionDaysText(null)).toBe('')
    expect(retentionDaysText(undefined)).toBe('')
  })
})
