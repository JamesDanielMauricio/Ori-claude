# הזמנות Screen and Stock Message Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On הזמנות, sent orders come first, stand out as light green rows, and read down each column; quantities in an opened row are bigger and darker; the two stock WhatsApp messages name the product in full.

**Architecture:** Three opt-in props on shared components (`TwoColumnRowList`, `ExpandableEntityRow`, `FamilyGroupedLines`), defaulting to today's behavior so מלאי מגדלים is untouched, switched on only by `distributor-customer.tsx`; one new color token; one migration (0113) that re-creates `submit_order` from 0111 with a single changed lookup.

**Tech Stack:** React 19 + Vite + Tailwind v4 (`apps/web`), vitest, Postgres/Supabase migrations run by Drizzle (`packages/db`), domain tests in `packages/domain` (CI only here).

**Spec:** `docs/superpowers/specs/2026-11-30-orders-screen-and-stock-message-design.md`

## Global Constraints

- Only הזמנות changes. Every new prop defaults to today's behavior; מלאי מגדלים must render exactly as before.
- Sent = `daily_orders.status === "submitted"`.
- Order: sent first, then the rest; each group sorted with `a.name.localeCompare(b.name, "he")`.
- From `lg` (1024px) up: the first `Math.ceil(n / 2)` rows run down the right column, the rest down the left; still two independent `<ul>`s.
- Sent row: `bg-accent-soft`, a 4px accent edge on the right, `shadow-[inset_-4px_0_0_var(--color-accent)]`, and a check icon in an accent circle before the name. The caption and the bell rule are unchanged.
- Closed day: the tone rule is unchanged (every name green). The sent look comes from the order status only, never from the day's phase.
- Quantities on הזמנות: `text-base` (16px), `font-bold`, color token `--color-quantity`, which is #065f46 in light and #10b981 in dark. A zero quantity has the same size in `text-ink-subtle`.
- WhatsApp: `productName` = `public.message_product_name(family, variety, sizes)` for `stock_overbooking_reached` and `stock_fully_exhausted`.
- Never run a migration. James runs 0113 on dev, and live applies it on merge. Never type the migrate script's name in a shell command (a deny rule matches it).
- Every `security definer`, `revoke` and `grant` has a comment above it saying what it allows and what it protects against.
- Working-tree files are CRLF: change existing files with Edit, never `sed -i`. Put a space before `${` in class template literals (Tailwind skips a class glued to it).
- Shell: Git Bash, repo root `"/d/Downloads/Downloads/Ori main"`, use `pnpm.cmd`. Check `git status` before every commit. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Nothing is pushed without James's word.

## Review Focus

1. A customer sends while the screen is open (a live update): their row should move into the sent group and turn green without a reload. The sort must read `orderByCustomerId` inside a memo that depends on it (Task 1, review item).
2. Search or the status filter narrows the list to all-sent, none-sent, one row or nothing: the sort and split must hold for every subset (Task 1 tests).
3. A closed day: every name is green, but only sent rows are tinted. A row with `tone="accent"` and no `sent` must have no tint (Task 2 test, and the closed-day screenshot in Task 5).
4. מלאי מגדלים unchanged: the "across" split, the untinted row and the small quantities are each pinned by a test (Tasks 1–3), plus a screenshot (Task 5).
5. A variety with no size must produce no trailing space in the message ("family variety", not "family variety "). This is pinned by Task 4's id-10 assertion.

---

### Task 1: List order and column flow

**Files:**
- Modify: `apps/web/src/lib/oversight-status.ts` (add `sortSentFirst`)
- Test: `apps/web/src/lib/oversight-status.test.ts`
- Modify: `apps/web/src/components/reference-data/two-column-row-list.tsx` (add `splitIntoColumns`, `flow` prop, update its comment)
- Create: `apps/web/src/components/reference-data/two-column-row-list.test.ts`
- Modify: `apps/web/src/routes/backoffice/distributor-customer.tsx:103-115` and `:297`

