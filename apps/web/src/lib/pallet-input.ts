// The boxes a pallet quantity is typed into take one decimal place: a
// customer's order screen, the distributor's on-behalf-of order editor, and
// every arranging box on the arrangement screens (workbook Task 35); and,
// since migration 0117 (decision D18), the grower's pick boxes and the
// office's stock dialog on the arrangement board, so half a pallet can be
// picked.
//
// The rule itself — at most one decimal place — is @ori/shared/pallets,
// which the save schemas and the database (migrations 0085 and 0117) also
// apply. This is only what keeps a box from ever holding more than that: what
// a keystroke, a paste or autofill puts in it is cut back to one decimal
// place, so typing 0.45 leaves 0.4 and a pasted 2.55 becomes 2.5.

/**
 * `value` cut back to a pallet quantity as it is being typed: digits, then at
 * most a point and one digit after it. A comma counts as the point (some
 * phone keyboards put one on the decimal key). Anything else — a minus sign,
 * an exponent, letters — ends the number there. A trailing point is kept,
 * so "2." can still become "2.5".
 */
export function limitToOneDecimal(value: string): string {
  const match = /^(\d*)(\.\d?)?/.exec(value.trim().replace(",", "."));
  return match ? match[1]! + (match[2] ?? "") : "";
}

/**
 * Whether an arranging box's draft means "remove this arrangement": left
 * empty, or set to 0 ("0", "0.0", "0."). Not an invalid entry: on the סידור
 * customer cards, saving it deletes the arrangement record (owner's request,
 * 2026-12-09).
 */
export function isClearingDraft(draft: string): boolean {
  return draft.trim() === "" || Number(draft) === 0;
}
