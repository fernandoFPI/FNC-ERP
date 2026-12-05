// The description of a project invoice line (migration 345 made the column TEXT; it was VARCHAR(500)).
//
// One rule, used by creating and by editing an invoice: a description may be long (a pasted specification), but not
// without limit, and a refusal names the line and the numbers instead of the raw database error. Checked before a
// document number is taken, so a refusal does not burn one.

export const INVOICE_LINE_DESCRIPTION_MAX_LENGTH = 2000

/**
 * Throws a plain message when a description is too long. Anything that is not text (a line sent without one) is left to
 * the caller, which already decides what a missing description means. Characters are counted as the person sees them
 * (code points), the way the database counts them, so an emoji is one.
 */
export function assertInvoiceLineDescription(value: unknown, lineNumber: number): void {
  if (typeof value !== 'string') return
  const length = Array.from(value).length
  if (length > INVOICE_LINE_DESCRIPTION_MAX_LENGTH)
    throw new Error(
      `Line ${lineNumber}: the description is ${length.toLocaleString('en-US')} characters, ` +
        `the limit is ${INVOICE_LINE_DESCRIPTION_MAX_LENGTH.toLocaleString('en-US')}. Please shorten it.`,
    )
}
