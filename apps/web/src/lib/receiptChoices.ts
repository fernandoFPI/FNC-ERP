// The receipt photos a requisition's purchases already carry, one entry per distinct FILE (playbook #209).
//
// "Attach one receipt for all items" uploads the photo once and every purchase then points at it with an attachment row of its own
// (each purchase needs its own receipt link). So a requisition of 20 items bought on one bill has one file and 20 links; a reader that
// lists links shows the same photo 20 times. This is the one place that folds links back into files, for the Items Bought page (a line
// can reuse a file instead of uploading it again) and for the lists that show a requisition's or an order's receipts.

export interface ReceiptChoice {
  fileId: string
  filename: string
  /** How many purchases carry this file. */
  count: number
}

interface PurchaseReceipt {
  receipt_file_id?: string | null
  receipt_filename?: string | null
}

const nameOf = (name: string | null | undefined, fileId: string): string => {
  const trimmed = (name ?? '').trim()
  return trimmed === '' ? fileId : trimmed
}

/** Distinct receipt files of the given purchases, in the order they first appear; a purchase without a receipt adds nothing. */
export function receiptChoicesOf(purchases: readonly PurchaseReceipt[]): ReceiptChoice[] {
  const byFile = new Map<string, ReceiptChoice>()
  for (const p of purchases) {
    const fileId = p.receipt_file_id
    if (!fileId) continue
    const known = byFile.get(fileId)
    if (known) known.count += 1
    else byFile.set(fileId, { fileId, filename: nameOf(p.receipt_filename, fileId), count: 1 })
  }
  return [...byFile.values()]
}

/**
 * Folds attachment rows that point at the same file into one entry, keeping the first row of each file (and its position), with the
 * number of rows that carried it. Rows with no file id are kept as they are.
 */
export function distinctByFile<T>(
  rows: readonly T[],
  fileIdOf: (row: T) => string | null | undefined,
): { row: T; copies: number }[] {
  const out: { row: T; copies: number }[] = []
  const at = new Map<string, number>()
  for (const row of rows) {
    const fileId = fileIdOf(row)
    if (!fileId) {
      out.push({ row, copies: 1 })
      continue
    }
    const i = at.get(fileId)
    if (i === undefined) {
      at.set(fileId, out.length)
      out.push({ row, copies: 1 })
    } else {
      const entry = out.at(i)
      if (entry) entry.copies += 1
    }
  }
  return out
}
