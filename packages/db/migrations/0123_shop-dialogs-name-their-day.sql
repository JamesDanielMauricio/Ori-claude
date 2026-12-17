-- OPEN SHOP AND CLOSE SHOP ACT ON THE DAY THE OFFICE CONFIRMED (2026-12-17).
--
-- The same fix as 0122 (close_arrangement), for the sidebar's other two
-- confirm dialogs. open_shop(p_can_see_prices) and close_shop() took no day:
-- each locked "the trading day that is not closed" and acted on it if its
-- phase fit. So a dialog left open could act on a day that started after it
-- opened:
--   - "פתיחת חנות" opened for day A, A run elsewhere, day B started: the old
--     confirm opened B's shop — and sent every active customer B's
--     "the shop is open" WhatsApp message.
--   - "סגירת חנות" opened for day A, A's shop closed elsewhere, A closed, day B
--     started and its shop opened: the old confirm closed B's shop while
--     customers were still ordering.
--
-- 1. open_shop(p_trading_day_id uuid, p_can_see_prices boolean) and
--    close_shop(p_trading_day_id uuid): the bodies live has today (open_shop
--    from 0031, close_shop from 0011 — checked against live's catalog on
--    2026-12-17), except that each locks the day it is given, by id, and
--    checks that day's phase before writing anything (P0007, naming the
--    date). A day that does not exist is P0002. No other day is read or
--    written. The role check is now `is distinct from`, as 0076 did for the
--    other privileged functions: a caller with no role is refused by the
--    function itself, not only by row-level security.
--
-- 2. open_shop(p_can_see_prices boolean) and close_shop(): kept, but they only
--    refuse (P0010, in Hebrew), for a page still running the code from before
--    this release — as 0122 did for close_arrangement(). PostgREST picks them
--    by the arguments a call names: a call without p_trading_day_id reaches
--    these, one with it reaches the new functions.
--
-- Locks: like the functions they replace, the new ones lock the trading_days
-- row `for update` before anything else, so the lock order the order sends
-- rely on (0071; see submit_order) is unchanged.

-- 1a. open_shop(uuid, boolean)
create or replace function public.open_shop(p_trading_day_id uuid, p_can_see_prices boolean)
returns public.daily_shops
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_day public.trading_days;
  v_shop public.daily_shops;
begin
  -- SECURITY: ALLOWS only a signed-in backoffice account to open the shop.
  -- PROTECTS AGAINST every other caller, including one with no profile (a
  -- NULL role, which `is distinct from` refuses — see 0076).
  if public.current_role() is distinct from 'backoffice' then
    raise exception 'FORBIDDEN: backoffice role required' using errcode = '42501';
  end if;

  if p_trading_day_id is null or p_can_see_prices is null then
    raise exception 'INVALID_INPUT: name the trading day and whether customers see prices' using errcode = 'P0008';
  end if;

  -- The day the caller named, not "whichever day is open".
  select * into v_day from public.trading_days where id = p_trading_day_id for update;
  if not found then
    raise exception 'NOT_FOUND: trading day % does not exist', p_trading_day_id using errcode = 'P0002';
  end if;
  if v_day.phase <> 'initiated' then
    raise exception 'INVALID_STATE: cannot open shop — the trading day of % is in phase %, expected initiated', v_day.trade_date, v_day.phase
      using errcode = 'P0007';
  end if;

  -- From here on, the 0031 body as it was, acting on v_day.id only.
  begin
    insert into public.daily_shops (trading_day_id, can_see_prices, opened_by)
    values (v_day.id, p_can_see_prices, (select auth.uid()))
    returning * into v_shop;
  exception
    when unique_violation then
      raise exception 'SHOP_ALREADY_OPEN: this trading day already has a shop' using errcode = 'P0005';
  end;

  update public.trading_days set phase = 'shop_open', updated_at = now() where id = v_day.id;

  -- Bootstrap: one daily_order header per active customer.
  insert into public.daily_orders (trading_day_id, customer_company_id)
  select v_day.id, c.id
  from public.companies c
  where c.type = 'customer'
    and c.status = 'active';

  -- id 4: one shop_open outbox row per active customer, same set the
  -- daily_orders bootstrap immediately above just created a header for.
  insert into public.notification_outbox (trading_day_id, recipient_type, recipient_company_id, template_key, payload)
  select v_day.id, 'customer', c.id, 'shop_open', jsonb_build_object('tradeDate', v_day.trade_date, 'lines', '[]'::jsonb)
  from public.companies c
  where c.type = 'customer'
    and c.status = 'active';

  return v_shop;
end;
$$;

