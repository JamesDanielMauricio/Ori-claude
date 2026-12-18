# Schema Decisions

A running log of non-obvious decisions made about `packages/db`'s schema — the "why," not the
"what" (the schema itself is the source of truth for that). Newest entries first.

---

## 2026-12-18 (latest) — WhatsApp: a message is checked for someone to send to when it is queued (`0125`)

**Context.** James, 2026-12-18: "whatsapp messages should check group ids and phone numbers before
sending". On live, 29 of the 47 "shop open" messages of 2026-12-17 went to customers with no login
or no phone number. The dispatcher deployed on live (2026-11-08) closed each as **sent** with no
recipient; the one on main (`0124`) would make each a final failure, so the sidebar's red count
would show them at every shop open.

**What changed.** A `before insert` trigger on `notification_outbox`
(`notification_outbox_skip_without_recipient`) asks `outbox_has_recipient`: can this message reach
anyone, by its type's routing (`0107`)? That means the company's WhatsApp group, and/or a user of
the company with a usable phone number (for a row that lists its people, `0104`, one of those
people). If not, the row is marked skipped at once, with `0124`'s Hebrew reason
(`outbox_no_recipient_reason`) in `last_error`. It is never claimed, never sent, never counts as a
failure, and is never sent again. The WhatsApp log's "לא נשלחו" section now gives each skipped
row's reason: no recipient, an inactive company, or a switch that was off.

**Choices.** At queue time, in one trigger, because every message type is queued into the same
table: shop open, day open and close, orders, picks, stock and reminders are all covered, and so
is any type added later. Skipped rather than left out, like `0088`'s inactive companies, so the
office can see who could not be reached and why. Not a failure: the dispatcher's `no_recipient`
(`0124`) stays for a message whose group or phone numbers went after it was queued.
`outbox_has_recipient` repeats `resolve_outbox_dispatch`'s routing without writing the message.
`routing.test.ts` checks, for every routing case, that the two agree. `resolve_outbox_dispatch`
itself is unchanged, because the dispatcher on live still calls it. Inactive companies keep
`0088`'s reason, since that trigger fires first (name order).

**Trade-off.** A message skipped here cannot be sent again (`0048`'s rule for skipped rows). Once
the office adds the phone number or the group, that company's next messages go out.

---

## 2026-12-17 — WhatsApp: three tries, a final failure the office is told about, a 2-minute schedule (`0124`)

**Context.** Dev brief "WhatsApp retries and failure alerts" (2026-12-17). A failed message was
tried five times over about 1¾ hours (waits of 2/10/30/60 minutes, `0078`), and nobody was told
when it finally failed unless they opened "הודעות WhatsApp". A message with nobody to send to — no
WhatsApp group and nobody with a usable phone number, as its type routes (`0107`) — was closed as
**sent** without a word. The schedule ran every 10 minutes.

**What changed.** Three tries: a failed try waits 2 minutes, the second 4, the third is a **final
failure**. A message with nobody to send to is a final failure at once, with the reason in
`last_error` (`outbox_no_recipient_reason`, one Hebrew sentence per routing case); the dispatcher
settles it as the new outcome `no_recipient`. The schedule runs every 2 minutes; new messages still
go out right away (`0079`). `notification_deliveries` gains `max_attempts`. A row trigger on the
queue sends 0060's live-update message when a message becomes a final failure, is sent again, or
goes out after being sent again — at no other write, so the dispatcher's every-run writes still
refresh nobody. The backoffice sidebar shows a red count of final failures (last 7 days) linking to
the WhatsApp log, which now lists final failures (with the reason and "שלח שוב"), then pending,
then sent. "Send again" is unchanged in the database: three fresh tries, due now, `sent_targets`
kept.

**Choices.** No new columns: a final failure is `attempt_count >= outbox_max_attempts()` (3), the
field `0048` already used to close a row for good, and a no-recipient row goes straight to 3.
Waits count from when the run took the row (`claimed_at`), and a run claims a retry up to 15
seconds early, so a retry lands on the schedule tick it is due at rather than one tick later; 15
seconds is also short enough that a run (100-second budget) can never take back a row it failed
itself. "Not sent within 12 hours" (`expired`, `0078`) also counts as a final failure on the
screen and in the sidebar: nothing sends it on its own either. Unsent rows that already used 3 or 4
of the old five tries read as final failures from `0124` on.

**How it was checked.** PGlite (PostgreSQL in WASM) with the real `0060`/`0078`/`0107` functions
and stubs for Supabase's schemas: the waits, the final failure, the slack, every no-recipient reason,
send again, the trigger firing on exactly the three changes, the schedule and its Vault guard, and
a second run of `0124` (37 checks). The dispatcher's Deno tests (26, incl. 6 new). CI runs the
domain database tests and the dispatcher against the real stack.

---

## 2026-12-10 — Picks in tenths of a pallet (`0117`, decision D18)

James, 2026-12-10: "growers should be able to pick half pallets. so decimal should be allowed". This
settles D18: a pick takes one decimal place, like an order or an arrangement (`0085`).

- **The database:** `0109`'s `daily_pick_products_pallets_picked_whole` is replaced by
  `daily_pick_products_pallets_picked_tenths` (`pallets_picked = trunc(pallets_picked, 1)`). The
  range (0 to 9,999) and the column (`numeric(10,2)`) are unchanged; every stored pick was whole,
  so every one passes.
- **The screens:** the grower's pick boxes (נקטף / עודף, also in the office's "בשם מגדל" pencil) and
  the office's stock dialog on the arrangement board take one decimal place, as the order boxes do
  (`limitToOneDecimal`): 2.5 stays 2.5, and 2.55 is cut to 2.5 as it is typed. They used to cut "2.5"
  back to 2 (note "מספר שלם בלבד").
- **The upload ("בשם מגדל", Excel):** a picked count may hold one decimal place (2.5, or "2,5" as
  text); 2.25 is refused, never rounded. The template's own cell check and its instructions say the
  same.
- **Leftovers:** a leftover box takes tenths too. The database already held a changed leftover to
  tenths (`0109`), and a carried-over one could already be fractional.
- **Not changed:** auto-arrange, the board and the WhatsApp texts already counted and wrote tenths,
  for leftovers and orders.

---

## 2026-11-12 — Each order line records the price it was saved at (`0101`)

James's call, 2026-11-12: a record kept for later use. No screen shows it. `daily_order_products`
gets `price`, `price_range_from`, `price_range_to` and `price_type`, typed as on
`product_varieties`, and `submit_order` fills them from the product at the moment of the save. Nothing
the browser sends is used for it. Bubble's order lines have kept the same record since 2026-09-08
("price type", "price value (fixed)", "price value (range)").

- **By the type, as the shop shows it.** מספר records the type and the price, טווח the type and both
  ends, a תקליט type the type alone. With no type, a price reads as מספר and both ends of a range as
  טווח, as `priceTypeOf` reads them; otherwise nothing. A number the type hides is never recorded.
- **Only for a customer who may see prices**: their company's `can_see_product_prices` and the day's
  `daily_shops.can_see_prices`, the test the shop applies before it shows a customer a price (0072).
  A staff save on a customer's behalf follows the customer's permission, not staff's, as Bubble did
  (every one of its 1,171 staff-made lines for companies without the permission is empty). It is both
  switches, not the company's alone, because customers can read their own order lines straight from
  the API (`daily_order_products_select_own`): a price recorded on a day the shop hides prices would
  reach them there.
