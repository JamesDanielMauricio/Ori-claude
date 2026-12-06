# סידור: the חיפוש מגדל… box becomes a dropdown — design

**Date:** 2026-12-06 · **Status:** approved by James (2026-12-06, "Please build it") · **Size:** small change, website only
**Branch:** `feat/arrangement-customer-search-2026-12-06` (unshipped; it also holds the חיפוש לקוח… box, and the two share search-box code)

## 1. Why

James asked on 2026-12-06 for "a small auto complete grower filter at the top so they can quickly get to the grower they want". He picked approach A, narrow as you type, and it shipped in PR #18 (62b68db). Later that day he asked what "auto complete" means. He was shown the two kinds: a dropdown of suggestions, and narrowing the list. He said "Do the dropdown" (approach B in `2026-12-06-arrangement-grower-search-design.md`), and approved the design below with "Please build it".

## 2. What it does (as approved)

1. You type in "חיפוש מגדל…" and a list of matching growers drops down under the box. As before, any part of the name works. Each line shows the grower's name and pickup time.
2. You click a name, or use ↓/↑ and Enter. The list closes. The column scrolls to that grower and opens his row, ready for you to pick a product.
3. The box empties, ready for the next grower.
4. The column no longer shrinks while you type. All growers stay in it, A–Z.
5. If nothing matches, the list says `אין תוצאות עבור "…"`. Esc closes the list, and the × empties the box.
6. If you clicked a product on a customer's card first, the list offers only the growers who brought it.
7. It works the same on a phone. iPhones won't zoom in (16px text). It is safe with Chrome Translate.

Points 3 and 4, and the pickup time on each line, were my calls, stated in the approved message.

## 3. Approaches

- **A — narrow as you type.** Shipped in PR #18; this change replaces it.
- **B — a dropdown of suggestions that jumps to the chosen grower and opens it, keeping the whole list in view (chosen by James).**

## 4. Non-goals and anti-goals

- **Not changing:** the חיפוש לקוח… box on the customers board, which stays a filter as James asked. Not changing the grower boxes on other screens (בשם מגדל, the Growers screen). No database change.
- **Must not happen:**
  - Jumping must not touch the chosen product, the + moves, or anything on the customers board. It only opens a row and scrolls.
  - On a desktop, the page itself must not jump. Only the growers pane scrolls.
  - A suggestion tapped on a phone must not be lost, for example because the box lost focus before the tap counted.

## 5. Left to the builder (my calls, reported back)

- **First match highlighted:** the first match is highlighted, so typing "כה" then Enter picks משק כהן without the arrows. ↓/↑ wrap around, like the app's other dropdowns (`Select`).
- **Focus after choosing:** after choosing, focus moves to the chosen grower's row. That closes a phone's keyboard, and a keyboard user carries on from the row.
- **Esc:** a second press, once the list is closed, empties the box. A click outside the box closes the list.
- **Look:** the list looks like the app's other dropdowns. It sits under the box, inside the column, and never taller than the screen allows.
- **Typed text:** it is kept inside the box itself, not by the screen, so typing redraws only the box.
