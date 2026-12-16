-- CLOSE DAY CLOSES THE DAY THE OFFICE CONFIRMED (2026-12-17).
--
-- Until now close_arrangement() took no argument. It locked "the trading day
-- that is not closed" (at most one: trading_days_single_open_idx) and closed
-- it if its shop was closed. The sidebar's "סגירת יום עסקים" dialog sent
-- nothing that named a day either. So a dialog left open could close a day
-- nobody confirmed:
--   1. the office opens the close dialog for day A on one computer;
--   2. A is closed from another computer;
--   3. day B is started, its shop opened and closed;
--   4. the old dialog's confirm is pressed: B is closed. Its picks are
--      force-closed, its prices filled in, its WhatsApp messages and bell
--      alerts queued, and none of that can be undone.
-- Found in a code review on 2026-12-17.
--
-- 1. close_arrangement(p_trading_day_id uuid): the 0077 body, unchanged,
--    except for the day it acts on. It locks THAT day's row, by id, and checks
--    THAT day's phase before writing anything. A day already closed, or not
--    yet at shop_closed, is refused (P0007); a day that does not exist, P0002.
--    No other day is read or written. The panel sends the id of the day its
--    dialog was opened for, the way discard_business_day (0059) already does.
--
-- 2. close_arrangement(): kept, but it only refuses (P0010). A page still
--    running the code from before this release calls it with no argument;
--    PostgREST picks this overload for that call. The refusal is in Hebrew
--    because that page shows the message as it is, in its toast. Without this
--    overload the same call would fail with PostgREST's English "could not
--    find the function". It writes nothing, so a stale page can no longer
--    close any day.
--
-- Locks: the new function, like the old one, locks the trading_days row
-- `for update` before anything else, so the lock order the order sends rely
-- on (0071; see submit_order) is unchanged.

-- 1. close_arrangement(uuid)
create or replace function public.close_arrangement(p_trading_day_id uuid)
returns public.lifecycle_sessions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_day public.trading_days;
  v_session public.lifecycle_sessions;
  v_draft_picks jsonb;
begin
  -- SECURITY: ALLOWS only a signed-in backoffice account to close the day.
  -- PROTECTS AGAINST every other caller, including a signed-in account with
  -- no profile and a caller who is not signed in: both have a NULL role,
  -- which `is distinct from` refuses (an `<>` comparison with NULL is never
  -- true, so it would let them past this line — 0076 explains). This
  -- function is security invoker, so row-level security also stops them;
  -- the check fails closed on its own as well.
  if public.current_role() is distinct from 'backoffice' then
    raise exception 'FORBIDDEN: backoffice role required' using errcode = '42501';
  end if;

  if p_trading_day_id is null then
    raise exception 'INVALID_INPUT: name the trading day to close' using errcode = 'P0008';
  end if;

  -- The day the caller named, not "whichever day is open". `for update`
  -- holds the row until this transaction ends: a second close of the same
  -- day waits here, then reads phase 'closed' and is refused below.
  select * into v_day from public.trading_days where id = p_trading_day_id for update;
  if not found then
    raise exception 'NOT_FOUND: trading day % does not exist', p_trading_day_id using errcode = 'P0002';
  end if;
  -- A confirmation that arrives after this day was closed (from another
  -- device, or a second click) — refused before any write.
  if v_day.phase = 'closed' then
    raise exception 'INVALID_STATE: the trading day of % is already closed', v_day.trade_date
      using errcode = 'P0007';
  end if;
  if v_day.phase <> 'shop_closed' then
    raise exception 'INVALID_STATE: cannot close arrangement — trading day is in phase %, expected shop_closed', v_day.phase
      using errcode = 'P0007';
  end if;

  -- From here on, the 0077 body as it was, acting on v_day.id only.
  select coalesce(jsonb_agg(jsonb_build_object(
           'dailyPickId', dp.id,
           'growerCompanyId', dp.grower_company_id,
           'growerCompanyName', c.name,
           'status', dp.status
         )), '[]'::jsonb)
    into v_draft_picks
  from public.daily_picks dp
  join public.companies c on c.id = dp.grower_company_id
  where dp.trading_day_id = v_day.id
    and dp.status = 'draft';

  update public.daily_picks dp
  set status = 'closed',
      pickup_time = coalesce(dp.pickup_time, c.default_pickup_time),
      submitted_at = coalesce(dp.submitted_at, now()),
      updated_at = now()
  from public.companies c
  where dp.trading_day_id = v_day.id
    and c.id = dp.grower_company_id;

  -- R6: one direct call, same transaction — see 0015's header.
  perform public.close_out_pick_leftovers(v_day.id);

  -- R4: price population is part of this same transaction, not a
  -- separately triggered step that can desync from the status change.
  perform public.populate_arrangement_prices(v_day.id);

  update public.daily_arrangements
  set status = 'closed', closed_at = now()
  where trading_day_id = v_day.id;

  update public.product_varieties set highlight_price_fluctuations = false
  where highlight_price_fluctuations = true;

  update public.trading_days set phase = 'closed', updated_at = now() where id = v_day.id;

  -- R4's external-system carve-out: this writes a durable outbox row,
  -- never an outbound HTTP call, so it's safe inside this transaction —
  -- see build_notification_outbox's own comment.
  perform public.build_notification_outbox(v_day.id);

  -- The bell alerts (0024; lost in 0043, restored in 0077) — plain inserts,
  -- no network call, so they belong in this transaction too: a close that
  -- fails at any step leaves no alert behind, and one that succeeds leaves
  -- exactly one per person.
  perform public.build_arrangement_alerts(v_day.id);

  insert into public.lifecycle_sessions (trading_day_id, session_type, performed_by, metadata)
  values (v_day.id, 'end_the_day', (select auth.uid()), jsonb_build_object('draftPicksForceClosed', v_draft_picks))
  returning * into v_session;

  return v_session;
