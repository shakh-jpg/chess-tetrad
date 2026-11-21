-- =====================================================================================
-- Stage 6: parent's consent. A student is created only after the coach confirms that a parent
-- gave consent; the date of that confirmation is stored (students.consent_at).
-- Run once in the Supabase SQL Editor after 20261122000001_attempts.sql. Safe to run again.
--
--   * create_student(p_nick, p_parent_consent): without p_parent_consent = true nothing is created.
--   * create_student(p_nick) (the old one-argument call of earlier app versions) now refuses with
--     'consent_required', so the rule cannot be skipped by an old or modified client.
--   * set_parent_consent(p_student_id): the coach marks consent for a student created earlier.
--   * Only the date is stored: no names, documents or contacts of parents.
-- =====================================================================================

alter table public.students add column if not exists consent_at timestamptz;

-- Old call: refused (keeps the signature so earlier clients get a clear answer, not a 404).
create or replace function public.create_student(p_nick text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  return jsonb_build_object('ok', false, 'error', 'consent_required');
end $$;

create or replace function public.create_student(p_nick text, p_parent_consent boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
  v_nick text := btrim(coalesce(p_nick, ''));
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  if p_parent_consent is not true then return jsonb_build_object('ok', false, 'error', 'consent_required'); end if;
  if char_length(v_nick) < 1 or char_length(v_nick) > 40 then
    return jsonb_build_object('ok', false, 'error', 'bad_nick');
  end if;
  if (select count(*) from public.students where coach_id = auth.uid()) >= 100 then
    return jsonb_build_object('ok', false, 'error', 'too_many_students');
  end if;
  insert into public.students (coach_id, nick, consent_at) values (auth.uid(), v_nick, now()) returning id into v_id;
  return jsonb_build_object('ok', true, 'student_id', v_id, 'nick', v_nick, 'code', public._issue_invite(v_id));
end $$;

-- For students created before this update: the coach confirms consent (the date is kept once).
create or replace function public.set_parent_consent(p_student_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_at timestamptz;
begin
  if not public.owns_student(p_student_id) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update public.students set consent_at = coalesce(consent_at, now()) where id = p_student_id returning consent_at into v_at;
  return jsonb_build_object('ok', true, 'consent_at', v_at);
end $$;

revoke all on function public.create_student(text), public.create_student(text, boolean), public.set_parent_consent(uuid) from public, anon;
grant execute on function public.create_student(text), public.create_student(text, boolean), public.set_parent_consent(uuid) to authenticated;
-- consent_at is readable with the rest of the row (students_select policy) and is not updatable
-- through the API: only nick has a column-level update grant (migration 20261114000001).
