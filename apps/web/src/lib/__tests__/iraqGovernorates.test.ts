import { describe, it, expect } from 'vitest'
import { IRAQ_GOVERNORATES, canonicalGovernorate, locationOptions } from '../iraqGovernorates'

const labels = { none: '— None —', currentValue: (v: string) => `${v} (current value)` }

describe('the list', () => {
  it('has the 18 governorates and Halabja, each once', () => {
    expect(IRAQ_GOVERNORATES).toHaveLength(19)
    expect(new Set(IRAQ_GOVERNORATES.map((g) => g.en)).size).toBe(19)
    expect(new Set(IRAQ_GOVERNORATES.map((g) => g.ar)).size).toBe(19)
    expect(IRAQ_GOVERNORATES.map((g) => g.en)).toEqual(
      expect.arrayContaining([
        'Baghdad',
        'Basra',
        'Nineveh',
        'Erbil',
        'Sulaymaniyah',
        'Duhok',
        'Halabja',
        'Kirkuk',
        'Anbar',
        'Babil',
        'Karbala',
        'Najaf',
        'Diyala',
        'Dhi Qar',
        'Maysan',
        'Muthanna',
        'Qadisiyyah',
        'Salah ad-Din',
        'Wasit',
      ]),
    )
  })

  it('has an English name written in Latin letters and an Arabic one in Arabic letters', () => {
    for (const g of IRAQ_GOVERNORATES) {
      expect(g.en, g.en).toMatch(/^[A-Za-z][A-Za-z -]*$/)
      expect(g.ar, g.ar).toMatch(/^[؀-ۿ ]+$/)
    }
  })
})

describe('canonicalGovernorate', () => {
  it('gives the governorate for its own name in any capitals and spacing', () => {
    expect(canonicalGovernorate('Basra')).toBe('Basra')
    expect(canonicalGovernorate('basra')).toBe('Basra')
    expect(canonicalGovernorate('  BAGHDAD ')).toBe('Baghdad')
    expect(canonicalGovernorate('Dhi   Qar')).toBe('Dhi Qar')
    expect(canonicalGovernorate('salah ad-din')).toBe('Salah ad-Din')
  })

  it('knows the Arabic names', () => {
    expect(canonicalGovernorate('البصرة')).toBe('Basra')
    expect(canonicalGovernorate(' حلبجة ')).toBe('Halabja')
  })

  it('knows other spellings of a governorate that are already in the data', () => {
    expect(canonicalGovernorate('Basrah')).toBe('Basra')
    expect(canonicalGovernorate('Hawler')).toBe('Erbil')
    expect(canonicalGovernorate('Dohuk')).toBe('Duhok')
    expect(canonicalGovernorate('Ninawa')).toBe('Nineveh')
    expect(canonicalGovernorate('Sulaimaniyah')).toBe('Sulaymaniyah')
  })

  it('never guesses a site, a city, an incoterm or another country into a governorate', () => {
    for (const v of [
      'Hamrin',
      'Tawke',
      'Ankawa',
      'Sheikhan',
      'DDP Basra',
      'EXW',
      'Iraq, Kurdistan',
      'Jordan',
      'Halfaya Oilfield, Iraq',
      'Mosul',
      'NA',
      'Basra Oil Field',
    ]) {
      expect(canonicalGovernorate(v), v).toBeNull()
    }
  })

  it('says nothing for an empty value', () => {
    expect(canonicalGovernorate('')).toBeNull()
    expect(canonicalGovernorate('   ')).toBeNull()
    expect(canonicalGovernorate(null)).toBeNull()
    expect(canonicalGovernorate(undefined)).toBeNull()
  })
})

describe('locationOptions', () => {
  it('is none first, then the 19 governorates, when nothing is stored', () => {
    const o = locationOptions('', 'en', labels)
    expect(o).toHaveLength(20)
    expect(o[0]).toEqual({ value: '', label: '— None —' })
    expect(o[1]).toEqual({ value: 'Baghdad', label: 'Baghdad' })
    expect(o.at(-1)).toEqual({ value: 'Wasit', label: 'Wasit' })
  })

  it('stores the English name whatever language the label is in', () => {
    const o = locationOptions('', 'ar', labels)
    expect(o.find((x) => x.value === 'Basra')).toEqual({ value: 'Basra', label: 'البصرة' })
    expect(o.find((x) => x.value === 'Halabja')?.label).toBe('حلبجة')
    expect(locationOptions('', 'ar-IQ', labels).find((x) => x.value === 'Erbil')?.label).toBe(
      'أربيل',
    )
    expect(locationOptions('', 'en-GB', labels).find((x) => x.value === 'Erbil')?.label).toBe(
      'Erbil',
    )
  })

  it('keeps an old free-text location as its own option, with the exact stored value', () => {
    const o = locationOptions('Hamrin', 'en', labels)
    expect(o).toHaveLength(21)
    expect(o[1]).toEqual({ value: 'Hamrin', label: 'Hamrin (current value)' })
  })

  it('does not repeat a governorate as a current value, whatever its spelling', () => {
    for (const v of ['Basra', 'basra', 'Basrah', 'البصرة']) {
      expect(locationOptions(v, 'en', labels), v).toHaveLength(20)
    }
  })

  it('does not add a current value for blank text', () => {
    expect(locationOptions('   ', 'en', labels)).toHaveLength(20)
  })
})
