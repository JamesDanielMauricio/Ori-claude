-- READ-ONLY CHECKS FOR THE TRADING-DAY AUDIT (migration 0121). NOT a
-- migration. Every query here only reads; run them one at a time (the
-- Supabase SQL Editor shows the last result of a run), as the database owner.
-- Where a query starts with a `params` line, put the day you are checking in
-- it first.

-- 1. Are the eight audit triggers on? (all should say "on")
select c.relname as table_name, t.tgname as trigger_name,
       case t.tgenabled when 'D' then 'off' else 'on' end as state
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
order by c.relname;

-- 2. Stock reconciliation for one day, per grower and product:
--    carried in + picked - allocated = left at the close = the next day's carry-in.
--    Any row with a "no" in the last two columns needs a look.
with params as (select date '2026-12-17' as trade_date),
day as (
  select td.id, td.created_at from public.trading_days td, params
  where td.trade_date = params.trade_date
  order by td.created_at desc limit 1
),
next_day as (
  select td.id from public.trading_days td, day
  where td.created_at > day.created_at
  order by td.created_at limit 1
)
select g.name as grower, pv.name as product,
       dpp.leftover_pallets as carried_in,
       dpp.pallets_picked as picked,
       coalesce(sum(ar.quantity_pallets), 0) as allocated,
       dpp.end_of_day_leftover_pallets as left_at_close,
       (dpp.leftover_pallets + dpp.pallets_picked - coalesce(sum(ar.quantity_pallets), 0)
          = dpp.end_of_day_leftover_pallets) as close_adds_up,
       (select ndpp.leftover_pallets
          from public.daily_picks ndp
          join public.daily_pick_products ndpp on ndpp.daily_pick_id = ndp.id
         where ndp.trading_day_id = (select id from next_day)
           and ndp.grower_company_id = dp.grower_company_id
           and ndpp.product_variety_id = dpp.product_variety_id) as next_day_carried_in,
       (select ndpp.leftover_pallets = dpp.end_of_day_leftover_pallets
          from public.daily_picks ndp
          join public.daily_pick_products ndpp on ndpp.daily_pick_id = ndp.id
         where ndp.trading_day_id = (select id from next_day)
           and ndp.grower_company_id = dp.grower_company_id
           and ndpp.product_variety_id = dpp.product_variety_id) as carry_in_matches
from day
join public.daily_picks dp on dp.trading_day_id = day.id
join public.companies g on g.id = dp.grower_company_id
join public.daily_pick_products dpp on dpp.daily_pick_id = dp.id
join public.product_varieties pv on pv.id = dpp.product_variety_id
left join public.arrangement_records ar on ar.daily_pick_product_id = dpp.id
where dpp.pallets_picked <> 0 or dpp.leftover_pallets <> 0 or ar.id is not null
group by g.name, pv.name, dp.grower_company_id, dpp.id
order by g.name, pv.name;

-- 3. The day's close: every change it made, all in one transaction.
with params as (select date '2026-12-17' as trade_date),
close_tx as (
  select c.transaction_id
  from audit.trading_day_changes c, params
  where c.table_name = 'trading_days'
    and c.after_values ->> 'trade_date' = params.trade_date::text
    and c.after_values ->> 'phase' = 'closed'
    and c.before_values ->> 'phase' is distinct from 'closed'
)
select c.id, c.occurred_at, c.table_name, c.row_id, c.operation,
       c.actor_id, p.display_name as actor, c.actor_origin,
       c.before_values, c.after_values
from audit.trading_day_changes c
join close_tx using (transaction_id)
left join public.profiles p on p.user_id = c.actor_id
order by c.id;

