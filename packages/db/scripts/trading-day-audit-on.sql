-- TURN THE TRADING-DAY AUDIT BACK ON (migration 0121), after
-- trading-day-audit-off.sql. NOT a migration: run it by hand, as the owner of
-- the tables (Supabase SQL Editor, which runs as postgres).
--
-- Changes made while it was off are not in the audit and cannot be added
-- afterwards: note the time it was off. Each ALTER waits at most 10 seconds
-- for a save in progress; if one times out nothing is changed — Run it again.

begin;

set local lock_timeout = '10s';

alter table public.trading_days         enable trigger trading_days_audit;
alter table public.daily_shops          enable trigger daily_shops_audit;
alter table public.daily_arrangements   enable trigger daily_arrangements_audit;
alter table public.daily_picks          enable trigger daily_picks_audit;
alter table public.daily_pick_products  enable trigger daily_pick_products_audit;
alter table public.daily_orders         enable trigger daily_orders_audit;
alter table public.daily_order_products enable trigger daily_order_products_audit;
alter table public.arrangement_records  enable trigger arrangement_records_audit;

commit;

-- Check: all eight should say "on".
select c.relname as table_name,
       t.tgname as trigger_name,
       case t.tgenabled when 'D' then 'off' else 'on' end as state
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
order by c.relname;
