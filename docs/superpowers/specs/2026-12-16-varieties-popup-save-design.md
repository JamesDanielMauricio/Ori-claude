# Growers screen: שמור / ביטול in the "מוצרים בעונה" popup

Short design — approved by James 2026-12-16.

## Why

Today the varieties popup has only an ✕, and ticks wait in the row until the
row's ✓ (often scrolled off to the far right) is pressed — easy to tick, close
and forget to save. And changing a grower's varieties outside edit mode takes
pencil → popup → ✕ → ✓.

## What changes (Growers screen only)

Inside the popup, ticks are a draft until **שמור**. The popup gets two buttons
at its foot: **ביטול** and **שמור**.

| | שמור | ביטול / ✕ / Esc / click outside |
|---|---|---|
| Row in edit mode | Closes the popup and puts the draft into the row's pending form. Nothing is written until the row's ✓; the row's ✕ still discards everything. | Closes the popup; the row's form is exactly as before it opened. |
| Row not in edit mode (the varieties cell is clickable) | Closes the popup and writes the varieties straight to the database (save_grower, every other field kept as stored); the chips update at once. The out-of-season stock warning (Task 04) still comes first when it applies, and its ביטול saves nothing. A failed save shows the error toast and the chips go back. | Closes the popup; nothing saved. |

Click outside = close and discard (James chose this over "stays open").

## Non-goals

- The Users screen's "blocked products" popup (same building block) keeps
  today's behaviour.
- No database change, no migration.

## Approaches

1. **Draft inside the popup, `onSave(ids)` callback** — chosen. The popup
   seeds its own copy of the selection on every opening, so ביטול/outside is
   simply "close". Edit mode passes "copy into form"; read mode passes "save to
   DB". One component, two callers.
2. Keep toggling the parent's state live and snapshot/restore it on cancel —
   rejected: restore logic in two places and a window where the row shows
   un-confirmed ticks.
3. Separate dialog for read mode (like בשם מגדל's) — rejected: two different
   pickers for the same field on one screen.

## Left to the builder

- Read-mode save reuses `growerProductsSaveInput` (fields it omits are kept by
  save_grower) with the row's own stored values; same invalidations as the
  edit save.
- Read-mode cell is not clickable while a save is in flight; while another
  row is in edit mode it stays usable (it writes only its own row).
- The stock-warning dialog must continue whichever save asked for it.