-- 4. Everything that happened to one day's records, from the audit alone
--    (records deleted since are included: their parent ids are in the images).
with params as (select date '2026-12-17' as trade_date),
days as (
  select distinct c.row_id
  from audit.trading_day_changes c, params
  where c.table_name = 'trading_days'
    and coalesce(c.after_values, c.before_values) ->> 'trade_date' = params.trade_date::text
),
parents as (
  select c.table_name, c.row_id
  from audit.trading_day_changes c
  where c.table_name in ('daily_shops', 'daily_arrangements', 'daily_picks', 'daily_orders')
    and (coalesce(c.after_values, c.before_values) ->> 'trading_day_id')::uuid in (select row_id from days)
),
rows_of_day as (
  select row_id from days
  union select row_id from parents
  union select c.row_id from audit.trading_day_changes c
   where (c.table_name = 'daily_pick_products'
          and (coalesce(c.after_values, c.before_values) ->> 'daily_pick_id')::uuid in (select row_id from parents where table_name = 'daily_picks'))
      or (c.table_name = 'daily_order_products'
          and (coalesce(c.after_values, c.before_values) ->> 'daily_order_id')::uuid in (select row_id from parents where table_name = 'daily_orders'))
      or (c.table_name = 'arrangement_records'
          and (coalesce(c.after_values, c.before_values) ->> 'daily_arrangement_id')::uuid in (select row_id from parents where table_name = 'daily_arrangements'))
)
select c.id, c.occurred_at, c.transaction_id, c.table_name, c.row_id, c.operation,
       p.display_name as actor, c.actor_origin, c.before_values, c.after_values
from audit.trading_day_changes c
left join public.profiles p on p.user_id = c.actor_id
where c.row_id in (select row_id from rows_of_day)
order by c.id;

-- 5. Spot check one record (paste an order line, pick line or allocation id):
--    who changed it, when, from what to what.
select c.id, c.occurred_at, c.transaction_id, c.table_name, c.operation,
       p.display_name as actor, pc.name as actor_company, c.actor_origin,
       c.before_values, c.after_values
from audit.trading_day_changes c
left join public.profiles p on p.user_id = c.actor_id
left join public.companies pc on pc.id = p.company_id
where c.row_id = '00000000-0000-0000-0000-000000000000'
order by c.id;

-- 6. Changes with no signed-in user, by how they arrived (for the handoff's
--    "unattributed actions"). direct_db = migration, SQL Editor, scheduled job
--    or importer; null origin = could not be established.
select c.actor_origin, c.table_name, c.operation, count(*) as changes,
       min(c.occurred_at) as first_at, max(c.occurred_at) as last_at
from audit.trading_day_changes c
where c.actor_id is null
group by c.actor_origin, c.table_name, c.operation
order by c.actor_origin nulls first, c.table_name, c.operation;

-- 7. Does the audit agree with what is saved now? For every audited row, its
--    last audit image against the row as it is today (allowlisted columns
--    only). Expect no rows, except where the audit was off or a write bypassed
--    triggers (copy-live-to-dev). Rows created before 0121 and never changed
--    since are not listed: the audit has nothing on them.
with last as (
  select distinct on (table_name, row_id) table_name, row_id, operation, after_values
  from audit.trading_day_changes
  order by table_name, row_id, id desc
),
current_rows as (
  select 'trading_days' as table_name, x.id, pg_catalog.to_jsonb(x) as j from public.trading_days x
  union all select 'daily_shops', x.id, pg_catalog.to_jsonb(x) from public.daily_shops x
  union all select 'daily_arrangements', x.id, pg_catalog.to_jsonb(x) from public.daily_arrangements x
  union all select 'daily_picks', x.id, pg_catalog.to_jsonb(x) from public.daily_picks x
  union all select 'daily_pick_products', x.id, pg_catalog.to_jsonb(x) from public.daily_pick_products x
  union all select 'daily_orders', x.id, pg_catalog.to_jsonb(x) from public.daily_orders x
  union all select 'daily_order_products', x.id, pg_catalog.to_jsonb(x) from public.daily_order_products x
  union all select 'arrangement_records', x.id, pg_catalog.to_jsonb(x) from public.arrangement_records x
),
compared as (
  select l.table_name, l.row_id, l.operation as last_audited, l.after_values as audited,
         cur.id is not null as still_saved,
         (select pg_catalog.jsonb_object_agg(k, cur.j -> k)
            from pg_catalog.jsonb_object_keys(coalesce(l.after_values, '{}'::jsonb)) as k) as saved_now
  from last l
  left join current_rows cur on cur.table_name = l.table_name and cur.id = l.row_id
)
select table_name, row_id, last_audited, audited, still_saved, saved_now
from compared
where (last_audited = 'DELETE' and still_saved)
   or (last_audited <> 'DELETE' and not still_saved)
   or (last_audited <> 'DELETE' and audited is distinct from saved_now);

-- 8. Size: rows and disk space.
select count(*) as rows,
       pg_catalog.pg_size_pretty(pg_catalog.pg_total_relation_size('audit.trading_day_changes')) as total_size,
       min(occurred_at) as since
from audit.trading_day_changes;
