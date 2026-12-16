# Varieties popup שמור / ביטול — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the Growers screen, the "מוצרים בעונה" popup holds a draft and has ביטול / שמור; in edit mode שמור fills the row's form, outside edit mode שמור saves straight to the database.

**Architecture:** `ProductMultiSelectCell` gains an opt-in draft mode (`onSave`): the popup body keeps its own copy of the selection, seeded on every opening, so anything that closes it without שמור simply drops the draft. `growers.tsx` uses it twice — edit cell (copy into `form`) and read cell (chips as the trigger, save via `save_grower`).

**Tech Stack:** React 19, TanStack Query, Supabase RPC `save_grower`, Playwright e2e, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-varieties-popup-save-design.md`

## Global Constraints

- Growers screen only. Users screen's blocked-products popup (no `onSave` passed) must behave exactly as today.
- No migration, no database change.
- Button copy: `ביטול`, `שמור`. Success toast for the read-mode save: `הנתונים נשמרו.`; failure: `השמירה נכשלה: …` (same as the row save).
- Click outside / ✕ / Esc = close and discard (James, 2026-12-16).
- Repo files are mostly CRLF: change existing files with Edit, not Write.

## Review Focus

1. **Stock warning in read mode** — unticking a variety with stock today must show "יש מלאי בזנים שיוצאים מהעונה"; its ביטול saves nothing; "שמור בכל זאת" saves the read-mode change, not the edit form.
2. **Another row in edit mode** — a read-mode save on row B must not end row A's edit or touch A's unsaved form.
3. **Reopening after ביטול** — the popup must show the last confirmed selection (form in edit mode, DB in read mode), not the dropped ticks.
4. **Row ✕ after popup שמור (edit mode)** — the database stays unchanged.
5. **Failed read-mode save** — toast shown, chips return to the stored list (optimistic rollback).

Items 1, 3, 4 are pinned by e2e tests in Task 3; 2 and 5 by the local browser check in Task 4.

---

### Task 1: Draft mode in `ProductMultiSelectCell`

**Files:**
- Modify: `apps/web/src/components/reference-data/product-multi-select-cell.tsx`

**Interfaces:**
- Produces (props added, all optional; existing `onToggle` mode unchanged):
  - `onSave?: (ids: Set<string>) => void` — when given, draft mode: `onToggle` is not used, the popup footer shows ביטול / שמור; שמור calls `onSave(draft)` then closes; ביטול closes.
  - `triggerLabel?: string` — accessible name of the trigger + dialog (`CellPopover`'s `label`); defaults to `label`. The picker's own `label` (search box "סינון …") stays `label`.
  - `trigger?: { className: string; content: ReactNode }` — passed through to `CellPopover`.
  - `onToggle` becomes optional (required only when `onSave` is absent).

- [ ] **Step 1:** Add an inner component `DraftPicker({ label, families, initialIds, onSave, close })` in the same file, holding `useState(() => new Set(initialIds))`, rendering `ProductFamilyPicker` (toggling the draft) and a footer `<div className="mt-3 flex justify-end gap-2">` with `<Button variant="secondary">ביטול</Button>` (→ `close()`) and `<Button>שמור</Button>` (→ `onSave(draft); close()`). It is mounted only while the popover is open, so each opening reseeds from `initialIds`.
- [ ] **Step 2:** In `ProductMultiSelectCell`, when `onSave` is given pass `CellPopover` a function child `(close) => <DraftPicker … close={close} />`; otherwise render today's tree unchanged.
- [ ] **Step 3:** Run `pnpm.cmd --filter web typecheck` → exit 0 (Users screen still compiles with `onToggle`).
- [ ] **Step 4:** Commit `feat(web): draft mode for the varieties popup (שמור / ביטול)`.

### Task 2: Growers screen — edit cell and clickable read cell

**Files:**
- Modify: `apps/web/src/routes/backoffice/growers.tsx`

**Interfaces:**
- Consumes: Task 1 props; `growerProductsSaveInput(grower, ids)` from `@/lib/grower-products-save-input` (a `GrowerCompany` satisfies its `OversightGrower` parameter; fields it omits are kept by `save_grower`).

- [ ] **Step 1 — edit cell:** `renderEdit` passes `onSave={(ids) => setForm((c) => ({ ...c, productVarietyIds: ids }))}`; delete `toggleProduct`.
- [ ] **Step 2 — read-mode mutation:** `quickSaveMutation` with variables `{ row: GrowerCompany; ids: Set<string> }`: `mutationFn` = `supabase.rpc("save_grower", toSaveGrowerRpcArgs(growerProductsSaveInput(row, [...ids])))`; `onMutate` patches `growerProductsQueryKey` for `row.id` (own `optimisticUpdate` keyed on the variables, not on `editingRowId`); `onError` rolls back + `השמירה נכשלה: …` toast; `onSuccess` = `הנתונים נשמרו.` toast + the same invalidations as `saveMutation` (growers, growerProducts, `invalidateGrowerReaders()`) but **never** `setEditingId`.
- [ ] **Step 3 — stock warning for both paths:** replace `stockWarning: SeasonStockLine[] | null` with `{ lines: SeasonStockLine[]; growerName: string; proceed: () => void } | null`. Extract `async function confirmRemovals(growerId, before: string[], after: Set<string>, growerName, proceed)` from `handleSave` (reads `readSeasonStock`, shows the warning or calls `proceed`; on read failure toasts and saves nothing). `handleSave` → `confirmRemovals(selected.id, …, form.name, save)`; read-mode `onSave` → `confirmRemovals(row.id, stored, ids, row.name, () => quickSaveMutation.mutate({ row, ids }))`. Dialog text uses `growerName`; "שמור בכל זאת" calls `proceed`.
- [ ] **Step 4 — read cell:** `render: (row) => <ProductMultiSelectCell label="מוצרים בעונה" triggerLabel={\`מוצרים בעונה — ${row.name}\`} families={catalogFamilies} selectedIds={new Set(stored)} onSave={…} trigger={{ className: "<full-width, text-start, rounded-md, hover:bg-surface-muted, cursor-pointer, focus ring>", content: <CellChipList … /> }} />`. The trigger is disabled while `quickSaveMutation.isPending` for that row (add a `disabled?: boolean` passthrough to `CellPopover`'s button if needed — one prop, no other change).
- [ ] **Step 5:** `pnpm.cmd --filter web typecheck` and `pnpm.cmd --filter web lint` → both exit 0; `pnpm.cmd --filter web test` → all pass.
- [ ] **Step 6:** Commit `feat(web): save a grower's varieties from the popup, in or out of edit mode`.

### Task 3: e2e specs

**Files:**
- Modify: `apps/web/e2e/reference-data-growers.spec.ts`

- [ ] **Step 1 — existing tests:** in both tests replace `await page.keyboard.press("Escape");` after ticking with `await picker.getByRole("button", { name: "שמור" }).click();` and update the comment above it (Escape now discards the popup's draft).
- [ ] **Step 2 — new test "the popup's ביטול drops its ticks; its שמור waits for the row's save":** edit a grower with no varieties → open popup, tick the fixture variety, click picker `ביטול` → reopen: `expect(checkbox).not.toBeChecked()`; tick again, click picker `שמור` → `expect(editingRow(page).getByRole("button", { name: "מוצרים בעונה" })).toContainText("1 נבחרו")`; press the row's cancel button → read `grower_products` for that company: `expect(ids).not.toContain(varietyId)`.
- [ ] **Step 3 — new test "outside edit mode, the popup's שמור saves at once":** on the read row click button `מוצרים בעונה — <grower name>`, tick the variety, picker `שמור` → `expect(row).toContainText(\`${family.name} — ${product.name}\`)`; poll `grower_products` → contains `varietyId`; the row shows no editing inputs (`ערוך` button still visible). Then reopen, untick, picker `ביטול` → DB still contains `varietyId`.
- [ ] **Step 4:** `npx tsc --noEmit -p apps/web/e2e` (or the web typecheck if it covers e2e) → exit 0. These specs run in CI on the PR (local stack); do not run them against dev or live without James's OK.
- [ ] **Step 5:** Commit `test(web): e2e for the varieties popup's שמור / ביטול`.

### Task 4: Local browser check (no hosted contact)

**Files:**
- Create (scratchpad only, not committed): `growers-popup-check.mjs` — Playwright + routed fake backend per the "Growers screen" recipe in memory `local-fake-backend-browser-harness` (build with `VITE_SUPABASE_URL`/`VITE_API_URL` on fake localhost ports, cwd `apps/web`; answer `companies`, `grower_products`, `product_varieties`, `product_families`, tRPC `auth.listUserEmails`, `rpc/save_grower`, a season-stock read; abort every other host).

- [ ] **Step 1:** Script the five Review Focus cases plus: Users screen blocked-products popup still has no footer and toggles live (no `onSave`). Record `rpc/save_grower` request bodies.
- [ ] **Step 2:** Run it twice → every case passes both runs. Expected: case 2 sends exactly one `save_grower` (row B only) and row A keeps its inputs; case 5 (fake returns 400) shows the failure toast and the chips revert.
- [ ] **Step 3:** Desktop + phone width (375×812) screenshot of the open popup with footer visible; check light and dark.

### Task 5: Ship

- [ ] **Step 1:** `git status` (no secrets), push branch, open PR (description ends with the Claude Code line). CI must be green, including the growers e2e.
- [ ] **Step 2:** Report to James with the preview link; merge is his.
