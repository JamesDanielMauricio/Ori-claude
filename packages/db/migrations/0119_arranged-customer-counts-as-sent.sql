-- A customer the office arranges to counts as having sent their order.
--
-- Client via James, 2026-12-16: on the arrangement board the distributor can
-- add a customer who never ordered (the + on their card) and arrange pallets
-- to them. "if they were added then the distributor made an arrangement,
-- their status should be updated to sent/submitted as if they ordered." And
-- when the arrangement is taken back to 0, the customer goes back to "open"
-- (James, same day: "yes").
--
-- So, from this migration:
--   - arrange_to_customer: when the customer's order for the day is still
--     'open', it becomes 'submitted', with submitted_at = now (the moment of
--     arranging). An order already 'submitted' is left exactly as it is.
--     Every way of arranging goes through this function: the board's ✓, the
--     products grid's save (save_arrangement_changes, 0103) and הצע סידור
--     (save_arrangement_proposal, 0085).
--   - delete_arrangement_record: when the last arrangement record on the
--     customer's order is removed AND the customer never sent the order
--     themselves (no order_submission_logs row — submit_order writes one on
--     every send, by the customer or by the office on their behalf), the
--     order goes back to 'open' and submitted_at back to null. A customer who
--     really sent their order always stays 'submitted'. The products grid's
--     "0" goes through this function too (0103).
--
-- What 'submitted' changes for such a customer (told to James before he
-- confirmed): at the end of the day they get the closing WhatsApp and bell
-- alert with what they received (build_notification_outbox and
-- build_arrangement_alerts skip 'open' orders), the order reminder is refused
-- (send_order_reminder), and the screens count them as sent. No
-- order_submission_logs row is written: the customer did not send anything,
-- and that table is what the board's "was X" arrows and the customer's own
-- history read as their sends.
--
-- Bodies otherwise unchanged from 0100 (arrange_to_customer) and 0021
-- (delete_arrangement_record). Both stay SECURITY INVOKER: the status update
-- runs as the calling office user, which the existing policy
-- daily_orders_write_backoffice (0066) already allows — no new rights.
-- `create or replace` with the same signatures keeps their grants.
--
-- Rollout: run on dev by hand first; on live it runs on merge. Safe to run
-- again. Orders arranged to before this runs are not touched.

create or replace function public.arrange_to_customer(
  p_daily_pick_product_id uuid,
  p_customer_company_id uuid,
  p_quantity_pallets numeric,
  p_price numeric default null,
  p_price_type text default null
)
returns public.arrangement_records
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_variety_id uuid;
  v_trading_day_id uuid;
  v_arrangement public.daily_arrangements;
  v_order public.daily_orders;
  v_order_line_id uuid;
  -- Read as separate scalars rather than into a row variable. A SELECT INTO
  -- that matches nothing leaves a row variable in a state whose field access
  -- is not worth relying on; a scalar is simply NULL, which is exactly the
  -- "there is no record yet" test the branch below makes.
  v_existing_id uuid;
  v_existing_price numeric;
  v_existing_price_type public.price_type;
  v_record public.arrangement_records;
begin
  -- SECURITY: ALLOWS only the office (backoffice role) to arrange. PROTECTS
  -- AGAINST a grower or customer writing arrangements, or (from 0119)
  -- marking someone's order as sent, by calling this function directly.
  if public.current_role() <> 'backoffice' then
    raise exception 'FORBIDDEN: backoffice role required' using errcode = '42501';
  end if;

  select dpp.product_variety_id, dp.trading_day_id
    into v_variety_id, v_trading_day_id
  from public.daily_pick_products dpp
  join public.daily_picks dp on dp.id = dpp.daily_pick_id
  where dpp.id = p_daily_pick_product_id;
  if not found then
    raise exception 'NOT_FOUND: pick line % does not exist', p_daily_pick_product_id using errcode = 'P0002';
  end if;

  -- Locked before anything is written, so a close_arrangement running
  -- concurrently either finishes first (and this raises INVALID_STATE) or
  -- waits for this to commit. Without the lock a record could be inserted
  -- into an arrangement that is being closed and would miss pricing.
  select * into v_arrangement
  from public.daily_arrangements
  where trading_day_id = v_trading_day_id
  for update;
  if not found then
    raise exception 'NOT_FOUND: no arrangement exists for trading day %', v_trading_day_id using errcode = 'P0002';
  end if;
  if v_arrangement.status <> 'open' then
    raise exception 'INVALID_STATE: the arrangement is closed' using errcode = 'P0007';
  end if;

  -- The order HEADER must already exist — open_shop bootstraps one per
  -- active customer. Not creating one here is deliberate: a missing header
  -- means this customer wasn't trading today, and inventing one would
  -- quietly enrol them in the day.
  select * into v_order
  from public.daily_orders
  where trading_day_id = v_trading_day_id
    and customer_company_id = p_customer_company_id
  for update;
  if not found then
    raise exception 'NOT_FOUND: no daily order exists for company % on trading day %', p_customer_company_id, v_trading_day_id using errcode = 'P0002';
  end if;

  -- Find-or-create on the natural key, the same upsert shape as
  -- submit_order and bootstrap_grower_pick (R3). `do nothing` rather than
  -- `do update`: if the customer really did order this variety, their
  -- quantity is theirs and this function has no business touching it.
  insert into public.daily_order_products (daily_order_id, product_variety_id, pallets_ordered)
  values (v_order.id, v_variety_id, 0)
  on conflict (daily_order_id, product_variety_id) do nothing;

  select id into v_order_line_id
  from public.daily_order_products
  where daily_order_id = v_order.id
    and product_variety_id = v_variety_id
  for update;

  select id, price, price_type
    into v_existing_id, v_existing_price, v_existing_price_type
  from public.arrangement_records
  where daily_pick_product_id = p_daily_pick_product_id
    and daily_order_product_id = v_order_line_id
  for update;

  -- NULL on the way in when there is no record yet, which is what
  -- check_arrangement_allocation's p_excluding_record_id expects.
  perform public.check_arrangement_allocation(
    p_daily_pick_product_id, v_order_line_id, p_quantity_pallets, v_existing_id
  );

  if v_existing_id is not null then
    update public.arrangement_records
    set quantity_pallets = p_quantity_pallets,
        -- COALESCE, where update_arrangement_record assigns unconditionally.
        -- That function is the records table's full-row editor and clearing
        -- a price there is a real intent; this one is a quantity button, and
        -- omitting the price must not be a way to silently wipe the figure
        -- close_arrangement will notify the customer about.
        price = coalesce(p_price, v_existing_price),
        price_type = coalesce(nullif(btrim(p_price_type), '')::public.price_type, v_existing_price_type),
        updated_at = now()
    where id = v_existing_id
    returning * into v_record;
  else
    insert into public.arrangement_records (
      daily_arrangement_id,
      daily_pick_product_id,
      daily_order_product_id,
      customer_company_id,
      quantity_pallets,
      price,
      price_type
    )
    values (
      v_arrangement.id,
      p_daily_pick_product_id,
      v_order_line_id,
      p_customer_company_id,
      p_quantity_pallets,
      p_price,
      nullif(btrim(p_price_type), '')::public.price_type
    )
    returning * into v_record;
  end if;

  -- 0119: arranged to, so counted as sent — "as if they ordered". Only an
  -- order still 'open' changes (the header is locked above); one the
  -- customer sent keeps its own submitted_at.
  if v_order.status = 'open' then
    update public.daily_orders
    set status = 'submitted',
        submitted_at = now(),
        updated_at = now()
    where id = v_order.id;
  end if;

  return v_record;
