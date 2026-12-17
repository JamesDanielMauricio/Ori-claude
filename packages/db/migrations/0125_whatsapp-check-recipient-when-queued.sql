-- 0125 — A WhatsApp message is checked for someone to send it to when it is
-- queued (James, 2026-12-18: "whatsapp messages should check group ids and
-- phone numbers before sending").
--
-- What changes
--   - When a message is queued, the queue checks whether it can reach anyone,
--     by its type's routing (outbox_routing, 0107): the recipient company's
--     WhatsApp group, and/or a user of that company with a phone number Ori
--     can message (whatsapp_personal_number, 0077); for a row that lists its
--     people (0104), one of those people. A message that can reach nobody is
--     marked skipped at once, with the reason in last_error (0124's Hebrew
--     sentence, outbox_no_recipient_reason). It is never sent, never counts as
--     a failure, and is never sent later: the same as a message for an
--     inactive company (0088).
--   - Until now such a message was queued like any other. The whatsapp-dispatch
--     function on live (deployed 2026-11-08) then closed it as "sent" with no
--     recipient: on 2026-12-17, 29 of the 47 "shop open" messages, for
--     customers with no login or no phone number. The function on main (0124)
--     would make each one a final failure, in the sidebar's red count, at
--     every shop open.
--   - The dispatcher's own check stays: a message whose group or phone numbers
--     are removed after it was queued still resolves to nobody when it is
--     sent, and is a final failure then (0124's 'no_recipient').
--
-- Why a trigger: every message (shop open, day open and close, orders, picks,
-- stock, reminders) is queued into notification_outbox, so one trigger checks
-- them all, including message types added later. A message for an inactive
-- company keeps 0088's reason: that trigger runs first, because triggers of
-- one kind run in name order and "skip_inactive_companies" sorts before
-- "skip_without_recipient".
--
-- Trade-off: a message skipped here cannot be sent again (retry_outbox_row
-- refuses skipped rows, 0048's rule). Once the office adds a phone number or a
-- group, that company's next messages go out.
--
-- No table changes, and no existing row is touched. Works with the dispatcher
-- deployed on live today and with main's: neither ever claims a skipped row.
-- The web app names each skipped row's reason; it can go before or after this.
--
-- Safe to run again: create or replace, drop trigger if exists, and the
-- comment on statements rewrite the same text.

-- 1. Can this message reach anyone?
--
-- The same routing as resolve_outbox_dispatch (0107), without writing the
-- message: the company's group, when the row lists no people, the type's rule
-- includes the group, and the company has one; or a user with a usable
-- number: one of the listed people when the row lists them (whatever the
-- rule), else any of the company's users when the rule includes people
-- (people_only, group_and_people, and group_else_people, whose "the group
-- first" case the group branch has already answered). A change to the routing
-- in resolve_outbox_dispatch must be made here too. The domain test
-- notifications/routing.test.ts checks, for every case, that the two agree.
--
-- SECURITY: security invoker, so the caller's own row-level security applies;
-- it returns true or false, never a phone number or a group id. ALLOWS the
-- queue's trigger (below, security definer) and the dispatcher's service role
-- to call it. PROTECTS AGAINST any signed-in or signed-out session calling it
-- over the API: execute is revoked from them below.
create or replace function public.outbox_has_recipient(o public.notification_outbox)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1
    from public.companies c
    where c.id = o.recipient_company_id
      and (
        (
          o.recipient_user_ids is null
          and coalesce(c.whatsapp_group_id, '') <> ''
          and public.outbox_routing(o.template_key) in ('group_and_people', 'group_only', 'group_else_people')
        )
        or (
          (
            o.recipient_user_ids is not null
            or public.outbox_routing(o.template_key) in ('people_only', 'group_and_people', 'group_else_people')
          )
          and exists (
            select 1
            from public.profiles p
            where p.company_id = o.recipient_company_id
              and (o.recipient_user_ids is null or p.user_id = any(o.recipient_user_ids))
              and public.whatsapp_personal_number(p.phone_number) is not null
          )
        )
      )
  )
$$;

comment on function public.outbox_has_recipient(public.notification_outbox) is
  'True when a notification_outbox row can reach anyone (migration 0125): resolve_outbox_dispatch''s routing (outbox_routing, 0107) without writing the message. The recipient company''s WhatsApp group when the row lists no people and its type''s rule includes the group; else a user of the company with a usable phone number (whatsapp_personal_number), only the listed ones for a row that lists its people (0104). Used by the queue''s trigger notification_outbox_skip_without_recipient.';

-- SECURITY: ALLOWS the dispatcher's service role (and the trigger's owner).
-- PROTECTS AGAINST signed-in and signed-out sessions calling it over the API.
revoke execute on function public.outbox_has_recipient(public.notification_outbox) from public, anon, authenticated;
grant execute on function public.outbox_has_recipient(public.notification_outbox) to service_role;

-- 2. A message that can reach nobody is skipped the moment it is queued.
--
-- SECURITY: not a permission check: it keeps messages from going out, like
-- 0088's trigger. ALLOWS every message that can reach someone to be queued as
-- before. PROTECTS AGAINST a message with nobody to send to being handed to
-- the sender: it is marked skipped at once, with the reason, so no run ever
-- claims it. Security definer so it can read the company and its users
-- whatever the queueing caller may read; it changes only the row being
-- inserted, and only a row not already sent or skipped.
create or replace function public.skip_messages_without_recipient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.skipped_at is null
     and new.sent_at is null
     and not public.outbox_has_recipient(new) then
    new.skipped_at := now();
    new.last_error := public.outbox_no_recipient_reason(new);
  end if;
  return new;
end;
$$;

revoke execute on function public.skip_messages_without_recipient() from public, anon, authenticated, service_role;

drop trigger if exists notification_outbox_skip_without_recipient on public.notification_outbox;
create trigger notification_outbox_skip_without_recipient
  before insert on public.notification_outbox
  for each row
  execute function public.skip_messages_without_recipient();

-- 3. The descriptions that name the skipped state and the reason, brought up
-- to date. Only the text changes.
comment on function public.outbox_delivery_status(public.notification_outbox) is
  'A notification_outbox row''s state: sent; skipped (never sent and never sent later: its switch was off, its company is inactive (0088), or it could reach nobody when it was queued (0125) — last_error says which); failed (a final failure: its 3 tries used, or nobody to send it to when it was sent — migration 0124); expired (not delivered within 12 hours of being queued or of staff''s last "send again"); sending (a run holds a fresh claim); retrying (tried and failed, tries left); waiting (not tried yet, or handed back because of a WhatsApp-wide problem). claim_outbox_rows hands out only waiting/retrying rows that are due.';

comment on function public.outbox_no_recipient_reason(public.notification_outbox) is
  'Why a notification_outbox row resolves to nobody, as one Hebrew sentence for the office, by the row''s routing (outbox_routing, 0107): listed users with no usable number, no group for a group-only message, no usable number for a people-only message, or neither a group nor a usable number. Migration 0124. Stored in last_error when a row is queued for nobody (skipped at once, 0125) and by settle_outbox_row(..., ''no_recipient'') when a row finds nobody as it is sent (0124).';

comment on function public.outbox_routing(text) is
  'Names the routing rule of one message type (migration 0107), as Bubble does it: pick_reminder = group_and_people (the group and each person), shop_open = people_only (each person, never the group), pick_updated = group_only (the grower''s group only), anything else = group_else_people (the group, else each person). Used by resolve_outbox_dispatch, outbox_no_recipient_reason (0124) and outbox_has_recipient (0125), which match the rule names by text: a new name must be added to all of them.';