- **Every save records every line again**, untouched lines included (James chose this over keeping
  each line's first price), so a line holds the price of its last save. A save that may not see
  prices records nothing and clears nothing. A line the prune zeroes (arranged, no longer ordered) and
  a line for a product blocked for the customer keep their record.
- **Nothing else changes.** `submit_order` keeps 0093's arguments, grants and every other effect. That
  was checked against the database before `0101` on PGlite, and ten deliberately broken copies of the
  migration were each caught. Lines saved before `0101` have no record, and nothing is backfilled.
  Either deploy order works: the web app reads none of it.

---

## 2026-11-12 — Price types are Bubble's closed list (`0100`)

James's call, 2026-11-12: the price type is Bubble's "Price Types" option set, not free text.
`product_varieties.price_type` and `arrangement_records.price_type` become the enum
`public.price_type`, stored as codes, in Bubble's order:

| Code | Shown as | Its price |
| --- | --- | --- |
| `record` | תקליט | its name |
| `record_minus_0_5` … `record_minus_2` | תקליט - ₪0.5 … תקליט - ₪2 | its name |
| `record_plus_0_5` … `record_plus_2` | תקליט + ₪0.5 … תקליט + ₪2 | its name |
| `fixed` | מספר | the price |
| `range` | טווח | the range from–to |

- **The type decides which price is shown**, as in Bubble (its products table: "range" shows
  from - to, "fixed_price" the price, any other type its Display). The shop, the products screen
  and the customer's closing message all follow it. With no type, a row shows the numbers it
  has, a fixed price first (0083's rule). The list, the Hebrew names and the rule are in
  `packages/shared/src/price-type.ts`; `public.price_type_label` repeats the names for the message,
  and a test keeps the two the same.
- **Saving.** The screens pick the type from a list, and show only the boxes it uses: מספר one
  price, טווח from and to, a תקליט type none. A save sends only those numbers, so a number hidden
  by the type is not stored behind it. מספר needs its price; טווח both ends, from no higher than
  to. The database functions take the type as text as before (same signatures and grants) and
  refuse anything that is not a code (`22P02`).
- **Closing the day.** `populate_arrangement_prices` prices a record by its type (its own, else its
  product's): מספר copies the price, טווח the range, a תקליט type only the type. A number the
  product's type hides is never copied. The customer's message line now carries `priceType`, under
  the same price permission as the price, and a תקליט line reads "… — תקליט + ₪1".
- **The stored values.** A code stays itself and a Bubble caption becomes its type. Anything else,
  and no value, becomes what its numbers say: a price makes it מספר, both ends of a range טווח.
  The live project held only Bubble's captions (checked 2026-11-12), and records priced before
  there were types become מספר. No number is changed. A price left on a תקליט product stays
  stored and unseen, as in Bubble, until the product is next saved. The Bubble importer maps
  captions the same way.
- **Rollout.** Either order works. The web build reads Bubble's captions as well as the codes, and
  sends only codes, which the old text column accepts. James applies `0100` on production. Safe to
  run again.
- Supersedes the 2026-07-10 entry's note that `price_type` stays free text.

---

## 2026-11-12 — The customer rating is removed (`0099`)

James's call, 2026-11-12: Bubble never had a customer rating, so Ori does not either. `0099` drops
`customer_scores` and `set_customer_score` (0074), and every rating entered with them. The
customers screen loses its "דירוג" column, and a repeat import has no ratings to keep.

- **"הצע סידור" without it.** The third step of a customer's rank was the owner's priority: half
  the rating, half the family habit. It is now the family habit alone (the owner's 1–5 product
  score), and a customer of under 30 days, who has no habits yet, is given the lowest, 1. That is
  the ranking every customer without a rating already had (no rating counted as 1), so suggestions
  change only where a rating had been entered. Checked against the old engine on 6,000 random days
  with nobody rated: the same proposal every time.
- **Rollout.** The web app first, then `0099`. A build from before it still reads the table: its
  customers screen would say the ratings failed to load, and its "הצע סידור" would fail. James
  applies `0099` on production. Safe to run again.
- Supersedes the 2026-10-12 entry, and the `customer_scores` notes in the 2026-10-15 entry and
  under `0084`.

---

## 2026-11-12 — A customer that never ordered can be deleted, even while a shop is open (`0098`)

James's rule, 2026-11-12. A customer added while a day's shop is open still gets that day's order
header straight away (`save_customer`, `0080`), and with no order lines: that stays. But the
header, and the shop-open message `0080` queues for the customer, both name the company with
foreign keys that don't cascade, so the Customers screen refused to delete a customer that had
never ordered ("הרשומה כבר בשימוש"). Every customer active when a shop opens gets the same empty
header (`open_shop`), so a long-standing customer that never ordered was stuck the same way.

- **`delete_customer(company)`**, security invoker, backoffice only, now behind the screen's delete
  button. It deletes the customer's orders that were never placed (no order line, no
  `order_submission_logs` row), the messages addressed to it, then the company.
- **Real history still blocks it.** An order with a line, an arrangement or a user makes the final
  delete fail with `23503`, the whole call rolls back, and the screen says what it always said: in
  use, make it inactive instead.

---

## 2026-11-12 — A new day's carried-in leftover comes from the day opened before it (`0097`)

Found on the live app on 2026-11-12: `bootstrap_grower_pick` and `sync_grower_picks` seeded a new
line's carry-in from the grower's latest line by `trade_date`, including a day dated after the one
being filled. The calendar can open a day for any date from today on, so closed test days dated
13.11 and 14.11 (opened on 9 and 10 November) made the 12.11 day carry in 14.11's leftovers instead
of what was left when 11.11 closed.

- **James's rule:** by when the trading day was created. Only one day can be open at a time, so
  days are opened and closed one after another, and creation order is the order they happened in,
  whatever date each was given.
- **Only days created before the one being filled count**, newest first. `trade_date`, then the
  pick's own creation time, break ties. Imported days keep Bubble's creation time, so their order
  holds too.
- Lines that already exist keep their carry-in. James applies `0097` and `0098` on production.

---

## 2026-11-12 — Crash Trail: a temporary record of each screen crash (`0096`)

A debugging aid, not part of the business, to be removed when it has done its job ("remove Crash
Trail"). A blank screen was reported that could not be reproduced. Nothing in the app reports
browser errors to a server, so no log held it.

- **`crash_trail`**, one row per screen crash and nothing else: the web app's screen safety net
  (`ScreenErrorBoundary`) writes it when it catches a crash. Moving around the app writes
  nothing; the last 20 steps (screens opened, controls clicked by their labels, never what was
  typed) are kept in the browser's memory until a crash saves them with the row.
- **Fields:** the user (`user_id`, plus their name and role at the time), the screen, the error and
  where in the code it was thrown, `breadcrumbs`, the browser, and the deployment
  (`app_version`).
- **Who:** anyone may add a row, signed in or not, but `user_id` is empty or the caller's own. Only
  backoffice reads; nobody changes or deletes a row through the API, or sets its id or time.
  Fields have length limits and `breadcrumbs` at most 20 entries.
- **Rollout.** The web app can go first: until `0096` runs, a crash's save fails silently and only
  the record is lost. James applies `0096` on production. Safe to run again.
- **Removal** (`apps/web/src/crash-trail/README.md`): the web app's `src/crash-trail/` folder, its
  one line in `main.tsx`, the `crash_trail` types entry, its CI test, and a migration that drops
  the table. These can go in any order; nothing else depends on them.

---

## 2026-11-11 — A customer may name a preferred grower, as words in the line's comment (`0095`)

Release workbook Task 36. The client: "When more than one grower has the selected variety in stock
for the business day, show a small button allowing the customer to choose a preferred grower. Add
that choice only to the existing order comment field; it must not affect allocation or other
business logic." Built to these rules, set out to James before the work started (2026-11-11): the
choice goes into the product LINE's own comment (the row's "+ הערה"), not the order's "הערה
כללית"; it reads "מגדל מועדף: <name>", kept beside any other text with " · ", replaced by a new
choice and removed by "ללא העדפה", and the comment stays free text; the button shows only when two
or more growers have the variety in stock that day, and only on an order that can still be changed;
customers see grower names and nothing else; staff ordering on a customer's behalf get it too.
Since 2026-12-16 (client's request) the choice is no longer a button of its own: it sits under the
comment box in the line's one popup (`LineNoteDialog`), which shows the comment without the
preference and writes it back in on "אישור" (`line-note.ts`). The stored text is unchanged.

- **Why a function.** The order screen cannot tell when there is a choice: customers cannot read
  growers' picks or companies (`0066`), and the shop catalog adds every grower's picking into one
  total. `get_variety_growers_for_customer(day, company)` returns one row per (variety, grower
  name), only for varieties that two or more growers have in stock. "In stock" is the catalog's own
  "picking", per grower instead of summed: `pallets_picked + leftover_pallets > 0` on that grower's
  line for the day, whatever the state of the pick, active growers only. Two growers with the same
  name count once, since the customer could not tell them apart.
- **Who may see what.** Security definer, with the catalog's caller rules: a customer reads their
  own company's, only backoffice may name a company (42501 otherwise), and a caller with no profile
  or an inactive company is refused. Two rules stricter than the catalog. Growers are refused —
  the catalog is open to growers (see the `0076` entry), but this would tell one which competitors
  have a product today, which their own rules never let them read. And a customer gets names only
  for a day whose shop is open (`shop_open`), the only time their order can change: every day's id
  is readable and the catalog lists a closed day's products too, so otherwise one call per past day
  would give the history of which growers had what in stock. For any other day a customer gets no
  rows, not an error, so a screen left open as the shop closes just loses the button. Staff may
  read any day — they still change orders after the shop closes, and read picks and companies
  directly anyway. Rows are limited to the varieties the catalog itself returns for the same
  caller, day and company, so blocked products (`0072`), categories (`0090`) and the customer/staff
  lists (`0064`) apply without being restated. That holds inside a second security definer
  function because the catalog asks who is calling through `auth.uid()` (directly, and inside
  `current_role()` and `current_company_id()`, `0088`), which reads the request's sign-in, not the
  database role running it. Signed-out callers cannot execute it.
- **What did not change.** No table, column, trigger, policy or other function. The preference is
  only text in `daily_order_products.comment`, saved by `submit_order` as any line comment is —
  which also means it is saved only with a quantity (a 0-pallet line is skipped), and the chooser
  says so. Nothing in the database reads it; allocation, arranging, stock, messages and
  `submit_order` are untouched. The distributor sees it wherever line comments already show on the
  arrangement board. A web test (`arrangement-engine-input.test.ts`) holds that the same day with
  and without a preference gives the arrangement engine the same input and the same proposal.
- **Rollout.** The web app can go first: until `0095` runs, the call fails, the screen reads that
  as "no growers", and the button simply does not appear — nothing else on the order screen waits
  for it. James applies `0095` on production. Safe to run again.

**How it was checked.** Not run against a database: there is no Docker on the machine it was
written on, so neither the migration nor its tests ran. CI tests added in
`customer/customer.test.ts` (two growers with stock named — one of them with only carried-in
pallets; a grower with nothing in stock and an inactive one not named; a variety only one grower
has gives no rows; a customer user's blocked product gives none, while a colleague and staff still
see it; backoffice may name a customer; a customer naming any company, a grower, and a signed-out
caller are refused; a customer gets no names once the shop has closed or for a closed day, while
staff still do); they typecheck. The web side's pure rules (reading, setting and clearing the
preference in a comment, including words the customer typed after the name with a comma, a space or
a dash, and a preference that does not start the comment) and the arrangement guarantee above have
unit tests, run.

---

## 2026-11-09 — Workbook Tasks 30 and 32, James's rulings: `0086`–`0091`

James's answers (2026-11-09): prices hidden from growers; the per-customer cap removed; an inactive
company's users lose access and its messages stop; no recent-sign-in rule for a password change;
backups and exports owned by distributors/admins; staff may still edit orders after the shop closes
(0071 stays); a closed pick blocks arranging; customers see only their category; no alert when a
company is added mid-day; an inactive grower's data for the day is deleted; and Ori's way kept for
arranging above the order, growers and pickup time, and ending a day with no shop.

- **Growers no longer read prices (`0086`, then `0091`).** Row-level security works on whole rows,
  and growers share the database role with staff, so the price columns cannot be cut out of the rows
  a grower reads. Growers instead stop reading `product_varieties` at all (the step 0056 took for
  customers): `get_pick_lines` gives a pick's lines with names and no price, for that grower or
  staff. Two steps because the grower screen deployed today still reads the table: 0086 only adds
  the function; **0091 closes the table to growers and is run after the web app is live.**
- **The per-customer cap is removed (`0087`, then `0091`).** Nothing ever read
  `product_customer_caps`. `save_product` stops writing it and keeps its last argument as optional and
  ignored, so the Products screen deployed today keeps saving; 0091 drops the table once the new web
  app is live (today's screens still read it).
- **Making a company inactive (`0088`).** `current_role()` and `current_company_id()` return nothing
  for a user of an inactive company, so every rule and privileged function refuses them; staff are
  exempt, so a mistaken change to the office's own company cannot lock it out. `my_account_is_active()`
  lets the app sign such a user out with the reason. A message queued for an inactive company is
  skipped at once, and its waiting messages are skipped when it is made inactive — by trigger, so
  the WhatsApp sender needs no redeploy. `sync_grower_picks` (every grower save) deletes an inactive
  grower's pick for the open day, with what was arranged from it; made active again, the grower gets
  a new pick with its leftovers carried in, as before.
- **A closed pick blocks arranging (`0089`).** One trigger on `arrangement_records` refuses adding,
  re-sizing or removing an allocation of a closed pick (code P0010, Hebrew message); a price change,
  the importer and cascaded deletes (a discarded day, an inactive grower) are not refused. The grid
  shows a closed pick's cells read-only and "הצע סידור" proposes nothing off it.
- **Customer categories (`0090`).** Bubble's option set — פרי, ירק, פרי / ירק — becomes
  `produce_category`; `product_families.category` (free text until now) takes it, the old text read
  into it. A customer user's own category (`profiles.product_category`, Bubble's User field — the
  Company field of that name is empty in Bubble) limits their shop to that category and "both";
  staff lists are unchanged. One difference from Bubble, on purpose: a product already on the
  customer's order with pallets stays visible to them, because the order screen sends back only the
  lines it shows and `submit_order` removes the rest — hiding it would delete it on their next save.
  `save_user` takes the category as an optional argument (left out = kept).

**How it was checked.** All six on a copy built from every migration (PostgreSQL 17 in WASM): 55
checks, including run-twice. A whole trading day replayed with and without them (0091 included):
identical, every table and all 89 messages. CI tests added for the closed pick, the categories and
the inactive company; the e2e grower test covers growers reading their lines through the function.

---

## 2026-11-09 — Part-pallet orders and arrangements, to one decimal place (`0085`)

Workbook Task 35, the client's request of 4 November. James's decision (2026-11-09): the
customer's quantity dropdown becomes a typed number, with the most they can order at that moment
shown beside it.

- **What a save may hold.** Order lines (`daily_order_products.pallets_ordered`) and arrangements
  (`arrangement_records.quantity_pallets`) take any number of pallets with at most one decimal
  place — 0.4, 2.5, not 0.14. The columns already kept two decimals (`numeric(10,2)`), so storage
  did not change. A trigger on each of the two tables refuses a second decimal place on a save by
  a signed-in user, when the quantity changes: one trigger per table rather than a check inside
  each writer, so `submit_order`, `arrange_to_customer`, the arrangement-record functions and
  `save_arrangement_proposal` are all covered without being restated. The importer and migrations
  run as the database owner and are not checked, so Bubble's history imports as it is; values
  already stored are left alone. The same rule is `packages/shared/src/pallets.ts`, used by the
  screens and the zod schemas.
- **`save_arrangement_proposal`** (`0075`) refused anything but whole pallets; it now takes one
  decimal place. Its body is otherwise `0075`'s.
- **Messages** write quantities without trailing zeros (`trim_scale`): "0.4 משטחים" and "3 משטחים",
  where they were "0.40" and "3.00". `compose_order_details_text` is otherwise `0083`'s.
- **The customer's limit**, shown beside the box, is the higher of what the stock still allows them
  (`max_orderable_for_customer`, cut down to tenths) and what they already have saved — a saved
  quantity stays theirs when stock drops, since `0068` holds only an increase to the limit. A send
  with a line above it is stopped on the screen, naming the lines; the server's check is unchanged.
  Staff ordering on a customer's behalf see no limit, as before.
- **Auto-arrange ("הצע סידור")** counts in tenths. A part-pallet order is filled exactly when there
  is enough; in a shortage the owner's rounds stay one pallet each, a part-pallet order gets its part
  in the first round, and the last of the stock goes to the next in line even when it is part of a
  pallet. A day of whole pallets comes out as before, pallet for pallet: every existing engine test
  passes unchanged except the four that pinned "whole pallets only".
- **Not changed (decision D18):** picks and leftovers stay whole on the screens until the client
  says otherwise. A leftover can still come out fractional at the end of a day on which part of a
  pallet was sold. *Decided 2026-12-10, migration `0117`: picks take tenths too — see that entry.*

**How it was checked.** `0085` on a copy built from every migration (PostgreSQL 17 in WASM): 26
checks, including the old behaviour before it (0.14 stored, a 0.4 proposal refused). A whole trading
day replayed with and without `0085`: identical. The real built app in Chromium against that copy:
the limit shown and turning red when passed, the send stopped, 0.45 cut to 0.4 as it is typed, a
0.5 order sent, saved and read back, and 0.4 typed into the arrangement grid saved. CI tests added.

---

## 2026-11-09 — Release workbook tasks 24–29, 37 and 20: `0080`–`0084`

James asked for "the rest" of the release workbook, without over-engineering. His decisions
(2026-11-09): Bubble stays live until a later switch-over (so the final import is still ahead);
completing a grower sends its messages at once (Task 25); price ranges show as ranges, like Bubble
(D8, Task 27); the shared temporary password stays (D9). No change is made on the Bubble side.

- **`0080` — a customer added after the shop opens can order that day (Task 24).** Only `open_shop`
  created the day's order headers, so a customer added or made active later was refused
  ("no daily order"). `save_customer` now adds the header when an active customer is saved after
  the shop opened, and one `shop_open` message while it is still open — only if the header is new,
  so it never repeats. Done in the save function, not a trigger: test fixtures and the importer
  insert companies directly and must not get headers or messages.
- **`0081` — completing a grower sends its messages; the transporter gets its own (Tasks 25, 26,
  part of 29).** The truck icon (`set_pick_closed`) queues the grower's sale message and the
  transporter's pickup message through one shared step (`queue_grower_sale_messages`) and stamps
  `daily_picks.completion_messaged_at`; the end of the day skips stamped picks; reopening clears the
  stamp, so the next completion or the day's end sends an up-to-date message. The transporter
  template `close_arrangement_grower_transporter` names the grower and the pickup time; its key
  keeps the grower switch in the dispatcher with no redeploy. Bubble's "Should not receive
  arrangement?" returns as `companies.no_arrangement_message` (stops only the grower's sale message,
  as Bubble's Main alert 8 does; imported from Bubble).
- **`0082` — WhatsApp groups, the opt-out on the Growers screen, a cap on office messages (Task 29).**
  A group id another company already has is refused on save (app saves only — the importer and
  migrations are not checked, so a cutover import of Bubble's data as it is cannot fail on it;
  ids already shared stay until changed). `save_grower` takes the opt-out as an optional last
  argument; left out, it keeps the setting (the "בשם מגדל" products dialog leaves it out). Office
  messages are capped at 5 of one kind about one company or product per 10 minutes.
- **`0083` — price ranges and prices in the closing message (Tasks 27, 37).** At the end of the day
  a record with no price of its own whose product has a range keeps the range
  (`arrangement_records.price_range_from/to`) instead of the midpoint, and the closing message
  writes it "₪10–₪12" (the shop already did). The message shows prices only when the day's shop
  shows them AND the customer's company may see them — the rule the shop has followed since `0072`.
  Days already closed keep their prices.
- **`0084` — the importer lock (Task 28).** `bubble_import_lock`: a row there and the importer refuses
  to run against that database. Created empty; to be locked after the cutover. The importer also
  needs `IMPORT_STAFF_EMAILS` (the reviewed staff list) for a `--commit` run, and a repeat import
  keeps company ids and the customer scores (Task 20) — and, since 2026-11-12, product family and
  variety ids too, so a product code (a variety's id, copied from the products screen into picking
  upload files) stays valid through the final import. Public sign-up is off in
  `supabase/config.toml`; the hosted project has its own switch.

**Not built, and why.** Task 23 and the Bubble parts of 31 are Bubble changes (James: none). Task 35
(one decimal place) waits on how a customer should enter a fraction. Tasks 36 and 38 wait on the
client (D21; the sample file and the screen). Task 34 needs the review's test backlog, which is not
in the repo. Parts of 30 and 32 need a ruling (see the release workbook).

**How it was checked.** Each migration on a copy built from every migration (PostgreSQL 17 in
WASM): `0080` 20 checks, `0081` 26, `0082` 21, `0083` 13, including the old behaviour failing where
it should. A whole trading day replayed with and without `0080`–`0083`: every table identical
except the expected messages (transporters' new template, customers' price rule), with the same
number of messages. The importer's guards on a real PostgreSQL 17 against the 12 October live
export (dry runs). CI tests added for each.

---

## 2026-11-09 — Every WhatsApp message goes out right after it is queued (`0079`)

**Context.** James's rule (2026-11-09): every WhatsApp message is sent right after it is queued.
Only the office's reminder bells and the delivery screen's "send again" started the dispatcher at
once (from the browser). Everything else — orders, picking updates, closing-day messages, stock
alerts, "the shop is open", "a new trading day is open" — waited for the 10-minute safety-net
schedule (`0047`), up to ten minutes. And one run took one batch of 25 rows, so a day close that
queued more left the rest for a later run.

**What changed.** A statement-level `after insert` trigger on `notification_outbox` calls
`request_whatsapp_dispatch_now()`, which runs the 10-minute schedule's own stored command — the same
address, the same key from Vault — once per transaction (a transaction-local setting). pg_net sends
it only after the transaction commits, so the dispatcher finds the rows waiting, and a save that
rolls back asks for nothing. Any error inside is swallowed: a save never fails because of it, and
the schedule still sends. Where the key is not in Vault (the CI stack, a fresh project) it does
nothing. Execute is revoked from every API role, so nobody can set the dispatcher running over the
API. The dispatcher (`handler.ts`) now takes batch after batch until the queue is empty, stopping
early only at a WhatsApp-wide problem, its 100-second budget, or 20 batches (500 messages);
`drain.ts` does the same for the domain tests. The schedule stays, for retries once their wait is
over and as the safety net. No table changes.

**Accepted knowingly.** A burst too big to send within one run's 100 seconds finishes at the next
run — whichever comes first of the next message queued or the 10-minute schedule. Retries are not
immediate: a failed try still waits 2/10/30/60 minutes (`0078`). The office's browser nudge stays:
it is the only immediate trigger for "send again", which updates a row instead of inserting one; for
the reminder bells it is now a second ask, harmless because two runs never send the same message.
Order of rollout does not matter: `0079` works with the dispatcher deployed before it (which sends
one batch per call), and the batch loop needs a new deploy of the function.

**How it was checked.** On a copy built from every migration (PostgreSQL 17 in WASM, with pg_cron,
Vault and pg_net stood in for): 19 checks — a customer's order, an office order, two messages in
one transaction, a picking update and a reminder each ask for one run, with the schedule's exact
address and key; customer, office, signed-out and dispatcher callers cannot call it over the API; a
refused order asks for nothing; pg_net failing never stops a save; with no key, no schedule, or no
pg_cron/Vault/pg_net at all nothing is called; running `0079` twice changes nothing. A whole trading
day asks for 13 runs for 33 queued messages and leaves every table identical to the same day
without `0079`. In Deno: 21 tests of the function, four of them new for the batches (each fails
against the one-batch run). On a real PostgreSQL 17 with every migration through `0079`: the
real-database test that CI also runs, now including a queue bigger than one batch sent in one run,
each message once.

---

## 2026-11-08 — The WhatsApp queue: claims, waits between tries, a 12-hour window, staff can see and resend (`0078`)

**Context.** Release workbook task 16 (ORI-007, ORI-019, ORI-020). Any caller who could pass the
gateway — the public anon key included — could start a dispatch run. Two runs at once (the
10-minute schedule and an office nudge) could both send the same message, because rows were chosen
by "not sent, under 5 tries" with nothing marking a row as taken. A failed message was due again at
once, so a few quick nudges used up all five tries; a wrong WhatsApp token counted as a failure of
every message. Staff had no screen for any of it, and a network error from the sending call stored
the provider URL — Green API's token sits in that URL — in `last_error`. The dispatcher's own
table access came only from the grants Supabase adds automatically.

**What changed.** New columns on `notification_outbox` (`claimed_at`, `claimed_by`,
`next_attempt_at`, `skipped_at`, `retry_requested_at`, `retry_requested_by`), the single-row
`notification_dispatch_status`, the staff view `notification_deliveries`, and the functions
`claim_outbox_rows`, `settle_outbox_row`, `retry_outbox_row`, `record_dispatch_run` and
`outbox_delivery_status` (the one rule for a row's state). The whatsapp-dispatch function now
refuses every caller but the service-role key and a backoffice session, claims before it sends,
and sorts failures into WhatsApp-wide (no try counted, run stops, shown as a banner), temporary
and this-message. Waits after tries 1–4: 2, 10, 30, 60 minutes; the fifth failure is final. James's
rule (2026-11-08): a message not delivered within 12 hours of being queued is not sent on its
own — "expired" — and staff can send it again, which starts a new 12-hour window and keeps the
recipients already reached. A message skipped because its switch was off is never resent. The
dispatcher gets explicit grants on exactly what it reads and writes; signed-out callers lose all
access to the notification tables and EXECUTE on the queue functions. Stored errors are stripped of
the token; the migration blanks it out of errors already stored. New screen: "הודעות WhatsApp"
(`/backoffice/notification-deliveries`).

**Accepted knowingly.** Not exactly-once: if a run dies after Green API accepted a message but before
the row is recorded, that recipient can get it twice once the claim expires (10 minutes, longer than
a run may last). Recording each recipient the moment it is sent keeps that to the one message in
flight. Deploy order matters: run `0078`, then deploy the function (the function deployed today
keeps working after `0078` runs), then the web app.

**How it was checked.** On a copy built from every migration (PostgreSQL 17 in WASM): 42 checks —
claims, a dead run's claim, the waits, WhatsApp-wide problems, the 12-hour rule, send again,
skipped rows, the grants for signed-out / no-profile / customer / grower / backoffice / the
dispatcher, a project WITHOUT Supabase's automatic grants (the dispatcher works after `0078`), the
calls of the function deployed today, and a second run of `0078`. A whole trading day produces
identical rows with and without it. In Deno: 17 tests of the function itself. In CI:
`notifications/dispatch-queue.test.ts` (real overlapping claims and drains),
`notifications/dispatch-edge.test.ts` (the real function behind the real gateway) and the Deno tests
against the job's database.

---

## 2026-11-08 — Messages name what they are about, closing the day writes the bell alerts again, one form for phone numbers (`0077`)

**Context.** Release workbook task 15 (ORI-017, ORI-018). `0053` rebuilt `resolve_outbox_dispatch`
from `0024`'s text and dropped the three values `0031` had added, so the office's "%COMPANY% sent an
order", "%COMPANY% updated the picking" and both stock alerts went out with the name blank; the dev
preview never passed them. `0043` rebuilt `close_arrangement` without `0024`'s call to
`build_arrangement_alerts`, so no closing-day bell alert has been created since. Phone numbers were
saved exactly as typed and the dispatch built `972` + the text without its first zero, so
"050-123 4567" became an address that cannot exist.

**What changed.** Both resolve functions pass all seven template values. `close_arrangement` calls
`build_arrangement_alerts` again, in the same transaction, and `build_arrangement_alerts` never
gives the same person the same day's alert twice. Phone numbers (James, 2026-11-09 — first
"Israeli only", changed the next day to "foreign numbers too"): an Israeli number is stored as
local digits, `0501234567`, however it was typed; a foreign number must be written with + (or
00) and its country code and is stored that way, `+12125551234` (7–15 digits, the international
standard). A number written without a country code is read as Israeli — a bare foreign number
can't be told from a mistyped Israeli one, so it is refused rather than guessed. Every save of
`profiles.phone_number` and of the dev test phone is tidied into that form or refused with a
Hebrew message (a trigger, so the direct table updates the profile and users screens make are
covered); the screens check first; the importer tidies or leaves empty and reports; the dispatch
addresses a person through `whatsapp_personal_number` (country code + number), which reads old
untidied values the same way and skips one it cannot read. The rule exists three times
(TypeScript, SQL `normalize_phone_number`, the Edge function), tested against one shared list of
examples.

**Accepted knowingly.** Numbers already stored are not rewritten by the migration: a valid untidy one
still dispatches correctly and is tidied on its next save; an invalid one is left as it is so the
user's other fields can still be saved — see the read-only check for how many there are. Prices in
a customer's closing message still follow the day's switch only (D19, task 37), and transporters
still get the grower's template (task 26) — both outside this change.

**How it was checked.** On the WASM copy: 37 checks — the four office messages queued by the real
flows (grower saves picks, customer orders, office orders past the picked stock) name their
subject before-vs-after, the SQL phone rule matches all 58 shared examples (Israeli and foreign),
saves are tidied, kept with their country code or refused, a close that fails at its last step
leaves no alert and an open day, a repeat adds nothing,
a second run of `0077` changes nothing; a whole trading day is identical apart from the restored
alerts. In CI: `notifications/message-content.test.ts` and an `arrangement.test.ts` close.

---

## 2026-11-07 — Privileged functions refuse a caller with no profile or no sign-in (`0076`)

**Context.** Eight functions run as `SECURITY DEFINER` — with the database owner's rights, past
every row-level security rule — and check the caller themselves: `create_alert`,
`build_arrangement_alerts`, `revert_pick_to_draft`, `save_pick_lines`, `submit_pick`,
`update_pick_product_details`, `update_pick_product_pallets` and `submit_order`. Each compared
`public.current_role()` with `<>`. `current_role()` is NULL for a signed-in account with no
profiles row and for a request with no sign-in at all (the anon key ships inside the app), and a
comparison with NULL is never true — so none of those checks refused either caller. On a copy of
the schema, the anon key and a record's id were enough to change a grower's pallets, send or
reopen a pick, send an order on any customer's behalf and create alerts (release workbook task
02, ORI-001).

**What changed.** The checks use `is distinct from`, which counts NULL as "no"; the four grower
checks also require the `grower` role, not just a matching company. Callers who are not signed
in lose EXECUTE on the eight. The two stock helpers `max_orderable_for_customer` and
`shop_variety_orderability`, which have no caller check of their own and answered anyone, can no
longer be called through the API at all — only by the shop catalog and `submit_order`, which run
as their owner. New rule for any future privileged function: compare roles with
`is distinct from` / `is not distinct from`, never `<>` / `=`, and revoke EXECUTE from `public,
anon` (the pattern `0059` and `0062` already used).

**Accepted knowingly.** Nothing the app does changes, and no app deploy is tied to it. A grower can
still read the shop catalog (`get_orderable_catalog_for_customer` with no company) — read-only,
and outside this change.

**How it was checked.** Databases built from every migration (PostgreSQL 17 in WASM, no contact
with the hosted project), one through `0075` and one with `0076`: every privileged function called
with valid input by seven identities (signed out, no profile, the owning grower, another grower,
a customer, another customer, backoffice), each call's effect read back from every table. Before:
15 calls by a signed-out or no-profile caller wrote data, and the two helpers answered every
caller. After: every one of those is refused, and every allowed caller still succeeds. Seven
deliberately broken versions of the migration are all caught; all 31 `SECURITY INVOKER`
functions that can write, and direct table writes, were already closed to both callers (row-level
security stops them); only the eight function bodies and ten grants changed; running `0076` twice
ends in the same state; a whole trading day produces identical rows before and after.
`auth/rpc-authorization.test.ts` checks the same in CI.

---

## 2026-11-07 — Deleting a user keeps their history, without their name (`0073`)

**Context.** Four history tables name the person who did something:
`order_submission_logs.submitted_by` (who sent an order), `trading_days.initiated_by` (who started
the day), `daily_shops.opened_by` (who opened the shop) and `lifecycle_sessions.performed_by` (who
performed a day action). Each pointed at `profiles.user_id` with Postgres's default rule (no
action), so the Users screen's delete was refused for anyone they named — 17 customers and 1 staff
account on 2026-11-06 — and nothing else could take away a departed person's access. Bubble had no
such rule: a deleted user simply left the records that named them without a name.

