import { describe, it, expect } from 'vitest'
import { distinctByFile, receiptChoicesOf } from '../receiptChoices'

describe('receiptChoicesOf', () => {
  it('folds the purchases of one bill into one choice and counts them', () => {
    expect(
      receiptChoicesOf([
        { receipt_file_id: 'a', receipt_filename: 'bill.jpg' },
        { receipt_file_id: 'a', receipt_filename: 'bill.jpg' },
        { receipt_file_id: 'b', receipt_filename: 'other.pdf' },
      ]),
    ).toEqual([
      { fileId: 'a', filename: 'bill.jpg', count: 2 },
      { fileId: 'b', filename: 'other.pdf', count: 1 },
    ])
  })

  it('leaves out a purchase with no receipt, and keeps the order files first appear in', () => {
    const out = receiptChoicesOf([
      { receipt_file_id: null },
      { receipt_file_id: 'z', receipt_filename: 'z.jpg' },
      {},
      { receipt_file_id: 'a', receipt_filename: 'a.jpg' },
      { receipt_file_id: 'z', receipt_filename: 'z.jpg' },
    ])
    expect(out.map((c) => c.fileId)).toEqual(['z', 'a'])
    expect(out[0]?.count).toBe(2)
  })

  it('falls back to the file id when the name is missing or blank', () => {
    expect(receiptChoicesOf([{ receipt_file_id: 'f1', receipt_filename: '  ' }])[0]?.filename).toBe(
      'f1',
    )
    expect(receiptChoicesOf([{ receipt_file_id: 'f2' }])[0]?.filename).toBe('f2')
  })

  it('is empty for no purchases', () => {
    expect(receiptChoicesOf([])).toEqual([])
  })
})

describe('distinctByFile', () => {
  const rows = [
    { id: 1, f: 'a' },
    { id: 2, f: 'b' },
    { id: 3, f: 'a' },
    { id: 4, f: null },
    { id: 5, f: null },
    { id: 6, f: 'a' },
  ]
  it('keeps the first row of each file in its place and counts the copies', () => {
    expect(distinctByFile(rows, (r) => r.f).map((x) => [x.row.id, x.copies])).toEqual([
      [1, 3],
      [2, 1],
      [4, 1],
      [5, 1],
    ])
  })

  it('never folds rows that have no file id', () => {
    expect(
      distinctByFile(
        rows.filter((r) => r.f === null),
        (r) => r.f,
      ),
    ).toHaveLength(2)
  })

  it('returns nothing for nothing', () => {
    expect(distinctByFile([], () => 'x')).toEqual([])
  })
})
