# סידור growers column: alphabetical, with a name search — design

**Date:** 2026-12-06 · **Status:** approved by James (2026-12-06, "yes") · **Size:** small change, website only
**Branch:** `feat/growers-and-arrangement-2026-12-06` (from `main` b01ae86), shipped together with
the same day's other changes (the Growers screen's column order; the סידור panes scrolling on their
own; family rows green instead of a count).

**Superseded in part (2026-12-06):** later the same day James asked for the box as a dropdown
(approach B, §5), which replaced the narrowing — see `2026-12-06-arrangement-grower-dropdown-design.md`.
The alphabetical order stays as designed here.

## 1. Why

James (2026-12-06), about the סידור screen's right-hand growers column: growers should be "sorted
alphabetically rather than by pickup time", and "add a small auto complete grower filter at the top so
they can quickly get to the grower they want".

Found the same day: this column has always been sorted by pickup time (`board-data.ts`, unchanged since
071ed89). The alphabetical order James remembers is on בשם מגדל and סידור לפי מוצרים.

## 2. Goals

1. The column lists growers alphabetically by name (Hebrew order), whatever their pickup time. Each row
   still shows its pickup time.
2. A small search box at the top of the column, under the מגדלים title. Typing narrows the list at once
   to the growers whose name contains the text, ignoring case and spaces at either end — the rule of
   בשם מגדל's `חיפוש מגדל…` box.
3. The box and the existing product filter (`מציג מגדלים עם …`) apply together. The count reads
   `X מתוך Y` while either one narrows the list.
4. Emptying the box (its own ×, or Esc) brings every grower back.
5. When nothing matches: `אין תוצאות עבור "<text>"` — the wording the record tables use.

## 3. Non-goals

- The order or search of any other screen, and the customers column.
- Jumping to or opening a grower from the box, or opening a grower when it is the only match.
- Keeping the search after leaving the screen.
- Any database change.

## 4. Anti-goals — failures even if it "works"

- The search changing what is selected or arranged. It only hides rows; a selected product stays
  selected while its grower is hidden.
- The box scrolling away with the list. It stays pinned under the title, like the filter line.

## 5. Approaches

- **A — narrow as you type (chosen by James, 2026-12-06).** One step, the same habit as בשם מגדל, no
  new kind of control on the screen.
- **B — a dropdown of suggestions that jumps to the chosen grower and opens it,** keeping the whole list
  in view. Two steps and a new kind of control.

## 6. The design

- **Order.** `buildBoard` (`apps/web/src/components/arrangement/board-data.ts`) sorts growers by name
  (`localeCompare(…, "he")`), grower id as the tie-break. The comments that say the column is "ordered by
  collection time" are updated (`board-data.ts`, `grower-supply-column.tsx`, `lib/queries/arrangement.ts`).
- **Search box.** Its text is held in `arrangement.tsx` beside the product filter's state and handed to
  `GrowerSupplyColumn` as `search` / `onSearchChange` (builder's call: the column can then be rendered
  with a search in a unit test). A `type="search"` input styled like
  `OversightToolbar`'s, a size smaller; label `חיפוש מגדל`, placeholder `חיפוש מגדל…`. Shown only when
  the day has growers. Esc empties it. The name rule is a small pure function with its own unit tests.
- **Empty messages.** The product filter alone matches no one → the existing `אף מגדל לא הביא את …`;
  otherwise the search matches no one → `אין תוצאות עבור "…"`.
- **Tests.** Unit tests for the order (a 06:00 grower whose name comes later is listed after a 12:00 one
  whose name comes first) and for the name rule; static-render tests of the column (narrows, count,
  no-match text, together with the product filter — this repo's component tests render to static HTML);
  the browser check against the fake backend, desktop and phone, which also covers × and Esc.

## 7. Rollout

Website only. One PR, with today's other changes or on its own — James's call.

## 8. Left to the builder

- The name and place of the name-match function.
- The box's exact spacing.