**What changed.** James chose Bubble's behaviour over adding a "deactivate" state. The four
columns may now be empty, and each foreign key is `ON DELETE SET NULL`: deleting a user removes
their login and profile, and every order, line, snapshot, day and time they are named on stays,
with the name left empty. It is `SET NULL`, never `CASCADE`, so deleting a person can never delete
what they did. Their own alerts and blocked-product list still go with them, and a company they
were contact person for keeps existing without one (unchanged rules).

**Accepted knowingly.** After a delete, the order audit trail shows what was sent and when, but no
longer by whom. Nothing in the app reads these four columns; the five functions that write them
(`initiate_business_day`, `open_shop`, `close_shop`, `close_arrangement`, `submit_order`) always
write the signed-in caller, so every new row is still attributed.

**How it was checked.** Databases built from every migration (PostgreSQL 17 in WASM, no contact
with the hosted project), one through `0072` and one with `0073`: deleting a customer who had sent
orders and a staff user who had run days is refused before and works after; every row they were
named on is kept with the name empty (no row count changes outside their own profile, alerts and
blocked products); a new order send is still attributed; only the four foreign keys and four
columns changed (no function or policy); running `0073` twice ends in the same state; a whole
trading day produces identical rows before and after. `auth/delete-user.test.ts` checks the same
through the real Admin API in CI.

---

## 2026-11-07 — A customer sees prices only with their company's permission, and never their blocked products (`0072`)

**Context.** Bubble showed a customer a price only when both their company's "Can see product
prices" and the day's shop "can see prices?" were on. `get_orderable_catalog_for_customer` checked
only the day's switch — and read it from whatever day the caller passed in, while the prices it
returns are always the varieties' current ones, so an earlier day's id revealed today's hidden
prices. Bubble also hid a customer user's "Products Blacklist" from their own shop (customers only,
per user, even products already in the company's order; staff on the customer's behalf saw
everything); Ori stored the list (`profile_blocked_products`) but nothing read it.

**What changed.** A customer gets prices only for a day that is not closed, when that day's shop
shows prices and their company's `can_see_product_prices` is on (empty counts as off); staff are
unchanged. A customer's blocked products are left out of their own catalog, and on their own
`submit_order` a line for a blocked product is neither added, changed nor pruned — they are never
shown it, so it is never in what they send, and the prune would otherwise delete a colleague's or
the distributor's line. Staff saves are unchanged.

**How it was checked.** The same PGlite databases: 39 before/after scenarios (the four flag
combinations, an unset permission, the earlier-day id, staff unchanged; blocked lines hidden,
untouched by a save, ignored when sent directly, still visible to a colleague and to staff); only
the two functions changed; a whole trading day identical before and after. Two `customer.test.ts`
cases cover it in CI.

---

## 2026-10-15 — A proposed arrangement is saved in one transaction, and only into empty cells

**Context.** "הצע סידור" on the arrangement-by-products screen now proposes the day's arrangement —
worked out in the browser from the day's orders and stock, the last 60 days' arrangements and
`customer_scores` (0074) — as an editable preview, and "שמור לסידור" saves it. Until now that save
was a loop in the browser calling `arrange_to_customer` once per cell: a refusal half-way left half
the day saved (against R4), and because `arrange_to_customer` updates a record it finds, a cell
someone filled between the read and the save was silently overwritten.

**What changed (`0075_save-arrangement-proposal.sql`** — written and applied to production on the
staging branch as `0068`, renumbered when staging was merged into main on 2026-11-07**).** One function,
`save_arrangement_proposal(trading day, allocations jsonb)`, security invoker, backoffice only.

- **All or nothing.** Every cell goes through `arrange_to_customer` inside the one call, so its
  rules stay in one place (R6) — including the zero-pallet order line it creates for a customer
  who did not order the product — and any refusal saves nothing. The refusal keeps
  `arrange_to_customer`'s own SQLSTATE and message; the DETAIL says which cell, so the screen can
  name the product and the customer.
- **Only empty cells.** A cell that already holds a record is refused with P0006 (`CONFLICT`),
  every such cell listed at once — never overwritten. The proposal on screen is worked out against
  a read of the day; anything written since is the distributor's decision and wins.
