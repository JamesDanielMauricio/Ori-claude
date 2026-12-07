-- מקס' הזמנות ללקוח (number_of_orders_per_customer) 0 or empty: the office sees
-- the product again, for every customer. James, 2026-12-06: "products are
-- hidden from the shop when the product's pallets per customer is 0. make it
-- visible for distributor"; 2026-12-07, "Yes" to "Should 0-limit products show
-- for the distributor?". Customers keep 0115's rule.
--
-- What changes:
--   1. get_orderable_catalog_for_customer (0115's): the order-limit filter moves
--      from in front of both lists into the customer's list only. The office's
--      list (בשם לקוח, and the pencil popup on the arrangement board) goes back
--      to what it was before 0114: every product with picking, fully ordered or
--      not, plus whatever is already on the order it is looking at, whatever
--      the product's number. The office may order such a product for a
--      customer: its sends were never held to the number (submit_order's staff
--      path). Once it does, that customer sees the line and may keep or lower
--      it, not raise it (0115).
--   2. The comments on the column, on save_product and on the catalog say the
--      new rule (each otherwise unchanged).
--
-- Not changed: what customers are offered (0115), max_orderable_for_customer
-- (0114) and submit_order. Products with a number above 0 are listed as before
-- on both lists.
--
-- Rollout: run on dev by hand first; on live it runs on merge. It deletes
-- nothing and only widens the office's list, so it may run while a day is
-- open. Safe to run again.

-- 1. The shop's catalog: 0115's, with the order-limit filter moved from in
--    front of both lists into the customer's list only (the change is marked
--    "0116").
--
-- SECURITY (unchanged): security definer ALLOWS this function to add up every
-- grower's picking and every customer's orders for the day — rows the caller
-- can't read — to decide what may be ordered. It returns the catalog and the
-- caller's own order lines only, and PROTECTS AGAINST misuse through the checks
-- at its top: only backoffice may name another company, and a caller with no
-- profile is refused. Prices and blocked products keep their own rules (0072).
-- The 0115 exception (on the customer's list only, since 0116) reads only the
-- order being looked at (dop is joined to the target company's own order), so
-- it ALLOWS a product to be shown through that order alone and PROTECTS AGAINST
-- a customer being offered it through someone else's order. 0116 changes no
-- permission: the order limit is a filter on what is offered, never a
-- permission, and backoffice may already read every product and every
-- customer's order directly (their select policies: product_varieties 0091,
-- daily_orders 0010, daily_order_products 0017).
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
  where (
    -- A customer: has picking, and either still has room to order or is already
    -- in their own order. no_overbooking is deliberately not part of "has
    -- picking": it only stretches how much of a picked product can be ordered
    -- (that is is_orderable's job), it is not stock.
    (not v_staff_view
      -- 0115, on the customer's list only since 0116: NO NEW ORDERS. A product
      -- whose order limit (מקס' הזמנות ללקוח) is 0 or empty is offered to a
      -- customer only when their order already has it with pallets: they keep
      -- seeing it, and may keep or lower the line (submit_order refuses a
      -- customer's raise above the 0 limit). No other customer is offered it,
      -- and a line at 0 pallets doesn't count. Listing it also keeps the line:
      -- every send replaces the whole order, and a line the screen didn't list
      -- would be dropped by the next send. 0114 offered it to no one and
      -- deleted the open day's lines instead. A filter on what is offered, not
      -- a permission.
      and (coalesce(pv.number_of_orders_per_customer, 0) > 0
           or coalesce(dop.pallets_ordered, 0) > 0)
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
    -- whatever is already in the order they are looking at, whatever the
    -- product's order limit (0116: the office orders for customers, in בשם
    -- לקוח and the pencil popup on the arrangement board, and its sends were
    -- never held to the number). A line at 0 pallets counts here, as it did
    -- before 0114.
    or (v_staff_view
      and (coalesce(picking.total, 0) > 0 or dop.id is not null))
  )
  order by pf.name, pv.name;
end;
$$;

-- 2. The comments that described 0115's rule, each re-stated from its current
--    text with only that part changed.
comment on column "public"."product_varieties"."number_of_orders_per_customer" is
  'Max pallets of this variety any one customer may request on a single order line. 0 or null (an empty box) = no new orders from customers (migration 0114): a customer is offered the product only when their order already has it with pallets, and may keep or lower that line but not raise it, and changing the number to 0 or null deletes no order line (migration 0115). The office''s lists show it for every customer, and the office may order it for them (migration 0116). Read by max_orderable_for_customer(); enforced client-side (the customer order screen''s quantity control becomes a dropdown capped at this number) and server-side (submit_order, direct customer submissions only).';

comment on function public.save_product(
  uuid, uuid, text, text, public.pack_type, numeric, numeric, numeric, text, numeric,
  boolean, boolean, integer, integer, jsonb, text
) is
  'Backoffice-only. Upserts a product variety with optimistic concurrency (p_expected_version must match the current row; raises P0003 on conflict). Pass p_id = null to create (version starts at 1, p_expected_version ignored). p_number_of_orders_per_customer is the variety-level order cap (migration 0042); 0 or null means no new orders from customers (migration 0114): a customer is offered the product only when their order already has it with pallets, and saving it to 0 or null deletes no order line (migration 0115); the office still sees it for every customer (migration 0116). p_customer_pallet_caps is ignored: the per-customer cap was removed (migration 0087) and the argument is kept only so a client that still sends it keeps working. p_image_url (0094): the variety''s picture link — null keeps the stored picture, empty text removes it, other text is saved trimmed.';

comment on function public.get_orderable_catalog_for_customer(uuid, uuid) is
  'Security definer (migration 0056), so customers — who cannot read product_varieties directly — can still browse the catalog. A signed-in user with a profile reads their own company''s catalog (p_customer_company_id omitted); backoffice may pass p_customer_company_id to read any customer''s — raises FORBIDDEN for any other caller, and for an account with no profile. Customers and distributors get different lists, chosen by the caller''s role (never by a parameter), migration 0064. The customer list leaves out a variety whose number_of_orders_per_customer is 0 or null (migration 0114) unless their order already has it with pallets: such a product takes no new orders from customers, but whoever ordered it keeps seeing it (migration 0115). The distributor list ignores the number: the office sees such a product for every customer and may order it for them (migration 0116). Picking = pallets_picked + leftover_pallets summed over every grower for the day; no_overbooking is not picking. A CUSTOMER sees a variety when it has picking AND it is not fully ordered (is_orderable), or when it has picking and is already in their own order (so a fully ordered product stays visible to whoever ordered it) — except a variety on the calling customer''s own blocked list (profile_blocked_products), which is never shown to them, even when it is in their order (migration 0072); and a customer user with a product category (profiles.product_category: fruit or vegetable) sees only families of that category or both, plus any variety already on their order with pallets (migration 0090). A variety whose picking is 0 is not shown to a customer even if it is in their order. A DISTRIBUTOR (backoffice) sees every variety that has picking, fully ordered or not (is_orderable is false for those), plus every line already in the target company''s order whatever its picking, and whatever the variety''s order limit (migration 0116); blocked lists do not apply to them. Prices: a customer gets them only when the day is not closed, the day''s daily_shops.can_see_prices is on AND their company''s can_see_product_prices is on (migration 0072, as in Bubble); backoffice gets them whenever the day''s daily_shops.can_see_prices is on. This is the only way a customer sees a price. sizes is the variety''s free-text size descriptor (product_varieties.sizes), meant to be shown beside variety_name. image_url is the variety''s family''s photo. max_orderable_for_customer is the target company''s own ceiling for that row (see max_orderable_for_customer()) — always populated, including on the backoffice on-behalf-of path, but only the customer''s own order screen''s UI treats it as a hard limit; the backoffice edit path lets staff override it. variety_image_url (0094) is the variety''s own picture (product_varieties.image_url), null when it has none; image_url stays the family''s photo.';
