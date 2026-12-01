# מקס' הזמנות ללקוח 0 or empty: the product can't be ordered — design

**Date:** 2026-12-01 · **Status:** approved by James (2026-12-01, "that works for me") · **Size:** small change — one migration (0114) + the Products screen

**Changed the same day (0115):** at the client's request, existing orders are no longer deleted, and a 0 product
stays listed to whoever already ordered it and on the arrangement. See
[2026-12-01-zero-limit-keeps-existing-orders-design.md](2026-12-01-zero-limit-keeps-existing-orders-design.md).

## What James asked

- A product whose מקס' הזמנות ללקוח (`number_of_orders_per_customer`) is 0 doesn't show in the shop.
  Empty means 0. (Today the box can't go below 1, and empty means "no limit".)
- It is hidden from the office too when ordering for a customer: הזמנות (בשם לקוח), and the order popup
  behind the pencil on a board customer card. Both read `get_orderable_catalog_for_customer`.
- No exception for a customer who already ordered it. Instead, when a product's number is changed to 0,
  its orders on the open day are deleted, so they can't be used for arranging.
- A warning popup before that save, only when a day is open.

## Decisions

1. The box accepts 0 and up; an empty box is shown as 0. There is no "no limit" any more: a number at or
   above the stock works as one, because the stock still caps what can be ordered.
2. `get_orderable_catalog_for_customer` leaves out a product whose number is 0 or empty, for customers and
   the office alike.
3. Orders are deleted only when the number **changes** from above 0 to 0 or empty, and only on the day that
   isn't closed. Arrangements attached to those orders go with them (they cascade from the order line).
4. If one of those arrangements is from a closed pick (truck icon), the save is refused with 0089's existing
   message ("הליקוט של המגדל סגור…") and nothing changes. The office reopens the pick, saves, closes again.
5. A customer can't order such a product even from a screen opened before the change:
   `max_orderable_for_customer` reads empty as 0 (a typed 0 already gives 0). The office's on-behalf orders
   are only hidden on screen, not blocked by the server — as today, this limit never blocks the office.
6. The popup shows only when a day is open and the number changes to 0 or empty:
   "יש יום פתוח. שמירת 0 תסתיר את המוצר מהחנות ותמחק את כל ההזמנות שלו ליום הפתוח. להמשיך?"
7. Not changed: live data (empty stays empty and is read as 0), arranging a product's stock by hand on the
   board, and customers are not told their order lost a line.

## Approaches

- **The delete:** a trigger on `product_varieties` (chosen) — covers every save and leaves `save_product`
  untouched. Rejected: inside `save_product` (re-copying a large function for a few lines), or from the
  screen (two steps that can half-happen).
- **Empty = 0:** read empty as 0 where it matters (chosen). Rejected: rewriting the 524 empty products on
  live to 0, which changes every writer for the same result.

## Rollout

- James runs 0114 on dev by hand first; live gets it on merge.
- Before merging, the office types a number for every product that should stay orderable (on 28.11, 10 of
  the 65 products in stock had an empty box). Merge when no day is open.
- Test helpers and seeds that create products must give them a number, or every test product is hidden.
