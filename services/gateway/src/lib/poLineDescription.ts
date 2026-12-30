// The description of a requisition / purchase order line (migration 364 made the column TEXT; it was VARCHAR(500), playbook #211).
//
// A description may be long (a pasted specification), but not without limit, and a refusal names the line and the numbers instead of the
// raw database error ("value too long for type character varying(500)"). One rule for every way a line is created or changed, checked
// before a document number is taken so a refusal does not burn one. The same limit as an invoice line's (invoiceLineDescription.ts).

export const PO_LINE_DESCRIPTION_MAX_LENGTH = 2000

/**
 * Throws a plain message when a description is too long. `label` says which line ("Line 3", "The new item") so the person knows
 * which box to shorten. Anything that is not text is left to the caller, which already decides what a missing description means.
 * Characters are counted as the person sees them (code points, the way the database counts them), so an emoji is one.
 */
export function assertPOLineDescription(value: unknown, label: string): void {
  if (typeof value !== 'string') return
  const length = Array.from(value).length
  if (length > PO_LINE_DESCRIPTION_MAX_LENGTH)
    throw new Error(
      `${label}: the description is ${length.toLocaleString('en-US')} characters, ` +
        `the limit is ${PO_LINE_DESCRIPTION_MAX_LENGTH.toLocaleString('en-US')}. Please shorten it.`,
    )
}

/** Every description of a list of lines that is being created, "Line N" counted from 1 in the order the person entered them. */
export function assertPOLineDescriptions(lines: readonly { description?: unknown }[]): void {
  lines.forEach((l, i) => {
    assertPOLineDescription(l.description, `Line ${i + 1}`)
  })
}

/**
 * The lines an edit request adds or whose description it changes, in the shape the web sends (`lines.added[].description`,
 * `lines.edited[]` with `field: 'description'` and the new value in `to`). Anything else in the request is ignored here.
 */
export function assertEditChangesDescriptions(changes: unknown): void {
  const lines = (changes as { lines?: { added?: unknown; edited?: unknown } } | null | undefined)?.lines
  if (!lines || typeof lines !== 'object') return
  if (Array.isArray(lines.added)) {
    lines.added.forEach((l: { description?: unknown } | null, i: number) => {
      assertPOLineDescription(l?.description, `Added line ${i + 1}`)
    })
  }
  if (Array.isArray(lines.edited)) {
    for (const e of lines.edited as ({ field?: unknown; to?: unknown } | null)[]) {
      if (e?.field === 'description') assertPOLineDescription(e.to, 'An edited line')
    }
  }
}