end;
$$;

comment on function public.close_arrangement(uuid) is
  'Backoffice-only. Phase 4 (terminal) for the ONE trading day named by p_trading_day_id (migration 0122), in one transaction: mass-closes every Daily Pick of that day (backfilling pickup_time and submitted_at for any pick that never went through submit_pick — see migrations 0043/0044), computes end-of-day leftovers, populates arrangement prices (a record whose product has no price or price range is closed with its price left empty — migration 0065), closes the arrangement, clears price-fluctuation highlights, closes the trading day, writes the notification outbox, writes the bell alerts (build_arrangement_alerts — restored in 0077), and logs an end_the_day session. A failure at any step rolls back every step before it. Raises 42501 for a non-backoffice caller, P0008 for a null id, P0002 if the day does not exist, P0007 if the day is already closed or not in phase "shop_closed" — all before any write.';

-- SECURITY: ALLOWS signed-in users (`authenticated`) and the service role to
-- call it — the function itself then refuses everyone but backoffice.
-- PROTECTS AGAINST anonymous callers reaching it at all: Postgres grants
-- EXECUTE on every new function to PUBLIC, and Supabase's default privileges
-- add `anon`, so both are revoked here (as 0059 does for discard_business_day).
revoke execute on function public.close_arrangement(uuid) from public, anon;
grant execute on function public.close_arrangement(uuid) to authenticated, service_role;

-- 2. close_arrangement(): refuses, writes nothing.
create or replace function public.close_arrangement()
returns public.lifecycle_sessions
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Plural imperative, as the app's other "refresh" messages
  -- (apps/web/src/lib/error-message.ts).
  raise exception 'הדף הזה לא מעודכן, ולכן שום יום לא נסגר. רעננו את הדף ונסו שוב.'
    using errcode = 'P0010',
          detail = 'close_arrangement() no longer closes a day: call close_arrangement(p_trading_day_id) with the day the office confirmed (migration 0122).';
end;
$$;

comment on function public.close_arrangement() is
  'Retired by migration 0122: always raises P0010 and writes nothing. Kept so a page still running the code from before 0122 gets a clear "refresh the page" refusal instead of closing whichever day is open. Use close_arrangement(p_trading_day_id uuid).';
