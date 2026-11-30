# Zero Order Limit Hides a Product — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A product whose מקס' הזמנות ללקוח is 0 or empty can't be ordered by anyone. Changing a product's number to 0 deletes its orders on the open day. The Products screen accepts 0 and warns before such a save.

**Architecture:** One migration (0114) does three things. It re-creates `get_orderable_catalog_for_customer` with one extra condition, and `max_orderable_for_customer` reading empty as 0. It also adds a trigger on `product_varieties` that deletes the open day's order lines when the number changes to 0 or empty; their arrangements cascade, and 0089's closed-pick rule still refuses the save. On the web, the domain save check allows 0, the box accepts 0 and shows empty as 0, and a pure helper decides when the Products screen shows the warning popup.

**Tech Stack:** Postgres/Supabase migrations run by Drizzle (`packages/db`), domain tests in `packages/domain` (they need a real Supabase stack, so they run in CI only), React 19 + Vite + vitest (`apps/web`).

**Spec:** `docs/superpowers/specs/2026-12-01-zero-order-limit-hides-product-design.md`

## Global Constraints

- A product can be ordered only when `coalesce(number_of_orders_per_customer, 0) > 0`. Empty (null) counts as 0.
- It is hidden in `get_orderable_catalog_for_customer` for customers and for staff ordering on a customer's behalf, with no exception for a product already on the order.
- The delete runs only when the number changes from above 0 to 0 or empty, only on a day whose phase isn't `closed`, and only for that product's `daily_order_products` rows. Their `arrangement_records` go by the existing ON DELETE CASCADE.
- 0089's closed-pick refusal (P0010) must still fire. Never bypass it.
- The customer's server-side block comes from `max_orderable_for_customer`. `save_product`, `submit_order` and the arranging functions are not changed, and the staff path of `submit_order` stays unblocked.
- Popup text, exactly: `יש יום פתוח. שמירת 0 תסתיר את המוצר מהחנות ותמחק את כל ההזמנות שלו ליום הפתוח. להמשיך?` It shows only when a day isn't closed, the stored number is above 0, and the form's number is 0 or empty.
- No live data is rewritten.
- Test fixtures that tests expect to be orderable get `number_of_orders_per_customer = 9999`, the most one order line can hold (0109). That is "no limit" in practice, so existing tests behave as before.
- Never run a migration. James runs 0114 on dev, and live applies it on merge. Never type the migrate script's name in a shell command (a deny rule matches it).
- Every `security definer`/`security invoker` choice, `revoke` and `grant` has a comment above it saying what it allows and what it protects against.
- Working-tree files are CRLF: change existing files with Edit, never `sed -i`.
- Shell: Git Bash, repo root `"/d/Downloads/Downloads/Ori main"`, use `pnpm.cmd`. Check `git status` before every commit. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nothing is pushed without James's word.

## Review Focus

1. The board's price dialog (`price-edit-dialog.tsx`) re-sends the stored number with every price save. A product at 5 must keep its orders when only its price changes. Pinned by Task 1 test 2: a save with the same number deletes nothing.
2. Clearing the box, typing "0" and typing "0.0" must all count as 0 for the popup, and "1" must not. Pinned by Task 2's helper tests.
3. No open day: no popup, and nothing is deleted. Pinned by Task 2's helper test, and by Task 1 test 2: a closed day's line survives.
4. A save refused with P0010 must change nothing: the product keeps its number and version, and the order lines and arrangements stay. The toast shows the Hebrew message. Pinned by Task 1 test 3 and Task 2's `errorMessage` test.
5. A new product saved with an empty box: no popup, because nothing can have been ordered, and it starts hidden. Pinned by Task 2's helper test.

---

### Task 1: The database (0114)

**Files:**
- Create: `packages/db/migrations/0114_zero-order-limit-hides-product.sql`
- Modify: `packages/db/migrations/meta/_journal.json` (append idx 114)
- Modify: `packages/db/src/schema/product-variety.ts:30-37` (comment: empty counts as 0)
- Modify: `packages/domain/src/lifecycle-engine/test-helpers.ts` (`createTestGrowerWithProduct`)
- Modify: `packages/domain/src/reference-data/test-helpers.ts` (`createTestProductVariety`)
- Modify: `packages/domain/src/grower/test-helpers.ts` (`addGrowerProduct`)
- Modify: `packages/db/scripts/seed-dev.ts:232-242`
- Test: `packages/domain/src/customer/customer.test.ts` (new `describe`, CI only)
- Scratchpad, not committed: the local proof

