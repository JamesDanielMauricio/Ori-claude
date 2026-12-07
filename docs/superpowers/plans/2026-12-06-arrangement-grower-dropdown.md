# סידור: the חיפוש מגדל… dropdown — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the growers column's narrow-as-you-type box into a dropdown of suggestions. Choosing a grower opens his row at the top of the pane, and the whole list stays in view.

**Architecture:** A new `GrowerFinder` holds the typed text, whether the list is open, and the highlighted line. It builds on the shared `SearchBox`, which gains `inputProps` and `children`. `GrowerSupplyColumn` gives it the growers it shows and does the jump: it opens the row through the existing `onToggle`, scrolls the row into place, and focuses it. The search state and narrowing in the column and the route go away.

**Tech Stack:** React 19 + TypeScript, Tailwind v4 (RTL), Vitest (node env, static rendering only), Playwright harness against a fake backend (scratchpad, not committed).

**Spec:** `docs/superpowers/specs/2026-12-06-arrangement-grower-dropdown-design.md`

## Global Constraints

- Copy:
  - label `חיפוש מגדל`;
  - placeholder `חיפוש מגדל…`;
  - no match `אין תוצאות עבור "<text, trimmed>"`;
  - the product filter's `אף מגדל לא הביא את …` and `מציג מגדלים עם … / נקה סינון` stay as they are.
- Text is 16px on touch screens (`field-control`, kept by sharing `SearchBox`).
- Chrome Translate: every text that changes is ONE string child of its own element. Lists change by whole elements only.
- Website only: no database change, no migration.
- No commit or push until James says so (CLAUDE.md). Work stays uncommitted on `feat/arrangement-customer-search-2026-12-06`.
- Unit tests run in Vitest's node env with static rendering (`renderToStaticMarkup` / `renderToString`), with no DOM library. Keys, clicks and scrolling are checked in the browser harness, which runs against the fake backend only. Never run the Playwright e2e suite, which hits production.
- New source files use CRLF, like the tree. Check with Node after writing.

## Review Focus

1. **Tapping a suggestion on a touch screen** must choose it. The tap must not be lost when the box loses focus first. Task 3 checks this with a real tap in a touch context.
2. **Another grower's row is open above the chosen one.** That row closes over 0.28s and shifts the chosen row up. Once it settles, the chosen row must still sit at the top of the pane. Checked in Task 3.
3. **Choosing the grower whose row is already open** must leave it open. A plain toggle would close it. Checked in Task 3.
4. **Esc while the list is open** must close the list and keep the text in both engines. A search field's native Esc clears it. Checked in Task 3, in Chromium and WebKit.
5. **Desktop:** choosing must not move the page (`scrollY` unchanged), only the growers pane. The chosen product and the customers board must stay exactly as they were. Checked in Task 3.

---

### Task 1: The dropdown (`GrowerFinder`) on the shared box

**Files:**
- Modify: `apps/web/src/components/arrangement/search-box.tsx`
- Modify: `apps/web/src/components/arrangement/search-box.test.tsx`
- Create: `apps/web/src/components/arrangement/grower-finder.tsx`
- Create: `apps/web/src/components/arrangement/grower-finder.test.tsx`

**Interfaces:**
- Consumes: `growerMatchesSearch(grower, search)` and `formatPickupTime(time)` from `board-data.ts`; `GrowerSupply`.
- Produces:
  - `SearchBox` gains two props:
    - `inputProps?`: extra input attributes. They exclude `type`, `value`, `onChange`, `aria-label`, `placeholder` and `className`.
    - `children?: ReactNode`: rendered inside the `relative` wrapper, after the input.
  - On a key, `inputProps.onKeyDown` runs first. The box's own Esc-empties runs only if that handler did not `preventDefault()`.
  - `growerSuggestions<T extends Pick<GrowerSupply, "growerName">>(growers: readonly T[], text: string): T[]`: returns `[]` for blank or spaces-only text. Otherwise it returns the growers whose name contains the text, in the order given.
  - `GrowerSuggestions({ id, suggestions, highlighted, text, onHighlight, onChoose })`: the open list's markup.
    - `suggestions: readonly Pick<GrowerSupply, "growerId" | "growerName" | "pickupTime">[]`.
    - `onHighlight(index)` and `onChoose(growerId)`.
  - `GrowerFinder({ growers, onChoose }: { growers: readonly GrowerSupply[]; onChoose: (growerId: string) => void })`.

