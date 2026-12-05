// Approval notes (migration 348, playbook #157): what the approve call sends, and the limit the box and the server share.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { APPROVAL_NOTE_MAX_LENGTH, noteToSend } from '../approvalNote'

describe('noteToSend', () => {
  it('sends nothing at all when there is no note: an empty note is not a note', () => {
    expect(noteToSend('')).toEqual({})
    expect(noteToSend('   ')).toEqual({})
    expect(noteToSend('\n\t  \n')).toEqual({})
    expect('note' in noteToSend('   ')).toBe(false)
  })

  it('sends what was typed, trimmed, keeping the inner line breaks', () => {
    expect(noteToSend('  Approved, receipt to follow  ')).toEqual({
      note: 'Approved, receipt to follow',
    })
    expect(noteToSend('Line one\nLine two')).toEqual({ note: 'Line one\nLine two' })
  })

  it('never sends more than the limit, even for a pasted value', () => {
    const sent = noteToSend('x'.repeat(APPROVAL_NOTE_MAX_LENGTH + 50)) as { note: string }
    expect(sent.note).toHaveLength(APPROVAL_NOTE_MAX_LENGTH)
  })
})

describe('the limit and the steps', () => {
  const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8')
  const limitIn = (src: string) => Number(/APPROVAL_NOTE_MAX_LENGTH = (\d+)/.exec(src)?.[1])
  const financeLib = '../../../../../services/finance/src/lib/approvalNotes.ts'
  const gatewayLib = '../../../../../services/gateway/src/lib/approvalNotes.ts'

  it('is 1,000, the same as on the server in both services', () => {
    expect(APPROVAL_NOTE_MAX_LENGTH).toBe(1000)
    expect(limitIn(read(financeLib))).toBe(APPROVAL_NOTE_MAX_LENGTH)
    expect(limitIn(read(gatewayLib))).toBe(APPROVAL_NOTE_MAX_LENGTH)
  })

  it('matches the CHECK in the migration', () => {
    const sql = read('../../../../../packages/db/migrations/348_approval_notes.sql')
    expect(sql).toContain(`char_length(note) <= ${APPROVAL_NOTE_MAX_LENGTH}`)
  })

  it('has a sentence, in both languages, for every step the server can save a note at, and for no other', () => {
    const en = JSON.parse(read('../../i18n/locales/en.json')) as {
      approvalNotes: { step: Record<string, string> }
    }
    const ar = JSON.parse(read('../../i18n/locales/ar.json')) as {
      approvalNotes: { step: Record<string, string> }
    }
    const stepsOf = (src: string): string[] => {
      const block = /APPROVAL_NOTE_STEPS = \{([\s\S]*?)\} as const/.exec(src)?.[1] ?? ''
      const steps = new Set<string>()
      for (const m of block.matchAll(/\[([^\]]*)\]/g)) {
        for (const s of m[1].matchAll(/'([a-z_]+)'/g)) steps.add(s[1])
      }
      return [...steps].sort()
    }
    const financeSteps = stepsOf(read(financeLib))
    expect(financeSteps).toEqual(['approve', 'organizer_check', 'pass_audit', 'review_approval'])
    expect(stepsOf(read(gatewayLib))).toEqual(financeSteps)
    expect(Object.keys(en.approvalNotes.step).sort()).toEqual(financeSteps)
    expect(Object.keys(ar.approvalNotes.step).sort()).toEqual(financeSteps)
  })
})
