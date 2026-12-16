-- AUDIT TRAIL FOR THE TRADING DAY (2026-12-17). The office needs to answer,
-- after the fact: who changed a stock quantity, a customer's order or an
-- allocation; what it was before and after; and which changes happened
-- together (for example everything the day's close wrote).
--
-- One private table, audit.trading_day_changes, and one shared trigger
-- function, audit.record_trading_day_change(), attached AFTER INSERT OR UPDATE
-- OR DELETE FOR EACH ROW to the eight tables of a trading day. Each row of the
-- table is one change to one row of those tables:
--   - table_name, row_id, operation (INSERT / UPDATE / DELETE);
--   - occurred_at (the moment of the change) and transaction_id (the same for
--     every change one save, one RPC or one day close made);
--   - actor_id: who was signed in (the same value auth.uid() gives), or empty
--     when nobody was; actor_origin: how the change arrived, only when the
--     database itself can tell (see the function);
--   - before_values / after_values: only the columns on that table's allowlist
--     (below). An INSERT has only the after image, a DELETE only the before
--     image, an UPDATE both. An UPDATE that changed none of the allowlisted
--     columns (a comment, a price, a timestamp, the ✓ on סידור לפי לקוח) is not
--     recorded at all.
--
-- What already existed, and stays as it is: lifecycle_sessions (0009) records
-- who closed the shop and who ended the day; order_submission_logs (0017)
-- keeps a snapshot of each order sent. Neither says what changed in stock or
-- in allocations, or who changed a line after it was sent. The pattern of the
-- trigger function is 0060's broadcast_table_changed (security definer, empty
-- search_path, pg_current_xact_id() as the transaction's id) and 0089's
-- (EXECUTE revoked from the API roles; a trigger runs regardless).
--
-- THE ALLOWLISTS. Each trigger names its columns as its arguments, so the list
-- for a table is in its CREATE TRIGGER below and nowhere else. Parent ids are
-- in the list, so a deleted row still says which day, pick, order or customer
-- it belonged to, without the trigger ever looking up another table: in a
-- cascading delete the parent may already be gone when the child's trigger
-- runs. Left out on purpose: free text (comments), prices and price types,
-- the ✓ (checked), who-did-it columns the row carries itself (initiated_by,
-- opened_by: actor_id records that), and timestamps.
--   trading_days          trade_date, phase
--   daily_shops           trading_day_id, status
--   daily_arrangements    trading_day_id, status
--   daily_picks           trading_day_id, grower_company_id, status
--   daily_pick_products   daily_pick_id, product_variety_id, pallets_picked,
--                         leftover_pallets (carried in),
--                         end_of_day_leftover_pallets (left at the day's close)
--   daily_orders          trading_day_id, customer_company_id, status
--   daily_order_products  daily_order_id, product_variety_id, pallets_ordered
--   arrangement_records   daily_arrangement_id, daily_pick_product_id,
--                         daily_order_product_id, customer_company_id,
--                         quantity_pallets
-- Every name is checked against the database this runs on (section 6): a
-- column that does not exist stops the migration before anything is kept.
--
-- SAME TRANSACTION. The audit row is written inside the transaction that made
-- the change: if that transaction rolls back, so does its audit row, and a
-- change can never commit without one. AFTER timing means the row records the
-- values actually stored, after every BEFORE trigger (0085's tenths, 0109's
-- range check) has had its say. Nothing in the function catches errors: if the
-- audit cannot be written, the business write fails with the reason, which is
-- what staging is there to catch. If that ever happens on live, the operator
-- turns the eight triggers off with packages/db/scripts/trading-day-audit-off.sql
-- (history is kept), and business writes go on as before this migration.
--
-- Not seen by the audit, by design of Postgres: TRUNCATE, and writes made with
-- session_replication_role = replica. Only copy-live-to-dev.ts does either (on
-- dev, to empty it and copy live's rows exactly); no app path does. That copy
-- leaves the audit schema alone, so dev's audit history survives it.
--
-- Rollout: no app change, no deploy order. Adding a trigger briefly locks
-- each table against writes while the migration commits (milliseconds), so
-- merge when nobody is saving, as usual. Indexes: the primary key, row_id
-- (one record's history) and transaction_id (everything one save changed).
-- No screen reads this table in this release.

-- ---------------------------------------------------------------------------
-- 1. Two roles that cannot sign in
-- ---------------------------------------------------------------------------
--
-- ori_audit_writer owns the trigger function, so the function runs with its
-- rights and no others: it may add rows to the audit table and nothing else.
-- It reads no table at all — the row being changed reaches the function as
-- OLD/NEW. ori_audit_reader may read the audit table; it is granted to no one
-- here. To let an operator's own login read the audit without the database
-- owner's rights: grant ori_audit_reader to <that login>; the owner (postgres,
-- the Supabase SQL Editor) can read it already.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ori_audit_writer') then
    create role ori_audit_writer nologin noinherit;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'ori_audit_reader') then
    create role ori_audit_reader nologin noinherit;
  end if;
end;
$$;

comment on role ori_audit_writer is
  'Owns audit.record_trading_day_change() (migration 0121); may only insert into audit.trading_day_changes. Cannot sign in.';
comment on role ori_audit_reader is
  'May read audit.trading_day_changes (migration 0121). Granted to no one by default. Cannot sign in.';

-- ---------------------------------------------------------------------------
-- 2. The private schema
-- ---------------------------------------------------------------------------
--
-- SECURITY: ALLOWS the two roles above to reach the schema, and the owner.
-- PROTECTS AGAINST the audit being read or written through the API: the API
-- serves only the schemas in supabase/config.toml's api.schemas (public,
-- graphql_public), and on top of that anon, authenticated and service_role
-- get no right at all here, so even a later change to that list would show
-- them nothing.
create schema if not exists audit;

revoke all on schema audit from public, anon, authenticated, service_role;
grant usage on schema audit to ori_audit_writer, ori_audit_reader;

comment on schema audit is
  'Private: the trading-day audit trail (migration 0121). Not served by the API.';

-- ---------------------------------------------------------------------------
-- 3. The table
-- ---------------------------------------------------------------------------
--
-- No foreign keys, on purpose: the rows it describes get deleted (a discarded
-- day, a removed allocation) and the people in actor_id get deleted (0073),
-- and the history has to outlive both.
create table if not exists audit.trading_day_changes (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default pg_catalog.clock_timestamp(),
  transaction_id bigint not null,
  table_name text not null check (table_name in (
    'trading_days', 'daily_shops', 'daily_arrangements', 'daily_picks',
    'daily_pick_products', 'daily_orders', 'daily_order_products', 'arrangement_records'
  )),
  row_id uuid not null,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id uuid,
  actor_origin text check (actor_origin in ('api_user', 'api_service_role', 'api_anon', 'direct_db')),
  before_values jsonb,
  after_values jsonb,
  constraint trading_day_changes_images_match_operation check (
    (operation = 'INSERT' and before_values is null and after_values is not null)
    or (operation = 'UPDATE' and before_values is not null and after_values is not null)
    or (operation = 'DELETE' and before_values is not null and after_values is null)
  )
);

create index if not exists trading_day_changes_row_id_idx
  on audit.trading_day_changes (row_id);
create index if not exists trading_day_changes_transaction_id_idx
  on audit.trading_day_changes (transaction_id);

comment on table audit.trading_day_changes is
  'Trading-day audit trail (migration 0121): one row per change to a row of trading_days, daily_shops, daily_arrangements, daily_picks, daily_pick_products, daily_orders, daily_order_products or arrangement_records — allowlisted columns only, written in the same transaction as the change. Append-only.';
comment on column audit.trading_day_changes.occurred_at is
  'When the change was made (clock time, so changes inside one transaction keep their order).';
comment on column audit.trading_day_changes.transaction_id is
  'pg_current_xact_id() of the transaction that made the change: equal for every change one save, RPC or day close made.';
comment on column audit.trading_day_changes.row_id is
  'The id of the changed row in table_name.';
comment on column audit.trading_day_changes.actor_id is
  'The signed-in user who made the change (auth.uid()), or null when the request had none. Never the customer or grower the row belongs to — those are in the images.';
comment on column audit.trading_day_changes.actor_origin is
  'How the change arrived, only when the database can tell: api_user (signed-in user through the API), api_service_role (service-role key), api_anon (API, not signed in), direct_db (a direct database session with no API request: migrations, SQL Editor, scheduled jobs, the Bubble importer). Null otherwise.';
comment on column audit.trading_day_changes.before_values is
  'The allowlisted columns before the change (UPDATE, DELETE); null for an INSERT.';
comment on column audit.trading_day_changes.after_values is
  'The allowlisted columns after the change (INSERT, UPDATE); null for a DELETE.';

-- SECURITY: ALLOWS the trigger function (as ori_audit_writer) to add rows, and
-- ori_audit_reader to read them. PROTECTS AGAINST anyone else reading, adding,
-- changing or deleting audit rows: no API role has any right on the table,
-- and row-level security is on as well, so a right granted by mistake later
-- would still show and accept nothing. Nobody but the owner may change or
-- delete a row; the writer may only add.
revoke all on table audit.trading_day_changes from public, anon, authenticated, service_role;
grant insert on table audit.trading_day_changes to ori_audit_writer;
grant select on table audit.trading_day_changes to ori_audit_reader;

alter table audit.trading_day_changes enable row level security;

drop policy if exists trading_day_changes_insert_by_trigger on audit.trading_day_changes;
create policy trading_day_changes_insert_by_trigger on audit.trading_day_changes
  for insert
  to ori_audit_writer
  with check (true);

drop policy if exists trading_day_changes_read_by_operators on audit.trading_day_changes;
create policy trading_day_changes_read_by_operators on audit.trading_day_changes
  for select
  to ori_audit_reader
  using (true);

-- ---------------------------------------------------------------------------
-- 4. The trigger function
-- ---------------------------------------------------------------------------
--
-- SECURITY: ALLOWS the database itself to add one audit row per change to an
-- audited table. PROTECTS AGAINST that being a way to write audit rows at
-- will: a function returning `trigger` can only be run BY a trigger, and its
-- EXECUTE right is revoked from the API roles too (section 7). Security
-- definer so the insert works whoever is writing (no API role may insert
-- here); owned by ori_audit_writer (section 7), so it runs with nothing beyond
-- that one insert. `set search_path = ''` with every name schema-qualified
-- stops a look-alike object planted in another schema from being picked up.
--
-- WHO. actor_id is read from the same two request settings auth.uid() reads
-- (Supabase's definition: request.jwt.claim.sub, else the sub in
-- request.jwt.claims). PostgREST sets them, transaction-local, from a JWT it
-- has verified; a client cannot set them. Reading them here rather than
-- calling auth.uid() gives the same value without giving the function's owner
-- rights in Supabase's auth schema. The office saving for a customer or a
-- grower is recorded as the office user; the customer or grower affected is
-- in the row's own ids, never in actor_id.
--
-- HOW (actor_origin), labelled only from what the database knows for certain:
-- session_user is the login the connection authenticated as, which no request
-- can change. PostgREST always logs in as `authenticator` and then takes the
-- request's role from the JWT, so: authenticator + role authenticated =
-- api_user, + service_role = api_service_role, + anon = api_anon. A session
-- that logged in as anything else and carries no request settings at all is a
-- direct database session (migration job, SQL Editor, pg_cron, the Bubble
-- importer): direct_db, with no actor. Anything else (for example a direct
-- session that set request settings itself, as some tests do) gets no label.
--
-- The migration role may act as ori_audit_writer until the end of this file
-- (section 7 takes it back): it needs that to hand the function over, and, on
-- a second run of this file, to replace the function the writer then owns.
-- The migration role is named through format(), never as CURRENT_USER: on the
-- Supabase stack, `grant <role> to current_user` dropped the connection (CI,
-- 2026-12-17), and spelling the name out avoids that.
do $$
begin
  execute pg_catalog.format('grant ori_audit_writer to %I', current_user);
end;
$$;

create or replace function audit.record_trading_day_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_before jsonb;
  v_after jsonb;
  v_column text;
  v_claims jsonb;
  v_sub text;
  v_role text;
  v_origin text;
begin
  if tg_when <> 'AFTER' or tg_level <> 'ROW' or tg_nargs = 0 then
    raise exception 'AUDIT_MISCONFIGURED: trigger % on % must be AFTER ... FOR EACH ROW with its column allowlist as arguments',
      tg_name, tg_table_name
      using errcode = '39P01';
  end if;

  if tg_op <> 'INSERT' then
    v_old := pg_catalog.to_jsonb(old);
    v_before := '{}'::jsonb;
  end if;
  if tg_op <> 'DELETE' then
    v_new := pg_catalog.to_jsonb(new);
    v_after := '{}'::jsonb;
  end if;

  foreach v_column in array tg_argv loop
    -- A listed column that is missing from the row (renamed or dropped by a
    -- later migration) stops the write rather than auditing it silently
    -- without that column.
    if not coalesce(v_new, v_old) ? v_column then
      raise exception 'AUDIT_ALLOWLIST: column %.% does not exist (trigger %)', tg_table_name, v_column, tg_name
        using errcode = '42703';
    end if;
    if v_old is not null then
      v_before := v_before || pg_catalog.jsonb_build_object(v_column, v_old -> v_column);
    end if;
    if v_new is not null then
      v_after := v_after || pg_catalog.jsonb_build_object(v_column, v_new -> v_column);
    end if;
  end loop;

  -- Nothing on the allowlist changed: a comment, a price, a timestamp.
  if tg_op = 'UPDATE' and v_before = v_after then
    return null;
  end if;

  v_claims := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
  v_sub := coalesce(nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), ''), v_claims ->> 'sub');
  v_role := coalesce(nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''), v_claims ->> 'role');

  if session_user = 'authenticator' then
    v_origin := case v_role
      when 'authenticated' then 'api_user'
      when 'service_role' then 'api_service_role'
      when 'anon' then 'api_anon'
    end;
  elsif v_sub is null and v_role is null then
    v_origin := 'direct_db';
  end if;

  insert into audit.trading_day_changes (
    occurred_at, transaction_id, table_name, row_id, operation,
    actor_id, actor_origin, before_values, after_values
  ) values (
    pg_catalog.clock_timestamp(),
    pg_catalog.pg_current_xact_id()::text::bigint,
    tg_table_name,
    (coalesce(v_new, v_old) ->> 'id')::uuid,
    tg_op,
    v_sub::uuid,
    v_origin,
    v_before,
    v_after
  );

  return null;
