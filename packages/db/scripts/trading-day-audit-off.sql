-- TURN THE TRADING-DAY AUDIT OFF (migration 0121). NOT a migration: run it by
-- hand, on staging or live, only when the audit is in the way — for example
-- an audit error is stopping a save, a day open or a day close.
--
-- What it does: disables exactly the eight triggers 0121 created, by name.
-- What it keeps: every audit row already written (audit.trading_day_changes
-- is not touched), the trigger function, the roles, and every other trigger
-- on these tables (the live updates, the checks of 0085, 0089 and 0109).
-- Business data is not touched. From the moment it commits, saves behave as
-- they did before 0121, and nothing more is audited until
-- trading-day-audit-on.sql is run.
--
-- Who runs it: the owner of the tables. In Supabase that is the SQL Editor
-- (project → SQL Editor → New query), which runs as postgres. Paste the whole
-- file and Run. Each ALTER waits at most 10 seconds for a save in progress to
-- finish; if one times out, nothing is changed (the transaction rolls back) —
-- just Run it again.
--
-- Afterwards: tell Claude, because live's triggers then differ from what the
-- migrations say. The next migration that touches the audit must expect them
-- either on or off.

begin;

set local lock_timeout = '10s';

alter table public.trading_days         disable trigger trading_days_audit;
alter table public.daily_shops          disable trigger daily_shops_audit;
alter table public.daily_arrangements   disable trigger daily_arrangements_audit;
alter table public.daily_picks          disable trigger daily_picks_audit;
alter table public.daily_pick_products  disable trigger daily_pick_products_audit;
alter table public.daily_orders         disable trigger daily_orders_audit;
alter table public.daily_order_products disable trigger daily_order_products_audit;
alter table public.arrangement_records  disable trigger arrangement_records_audit;

commit;

-- Check: all eight should say "off".
select c.relname as table_name,
       t.tgname as trigger_name,
       case t.tgenabled when 'D' then 'off' else 'on' end as state
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
order by c.relname;
