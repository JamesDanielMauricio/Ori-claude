# Hidden features

Features the owner asked to hide for now, without removing them. The code
for each is still in place behind one switch, so it can come back by
changing that switch. A feature that was removed for good doesn't belong
here; this list is only for things that are switched off.

When you hide a feature, add a row. When you bring one back, or remove it for
good, delete its row.

| Hidden on | Screen | Feature | How to bring it back |
| --- | --- | --- | --- |
| 2026-12-09 | סידור, customer cards | The chevron on an order line that opened its per-grower allocation list, where each grower's arrangement could be changed or removed (✕). | Set `SHOW_ALLOCATION_LIST` to `true` in `apps/web/src/components/arrangement/customer-demand-board.tsx`. |
| 2026-12-09 | סידור, customer cards | Clicking an order line's name and numbers to narrow the growers column to the growers of that product ("מציג מגדלים עם …", cleared with "נקה סינון"). | Set `FILTER_GROWERS_FROM_LINE` to `true` in `apps/web/src/components/arrangement/customer-demand-board.tsx`, and restore the filter steps in `apps/web/e2e/arrangement.spec.ts` (removed in the same change). |
