// The longest description a requisition / purchase order line may have (playbook #211). The server enforces it
// (services/gateway/src/lib/poLineDescription.ts, one test pins this copy to that file); the boxes use it so a pasted specification is
// stopped at the limit with a counter instead of failing at Create.

export const PO_LINE_DESCRIPTION_MAX_LENGTH = 2000

/** The counter appears once a description is within this share of the limit (it would only be noise on a short one). */
export const DESCRIPTION_COUNTER_FROM = 0.8

/** Characters as a person counts them (code points): an emoji or an Arabic letter is one. */
export function descriptionLength(value: string): number {
  return Array.from(value).length
}

export function showDescriptionCounter(value: string): boolean {
  return descriptionLength(value) >= PO_LINE_DESCRIPTION_MAX_LENGTH * DESCRIPTION_COUNTER_FROM
}
