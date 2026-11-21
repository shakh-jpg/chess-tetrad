-- =====================================================================================
-- Stage 6: cleanup of abandoned anonymous accounts and old service rows (minimal data).
-- Run once in the Supabase SQL Editor after 20261122000002_parent_consent.sql. Safe to run again.
-- This file only CREATES the function; nothing is deleted until it is called
-- (by hand, or on a schedule with pg_cron — see docs/supabase-setup.md, «Обновление: этап 6»).
--
-- public.cleanup_abandoned(p_inactive_days default 180, p_unbound_days default 7, p_dry_run default false)
--   1. Devices of students who have not opened the app for p_inactive_days days: the anonymous
--      auth user is deleted. The student (nick, progress, attempts) stays with the coach
--      (students.user_id becomes null); the student signs in again with the login and password
--      or a new code from the coach.
--   2. Anonymous auth users older than p_unbound_days days that never became a student
--      (opened «Я ученик», but no right code / password): deleted.
--   3. Failed / successful sign-in tries (redeem_attempts, login_attempts) older than 30 days.
--   4. Attempts (statistics) older than 400 days.
--   Coaches (e-mail users) are never touched: only users with is_anonymous = true.
--   p_dry_run = true: only counts what would be deleted.
-- Nobody can call it through the API (no grants to anon / authenticated): only the database
-- owner in the SQL Editor or pg_cron.
-- =====================================================================================

create or replace function public.cleanup_abandoned(
  p_inactive_days integer default 180,
  p_unbound_days integer default 7,
  p_dry_run boolean default false
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_inactive integer := 0;
  v_unbound integer := 0;
  v_tries integer := 0;
  v_logins integer := 0;
  v_attempts integer := 0;
begin
  -- guard rails against a typo that would sign out everybody
  if p_inactive_days is null or p_inactive_days < 30 then raise exception 'p_inactive_days must be at least 30'; end if;
  if p_unbound_days is null or p_unbound_days < 1 then raise exception 'p_unbound_days must be at least 1'; end if;

  -- 1. devices of long-inactive students
  select count(*) into v_inactive from auth.users u
   where u.is_anonymous is true
     and not exists (select 1 from public.coaches c where c.user_id = u.id)
     and exists (select 1 from public.students s where s.user_id = u.id
                  and coalesce(s.last_seen_at, s.bound_at, s.created_at) < now() - make_interval(days => p_inactive_days));
  -- 2. anonymous users that never became a student
  select count(*) into v_unbound from auth.users u
   where u.is_anonymous is true
     and u.created_at < now() - make_interval(days => p_unbound_days)
     and not exists (select 1 from public.coaches c where c.user_id = u.id)
     and not exists (select 1 from public.students s where s.user_id = u.id);
  select count(*) into v_tries from public.redeem_attempts where at < now() - interval '30 days';
  if to_regclass('public.login_attempts') is not null then
    execute 'select count(*) from public.login_attempts where at < now() - interval ''30 days''' into v_logins;
  end if;
  if to_regclass('public.attempts') is not null then
    execute 'select count(*) from public.attempts where at < now() - interval ''400 days''' into v_attempts;
  end if;

  if not coalesce(p_dry_run, false) then
    delete from auth.users u
     where u.is_anonymous is true
       and not exists (select 1 from public.coaches c where c.user_id = u.id)
       and (
         exists (select 1 from public.students s where s.user_id = u.id
                  and coalesce(s.last_seen_at, s.bound_at, s.created_at) < now() - make_interval(days => p_inactive_days))
         or (u.created_at < now() - make_interval(days => p_unbound_days)
             and not exists (select 1 from public.students s where s.user_id = u.id))
       );
    delete from public.redeem_attempts where at < now() - interval '30 days';
    if to_regclass('public.login_attempts') is not null then
      execute 'delete from public.login_attempts where at < now() - interval ''30 days''';
    end if;
    if to_regclass('public.attempts') is not null then
      execute 'delete from public.attempts where at < now() - interval ''400 days''';
    end if;
  end if;

  return jsonb_build_object('dry_run', coalesce(p_dry_run, false),
    'inactive_student_devices', v_inactive, 'unbound_anonymous_users', v_unbound,
    'old_code_tries', v_tries, 'old_login_tries', v_logins, 'old_attempts', v_attempts);
end $$;

revoke all on function public.cleanup_abandoned(integer, integer, boolean) from public, anon, authenticated;
