# Order list sorted by 30-day history — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On every order screen (OrderLinesEditor), list families and varieties by the customer's average daily pallets over the 30 days before the order's day.

**Architecture:** A pure sort (`groupCatalogForBrowsing(rows, usage?)`) takes a map variety id → average daily
pallets. A new module reads that map from the customer's past order lines (window days → lines, paged), exposed as
`customerQueries.orderUsage`, kept out of live refresh and not retried. The editor waits for it (or its failure)
before showing the list.

**Tech Stack:** React 19, TypeScript, TanStack Query, supabase-js, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-order-list-by-history-design.md`

## Global Constraints

- Window: trading days with `trade_date >= D − 30 days` and `< D` (D = the order's day). Average = Σ pallets_ordered ÷ 30.
- Only lines with `pallets_ordered > 0`. Customer's own session: no company filter (RLS scopes it). Office: filter to the customer.
- Order: today's-order families first (unchanged rule, keyed off server rows), then by family average (Σ of its varieties), then A→Z; varieties by average, then existing order.
- No database change. Nothing new on screen. Files are CRLF: edit with Edit.

## Review Focus

- More than 1000 history lines (Supabase max_rows) → every page read, ordered by id (Task 2 test).
- No trading days in the window (new customer / first days) → empty map, no lines query (Task 2 test).
- History has a variety no longer in today's shop → ignored, nothing breaks (Task 1 test).
- The history read fails → the list shows at once in the old order (Task 2: `retry: false`; browser check).
- The customer's own session sends no company filter; the office's does (Task 2 test).

---

### Task 1: the sort

**Files:**
- Modify: `apps/web/src/components/customer/catalog-grouping.ts` (`groupCatalogForBrowsing`)
- Create: `apps/web/src/components/customer/catalog-grouping.test.ts`

**Interfaces:**
- Produces: `groupCatalogForBrowsing(rows: CatalogRow[], usage?: ReadonlyMap<string, number>): FamilyGroup[]`.
  No `usage` (or empty) = today's behaviour exactly.

- [ ] **Step 1: failing tests** (`describe("groupCatalogForBrowsing")`):
  - no usage → today's-order families first, then A→Z (pins the old rule);
  - usage → families with an order today first; then by family average (sum of its varieties) high→low; families with no usage A→Z last;
  - within the today's-order band, by family average too;
  - varieties inside a family by average high→low, ties keep the incoming (A→Z) order;
  - a usage entry for a variety not in `rows` is ignored.
- [ ] **Step 2:** `node node_modules/vitest/vitest.mjs run src/components/customer/catalog-grouping.test.ts` (cwd apps/web) → FAIL.
- [ ] **Step 3:** implement (stable sorts over groupCatalogByFamily's A→Z output).
- [ ] **Step 4:** re-run → PASS.

### Task 2: read the history and use it on every order screen

**Files:**
- Create: `apps/web/src/components/customer/order-usage.ts`, `apps/web/src/components/customer/order-usage.test.ts`
- Modify: `apps/web/src/lib/queries/customer.ts` (add `orderUsage`), `apps/web/src/components/customer/order-lines-editor.tsx`
- Modify: `docs/UAT_CHECKLIST.md` (one item)

**Interfaces:**
- Consumes: Task 1's `groupCatalogForBrowsing(rows, usage)`.
- Produces: `USAGE_DAYS = 30`;
  `averageDailyPallets(lines: { product_variety_id: string; pallets_ordered: number }[]): Map<string, number>`;
  `readOrderUsage(supabase, { tradingDayId: string; tradeDate?: string; customerCompanyId?: string }): Promise<Map<string, number>>`;
  `customerQueries.orderUsage(tradingDayId, tradeDate?, customerCompanyId?)` — key `["customer","order-usage",tradingDayId, customerCompanyId ?? "self"]`, `meta: { liveRefresh: false }`, `retry: false`, `staleTime: 5 min`.

Reads in `readOrderUsage`: (1) only when `tradeDate` is missing, `trading_days.trade_date` by id; (2) `trading_days` ids with
`trade_date` in the window; (3) when (2) is non-empty, `daily_order_products` select
`id, product_variety_id, pallets_ordered, daily_orders!inner(trading_day_id, customer_company_id)`,
`.in("daily_orders.trading_day_id", ids)`, `.gt("pallets_ordered", 0)`, office only
`.eq("daily_orders.customer_company_id", id)`, `.order("id")`, paged with `fetchAllRows` (lib/fetch-all-rows.ts).

- [ ] **Step 1: failing tests** (`order-usage.test.ts`, a small fake client recording table, filters and ranges):
  - `averageDailyPallets` sums per variety ÷ 30 (e.g. 3 + 1.5 → 0.15);
  - window: `gte trade_date D−30`, `lt trade_date D` (D = 2026-12-12 → 2026-11-12);
  - reads the day's date by id only when `tradeDate` is not given;
  - no window days → empty map, no `daily_order_products` read;
  - own session: no `daily_orders.customer_company_id` filter; office: `eq` to the customer;
  - 2,500 lines at max_rows 1000 → three ranges, ordered by `id`, all counted.
- [ ] **Step 2:** run `src/components/customer/order-usage.test.ts` → FAIL.
- [ ] **Step 3:** implement `order-usage.ts`, `customerQueries.orderUsage`; editor: `useQuery(customerQueries.orderUsage(tradingDayId, tradeDate, customerCompanyId))`, skeleton while `usageQuery.isLoading` (as for the catalog), `groupCatalogForBrowsing(orderRows, usageQuery.data)`; UAT item.
- [ ] **Step 4:** both test files PASS; whole web suite, `tsc --noEmit`, `eslint .` clean.
- [ ] **Step 5:** browser check of the built app vs a fake backend (customer screen + בשם לקוח: order matches the fake history; failed history read → old order, no wait), light + dark, phone.
- [ ] **Step 6:** commit only when James asks.