- [ ] **Step 1: Write the failing tests.**

  `search-box.test.tsx` adds:
  - "passes extra attributes through to the input": `inputProps={{ role: "combobox", "aria-expanded": false, "aria-autocomplete": "list" }}` appear on `<input>`.
  - "shows what it is given under the input, inside its wrapper": a child `<p>under</p>` comes after `<input` and before the wrapper's closing `</div>`.
  - Update the describe's comment, which says the box serves both search boxes; the growers box now builds on it.

  `grower-finder.test.tsx`, with fixtures משק כהן 07:30, משק אלון 08:15, כרם הזית (no time):
  - `growerSuggestions`:
    - `""` and `"  "` → `[]`;
    - `"משק"` → [משק כהן, משק אלון], in the order given;
    - `" כה "` → [משק כהן];
    - `"זית"` → [כרם הזית], so any part of the name works;
    - Latin case is ignored: `"cohen"` finds "Cohen Farm".
  - `GrowerSuggestions`:
    - (`id="f"`, all three, `highlighted={1}`): `role="listbox"`; three `role="option"` with ids `f-0`, `f-1`, `f-2`; only `f-1` has `aria-selected="true"`.
    - Each option shows its name; משק כהן shows `07:30` in a `dir="ltr"` span; כרם הזית has no time span.
    - The highlighted option carries `bg-accent-soft`.
  - `GrowerSuggestions` with no suggestions and text `" זזז "`:
    - no `role="option"`;
    - `renderToString` contains `>אין תוצאות עבור &quot;זזז&quot;<`, one piece with no `<!-- -->`.
  - `GrowerFinder` closed (static render):
    - the input has `role="combobox"`, `aria-expanded="false"`, `aria-autocomplete="list"`, `aria-label="חיפוש מגדל"` and `placeholder="חיפוש מגדל…"`;
    - no `aria-controls` and no `aria-activedescendant`;
    - no `role="listbox"`;
    - `field-control` is kept.

- [ ] **Step 2: Run them; they fail.**
  Run: `npx vitest run src/components/arrangement/search-box.test.tsx src/components/arrangement/grower-finder.test.tsx` (cwd `apps/web`).
  Expected: FAIL. `grower-finder` does not exist, and the two new SearchBox tests fail.

- [ ] **Step 3: Implement.**
  - `SearchBox`: spread `inputProps` before its own attributes, so its own attributes win. Wrap `onKeyDown` as described above. Render `children` after the input.
  - `growerSuggestions`: use `growerMatchesSearch`.
  - `GrowerSuggestions`:
    - Panel: `absolute inset-x-0 top-full z-20 mt-1 animate-popover overflow-y-auto rounded-xl border border-border bg-surface p-1.5 text-ink shadow-overlay max-h-[min(16rem,40dvh)]`.
    - Option rows are copied from `ui/select.tsx`'s option row: `py-2.5`, with `bg-accent-soft text-accent` when highlighted.
    - Each option holds a name `<span className="truncate">` and the time `<span dir="ltr" className="shrink-0 text-xs tabular-nums …">`.
    - Wire `onMouseEnter` → `onHighlight`, `onClick` → `onChoose`.
    - On the panel, `onMouseDown={e => e.preventDefault()}`, so a click or tap never takes focus from the box before it counts.
    - No match: one `<p>` with a single template string.
  - `GrowerFinder` state: `text`, `open`, `highlighted`.
    - Typing sets the text, opens the list when the text is non-blank, and highlights 0.
    - Focus reopens the list when the text is non-blank.
    - Blur closes it.
  - `GrowerFinder` keys:
    - ↓/↑: opens a closed list that has text. In an open list with matches, wraps the highlight. Calls `preventDefault`.
    - Enter: chooses the highlighted match.
    - Esc: when open, calls `preventDefault` and closes. When closed, the box's own Esc empties it.
    - Clamp the highlight to the current matches.
  - `GrowerFinder` combobox attributes go in `inputProps`, ids from `useId()`. `aria-controls` and `aria-activedescendant` are set only while the list is open with matches.
  - Choosing clears the text, closes the list, then calls `onChoose(growerId)`.
  - Comments explain the why of each of these.