end;
$$;

comment on function audit.record_trading_day_change() is
  'AFTER ... FOR EACH ROW trigger (migration 0121) on the eight trading-day tables. Its arguments are the table''s column allowlist. Adds one row to audit.trading_day_changes per change, in the same transaction; skips an UPDATE that changed no allowlisted column. Turn off with packages/db/scripts/trading-day-audit-off.sql.';

-- ---------------------------------------------------------------------------
-- 5. The eight triggers, each with its allowlist
-- ---------------------------------------------------------------------------
drop trigger if exists trading_days_audit on public.trading_days;
create trigger trading_days_audit
  after insert or update or delete on public.trading_days
  for each row execute function audit.record_trading_day_change(
    'trade_date', 'phase'
  );

drop trigger if exists daily_shops_audit on public.daily_shops;
create trigger daily_shops_audit
  after insert or update or delete on public.daily_shops
  for each row execute function audit.record_trading_day_change(
    'trading_day_id', 'status'
  );

drop trigger if exists daily_arrangements_audit on public.daily_arrangements;
create trigger daily_arrangements_audit
  after insert or update or delete on public.daily_arrangements
  for each row execute function audit.record_trading_day_change(
    'trading_day_id', 'status'
  );

drop trigger if exists daily_picks_audit on public.daily_picks;
create trigger daily_picks_audit
  after insert or update or delete on public.daily_picks
  for each row execute function audit.record_trading_day_change(
    'trading_day_id', 'grower_company_id', 'status'
  );