comment on function public.open_shop(uuid, boolean) is
  'Backoffice-only. Phase 2 for the ONE trading day named by p_trading_day_id (migration 0123): opens its shop, bootstraps a Daily Order header for every active customer, and enqueues one shop_open notification_outbox row per active customer (id 4). Raises 42501 for a non-backoffice caller, P0008 for a null argument, P0002 if the day does not exist, P0007 if the day is not in phase "initiated" — all before any write — and P0005 on a concurrent double-open.';

-- SECURITY: ALLOWS signed-in users and the service role to call it; the
-- function itself then refuses everyone but backoffice. PROTECTS AGAINST
-- anonymous callers reaching it at all (PUBLIC and Supabase's `anon` get
-- EXECUTE on every new function by default) — as 0059 and 0122 do.
revoke execute on function public.open_shop(uuid, boolean) from public, anon;
grant execute on function public.open_shop(uuid, boolean) to authenticated, service_role;

-- 1b. close_shop(uuid)
create or replace function public.close_shop(p_trading_day_id uuid)
returns public.lifecycle_sessions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_day public.trading_days;
  v_session public.lifecycle_sessions;
begin
  -- SECURITY: as open_shop above.
  if public.current_role() is distinct from 'backoffice' then
    raise exception 'FORBIDDEN: backoffice role required' using errcode = '42501';
  end if;

  if p_trading_day_id is null then
    raise exception 'INVALID_INPUT: name the trading day whose shop to close' using errcode = 'P0008';
  end if;

  -- The day the caller named, not "whichever day is open".
  select * into v_day from public.trading_days where id = p_trading_day_id for update;
  if not found then
    raise exception 'NOT_FOUND: trading day % does not exist', p_trading_day_id using errcode = 'P0002';
  end if;
  if v_day.phase <> 'shop_open' then
    raise exception 'INVALID_STATE: cannot close shop — the trading day of % is in phase %, expected shop_open', v_day.trade_date, v_day.phase
      using errcode = 'P0007';
  end if;

  -- From here on, the 0011 body as it was, acting on v_day.id only.
  update public.trading_days set phase = 'shop_closed', updated_at = now() where id = v_day.id;
  update public.daily_shops set status = 'closed', updated_at = now() where trading_day_id = v_day.id;

  -- Logged last, on success (R6) — see 0011's header comment.
  insert into public.lifecycle_sessions (trading_day_id, session_type, performed_by, metadata)
  values (v_day.id, 'close_shop', (select auth.uid()), '{}'::jsonb)
  returning * into v_session;

  return v_session;
end;
$$;

comment on function public.close_shop(uuid) is
  'Backoffice-only. Phase 3 for the ONE trading day named by p_trading_day_id (migration 0123): closes its shop (customers can no longer order; growers may still edit picks) and logs a close_shop session. Raises 42501 for a non-backoffice caller, P0008 for a null id, P0002 if the day does not exist, P0007 if the day is not in phase "shop_open" — all before any write.';

revoke execute on function public.close_shop(uuid) from public, anon;
grant execute on function public.close_shop(uuid) to authenticated, service_role;

-- 2. The forms without a day: refuse, write nothing.
create or replace function public.open_shop(p_can_see_prices boolean default true)
returns public.daily_shops
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Plural imperative, as the app's other "refresh" messages
  -- (apps/web/src/lib/error-message.ts).
  raise exception 'הדף הזה לא מעודכן, ולכן החנות לא נפתחה. רעננו את הדף ונסו שוב.'
    using errcode = 'P0010',
          detail = 'open_shop(p_can_see_prices) no longer opens a shop: call open_shop(p_trading_day_id, p_can_see_prices) with the day the office confirmed (migration 0123).';
end;
$$;

comment on function public.open_shop(boolean) is
  'Retired by migration 0123: always raises P0010 and writes nothing. Kept so a page still running the code from before 0123 gets a clear "refresh the page" refusal instead of opening whichever day is open. Use open_shop(p_trading_day_id uuid, p_can_see_prices boolean).';

create or replace function public.close_shop()
returns public.lifecycle_sessions
language plpgsql
security invoker
set search_path = public
as $$
begin
  raise exception 'הדף הזה לא מעודכן, ולכן החנות לא נסגרה. רעננו את הדף ונסו שוב.'
    using errcode = 'P0010',
          detail = 'close_shop() no longer closes a shop: call close_shop(p_trading_day_id) with the day the office confirmed (migration 0123).';
end;
$$;

comment on function public.close_shop() is
  'Retired by migration 0123: always raises P0010 and writes nothing. Kept so a page still running the code from before 0123 gets a clear "refresh the page" refusal instead of closing whichever day''s shop is open. Use close_shop(p_trading_day_id uuid).';
