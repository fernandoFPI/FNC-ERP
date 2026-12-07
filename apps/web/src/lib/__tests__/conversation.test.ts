import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  CONVERSATION_MESSAGE_MAX,
  MESSAGE_FILE_MAX_BYTES,
  MESSAGE_MAX_FILES,
  addPickedFiles,
  conversationLineLabel,
  fileSizeLabel,
  flaggedLinesOf,
  initialsOf,
  messageLength,
} from '../conversation'

describe('messageLength', () => {
  it('counts characters as a person sees them, the way the server does', () => {
    expect(messageLength('abc')).toBe(3)
    expect(messageLength('😀😀')).toBe(2)
    expect(messageLength('عربي')).toBe(4)
    expect(messageLength('')).toBe(0)
  })

  it('has the limit the server has', () => {
    expect(CONVERSATION_MESSAGE_MAX).toBe(2000)
  })
})

describe('initialsOf', () => {
  it('takes the first letter of the first two words, in capitals', () => {
    expect(initialsOf('Sara Hassan')).toBe('SH')
    expect(initialsOf('omar')).toBe('O')
    expect(initialsOf('  layla   al  nuaimi ')).toBe('LA')
  })

  it('does not split an emoji or an Arabic letter in half', () => {
    expect(initialsOf('😀 smile')).toBe('😀S')
    expect(initialsOf('سارة حسن')).toBe('سح')
  })

  it('shows a question mark for nobody', () => {
    expect(initialsOf(null)).toBe('?')
    expect(initialsOf(undefined)).toBe('?')
    expect(initialsOf('   ')).toBe('?')
  })
})

describe('conversationLineLabel', () => {
  it('puts the line word first, then the description, then falls back to the product name', () => {
    expect(
      conversationLineLabel({ description: ' Circular light ', product_name: 'LED' }, 'Line 2'),
    ).toBe('Line 2 · Circular light')
    expect(conversationLineLabel({ description: '', product_name: 'Wall bracket' }, 'Line 3')).toBe(
      'Line 3 · Wall bracket',
    )
    expect(conversationLineLabel({ description: null, product_name: null }, 'Line 4')).toBe(
      'Line 4',
    )
  })

  it('cuts a very long name at 120 characters', () => {
    expect(conversationLineLabel({ description: 'z'.repeat(300) }, 'Line 1')).toBe(
      `Line 1 · ${'z'.repeat(120)}`,
    )
  })
})

describe('flaggedLinesOf', () => {
  const label = (_l: unknown, i: number) => `Line ${i + 1}`

  it('lists a line flagged in the Finance audit, with its note, as open', () => {
    expect(flaggedLinesOf([{ audit_status: 'flagged', audit_note: 'Wrong price' }], label)).toEqual(
      [{ label: 'Line 1', reason: 'Wrong price', open: true }],
    )
  })

  it('gives a flagged audit line with no note an empty reason, not "null"', () => {
    expect(flaggedLinesOf([{ audit_status: 'flagged', audit_note: null }], label)[0]).toMatchObject(
      { reason: '' },
    )
  })

  it('lists an approver’s flag as open until the filer answered it, then as answered', () => {
    const lines = [
      { flag_reason: 'Too high' },
      { flag_reason: 'Too many', flag_addressed_at: '2026-12-04T10:00:00Z' },
    ]
    expect(flaggedLinesOf(lines, label)).toEqual([
      { label: 'Line 1', reason: 'Too high', open: true },
      { label: 'Line 2', reason: 'Too many', open: false },
    ])
  })

  it('leaves out a flag an approver already resolved', () => {
    expect(
      flaggedLinesOf(
        [{ flag_reason: 'Old', flag_addressed_at: 'x', flag_resolved_at: '2026-12-05T10:00:00Z' }],
        label,
      ),
    ).toEqual([])
  })

  it('leaves out lines with no flag, an audit line that passed, and an empty reason', () => {
    expect(
      flaggedLinesOf(
        [
          {},
          { audit_status: 'ok', audit_note: 'fine' },
          { audit_status: 'pending' },
          { flag_reason: '' },
        ],
        label,
      ),
    ).toEqual([])
  })

  it('counts the audit flag first when a line has both, never twice', () => {
    expect(
      flaggedLinesOf(
        [{ audit_status: 'flagged', audit_note: 'Audit says', flag_reason: 'Approver says' }],
        label,
      ),
    ).toEqual([{ label: 'Line 1', reason: 'Audit says', open: true }])
  })

  it('gives the label function the line and its position', () => {
    const seen: [unknown, number][] = []
    flaggedLinesOf([{ flag_reason: 'a' }, { flag_reason: 'b' }], (l, i) => {
      seen.push([l, i])
      return `L${i}`
    })
    expect(seen.map(([, i]) => i)).toEqual([0, 1])
  })
})