drop trigger if exists daily_pick_products_audit on public.daily_pick_products;
create trigger daily_pick_products_audit
  after insert or update or delete on public.daily_pick_products
  for each row execute function audit.record_trading_day_change(
    'daily_pick_id', 'product_variety_id', 'pallets_picked', 'leftover_pallets', 'end_of_day_leftover_pallets'
  );

drop trigger if exists daily_orders_audit on public.daily_orders;
create trigger daily_orders_audit
  after insert or update or delete on public.daily_orders
  for each row execute function audit.record_trading_day_change(
    'trading_day_id', 'customer_company_id', 'status'
  );

drop trigger if exists daily_order_products_audit on public.daily_order_products;
create trigger daily_order_products_audit
  after insert or update or delete on public.daily_order_products
  for each row execute function audit.record_trading_day_change(
    'daily_order_id', 'product_variety_id', 'pallets_ordered'
  );

drop trigger if exists arrangement_records_audit on public.arrangement_records;
create trigger arrangement_records_audit
  after insert or update or delete on public.arrangement_records
  for each row execute function audit.record_trading_day_change(
    'daily_arrangement_id', 'daily_pick_product_id', 'daily_order_product_id', 'customer_company_id', 'quantity_pallets'
  );

-- ---------------------------------------------------------------------------
-- 6. Check every name against this database
-- ---------------------------------------------------------------------------
--
-- Reads the triggers just created back out of the catalog and checks each
-- argument against the table's real columns, plus a uuid `id` (row_id). Any
-- miss stops the migration, and Drizzle rolls back the whole file.
do $$
declare
  v_trigger_count integer;
  v_problems text;
