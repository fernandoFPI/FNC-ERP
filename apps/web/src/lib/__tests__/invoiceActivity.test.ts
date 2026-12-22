// The pure rules of the invoice Activity tab (playbook #199): which colour, how data is read, how an edit is laid out.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  ACTIVITY_KINDS,
  describeEdit,
  isActivityKind,
  parseData,
  retentionText,
  shorten,
  variantOf,
} from '../invoiceActivity'

describe('variantOf', () => {
  it('red for a refusal, a removal or an end', () => {
    for (const k of ['cancelled', 'voided', 'rejected', 'attachment_removed'])
      expect(variantOf(k)).toBe('danger')
  })
  it('green for a step forward or money', () => {
    for (const k of ['approved', 'issued', 'payment', 'flag_confirmed', 'retention_billed'])
      expect(variantOf(k)).toBe('success')
  })
  it('amber for a change, neutral for the rest and for a kind it does not know', () => {
    for (const k of ['edited', 'bank_account', 'payment_type']) expect(variantOf(k)).toBe('warning')
    for (const k of ['created', 'submitted', 'attachment_set', 'other', 'brand_new'])
      expect(variantOf(k)).toBe('default')
  })
})

describe('parseData', () => {
  it('reads an object and treats anything else as no data', () => {
    expect(parseData('{"a":1}')).toEqual({ a: 1 })
    for (const bad of ['', null, undefined, 'not json {', '[1,2]', '"text"', '12', 'null'])
      expect(parseData(bad)).toEqual({})
  })
})

describe('isActivityKind', () => {
  it('accepts the kinds the gateway sends and nothing else', () => {
    for (const k of ACTIVITY_KINDS) expect(isActivityKind(k)).toBe(true)
    expect(isActivityKind('something_new')).toBe(false)
  })
  it('knows exactly the kinds the gateway can send (a kind added there must be worded here)', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../../../services/gateway/src/lib/invoiceActivity.ts'),
      'utf8',
    )
    const block = /export type InvoiceActivityKind =([\s\S]*?)\n\nexport/.exec(src)?.[1] ?? ''
    const server = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()
    expect(server.length, 'the kinds were read from the gateway file').toBeGreaterThan(10)
    expect([...ACTIVITY_KINDS].sort()).toEqual(server)
  })
})

describe('describeEdit', () => {
  it('lists the header fields in the order of the page, then totals, then lines', () => {
    const rows = describeEdit({
      fields: {
        retention_pct: { from: '0.1', to: '0.05' },
        invoice_date: { from: 'a', to: 'b' },
        due_date: { from: null, to: 'c' },
      },
      totals: { net_payable: { from: '1', to: '2' }, gross_total: { from: '3', to: '4' } },
      lines: {
        added: [{ description: 'A', qty: '1', unitCost: '2', unit: null }],
        removed: [{ description: 'R', qty: '1', unitCost: '2', unit: null }],
        changed: [],
        more: { added: 0, removed: 2, changed: 0 },
      },
    })
    expect(
      rows.map((r) =>
        r.type === 'field' || r.type === 'total'
          ? `${r.type}:${r.field}`
          : r.type === 'more'
            ? `more:${r.kind}`
            : r.type,
      ),
    ).toEqual([
      'field:invoice_date',
      'field:due_date',
      'field:retention_pct',
      'total:gross_total',
      'total:net_payable',
      'lineAdded',
      'lineRemoved',
      'more:removed',
    ])
  })
  it('a changed line names only the parts that differ', () => {
    const rows = describeEdit({
      lines: {
        changed: [
          {
            description: 'P',
            from: { description: 'P', qty: '1', unitCost: '100', unit: null },
            to: { description: 'P', qty: '3', unitCost: '100', unit: 'M' },
          },
        ],
      },
    })
    expect(rows).toEqual([
      {
        type: 'lineChanged',
        description: 'P',
        changes: [
          { what: 'qty', from: '1', to: '3' },
          { what: 'unit', from: null, to: 'M' },
        ],
      },
    ])
  })
  it('an empty or malformed payload is no rows, never an error', () => {
    expect(describeEdit({})).toEqual([])
    expect(describeEdit({ fields: null, totals: 'x', lines: [] } as never)).toEqual([])
    expect(describeEdit({ lines: { added: 'nope', changed: [null, 5] } } as never)).toEqual([
      { type: 'lineChanged', description: '', changes: [] },
      { type: 'lineChanged', description: '', changes: [] },
    ])
  })
  it('an empty value is null, so the page can say "(empty)"', () => {
    const [row] = describeEdit({ fields: { bill_to_address: { from: '', to: '  x ' } } })
    expect(row).toEqual({ type: 'field', field: 'bill_to_address', from: null, to: '  x ' })
  })
})

describe('retentionText and shorten', () => {
  it('a stored fraction is the percentage a person reads', () => {
    expect(retentionText('0.1')).toBe('10%')
    expect(retentionText('0.075')).toBe('7.5%')
    expect(retentionText('0')).toBe('0%')
    expect(retentionText(null)).toBeNull()
    expect(retentionText('abc')).toBe('abc')
  })
  it('cuts a long value by characters, not bytes, and leaves a short one alone', () => {
    expect(shorten('abc', 5)).toBe('abc')
    expect(shorten('abcdef', 5)).toBe('abcde...')
    expect(shorten('ب'.repeat(10), 4)).toBe('بببب...')
  })
})
