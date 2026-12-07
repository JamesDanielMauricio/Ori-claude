# סידור customers board search — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "חיפוש לקוח…" box under the סידור board's dashed "לא הזמינו את המוצר הנבחר" rule. It narrows the cards below that rule.

**Architecture:**
- The growers box and this box share one pure matcher in `board-data.ts`, and one `SearchBox` component that both render.
- The board filters its lower (`other`) list with the matcher.
- The screen holds the typed text beside the growers search.

**Tech Stack:**
- React 19 + TypeScript, Tailwind v4 (RTL)
- Vitest (node environment, `renderToStaticMarkup`)
- The scratchpad Playwright fake-backend harness

**Spec:** `docs/superpowers/specs/2026-12-06-arrangement-customer-search-design.md`

## Global Constraints

- No commit or push until James says so. No database change.
- Copy:
  - placeholder `חיפוש לקוח…`
  - aria-label `חיפוש לקוח`
  - no match `אין תוצאות עבור "<text>"`
  - count `X מתוך Y`
- Matching is the growers box's rule: `trim()`, `toLocaleLowerCase("he")`, then "contains". An empty search matches everyone.
- Changing text is ONE string (or number) child of its own element, so a page Chrome has translated doesn't crash.
- The input carries `field-control`, which gives it 16px text on touch screens.
- The working tree is CRLF. Edit files with Edit, and convert new files to CRLF.

## Review Focus

1. **Translated page:** swapping the no-match message and the card grid, and the count changing, must not crash.
2. **+ on a card found by the search:** the customer moves above the line and stays there. The text stays, and the + move is not lost.
3. **Another product selected while text is held:** the box shows the text and applies it to the new lower list. The cards above the line are untouched.
4. **A live refetch while text is held:** the text and the filter survive, because the screen holds the text.
5. **Touch screen / phone:** 16px text, full width, no sideways scroll.

---

### Task 1: The shared matcher

**Files:**
- Modify: `apps/web/src/components/arrangement/board-data.ts` (`growerMatchesSearch`, ~line 734)
- Test: `apps/web/src/components/arrangement/board-data.test.ts`

**Interfaces:**
- Produces:
  - `nameMatchesSearch(name: string, search: string): boolean`
  - `customerMatchesSearch(customer: Pick<CustomerDemand, "customerName">, search: string): boolean`
- `growerMatchesSearch` keeps its signature and delegates to `nameMatchesSearch`.

- [ ] **Step 1: Write the failing tests** in `describe("customerMatchesSearch")`:
  - "כהן" matches "משק כהן"; "לוי" doesn't;
  - "  ABC  " matches "abc market";
  - "" and "   " match everyone.
- [ ] **Step 2: Run** `npx vitest run src/components/arrangement/board-data.test.ts`. Expected: FAIL (`customerMatchesSearch` isn't exported).
- [ ] **Step 3: Implement** both functions; `growerMatchesSearch` delegates.
- [ ] **Step 4: Run** it again. Expected: PASS, including the 3 existing `growerMatchesSearch` tests.

### Task 2: One shared SearchBox, used by the growers column

**Files:**
- Create: `apps/web/src/components/arrangement/search-box.tsx`
- Create: `apps/web/src/components/arrangement/search-box.test.tsx`
- Modify: `apps/web/src/components/arrangement/grower-supply-column.tsx` (the box's markup)
- Test (unchanged, as a guard): `apps/web/src/components/arrangement/grower-supply-column.test.tsx`

**Interfaces:**
- Produces `SearchBox({ value, onChange, label, placeholder, className? }: { value: string; onChange: (value: string) => void; label: string; placeholder: string; className?: string })`.
- It renders the growers box's exact markup: the icon plus `<input type="search" class="field-control …">`. Esc calls `onChange("")`.

- [ ] **Step 1: Write the failing test.** It renders `type="search"`, the aria-label, the placeholder and the value, and the class contains `field-control`.
- [ ] **Step 2: Run** `npx vitest run src/components/arrangement/search-box.test.tsx`. Expected: FAIL (the module isn't found).
- [ ] **Step 3: Create `SearchBox`** from the growers box's markup, and have the growers column render `<SearchBox …/>`.
- [ ] **Step 4: Run** the search-box and grower-supply-column tests. Expected: PASS, with the column's 8/8 unchanged, which proves the markup was kept.

### Task 3: The customers board box

**Files:**
- Modify: `apps/web/src/components/arrangement/customer-demand-board.tsx` (props; body ~101–201)
- Modify: `apps/web/src/routes/backoffice/arrangement.tsx` (state beside `growerSearch`; the board's props)
- Create: `apps/web/src/components/arrangement/customer-demand-board.test.tsx`

**Interfaces:**
- Consumes `customerMatchesSearch` (Task 1) and `SearchBox` (Task 2).
- Produces the `CustomerDemandBoard` props `search: string; onSearchChange: (search: string) => void`.

- [ ] **Step 1: Write the failing tests.** Fixtures: two customers above the line (one has the line, one is in `promoted`), three below. The tests:
  - no selection → no box;
  - with a selection, the box comes after the dashed rule's text and before the first lower card;
  - search "אבר":
    - the lower list shows only matches;
    - both upper customers stay, including the one whose name doesn't match;
    - the count reads `3 מתוך 5`;
  - search " זזז ":
    - `אין תוצאות עבור &quot;זזז&quot;` and no lower cards;
    - the count reads `2 מתוך 5`;
  - the no-match message and the count are each one piece of text (`renderToString`, no `<!-- -->` inside);
  - an empty search shows the plain count `5`.
- [ ] **Step 2: Run** `npx vitest run src/components/arrangement/customer-demand-board.test.tsx`. Expected: FAIL (no box, search ignored).
- [ ] **Step 3: Implement the box, filter, count and message.** The screen gets `const [customerSearch, setCustomerSearch] = useState("")` beside `growerSearch`, passed as `search` / `onSearchChange`.
- [ ] **Step 4: Run** the file, then the whole web suite (`npx vitest run`), `npx tsc --noEmit` and `npx eslint .`. Expected: all pass.

### Task 4: Browser check, screenshots, UAT

**Files:**
- Modify: scratchpad `arrangement-scroll-check.mjs` (a new section)
- Modify: `docs/UAT_CHECKLIST.md` (one item after the growers search item)

- [ ] **Step 1: Prepare the harness.**
  - Give the fake customers made-up business names, and add 6 customers with empty orders.
  - Add a dark-theme option for screenshots.
- [ ] **Step 2: Add the checks.** With a product selected:
  - the box sits under the rule;
  - typing narrows only below the line;
  - the count;
  - Esc;
  - no match;
  - + on a found card moves it up, and the text stays;
  - another product keeps the text;
  - the translated-page swaps;
  - touch-screen 16px;
  - phone.
- [ ] **Step 3: Run on the current build** `dist-fix`. Expected: the new checks FAIL (no box), and the existing 37 still pass.
- [ ] **Step 4: Build and run.** Build with fake env into `dist-cust`, then run in Chromium and WebKit. Expected: everything passes. Take screenshots in light and dark theme.
- [ ] **Step 5: Add the UAT item.**
