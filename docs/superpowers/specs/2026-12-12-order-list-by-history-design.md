# Order screens: products sorted by what the customer orders most — design

**Date:** 2026-12-12 · **Status:** approved by James (2026-12-12, "sounds right") · **Size:** small change, website only
**Branch:** `feat/order-list-by-history-2026-12-12` (from `main` 2b5a361)

## 1. Why

The client, via James (2026-12-12): "customers and distributors will see available products to order sorted based
on what that customer orders the most over the last 30 days in average so they don't have to scroll down through
all available products".

Most customers order the same handful of products every day, out of hundreds in the shop.

## 2. What it does (as approved)

On every screen that uses the order list — the customer's own order screen, בשם לקוח, and the pencil popup on
סידור (one shared editor, `OrderLinesEditor`) — the product families come in this order:

1. Families already in today's order (as before), most-ordered first.
2. Families this customer ordered in the 30 days before the order's day, highest average pallets per day first.
3. Everything else, A→Z (as before).

- **Average** = total pallets ordered over the 30 calendar days before the order's day ÷ 30. *(Ranking by it is the
  same as ranking by total pallets.)* By pallets, not by how often (James accepted this call).
- **Inside a family**, varieties follow the same 30-day ranking, then A→Z.
- **Who counts:** every line of this customer's orders on those days with pallets above 0, including lines the office
  entered on their behalf.
- **Nothing new on screen:** no numbers, no labels; only the order changes.
- **No jumping:** the history is read once when the screen opens (not on every live update), and the list waits for
  it, so it never reorders under someone typing.
- **Failure:** if the history can't be read, the list shows the old order right away; ordering still works.

## 3. Approaches

- **A, read the history in the browser and sort there (chosen).** Customers may already read their own order lines
  (RLS `daily_order_products_select_own`), the office reads all. No database change, no migration.
- **B, a new database function returning per-product averages.** Sends less data, but needs a migration on dev and
  live for a few kilobytes per screen open. Not chosen.

## 4. Non-goals and anti-goals

- **Non-goals:** showing the averages; changing the confirmation popup's order; opening families automatically.
- **Anti-goals:** the list moving while someone types; a slow or failed history read blocking the order screen.

## 5. Left to the builder

- The history read follows `arrangement-history-query.ts`: the window's trading days first, then the order lines,
  paged (`max_rows`), ordered by id, kept out of live refresh (`meta.liveRefresh: false`), no retries.
- The customer's own screen already passes the day's date; office screens read it by the day's id (one small read).
