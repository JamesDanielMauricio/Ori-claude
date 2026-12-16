-- "סידור לפי לקוח": a comment for each customer, and a check on each item.
--
-- Client via James, 2026-12-16: "for each customer, to be able to add a
-- comment. And, for each item, besides the number of arranged pallets, also
-- have a check icon next to it that would mark it in green background if
-- checked. Please make it inline, no need to change to edit mode."
-- James chose (same day): the comment belongs to one trading day, and only the
-- office sees it — it is never sent to the customer.
--
-- 1. arrangement_records.checked — the item's check, false until the office
--    ticks it. Written as a plain update of the record by the office, which
--    the existing policy arrangement_records_write_backoffice (0010, 0066)
--    already allows: no new rights. It is allowed on any day, closed or not —
--    the screen is read after the day closes too. The record's other guards
--    don't fire on it: the closed-pick trigger (0089) watches only pallets and
--    the record's links, and the tenths trigger (0085) only pallets. A record
--    that is re-sized keeps its check; one that is removed takes it with it.
--
-- 2. arranged_customer_comments — the office's comment on a customer for one
--    trading day: at most one per customer per day (the primary key), up to
--    500 characters like every other comment (0109), never blank — clearing
--    the comment deletes the row. Read and written only by the office.
--    Deleting the trading day or the company deletes its comments.
--
-- Rollout: runs on live on merge. Safe to run again. Nothing existing is
-- changed: every record starts unchecked, and there are no comments yet.

-- ----------------------------------------------------------- the item's check

alter table public.arrangement_records
  add column if not exists checked boolean not null default false;

comment on column public.arrangement_records.checked is
  'The office''s check on the item on "סידור לפי לקוח" (migration 0120). Display only: nothing else reads it.';

-- ------------------------------------------------------ the customer's comment

create table if not exists public.arranged_customer_comments (
  trading_day_id uuid not null references public.trading_days (id) on delete cascade,
  customer_company_id uuid not null references public.companies (id) on delete cascade,
  comment text not null,
  updated_at timestamptz not null default now(),
  primary key (trading_day_id, customer_company_id),
  -- RULE: ALLOWS a comment of up to 500 characters, the limit every comment
  -- has (0109). PROTECTS AGAINST a 10,000-character comment that every
  -- office device would load with the day.
  constraint arranged_customer_comments_comment_length check (char_length(comment) <= 500),
  -- RULE: ALLOWS only a comment with something in it. PROTECTS AGAINST an
  -- empty row standing in for "no comment": clearing the comment deletes it.
  constraint arranged_customer_comments_comment_not_blank check (btrim(comment) <> '')
);

comment on table public.arranged_customer_comments is
  'The office''s comment on a customer for one trading day, on "סידור לפי לקוח" (migration 0120). Office only; never sent to the customer.';

alter table public.arranged_customer_comments enable row level security;
alter table public.arranged_customer_comments force row level security;

grant select, insert, update, delete on public.arranged_customer_comments to authenticated;

drop policy if exists "arranged_customer_comments_backoffice" on public.arranged_customer_comments;
-- SECURITY: ALLOWS the office (backoffice) to read and write every customer's
-- comment. PROTECTS AGAINST customers and growers reading or changing the
-- office's notes about customers — this table has no other policy, so to
-- anyone else it is empty and unwritable.
create policy "arranged_customer_comments_backoffice" on public.arranged_customer_comments
  for all
  to authenticated
  using ((select public.current_role()) = 'backoffice')
  with check ((select public.current_role()) = 'backoffice');

-- Every office device showing the day refreshes when a comment changes, as
-- for every other table a screen reads (live updates, 0060).
drop trigger if exists arranged_customer_comments_broadcast_changed on public.arranged_customer_comments;
create trigger arranged_customer_comments_broadcast_changed
after insert or update or delete on public.arranged_customer_comments
for each statement execute function public.broadcast_table_changed();