end;
$$;

comment on function public.arrange_to_customer(uuid, uuid, numeric, numeric, text) is
  'Backoffice-only. Sets this customer''s allocation off one grower pick line to p_quantity_pallets, creating the arrangement record if it does not exist and updating it if it does. Creates the customer''s daily_order_products line at pallets_ordered = 0 when they never ordered the variety — the arrangement board''s "push surplus to a customer who did not order" action. Marks the customer''s order submitted (submitted_at = now) when it was still open — arranged to counts as sent (0119); an already submitted order is left alone. Price and price_type are COALESCEd onto the existing record rather than assigned, so a quantity-only press cannot blank a price. Raises P0002 if the pick line, the day''s arrangement or the customer''s order header is missing, P0007 if the arrangement is closed, P0008 for a non-positive quantity, and P0009 if the quantity would exceed the pick line''s pallets_picked.';

create or replace function public.delete_arrangement_record(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_existing public.arrangement_records;
  v_arrangement public.daily_arrangements;
  v_order_id uuid;
begin
  -- SECURITY: ALLOWS only the office (backoffice role) to remove an
  -- arrangement. PROTECTS AGAINST anyone else deleting arrangements, or
  -- (from 0119) reopening someone's order, by calling this directly.
  if public.current_role() <> 'backoffice' then
    raise exception 'FORBIDDEN: backoffice role required' using errcode = '42501';
  end if;

  select * into v_existing from public.arrangement_records where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND: arrangement record % does not exist', p_id using errcode = 'P0002';
  end if;

  select * into v_arrangement from public.daily_arrangements where id = v_existing.daily_arrangement_id for update;
  if v_arrangement.status <> 'open' then
    raise exception 'INVALID_STATE: the arrangement is closed' using errcode = 'P0007';
  end if;

  -- 0119: the order this record belongs to, locked, so an arrange_to_customer
  -- for the same customer (which locks the same header) can't run between
  -- the delete and the check below and be undone by it.
  select dop.daily_order_id into v_order_id
  from public.daily_order_products dop
  where dop.id = v_existing.daily_order_product_id;
  perform 1 from public.daily_orders where id = v_order_id for update;

  delete from public.arrangement_records where id = p_id;

  -- 0119: back to 'open' when nothing is arranged to the order any more and
  -- the customer never sent it (no submission on record) — it was 'submitted'
  -- only because it had been arranged to. An order the customer sent stays
  -- 'submitted', whatever happens to its arrangements.
  update public.daily_orders o
  set status = 'open',
      submitted_at = null,
      updated_at = now()
  where o.id = v_order_id
    and o.status = 'submitted'
    and not exists (
      select 1
      from public.arrangement_records ar
      join public.daily_order_products dop on dop.id = ar.daily_order_product_id
      where dop.daily_order_id = o.id
    )
    and not exists (
      select 1 from public.order_submission_logs l where l.daily_order_id = o.id
    );
end;
$$;

comment on function public.delete_arrangement_record(uuid) is
  'Backoffice-only. Removes an arrangement record, freeing up its pick/order lines'' allocation. When that leaves nothing arranged to the customer''s order and the customer never sent it (no order_submission_logs row), the order goes back to open with no submitted_at — it was submitted only because it had been arranged to (0119). Raises P0007 if the arrangement is already closed.';
