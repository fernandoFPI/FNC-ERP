import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { UNDO_DELIVERY_PO_STATUSES, canUndoDelivery, undoableDeliveryLines } from '../undoDelivery'

describe('the statuses', () => {
  it('are the server list (the server stays the authority)', () => {
    const file = path.resolve(
      __dirname,
      '../../../../../services/gateway/src/lib/undoDirectDelivery.ts',
    )
    const src = fs.readFileSync(file, 'utf8')
    const block = /UNDO_DELIVERY_PO_STATUSES: readonly string\[\] = \[([\s\S]*?)\]/.exec(src)
    expect(block).not.toBeNull()
    const server = [...(block?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect([...UNDO_DELIVERY_PO_STATUSES].sort()).toEqual([...server].sort())
  })
  it('never include an order Finance has accepted', () => {
    for (const s of ['payment_pending', 'closed', 'invoiced', 'completed', 'cancelled'])
      expect(UNDO_DELIVERY_PO_STATUSES).not.toContain(s)
  })
})

describe('undoableDeliveryLines', () => {
  const line = (
    id: string,
    received: number | string | null,
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    description: `Item ${id}`,
    uom: 'pc',
    qty_received: received,
    ...extra,
  })

  it('lists what has been received and leaves out what has not', () => {
    const out = undoableDeliveryLines(
      [line('a', 3), line('b', 0), line('c', null), line('d', '2.5')],
      [],
    )
    expect(out.map((l) => [l.id, l.qty_received])).toEqual([
      ['a', 3],
      ['d', 2.5],
    ])
  })

  it('leaves out a line that is on a draft or confirmed receipt (that is reversed from its own page)', () => {
    const out = undoableDeliveryLines(
      [line('a', 3), line('b', 3), line('c', 3)],
      [
        { status: 'confirmed', lines: [{ po_line_id: 'a' }] },
        { status: 'draft', lines: [{ po_line_id: 'b' }] },
      ],
    )
    expect(out.map((l) => l.id)).toEqual(['c'])
  })

  it('keeps a line whose only receipts were reversed or cancelled', () => {
    const out = undoableDeliveryLines(
      [line('a', 3), line('b', 3)],
      [
        { status: 'reversed', lines: [{ po_line_id: 'a' }] },
        { status: 'cancelled', lines: [{ po_line_id: 'b' }] },
      ],
    )
    expect(out.map((l) => l.id)).toEqual(['a', 'b'])
  })

  it('names a line by its description, else its product, else nothing', () => {
    const out = undoableDeliveryLines(
      [
        line('a', 1, { description: null, product_name: 'Cable' }),
        line('b', 1, { description: null }),
      ],
      [],
    )
    expect(out.map((l) => l.description)).toEqual(['Cable', ''])
  })

  it('copes with a receipt that has no lines', () => {
    expect(
      undoableDeliveryLines([line('a', 1)], [{ status: 'confirmed', lines: null }]).map(
        (l) => l.id,
      ),
    ).toEqual(['a'])
  })
})

describe('canUndoDelivery', () => {
  const ok = {
    purpose: 'project',
    deliveryDestination: 'jobsite',
    status: 'goods_received',
    mayReverse: true,
  }

  it('is true for a project PO delivered to the jobsite, in an allowed status, for someone who may', () => {
    expect(canUndoDelivery(ok)).toBe(true)
  })
  it('needs the permission', () => {
    expect(canUndoDelivery({ ...ok, mayReverse: false })).toBe(false)
  })
  it('needs a project PO delivered to the jobsite', () => {
    expect(canUndoDelivery({ ...ok, purpose: 'stock' })).toBe(false)
    expect(canUndoDelivery({ ...ok, purpose: null })).toBe(false)
    expect(canUndoDelivery({ ...ok, deliveryDestination: 'inventory' })).toBe(false)
    expect(canUndoDelivery({ ...ok, deliveryDestination: null })).toBe(false)
  })
  it('is true in every allowed status and false after Finance has accepted the order', () => {
    for (const s of UNDO_DELIVERY_PO_STATUSES)
      expect(canUndoDelivery({ ...ok, status: s })).toBe(true)
    for (const s of ['payment_pending', 'closed', 'cancelled', 'draft'])
      expect(canUndoDelivery({ ...ok, status: s })).toBe(false)
  })
})