const sized = (name: string, size: number): File => {
  const f = new File(['x'], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}

describe('addPickedFiles', () => {
  it('adds the picked files after those already chosen', () => {
    const a = sized('a.pdf', 1)
    const b = sized('b.pdf', 2)
    const r = addPickedFiles([a], [b])
    expect(r.problem).toBeNull()
    expect(r.files).toEqual([a, b])
  })

  it('counts the same name and size once, but not the same name with another size', () => {
    const a = sized('a.pdf', 1)
    expect(addPickedFiles([a], [sized('a.pdf', 1)]).files).toHaveLength(1)
    expect(addPickedFiles([a], [sized('a.pdf', 2)]).files).toHaveLength(2)
  })

  it('takes a file of exactly the limit and refuses one byte more, by name, adding none of that pick', () => {
    const a = sized('a.pdf', 1)
    expect(addPickedFiles([a], [sized('edge.pdf', MESSAGE_FILE_MAX_BYTES)]).problem).toBeNull()
    const r = addPickedFiles(
      [a],
      [sized('ok.pdf', 5), sized('big.pdf', MESSAGE_FILE_MAX_BYTES + 1)],
    )
    expect(r.problem).toEqual({ kind: 'tooBig', name: 'big.pdf', mb: 10 })
    expect(r.files).toEqual([a])
  })

  it('takes five and refuses a sixth, adding none of that pick', () => {
    const five = Array.from({ length: MESSAGE_MAX_FILES }, (_, i) => sized(`f${i}.pdf`, i + 1))
    expect(addPickedFiles([], five).problem).toBeNull()
    const r = addPickedFiles(five, [sized('sixth.pdf', 99)])
    expect(r.problem).toEqual({ kind: 'tooMany', max: 5 })
    expect(r.files).toBe(five)
    // a pick of six in one go is refused whole
    expect(addPickedFiles([], [...five, sized('sixth.pdf', 99)]).files).toEqual([])
  })

  it('has the limits of the gateway: a copy pinned to the gateway file', () => {
    const server = readFileSync(
      resolve(__dirname, '../../../../../services/gateway/src/lib/conversationAttachments.ts'),
      'utf8',
    )
    expect(Number(/MESSAGE_MAX_FILES = (\d+)/.exec(server)?.[1])).toBe(MESSAGE_MAX_FILES)
    expect(server.includes('MESSAGE_FILE_MAX_BYTES = 10 * 1024 * 1024')).toBe(true)
    expect(MESSAGE_FILE_MAX_BYTES).toBe(10 * 1024 * 1024)
  })
})

describe('fileSizeLabel', () => {
  it('says KB under a megabyte (at least 1) and MB with one decimal from a megabyte', () => {
    expect(fileSizeLabel(2048)).toBe('2 KB')
    expect(fileSizeLabel(10)).toBe('1 KB')
    expect(fileSizeLabel(1024 * 1024)).toBe('1.0 MB')
    expect(fileSizeLabel(2.5 * 1024 * 1024)).toBe('2.5 MB')
  })

  it('says nothing for an unknown or empty size', () => {
    expect(fileSizeLabel(null)).toBe('')
    expect(fileSizeLabel(undefined)).toBe('')
    expect(fileSizeLabel(0)).toBe('')
  })
})