- **Not a push by accident.** A cell the screen marks `forOrder` was meant to fill the customer's
  order: the engine suggested it, or the distributor typed it for a customer who had ordered the
  product. If that order has been withdrawn since the read, `arrange_to_customer` would turn the
  cell into a push (a zero-pallet order line has no ceiling) and `close_arrangement` would price
  and announce pallets the customer took back — so such a cell is refused with P0006 as well,
  listed the same way. A cell without the mark is a push the distributor typed, saved as it is.
- **Locks, in the order the lifecycle functions take them.** The trading day `FOR SHARE` first, so a
  save cannot land inside a running `close_arrangement` (which locks only the day and closes the
  arrangement last, after leftovers and prices); then the arrangement `FOR UPDATE`, which every
  record writer takes, so "still empty" holds to commit; then the touched pick lines `FOR SHARE`, in
  id order, because the allocation check reads `pallets_picked` unlocked and `save_pick_lines`
  could lower it; then the involved customers' order headers `FOR UPDATE`, in id order — the lock
  `submit_order` takes before changing a customer's lines — so "still ordered" holds to commit.
- **The cells are read into typed columns once.** Under RLS, Postgres will not use an index for a
  join condition that calls a function not known to be leakproof, and `->>` and the cast to `uuid`
  are not: joined on ids pulled out of the JSON, each check read every pick line (82,000) once per
  cell, and a 72-cell save took 12 seconds against October's data — past the 8-second statement
  timeout of a signed-in caller. Read once with `jsonb_to_recordset` and joined on typed columns,
  the same save takes 0.3 seconds. The local test database is empty between tests and cannot show
  this; it was measured on the cloud database as a signed-in backoffice user, rolled back.
- **Nothing new to read the history with.** The 60 days the engine learns from are read straight
  from the tables under the caller's RLS, as the arrangement module's header says such reads should
  be; paged until a page comes back empty, so a `max_rows` cap cannot cut them short.
- **`customer_scores` now has a reader.** The engine takes a customer's score as half of the
  owner's priority; no row counts as 1 ("nothing known"), as 0074 anticipated.

---

## 2026-10-12 — A customer's ranking score lives in its own table, so the customer cannot read it

**Context.** The distributor ranks each customer from 1 (lowest) to 5 — worked out from payment
record, order frequency, price and the rest — and wants that figure kept in the app, on the
customers screen, so an arrangement suggestion can later order customers by it when a product is
short. Nothing reads it for that yet. The one hard requirement is about who can see it: a customer
must never learn their own rank.

**What changed (`0074_customer-scores.sql`** — written and applied to production on the staging
branch as `0067`, renumbered when staging was merged into main on 2026-11-07**).** A new table, `customer_scores` — one row per ranked
customer (`customer_company_id` primary key → `companies`, `on delete cascade`; `general_score
numeric(3,2)` checked to 1–5) — and one function, `set_customer_score(company, score)`.

- **Why not a column on `companies`.** `companies_select_own` (0003) lets every customer user read
  their own company row, and RLS is per row, not per column: a score column there is readable by
  its own subject however the screens are written. In its own table the row itself is the secret.
- **Who gets in.** Two policies, both backoffice: select, and all. There is deliberately no
  `_select_own` beside them, which is the difference from `product_customer_caps` (0006) and the
  thing not to "fix" by analogy. RLS is enabled and forced.
- **No row means unranked**, a real state the screen shows as "חסר דירוג". It is not a zero — the
  range check is what keeps the two apart — and clearing a score deletes the row.
- **Its own function, not a parameter on `save_customer`.** That function saves the row a customer
  can read; this one saves the row they cannot. A new parameter there would also have either
  broken every deployed client (required) or cleared the score on each of their saves (optional).
  `set_customer_score` is `security invoker`, refuses anyone whose role is not backoffice
  (`is distinct from`, so a caller with no profile is refused too), a company that is not a
  customer (`P0002`) and a score outside 1–5 (`P0008`). `EXECUTE` is revoked from `public` and
  `anon`, as since 0055.
- **On the screen** the score is not part of the row's edit: its box saves by itself, through this
  function, and the row being edited shows its score as plain text. One row save that also carried
  the score would be two writes posing as one (R4).
- **No live-updates trigger**, for the reason 0061 gives for the rest of the reference data.

**Accepted knowingly.**

- A backoffice session writing the table directly, rather than through the function, is held only
  to the range (after the column rounds, so 0.996 lands as 1.00) and to the company existing — it
  could score a grower. That is the trust every `*_write_backoffice` policy here extends; the app
  writes only through the function.
- Two distributors editing the same score at once: the later save wins, with no version token.
  One device's own saves are queued in order.
- `authenticated` holds table privileges, as on every table, so a non-backoffice session can ask
  PostgREST for a planner *estimate* of the row count. No score, and no customer's id, comes back.
- **The Bubble import deletes the scores.** `import-from-bubble.ts` replaces every company with a
  newly-numbered one, and the cascade takes the scores with the old ones. The table is on the
  script's `WIPED_TABLES` list so that it is at least in the backup and in the deleted-rows count,
  but nothing carries a score over to the re-imported company: after an import the scores have to
  be entered, or loaded, again. Until the import stops being re-run, the distributor's own
  spreadsheet is the copy that survives.

**Tests.** `schemas.test.ts` covers the input schema (scale, rounding as the column rounds, null
versus missing). `rls.test.ts` and `rpc.test.ts` gained the cases for the table and the function —
the ranked customer, another customer, a grower and an anonymous visitor read nothing, directly or
through their company row, and can write nothing; set, overwrite, clear, refusals, and the cascade.
Those two files need the local Supabase stack; they were written against a hand-run check of the
same assertions on the remote database and had not themselves been run when this entry was written.

---

## 2026-09-30 — Closing the business day no longer waits for a price on every product

**Context.** `close_arrangement` fills in the price of every arrangement record as part of the
close (`populate_arrangement_prices`, migration `0022`): the record's own price if it has one,
else its product's fixed price, else the midpoint of the product's price range. A record with no
price whose product had neither a fixed price nor a full range made the function raise
`INVALID_STATE` (`P0007`, "cannot close arrangement — <product> has no price or price range
configured"), and the whole close rolled back — a deliberate rule when it was written, so an
arrangement could never be finalised with partial pricing. In use, one unpriced product kept the
day open: the distributor could not end the day until they had found that product and priced it.
The rule asked for is that the day closes even if a product has no price.

**What changed (`0065_close-day-without-prices.sql`).** `populate_arrangement_prices` no longer
raises. It prices exactly the records it could price before, the same way, and skips the ones it
could not: those close with `price` left `null`. Nothing is invented for them. Same signature and
return value (how many records it priced), so `close_arrangement` itself is untouched — only its
description changed.

- **Still priced:** a record with no price of its own whose product has a fixed price (that
  price) or a full range with both ends set (the midpoint). A fixed price wins over a range, and a
  price set on the record itself is never overwritten. `price_type` is copied from the product onto
  a record that gets priced.
- **Left empty:** a record with no price of its own whose product has no fixed price and no full
  range — including a range with only one end. Its `price_type` is left alone too.
- **Downstream needs nothing:** the customers' end-of-day message already leaves the amount out
  when a line's price is empty (`compose_order_details_text`, `0052`), as it does on every day that
  hides prices from customers. Nothing else reads a closed record's saved price in a way that
  needs one.
- **The shop's "see prices" setting is not involved.** It only decides whether customers are shown
  a price; neither the old rule nor the new one looks at it.

**Accepted knowingly.** A day can now close with arrangement lines that have no price, and once
the arrangement is closed nothing in the app can fill one in (`update_arrangement_record` refuses a
closed arrangement; the price dialog edits the product, not past records). The alternative is
exactly what this change removes: asking for the price before the day may end.

**What this deliberately does _not_ do.** It does not record, on the `end_the_day` session or
anywhere else, which records closed without a price (`draftPicksForceClosed` in that session's
metadata is the precedent if that is ever wanted). It does not change how a price is set or edited
on the arrangement board or the Products screen.

**One guarantee lost its test.** `close_arrangement` is still all-or-nothing (R4) — it is one
PL/pgSQL function, so one transaction — but the old `arrangement.test.ts` case proved that by
forcing this very pricing failure, and no other step of the close can be made to fail with
ordinary test data (there is no negative-stock check and no unique-session rule to trip).
Injecting a failure needs a trigger, which is not safe against a shared project, so that test now
asserts the new rule instead, and the rollback was re-proved once on a throwaway database (below).

**How it was checked.** Databases built from every migration (PostgreSQL 17 in WASM, no contact
with the hosted project), one at `0064` and one with `0065`. The real day flow — create
arrangement records, close the shop, close the day, as the real roles — was run on both for the
reported case (one unpriced product); a day where nothing was in the way (identical result, byte
for byte, before and after); a mixed day (fixed price, price 0, full range, range with one end,
unpriced, unpriced with a price type, a price set on the record); hidden prices; and a day with no
records. The new result was compared with an expectation worked out separately in JS. Also
checked: an earlier day's records are not touched; a grower, a customer and a profile-less account
cannot call it; an early close and a second close fail as before; the message prints no amount for
an empty price; a failure injected into the last statement of the close still undoes everything
before it, prices included; only `populate_arrangement_prices` changed code, only two descriptions
changed, and no table, column, policy, grant or function permission moved. Twelve deliberately
broken versions of `0065` (old rule kept, condition dropped, one-end range accepted, record price
overwritten, every day priced, lower end instead of midpoint, range beats price, price 0 treated as
none, role check removed, price type not copied, wrong count, migration not applied) are each
caught.

---

## 2026-09-30 — The shop lists only products that have picking; customers and
## distributors are shown different lists

**Context.** The customer shop (`get_orderable_catalog_for_customer`) listed a variety when
`pallets_picked + leftover_pallets + no_overbooking > pallets ordered` — the PRD's out-of-stock
formula, computed by `shop_variety_orderability`. `no_overbooking` is a buffer above picking, but
the sum also passes when there is no picking at all: a product nobody had picked, with no
leftover and an overbooking allowance of 3, gives `0 + 0 + 3 > 0`, so it was listed to every
customer and could be ordered up to 3 pallets although no grower had any. The rule asked for is
that the shop only shows products that have more than 0 picking, picking being pallets picked
plus leftover, added up over every grower's line for the day. Two follow-up decisions were made
the same day, after being told what each would do: a product a customer already ordered is hidden
from that customer too once its picking drops to 0, and a fully ordered product (leftover +
pallets + overbooking <= everything ordered) stays hidden from customers but is shown to
distributors.

**What changed (`0063_shop-lists-only-picked-products.sql`, then
`0064_shop-visibility-by-role.sql`, which replaces the same function again and makes 0063 safe to
skip).** "Picking" below always means pallets picked + leftover, summed over every grower for that
day, whatever the state of the pick (a draft counts, as it does in `shop_variety_orderability`);
overbooking is not picking.

- **A customer's own screen lists a variety when it has picking and it is not fully ordered.**
  The one exception, kept on purpose: a variety that has picking and is already in the customer's
  own order stays even when fully ordered, so they can still see and change what they ordered.
  Without it, the product a customer just took the last pallets of would vanish from their own
  screen, and their next save would delete that line.
- **A variety whose picking has dropped to 0 is hidden from a customer even if it is in their
  order.** The order screen sends back only the rows it shows and `submit_order` removes every
  line it is not sent, so the customer's next save removes that line (deletes it, or zeroes it if
  something is arranged against it — which cannot happen at 0 picking, because `save_pick_lines`
  refuses to lower picking below what is arranged, P0006). This was accepted knowingly. If the
  grower raises picking again before any save, the line is still there and the product reappears
  with it.
- **A distributor (backoffice) is shown every variety that has picking**, fully ordered or not
  (`is_orderable` comes back false, which the screen draws as "אזל מהמלאי"), plus every line
  already in the order being looked at whatever its picking. Staff may deliberately order past
  what is left — `submit_order` applies the customer's ceiling only to direct customer
  submissions — and until now could not even find such a product. The order-line rule means a save
  from the distributor's screen never removes a line the distributor cannot see.
- **The list a caller gets is chosen by their role, read from their profile
  (`current_role()`), never by a parameter.** A customer cannot ask for the distributor's list;
  `p_customer_company_id` is still refused for everyone but backoffice.
- **A variety with no picking is in neither list**, overbooking allowance or not — except that it
  stays on a distributor's screen when it is already in the order being looked at.
- **Nothing else moves.** Same signature, same 15 columns, same values, same order for every row
  both versions return; `is_orderable`, `max_orderable_for_customer` and `submit_order` are
  untouched, so a product WITH picking can still be ordered up to picking plus its overbooking
  allowance. `shop_variety_orderability` is not touched either (its return shape would have needed
  a drop-and-recreate).

**What this deliberately does _not_ do.** It does not narrow what `submit_order` accepts: a direct
API call for a product with no picking but an overbooking allowance is still accepted, as before,
because nothing on either screen can reach it. And it does not keep a hidden zero-picking order
line alive through a customer's save (an alternative: have `submit_order` skip lines whose
variety has no picking) — that would be a change to `submit_order`, and it was not asked for.

**How it was checked.** Databases built from every migration, seeded identically at 0062, 0063
and 0064 (28 hand-written scenarios plus 600 pseudo-random products), and compared row by row for
customers, a distributor, a grower and outsiders against a rule worked out separately in JS: only
the intended rows leave or arrive, everything else is identical and in the same order; 14
deliberately broken versions of 0064 are each caught; the real web app was driven in Chromium
against the same database (shop lists, ordering, a live update when a grower picks, the
distributor ordering a fully ordered product, a customer saving with a hidden zero-picking line).

---

## 2026-09-30 — The arrangement board's truck icon closes a pick and reopens it
## (`set_pick_closed`); it no longer submits or reverts

**Context.** Since 0044 the truck icon beside the pencil in `GrowerSupplyColumn` toggled a pick
between Draft and Submitted: it was lit whenever `daily_picks.status = 'submitted'`, and pressing
it called `submit_pick` / `revert_pick_to_draft`. That was harmless while the truck was the only
thing that sent a pick. It stopped being harmless when the grower's own "שמור" began sending the
pick (d7dc917) and, a day later, the distributor's "שמור" on "בשם מגדל" did too (919506f): every
save that sent a pick also lit its truck, though nobody had pressed it. Reported 2026-09-30, along
with what the truck is for — it closes the daily pick, and pressing it again puts the pick back to
its previous state.

**What changed (`packages/db/migrations/0062_close-and-reopen-pick.sql`).**

