# סידור growers column: alphabetical, with a name search — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The סידור screen's growers column lists growers alphabetically and has a small `חיפוש מגדל…` box that narrows the list as you type.

**Architecture:** The order changes in `buildBoard` (`board-data.ts`). A pure `growerMatchesSearch` beside `growerCarries` holds the name rule. `GrowerSupplyColumn` takes controlled `search` / `onSearchChange` props, held in `arrangement.tsx` next to the product filter's state, and applies both filters.

**Tech Stack:** React 19 + TypeScript, Tailwind v4, Vitest (node environment; components tested with `renderToStaticMarkup`), Playwright against the local fake backend for the browser check.

**Spec:** `docs/superpowers/specs/2026-12-06-arrangement-grower-search-design.md`

## Global Constraints

- Copy, verbatim: label `חיפוש מגדל`; placeholder `חיפוש מגדל…`; no match `אין תוצאות עבור "<trimmed text>"`; narrowed count `X מתוך Y`. Unchanged: `אף מגדל לא הביא את <variety>.` and `אין היצע רשום עדיין.`
- Name rule (בשם מגדל's): `name.toLocaleLowerCase("he").includes(search.trim().toLocaleLowerCase("he"))`; an empty or spaces-only search matches everyone.
- Translate-safe (staff use Chrome Translate): text that changes while typing is ONE string child of its own element (a template literal), never literal text mixed with `{…}`.
- The box sits in the column's pinned part: after the header, before the product-filter line, outside the `lg:min-h-0 lg:overflow-y-auto` list wrapper.
- `grower-supply-column.tsx` already holds today's uncommitted scroll change: build on it.
- Files keep their CRLF line endings (edit in place; check with Node).
- No database change. No commit or push until James says so.

## Review Focus

1. A selected product's grower is hidden by the search → the selection and the customers board stay as they were; clearing the search shows that grower still marked נבחר. (Task 3, browser)
2. The product filter matches no one while the search has text → the product message, not the search message. (Task 2 test 5)
3. Search text plus the product filter, then `נקה סינון` → only the search narrows, count still `X מתוך Y`. (Task 2 test 2; Task 3, browser)
4. A translated page while typing, clearing and hitting no match → no crash card, and no stale count or message. (Task 3, browser)
5. Phone width (panes stacked) → the box is usable above the list, no sideways scroll. (Task 3, browser)

---

### Task 1: Growers in alphabetical order

**Files:**
- Modify: `apps/web/src/components/arrangement/board-data.ts:565-572` (sort and its comment)
- Modify: `apps/web/src/components/arrangement/grower-supply-column.tsx:27-29` and `apps/web/src/lib/queries/arrangement.ts:166` (comments that say "ordered by collection time")
- Test: `apps/web/src/components/arrangement/board-data.test.ts`

**Interfaces:**
- Produces: `buildBoard(...).growers` ordered by `growerName` (`localeCompare(…, "he")`), then by `growerId`. Shape unchanged.

- [ ] **Step 1: Write the failing tests** (new `describe` at the end of `board-data.test.ts`, reusing its `pickLine` and `lemon100`)

```ts
describe("growers column order", () => {
  const order = (rows: Array<{ id: string; name: string; time: string | null }>) =>
    buildBoard({
      picks: rows.map((row) => ({
        id: `pick-${row.id}`,
        grower_company_id: row.id,
        status: "submitted",
        pickup_time: row.time,
        daily_pick_products: [pickLine(`line-${row.id}`, `pick-${row.id}`, lemon100, 1, 0)],
      })),
      orders: [],
      records: [],
      companies: rows.map((row) => ({ id: row.id, name: row.name, default_pickup_time: null })),
    }).growers.map((g) => `${g.growerName}|${g.growerId}`);

  it("lists growers alphabetically, whatever their pickup time", () => {
    expect(
      order([
        { id: "g-1", name: "תמר", time: "06:00:00" },
        { id: "g-2", name: "אבי", time: null },
        { id: "g-3", name: "גולדי", time: "12:00:00" },
      ]),
    ).toEqual(["אבי|g-2", "גולדי|g-3", "תמר|g-1"]);
  });

  it("puts two growers with the same name in id order", () => {
    expect(
      order([
        { id: "g-b", name: "שמש", time: "06:00:00" },
        { id: "g-a", name: "שמש", time: "07:00:00" },
      ]),
    ).toEqual(["שמש|g-a", "שמש|g-b"]);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run (cwd `apps/web`): `npx vitest run src/components/arrangement/board-data.test.ts`
Expected: the 2 new tests FAIL (today's order is by time: `תמר|g-1` first; `g-b` before `g-a`).

- [ ] **Step 3: Sort by name, id as the tie-break**

Comparator: `a.growerName.localeCompare(b.growerName, "he") || (a.growerId < b.growerId ? -1 : a.growerId > b.growerId ? 1 : 0)`. Replace the "By collection time…" comment with the rule and its reason (James 2026-12-06; the same order as בשם מגדל and סידור לפי מוצרים; each row still shows its pickup time). Reword the two other comments to match.

- [ ] **Step 4: Run the file and see it pass**

Run: `npx vitest run src/components/arrangement/board-data.test.ts` → all PASS.

### Task 2: The name search in the column

**Files:**
- Modify: `apps/web/src/components/arrangement/board-data.ts` (add `growerMatchesSearch` after `growerCarries`, ~line 725)
- Modify: `apps/web/src/components/arrangement/grower-supply-column.tsx` (props, box, filtering, count, messages)
- Modify: `apps/web/src/routes/backoffice/arrangement.tsx` (state beside `growerFilterVarietyId`, ~line 116; props at ~line 615)
- Test: `apps/web/src/components/arrangement/board-data.test.ts`; Create: `apps/web/src/components/arrangement/grower-supply-column.test.tsx`

**Interfaces:**
- Consumes: Task 1's ordered `growers`.
- Produces: `export function growerMatchesSearch(grower: Pick<GrowerSupply, "growerName">, search: string): boolean` in `board-data.ts`.
- Produces: two new required `GrowerSupplyColumn` props, `search: string` and `onSearchChange: (search: string) => void`.

- [ ] **Step 1: Write the failing name-rule tests** (`describe("growerMatchesSearch")` in `board-data.test.ts`)

```ts
const named = (growerName: string) => ({ growerName });
it("matches everyone when the search is empty or only spaces", () => {
  expect(growerMatchesSearch(named("אברהמי אהוד"), "")).toBe(true);
  expect(growerMatchesSearch(named("אברהמי אהוד"), "   ")).toBe(true);
});
it("matches a name that contains the search, anywhere", () => {
  expect(growerMatchesSearch(named("אברהמי אהוד"), "אבר")).toBe(true);
  expect(growerMatchesSearch(named("אברהמי אהוד"), "אהוד")).toBe(true);
  expect(growerMatchesSearch(named("אברהמי אהוד"), "גולדי")).toBe(false);
});
it("ignores spaces around the search and letter case", () => {
  expect(growerMatchesSearch(named("אברהמי אהוד"), "  אהוד ")).toBe(true);
  expect(growerMatchesSearch(named("Kiwi Farm"), "kiwi")).toBe(true);
});
```

- [ ] **Step 2: Write the failing column tests** (new `grower-supply-column.test.tsx`)

Fixture: `grower(id, name, varietyIds)` returns a `GrowerSupply` with one family whose lines each have `picked: 1` (so `listedFamilies` lists them). Growers: `("g-a", "אברהמי אהוד", ["v-mango"])`, `("g-g", "גולדי", ["v-lemon"])`, `("g-t", "תמר", ["v-lemon"])`. A `render(props)` helper renders `<GrowerSupplyColumn>` with no-op handlers, `selection={null}`, `expandedId={null}`, `search=""`, then the overrides. `renderToStaticMarkup` writes `"` in text as `&quot;`.

| # | Props | Assertions |
|---|---|---|
| 1 | defaults | all 3 names; `placeholder="חיפוש מגדל…"`; `aria-label="חיפוש מגדל"`; not `מתוך` |
| 2 | `search="אבר"` | `אברהמי אהוד`; not `גולדי`, not `תמר`; `1 מתוך 3` |
| 3 | `search="ת"`, `filterVariety={{ varietyId: "v-lemon", varietyName: "לימון 100" }}` | `תמר`; not `גולדי`, not `אברהמי אהוד`; `1 מתוך 3` |
| 4 | `search=" זזז "` | `אין תוצאות עבור &quot;זזז&quot;` |
| 5 | `search="אבר"`, `filterVariety={{ varietyId: "v-none", varietyName: "שזיף" }}` | `אף מגדל לא הביא את שזיף.`; not `אין תוצאות` |
| 6 | `growers={[]}` | `אין היצע רשום עדיין.`; not `חיפוש מגדל…` |
| 7 | defaults | `markup.indexOf('placeholder="חיפוש מגדל…"')` < `markup.indexOf("lg:overflow-y-auto")` (box outside the scrolling list) |

- [ ] **Step 3: Run both files and see the new tests fail**

Run: `npx vitest run src/components/arrangement/board-data.test.ts src/components/arrangement/grower-supply-column.test.tsx`
Expected: FAIL (`growerMatchesSearch` is not exported; the column draws no box and ignores `search`).

- [ ] **Step 4: Implement**

- `growerMatchesSearch`: the Global Constraints rule.
- `GrowerSupplyColumn`: growers through the product filter as today, then through `growerMatchesSearch`. The list counts as narrowed when `filterVariety` is set or `search.trim() !== ""`; the count reads `` `${visible} מתוך ${total}` `` when narrowed, else the total. The box shows only when `growers.length > 0`, in a `border-b border-border px-3 py-2` strip: `type="search"`, `aria-label="חיפוש מגדל"`, `placeholder="חיפוש מגדל…"`, `value={search}`, change → `onSearchChange(value)`, Escape → `onSearchChange("")`; the input styled like `OversightToolbar`'s but `h-9`, full width, with its search icon. Messages, first match wins: no growers → existing text; product filter leaves none → existing product text; search leaves none → `<p …>{`אין תוצאות עבור "${search.trim()}"`}</p>`.
- `arrangement.tsx`: `const [growerSearch, setGrowerSearch] = useState("")` beside `growerFilterVarietyId`, passed as `search` / `onSearchChange`, with a one-line comment on why it lives there.

- [ ] **Step 5: Run the tests, typecheck and lint**

Run: the Step 3 command → all PASS. Then `npx tsc --noEmit` and `npx eslint src/components/arrangement src/routes/backoffice/arrangement.tsx` → both exit 0. Line endings: all CRLF (Node count, as earlier today).

### Task 3: Real-browser check, checklist, hand-off

**Files:**
- Scratchpad only: `arrangement-scroll-check.mjs` (extended) and a new build directory
- Modify: `docs/UAT_CHECKLIST.md` (one item after the truck-icon item, ~line 72)

**Interfaces:**
- Consumes: Tasks 1–2 as built.

- [ ] **Step 1: Build against the fake addresses**

Same command as today's builds (`VITE_SUPABASE_URL=http://localhost:58451`, `VITE_SUPABASE_ANON_KEY=mock-anon-key`, `VITE_API_URL=http://localhost:58452`, `--outDir` in the scratchpad, cwd `apps/web`). Expected: built; no `[a-z]{20}\.supabase\.co` in the bundle.

- [ ] **Step 2: Extend and run the browser check (Chromium, then WebKit)**

Give the fake growers pickup times that run opposite to their names, so name order and time order differ. Checks, each with its expected result:
- the rows read alphabetically;
- typing `1` leaves exactly the growers whose names contain 1, with the count `N מתוך 24`; Esc brings back all 24, with the count `24`;
- with text typed, the box shows the browser's × (screenshot), and clicking it brings back all 24;
- `זזז` shows `אין תוצאות עבור "זזז"`;
- after choosing a product on grower X, a search that hides X leaves the customers board's dashed rule in place; clearing shows X still marked נבחר;
- clicking a product on a customer card while searching applies both filters (`X מתוך 24`); `נקה סינון` leaves the search alone;
- scrolling the growers list leaves the box in place;
- on a translated page (stock-check.mjs's simulation): type, clear, no match → no `משהו השתבש במסך הזה`, and the count and message match the box;
- phone 390px: the box shows above the list, with no sideways scroll;
- today's 13 scroll checks still pass.

Expected: all pass in both engines. Screenshots: desktop and phone.

- [ ] **Step 3: Run the whole web unit suite**

Run (cwd `apps/web`): `npx vitest run` → all pass. Re-run any timing test that fails alone before drawing a conclusion (the xlsx-reader speed test is a known flake under load).

- [ ] **Step 4: Add the checklist item**

`docs/UAT_CHECKLIST.md`: on `/backoffice/arrangement` the growers column is alphabetical, and typing in `חיפוש מגדל…` narrows it (together with a product clicked on a customer's card); Esc or × brings everyone back.

- [ ] **Step 5: Hand off**

Report to James: what changed, the test results, and the screenshot paths. Nothing is committed until he says so.
