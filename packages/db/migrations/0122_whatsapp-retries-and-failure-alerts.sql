-- 0122 — WhatsApp retries and failure alerts (dev brief, 2026-12-17).
--
-- What changes
--   - Three tries, not five. A failed try waits 2 minutes, the second 4 (from
--     when its run took it); the third failure is a "final failure"
--     (outbox_delivery_status = 'failed').
--     Until now: five tries, 2/10/30/60 minutes apart (0078).
--   - No usable recipient is a final failure at once, with the reason. Until
--     now a message that resolved to nobody (no WhatsApp group, nobody with a
--     phone number Ori can message) was closed as "sent" without a word. The
--     dispatcher now settles it as 'no_recipient', and the reason, in the
--     office's words, is kept in last_error (outbox_no_recipient_reason).
--   - The schedule runs every 2 minutes instead of 10, so a retry goes out
--     about when it is due. A run still claims only messages that are due
--     (claim_outbox_rows); new messages still go out right away (0079).
--   - The office is told. A row trigger on the queue sends the app's
--     "something changed" message (0060's live updates) when a message
--     becomes a final failure, when staff press "send again", and when a
--     message sent again goes out — and at no other write. 0060 left the queue
--     out on purpose, because the dispatcher writes it on every run; this
--     trigger keeps that, firing only on those three changes. The sidebar's
--     failure count and the WhatsApp log re-read on it.
--   - "Send again" (retry_outbox_row) is unchanged: due now, the tries reset
--     to zero (now a fresh three), a new 12-hour window, and sent_targets
--     kept, so recipients already reached are not messaged again.
--
-- No new columns: a final failure is attempt_count >= outbox_max_attempts(),
-- the same field 0048 used to close a row for good. A no-recipient row goes
-- straight to that number of tries without being tried, like 0048's skips;
-- the screen shows its reason, not its try count.
--
-- Existing rows: an unsent row that already used 3 or 4 of the old five
-- tries reads as a final failure from now on. Nothing else in the queue moves.
--
-- Deploy order: this migration first, then the whatsapp-dispatch function,
-- then the web app. The dispatcher deployed today keeps working on top of
-- this: it never sends 'no_recipient', so until the new one is deployed a
-- message with nobody to send to is still closed as sent. The web app's new
-- log reads max_attempts from notification_deliveries, which this adds.
--
-- Safe to run again: create or replace, drop trigger if exists, and
-- cron.schedule replaces the job of the same name.

-- 1. How many tries a message gets.
--
-- SECURITY: the function returns a constant and reads nothing. The
-- revoke/grant below ALLOW signed-in sessions and the dispatcher to call it
-- (the status rule and the view use it) and PROTECT AGAINST signed-out
-- callers reaching it at all, as with the other queue functions (0078).
create or replace function public.outbox_max_attempts()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 3
$$;

comment on function public.outbox_max_attempts() is
  'How many tries one WhatsApp message gets before it is a final failure (migration 0122: 3). Used by outbox_delivery_status, settle_outbox_row, the live-update trigger on notification_outbox and the view notification_deliveries (max_attempts).';

revoke execute on function public.outbox_max_attempts() from public, anon;
grant execute on function public.outbox_max_attempts() to authenticated, service_role;

-- 2. One rule for a row's state: 0078's, with the final failure at
-- outbox_max_attempts() instead of 5.
create or replace function public.outbox_delivery_status(o public.notification_outbox)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when o.sent_at is not null then 'sent'
    when o.skipped_at is not null then 'skipped'
    when o.attempt_count >= public.outbox_max_attempts() then 'failed'
    when coalesce(o.retry_requested_at, o.created_at) <= now() - interval '12 hours' then 'expired'
    when o.claimed_at is not null and o.claimed_at > now() - interval '10 minutes' then 'sending'
    when o.attempt_count > 0 then 'retrying'
    else 'waiting'
  end
$$;

comment on function public.outbox_delivery_status(public.notification_outbox) is
  'A notification_outbox row''s state: sent; skipped (switch was off); failed (a final failure: its 3 tries used, or nobody to send it to — migration 0122); expired (not delivered within 12 hours of being queued or of staff''s last "send again"); sending (a run holds a fresh claim); retrying (tried and failed, tries left); waiting (not tried yet, or handed back because of a WhatsApp-wide problem). claim_outbox_rows hands out only waiting/retrying rows that are due.';

-- 3. Why a message has nobody to go to, in the office's words. It follows
-- the same routing as resolve_outbox_dispatch (0107): a row that lists its
-- people goes to those people only; otherwise outbox_routing decides between
-- the company's WhatsApp group and each of its users with a phone number.
-- The recipient company's name is not repeated: the log shows it beside.
--
-- SECURITY: security invoker, so the caller's own row-level security
-- applies: the dispatcher (service-role key) and backoffice read the
-- recipient company and its users; anyone else reads nothing here, and is
-- refused the queue itself before this is reached (settle_outbox_row). It
-- returns a fixed sentence, never a phone number or a group id.
create or replace function public.outbox_no_recipient_reason(o public.notification_outbox)
returns text
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_rule text := public.outbox_routing(o.template_key);
begin
  if not exists (select 1 from public.companies c where c.id = o.recipient_company_id) then
    return 'אין נמען: החברה שההודעה מיועדת לה לא נמצאה.';
  end if;
  if o.recipient_user_ids is not null then
    return 'אין נמען: לאף אחד מהמשתמשים שנבחרו להודעה הזו אין מספר טלפון תקין, או שהם כבר לא משויכים לחברה.';
  end if;
  if v_rule = 'group_only' then
    return 'אין נמען: לחברה אין קבוצת WhatsApp, והודעה מהסוג הזה נשלחת רק לקבוצה.';
  end if;
  if v_rule = 'people_only' then
    return 'אין נמען: לאף משתמש של החברה אין מספר טלפון תקין, והודעה מהסוג הזה לא נשלחת לקבוצה.';
  end if;
  return 'אין נמען: לחברה אין קבוצת WhatsApp, ולאף משתמש שלה אין מספר טלפון תקין.';
end;
$$;

comment on function public.outbox_no_recipient_reason(public.notification_outbox) is
  'Why a notification_outbox row resolved to nobody (resolve_outbox_dispatch returned no target), as one Hebrew sentence for the office, by the row''s routing (outbox_routing, 0107): listed users with no usable number, no group for a group-only message, no usable number for a people-only message, or neither a group nor a usable number. Migration 0122; stored in last_error by settle_outbox_row(..., ''no_recipient'').';

revoke execute on function public.outbox_no_recipient_reason(public.notification_outbox) from public, anon;
grant execute on function public.outbox_no_recipient_reason(public.notification_outbox) to authenticated, service_role;

-- 4. Claim a batch: 0078's, with 15 seconds of slack on "due". The schedule
-- fires every 2 minutes and a failed try waits 2 or 4 minutes from the moment
-- its run took it (settle_outbox_row, below), but runs start a second or two
-- after their tick, never at exactly the same offset. A retry due half a
-- second after the tick that should take it would otherwise wait a whole
-- extra tick. 15 seconds also keeps a run from taking back a row it failed
-- itself: a run stops taking batches after 100 seconds (the dispatcher's
-- RUN_BUDGET_MS), and the earliest a failed row is due again is 105 seconds
-- after its run took it.
--
-- SECURITY: unchanged from 0078 — security invoker, so the caller's own
-- row-level security decides which rows it can claim. That ALLOWS the
-- dispatcher (service-role key, bypasses RLS) and a backoffice session to
-- work the queue, and PROTECTS AGAINST any other signed-in user: their update
-- matches no row, so they claim nothing. Signed-out callers cannot execute
-- it (0078's revoke, which create or replace keeps).
create or replace function public.claim_outbox_rows(p_worker uuid, p_limit integer default 25)
returns table(id uuid, template_key text, sent_targets text[])
language sql
security invoker
set search_path = public
as $$
  with due as (
    select o.id
    from public.notification_outbox o
    where o.sent_at is null
      and o.skipped_at is null
      and public.outbox_delivery_status(o) in ('waiting', 'retrying')
      and (o.next_attempt_at is null or o.next_attempt_at <= now() + interval '15 seconds')
    order by o.created_at, o.id
    limit greatest(1, least(coalesce(p_limit, 25), 100))
    -- A row another run is claiming right now is passed over, not waited
    -- for; once that run commits, the row reads as "sending" and stays out.
    for update skip locked
  )
  update public.notification_outbox o
  set claimed_at = now(), claimed_by = p_worker
  from due
  where o.id = due.id
  returning o.id, o.template_key, o.sent_targets
$$;

comment on function public.claim_outbox_rows(uuid, integer) is
  'Hands one dispatch run (p_worker, a fresh random id per run) up to p_limit (max 100) due rows, oldest first, and marks them claimed so no other run gets them. Due = outbox_delivery_status waiting/retrying and next_attempt_at at most 15 seconds away (the 2-minute schedule''s slack, migration 0122). Rows another run is claiming at the same moment are skipped.';

-- 5. Settle a claimed row.
--   sent         — every recipient has it: stamp sent_at (also for a run
--                  whose claim expired meanwhile — the message did go out).
--   failed       — this message failed: count the try. Tries 1 and 2 wait 2
--                  and 4 minutes, counted from when this run took the row
--                  (claimed_at), so the wait lines up with the schedule's
--                  2-minute ticks; the third is final (outbox_max_attempts).
--   no_recipient — it resolved to nobody: final at once, with the reason
--                  (p_detail, else outbox_no_recipient_reason).
--   released     — WhatsApp itself is the problem: no try counted.
--   skipped      — its switch is off: never sent (0048's rule).
-- Apart from 'sent', a run can only settle a row it still holds.
--
-- SECURITY: unchanged from 0078 — security invoker, so it ALLOWS the
-- dispatcher and backoffice sessions and PROTECTS AGAINST other signed-in
-- users, whose update matches no row; signed-out callers cannot execute it.
create or replace function public.settle_outbox_row(
  p_outbox_id uuid,
  p_worker uuid,
  p_outcome text,
  p_detail text default null
)
returns public.notification_outbox
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row public.notification_outbox;
  v_detail text := left(p_detail, 2000);
begin
  if p_outcome = 'sent' then
    update public.notification_outbox
    set sent_at = coalesce(sent_at, now()),
        last_attempted_at = now(),
        last_error = null,
        claimed_at = case when claimed_by = p_worker then null else claimed_at end,
        claimed_by = case when claimed_by = p_worker then null else claimed_by end
    where id = p_outbox_id
    returning * into v_row;
  elsif p_outcome = 'failed' then
    -- In an UPDATE, attempt_count and claimed_at on the right are the values
    -- before this try: the try's number minus one, and when this run took it.
    update public.notification_outbox
    set attempt_count = attempt_count + 1,
        last_error = v_detail,
        last_attempted_at = now(),
        next_attempt_at = case
                            when attempt_count + 1 >= public.outbox_max_attempts() then null
                            when attempt_count + 1 = 1 then coalesce(claimed_at, now()) + interval '2 minutes'
                            else coalesce(claimed_at, now()) + interval '4 minutes'
                          end,
        claimed_at = null,
        claimed_by = null
    where id = p_outbox_id and claimed_by = p_worker and sent_at is null
    returning * into v_row;
  elsif p_outcome = 'no_recipient' then
    -- `o` on the right is the row before this update.
    update public.notification_outbox o
    set attempt_count = greatest(o.attempt_count, public.outbox_max_attempts()),
        last_error = coalesce(v_detail, public.outbox_no_recipient_reason(o)),
        last_attempted_at = now(),
        next_attempt_at = null,
        claimed_at = null,
        claimed_by = null
    where o.id = p_outbox_id and o.claimed_by = p_worker and o.sent_at is null
    returning o.* into v_row;
  elsif p_outcome = 'released' then
    update public.notification_outbox
    set last_error = coalesce(v_detail, last_error),
        claimed_at = null,
        claimed_by = null
    where id = p_outbox_id and claimed_by = p_worker and sent_at is null
    returning * into v_row;
  elsif p_outcome = 'skipped' then
    update public.notification_outbox
    set skipped_at = now(),
        last_error = v_detail,
        last_attempted_at = now(),
        claimed_at = null,
        claimed_by = null
    where id = p_outbox_id and claimed_by = p_worker and sent_at is null
    returning * into v_row;
  else
    raise exception 'INVALID_INPUT: outcome must be sent, failed, no_recipient, released or skipped, not %', p_outcome
      using errcode = '22023';
  end if;
  return v_row;
end;
$$;

comment on function public.settle_outbox_row(uuid, uuid, text, text) is
  'Records how a claimed row ended: sent (stamps sent_at), failed (counts the try; waits 2 then 4 minutes from when the run took it; the third failure is final), no_recipient (a final failure at once, with p_detail or outbox_no_recipient_reason as the reason), released (a WhatsApp-wide problem — no try counted) or skipped (switch off — never sent). Except for sent, only the run still holding the claim can settle the row; otherwise it returns null and changes nothing. sent_targets is never touched here. Migration 0122.';

comment on function public.retry_outbox_row(uuid) is
  'Backoffice-only "send again" for one unsent message: a fresh three tries (outbox_max_attempts), due now, and a new 12-hour window from this moment. Recipients already delivered to (sent_targets) are kept, so only the missing ones are sent. Refuses a message that was sent, skipped, or is being sent right now (P0007).';

-- 6. What staff see: 0078's view plus max_attempts, so the screen shows
-- "try 2 of 3" from the same number the rules use. A new column can only be
-- added at the end of a view.
create or replace view public.notification_deliveries
with (security_invoker = true) as
select
  o.id,
  o.trading_day_id,
  td.trade_date,
  o.template_key,
  o.recipient_type,
  o.recipient_company_id,
  c.name as recipient_name,
  o.created_at,
  o.sent_at,
  o.attempt_count,
  o.last_error,
  o.last_attempted_at,
  o.next_attempt_at,
  o.retry_requested_at,
  coalesce(cardinality(o.sent_targets), 0) as delivered_count,
  public.outbox_delivery_status(o) as status,
  public.outbox_max_attempts() as max_attempts
from public.notification_outbox o
left join public.companies c on c.id = o.recipient_company_id
left join public.trading_days td on td.id = o.trading_day_id;

comment on view public.notification_deliveries is
  'Staff view of the WhatsApp queue: one row per queued message with its recipient company, trading day, tries (and the most it gets, max_attempts), last error and state (outbox_delivery_status). Reads through notification_outbox''s own backoffice-only row-level security (security_invoker).';

-- 7. Tell open screens when the failures change.
--
-- 0060's broadcast_table_changed sends one "something changed" message per
-- transaction, and every signed-in device on screen re-reads what it shows.
-- The queue was left out of it because the dispatcher writes it on every
-- run (now every 2 minutes). This trigger fires only on the changes the
-- office has to see:
--   - a message becomes a final failure, or stops being one (send again);
--   - staff press "send again";
--   - a message sent again goes out.
-- Ordinary sends, claims, and failed tries 1 and 2 fire nothing. A message
-- that expires (12 hours, no write at all) is seen on the next read.
--
-- SECURITY: no new privilege. broadcast_table_changed is 0060's security
-- definer trigger function, callable only by a trigger; it sends the topic
-- "live-updates" a message naming the table and nothing else.
drop trigger if exists notification_outbox_failures_broadcast_changed on public.notification_outbox;
create trigger notification_outbox_failures_broadcast_changed
after update on public.notification_outbox
for each row
when (
  (old.attempt_count >= public.outbox_max_attempts()) is distinct from (new.attempt_count >= public.outbox_max_attempts())
  or old.retry_requested_at is distinct from new.retry_requested_at
  or (new.retry_requested_at is not null and old.sent_at is null and new.sent_at is not null)
)
execute function public.broadcast_table_changed();

-- 8. The schedule: every 2 minutes. The command is 0106's, unchanged — the
-- project's own address and the dispatcher's key, both read from Vault by
-- name. The "send right away" trigger (0079) runs this same job's command,
-- so it is untouched; the job keeps its name for that reason.
--
-- SECURITY: as in 0106, refuse to run where the schedule is wired to send
-- (its Vault key exists) but the address isn't stored: the command would
-- then quietly call nothing and WhatsApp would stop going out with no error.
-- Projects without the key (a fresh dev project, CI) aren't sending, so they
-- pass. Neither secret is written in this file.
do $$
begin
  if exists (select 1 from vault.decrypted_secrets where name = 'whatsapp_dispatch_service_role_key')
     and not exists (select 1 from vault.decrypted_secrets where name = 'project_url') then
    raise exception
      'Vault secret "project_url" is missing. Run: select vault.create_secret(''https://<this project ref>.supabase.co'', ''project_url''); then run this migration again.';
  end if;
end;
$$;

select cron.schedule(
  'whatsapp-dispatch-safety-net',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := rtrim(project_url.decrypted_secret, '/') || '/functions/v1/whatsapp-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || service_key.decrypted_secret
    ),
    body := '{}'::jsonb
  )
  from vault.decrypted_secrets project_url, vault.decrypted_secrets service_key
  where project_url.name = 'project_url'
    and service_key.name = 'whatsapp_dispatch_service_role_key';
  $$
);