- **`set_pick_closed(p_daily_pick_id, p_closed)`, new, backoffice-only.** Closing moves a Draft or
  Submitted pick to `'closed'` and leaves `submitted_at` and `pickup_time` alone. Reopening moves a
  closed pick back to `'submitted'` if it has a `submitted_at` and to `'draft'` if not — exactly
  the state it was closed from, with no "status before close" column: `submit_pick` and
  `revert_pick_to_draft` are the only mid-day writers of `submitted_at`, and closing doesn't touch
  it. (`close_arrangement` backfills it at the very end of the day, when nothing can be reopened.)
- **It takes the state wanted** (true/false) rather than "flip it", so two racing clicks (a
  double-click, two distributors) end in a state somebody asked for. Asking for the state the pick
  already has writes nothing and sends no live-updates broadcast. It refuses a non-backoffice
  caller (`42501`), a null `p_closed` (`P0008`, so a missing answer can never be read as
  "reopen"), an unknown pick (`P0002`), and — the guard that keeps a finished day final — any pick
  whose trading day is `'closed'` (`P0007`). A `'closed'` status alone can't tell a truck-closed
  pick from one `close_arrangement` closed at the end of the day; the day's phase can.
- **`security invoker`**, unlike `submit_pick` / `revert_pick_to_draft`: those had to be definer
  because a grower has no write access to `daily_picks`, whereas nobody but backoffice needs to
  write here and backoffice already can (`daily_picks_write_backoffice`, 0010) — so it borrows no
  extra rights and the policy stays the last line of defence behind its role check.
- **What a closed pick already meant, and still does.** `save_pick_lines`,
  `update_pick_product_pallets` / `_details` and `send_pick_reminder` refuse it, so the grower's
  screen and both pencil popups go read-only until it is reopened. Arranging against its stock and
  customers' orders are not affected — they are gated by the trading day's phase, not by the
  pick's status — and `close_arrangement` still closes every pick at the end of the day.
- **The board** lights the truck on `closed` and on nothing else, so a save (Draft → Submitted)
  can't reach it, and leaves it off the row once the day has ended (every pick is then closed for
  good).
- **`revert_pick_to_draft` stays deployed and tested but has no caller in the app.** Un-submitting
  a grower's pick from the UI is therefore no longer possible; nothing asked for it here, and it
  can be re-exposed on its own if it is wanted.
- **Replaces an earlier draft of this same migration** that gave the truck a separate marker
  (`truck_marked_at` and `set_pick_truck`). That draft was never committed or released; 0062 drops
  both if they exist and does nothing if they don't.

---

## 2026-09-10 — Pick status gains a deliberate backward transition: Submitted → Draft,
## backoffice-only, from the arrangement board