begin
  select pg_catalog.count(*) into v_trigger_count
  from pg_catalog.pg_trigger t
  where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
    and not t.tgisinternal;
  if v_trigger_count <> 8 then
    raise exception 'AUDIT_CHECK: expected 8 audit triggers, found %', v_trigger_count;
  end if;

  with trigger_columns as (
    select c.oid as table_oid, c.relname as table_name, t.tgname, arg.column_name
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    cross join lateral pg_catalog.unnest(
      pg_catalog.string_to_array(pg_catalog.encode(t.tgargs, 'escape'), '\000')
    ) as arg(column_name)
    where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
      and not t.tgisinternal
      and n.nspname = 'public'
      and arg.column_name <> ''
    union all
    -- row_id comes from each table's id column.
    select c.oid, c.relname, t.tgname, 'id'
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
    where t.tgfoid = 'audit.record_trading_day_change()'::pg_catalog.regprocedure
      and not t.tgisinternal
  )
  select pg_catalog.string_agg(tc.table_name || '.' || tc.column_name, ', ' order by tc.table_name, tc.column_name)
  into v_problems
  from trigger_columns tc
  where not exists (
    select 1
    from pg_catalog.pg_attribute a
    where a.attrelid = tc.table_oid
      and a.attname = tc.column_name
      and a.attnum > 0
      and not a.attisdropped
      and (tc.column_name <> 'id' or a.atttypid = 'uuid'::pg_catalog.regtype)
  );
  if v_problems is not null then
    raise exception 'AUDIT_CHECK: allowlisted columns missing (or id not uuid): %', v_problems;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Hand the function to ori_audit_writer; nobody may call it
-- ---------------------------------------------------------------------------
--
-- Changing a function's owner needs two things from whoever runs this: being
-- able to act as the new owner (since Postgres 16, a role's creator is not
-- automatically allowed to; granted in section 4), and the new owner holding
-- CREATE on the schema. Both are taken back straight after, so the writer is
-- left with USAGE on the schema and INSERT on the table only, and the
-- migration role with no membership in it.
-- EXECUTE goes to the migration role alone (the owner of the eight tables),
-- which needs it to create audit triggers in a later migration; the triggers
-- above keep firing for everyone, as 0089's do. It is granted after the owner
-- change, because the change hands the old owner's own EXECUTE to the new
-- owner.
revoke execute on function audit.record_trading_day_change() from public, anon, authenticated, service_role;

grant create on schema audit to ori_audit_writer;
alter function audit.record_trading_day_change() owner to ori_audit_writer;
do $$
begin
  execute pg_catalog.format('grant execute on function audit.record_trading_day_change() to %I', current_user);
end;
$$;
revoke create on schema audit from ori_audit_writer;
do $$
begin
  execute pg_catalog.format('revoke ori_audit_writer from %I', current_user);
end;
$$;