**Interfaces:**
- Produces: `public.get_orderable_catalog_for_customer(uuid, uuid)`: same signature and columns, with rows only for products whose number is above 0.
- Produces: `public.max_orderable_for_customer(uuid, uuid, uuid)`: same signature; an empty number gives 0.
- Produces: the trigger function `public.delete_open_day_orders_when_order_limit_zeroed()` and the trigger `product_varieties_zero_limit_deletes_open_day_orders`.
- Produces: `export const ORDERABLE_TEST_LIMIT = 9999` in `lifecycle-engine/test-helpers.ts`. Both fixtures gain the option `numberOfOrdersPerCustomer?: number | null`, which defaults to it; pass `null` for an empty box.

- [ ] **Step 1: Branch and commit the docs**

Run `git switch -c feat/zero-order-limit-2026-12-01`, then commit the spec and this plan: `docs: zero order limit hides a product — design and plan`.

- [ ] **Step 2: Give the fixtures a number**

- `createTestGrowerWithProduct` and `createTestProductVariety` insert `numberOfOrdersPerCustomer: options.numberOfOrdersPerCustomer === undefined ? ORDERABLE_TEST_LIMIT : options.numberOfOrdersPerCustomer`.
- `addGrowerProduct` inserts `ORDERABLE_TEST_LIMIT`.
- `seed-dev.ts` gives every seeded variety `numberOfOrdersPerCustomer: 9999`.
- Each change gets one comment line: since 0114, a product with no number can't be ordered.

- [ ] **Step 3: Write the domain tests**

Add `describe("a product with no order limit (migration 0114)")` inside the file's main `describe`, using its helpers (`createOpenTestDay`, `createTestCustomer`, `signedInCustomer`, `pickLine`). New imports: `arrangementRecords`, `dailyArrangements` (`@ori/db/schema`); `createTestArrangementRecord`, `getPickProductLine`, `ORDERABLE_TEST_LIMIT` (`@ori/domain/lifecycle-engine/testing`); `saveProductInputSchema`, `toSaveProductRpcArgs` (`@ori/domain/reference-data`). At the top of the `describe`, declare two helpers:

- `helpersFor(dayId: string, customerCompanyId: string)` returns `{ listed, send, saved }`. These are the 0072 test's three helpers (`customer.test.ts:1587-1605`), bound to that day and customer.
- `saveLimit(varietyId: string, limit: number | null)`: reads the stored row with `db` and calls `admin.client.rpc("save_product", toSaveProductRpcArgs(saveProductInputSchema.parse({…})))`. It maps every stored column to the schema's fields (numerics through `Number`, nulls kept), sets `numberOfOrdersPerCustomer: limit` and `expectedVersion: row.version`, and returns `{ error }`.

Order lines and arrangement records are inserted directly: `createTestOrderProductLine(dayId, customerCompanyId, varietyId, pallets)` returns the line, `getPickProductLine(pick.id, varietyId)` gives the pick line, and `db.insert(dailyArrangements).values({ tradingDayId })` makes the day's arrangement row. Push each day's cleanup last, as the file's note explains.

Test 1: `get_orderable_catalog_for_customer and submit_order (migration 0114): a product whose limit is 0 or empty is listed to no one, even when it is on the order, and a customer can't order it; staff still can through the API`
- Setup: `limited`, `zero` and `empty` are `createTestGrowerWithProduct()` calls; set `zero` to 0 and `empty` to null with `db.update`. Use an open day, `pickLine` 10 for each, one customer (`client` is their sign-in), and `h = helpersFor(day.id, customer.companyId)`. Add `createTestOrderProductLine(day.id, customer.companyId, zero.varietyId, 2)`.

```ts
expect(await h.listed(client)).toContain(limited.varietyId);
expect(await h.listed(client)).not.toEqual(expect.arrayContaining([zero.varietyId]));
expect(await h.listed(client)).not.toEqual(expect.arrayContaining([empty.varietyId]));
// the same three for h.listed(admin.client, customer.companyId)
const refused = await h.send(client, [[limited.varietyId, 1], [empty.varietyId, 1]]);
expect(refused.error?.code).toBe(CUSTOMER_ERROR_CODES.INVALID_INPUT);
expect(await h.saved(limited.varietyId)).toBeNull(); // the whole send was refused
expect((await h.send(admin.client, [[empty.varietyId, 1]], customer.companyId)).error).toBeNull();
expect(await h.saved(empty.varietyId)).toBe("1.00");
```

