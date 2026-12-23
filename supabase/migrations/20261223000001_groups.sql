-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Supabase может показать предупреждение «potential destructive operation» (в файле есть слова
-- drop policy / drop trigger): это нормально, нажмите «Run this query». Данные не удаляются и не
-- меняются: добавляются две новые таблицы. Файл можно выполнить повторно.
-- Внизу появится одна строка: «Группы учеников: готово».
-- =====================================================================================
--
-- Groups of students (E12-1). Run once in the Supabase SQL Editor. Safe to run again (idempotent).
-- Needs 20261114000001_init.sql only; works the same before and after 20261213000001_security.sql.
-- The app works without it (the groups are hidden).
--
-- 1. groups: a coach's named groups. group_members: which students are in them (many to many).
--    The coach reads and changes own groups only; only an OWN student can be put into an OWN group
--    (checked here by the policies, not only by the app). A student and an anonymous visitor see
--    nothing: neither the names nor who is in a group.
-- 2. Deleting a group deletes the group and its membership rows only: students, sets and progress
--    do not depend on it. Deleting a student removes the student from the groups; deleting a coach
--    (admin_delete_coach too) removes the coach's groups: foreign keys, on delete cascade.
-- 3. Limits: name 1–40 characters, unique per coach; 50 groups per coach; 100 students per group
--    (a coach has at most 100 students).
-- 4. whoami() says groups: true to a coach, so the app knows that the tables are here without asking
--    for a table that may be missing. Nothing else changes in it.
-- Later parts (sets for a group, a lesson, a leaderboard, tournaments) refer to groups (id).
-- No SECURITY DEFINER function is added.
-- =====================================================================================

-- ------------------------------------------------------------------ tables
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null default auth.uid() references public.coaches (user_id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  created_at timestamptz not null default now()
);
-- also the index for «groups of this coach»
create unique index if not exists groups_coach_name_idx on public.groups (coach_id, lower(name));

create table if not exists public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, student_id)
);
create index if not exists group_members_student_idx on public.group_members (student_id);

-- ------------------------------------------------------------------ privileges
-- Supabase grants everything on new tables by default; narrow it down. The owner of a group is not
-- writable: coach_id is always the caller (the column default).
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
revoke all on public.groups, public.group_members from public, anon, authenticated;
grant select, delete, insert (name), update (name) on public.groups to authenticated;
grant select, delete, insert (group_id, student_id) on public.group_members to authenticated;

-- ------------------------------------------------------------------ Row Level Security
drop policy if exists groups_own on public.groups;
create policy groups_own on public.groups for all to authenticated
  using (coach_id = (select auth.uid()) and (select public.is_coach()))
  with check (coach_id = (select auth.uid()) and (select public.is_coach()));

-- the subquery reads groups through its own policy: only the caller's groups are there
drop policy if exists group_members_own on public.group_members;
create policy group_members_own on public.group_members for all to authenticated
  using (exists (select 1 from public.groups g where g.id = group_id))
  with check (exists (select 1 from public.groups g where g.id = group_id) and public.owns_student(student_id));

-- ------------------------------------------------------------------ limits
-- After the statement: the rows are in. The lock makes two devices of one coach wait for each other.
create or replace function public._groups_limit() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_coach uuid;
begin
  for v_coach in select distinct n.coach_id from new_rows n order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended('groups:' || v_coach, 0));
    if (select count(*) from public.groups g where g.coach_id = v_coach) > 50 then
      raise exception 'too_many_groups';
    end if;
  end loop;
  return null;
end $$;

create or replace function public._group_members_limit() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_group uuid;
begin
  for v_group in select distinct n.group_id from new_rows n order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended('group_members:' || v_group, 0));
    if (select count(*) from public.group_members m where m.group_id = v_group) > 100 then
      raise exception 'too_many_members';
    end if;
  end loop;
  return null;
end $$;
revoke all on function public._groups_limit(), public._group_members_limit() from public, anon, authenticated;

drop trigger if exists groups_limit on public.groups;
create trigger groups_limit after insert on public.groups
  referencing new table as new_rows for each statement execute function public._groups_limit();
drop trigger if exists group_members_limit on public.group_members;
create trigger group_members_limit after insert on public.group_members
  referencing new table as new_rows for each statement execute function public._group_members_limit();

-- ------------------------------------------------------------------ whoami (+ groups: true for a coach)
-- The same function as in 20261114000001_init.sql; only 'groups' is new.
create or replace function public.whoami() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid;
  v_nick text;
  v_coach text;
begin
  if auth.uid() is null then return jsonb_build_object('role', 'none'); end if;
  if public.is_coach() then
    return jsonb_build_object('role', 'coach', 'groups', true,
      'display_name', (select display_name from public.coaches where user_id = auth.uid()));
  end if;
  update public.students set last_seen_at = now() where user_id = auth.uid()
    returning id, nick into v_sid, v_nick;
  if v_sid is null then return jsonb_build_object('role', 'none', 'anonymous', public.is_anonymous()); end if;
  select c.display_name into v_coach from public.coaches c
    join public.students s on s.coach_id = c.user_id where s.id = v_sid;
  return jsonb_build_object('role', 'student', 'student_id', v_sid, 'nick', v_nick, 'coach_name', v_coach);
end $$;
revoke execute on function public.whoami() from public, anon;
grant execute on function public.whoami() to authenticated;

-- the API learns about the new tables at once
notify pgrst, 'reload schema';

select 'Группы учеников: готово' as "результат",
       (select count(*) from pg_class c where c.oid in ('public.groups'::regclass, 'public.group_members'::regclass) and c.relrowsecurity) as "таблиц с защитой (должно быть 2)";