**Context.** `reference/prd/state-machines/pick-status-state-machine.md` documents the Daily Pick
state machine as strictly forward-only (Draft → Submitted → Closed), "no backward transitions
exist in any UI" — accurate for the source app, and for this rebuild up to this point
(`packages/domain/src/lifecycle-engine/lifecycle.test.ts` has a test literally titled "submit_pick
is forward-only and grower-scoped"). Stakeholder direction now adds one, deliberately: a truck icon
beside the pencil in `GrowerSupplyColumn` (the arrangement board's grower list) lets the
distributor revert a grower's Submitted pick back to Draft while the trading day is still open —
e.g. the grower submitted prematurely, or the distributor wants to keep editing before treating the
lot as final. This does not change the *reference* doc (that still describes the source app's own
behavior, synced from the external PRD tool); it's recorded here as a deliberate, later divergence
in this rebuild's own implementation.

**What changed (`packages/db/migrations/0044_revert-pick-to-draft.sql`).**

- **`revert_pick_to_draft(p_daily_pick_id)`, new, backoffice-only** (not "the owning grower, or
  backoffice" like every other function in this module — this is a distributor-side arrangement-
  board control, not something exposed on the grower's own picking screen). Only accepts a pick
  currently `'submitted'` (raises `INVALID_STATE`/P0007 otherwise) — since `close_arrangement`
  mass-closes every pick to `'closed'` when the day ends, a pick can only ever be `'submitted'`
  while its trading day is still open, so this one check is equivalent to "day still open" without
  a separate phase lookup.
- **Clears what `submit_pick` set**: `status` back to `'draft'`, `submitted_at` back to `null`, and
  — because of the pickup-time snapshot from the entry below — `pickup_time` back to `null` too. A
  later re-submission re-snapshots whatever the grower company's default is AT THAT POINT, which is
  the whole reason 0043 made it a snapshot instead of a live join in the first place.
- **`close_arrangement`, extended again**: the mass pick-close now also backfills `submitted_at`
  (`coalesce(dp.submitted_at, now())`) alongside the existing `pickup_time` backfill, for any pick
  that reaches Closed without ever going through `submit_pick` — a genuine no-show, or one the
  distributor reverted with the truck icon and never got re-submitted. Every closed pick now carries
  a real submission timestamp, not a null one for the picks that arrived here sideways.

The arrangement-board UI (`GrowerSupplyColumn`) hides the toggle entirely once a pick is `'closed'`
— there's nothing left to flip — and disables it whenever the screen's own `editable` flag
(trading day live + arrangement still open) is false, the same gate every other write control on
that screen already uses.

*Superseded in part on 2026-09-30 (see the entry above): the truck icon no longer calls
`submit_pick` / `revert_pick_to_draft` — it closes and reopens the pick (`set_pick_closed`). The
function this entry adds is still deployed, but nothing in the app calls it.*

---

## 2026-09-10 — Pickup time moved from per-product to per-grower, with a
## submission-time snapshot for historical accuracy

**Context.** `daily_pick_products.pickup_time` (0014) modeled pickup time as an optional
per-line override of `companies.default_pickup_time` — stakeholder feedback confirmed this was
simply wrong: a grower has one collection time for the whole day, not one per variety on their
pick. The per-line override and its editing surface (a `type="time"` input per row in
`PickLinesEditor`) are removed entirely.

**What changed (`packages/db/migrations/0043_grower-pickup-time.sql`).**

- **`daily_pick_products.pickup_time`, dropped.** `update_pick_product_details` now edits only
  `comment` (its 3-arg signature is replaced with a 2-arg one via an explicit `drop function` —
  see the "real, silent bug" entry below for why that step can't be skipped). `save_pick_lines`
  (0039)'s per-line JSONB shape drops `pickupTime` the same way.
- **`daily_picks.pickup_time`, added** — not a live join to `companies.default_pickup_time`, but
  a snapshot of it, so a later edit to the company's default cannot rewrite a past day's record.
  This is the direct answer to "we should be able to see the pickup time of past records."
  Written at exactly the two moments a pick can leave Draft:
  1. **`submit_pick`** — the grower's own Draft → Submitted action copies the company's current
     `default_pickup_time` in at that moment.
  2. **`close_arrangement`**'s mass pick-close — a pick that never gets submitted (a no-show
     grower, force-closed at Phase 4 per Invariant 4) never runs `submit_pick`, so the same
     backfill happens there instead, guarded with `coalesce(dp.pickup_time, c.default_pickup_time)`
     so an already-submitted pick's own snapshot is never overwritten.
- While still in Draft, `daily_picks.pickup_time` is null and every read path (the arrangement
  board's `buildBoard`, the Grower Inventory Status oversight screen) falls back to the live
  `companies.default_pickup_time` — there is nothing to snapshot yet, so showing the live value
  is correct, not a bug.
- `FamilyGroupedLines`' `secondary` field (the per-line pickup-time label on the oversight
  screen's read view) is removed outright rather than left unset: it was already unset for order
  lines, and removing the grower side left nothing that ever populated it. The oversight screen
  (`distributor-grower.tsx`) now shows the grower's collection time once, in the row's caption,
  next to (not instead of) the submission-time/closed status text it already showed.

See `packages/domain/src/lifecycle-engine/lifecycle.test.ts`'s four-phase walkthrough for the
snapshot behavior proven end to end: a submitting grower's pick keeps the company default it had
at submission time, and a no-show's pick picks up the same backfill through `close_arrangement`.

---

## 2026-07-12 — The remaining six mainalert triggers: one backoffice-addressing pattern,
## live-computed stock alerts, and a transporter cc — no new dispatch mechanism

**What changed.** Every `mainalert` id `docs/DATA_MIGRATION_PLAN.md` still listed as unbuilt (ids 3,
4, 6, 8, 10, 11 — id 5 and ids 1/2 were already closed by the two entries below) is now a real
trigger, all through the existing `notification_outbox`/`resolve_outbox_dispatch` pattern from
Prompt 9. See `docs/ARCHITECTURE.md`'s "The remaining six mainalert triggers" section for the full
account. Summarized here as schema-level decisions:

- **`enqueue_backoffice_notification`** (0031) — one internal helper, reused by all four
  backoffice-addressed triggers (ids 3/6/10/11), rather than four independent "which companies count
  as backoffice" queries. Deliberately has no `grant execute ... to authenticated`: it's only ever
  called from within another `security definer` function's own execution context (the same RLS-
  bypass `order_submission_logs` already relies on for its own no-INSERT-policy table), never a
  legitimate direct client RPC target. Granting it broadly would let any authenticated caller enqueue
  an arbitrary `template_key`/payload addressed to backoffice.
- **`companies.transporter_company_id`** (0031, self-referencing FK, RESTRICT) — needed for id 8's
  transporter cc. A genuine, pre-existing PRD gap: `reference/prd/company.md`'s own field table never
  listed it, despite the live `company.Transporter` field being populated on real grower rows.
- **ids 10/11 stay live-computed, deliberately.** `get_orderable_catalog_for_customer`'s own design
  already rejected a stored out-of-stock list once (0018's header comment: the source's CREATE-vs-
  UPDATE trigger bug came from exactly that pattern). `submit_order` computes both crossings inline,
  comparing global demand before/after its own line writes, for only the varieties whose pallet count
  could have increased this call — no new table, no trigger.
- **`substitute_template_placeholders` gained one genuinely new token, `%COMPANY%`**, distinct from
  `%FIRST_NAME%` — the recipient's own identity vs. a third party the message is *about* (the grower
  who updated their pick, the customer who submitted). Plus `%PRODUCT_NAME%`/`%PRODUCT_OVERBOOKING%`
  for ids 10/11. Both changes are additive with defaults, so every existing template/call site is
  unaffected.
- **A real, silent bug found and fixed while extending that function.** `create or replace function`
  only replaces a function when its argument list matches exactly — adding parameters (even with
  defaults) creates a dead second overload instead of actually replacing the original. This had
  already happened, unnoticed, when `get_orderable_catalog_for_customer`/`submit_order` picked up
  `p_customer_company_id` in the prior entry below: both original signatures were still sitting in
  the schema, unreachable but present. Cleaned up via explicit `drop function if exists` before this
  migration's own signature change, so the same mistake wasn't repeated.

---

## 2026-07-12 — send_pick_reminder wired to dispatch, closing the asymmetry the previous
## entry left open

**What changed.** `send_pick_reminder` (`packages/db/migrations/0015`) stamped `daily_picks.
reminder_sent_at` but never dispatched anything — a deliberate stub at the time, since the
notifications module didn't exist yet ("no integration exists yet; see the notifications module").
The entry below built `send_order_reminder` with real dispatch and left retrofitting
`send_pick_reminder` as "a separate, still-open decision — not done here." `packages/db/migrations/
0029` closes it: `send_pick_reminder` now also writes one `notification_outbox` row
(`template_key = 'pick_reminder'`), using the identical pattern — same row lock, same
not-already-closed check, same `lines: []` payload convention. The seeded `pick_reminder` template
content is adapted from the live `mainalert` ids 1 and 2 (identical duplicate rows: "please update
your pick estimate for day X"). Tested the same way `send_order_reminder` was: one domain test
asserting both `reminder_sent_at` is stamped **and** exactly one outbox row with the right
`template_key`/`recipient_type`/`trading_day_id` exists (`packages/domain/src/grower/
grower.test.ts`) — the earlier version of this test only proved the role guard and the stamp, not
the dispatch, since dispatch didn't exist yet.

No RLS change, no new function — same signature, same `security invoker` + `current_role()`
pattern, just a `create or replace` extending the body. Both reminder functions (`send_pick_
reminder`, `send_order_reminder`) now behave identically end to end.

---

## 2026-07-12 — Customer Order Status screen: extending two deliberately customer-only
## functions with a backoffice-gated parameter, not a second write/read path

**Context.** `/backoffice/distributor-customer` (Customer Order Status) needed to reuse
`get_orderable_catalog_for_customer` and `submit_order` (both from `packages/db/migrations/0018`)
so a backoffice session could read/edit a specific customer's order — the same "reuse the existing
component/function, don't build a second path" precedent the grower module already established
(`update_pick_product_pallets`/`_details` already accept "the owning grower, or backoffice").
Neither customer-module function had that path yet, and one of them had an explicit reason not to.

**`get_orderable_catalog_for_customer` had a deliberate anti-spoofing design, not just an
oversight.** Its own comment (0018) explains it takes no target-company parameter *at all* — not
"takes one but RLS would filter it," but "there is no way to pass another company's id... not
accepting it as a parameter at all removes the spoofing surface entirely." Casually adding an
unchecked parameter would have quietly reversed that decision. Instead, `packages/db/migrations/
0028` adds an optional `p_customer_company_id`, converts the function from `language sql` to
`language plpgsql` (needed to add a real conditional check), and raises `FORBIDDEN` (`42501`)
outright if any non-backoffice caller supplies a non-null value — preserving the original "not
just RLS-filtered, actively rejected" intent while adding the new capability. Every existing
customer call (parameter omitted) runs the identical query against `current_company_id()`, byte-
for-byte unchanged.

**`submit_order` gets the same optional, backoffice-gated `p_customer_company_id`.** Unlike the
catalog function, this one didn't have a stated anti-spoofing rationale to preserve — it was just
strictly `current_role() = 'customer'` with no on-behalf-of path, a real asymmetry with the grower
module's equivalent functions. `order_submission_logs.submitted_by` is deliberately left reading
`auth.uid()` regardless of which path was taken — it records who actually clicked submit (the
distributor, when acting on a customer's behalf), never the order's owning company, matching how
the grower module already attributes on-behalf-of edits to the real actor rather than the record
owner.

**`daily_orders.reminder_sent_at`, added** — mirrors `daily_picks.reminder_sent_at` exactly, set by
the new `send_order_reminder` function. At the time, unlike `send_pick_reminder` (a Prompt-6 stub
that deliberately didn't dispatch anything because the notifications module didn't exist yet),
`send_order_reminder` had no such excuse — Prompt 9 already built the outbox — so it also wrote a
real `notification_outbox` row (`template_key = 'order_reminder'`). `send_pick_reminder` was
retrofitted to dispatch the same way in a follow-up pass — see the entry above.

**The `mainalert` id-5 gap, closed.** Prompt 10's migration plan grouped `mainalert` id 5 with ids
1/2 as "grower pick-reminder messages" — re-verified against the live `mainalert` rows while
designing this function and found that grouping wrong: id 5's actual content ("this is a reminder
to send an order for day X") is the *customer* order reminder, not a grower message. `send_order_
reminder`'s seeded `order_reminder` template content is adapted from that row. `docs/
DATA_MIGRATION_PLAN.md` § 3b is corrected in place with the full row-by-row mapping; ids 1/2 (the
actual grower pick reminder) and id 6 (order-submitted-to-distributor, the opposite direction) are
confirmed still genuinely separate, unbuilt gaps.

No new RLS policy needed anywhere in this entry — `daily_orders`/`daily_order_products`/
`arrangement_records` backoffice-read/write policies already existed (0010/0017); the two extended
functions and the one new function each do their own explicit role check internally, the same
`security invoker` + `current_role()` pattern every other backoffice-gated function in this schema
already uses.

See `docs/ARCHITECTURE.md`'s "The three screens Prompt 10 flagged as gaps" section for the full
account, including `/profile` and `/backoffice/order-history` (neither needed a schema change).

---

## 2026-07-12 — Notifications: Alert Types and main alert verified as genuinely
## different, not merged; Alerts' privacy gap closed as RLS from the start

**Context.** The source stores outbound-notification templates in two places: an
admin-configurable "Alert Types" bank, and a separate "main alert" lookup table WhatsApp dispatch
pulls by id. `reference/prd/alerts-and-alert-templates.md` itself flags the relationship between
them as a `[GAP]` — "likely they are parallel template stores serving different code paths,"
unconfirmed. This task required actually checking that before merging them into one table, not
assuming the merge was safe.

**The verification.** Comparing the PRD's own field tables directly:

| | Alert Types | main alert |
| --- | --- | --- |
| Body | `Main Text` + `Second Line Of Text`, no placeholder syntax | `alert content`, one string with `%FIRST_NAME%`/`%ORDER_DETAILS%`/`%CURRENT_OPEN_BUSINESS_DAY%`/`%NL%` tokens |
| Navigation | `App Screen` + `Parameter To Send` — structured in-app route | `link` — a raw outbound URL string embedded in an external message |
| Consumed by | Alerts (a persisted delivery-log row, read/unread, in-app) | WhatsApp dispatch only, at message-composition time — produces no delivery record of its own |
| Selected how | Admin-authored, presumably many rows, chosen when an Alert instance is created | A small, stable set referenced by a code-known id, hardcoded into workflow logic (e.g. `close_arrangement`) |
| Extra field | — | `notification type` (channel targeting) |

Five genuine differences, not one. Alert Types' fields make sense as *structured data the client
renders directly* (a UI can lay out "main text: name — number" however it wants, no string
templating needed); main alert's fields make sense as *a flat string a find/replace has to
produce*, because a WhatsApp message is inherently one block of text. Merging them would mean
picking one shape and awkwardly bending the other's use case to fit it. **Verdict: keep separate.**
`alert_types` (`packages/db/src/schema/alert-type.ts`) is Alert Types, unchanged in shape.
`notification_templates` (`packages/db/src/schema/notification-template.ts`) is `main alert`,
renamed for clarity — nothing here is a Bubble "alert" in the in-app sense, it never produces a
delivery-log row.

**What's new.**

- **`alerts`** (`packages/db/migrations/0023`) — the delivery log. RLS is `intended_for_user_id =
  auth.uid()` on `select` and the mark-as-read `update`, with **no** `insert`/`delete` policy for
  `authenticated` at all; every row is written by `create_alert` (`security definer`,
  backoffice-only caller — `packages/db/migrations/0024`), matching `order_submission_logs`'
  closed-to-raw-writes shape. This is the explicit fix for the source's own documented gap
  ("Alerts... likely defaults to 'everyone'... too permissive") — implemented as the RLS policy
  itself, not an application-level `.eq("intended_for_user_id", ...)` a future query could forget
  to add.
- **A real bug in that same RLS pass, caught by the e2e spec, not the unit test.** `alert_types`
  was originally locked to backoffice-only for `select` too — but a user's own client needs to
  read the `alert_types` row an Alert references (`main_text`, `app_screen`, ...) to render it,
  under THEIR session, not backoffice's. With no policy granting that, the embedded PostgREST
  join (`alerts.select("*, alert_types(...)")`) silently resolved to `null`: the Alert row itself
  was visible (Alerts' RLS already permits that), but rendered as an empty button with no
  navigation target. The domain-level RLS test didn't catch this — it exercises `.rpc()`/
  `.from()` directly, never the embedded join a real page actually issues. `apps/web/e2e/
  alerts.spec.ts` did, immediately. Fixed in `packages/db/migrations/0025`: `alert_types` now
  allows `select` for any authenticated user (it holds no tenant-sensitive data — admin-authored
  copy and a route string — the same shape as `product_families`), keeping writes
  backoffice-only. Lesson for future privacy-boundary work in this project: an RLS test that only
  calls the table directly is not sufficient proof a real page renders correctly — a joined read
  needs at least one test (unit or e2e) that actually performs the join.
- **`notification_outbox` (Prompt 8) gets the retry/observability columns it was deliberately
  left without.** `attempt_count`/`last_error`/`last_attempted_at`, plus `template_key` so
  `resolve_outbox_dispatch` knows which `notification_templates` row to compose from. Not a
  foreign key on purpose — a template that hasn't been authored yet surfaces as a clear
  `NOT_FOUND` at dispatch time, not a constraint blocking the `close_arrangement` transaction that
  wrote the row.
- **`notification_settings`, a genuine singleton, not the R2 anti-pattern.** Two booleans
  (`whatsapp_enabled`, `close_arrangement_whatsapp_enabled`), checked at drain time rather than
  when `close_arrangement` writes the outbox row — the row is always written transactionally
  regardless of toggle state, and the drain job decides whether to actually send. `id boolean
  primary key default true, check(id)` makes a second row structurally impossible.
- **`profiles.phone_number`, added.** The source's edit-profile screen already treats phone as an
  editable field (`reference/prd/edit-profile.md`), and it's the source of the
  individual-WhatsApp-dispatch batch (`close-arrangement-phase-4-terminal.md` action 8: no
  `group_id` → per-user phone, 972-prefixed, leading 0 stripped) — this schema had no phone
  number field anywhere until this prompt. Nullable: a user with none on file is simply
  unreachable by that batch, not an error.

See `docs/ARCHITECTURE.md`'s notifications module section for the full account, including why the
actual business logic (recipient resolution, placeholder substitution) lives in Postgres rather
than in the Edge Function's Deno code.

---

## 2026-07-11 — Arrangement: a real order-line link the source never had; one
## transaction replaces close_arrangement's nine-action WhatsApp/pricing sequence

**Context.** The source's `dailyarrangementrecords` (confirmed via the Bubble Data Dictionary —
`mcp__st4ck-pm__search_prd`) links a `daily_pick_record` (supply) to a `linked_to_company`
(demand) — a customer *company*, never a specific `daily_order_product` line. Two order lines
for the same variety from the same customer on the same day are indistinguishable to an
arrangement record; the only way to tell them apart is by re-deriving which one "must" be meant,
which is exactly the kind of implicit coupling this schema tries not to have. Separately, the
source's `close_arrangement` backend flow (`close-arrangement-phase-4-terminal.md`) is nine
separate actions — create session, seven App Settings field resets, a WhatsApp-eligibility
boolean, the arrangement status change, mass pick-close, a price-fluctuation flag reset, two
WhatsApp dispatch batches (company-group vs. individual), and a separately-triggered `populate
prices` custom event — with a documented, deliberately-not-preserved idempotency bug: a
double-click resends WhatsApp and creates a duplicate session.

**What changed.**

- **`arrangement_records.daily_order_product_id`, added.** A new `not null` FK to
  `daily_order_products`, `on delete cascade` (`packages/db/migrations/0020`). This table had
  zero real rows at the time (only ever torn-down test fixtures), so the column was added
  directly, no backfill needed. `customer_company_id` is kept alongside it — not because the
  order line doesn't already imply the customer (it does, via `daily_order_id` →
  `daily_orders.customer_company_id`), but because RLS and the notification-outbox aggregation
  both filter/group by customer company directly, and a stored, set-once-at-create-time column
  avoids an extra join on every one of those queries. `price_type` was also added, nullable —
  a snapshot of which price type actually produced `price`, populated either by an explicit
  per-record override at create/update time or by `close_arrangement`'s own pricing step.
- **`check_arrangement_allocation`, one function, not two.** `create_arrangement_record` and
  `update_arrangement_record` (`packages/db/migrations/0021`) both call the same internal guard
  rather than each carrying their own copy of "sum every other arrangement record against this
  line and compare to its ceiling." `update_arrangement_record` passes its own record's id as
  an explicit exclusion, so re-affirming or lowering a quantity never trips the very ceiling
  it's already counted against. Raises a new error code, `OVER_ALLOCATION` (`P0009`) — the PRD's
  own test-implications note for the New Arrangement wizard calls out that over-allocation
  "should be blocked or warned"; this makes it a hard block, consistent with every other
  business-rule violation in this schema being a raised exception, not a silent clamp.
- **`notification_outbox`, replacing the source's synchronous WhatsApp dispatch (Actions 7-8).**
  A plain table (`packages/db/migrations/0020`): `trading_day_id`, `recipient_type`
  (`grower`/`customer`), `recipient_company_id`, a `jsonb payload`, `created_at`, and a nullable
  `sent_at` a later drain job sets. `close_arrangement` writes to it directly — no outbound HTTP
  call happens inside the function's own transaction at all (R4's external-system carve-out), so
  a flaky WhatsApp API can never roll back a successful close. This also sidesteps the source's
  documented double-click bug structurally rather than by trying to reproduce its
  since-acknowledged-broken idempotency contract: `close_arrangement` already serializes on the
  trading day via `select ... for update` (Prompt 5), so a genuine concurrent double-call can
  only ever produce one outbox row, not two duplicate WhatsApp sends.
- **`close_arrangement`, extended via `create or replace`, not edited in place.**
  `packages/db/migrations/0022` adds two statements to the existing Phase-4 function body from
  `0015`: `populate_arrangement_prices` (fills any un-priced arrangement record from its
  variety's fixed price or price-range midpoint; raises `INVALID_STATE`/`P0007` — aborting
  everything in the same call, including the mass pick-close and leftover computation that ran
  earlier in the same function — if a record's variety has neither; reversed by `0065`, see the
  newest entry) and
  `build_notification_outbox`. The source's seven App Settings field resets and its separate
  WhatsApp-eligibility boolean computation have no equivalent here — there is no App Settings
  singleton to reset (R2), and the outbox's payload already carries `can_see_prices` per
  recipient at write time rather than gating the whole batch on one precomputed flag.

**Why price population had to move inside the transaction, not stay a separate triggered step.**
The source's "populate prices" was its own custom event, run after the arrangement status
already flipped to Closed — meaning a arrangement could be marked closed with stale or missing
prices if that second step failed or was skipped. Folding it into `close_arrangement`'s own
function body means a pricing failure prevents the close from happening at all, proven directly
(not just asserted) in `packages/domain/src/arrangement/arrangement.test.ts` by giving an
arrangement record a genuinely unpriceable variety, calling `close_arrangement`, and confirming
the trading day's phase, the arrangement's status, and every pick's status are still unchanged
afterward — the whole function body rolled back, not just the one statement that raised.

_Update 2026-09-30: `0065` reversed the "a pricing failure prevents the close" half of this — a
product with no price no longer stops the close, and that test now asserts the opposite. Doing
the pricing inside the same transaction as the close still stands. See the newest entry._

---

## 2026-07-11 — Customer ordering: one variety-level function replaces a two-bug OOS
## trigger pair; one transaction replaces a dash-packed 5-action save workflow

**Context.** v1.3's own tech spec (`get_spec_document` — "OOS architecture rework") documents
the exact history: a DB trigger (`update out of stock products to the shop (when editing
orders)`) gated on `OldDataItem._id is_not_empty`, which is false on Create — the first customer
to deplete a variety never updated the shop's out-of-stock list, so everyone else kept seeing it
as in stock. Separately, the customer order screen's family-level RepeatingGroup re-excluded an
entire product family the moment any ONE of its varieties appeared in the (already-stale)
out-of-stock list, even when a sibling variety in the same family was still available — "Lemon
100 = 0" could hide the whole Lemon family even with "Lemon 123 = 5" still in stock. Both bugs
share one root cause: propagated/duplicated filtering logic that drifts from the thing it's
supposed to agree with.

**What changed.**

- **No stored out-of-stock list, no trigger, at all.** `get_orderable_catalog_for_customer`
  (`packages/db/migrations/0018_customer-order-functions.sql`) computes orderability live, on
  every read — there is nothing to propagate and therefore no CREATE-vs-UPDATE trigger
  condition to get wrong. It delegates the actual cross-tenant supply-vs-demand aggregate
  (`total_supply = sum(pallets_picked) + sum(leftovers) + no_overbooking`,
  `total_demand = sum(pallets_ordered)`, both across ALL growers/customers for that
  date+variety — the PRD's own formula, unchanged) to `shop_variety_orderability`, a narrowly
  scoped `security definer` helper that returns only `(variety_id, boolean)` — never a raw pick
  or order row — so running it with elevated privileges can't leak one customer's or grower's
  data to another. This is the one place in the module that needs `security definer`, and it's
  deliberately as small as it can be.
- **Exactly one filter, at variety level — never a second one at family level.** The
  family-level RepeatingGroup constraint the source layered on top is not reproduced anywhere.
  `get_orderable_catalog_for_customer` returns one row per orderable-or-in-cart VARIETY; both
  the main order screen and the submission-confirmation popup group those rows into families
  purely as a client-side projection (`apps/web/src/components/customer/catalog-grouping.ts`).
  A family that has zero surviving variety rows simply never appears — not because a second
  filter excluded it, but because nothing added a row for it in the first place. This is also
  how the source's own "avoid rendering an empty family" goal was achieved for the *right*
  reason instead of the wrong one.
- **The per-customer carve-out is a session boundary, not a parameter.** A customer's own
  already-ordered variety stays visible to them even after it goes OOS. This works by reading
  `daily_orders`/`daily_order_products` under the CALLER's own RLS-scoped session (`security
  invoker` on the outer function) rather than accepting a customer-company-id parameter — there
  is no way to spoof another company's cart through this function, because the function never
  trusts anything but `current_company_id()` for that half of the query.
- **`submit_order`, replacing `save_order_line`'s dash-packed text parameter.** The source's
  workflow accepted `"<order-id>-<pallets>-<comment>-<line-id>"` and split on `-` — undocumented,
  and genuinely broken for any comment containing a dash (the comment gets truncated and later
  segments misassign to the wrong fields, an acknowledged real bug in the source, not one to
  reproduce). `submit_order` takes a typed `jsonb` array of `{productVarietyId, palletsOrdered,
  comment}` objects instead — no separator character, nothing to escape. One call
  upserts-and-prunes the customer's entire line set (same shape as `bootstrap_grower_pick`),
  sets the order to `submitted`, and writes one `order_submission_logs` row, all in one
  transaction — replacing the "processing flag flips on, N per-line workflow calls happen, the
  last one clears the flag" batching dance with a single round trip that either fully commits or
  doesn't happen at all.
- **`daily_order_status` corrected from a placeholder to the PRD's real states.** The lifecycle
  engine (Prompt 5) bootstrapped `daily_orders` with a scratch `open`/`closed` enum, explicitly
  deferred to this module. The PRD's own state-machine doc confirms only `Open` and `Submitted`
  are ever reached in the running platform — `Scheduled`/`Out for delivery`/`Received` are
  aspirational option-set values no workflow assigns. `alter type ... rename value 'closed' to
  'submitted'` was safe because nothing had ever written `'closed'` (only `open_shop`'s bootstrap
  insert touches this column, always at the default `'open'`).
- **No cron sweep for empty order lines.** The source runs an hourly `daily check for empty
  orders` job deleting stray zero-quantity `daily_order_products` rows — needed because the old
  per-line save path could leave them behind. `submit_order`'s prune step (delete any line not
  present at a positive quantity in the new submission) makes "a zero-quantity order line never
  persists" hold by construction, at write time, every time — there's nothing left for a
  periodic sweep to find.

**A test-cleanup FK-ordering bug, found and fixed, for the record.** `deleteTestUser`
(`packages/domain/src/auth/test-helpers.ts`) originally called Supabase's Auth admin
`deleteUser` and returned without checking the response for an error — a failed delete silently
left the `profiles` row (and its company, which has no cascade back from `profiles.company_id`)
orphaned, surfacing several `runCleanup` steps later as an unrelated-looking FK violation on a
completely different table. Getting a fully green run of `packages/domain/src/customer/
customer.test.ts` surfaced this repeatedly, as HTTP 500s from the Auth admin API — initially
suspected as Supabase-side resource pressure (no public incident, isolated retries sometimes
succeeded), but the actual cause was a real ordering bug in this test file: `order_submission_logs
.submitted_by` references `profiles.user_id` with no cascade (deliberate — the audit log outlives
the submitting user's own test lifecycle), and several of the file's tests pushed a submitting
customer's user-delete cleanup *after* the trading day's cleanup, so `runCleanup`'s LIFO unwind
deleted that customer's `profiles` row *before* the day's cascade had cleared the
`order_submission_logs` row pointing at it — a straightforward FK violation that GoTrue's own
internal `auth.users` → `profiles` cascade hit too, surfacing to the API caller as an opaque 500
rather than a clear constraint error. Fixed by pushing the day's cleanup after every sign-in that
might have called `submit_order`, not just after company creation. Confirmed with two clean,
back-to-back runs. `deleteTestUser` also picked up an error check, bounded retries, and a
direct-SQL fallback as a safety net for genuine transient failures — worth keeping regardless,
but not what actually fixed this incident. See `docs/ARCHITECTURE.md`'s customer ordering module
section for the full account.

---

## 2026-07-11 — Grower picking: one idempotent upsert replaces real+temp records; one
## named function replaces a three-workflow leftover chain

**Context.** Two replacements were the explicit point of this module, both named directly
against a documented source anti-pattern.

**`bootstrap_grower_pick`, replacing the real+temp record pair (R3).** The source recreates a
grower's picking lines for the day by writing one "real" row and one "temp" row per variety on
every rerun — the temp row is a scratch placeholder that every downstream query (notably the
out-of-stock supply formula) has to remember to filter out, and a `TerminateWorkflow` guard is
what actually makes reruns preserve existing pallet counts, not any property of the schema
itself. There is no `is_temp_record` column, or anything shaped like it, anywhere in this
project's schema. Instead:

- `insert into daily_pick_products (...) values (...) on conflict (daily_pick_id,
  product_variety_id) do nothing` is the whole "don't clobber what the grower already entered on
  a rerun" guarantee — a real database-level upsert, not an app-level check-then-write, and not
  a `TerminateWorkflow`-shaped early exit either.
- A companion `delete ... where not exists (matching grower_products row)` prunes lines for
  products that dropped out of season. This is the one place a *new* mechanism was needed
  (the source's temp-record approach never had to prune, since a stale line's temp counterpart
  just kept getting excluded by the same filter every downstream query already applied) — but it
  comes for free at the FK level: `arrangement_records.daily_pick_product_id` already has `on
  delete cascade` (set up in the lifecycle engine's 0012), so deleting an out-of-season line
  automatically cleans up any arrangement built against it, matching the source's separate
  documented "rerun-only cleanup of out-of-season arrangements" step without writing a second
  cleanup statement for it.
- `initiate_business_day` (Phase 1) was refactored to call this once per eligible grower instead
  of holding its own inline bootstrap `insert`s — the exact same function is also what the
  distributor's "add products" action calls (after `save_grower` updates the in-season list), so
  a mid-day catalog change gets a pick line immediately rather than waiting for the next full-day
  rerun to notice it.

**`close_out_pick_leftovers`, replacing a three-workflow trigger chain (R6).** The source
computes and propagates leftover pallet counts through three separately-triggered,
near-identically-named workflows — a DB trigger (`update left overs`) firing an API workflow
(`update_leftovers`) that itself triggers a second DB trigger (`update leftover data`) to
propagate aggregates. The PRD's own text calls this chain "a maintenance hazard." Replaced with
one named `plpgsql` function, `close_out_pick_leftovers(trading_day_id)`, doing the entire
computation (`pallets_picked - sum(arrangement_records.quantity_pallets)`, per line) in a single
`update`, called directly — a plain function call, not a trigger relay or a queue — from
`close_arrangement` (Phase 4), after picks are mass-closed so `pallets_picked` is final for the
day. Because a `plpgsql` function called from inside another runs in the same transaction by
default, this reuses R4's guarantee for free: no extra mechanism was needed to make "picks close,
then leftovers compute" atomic. This also collapses the source's two near-identical fields
(`Leftovers` and `Leftover Pallets After Day End` — genuinely the same number, computed at two
different points in an unnecessarily long pipeline) into one `leftover_pallets` column.

**`update_pick_product_details`, kept separate from `update_pick_product_pallets`.** The
grower's pickup-time override and comment are edited by a new function rather than folding them
into the existing (already-tested) pallets function, because the two guard genuinely different
things: `update_pick_product_pallets` enforces the arrangement-edit floor (a stateful business
rule), while `update_pick_product_details` has no such rule to enforce — it only needs the
"pick isn't closed yet" check. Both are `security definer`, matching `update_pick_product_pallets`'s
existing precedent: RLS grants growers no general write access to `daily_pick_products`, so a
`security definer` function with its own ownership check ("the owning grower, or backoffice") is
the sole write path for either. `bootstrap_grower_pick` and `close_out_pick_leftovers`, by
contrast, are `security invoker` with an internal backoffice-only check — the same shape as every
other backoffice-only lifecycle function, since there's no separate RLS rule being duplicated or
bypassed for those two.

**`bootstrap_grower_pick`'s prune step needed a data-loss guard — found by review, not by the
original test suite.** The original prune step deleted any `daily_pick_products` line whose
product had left `grower_products`, unconditionally. That's fine the first time
`bootstrap_grower_pick` runs for a (day, grower) pair (Phase 1, nothing has been picked or
arranged yet), but the function is explicitly re-invoked mid-day too — the distributor's "add
products" action calls it directly after `save_grower` changes a grower's in-season list, any
time in phases 1–3. By then a line the distributor is about to prune may already carry a real
`pallets_picked` value or an `arrangement_records` row. Deleting it unconditionally would
cascade-delete that arranged supply the moment someone unchecks a product, which is a correctness
bug the original test suite didn't catch because its one prune test never populated the line with
real data before removing it from season. Fixed in
`packages/db/migrations/0016_bootstrap-grower-pick-prune-guard.sql`: the delete now additionally
requires `pallets_picked = 0` and no matching `arrangement_records` row. A line that's genuinely
untouched still gets pruned exactly as before; a line with real data is left in place — visible
and editable, just no longer matching the current in-season list — rather than silently destroyed.
The existing prune tests in `packages/domain/src/grower/grower.test.ts` were rewritten to assert
the new (correct) behavior for all three cases: untouched (pruned), picked-but-unarranged
(preserved), and arranged (preserved, no cascade) — the old assertion that an arranged line's
`arrangement_records` row gets cascade-deleted on prune was itself the bug being fixed, not a
behavior to keep.

**A leaked-fixture cleanup, for the record.** An early version of this module's test file had a
cleanup-ordering bug — `runCleanup`'s LIFO teardown deleted a `product_varieties` row (and, in a
second test, a `companies` row) while a `daily_pick_products`/`arrangement_records` row still
referenced it, since the owning trading day's own cascade-delete hadn't run yet. Two test runs
failed mid-cleanup as a result, leaking two `Test Grower *` companies (with their products and
trading days) into the shared dev database — picked up by `initiate_business_day`'s
global grower-eligibility scan and inflating an unrelated `lifecycle.test.ts` assertion's count.
Fixed the test file (push each fixture's cleanup in dependency order — the day, and everything it
cascades to, before any customer/product fixture created alongside it) and manually removed the
two leaked companies/products/trading days/auth users from the dev database directly (with
explicit confirmation before each destructive step, since this was outside any test's own
teardown). See `packages/domain/vitest.config.ts`'s `fileParallelism: false` for the related,
more general fix — see `docs/ARCHITECTURE.md`'s grower picking module section for why that was
needed at all.

---

## 2026-07-11 — Lifecycle engine: `trading_days` as the anchor, replacing App Settings
## entirely; two real bugs found by testing the invariants, not just the happy path

**Context.** The four-phase daily trading lifecycle (Initiate Business Day → Open Shop → Close
Shop → Close Arrangement) needed a real state machine. The source models it as a mutable
singleton "App Settings" record with four overlapping status fields (`day_status`,
`shop_status`, `visible_buttons`, `arrangement_status`) and a set of "active_X" pointer fields
(`active_daily_shop`, `active_daily_arrangement`, etc.) that get manually cleared — a textbook R2
god-object, and the PRD's own Lifecycle Invariants doc documents the consequences directly: no
guard against a second `initiate_business_day` mid-cycle (silently orphans the previous day's
records), and an inconsistent Session-logging order between `close_shop` and `close_arrangement`
that makes a logged row mean two different things depending which workflow wrote it.

**What changed.**

- **`trading_days`** is the new anchor — one `phase` enum column (`initiated` → `shop_open` →
  `shop_closed` → `closed`) replaces all four source status fields. Which UI button to show next
  is a pure function of `phase`, not a fifth persisted field.
- **No App Settings singleton, no "active_X" pointer fields, anywhere.** A trading day's shop,
  picks, pick-product lines, orders, and arrangement are just rows with a `trading_day_id`
  foreign key back to it — reachable by a normal query the entire time the day is open
  (Lifecycle Invariant 3). Once `phase` reaches `'closed'`, a query for "the open day"
  (`phase <> 'closed'`) simply stops finding it; the invariant holds by construction, not by
  seven fields getting field-by-field cleared in a workflow action.
- **Lifecycle Invariant 1 ("at most one trading day open at a time") is a real constraint**: a
  partial unique index on `trading_days` — `create unique index ... on trading_days ((true))
  where phase <> 'closed'` — not an application-level check. Two concurrent
  `initiate_business_day` calls race on this index; exactly one wins. `daily_shops.trading_day_id
  unique` is the same guard one level down for Open Shop.
- **Every one of the four phase functions locates "the current open day" with `select ... for
  update`** before checking its phase, which does more than the two concurrency guards the prompt
  named explicitly (initiate/open): it also serializes concurrent `close_shop`/`close_arrangement`
  calls on the same day, so a double-click gets a clear rejection instead of running twice. This
  directly fixes the source's own documented `close_arrangement` double-click bug (a duplicate
  Session row, would-be duplicate WhatsApp dispatch) — R6: the invariant being kept is
  forward-only phase progression; the implementation being discarded is "no guard at all."
- **`submit_pick` and `update_pick_product_pallets`** (the grower-initiated actions) are
  `security definer`, unlike every other function in this schema so far, which are `security
  invoker`. The distinction is deliberate: forward-only status transitions and the
  arrangement-edit floor check ("pallets_picked can never drop below what's already arranged in
  `arrangement_records`") are stateful rules an RLS predicate can't express, so RLS on
  `daily_picks`/`daily_pick_products` grants growers no general write access at all — these two
  functions are the sole write path, performing their own ownership check
  (`current_company_id()` against the pick's `grower_company_id`) internally.
- **`lifecycle_sessions`** (the PRD's "Session" audit entity) is written as the *last* statement
  in both `close_shop` and `close_arrangement` — uniformly, unlike the source, where
  `close_arrangement` logged first (a row could exist for a failed attempt) and `close_shop`
  logged last (absence signals failure). Since each function is one Postgres transaction, a
  session row can only ever land if everything before it in the same function body also
  committed — R6: "log every transition" is correct, the inconsistent ordering is not.

**Two real bugs found by testing the invariants specifically, not just the happy path** — both
fixed in follow-up migrations rather than papered over in the tests:

1. **`update_pick_product_pallets`'s SELECT** originally tried `select dpp.*, dp.grower_company_id,
   dp.status into v_line, v_grower_company_id, v_pick_status` — plpgsql rejects mixing a composite
   target (`dpp.*`) with scalar targets in one INTO list ("record variable cannot be part of
   multiple-item INTO list"), caught immediately at migration-apply time, not at test time. Fixed
   by fetching the two scalars from a plain join query and letting the final `UPDATE ... RETURNING`
   populate the row.
2. **`close_arrangement`'s Invariant-4 "surface a pick still open at phase 4" check** used
   `dp.status <> 'closed'`, which matches both `'draft'` and `'submitted'` — since every pick is
   one or the other right up until the mass-close a few statements later, this flagged *every*
   grower's pick as a no-show, not just genuine ones. `'submitted'` at phase 4 is the normal,
   expected case (Invariant 4: "Phase 3: Picks are in Submitted"); only `'draft'` is worth
   surfacing. Caught by a test asserting the *exact* contents of the no-show list, not just that
   the day closed — fixed in `0013_close-arrangement-draft-check-fix.sql`.

**See also.** `packages/db/migrations/0009_lifecycle-schema.sql` (DDL + the partial unique
index), `0010_lifecycle-rls.sql` (policies, including the deliberate absence of a grower write
policy on `daily_picks`/`daily_pick_products`), `0011_lifecycle-functions.sql` (the six
functions), `0012_lifecycle-cascade-deletes.sql` (a trading day's children cascade-delete with
it — needed for clean test teardown, and the correct relational shape either way, since
production code never deletes a `trading_days` row regardless), `0013` (the close_arrangement
fix above), and `packages/domain/src/lifecycle-engine/lifecycle.test.ts` (all five invariants
plus both concurrency guards, all in one file — deliberately, since Invariant 1 is a *global*
constraint, not scoped to a test's own fixtures the way every other constraint in this project's
tests has been; running these sequentially in one file is what makes that safe without a
dedicated test database per suite).

---

## 2026-07-10 — Reference-data module: full Company aggregate, product catalog, and `save_*` RPC functions

**Context.** The five Backoffice reference-data screens (Growers, Customers, Products, Users,
Transporters) needed the placeholder `companies`/`product_varieties` tables from the auth-module
prompts fleshed out into the PRD's real aggregates, plus the two join tables the screens
introduce: a grower's in-season product selection and a new per-customer pallet cap. R4 and R7
apply "the Supabase way" here — every multi-field save is a `plpgsql` function invoked via
`supabase.rpc()`, not a sequence of client-side `.update()` calls, so a failure partway through
rolls back everything the call did (a single function invocation is one Postgres transaction).

**What changed.**

- `companies` gains `type` (`backoffice`/`grower`/`customer`/`transporter` — unlike `user_role`,
  this one DOES include `transporter`, since a Transporter company is real reference data even
  though no user ever authenticates as one), `status` (`active`/`inactive`, per the PRD's
  2-state Company Status machine), `default_pickup_time`, `can_see_product_prices`, and
  `whatsapp_group_id`.
- New tables: `product_families` (the catalog's parent grouping) and two join tables —
  `grower_products` (a grower's in-season selection, the PRD's `products_in_season_list`
  modeled as a real many-to-many relationship, same call as `profile_blocked_products`) and
  `product_customer_caps` (the new per-customer pallet cap this prompt introduces — not in the
  source PRD, a genuine per-pair setting between a product and a customer).
- `product_varieties` gains the full catalog field set (sizes, pack type, pricing, overbooking
  buffer, seasonal-availability flag) plus `version integer not null default 1` — the column
  optimistic concurrency is built on. `price_type` and `product_families.category` are left as
  free `text`, not closed enums: the PRD only gives examples/an incomplete list for both
  ("about a dozen values... etc."), and guessing the rest would be inventing a requirement, not
  preserving one.
- **RLS tightened on `companies`**: the blanket "any authenticated user reads every row" policy
  from the initial RLS pass is gone — now that the table holds real tenant data, that was
  exactly the cross-company leak `company.md` warns about. Replaced with backoffice-reads-all
  (already covered by the existing write policy) plus a new self-row read
  (`current_company_id()`, a `current_role()`-style `SECURITY DEFINER` helper) — e.g. a Grower
  can read their own company record, nothing else's.
- **`profiles` gains a backoffice UPDATE policy** — the Users screen needs to edit someone
  else's role/display name/company, which the self-only update policy from the first RLS pass
  didn't permit.
- **Five `save_*` `plpgsql` functions** (`save_grower`, `save_customer`, `save_transporter`,
  `save_product`, `save_user`) — `security invoker` (the default, stated explicitly): each runs
  with the calling user's own privileges, so RLS still governs every write inside it; a
  function body isn't a way around RLS. Each also does an explicit
  `current_role() <> 'backoffice'` check for a clear, catchable error instead of relying only on
  a silently-filtered RLS write (same source of truth as the policies, just surfaced earlier and
  more legibly). `save_grower` and `save_user` each replace a whole join-table selection
  (in-season products / blacklist) in the same transaction as the parent row write.
- **Optimistic concurrency on `save_product`**: an `expected_version` parameter checked and
  incremented in the same `UPDATE` statement that writes the row — a concurrent second writer
  simply matches zero rows, which the function turns into a raised, catchable conflict rather
  than a silent overwrite or a UI-level "someone's editing this" lock (R7).
- **A real bug found and fixed while testing the conflict path end-to-end** (not just via a
  trusted direct connection, but through the actual anon-key + signed-in-JWT path apps/web
  uses): the conflict branch originally raised with SQLSTATE `40001`
  (`serialization_failure`) — a reasonable-looking choice ("a concurrent write conflicted"), but
  `40001` is the exact code Postgres itself uses for `SERIALIZABLE` transaction conflicts, and
  the connection-pooling layer between PostgREST and Postgres treats it as transient and worth
  retrying. Every retry hit the same version mismatch and got `40001` again, so a legitimate,
  immediate conflict took tens of seconds to finally surface — not wrong, just badly disguised
  as a hang (this is exactly what a naive fixed-timeout retry in a test suite would paper over
  instead of catching). Fixed in `0008_product-conflict-errcode-fix.sql`: the conflict now
  raises `P0003` (Postgres's own PL/pgSQL "user raised exception" class,
  `P0001`-`P0009` — the same class already used for `NOT_FOUND`'s `P0002`), which nothing in the
  stack retries.
- `deleteUser` (packages/domain/src/auth/delete-user.ts, `apps/api`'s `auth.deleteUser`) rounds
  out full CRUD on the Users screen — goes through the Supabase Admin API rather than a plain
  RLS-scoped `DELETE FROM profiles`, which would leave a `profiles`-less `auth.users` identity
  behind instead of actually removing the account.

**See also.** `packages/db/migrations/0005_reference-data-schema.sql` (DDL),
`0006_reference-data-rls.sql` (policies), `0007_reference-data-functions.sql` (the five
functions), `0008_product-conflict-errcode-fix.sql` (the errcode fix), and
`packages/domain/src/reference-data/rpc.test.ts` (the concurrent-edit and partial-failure tests
that caught the bug above).

---

## 2026-07-10 (later) — Row Level Security, `must_change_password`, and retiring the custom

## auth tables

**Context.** With the identity split in place (see the entry below), this pass finished
adopting Supabase Auth: the custom session/password-reset-token/temporary-credential system
built in the prior auth-module prompt is fully replaced by Supabase's own session handling,
recovery-link flow, and Admin API — so the tables that backed it are gone, and RLS becomes the
primary authorization layer per R7.

**What changed.**

- `public.auth_sessions`, `public.password_reset_tokens`, and `public.temporary_credentials`
  are **dropped**. Nothing in the application queries them anymore: sign-in, session refresh,
  and password reset are `supabase-js` calls against Supabase's own `auth.*` tables (which we
  don't own or migrate), and admin-mediated resets/bulk-provisioning go through the Supabase
  Admin API (`auth.admin.createUser`, `auth.admin.generateLink`), not a hand-rolled
  credential table.
- `profiles.must_change_password` (boolean, default `false`) is added. Both bulk-imported
  users and admin-mediated resets set it `true`; the client clears it itself via the
  `profiles_update_own` RLS policy the moment `auth.updateUser({ password })` succeeds. This
  column didn't exist when `profiles` was first created (that prompt only specified `role`,
  `display_name`, and the company relationship) — the forced-first-login-change requirement
  came in this pass.
- `current_role()`: a `SECURITY DEFINER` Postgres function (`public.current_role()`) that
  resolves the calling user's `profiles.role` via `auth.uid()`. `SECURITY DEFINER` is load
  bearing, not incidental — without it, a policy that calls this function from inside another
  table's RLS check would recurse into `profiles`' own RLS evaluation. `search_path` is
  pinned to `public` for the standard reason every `SECURITY DEFINER` function should pin it.
- **Row Level Security is enabled (and forced) on every table**: `profiles`, `companies`,
  `product_varieties`, `profile_blocked_products`. The baseline pattern, meant to be extended
  per-table by later modules rather than re-invented:
  - `profiles`: a user reads/updates their own row (`user_id = auth.uid()`); only backoffice
    (`current_role() = 'backoffice'`) reads other users' rows. No general backoffice _write_
    to other rows yet — that's still unspecified, and admin operations that need it go
    through the service-role client instead (which bypasses RLS entirely), not a policy.
  - `companies` / `product_varieties`: any authenticated user reads the whole table (both are
    small reference catalogs with nothing sensitive on them yet); only backoffice writes.
  - `profile_blocked_products`: a user reads their own blocklist; backoffice has full access.
- A **firm trust-boundary note, worth stating explicitly**: RLS only constrains connections
  using Supabase's `anon`/`authenticated` Postgres roles — i.e. requests through
  PostgREST/`supabase-js` carrying a user's own JWT. `packages/db`'s Drizzle client connects
  directly as the Postgres superuser (or an equivalent elevated role on hosted Supabase) and
  **always bypasses RLS**, by Postgres design, `FORCE ROW LEVEL SECURITY` notwithstanding
  (`FORCE` only affects non-superuser table owners). That's intentional, not a gap: `apps/api`
  is a separate trust boundary authorized by its own explicit `requireRole` check (verifying
  the caller's JWT, then looking up their role via the same trusted connection), not by these
  policies. Anything running through `packages/db` directly is already inside the trusted
  perimeter these policies don't apply to.
- `user_role` (the enum) already excluded `transporter` as of the identity-split entry below;
  no change here, restated only because it's directly relevant to why `current_role()`'s
  return type has exactly three values.

**Local development note.** The `local-auth-stub.sql` mentioned in the entry below is gone —
this pass moved local development onto the real Supabase CLI stack (`supabase start`), which
provides a genuine `auth.users` table and Auth server, so the stub (a bare `id`-only
placeholder sufficient only for foreign-key resolution, not for actually signing in) is no
longer needed. See the root `supabase/` directory and `.env.example`.

---

## 2026-07-10 — Identity split: `auth.users` (Supabase) vs `public.profiles` (ours)

**Context.** We're adopting Supabase fully: Auth, Row Level Security, and the client SDK. That
means user identity — email, password, session/JWT lifecycle, password recovery — is no longer
something this codebase owns. Supabase Auth (GoTrue) owns it, in its own `auth.users` table.

**What changed.**

- `public.users` (the standalone identity table from the previous schema — email, password
  hash, `must_change_password`, name fields) is **dropped**. Its reason for existing was to be
  the credentials/identity record; that's now `auth.users`'s job, and we don't migrate or write
  to that table directly.
- `public.profiles` is added: one row per login-capable user, holding only the fields that are
  genuinely ours — `role`, `display_name`, `company_id` — keyed by `user_id`, a foreign key to
  `auth.users(id)` **with `ON DELETE CASCADE`**. Deleting the Supabase Auth identity deletes the
  profile; there's no path to an orphaned profile.
- `auth.users` is represented in Drizzle only as a **shadow table**
  (`packages/db/src/schema/auth-users.ts`) declaring just its `id` column, via
  `pgSchema("auth").table("users", { id: uuid("id").primaryKey() })`. This exists solely so
  `profiles.user_id` can carry a real, typed foreign key — we never generate DDL for it.
  `drizzle.config.ts` points its `schema` entry at
  `packages/db/src/schema/migrations-schema.ts`, a barrel that deliberately excludes
  `auth-users.ts`, so `drizzle-kit generate` never tries to create or alter Supabase's own
  schema. (The runtime barrel, `schema/index.ts`, still exports it — application code can
  reference `authUsers` for typed joins if ever needed.)
- Every foreign key elsewhere in the schema that pointed at `users.id` now points at
  `profiles.user_id` instead: `auth_sessions.user_id`, `password_reset_tokens.user_id`,
  `temporary_credentials.user_id`, and `temporary_credentials.issued_by_user_id`. All four are
  now `ON DELETE CASCADE` except `issued_by_user_id` (an admin shouldn't be able to vanish their
  own audit trail by being deleted — left as `NO ACTION`, matching the original).
- The `user_role` enum drops its fourth value, `transporter`. A transporter never signs in, so
  it never gets a Supabase Auth account, and therefore can never have a `profiles` row — the
  role column on the row that's guaranteed to exist for every authenticated user no longer needs
  to represent a role that guarantees the opposite.

**Two judgment calls worth flagging explicitly:**

1. **`company_id` stayed on `profiles`, even though it wasn't in the prompt's named field list.**
   The prior `users` table had it as a required FK, and the whole PRD's tenant-scoping model
   ("every user belongs to exactly one company") depends on it. Dropping it silently would have
   been a real regression, not a simplification, so it's carried over as one of "the fields that
   are actually ours."
2. **The product blacklist is a join table, not an array column.** `known-gaps.md` flags the
   Bubble source for implementing this as a list-of-references field on the User row. Rather
   than reproduce that shape (or invent a different one unprompted), it's modeled as a genuine
   many-to-many relationship: `public.profile_blocked_products (user_id, product_variety_id)`,
   both columns FKed with cascade delete. Since the product catalog doesn't exist yet (that's
   the reference-data module), there's a minimal placeholder table,
   `public.product_varieties (id, name, timestamps)` — the same pattern already used for
   `companies` in the initial scaffolding: just enough shape to be a real FK target, expected to
   be absorbed into the reference-data module's real catalog later. This still leaves open
   _which_ entity should own the gate (profile vs. customer/company, per the PRD's own
   documented disagreement with the source) — that's a product decision for the reference-data
   module, not a schema-layer one.

**No other table's primary-key strategy is affected.** `companies.id` is unchanged
(`uuid`/`gen_random_uuid()`). The only PK shape that changes anywhere is the new `profiles`
table itself, which is intentionally keyed by `user_id` (not a separate generated `id`) — it's a
1:1 extension of an `auth.users` row, not an independent entity, so its primary key **is** the
foreign key.

**What this deliberately does _not_ touch (yet).** `auth_sessions`, `password_reset_tokens`, and
`temporary_credentials` — the tables backing our own hand-rolled session/reset/temp-credential
system from the previous auth-module prompt — still exist, structurally unchanged apart from
their FK target. Supabase Auth has its own session (JWT) handling and its own password-recovery
flow, which makes this custom machinery redundant in principle. Removing it means rewriting
`packages/domain/src/auth/*`, the API's auth router, and the web app's login/reset/
change-password/bulk-import UI to call `@supabase/supabase-js` instead — a substantial piece of
work, and explicitly out of scope for "just the schema." Until that migration happens, these
three tables (and all the code built around the old `users` table) will not compile/run against
this schema — see the note below.

**Row Level Security is out of scope here** — that's the next prompt. No RLS policies are
defined on `profiles` or anything else in this change.

**Local development note (superseded — see the entry above).** At the time of this prompt,
dev/test ran against a plain Postgres container with a bare-bones stand-in `auth.users` table
(`packages/db/scripts/local-auth-stub.sql`), since `auth.users` doesn't exist outside a real
Supabase project and this prompt was schema-only — no Auth server was needed yet. The very
next prompt required actually exercising Supabase Auth end to end, at which point local
development moved onto the real Supabase CLI stack and this stub was deleted.

---

## 2026-07-09 — Initial schema (companies, users, auth_sessions, password_reset_tokens, temporary_credentials)

See the auth-module prompt's implementation for context. Superseded by the entry above as of
2026-07-10 — `users` no longer exists; see `packages/db/src/schema/`.
