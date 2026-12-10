// How the matrix's cells look by what they say — shared by the grid's rows
// (./row.tsx) and the mobile list (../arrangement-matrix-mobile.tsx), which
// imports them through ../arrangement-matrix.tsx.

/** The empty grid's message when the caller gives none: a search matched nothing. */
export const NO_ROWS_LABEL = "אין מוצרים להצגה — נסה מונח חיפוש אחר.";

// A customer cell's colours by what it says (matrix-data.ts's cellTone):
// yellow for an order nothing is arranged against yet, orange for a cell
// holding pallets. `fill` is null where the cell takes its row's own
// background. Written out in full because Tailwind only emits classes it can
// find spelled whole in the source. Shared with the mobile list.
export const CELL_TONE = {
  none: { fill: null, ink: "text-ink-subtle", soft: "text-ink-muted" },
  ordered: { fill: "bg-marked", ink: "text-marked-ink", soft: "text-marked-ink/80" },
  arranged: { fill: "bg-arranged", ink: "text-arranged-ink", soft: "text-arranged-ink/80" },
} as const;

// A number that is not saved yet — typed, cleared or suggested. One look for it wherever it is drawn: in the box it can be
// corrected in and in a read-only total, on both presentations of the grid.
export const UNSAVED_BOX = "border-dashed border-accent bg-accent-soft text-accent";
export const UNSAVED_TITLE = "עדיין לא נשמר";

// A זמין of 0 on a line that had stock: everything is arranged (see
// matrix-data.ts's isFullyArranged). A green a step stronger than
// accent-soft, which already traces the focused row in the same frozen
// column, and opaque (mixed into the surface) because the frozen panes have
// the customer columns scrolling underneath them. The ink is the darker
// quantity green, which holds over 6:1 on this fill.
export const DONE_FILL =
  "bg-[color-mix(in_oklab,var(--color-accent-bright)_16%,var(--color-surface))]";
export const DONE_INK = "text-quantity";
export const DONE_TITLE = "הכול סודר — לא נותר זמין";

// A closed pick (matrix-data.ts's isPickClosed): the grower's truck on סידור
// לפי מגדל is down, and nothing can be arranged from that line until it is
// reopened. Marked with that same truck, in the accent-soft chip the truck
// button wears while closed, so the two screens say it the same way. The
// accent ink holds about 5:1 on the soft fill, and the ring keeps the chip's
// edge visible on the focused row, which is tinted accent-soft as well.
export const CLOSED_CHIP = "bg-accent-soft text-accent ring-1 ring-inset ring-accent/40";
export const CLOSED_LABEL = "נסגר";

/** The hint on a closed row's mark and on its boxes — why nothing can be typed there. */
export function closedPickTitle(growerName: string | null): string {
  return growerName
    ? `הליקוט של ${growerName} נסגר — לא ניתן לסדר ממנו`
    : "הליקוטים של כל המגדלים נסגרו — לא ניתן לסדר מהם";
}