**Interfaces:**
- Produces: `sortSentFirst<T extends { name: string }>(rows: readonly T[], isSent: (row: T) => boolean): T[]` (returns a new array)
- Produces: `export type ColumnFlow = "across" | "down"`; `splitIntoColumns<T>(rows: readonly T[], flow: ColumnFlow): [T[], T[]]`
- Produces: `TwoColumnRowList({ rows, flow = "across" }: { rows: ReactElement[]; flow?: ColumnFlow })`

- [ ] **Step 1: Branch and commit what is already in the tree**

`git switch -c feat/orders-screen-2026-11-30`. Commit the earlier sidebar rename alone (`apps/web/src/components/shell/backoffice-nav.tsx`, message `feat(web): sidebar names מלאי מגדלים and הזמנות`), then the spec and this plan (`docs: orders screen and stock message design and plan`).

- [ ] **Step 2: Write the failing tests**

In `oversight-status.test.ts`:

```ts
describe("sortSentFirst", () => {
  const rows = [{ name: "גן הירק" }, { name: "ויטמין מרקט" }, { name: "אחים כהן" }, { name: "בסטת הכרמל" }];
  const sent = new Set(["ויטמין מרקט", "בסטת הכרמל"]);
  const names = (list: { name: string }[]) => list.map((row) => row.name);

  it("puts sent rows first, each group alphabetical", () => {
    expect(names(sortSentFirst(rows, (row) => sent.has(row.name)))).toEqual(["בסטת הכרמל", "ויטמין מרקט", "אחים כהן", "גן הירק"]);
  });
  it("is plain alphabetical when nobody or everybody has sent", () => {
    const abc = ["אחים כהן", "בסטת הכרמל", "גן הירק", "ויטמין מרקט"];
    expect(names(sortSentFirst(rows, () => false))).toEqual(abc);
    expect(names(sortSentFirst(rows, () => true))).toEqual(abc);
  });
  it("leaves its input alone and handles an empty list", () => {
    const before = names(rows);
    sortSentFirst(rows, (row) => sent.has(row.name));
    expect(names(rows)).toEqual(before);
    expect(sortSentFirst([], () => true)).toEqual([]);
  });
});
```

In the new `two-column-row-list.test.ts`:

