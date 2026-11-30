# הזמנות screen and the stock WhatsApp message: design

Date: 2026-11-30. Size: small change. Status: approaches agreed with James; this document awaits his approval.

## Why

The office uses הזמנות (`/backoffice/distributor-customer`) to see who has ordered today and to chase everyone
else. Today a sent order shows only as a green name plus a small grey time, the alphabetical list zig-zags
right → left → right, and the quantities inside an opened row are small (12px).

The stock WhatsApp messages name only the variety: "כל המשטחים + אוברבוקינג עבור עשור הוזמנו". On live, "עשור"
is a variety in 7 families, and some products differ only by size (איקרם (עשור) comes as L, XL and with no size).
So the office can't tell which product the message is about.

## What James decided

1. **Order.** Sent orders first, then everyone else, alphabetical (Hebrew) inside each group. "Sent" means
   `daily_orders.status = 'submitted'`.
2. **Columns.** From `lg` up, the first half of the sorted list runs down the right column and the rest down the
   left. They stay two independent lists. Below `lg`, it stays one column, unchanged.
3. **Sent rows (mockup option B).** Light green background (`accent-soft`), a green edge on the start side
   (the right, in this RTL app), and a tick before the name. The send time stays under the name ("נשלח ב-HH:MM",
   today's caption). The bell stays disabled on sent rows, as today.
4. **Closed days.** Every name stays green (today's rule), and sent rows keep the green row and tick
   (James: option 1), so a past day still shows who ordered.
5. **Numbers in an opened row (mockup option B).** 16px (`text-base`), bold, and a darker green in light mode
   (#065f46). Dark mode stays as it is today (#10b981). Zero quantities get the same size and stay grey
   (Claude's call).
6. **WhatsApp.** `stock_overbooking_reached` (message 10) and `stock_fully_exhausted` (message 11) name the
   product the way the other messages already do, with `message_product_name` (migration 0102):
   "family variety size". The family is left out when the variety has the same name, and the size is left out
   when there is none. Examples: "שרי וויטני עשור", "עגבניה תמר עשור XL". The message wording is otherwise
   unchanged.

## Not in scope

- מלאי מגדלים (`/backoffice/distributor-grower`) keeps its layout, rows and numbers. It can follow later if
  James wants.
- The counter, filter, search, bell, and the page heading ("בשם לקוח", raised separately) are unchanged.
- Who receives WhatsApp messages is unchanged, and messages already queued or sent keep their text.

## Must not happen

- Opening a row must not make other rows jump between columns or leave a gap beside it.
- Dark mode must not change.
- מלאי מגדלים must not change.

## Constraints

- The database change is one new numbered migration (0113) plus its `meta/_journal.json` entry (`when` = the
  time of writing). Claude never runs migrations. James runs 0113 on dev, and live applies it automatically when
  the PR merges, before the site deploys.
- `TwoColumnRowList`, `ExpandableEntityRow` and `FamilyGroupedLines` are shared with מלאי מגדלים. Every change
  there is an opt-in switch whose default is today's behavior, and only הזמנות turns it on.
- The app changes theme by swapping color tokens (`globals.css`), so there is no "light mode only" class.

## Approaches

| Part | Chosen | Rejected, and why |
|------|--------|-------------------|
| Columns | Sort, then split in halves into two independent lists | Browser-balanced CSS columns: rows hop to the other column whenever one opens. A grid pairing rows side by side: opening a row leaves a gap beside it. (These are the reasons the current layout exists.) |
| Shared parts | Opt-in switches, used only by הזמנות | Copying the components for one screen: two copies to keep in step |
| Number color | One new theme token: light #065f46, dark #10b981 | Reusing `accent-hover`: dark mode would turn brighter (#34c794), which James didn't ask for |
| WhatsApp name | `submit_order` looks the name up with `message_product_name(family, variety, sizes)`; 0113 re-creates it from 0111's body with that one change | A separate family placeholder in the template: more changes, same result. Composing the name at send time: needs a product id in the message data, more moving parts |

## Left to the builder

- Prop, class and token names, and where the sort/split helper lives (`lib/oversight-status.ts` already holds
  this screen's pure rules and has tests).
- Tests:
  - unit tests for the sort and the split
  - a domain test that both stock messages carry the full name
  - a check that 0113's function is 0111's with only the one change (the domain tests run it in CI)
  - a local browser check of the real route against the mockups, in light and dark mode and on a closed day,
    with no contact with production
- E2E runs against production only with James's OK.
