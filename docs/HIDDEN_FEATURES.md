# Hidden features

Features the owner asked to hide for now, without removing them. The code
for each is still in place behind one switch, so it can come back by
changing that switch. A feature that was removed for good doesn't belong
here; this list is only for things that are switched off.

When you hide a feature, add a row. When you bring one back, or remove it for
good, delete its row.

| Hidden on | Screen | Feature | How to bring it back |
| --- | --- | --- | --- |
| 2026-12-18 | סידור | The "רשומות סידור" table at the bottom of the screen: every arrangement record on the day in one list (לפי מוצר / לפי מגדל / לפי לקוח), each with its quantity, price and price type, and שמור / מחק. It was the only place to set the price or price type of a single record; the board still writes quantities, and close fills in the product's price. | Set `SHOW_RECORDS_TABLE` to `true` in `apps/web/src/routes/backoffice/arrangement.tsx`, and bring back the records-table steps in `apps/web/e2e/arrangement.spec.ts` (removed in the same change). |
| 2026-12-18 | משתמשים | The "ייבוא משתמשים" button, which opened the bulk-import page (several users at once, each with a one-time link to choose a password). Users are added on the table's own "משתמש חדש" row instead. The page itself still works at /backoffice/users/import. | Set `SHOW_USER_IMPORT` to `true` in `apps/web/src/routes/backoffice/users.tsx`, and bring back the import steps in `apps/web/e2e/reference-data-users.spec.ts` (replaced in the same change). |
| 2026-12-09 | סידור, customer cards | The chevron on an order line that opened its per-grower allocation list, where each grower's arrangement could be changed or removed (✕). | Set `SHOW_ALLOCATION_LIST` to `true` in `apps/web/src/components/arrangement/customer-demand-board.tsx`. |
| 2026-12-09 | סידור, customer cards | Clicking an order line's name and numbers to narrow the growers column to the growers of that product ("מציג מגדלים עם …", cleared with "נקה סינון"). | Set `FILTER_GROWERS_FROM_LINE` to `true` in `apps/web/src/components/arrangement/customer-demand-board.tsx`, and restore the filter steps in `apps/web/e2e/arrangement.spec.ts` (removed in the same change). |
