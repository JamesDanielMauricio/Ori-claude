# סידור customers board: family middle group — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With a variety selected, split the סידור customers board into three groups: ordered this variety / ordered another variety of the same family / everyone else.

**Architecture:** The split stays in the pure function `splitCustomersByVariety` (board-data.ts), which gains a
`familyId` argument and a third bucket. `CustomerDemandBoard` renders the middle group under a second dashed rule
and moves the search box to narrow both lower groups. No query, database or route change beyond passing data the
board already has (`selected.family`).

**Tech Stack:** React 19, TypeScript, Vitest (node + react-dom/server), Playwright e2e (CI only).

**Spec:** `docs/superpowers/specs/2026-12-12-arrangement-family-group-design.md`

## Global Constraints

- Middle rule text: `הזמינו זן אחר של ${familyName}`. Bottom rule text: `לא הזמינו ${familyName}`; with an empty
  family name (or no selected family), the old `לא הזמינו את המוצר הנבחר`.
- Same family = same `family_id`, never the name.
- Changing text stays one string in its own element (Chrome Translate).
- Group 1 is never narrowed by the search.
- Files are CRLF in the working tree: edit with Edit, not Write/sed.

## Review Focus

- A customer who ordered BOTH the selected variety and a sibling → group 1 only (Task 1 test).
- A middle-group customer moved up with + → group 1, gone from the middle (Task 1 test).
- A search that matches only middle-group customers → the bottom rule is not drawn, the count is right (Task 2 test).
- No selected family (null) → two groups, old bottom text (Task 1 + Task 2 tests).
- Nothing selected → unchanged: no rules, only customers with lines (Task 1 test).

---

### Task 1: three-way split in board-data

**Files:**
- Modify: `apps/web/src/components/arrangement/board-data.ts` (`CustomerOrderLine`, `buildBoard` line push ~619, `CustomerSplit` + `splitCustomersByVariety` ~859-901)
- Test: `apps/web/src/components/arrangement/board-data.test.ts`

**Interfaces:**
- Produces: `CustomerOrderLine.familyId: string` (from `variety.family_id`).
- Produces: `splitCustomersByVariety(customers, varietyId: string | null, promoted: ReadonlySet<string>, familyId: string | null): CustomerSplit`
  where `CustomerSplit = { ordering: CustomerDemand[]; family: CustomerDemand[]; other: CustomerDemand[] }`.
  `family` = no line for `varietyId`, not promoted, and some line with `familyId === familyId` (empty when `familyId` is null).
  Input order is kept in every bucket.

- [ ] **Step 1: failing tests** in a new `describe("splitCustomersByVariety")`:
  - `buildBoard` gives each order line its variety's `familyId`.
  - nothing selected → `ordering` = customers with lines, `family` and `other` empty.
  - selected variety X of family F: orders X → ordering; orders sibling Y of F → family; orders only Z of family G → other; no lines → other.
  - orders X and Y → ordering only.
  - promoted customer who ordered Y → ordering, not family.
  - `familyId` null → `family` empty, Y-orderer in `other`.
- [ ] **Step 2:** run `pnpm.cmd --filter web exec vitest run src/components/arrangement/board-data.test.ts` → FAIL.
- [ ] **Step 3:** implement as in Interfaces.
- [ ] **Step 4:** re-run → PASS. `tsc` will fail in customer-demand-board until Task 2 (synthetic line lacks `familyId`) — Task 2 fixes it.

### Task 2: render three groups; search narrows both lower groups

**Files:**
- Modify: `apps/web/src/components/arrangement/customer-demand-board.tsx` (split call, rules, search, count, synthetic line `familyId: selected.family.familyId`)
- Modify: `apps/web/src/routes/backoffice/arrangement.tsx:119-123` (comment only)
- Modify: `apps/web/e2e/arrangement.spec.ts:170-172` → `` `לא הזמינו ${grower.familyName}` `` (its fixture family has one variety, so no middle group)
- Modify: `docs/UAT_CHECKLIST.md:93-100` (describe the three groups and the box)
- Test: `apps/web/src/components/arrangement/customer-demand-board.test.tsx`

**Interfaces:**
- Consumes: Task 1's `splitCustomersByVariety(..., familyId)` with `familyId = selected?.family.familyId ?? null`,
  family name `selected?.family.familyName ?? ""`.

Rendering (below group 1, only while a variety is selected and `family.length + other.length > 0`):
first rule = middle text if `family.length > 0`, else bottom text → search box → middle cards (filtered) →
bottom rule only if `family.length > 0` and filtered bottom is non-empty → bottom cards (filtered). When both
filtered lower groups are empty: the existing no-match / moved-up message. Count: `ordering + visibleFamily + visibleOther`
`מתוך` `ordering + family + other` while narrowing. Middle cards use `section="other"` (they get +).

- [ ] **Step 1: failing tests.** Fixture gains a selected family (`selected` with `family: { familyId: "f-mango", familyName: "מנגו", ... }`) and a customer ordering a sibling mango variety. Update `RULE` to the new bottom text; add:
  - order on screen: group 1 cards → `הזמינו זן אחר של מנגו` → box → sibling-orderer → `לא הזמינו מנגו` → the rest.
  - no sibling-orderer → no middle rule; the first rule is `לא הזמינו מנגו`, box under it.
  - search matching a middle and a bottom customer narrows both; count `X מתוך Y` over all three groups.
  - search matching only the middle customer → bottom rule absent.
  - `selected: null` → old text `לא הזמינו את המוצר הנבחר`, two groups.
  - existing box/count/no-match/moved-up tests keep passing (adjusted for the extra customer).
- [ ] **Step 2:** run `pnpm.cmd --filter web exec vitest run src/components/arrangement/customer-demand-board.test.tsx` → FAIL.
- [ ] **Step 3:** implement; update e2e text, route comment, UAT checklist.
- [ ] **Step 4:** both test files PASS; whole web suite (file by file if the xlsx timing test flakes), `tsc`, `eslint` clean.
- [ ] **Step 5:** real-browser check of the built app against the local fake backend (three groups, search, +), light and dark.
- [ ] **Step 6:** commit (only when James asks).
