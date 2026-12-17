-- ONE-OFF (2026-12-18). Works on any Ori project (live, dev, preview).
--
-- Sets the password of every GROWER and CUSTOMER login to the last 4 digits
-- of their own phone number (profiles.phone_number). A login with no phone
-- number, or one with fewer than 4 digits, gets 1234.
--
-- Office logins (role 'backoffice' = the distributor) are NOT touched, and
-- neither is an auth.users row with no profile.
--
-- Not changed: must_change_password (nobody is forced to change it), and
-- sessions (anyone signed in now stays signed in).
--
-- Step 1 is a preview and changes nothing. Run it, check the list, then
-- uncomment step 2 and run it on its own. Step 2 is one transaction: if any
-- login does not accept its new password afterwards, or an office login got
-- in, it raises an error and nothing is saved.

-- ---- Step 1: preview -------------------------------------------------------
select
  p.role,
  p.display_name,
  u.email,
  p.phone_number,
  case
    when length(regexp_replace(coalesce(p.phone_number, ''), '\D', '', 'g')) >= 4
      then right(regexp_replace(p.phone_number, '\D', '', 'g'), 4)
    else '1234'
  end as new_password,
  case
    when length(regexp_replace(coalesce(p.phone_number, ''), '\D', '', 'g')) >= 4
      then 'phone'
    else 'no phone -> 1234'
  end as source
from public.profiles p
join auth.users u on u.id = p.user_id
where p.role in ('grower', 'customer')
order by p.role, p.display_name;


-- ---- Step 2: apply (uncomment and run on its own) --------------------------
-- begin;
--
-- create temp table password_plan on commit drop as
-- select
--   p.user_id,
--   case
--     when length(regexp_replace(coalesce(p.phone_number, ''), '\D', '', 'g')) >= 4
--       then right(regexp_replace(p.phone_number, '\D', '', 'g'), 4)
--     else '1234'
--   end as new_password
-- from public.profiles p
-- join auth.users u on u.id = p.user_id
-- where p.role in ('grower', 'customer');
--
-- -- bcrypt from pgcrypto: the format Supabase Auth stores and checks.
-- update auth.users u
-- set encrypted_password = extensions.crypt(pp.new_password, extensions.gen_salt('bf', 10)),
--     updated_at = now()
-- from password_plan pp
-- where u.id = pp.user_id;
--
-- do $$
-- declare
--   refusing int;
--   office int;
-- begin
--   select count(*) into refusing
--   from password_plan pp
--   join auth.users u on u.id = pp.user_id
--   where u.encrypted_password is null
--      or extensions.crypt(pp.new_password, u.encrypted_password) <> u.encrypted_password;
--   if refusing > 0 then
--     raise exception '% login(s) do not accept their new password - nothing saved', refusing;
--   end if;
--
--   select count(*) into office
--   from password_plan pp
--   join public.profiles p on p.user_id = pp.user_id
--   where p.role not in ('grower', 'customer');
--   if office > 0 then
--     raise exception '% office login(s) in the plan - nothing saved', office;
--   end if;
-- end $$;
--
-- select
--   count(*) as logins_changed,
--   count(*) filter (where new_password = '1234') as got_1234
-- from password_plan;
--
-- commit;