- [ ] **Step 4: Run them; they pass.** Same command. Expected: PASS. Convert the two new files to CRLF and check them.

- [ ] **Step 5: No commit** (James's rule). Ledger the task.

### Task 2: The column uses the finder; the narrowing goes

**Files:**
- Modify: `apps/web/src/components/arrangement/grower-supply-column.tsx`
- Modify: `apps/web/src/components/arrangement/grower-supply-column.test.tsx`
- Modify: `apps/web/src/routes/backoffice/arrangement.tsx` (~lines 118–121 and 638–639)

**Interfaces:**
- Consumes: `GrowerFinder({ growers, onChoose })` from Task 1.
- Produces: `GrowerSupplyColumn` loses `search` and `onSearchChange`; nothing else changes.

- [ ] **Step 1: Rewrite the column tests.** Drop `search` and `onSearchChange` from `render`. The tests:
  - "lists every grower, A–Z as given, under the חיפוש מגדל… dropdown box, with the plain count": all three names, `role="combobox"`, no `מתוך`.
  - "with a product clicked on a customer's card, lists only the growers who brought it, counted X מתוך Y": `lemon` → גולדי and תמר, no אברהמי, `2 מתוך 3`.
  - "keeps the product filter's message when no grower brought the product, written in one piece": `renderToString`, `>אף מגדל לא הביא את שזיף.<`.
  - "shows no box on a day with no growers": keep the existing test.
  - "puts the box above the scrolling list, so it stays in place": keep the existing test.
  - "no longer narrows: the old no-match message is gone from the column": no `אין תוצאות` in any render.

- [ ] **Step 2: Run them; they fail.**
  Run: `npx vitest run src/components/arrangement/grower-supply-column.test.tsx`.
  Expected: FAIL on the combobox test, because the column still renders the plain search box.

- [ ] **Step 3: Implement.**
  - The column:
    - Remove the two props, `growerMatchesSearch`, `visibleGrowers` and the no-match branch, and update their comments.
    - The count is `filterVariety ? "<withProduct> מתוך <all>" : all`.
    - In the pinned box row, render `<GrowerFinder growers={withProduct} onChoose={openAndReveal} />`.
    - Put a `ref` on the scrolling list div.
    - Each `<li>` gets `data-grower-id` and `scroll-mt-20`. That keeps the row clear of the phone's sticky top bar, about 60px (`backoffice-nav.tsx`).
  - `openAndReveal(growerId)`:
    - Call `onToggle(growerId)` only when `expandedId !== growerId`, so an open row is never shut.
    - Then `requestAnimationFrame` → reveal.
    - Then reveal again after 320ms. That waits out the accordion's 0.28s, while a row above may be closing.
    - Then focus the row's `button[aria-expanded]` with `{ preventScroll: true }`.
  - Reveal:
    - When the list scrolls on its own (`getComputedStyle(list).overflowY === "auto"`, from `lg`), set `list.scrollTop += row.top − list.top`. Only the pane moves.
    - Otherwise call `row.scrollIntoView({ block: "start" })`.
  - The route: remove `growerSearch`, its comment, and the two props.

- [ ] **Step 4: Run them; they pass,** with type check and lint.
  - Run `npx vitest run src/components/arrangement` → PASS.
  - Run `npx tsc --noEmit -p .` → no errors.
  - Run `npx eslint src/components/arrangement src/routes/backoffice/arrangement.tsx` → clean.

- [ ] **Step 5: No commit.** Ledger the task.

### Task 3: Browser check, screenshots, docs

**Files:**
- Scratchpad: `arrangement-scroll-check.mjs`. Rewrite Part 2 and the three translated-page blocks that type in the growers box. Update the touch and phone growers checks.
- Modify: `docs/UAT_CHECKLIST.md`: rewrite the growers-column item (~lines 84–89).
- Modify: `docs/superpowers/specs/2026-12-06-arrangement-grower-search-design.md`: add a superseded note under its status line.

**Interfaces:** Consumes the built app only.

- [ ] **Step 1: Rewrite the checks.** Part 2, desktop 1600×900:
  - alphabetical, with times (kept);
  - typing `משק` drops a list of exactly `named("משק")` with their times, while the column keeps all 24 rows and the count `24`;
  - the first match is highlighted; ↓ moves to the second; ↑ twice wraps to the last; `aria-activedescendant` follows;
  - Enter on a highlighted grower:
    - the list closes and the box is empty;
    - that row is `aria-expanded="true"` and is the focused element;
    - after 600ms its top is within 2px of the list area's top;
    - `scrollY` is unchanged;
  - clicking a suggestion lower down while another row is open above it: same end state, and the first row is closed (Focus 2);
  - choosing the already-open grower keeps it open (Focus 3);
  - Esc while open closes the list and keeps the text; a second Esc empties it (Focus 4);
  - the browser's × empties the box and closes the list;
  - `זזז` shows `אין תוצאות עבור "זזז"` in the list, with 24 rows still in the column;
  - after choosing a product, jumping to another grower leaves the customers board text and the chosen product unchanged (Focus 5);
  - with a product clicked on a customer's card, the list offers only `carriersOf(variety)` matches.

  Translated page:
  - open, ↓, no match, one more letter, then choose by click: no crash card, no page errors, and the list text stays in step;
  - the old A and B sequences, re-aimed: type `זזז`, click a product nobody brought, then נקה סינון or another product; no crash.

  Touch 390×844 (`hasTouch`):
  - the box text is ≥16px;
  - tap the box, type `משק`, tap the second suggestion: the row opens and the box is empty (Focus 1).

  Phone 390px: the box is above the list; choosing scrolls the page so the row sits below the sticky top bar, with no sideways scroll.

  Screenshots, light, dark and phone:
  - the list open;
  - the highlight moved;
  - the jump result;
  - no match;
  - with the product filter.

- [ ] **Step 2: RED.** Run the harness on the old build `dist-cust2`, which still narrows.
  Expected: the new Part 2 dropdown checks FAIL; Parts 1 and 3 pass.

- [ ] **Step 3: GREEN.** Build with the fake env into `dist-drop`. Grep that it has no `[a-z]{20}\.supabase\.co`. Run the harness in Chromium, then with `BROWSER=webkit`.
  Expected: every check passes in both engines.

- [ ] **Step 4: Docs.**
  - UAT item: alphabetical; typing drops a list with times; click, or ↓/↑ and Enter; the row opens at the top of the column and the box empties; the column keeps every grower; Esc closes the list and the × empties the box; no match message; a product clicked on a customer's card limits the list; on a phone, no zoom.
  - Superseded note in the old spec: "Approach B replaced A on 2026-12-06 at James's request; see …-grower-dropdown-design.md."
  - Keep CRLF in both files.

- [ ] **Step 5: Full suite.**
  Run: `npx vitest run --no-file-parallelism` (cwd `apps/web`).
  Expected: all pass. Run `npx tsc --noEmit -p .` and eslint over the changed files: clean. No commit. Ledger the task.
