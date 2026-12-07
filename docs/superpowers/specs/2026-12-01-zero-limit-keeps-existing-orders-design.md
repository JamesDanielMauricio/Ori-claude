# מקס' הזמנות ללקוח 0: existing orders stay — design

**Date:** 2026-12-01 · **Status:** approved by James (2026-12-01, "go with A") · **Size:** small change — one
migration (0115) + removing the Products-screen warning. Changes the 0114 design
([2026-12-01-zero-order-limit-hides-product-design.md](2026-12-01-zero-order-limit-hides-product-design.md)).

**Changed 2026-12-07 (0116):** at James's request, the office's lists (בשם לקוח and the arrangement's pencil popup)
show a 0 or empty product for every customer again, and the office may order it for them; customers keep this
design's rule. See [2026-12-07-office-sees-zero-limit-products-design.md](2026-12-07-office-sees-zero-limit-products-design.md).

## What James asked (from the client)

"When the distributor changes the 'number of orders per customer' to 0, those who already made an order can still
see the products and should not be hidden on the arrangement."

So 0 (or an empty box) now means "no new orders", not "cancel the orders". Like a dish taken off the menu: tables
that already ordered it still get it, nobody new can order it.

## Decisions

1. Changing the number to 0 or empty deletes nothing. 0114's trigger and its function are dropped, so the open
   day's order lines and the arrangements made from them stay. (The closed-pick refusal on that save goes with it:
   nothing is removed any more.)
2. `get_orderable_catalog_for_customer` lists a 0/empty product to an order that already has it **with pallets**:
   the customer's own list, and the office's list for that customer (בשם לקוח, and the pencil popup on the
   arrangement board). Nobody else is offered it. This is needed anyway: every send replaces the whole order, so a
   line whose product the screen didn't list would be dropped by the next send.
3. That customer may keep or lower their amount, not raise it (James chose option A). It already works this way:
   `max_orderable_for_customer` reads empty as 0 (0114), `submit_order` checks only a raise against it (0068), and
   the order screen offers up to the saved amount (`orderLimit`). No change there.
4. The office can still change any customer's amount, as before: its sends were never limited by this number.
5. The Products screen's warning popup goes, since nothing is deleted any more. The box still takes 0, and the list
   still shows an empty box as 0.
6. Unchanged: empty = 0, so the 524 empty-box live products stay closed to new orders. The board's arranging views
   never read the limit.

My call: a line at 0 pallets (one kept only because an arrangement points at it) doesn't count as "already
ordered". Its customer has nothing on order and couldn't order more, so the product isn't listed to them.

## Approaches

- **Chosen:** a new migration, 0115, that re-creates the catalog function (0114's copy with the exception added)
  and drops the trigger and its function. 0114 has already run on dev and live, so it can't be edited.
- **Rejected:** changing only the screens. The function decides what every screen lists, so a screen-only change
  would still let the customer's next send drop the line.

## Rollout

James runs 0115 on dev by hand first; live gets it on merge. It deletes nothing and only widens what is listed, so
it can run while a day is open. Safe to run again.
