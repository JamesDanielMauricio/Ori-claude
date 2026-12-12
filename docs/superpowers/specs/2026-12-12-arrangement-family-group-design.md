# סידור customers board: a middle group for "ordered another variety of the same family" — design

**Date:** 2026-12-12 · **Status:** approved by James (2026-12-12, "go with your pick, build it") · **Size:** small change, website only
**Branch:** `feat/arrangement-family-group-2026-12-12` (from `main` 0613689)

## 1. Why

The client, via James (2026-12-12): "In the arrangement screen by growers, when the distributor clicks on a
variety, we need to bring not only the people who ordered that particular variety, we need to also show people
that ordered a variety from the same product family. First will be the customers who ordered the particular
variety that I'm standing on, and then after them, people who ordered other varieties from the same product
family."

James's own idea: three groups, separated by dashed lines.

A customer who ordered תפזורת יבוא (family קיווי ירוק) already wants kiwi. When a grower brings טרפק יבוא, they are
the first people to offer it to. Today they are lost among everyone else below the one dashed line.

## 2. What it does (as approved)

With a variety selected in the growers column, the customers board shows three groups:

1. **Ordered this variety** (or moved up with +). Unchanged.
2. **New:** ordered another variety of the same family, and not this one. Dashed line above it:
   `הזמינו זן אחר של <family name>`.
3. **Everyone else trading today.** Dashed line above it: `לא הזמינו <family name>` (was
   "לא הזמינו את המוצר הנבחר"; the new text is accurate for this group, the old one also fit group 2).

- **Empty middle group:** no middle line. The bottom group's line comes straight after group 1, as today,
  with the new text.
- **+:** the middle group's cards have + like the bottom group's; it moves the customer to group 1.
- **Search box (James's pick of two):** sits right under the first dashed line below group 1 and narrows **both**
  lower groups. Group 1 is never narrowed. Before, it narrowed only the bottom group, so a search for a customer
  in the middle group would have said "אין תוצאות" while that customer sat right above it.
- **No match / count / "כל מי שנמצא הועבר מעל הקו":** same rules as before, counted over both lower groups.
- **Order inside each group:** as today (customers still owed produce first, then by name).
- **Same family** means the same `product_families` row (by id, not by name).

## 3. Approaches

- **A, three groups with two dashed lines (chosen).** The board's existing dashed line, used twice. Each group
  keeps the card it has today.
- **B, sort the middle customers to the top of the lower group, no new line.** Not chosen: nothing tells the
  distributor why those customers come first.
- **C, a tag on each middle card instead of a group.** Not chosen: the client asked for an order, and the cards
  would still be mixed with everyone else.

## 4. Non-goals and anti-goals

- **Non-goals:** highlighting the sibling line inside a middle card; any database change; the grid screen
  (סידור לפי מוצרים).
- **Anti-goals:** hiding a customer in group 1; losing a + move; a crash on a page Chrome has translated
  (changing text stays one string in its own element).

## 5. Left to the builder

- Each order line carries its family id (`familyId`), read from the variety the board already loads.
- The selected family comes from the selected pick line (`selected.family`). If it is somehow missing, the board
  falls back to two groups and the old text. *(My call.)*
- If the middle group has matches but the bottom has none while searching, the second line is not drawn (it would
  head nothing). *(My call.)*