Test 2: `save_product (migration 0114): changing a product's limit from a number to 0 or empty deletes its order lines on the open day, with their arrangements; a closed day, an unchanged limit and other products keep theirs`
- Setup: `p`, `q` and `r` from `createTestGrowerWithProduct()`.
- A closed day `createTestTradingDay({ initiatedByUserId: admin.userId, tradeDate: "2001-01-02", phase: "closed" })` with a line for `p` of 4.
- An open day with `pickLine` 10 for each product, a `daily_arrangements` row, and the customer's lines: p 3, q 2, r 1.
- `record` = `createTestArrangementRecord` from p's pick line to p's order line, quantity 3.
- `open = helpersFor(day.id, customer.companyId)`, `closed = helpersFor(closedDay.id, customer.companyId)`.

```ts
expect((await saveLimit(q.varietyId, ORDERABLE_TEST_LIMIT)).error).toBeNull(); // unchanged number
expect(await open.saved(q.varietyId)).toBe("2.00");
expect((await saveLimit(p.varietyId, 0)).error).toBeNull();
expect(await open.saved(p.varietyId)).toBeNull();
expect(await db.select().from(arrangementRecords).where(eq(arrangementRecords.id, record.id))).toEqual([]);
expect(await open.saved(q.varietyId)).toBe("2.00");
expect(await closed.saved(p.varietyId)).toBe("4.00");
// put a new p line of 1 on the open day directly, then 0 → empty:
expect((await saveLimit(p.varietyId, null)).error).toBeNull();
expect(await open.saved(p.varietyId)).toBe("1.00");
expect((await saveLimit(r.varietyId, null)).error).toBeNull(); // number → empty
expect(await open.saved(r.varietyId)).toBeNull();
```

Test 3: `save_product (migration 0114): a closed pick blocks it — the save is refused with P0010 and nothing changes; after the pick is reopened it goes through`
- Setup: `p`, an open day, `pickLine` 10 (keep the pick), a `daily_arrangements` row, the customer's line of 3, an arrangement record of 3, and `h = helpersFor(day.id, customer.companyId)`. Then `db.update(dailyPicks).set({ status: "closed" })` on that pick.

```ts
expect((await saveLimit(p.varietyId, 0)).error?.code).toBe("P0010");
// stored row: numberOfOrdersPerCustomer ORDERABLE_TEST_LIMIT, version unchanged
expect(await h.saved(p.varietyId)).toBe("3.00"); // and the record is still there
// db.update(dailyPicks).set({ status: "submitted" }), then:
expect((await saveLimit(p.varietyId, 0)).error).toBeNull();
expect(await h.saved(p.varietyId)).toBeNull(); // and the record is gone
```

These need a real Supabase stack, so they run in CI only. Step 4 is the local proof.

- [ ] **Step 4: Build the local proof and watch it fail at 0113**

Make a `zero-limit/` folder in this session's scratchpad (`C:\Users\JAMESD~1\AppData\Local\Temp\claude\94616838bbf90b1a\ef72dfef-fbd3-4f2d-8281-f3f60d5be926\scratchpad`). Install `embedded-postgres@17.11.0-beta.19 pg@8` there, and follow the recipe in the memory file `verify-migrations-with-pglite.md`:
- Supabase platform stubs, then every journal migration (skip 0047). Stub whatever else a migration needs from the platform as a no-op; never edit a migration.
- One template database at 0113 (BEFORE) and one with 0114 added (AFTER). Every scenario gets a fresh `create database … template …`.
- Run as the real roles: `set local role authenticated` plus `request.jwt.claim.sub` of an office or customer profile.

Scenarios:
1. Tests 1–3 above.
2. An office user's direct `update public.product_varieties set number_of_orders_per_customer = 0`, not through `save_product`, deletes the same way.
3. The delete also happens on a `shop_closed` day.
4. Products with a number above 0 get the same catalog rows and the same `max_orderable_for_customer` before and after, row by row, from a fixed seed. Work out the expected values in JS, not SQL.

