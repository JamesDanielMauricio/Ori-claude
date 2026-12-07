# סידור customers board: a name search under "לא הזמינו את המוצר הנבחר" — design

**Date:** 2026-12-06 · **Status:** approved by James (2026-12-06, "yes") · **Size:** small change, website only
**Branch:** `feat/arrangement-customer-search-2026-12-06` (from `main` 62b68db)

## 1. Why

James (2026-12-06, with a screenshot of the customers board in dark theme): "below the 'לא הזמינו את
המוצר הנבחר' line should have a search bar to filter the customers".

When a product is selected, the list below that dashed line holds everyone trading today who has no
line for the product. On a real day that is most customers, many of them "אין שורות בהזמנה" cards. The
distributor goes there to offer the product to someone (the + button). The box lets them find that
customer without scrolling past everyone else. This is the same need as the growers box shipped earlier
the same day (PR #18).

## 2. What it does (as approved)

- **Placement.** A "חיפוש לקוח…" box sits right under the dashed "לא הזמינו את המוצר הנבחר" rule, above
  the cards. It shows only while that rule shows: a product is selected and someone is below the line.
- **Filtering.** Typing narrows **only the cards below the line**, to customers whose name contains the
  text. The rule is the same as the growers box: spaces around the text and letter case are ignored, and
  an empty box matches everyone. Customers above the line (who ordered the product, or were moved up
  with +) always stay.
- **Clearing.** Esc or the browser's × empties the box.
- **No match.** When nothing matches, `אין תוצאות עבור "…"` shows in place of the cards.
- **Everyone found moved up.** *(Added 2026-12-06 after review, James's pick.)* If nothing below
  matches but + has already moved up someone the text matches, the line reads `כל מי שנמצא הועבר מעל
  הקו` instead. Before, a search that found one customer followed by + on them ended on "אין תוצאות",
  which read as if they had gone. Someone above because they ordered the product was never moved, so
  for them the message stays `אין תוצאות עבור "…"`. *(That condition is my call.)*
- **Count.** The "לקוחות" title's count reads "X מתוך Y" while the box is narrowing (that count shows
  what is on screen). Otherwise it is the plain number, as today.
- **Phones.** The text is 16px on touch screens (`field-control`), so an iPhone doesn't zoom in.
- **Keeping the text.** The text stays as typed when another product is selected, like the growers box.
  × clears it. *(My call, stated in the approved message.)*

## 3. Approaches

- **A, narrow as you type (chosen).** This is what James picked for the growers box, and the two boxes
  should behave alike.
- **B, a dropdown of suggestions that jumps to a card.** Not chosen: a different behaviour from the box
  next to it, and more to build for the same result.

## 4. Non-goals and anti-goals

- **Non-goals:**
  - filtering the cards above the line;
  - searching by anything but the name;
  - a database change.
- **Anti-goals:** it must never cause any of these:
  - hiding a customer above the line;
  - losing a + move;
  - a crash on a page Chrome has translated: changing text is one string in its own element;
  - an iPhone zoom.

## 5. Left to the builder

- **Shared box.** The box is the same as the growers one, so both use one shared component. The growers
  column keeps its exact markup, and its tests guard that.
- **Where the text lives.** It is held by the screen (`arrangement.tsx`) beside the growers search.
- **Box width.** It is narrower than the board on wide screens, about one card wide, and full width on
  phones.
