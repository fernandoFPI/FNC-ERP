import { describe, it, expect } from 'vitest'
import {
  formatRetentionPct,
  parseRetentionText,
  retentionTextFromFraction,
} from '../invoiceRetention'

describe('the retention box', () => {
  it('reads a percentage as a fraction, and an empty box as none', () => {
    expect(parseRetentionText('10')).toBe(0.1)
    expect(parseRetentionText(' 5 ')).toBe(0.05)
    expect(parseRetentionText('3.33')).toBe(0.0333)
    expect(parseRetentionText('100')).toBe(1)
    expect(parseRetentionText('0')).toBe(0)
    expect(parseRetentionText('')).toBe(0)
    expect(parseRetentionText('   ')).toBe(0)
  })

  it('refuses a figure that is out of range, has more than two decimals or is not a number', () => {
    for (const bad of ['-1', '100.01', '101', '3.333', '1e2x', 'ten', '10%', 'NaN'])
      expect(parseRetentionText(bad), bad).toBeNull()
  })

  it('does not drift on float noise (0.07 x 100 is 7.000000000000001)', () => {
    expect(parseRetentionText('7')).toBe(0.07)
    expect(parseRetentionText('0.29')).toBe(0.0029)
    expect(parseRetentionText('4.35')).toBe(0.0435)
    // 0.07 / 100 is 0.0007000000000000001: the fraction must be the exact one the server stores
    expect(parseRetentionText('0.07')).toBe(0.0007)
    expect(parseRetentionText('0.28')).toBe(0.0028)
  })

  it('shows a stored fraction as the person typed it', () => {
    expect(retentionTextFromFraction(0.1)).toBe('10')
    expect(retentionTextFromFraction(0.0333)).toBe('3.33')
    expect(retentionTextFromFraction(0)).toBe('0')
    expect(retentionTextFromFraction(null)).toBe('0')
    expect(retentionTextFromFraction(undefined)).toBe('0')
    expect(retentionTextFromFraction(0.07)).toBe('7')
  })

  it('prints a percentage without trailing zeros', () => {
    expect(formatRetentionPct(0.1)).toBe('10%')
    expect(formatRetentionPct(0.0333)).toBe('3.33%')
    expect(formatRetentionPct(0)).toBe('0%')
  })
})