```ts
describe("splitIntoColumns", () => {
  it("down: the first half, rounded up, then the rest", () => {
    expect(splitIntoColumns([1, 2, 3, 4, 5], "down")).toEqual([[1, 2, 3], [4, 5]]);
    expect(splitIntoColumns([1, 2, 3, 4], "down")).toEqual([[1, 2], [3, 4]]);
    expect(splitIntoColumns([1], "down")).toEqual([[1], []]);
    expect(splitIntoColumns([], "down")).toEqual([[], []]);
  });
  it("across: alternates by index, exactly as today", () => {
    expect(splitIntoColumns([1, 2, 3, 4, 5], "across")).toEqual([[1, 3, 5], [2, 4]]);
  });
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `pnpm.cmd --filter @ori/web exec vitest run src/lib/oversight-status.test.ts src/components/reference-data/two-column-row-list.test.ts`
Expected: FAIL, `sortSentFirst` / `splitIntoColumns` not exported.

- [ ] **Step 4: Implement**

- `sortSentFirst`: split into sent / not sent, sort each with the "he" comparator, then concatenate.
- `splitIntoColumns("across")`: today's index alternation.
- `TwoColumnRowList`: renders `splitIntoColumns(rows, flow)`.
- Rewrite the component's long comment: "across" keeps each row's column fixed. "down" reads top to bottom, at the cost of rows near the middle changing column when the list changes (search, filter, a new order). Both keep two independent lists, so opening a row never moves another.

- [ ] **Step 5: Wire the screen**

In `distributor-customer.tsx`, `sortedCustomers` returns `sortSentFirst(filtered, (row) => orderByCustomerId.get(row.id)?.status === "submitted")`, inside the existing memo, which already depends on `orderByCustomerId`. Update its "Alphabetical once, here" comment. Render `<TwoColumnRowList rows={rows} flow="down" />`.

- [ ] **Step 6: Run the tests and typecheck**

Run: the command from Step 3, then `pnpm.cmd --filter @ori/web typecheck`
Expected: all tests pass; typecheck clean.

- [ ] **Step 7: Commit**: `feat(web): הזמנות lists sent orders first and reads down each column`

---

### Task 2: Sent rows stand out

**Files:**
- Modify: `apps/web/src/components/reference-data/expandable-entity-row.tsx` (add `sent`, update the header comment)
- Create: `apps/web/src/components/reference-data/expandable-entity-row.test.tsx`
- Modify: `apps/web/src/routes/backoffice/distributor-customer.tsx` (the `<ExpandableEntityRow …>` call)

**Interfaces:**
- Produces: `ExpandableEntityRow` prop `sent?: boolean`, default `false`

- [ ] **Step 1: Write the failing test**

Render with `renderToStaticMarkup`, as `order-reminder-confirm-dialog.test.tsx` does. Mock the toast hook, which throws without its provider: `vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ showToast: () => undefined }) }))`. Use a helper `render({ sent, tone })` that fills the other required props with no-ops and `name="בסטת הכרמל"`, `caption="נשלח ב-09:12"`.

```tsx
it("a sent row is tinted, has the right-hand edge and a tick before the name", () => {
  const html = render({ sent: true, tone: "accent" });
  expect(html).toContain("bg-accent-soft shadow-[inset_-4px_0_0_var(--color-accent)]");
  expect(html).toContain("data-sent-tick");
  expect(html.indexOf("data-sent-tick")).toBeLessThan(html.indexOf("בסטת הכרמל"));
});
it("a green name alone (a closed day) is not a sent row", () => {
  const html = render({ tone: "accent" });
  expect(html).not.toContain("data-sent-tick");
  expect(html).not.toContain("inset_-4px");
  expect(html).toContain("hover:bg-surface-muted");
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm.cmd --filter @ori/web exec vitest run src/components/reference-data/expandable-entity-row.test.tsx`
Expected: FAIL, no `data-sent-tick`.

- [ ] **Step 3: Implement**

- When `sent` is true, the row `div` gets `bg-accent-soft shadow-[inset_-4px_0_0_var(--color-accent)]` in place of the expanded/hover classes.
- The tick is an `aria-hidden` span carrying the `data-sent-tick` attribute: an 18px `rounded-full bg-accent text-accent-ink` circle around `<Icon name="check" className="h-3 w-3" />`, sitting before the name inside the name line, never shrinking. The name still truncates.
- The tick is decorative: the caption already says "נשלח ב-…".

- [ ] **Step 4: Wire the screen**

Pass `sent={order?.status === "submitted"}`. Leave `tone` exactly as it is.

- [ ] **Step 5: Run the test and typecheck**

Expected: PASS; typecheck clean.

- [ ] **Step 6: Commit**: `feat(web): sent orders on הזמנות are light green rows with a tick`

---

### Task 3: Bigger, darker quantities in an opened row

**Files:**
- Modify: `apps/web/src/globals.css` (the `@theme` accent group around line 93, and `:root[data-theme="dark"]` around line 297)
- Modify: `apps/web/src/components/reference-data/family-grouped-lines.tsx` (add `largeQuantities`)
- Create: `apps/web/src/components/reference-data/family-grouped-lines.test.tsx`
- Modify: `apps/web/src/routes/backoffice/distributor-customer.tsx` (the `<FamilyGroupedLines …>` call)

**Interfaces:**
- Produces: CSS token `--color-quantity` (Tailwind utility `text-quantity`)
- Produces: `FamilyGroupedLines` prop `largeQuantities?: boolean`, default `false`

- [ ] **Step 1: Write the failing test**

Use one family with two lines: `{ id: "l1", varietyName: "עשור", quantityLabel: "2", hasQuantity: true }` and `{ id: "l2", varietyName: "נספק עשור", quantityLabel: "0", hasQuantity: false }`. Read a quantity's classes with `const cls = (html: string, text: string) => html.match(new RegExp(`class="([^"]*)" dir="ltr">${text}<`))?.[1] ?? ""`.

```tsx
it("large quantities: 16px bold in the quantity color; a zero stays grey at the same size", () => {
  const html = renderToStaticMarkup(<FamilyGroupedLines families={families} emptyLabel="-" largeQuantities />);
  expect(cls(html, "2")).toEqual(expect.stringContaining("text-base"));
  expect(cls(html, "2").split(" ")).toEqual(expect.arrayContaining(["font-bold", "text-quantity"]));
  expect(cls(html, "0").split(" ")).toEqual(expect.arrayContaining(["text-base", "text-ink-subtle"]));
});
it("without it, quantities look as before", () => {
  const html = renderToStaticMarkup(<FamilyGroupedLines families={families} emptyLabel="-" />);
  expect(cls(html, "2").split(" ")).toEqual(expect.arrayContaining(["text-xs", "font-semibold", "text-accent"]));
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm.cmd --filter @ori/web exec vitest run src/components/reference-data/family-grouped-lines.test.tsx`
Expected: FAIL, no `text-base`.

- [ ] **Step 3: Implement**

- In `@theme`, after `--color-accent-ink`, add `--color-quantity: #065f46;` with a comment: quantities in an opened הזמנות row, 7.7:1 on surface.
- In `:root[data-theme="dark"]`, after its `--color-accent-ink`, add `--color-quantity: #10b981;` with a comment: the same as accent, so dark mode is unchanged.
- No rail blocks: the sidebar never shows quantities.
- `largeQuantities` swaps `text-xs font-semibold` + `text-accent` for `text-base font-bold` + `text-quantity`. The zero color `text-ink-subtle` is kept in both modes.

- [ ] **Step 4: Wire the screen**

Pass `largeQuantities` on הזמנות's `<FamilyGroupedLines>`.

- [ ] **Step 5: Run the test and typecheck**

Expected: PASS; typecheck clean.

- [ ] **Step 6: Commit**: `feat(web): bigger, darker quantities in an opened הזמנות row`

---

### Task 4: Stock messages name the product in full (0113)

**Files:**
- Create: `packages/db/migrations/0113_stock-messages-name-the-family.sql`
- Modify: `packages/db/migrations/meta/_journal.json` (append entry idx 113)
- Modify: `packages/domain/src/customer/customer.test.ts:1146-1249`

**Interfaces:**
- Consumes: `public.message_product_name(p_family text, p_variety text, p_sizes text) returns text` (0102). It leaves the family out when the variety has the same name, and the size out when it's empty.
- Produces: `submit_order(uuid, jsonb, uuid, text, jsonb)`, the same signature with the new `productName` content.

- [ ] **Step 1: Make the domain tests expect the full name**

- id 10 test: no sizes. After the existing `productOverbooking` assertion, add `expect((overbookingRows[0]!.payload as { productName: string }).productName).toBe(`${grower.familyName} ${grower.varietyName}`);`
- id 11 test: change the setup to `.set({ noOverbooking: "5", sizes: "XL" })`. After the `recipientType` assertion, add `expect((exhaustedRows[0]!.payload as { productName: string }).productName).toBe(`${grower.familyName} ${grower.varietyName} XL`);`
- These need a real Supabase stack, so they run in CI only (there is no local Docker here). The local proof is Step 4.

- [ ] **Step 2: Write 0113**

- **Header comment:** why (the stock messages named only the variety; on live "עשור" is a variety in 7 families, and some products differ only by size), what changes (the one name lookup; everything else is 0111's `submit_order`, unchanged), and rollout (dev by hand first, live on merge, safe to run again, messages already queued keep their text).
- **Body:** 0111's lines 33–534 verbatim: the SECURITY comment, `create or replace function public.submit_order(…)`, the revoke and grant with their SECURITY comments, and `comment on function`. Leave out 0111's `drop function`, because the signature is unchanged. Make exactly two changes:

  a. Replace 0111:495-496 (`select coalesce(no_overbooking, 0), name into …`) with:

```sql
      -- 0113: the product's full name, as every other message writes it —
      -- family, variety, size (message_product_name, 0102) — not the variety
      -- alone, which several families share.
      select coalesce(pv.no_overbooking, 0), public.message_product_name(pf.name, pv.name, pv.sizes)
        into v_overbooking, v_product_name
      from public.product_varieties pv
      join public.product_families pf on pf.id = pv.family_id
      where pv.id = v_variety_id;
```

  b. Append to the function comment, before its closing quote: ` Both stock messages name the product with message_product_name(family, variety, sizes) (0113).`

- [ ] **Step 3: Add the journal entry**

Append `{ "idx": 113, "version": "7", "when": <Date.now() when written>, "tag": "0113_stock-messages-name-the-family", "breakpoints": true }` with Edit. Without it, Drizzle silently never runs the file.

- [ ] **Step 4: Prove the copy is exact**

Write a throwaway Node script in the session scratchpad. It cuts `create or replace function public.submit_order` … `$$;` and the `comment on function public.submit_order` statement out of 0111 and 0113 (CR stripped), then prints a line diff.
Expected: only change (a) in the body (2 lines out, 8 in), and only the appended sentence in the comment.

- [ ] **Step 5: Journal check**

Run: `pnpm.cmd --filter @ori/db exec vitest run scripts/lib/journal-integrity.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**: `feat(db): stock WhatsApp messages name the family, variety and size (0113)`

---

### Task 5: Check the real screen and the branch

- [ ] **Step 1: Static checks**

Run: `pnpm.cmd --filter @ori/web typecheck`, `pnpm.cmd --filter @ori/web lint`, `pnpm.cmd --filter @ori/web test`, `pnpm.cmd --filter @ori/db exec vitest run scripts/lib/journal-integrity.test.ts`
Expected: all pass. If the xlsx speed test trips under load, re-run that file alone before concluding anything.

- [ ] **Step 2: Built CSS carries the token**

From `apps/web`, build into a scratchpad `--outDir`, then search the CSS asset for `--color-quantity` and both values, #065f46 and #10b981.
Expected: all three found.

- [ ] **Step 3: The real route, on dev, read-only**

- First, with the read-only dev SQL tool (`supabase-staging`), find a day with sent orders: the open day if it has any, else a closed day.
- Run `npx vite` in `apps/web` (its env points at dev). Sign in with a Playwright script in the scratchpad, using the dev office login from `/dev-logins.local.txt`; never print it.
- Screenshot `/backoffice/distributor-customer` at 1280px in light mode, with a sent row opened. Then the same in dark mode. Then the closed day (via the sidebar date picker), and the phone width (390px).
- Screenshot `/backoffice/distributor-grower` too.
- Expected:
  - sent rows first, tinted and ticked
  - the right column fills before the left
  - big darker numbers in light mode, unchanged in dark mode
  - on the closed day every name is green and only sent rows are tinted
  - at phone width, one column, with long names truncating and the tick intact
  - מלאי מגדלים unchanged
- Compare the shots with the mockup's option B. Place no orders on dev without James's OK.

- [ ] **Step 4: Whole-branch review**, as the chosen execution method says.

- [ ] **Step 5: Hand-off to James**

- He pushes or approves a push, and opens the PR. CI must be green: the domain suite, including Task 4's assertions, and e2e run there.
- He runs 0113 on dev (shell `DATABASE_URL` = dev session pooler, then the package's migrate script). Then I check dev read-only: `md5(replace(prosrc, chr(13), ''))` of `submit_order` equals the file's body, and its comment ends with "(0113)."
- He merges: live migrates, then deploys. I check live read-only the same way, and that the live bundle's `version:` equals the merge commit.
