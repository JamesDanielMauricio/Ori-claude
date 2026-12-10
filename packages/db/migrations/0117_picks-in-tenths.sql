-- Picks in tenths of a pallet: a grower may pick half a pallet (decision D18).
--
-- James, 2026-12-10: "growers should be able to pick half pallets. so decimal
-- should be allowed". Until now a pick had to be whole (0109's
-- daily_pick_products_pallets_picked_whole), and every screen that enters one
-- cut "2.5" back to 2. Orders and arrangements already take one decimal place
-- (workbook Task 35, migration 0085), and so does a changed leftover (0109);
-- picks now follow the same rule: 2.5 and 0.4 are picks, 2.25 is not.
--
-- What changes:
--   1. daily_pick_products_pallets_picked_whole is replaced by
--      daily_pick_products_pallets_picked_tenths: at most one decimal place.
--      The column stays numeric(10,2) and its range check (0 to 9,999, 0109)
--      is unchanged.
--   2. The column's comment says the new rule.
--
-- The screens check the same rule first (packages/shared/src/pallets.ts,
-- isPalletQuantity), so a person is told in Hebrew before anything is sent;
-- packages/db/src/limits-match.test.ts keeps the two in step.
--
-- Rollout: run on dev by hand first; on live it runs on merge. It only widens
-- what may be stored: every row that passed 0109's check (whole pallets)
-- passes this one, so adding it changes nothing that is there, and it may run
-- while a day is open. Adding the CHECK reads the table once, under a short
-- lock. Safe to run again.

alter table public.daily_pick_products
  drop constraint if exists daily_pick_products_pallets_picked_whole,
  drop constraint if exists daily_pick_products_pallets_picked_tenths;

alter table public.daily_pick_products
  -- RULE: ALLOWS a pick of whole pallets or tenths of one — 0, 0.5, 2.5, 3…
  -- PROTECTS AGAINST a pick finer than a tenth (2.25), which no screen can
  -- enter and no order or arrangement could take from evenly: they are held
  -- to tenths too (0085).
  add constraint daily_pick_products_pallets_picked_tenths
    check (pallets_picked = trunc(pallets_picked, 1));

comment on column public.daily_pick_products.pallets_picked is
  'Pallets the grower picked on this line for the day: 0 to 9,999, at most one decimal place (half pallets allowed since 0117, decision D18). Checked by daily_pick_products_pallets_picked_tenths and _range.';
