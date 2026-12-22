// The governorates of Iraq, for the Project Location dropdown of the New RFQ / Edit Project form (playbook #188).
//
// The column (`projects.project_location`) stays free text, and the invoice header reads it as the default
// "Deliver To", so the ENGLISH name is what is stored; the Arabic name is only for display in the Arabic UI.
// 19 entries: the 18 governorates plus Halabja, which Iraq's Kurdistan Region counts as a governorate of its own.

export interface Governorate {
  en: string
  ar: string
}

export const IRAQ_GOVERNORATES: readonly Governorate[] = [
  { en: 'Baghdad', ar: 'بغداد' },
  { en: 'Basra', ar: 'البصرة' },
  { en: 'Nineveh', ar: 'نينوى' },
  { en: 'Erbil', ar: 'أربيل' },
  { en: 'Sulaymaniyah', ar: 'السليمانية' },
  { en: 'Duhok', ar: 'دهوك' },
  { en: 'Halabja', ar: 'حلبجة' },
  { en: 'Kirkuk', ar: 'كركوك' },
  { en: 'Anbar', ar: 'الأنبار' },
  { en: 'Babil', ar: 'بابل' },
  { en: 'Karbala', ar: 'كربلاء' },
  { en: 'Najaf', ar: 'النجف' },
  { en: 'Diyala', ar: 'ديالى' },
  { en: 'Dhi Qar', ar: 'ذي قار' },
  { en: 'Maysan', ar: 'ميسان' },
  { en: 'Muthanna', ar: 'المثنى' },
  { en: 'Qadisiyyah', ar: 'القادسية' },
  { en: 'Salah ad-Din', ar: 'صلاح الدين' },
  { en: 'Wasit', ar: 'واسط' },
]

// Other spellings of the same governorate that already sit in the data ("Basrah", "Hawler"). Only spellings of the
// governorate's own name: a city or a site ("Mosul", "Hamrin") is NOT mapped, because guessing which governorate a
// site belongs to is a decision for a person.
const ALIASES: Record<string, string> = {
  basrah: 'Basra',
  hawler: 'Erbil',
  arbil: 'Erbil',
  irbil: 'Erbil',
  ninawa: 'Nineveh',
  ninevah: 'Nineveh',
  sulaimaniyah: 'Sulaymaniyah',
  sulaimani: 'Sulaymaniyah',
  slemani: 'Sulaymaniyah',
  dohuk: 'Duhok',
  'al anbar': 'Anbar',
  babylon: 'Babil',
  'thi qar': 'Dhi Qar',
  'dhi-qar': 'Dhi Qar',
  qadisiyah: 'Qadisiyyah',
  'al qadisiyyah': 'Qadisiyyah',
  'salah al-din': 'Salah ad-Din',
  'salah al din': 'Salah ad-Din',
  salahuddin: 'Salah ad-Din',
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The governorate's English name for a stored location, when it is one (ignoring capitals, extra spaces and the
 * spellings above), else null. "basra" and " Basra " both give "Basra"; "Hamrin" or "DDP Basra" give null.
 */
export function canonicalGovernorate(stored: string | null | undefined): string | null {
  if (!stored) return null
  const key = norm(stored)
  if (!key) return null
  const hit = IRAQ_GOVERNORATES.find((g) => norm(g.en) === key || g.ar === stored.trim())
  if (hit) return hit.en
  return ALIASES[key] ?? null
}

export interface LocationOption {
  value: string
  label: string
}

/**
 * The options of the dropdown. A location already stored that is not a governorate ("Hamrin", "Iraq, Kurdistan",
 * "DDP Basra": 60 of the 207 on production when this was built) is kept as its own first option, so opening an old
 * project never blanks it and saving without touching the box leaves it as it was.
 */
export function locationOptions(
  current: string,
  language: string,
  labels: { none: string; currentValue: (value: string) => string },
): LocationOption[] {
  const ar = language.toLowerCase().startsWith('ar')
  const opts: LocationOption[] = [{ value: '', label: labels.none }]
  const stored = current.trim()
  if (stored && canonicalGovernorate(stored) === null) {
    opts.push({ value: current, label: labels.currentValue(stored) })
  }
  for (const g of IRAQ_GOVERNORATES) opts.push({ value: g.en, label: ar ? g.ar : g.en })
  return opts
}