Expected at BEFORE: the hide, delete and refusal scenarios fail; scenario 4 passes.

- [ ] **Step 5: Write 0114**

- **Header:** why (James, 2026-12-01: a product with 0 or empty can't be ordered by customers or by the office for them; changing the number to 0 deletes the open day's orders so they can't be used for arranging). Then what changes (the three parts below). Then rollout: dev by hand first, live on merge; before merging, the office types a number for every product that should stay orderable (on 28.11, 10 of the 65 products in stock had none); merge when no day is open; safe to run again.
- **Part 1:** `get_orderable_catalog_for_customer`, copied verbatim from 0100 (`0100_price-type-enum.sql:527-688`). The only change is wrapping the WHERE: `where coalesce(pv.number_of_orders_per_customer, 0) > 0 and ( … 0100's two branches … )`. Its comment says this is a filter on what is offered, for customers and staff alike, with no exception for a line already on the order (0114 deletes those when the number is changed).
- **Part 2:** `max_orderable_for_customer`, copied from `0042_customer-order-cap.sql:151-191`, with `coalesce(pv.number_of_orders_per_customer, 0)::numeric` inside `least`. Rewrite its `comment on function`: an empty number counts as 0, so a customer can't order the product (0114). Keep the SECURITY comment about `security definer`. Re-grant nothing: `create or replace` keeps 0076's ACL.
- **Part 3:** the trigger:

```sql
create or replace function public.delete_open_day_orders_when_order_limit_zeroed()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.daily_order_products dop
  using public.daily_orders o, public.trading_days td
  where dop.daily_order_id = o.id
    and o.trading_day_id = td.id
    and td.phase <> 'closed'
    and dop.product_variety_id = new.id;
  return new;
end;
$$;
-- …
create trigger product_varieties_zero_limit_deletes_open_day_orders
  after update of number_of_orders_per_customer on public.product_varieties
  for each row
  when (coalesce(old.number_of_orders_per_customer, 0) > 0
        and coalesce(new.number_of_orders_per_customer, 0) = 0)
  execute function public.delete_open_day_orders_when_order_limit_zeroed();
```

Its SECURITY comment explains:
- `security invoker` lets the delete run only with the saver's own row access. Only the office may change a product (`product_varieties_write_backoffice`) and delete order lines (`daily_order_products_write_backoffice`). So the trigger can't become a way for anyone else to delete orders.
- The cascade to `arrangement_records` passes through 0089's trigger, which refuses a closed pick's arrangement (P0010). That is kept on purpose: the grower's closing WhatsApp already describes it, and the error rolls the whole save back.

Also add `revoke execute … from public, anon, authenticated, service_role` with its comment (as 0089 does), `drop trigger if exists` before the create, and `comment on function`.

- [ ] **Step 6: Journal entry**

Append `{ "idx": 114, "version": "7", "when": <Date.now() when written>, "tag": "0114_zero-order-limit-hides-product", "breakpoints": true }` with Edit. Without it, Drizzle silently never runs the file. Also update the comment in `product-variety.ts`.

- [ ] **Step 7: Run the local proof at 0114, with mutants**

Expected: every scenario passes at AFTER. Each mutant (a string replace on 0114's text) turns at least one scenario red:
- (a) drop the catalog condition
- (b) drop the `coalesce` in `max_orderable_for_customer`
- (c) drop `td.phase <> 'closed'`
- (d) drop the `old … > 0` half of WHEN
- (e) WHEN `new.number_of_orders_per_customer is null` (misses a typed 0)

- [ ] **Step 8: Checks**

Run: `pnpm.cmd --filter @ori/db exec vitest run scripts/lib/journal-integrity.test.ts`, `pnpm.cmd --filter @ori/domain typecheck`, `pnpm.cmd --filter @ori/db typecheck`
Expected: PASS; typecheck clean.

- [ ] **Step 9: Commit**: `feat(db): a product with no order limit can't be ordered, and zeroing it deletes the open day's orders (0114)`

---

### Task 2: The Products screen and the save check

**Files:**
- Modify: `packages/domain/src/reference-data/schemas.ts:178-181`
- Test: `packages/domain/src/reference-data/schemas.test.ts`
- Modify: `apps/web/src/lib/error-message.test.ts:76-80`
- Modify: `apps/web/src/components/reference-data/product-catalog/catalog-form.tsx` (the `FormState` comment and a new helper)
- Create: `apps/web/src/components/reference-data/product-catalog/catalog-form.test.ts`
- Modify: `apps/web/src/components/reference-data/product-catalog/catalog-dialogs.tsx`
- Create: `apps/web/src/components/reference-data/product-catalog/catalog-dialogs.test.tsx`
- Modify: `apps/web/src/components/reference-data/product-catalog/variety-columns.tsx:327-350`
- Modify: `apps/web/src/components/reference-data/product-catalog-screen.tsx` (around `handleSave` at :282 and the dialogs at :505)

**Interfaces:**
- Produces: `zeroLimitNeedsWarning(saved: ProductVariety | null, form: FormState, dayOpen: boolean): boolean`
- Produces: `ZeroLimitWarningDialog({ open, pending, onClose, onConfirm }: { open: boolean; pending: boolean; onClose: () => void; onConfirm: () => void })`
- Consumes: `useOpenTradingDay()` from `@/lib/trading-day-view`. Its `data` is the day that isn't closed, or null.

- [ ] **Step 1: Write the failing tests**

`schemas.test.ts`, a new `describe("save_product args: the order limit (migration 0114)")` with the same `product` object as the price-type block:

```ts
it("accepts 0 and empty, refuses a negative or fractional limit", () => {
  expect(parse({ numberOfOrdersPerCustomer: 0 }).success).toBe(true);
  expect(parse({ numberOfOrdersPerCustomer: null }).success).toBe(true);
  expect(parse({ numberOfOrdersPerCustomer: -1 }).success).toBe(false);
  expect(parse({ numberOfOrdersPerCustomer: 1.5 }).success).toBe(false);
  expect(argsFor({ numberOfOrdersPerCustomer: 0 }).p_number_of_orders_per_customer).toBe(0);
});
```

`error-message.test.ts`: the `numberOfOrdersPerCustomer: 0` case becomes `-1`, with the same expected text. Add:

```ts
const closedPick = "הליקוט של המגדל סגור (סמל המשאית). כדי לשנות את הסידור שלו, פתחו את הליקוט מחדש.";
expect(errorMessage({ code: "P0010", message: closedPick })).toBe(closedPick);
```

`catalog-form.test.ts`. Let `row = { ...blankRow("f"), id: "v1", number_of_orders_per_customer: 5, version: 1 }` and `withLimit = (text: string) => ({ ...toFormState(row), numberOfOrdersPerCustomer: text })`.

```ts
it("warns when a stored number becomes 0 or empty while a day is open", () => {
  for (const text of ["", "0", "0.0"]) expect(zeroLimitNeedsWarning(row, withLimit(text), true), text).toBe(true);
});
it("does not warn with no day open, a number above 0, a limit already 0 or empty, or a new product", () => {
  expect(zeroLimitNeedsWarning(row, withLimit("0"), false)).toBe(false);
  expect(zeroLimitNeedsWarning(row, withLimit("1"), true)).toBe(false);
  expect(zeroLimitNeedsWarning({ ...row, number_of_orders_per_customer: 0 }, withLimit(""), true)).toBe(false);
  expect(zeroLimitNeedsWarning({ ...row, number_of_orders_per_customer: null }, withLimit("0"), true)).toBe(false);
  expect(zeroLimitNeedsWarning(null, withLimit(""), true)).toBe(false);
});
```

`catalog-dialogs.test.tsx`: mock `@/components/ui/dialog` exactly as `order-reminder-confirm-dialog.test.tsx` does.

```ts
it("warns that saving 0 hides the product and deletes the open day's orders, with ביטול and המשך", () => {
  const html = render({ open: true, pending: false });
  expect(html).toContain('data-open="true"');
  expect(html).toContain("<h2>הסתרת המוצר מהחנות</h2>");
  expect(html).toContain("יש יום פתוח. שמירת 0 תסתיר את המוצר מהחנות ותמחק את כל ההזמנות שלו ליום הפתוח. להמשיך?");
  expect(html).toMatch(/<button[^>]*>ביטול<\/button>/);
  expect(html).toMatch(/<button[^>]*>המשך<\/button>/);
});
it("is closed when not open", () => expect(render({ open: false, pending: false })).toContain('data-open="false"'));
```

- [ ] **Step 2: Run them and see them fail**

Run the schema test with a config outside the repo, as the memory file `domain-schema-tests-without-db.md` explains (`pnpm.cmd exec vitest run --config <scratchpad config> --root .` from `packages/domain`). Then run `pnpm.cmd --filter @ori/web exec vitest run src/lib/error-message.test.ts src/components/reference-data/product-catalog/catalog-form.test.ts src/components/reference-data/product-catalog/catalog-dialogs.test.tsx`.
Expected: the schema test fails on 0, and the two new web files fail because the helper and the dialog don't exist yet. `error-message.test.ts` already passes: its changes pin behaviour that must not break.

- [ ] **Step 3: Implement**

- `schemas.ts`: `numberOfOrdersPerCustomer: z.number().int().min(0).nullable()`. Comment: 0 or null (an empty box) means the product can't be ordered and is hidden from every order screen (0114); otherwise it's the customer's per-line ceiling.
- `catalog-form.tsx`: the `FormState` comment says an empty string counts as 0 (0114). Add `zeroLimitNeedsWarning`: true only when `dayOpen`, `saved` exists, `(saved.number_of_orders_per_customer ?? 0) > 0`, and `Number(form.numberOfOrdersPerCustomer || "0") === 0`. One comment line: it warns exactly when the save will delete orders.
- `catalog-dialogs.tsx`: `ZeroLimitWarningDialog`, shaped like `DeleteVarietyDialog`. Title `הסתרת המוצר מהחנות`, the exact text in a `<p>`, then `ביטול` (secondary) and `המשך` (danger, disabled while pending, `שומר…` while pending).
- `variety-columns.tsx`: the list shows `row.number_of_orders_per_customer ?? 0`. The box gets `min={0}` and `placeholder="0"`. Replace the "1, not 0" comment and "Empty means uncapped": 0 or empty means the product can't be ordered (0114).
- `product-catalog-screen.tsx`:
  - `const openDayQuery = useOpenTradingDay();` and `const [zeroLimitWarningOpen, setZeroLimitWarningOpen] = useState(false);`.
  - Move today's two `handleSave` lines into `save()`. `handleSave` opens the warning when `zeroLimitNeedsWarning(selected, form, openDayQuery.data != null)` is true, and otherwise calls `save()`.
  - Render `<ZeroLimitWarningDialog open={zeroLimitWarningOpen} pending={saving} onClose={…} onConfirm={…} />` next to `DeleteVarietyDialog`. `onConfirm` closes it, then calls `save()`.

- [ ] **Step 4: Run the tests, typecheck and lint**

Run: the commands from Step 2, then `pnpm.cmd --filter @ori/web typecheck`, `pnpm.cmd --filter @ori/web lint`, `pnpm.cmd --filter @ori/domain typecheck`
Expected: all pass.

- [ ] **Step 5: Commit**: `feat(web): מקס' הזמנות ללקוח takes 0, shows empty as 0, and warns before a 0 deletes the open day's orders`

---

### Task 3: Check the branch and hand it over

- [ ] **Step 1: Static checks**

Run: `pnpm.cmd --filter @ori/web test`, `pnpm.cmd typecheck`, `pnpm.cmd lint`, `pnpm.cmd --filter @ori/db exec vitest run scripts/lib/journal-integrity.test.ts`
Expected: all pass. If the xlsx speed test trips under load, re-run that file alone before concluding anything.

- [ ] **Step 2: Real-screen check: ask James first**

Dev has no office login, and dev has an open day, so a 0 saved there deletes dev's orders. Ask James whether he wants the popup checked on a real screen, and where. Save no product and place no order on dev or live without his OK.

- [ ] **Step 3: Whole-branch review**, as the chosen execution method says.

- [ ] **Step 4: Hand-off to James**

- He pushes, or approves a push, and opens the PR. CI must be green, including Task 1's domain tests and e2e.
- He runs 0114 on dev. I then check dev read-only:
  - both functions' `md5(replace(prosrc, chr(13), ''))` equal the file's bodies
  - the trigger exists, with its WHEN clause
  - the trigger function is `security invoker`, and its ACL is owner-only
- Before he merges: the office types numbers. I can pull the list of in-stock products with an empty box from live, read-only. Merge when no day is open.
- After the merge, live migrates and then deploys. I check live read-only the same way, and that the live bundle's `version:` equals the merge commit.
