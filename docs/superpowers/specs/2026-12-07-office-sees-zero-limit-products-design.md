# מקס' הזמנות ללקוח 0: the office still sees the product — design

**Date:** 2026-12-07 · **Status:** approved by James (2026-12-07, "Yes" to "Should 0-limit products show for the
distributor? (That would be migration 0116.)") · **Size:** small change — one migration (0116), no screen code.
Changes the 0115 design ([2026-12-01-zero-limit-keeps-existing-orders-design.md](2026-12-01-zero-limit-keeps-existing-orders-design.md)).

## What James asked

2026-12-06: "products are hidden from the shop when the product's pallets per customer is 0. make it visible for
distributor".

## Today (0114 + 0115)

A product whose מקס' הזמנות ללקוח is 0 or empty takes no new orders. `get_orderable_catalog_for_customer` lists it
only to an order that already has it with pallets — on the customer's own list, and on the office's list for that
customer too. Both office screens that order for a customer read the function's staff branch: בשם לקוח, and the
pencil popup on the arrangement board. So the office cannot add such a product for a customer who hasn't ordered it.

## The change (0116)

0115's limit filter moves into the customer branch only. The office's list goes back to what it was before 0114:
every product with picking, fully ordered or not, plus whatever is already on the order it is looking at.

- **Customers:** unchanged. They are offered such a product only when their order already has it with pallets, and
  may keep or lower that line but not raise it (submit_order, 0068; max_orderable_for_customer, 0114).
- **Office:** sees it for every customer and can order it for them — its sends were never held to the number
  (submit_order's staff path). Once it does, that customer sees the line and may keep or lower it (0115).
- **Products with a number above 0:** both lists unchanged.

## Approaches

- **A — move the filter into the customer branch (chosen).** One migration, no screen code: the office screens
  already read the same function, and the caller's role already picks the list.
- **B — a staff-only function, or a parameter.** More code and a second path to keep in step, for the same result.
- **C — show it to the office greyed out, not orderable.** Needs changes in both office screens, and "make it
  visible" doesn't ask for it.

## Builder's calls (mine)

- "Visible" includes ordering: in בשם לקוח and the pencil popup the list is the order form, and the office was never
  held to the number. If James meant see-only, that is approach C, a screen change.
- A line at 0 pallets of such a product shows on the office's list, as every line already on the order did before
  0114, but not on the customer's (0115: a line at 0 pallets doesn't count as ordered).
- No "closed to customers" tag on the office's lists (offered 2026-12-06, not asked for).
- Rollout: it deletes nothing and only widens the office's list, so it may run while a day is open. Dev by hand
  first; live runs it on merge.
