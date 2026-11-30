-- A product whose מקס' הזמנות ללקוח (number_of_orders_per_customer) is 0 or
-- empty can't be ordered. James, 2026-12-01: such a product should not show in
-- the shop, and "empty should mean 0"; it is hidden from the office too when
-- ordering on a customer's behalf; and when its number is set to 0, its orders
-- on that trading day are deleted, so they can't be used for arranging.
--
-- Until now an empty number meant "no limit", and 0 could not be saved (the
-- Products screen and saveProductInputSchema refused it; the database never
-- did). Live data is not rewritten: the products whose number is empty are
-- read as 0 from now on.
--
-- What changes:
--   1. get_orderable_catalog_for_customer (0100's) lists a product only when
--      its number is above 0 — for a customer and for the office alike, with
--      no exception for a product already on the order.
--   2. max_orderable_for_customer (0042's) reads an empty number as 0, so a
--      customer can't order such a product even from a screen opened before
--      the change, or straight through the API: submit_order holds every
--      increase on a customer's own send to it (0068). The office's sends are
--      not limited by it, as before.
--   3. A trigger on product_varieties: when a product's number changes from
--      above 0 to 0 or empty, its order lines on the trading day that isn't
--      closed are deleted, and the arrangements made from them go too
--      (arrangement_records.daily_order_product_id is ON DELETE CASCADE). If
--      one of those arrangements is from a grower's closed pick (the truck
--      icon), 0089's rule refuses (P0010) and the whole save is undone: the
--      office reopens the pick first, as for any change to its arranging.
--      The trigger first waits for any order send in progress on that day
--      (submit_order's per-day lock, 0068), so a line saved at the same
--      moment can't slip past the delete.
--   4. The comments on the column, on save_product and on the catalog say
--      the new rule (each otherwise unchanged).
--
-- Rollout: run on dev by hand first; on live it runs on merge. Before merging,
-- the office types a number for every product that should stay orderable (on
-- 28.11, 10 of the 65 products in stock had none), and the merge is made while
-- no day is open, so no hidden product holds orders on an open day. Safe to
-- run again.

-- 1. The shop's catalog: 0100's, listing only products whose number is above 0
--    (the one change is marked "0114").
--
-- SECURITY (unchanged): security definer ALLOWS this function to add up every
-- grower's picking and every customer's orders for the day — rows the caller
-- can't read — to decide what may be ordered. It returns the catalog and the
-- caller's own order lines only, and PROTECTS AGAINST misuse through the checks
-- at its top: only backoffice may name another company, and a caller with no
-- profile is refused. Prices and blocked products keep their own rules (0072).
create or replace function public.get_orderable_catalog_for_customer(
  p_trading_day_id uuid,
  p_customer_company_id uuid default null
)
returns table (
  family_id uuid,
  family_name text,
  variety_id uuid,
  variety_name text,
  sizes text,
  pack_type public.pack_type,
  price numeric,
  price_range_from numeric,
  price_range_to numeric,
  price_type text,
  is_orderable boolean,
  pallets_ordered numeric,
  comment text,
  image_url text,
  max_orderable_for_customer numeric,
  -- 0094: the variety's own picture (product_varieties.image_url); null when it has none.
  variety_image_url text
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_target_company_id uuid;
  v_staff_view boolean;
  v_customer_caller boolean;
  v_caller_sees_prices boolean;
  v_caller_category public.produce_category;
begin
  if p_customer_company_id is not null then
    if public.current_role() is distinct from 'backoffice' then
      raise exception 'FORBIDDEN: only backoffice may query another company''s catalog' using errcode = '42501';
    end if;
    v_target_company_id := p_customer_company_id;
  else
    v_target_company_id := public.current_company_id();
    if v_target_company_id is null then
      raise exception 'FORBIDDEN: no profile for this account' using errcode = '42501';
    end if;
  end if;

  -- The distributor's list or the customer's, by role. `coalesce` because a
  -- role of NULL (no profile) must count as "not backoffice"; such a caller is
  -- refused above anyway.
  v_staff_view := coalesce(public.current_role() = 'backoffice', false);
  v_customer_caller := coalesce(public.current_role() = 'customer', false);

  -- 0090: the customer user's own category (Bubble: the User's "default
  -- product category"). Null or 'both' leaves the list whole.
  if v_customer_caller then
    select p.product_category into v_caller_category
    from public.profiles p
    where p.user_id = (select auth.uid());
  end if;

  -- 0072: PRICES. SECURITY: ALLOWS a customer to see prices only for a day
  -- that is not closed — the day being traded, whose prices these are —
  -- when their own company's can_see_product_prices is on; the day's shop
  -- switch (ds.can_see_prices, in the select below) must be on as well. It
  -- PROTECTS AGAINST a company without price permission seeing prices (Bubble
  -- never showed them one), and against any customer reading today's prices
  -- by passing an older day's id: the prices returned are the varieties'
  -- CURRENT ones, so the switch that guards them must be the current day's,
  -- not the switch of whichever day the caller names. A missing permission
  -- or a day that does not exist counts as "no prices". Staff are unchanged:
  -- they see prices whenever the day's shop shows them.
  if v_staff_view then
    v_caller_sees_prices := true;
  else
    select coalesce(c.can_see_product_prices, false) and td.phase <> 'closed'
    into v_caller_sees_prices
    from public.companies c
    cross join public.trading_days td
    where c.id = v_target_company_id
      and td.id = p_trading_day_id;
    v_caller_sees_prices := coalesce(v_caller_sees_prices, false);
  end if;

  return query
  select
    pf.id as family_id,
    pf.name as family_name,
    pv.id as variety_id,
    pv.name as variety_name,
    pv.sizes,
    pv.pack_type,
    case when v_caller_sees_prices and ds.can_see_prices then pv.price else null end as price,
    case when v_caller_sees_prices and ds.can_see_prices then pv.price_range_from else null end as price_range_from,
    case when v_caller_sees_prices and ds.can_see_prices then pv.price_range_to else null end as price_range_to,
    -- 0100: the type's code, as text — the column is public.price_type now.
    case when v_caller_sees_prices and ds.can_see_prices then pv.price_type::text else null end as price_type,
    sv.is_orderable,
    coalesce(dop.pallets_ordered, 0) as pallets_ordered,
    dop.comment,
    pf.image_url,
    public.max_orderable_for_customer(p_trading_day_id, pv.id, v_target_company_id) as max_orderable_for_customer,
    -- 0094: the variety's own picture — the customer screen's "לחצו כאן לתמונה עדכנית".
    pv.image_url as variety_image_url
  from public.shop_variety_orderability(p_trading_day_id) sv
  join public.product_varieties pv on pv.id = sv.product_variety_id
  join public.product_families pf on pf.id = pv.family_id
  join public.daily_shops ds on ds.trading_day_id = p_trading_day_id
  -- Picking per variety for this day, across every grower and whatever the
  -- state of their pick (a draft counts, as it does in shop_variety_orderability).
  -- Both columns are NOT NULL, so the sum is never null.
  left join (
    select dpp.product_variety_id, sum(dpp.pallets_picked) + sum(dpp.leftover_pallets) as total
    from public.daily_pick_products dpp
    join public.daily_picks dp on dp.id = dpp.daily_pick_id
    where dp.trading_day_id = p_trading_day_id
    group by dpp.product_variety_id
  ) picking on picking.product_variety_id = pv.id
  left join public.daily_orders ord
    on ord.trading_day_id = p_trading_day_id
    and ord.customer_company_id = v_target_company_id
  left join public.daily_order_products dop
    on dop.daily_order_id = ord.id
    and dop.product_variety_id = pv.id
  -- 0114: NOT ORDERABLE. A product whose order limit (מקס' הזמנות ללקוח) is 0
  -- or empty is offered to no one: not to a customer, and not to the office
  -- ordering on a customer's behalf — even when it is already on the order
  -- (changing a number to 0 deletes the open day's lines: see the trigger in
  -- this migration). A filter on what is offered, not a permission.
  where coalesce(pv.number_of_orders_per_customer, 0) > 0 and (
    -- A customer: has picking, and either still has room to order or is already
    -- in their own order. no_overbooking is deliberately not part of "has
    -- picking": it only stretches how much of a picked product can be ordered
    -- (that is is_orderable's job), it is not stock.
    (not v_staff_view
      and coalesce(picking.total, 0) > 0
      and (sv.is_orderable or dop.id is not null)
      -- 0072: BLOCKED PRODUCTS. SECURITY: ALLOWS a customer to be shown only
      -- the products that are not on their own blocked list — even one
      -- already in their company's order, as in Bubble, where the list
      -- filtered every product the customer was shown. It PROTECTS AGAINST a
      -- blocked product being offered to, and so ordered by, the customer it
      -- was blocked for. Their own list only: a colleague in the same company
      -- is unaffected, and so is staff's list (the other branch below).
      and not (v_customer_caller and exists (
        select 1 from public.profile_blocked_products b
        where b.user_id = (select auth.uid())
          and b.product_variety_id = pv.id
      ))
      -- 0090: CATEGORY. A customer set to fruit or vegetable sees the families
      -- of that category and the "both" ones — and any product already on
      -- their order with pallets, which their next save would otherwise
      -- delete. A filter on what is offered, not a permission: staff lists
      -- (the other branch below) are unchanged, as in Bubble.
      and (v_caller_category is null
        or v_caller_category = 'both'
        or pf.category = v_caller_category
        or pf.category = 'both'
        or coalesce(dop.pallets_ordered, 0) > 0))
    -- A distributor: everything that has picking, fully ordered or not, plus
    -- whatever is already in the order they are looking at.
    or (v_staff_view
      and (coalesce(picking.total, 0) > 0 or dop.id is not null))
  )
  order by pf.name, pv.name;
end;
$$;

-- 2. A customer's ceiling on one order line: 0042's, with an empty number read
--    as 0 (the one change is marked "0114").
--
-- SECURITY (unchanged): security definer ALLOWS it to sum every OTHER
-- customer's orders for the product; it returns one number, never a row, so no
-- other customer's order leaks. It is not callable through the API (0076 left
-- execute to service_role only; `create or replace` keeps that), and it
-- PROTECTS AGAINST a customer ordering past the limit, since submit_order checks
-- every increase on a customer's own send against it.
create or replace function public.max_orderable_for_customer(
  p_trading_day_id uuid,
  p_product_variety_id uuid,
  p_customer_company_id uuid
)
returns numeric
language sql
security definer
set search_path = public
stable
as $$
  select greatest(
    least(
      -- 0114: an empty limit counts as 0, so the product can't be ordered.
      coalesce(pv.number_of_orders_per_customer, 0)::numeric,
      (coalesce(supply.total, 0) + coalesce(pv.no_overbooking, 0)) - coalesce(demand_others.total, 0)
    ),
    0
  )
  from public.product_varieties pv
  left join lateral (
    select sum(dpp.pallets_picked) + sum(coalesce(dpp.leftover_pallets, 0)) as total
    from public.daily_pick_products dpp
    join public.daily_picks dp on dp.id = dpp.daily_pick_id
    where dp.trading_day_id = p_trading_day_id
      and dpp.product_variety_id = p_product_variety_id
  ) supply on true
  left join lateral (
    select sum(dop.pallets_ordered) as total
    from public.daily_order_products dop
    join public.daily_orders do2 on do2.id = dop.daily_order_id
    where do2.trading_day_id = p_trading_day_id
      and dop.product_variety_id = p_product_variety_id
      and do2.customer_company_id <> p_customer_company_id
  ) demand_others on true
  where pv.id = p_product_variety_id;
$$;

comment on function public.max_orderable_for_customer(uuid, uuid, uuid) is
  'Internal. The most pallets p_customer_company_id may have on their own order line for p_product_variety_id on p_trading_day_id: least(the variety''s number_of_orders_per_customer, remaining stock = (picked + leftovers + no_overbooking) - demand from every OTHER customer), floored at 0. An empty number_of_orders_per_customer counts as 0 (migration 0114): the product cannot be ordered by a customer. security definer cross-tenant aggregate, like shop_variety_orderability — returns one number, never a raw row.';

-- 3. Changing a product's number to 0 deletes its orders on the open day.
--
-- SECURITY: security invoker ALLOWS the delete only with the saver's own row
-- access. Only the office may change a product (product_varieties_write_
-- backoffice), and the office may delete order lines
-- (daily_order_products_write_backoffice), so the trigger PROTECTS AGAINST
-- becoming a way for anyone else to delete orders: anyone else's update of the
-- product is refused before it fires. The arrangements made from the deleted
-- lines go by the cascade, which passes through 0089's trigger: on a save by a
-- signed-in user it refuses removing an arrangement of a closed pick (P0010),
-- and that error undoes the whole save. Kept on purpose: when the pick was
-- closed, the grower and the transporter were sent that arrangement. The
-- search_path is empty, so every name below is written in full.
create or replace function public.delete_open_day_orders_when_order_limit_zeroed()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- First wait for any order send in progress on that day: the same per-day
  -- lock submit_order takes (0068 — so its "taken nowhere else" note no longer
  -- holds). Without it, a customer's line saved at the same moment could be
  -- written just after the delete below looked, and stay behind on a product
  -- no one can see. With it, such a send either finishes first, and its line
  -- is deleted here, or starts after, and meets the new limit and is refused.
  -- No circular wait: submit_order locks its order row and then this lock,
  -- and inserting an order line needs only a KEY SHARE lock on the product
  -- row, which this save's own row lock does not block.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('submit_order:' || td.id::text, 0))
  from public.trading_days td
  where td.phase <> 'closed';

  -- Only the day that isn't closed (at most one: trading_days_single_open_idx).
  -- A closed day's orders are history.
  delete from public.daily_order_products dop
  using public.daily_orders o, public.trading_days td
  where dop.daily_order_id = o.id
    and o.trading_day_id = td.id
    and td.phase <> 'closed'
    and dop.product_variety_id = new.id;
  return new;
end;
$$;

comment on function public.delete_open_day_orders_when_order_limit_zeroed() is
  'Trigger (migration 0114). When a product''s number_of_orders_per_customer changes from above 0 to 0 or empty, deletes its order lines on the trading day that is not closed. Their arrangement records cascade, and 0089 refuses (P0010) when one is from a closed pick.';

-- SECURITY: ALLOWS no one to call it directly; it runs only as the trigger
-- below. PROTECTS AGAINST it being reached as an API function.
revoke execute on function public.delete_open_day_orders_when_order_limit_zeroed() from public, anon, authenticated, service_role;

-- Fires only on a change INTO "can't be ordered": from above 0 to 0 or empty.
-- A save that sends the stored number back (the board's price dialog does, on
-- every price change), a product already at 0 or empty, and a new product (an
-- insert) delete nothing.
drop trigger if exists product_varieties_zero_limit_deletes_open_day_orders on public.product_varieties;
create trigger product_varieties_zero_limit_deletes_open_day_orders
  after update of number_of_orders_per_customer on public.product_varieties
  for each row
  when (coalesce(old.number_of_orders_per_customer, 0) > 0
        and coalesce(new.number_of_orders_per_customer, 0) = 0)
  execute function public.delete_open_day_orders_when_order_limit_zeroed();

-- 4. The comments that still described the old rule (empty = no limit), each
--    re-stated from its current text with only that part changed.
comment on column "public"."product_varieties"."number_of_orders_per_customer" is
  'Max pallets of this variety any one customer may request on a single order line. 0 or null (an empty box) = the product cannot be ordered: it is listed to no one, and changing it from above 0 to 0 or null deletes its order lines on the trading day that is not closed (migration 0114). Read by max_orderable_for_customer(); enforced client-side (the customer order screen''s quantity control becomes a dropdown capped at this number) and server-side (submit_order, direct customer submissions only).';

comment on function public.save_product(
  uuid, uuid, text, text, public.pack_type, numeric, numeric, numeric, text, numeric,
  boolean, boolean, integer, integer, jsonb, text
) is
  'Backoffice-only. Upserts a product variety with optimistic concurrency (p_expected_version must match the current row; raises P0003 on conflict). Pass p_id = null to create (version starts at 1, p_expected_version ignored). p_number_of_orders_per_customer is the variety-level order cap (migration 0042); 0 or null means the product cannot be ordered, and saving it from above 0 to 0 or null deletes its order lines on the trading day that is not closed (migration 0114; refused with P0010 when one of them is arranged from a closed pick). p_customer_pallet_caps is ignored: the per-customer cap was removed (migration 0087) and the argument is kept only so a client that still sends it keeps working. p_image_url (0094): the variety''s picture link — null keeps the stored picture, empty text removes it, other text is saved trimmed.';

comment on function public.get_orderable_catalog_for_customer(uuid, uuid) is
  'Security definer (migration 0056), so customers — who cannot read product_varieties directly — can still browse the catalog. A signed-in user with a profile reads their own company''s catalog (p_customer_company_id omitted); backoffice may pass p_customer_company_id to read any customer''s — raises FORBIDDEN for any other caller, and for an account with no profile. Customers and distributors get different lists, chosen by the caller''s role (never by a parameter), migration 0064. Neither list includes a variety whose number_of_orders_per_customer is 0 or null: such a product cannot be ordered, not even when it is already on the order (migration 0114). Picking = pallets_picked + leftover_pallets summed over every grower for the day; no_overbooking is not picking. A CUSTOMER sees a variety when it has picking AND it is not fully ordered (is_orderable), or when it has picking and is already in their own order (so a fully ordered product stays visible to whoever ordered it) — except a variety on the calling customer''s own blocked list (profile_blocked_products), which is never shown to them, even when it is in their order (migration 0072); and a customer user with a product category (profiles.product_category: fruit or vegetable) sees only families of that category or both, plus any variety already on their order with pallets (migration 0090). A variety whose picking is 0 is not shown to a customer even if it is in their order. A DISTRIBUTOR (backoffice) sees every variety that has picking, fully ordered or not (is_orderable is false for those), plus every line already in the target company''s order whatever its picking (unless its order limit is 0 or null, 0114); blocked lists do not apply to them. Prices: a customer gets them only when the day is not closed, the day''s daily_shops.can_see_prices is on AND their company''s can_see_product_prices is on (migration 0072, as in Bubble); backoffice gets them whenever the day''s daily_shops.can_see_prices is on. This is the only way a customer sees a price. sizes is the variety''s free-text size descriptor (product_varieties.sizes), meant to be shown beside variety_name. image_url is the variety''s family''s photo. max_orderable_for_customer is the target company''s own ceiling for that row (see max_orderable_for_customer()) — always populated, including on the backoffice on-behalf-of path, but only the customer''s own order screen''s UI treats it as a hard limit; the backoffice edit path lets staff override it. variety_image_url (0094) is the variety''s own picture (product_varieties.image_url), null when it has none; image_url stays the family''s photo.';
