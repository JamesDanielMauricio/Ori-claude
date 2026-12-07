# The office sees 0-limit products (0116) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A product whose מקס' הזמנות ללקוח is 0 or empty shows on the office's lists for every customer, while customers keep 0115's rule.

**Architecture:** One migration, 0116, re-creates `get_orderable_catalog_for_customer` from 0115's text with one change: the limit filter moves from in front of both branches into the customer branch. The column, save_product and catalog comments are re-stated. No screen code changes; the CI test and five code comments follow the new rule.

**Tech Stack:** Postgres 17 (Supabase), Drizzle journal, Vitest (packages/domain CI tests), embedded-postgres for the local proof (scratchpad, never the hosted projects).

**Spec:** `docs/superpowers/specs/2026-12-07-office-sees-zero-limit-products-design.md`

## Global Constraints

- Never run a migration on dev or live: write the file; James runs it on dev by hand, live runs it on merge.
- 0116 is generated from 0115's text by anchored splices (each must match exactly once); everything else in the function stays byte-for-byte.
- Security definer, `search_path = public` and the function's ACL stay as they are; every security rule keeps its comment (what it allows, what it protects against).
- The journal entry is idx 116, tag `0116_office-sees-zero-limit-products`, `when` after 0115's 1796121182192.
- Files keep the tree's CRLF line endings.

## Review Focus

1. A 0 or empty product with no picking and not on the order: the office's list still leaves it out.
2. A customer's blocked list and product category stay customer-only filters; the office's list ignores them, as before.
3. A backoffice caller with no `p_customer_company_id`, and a customer passing one (FORBIDDEN), behave as before.
4. Prices on both lists are unchanged (the 0072 rules).
5. A customer who was given such a product by the office may keep or lower that line, not raise it, and is refused a raise in a send that also changes other lines.

---

### Task 1: Migration 0116 and its local proof

**Files:**
- Create: `packages/db/migrations/0116_office-sees-zero-limit-products.sql`
- Modify: `packages/db/migrations/meta/_journal.json` (append idx 116)
- Proof (scratchpad, not committed): embedded Postgres 17 with every journal migration but 0047 and 0106 (pg_cron/Vault), templates at 0115 and at 0116.

**Interfaces:**
- Consumes: 0115's `get_orderable_catalog_for_customer(p_trading_day_id uuid, p_customer_company_id uuid default null)`; signature and result columns unchanged.
- Produces: the same function with the office branch free of the limit filter.

- [ ] **Step 1: Write the proof's scenarios** (expected lists worked out in JS from the seeded rows): products with limits 5, 0 and empty, all picked; a 0-limit product not picked; customer A has the 0 product with 2 pallets and the empty one at 0 pallets; customer B has nothing.
  - Office list for B: the 5, the 0 and the empty product; not the unpicked one.
  - Office list for A: the 5, the 0 and the empty product (the 0-pallet line counts here).
  - A's own list: the 5 and the 0 product. B's own list: the 5 only.
  - Office sends the empty product to B; B's own list then shows it; B may lower it, not raise it.
- [ ] **Step 2: Run against the 0115 template.** Expected: the office-list checks FAIL; every customer check passes.
- [ ] **Step 3: Generate 0116** from 0115's text with anchored splices; append the journal entry.
- [ ] **Step 4: Run against the 0116 template.** Expected: all checks pass, twice in a row.
- [ ] **Step 5: Mutants**, each must be caught: the filter left on both branches; the filter dropped everywhere; the customer exception (`dop.pallets_ordered > 0`) dropped; the office branch without `dop.id is not null`.
- [ ] **Step 6: Fingerprint** 0115 vs 0116: only the catalog's body and the three comments differ; `prosecdef`, `proconfig`, `proacl` equal.

### Task 2: CI test, comments and docs

**Files:**
- Modify: `packages/domain/src/customer/customer.test.ts` (the 0114/0115 describe)
- Modify comments: `packages/db/src/schema/product-variety.ts`, `packages/domain/src/reference-data/schemas.ts`, `packages/domain/src/lifecycle-engine/test-helpers.ts`, `apps/web/src/components/reference-data/product-catalog/variety-columns.tsx`, `apps/web/src/components/reference-data/product-catalog/catalog-form.tsx`
- Modify: `docs/superpowers/specs/2026-12-01-zero-limit-keeps-existing-orders-design.md` (a "changed by 0116" note)

- [ ] **Step 1:** In the 0115 test, split the list checks: each customer's own list as today; both office lists contain the 5, the 0 and the empty product. Rename it "(migrations 0115, 0116)".
- [ ] **Step 2:** Re-state the five comments (office sees it for every customer, 0116).
- [ ] **Step 3:** Typecheck packages/domain and apps/web. Expected: clean. (The domain test itself runs in CI, which has a database.)

### Task 3: Checks and hand-off

- [ ] **Step 1:** Web suite (`npx vitest run --no-file-parallelism`, apps/web), db tests (journal integrity), domain schema tests, typecheck and lint. Expected: all pass.
- [ ] **Step 2:** Hand-off to James: "dev, then live" — run 0116 on dev by hand; live runs it on merge. Verify dev read-only afterwards (catalog body md5 = file, definer, search_path, comments).
