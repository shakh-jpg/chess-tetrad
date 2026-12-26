-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Сначала должен быть выполнен файл групп (20261223000001_groups.sql), он у вас уже стоит.
-- Данные не удаляются и не меняются: у группы появляется выключатель таблицы лидеров (выключен).
-- Файл можно выполнить повторно. Если позже ещё раз выполните файл групп, после него выполните и этот.
-- Внизу появится одна строка: «Таблица лидеров: готово».
-- =====================================================================================
--
-- Leaderboard of a group (E12-3). Run once in the Supabase SQL Editor. Safe to run again (idempotent).
-- Needs 20261122000001_attempts.sql and 20261223000001_groups.sql. The app works without it (no «Лидеры»).
--
-- The user's decision (26.12.2026): children see the first three NICKNAMES only, no numbers of others;
-- a child sees the own points and those of the last period; the whole list is for the coach; off until
-- the coach turns it on for the group.
--
-- 1. groups.leaders: on / off, written by the coach of the group (the policy groups_own).
-- 2. Points are for effort: 2 for a puzzle solved for the first time (with mistakes or a hint too),
--    1 for solving it again on another day, at most 60 a day for puzzles, and 5 for a day with at least
--    3 solved puzzles. Counted from public.attempts, nothing is stored. A set deleted by the coach takes
--    its attempts, so its points too. Days, weeks (from Monday) and months are those of Kazakhstan (UTC+5).
-- 3. my_leaders(), for a student: only groups the student is in and with the table on. No points, ids or
--    number of the others, no name of the group (the coach may have called it «Слабые»), no own place
--    below the third. With fewer than 4 students the three are not sent: it would show who is last.
-- 4. group_leaders(group), for the coach of the group: everyone's points.
-- =====================================================================================

alter table public.groups add column if not exists leaders boolean not null default false;
grant update (leaders) on public.groups to authenticated;

-- ------------------------------------------------------------------ points (internal: not for the API)
create or replace function public._leader_points(p_students uuid[], p_from date, p_to date)
returns table (student_id uuid, points integer, fresh integer, again integer, days integer, last_at timestamptz)
language sql stable set search_path = '' as $$
  with solved as (  -- a puzzle counts once a day
    select a.student_id as sid, a.item_id, ((a.at at time zone 'UTC') + interval '5 hours')::date as day, min(a.at) as at
      from public.attempts a
     where a.student_id = any (p_students) and a.result in ('clean', 'help')
     group by 1, 2, 3
  ), marked as (
    select s.*, s.day = min(s.day) over (partition by s.sid, s.item_id) as is_new from solved s
  ), by_day as (
    select m.sid, m.day, (count(*) filter (where m.is_new))::integer as n, (count(*) filter (where not m.is_new))::integer as r, max(m.at) as at
      from marked m where m.day >= p_from and m.day < p_to group by 1, 2
  )
  select d.sid, sum(least(60, 2 * d.n + d.r) + case when d.n + d.r >= 3 then 5 else 0 end)::integer,
         sum(d.n)::integer, sum(d.r)::integer, (count(*) filter (where d.n + d.r >= 3))::integer, max(d.at)
    from by_day d group by d.sid
$$;
revoke all on function public._leader_points(uuid[], date, date) from public, anon, authenticated;

-- ------------------------------------------------------------------ the student
create or replace function public.my_leaders() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := public.my_student_id();
  v_today date := ((now() at time zone 'UTC') + interval '5 hours')::date;
  v_out jsonb := '[]'::jsonb;
  v_ids uuid[];
  v_unit text;
  v_from date;
  v_prev date;
  v_to date;
  v_part jsonb;
  v_top jsonb;
  g record;
begin
  if v_sid is null then raise exception 'not_a_student' using errcode = '42501'; end if;
  for g in select x.id from public.groups x join public.group_members m on m.group_id = x.id
            where m.student_id = v_sid and x.leaders order by x.created_at, x.id loop
    select array_agg(m.student_id) into v_ids from public.group_members m where m.group_id = g.id;
    v_part := '{}'::jsonb;
    foreach v_unit in array array['week', 'month'] loop
      v_from := date_trunc(v_unit, v_today::timestamp)::date;
      v_prev := (v_from - ('1 ' || v_unit)::interval)::date;
      v_to := (v_from + ('1 ' || v_unit)::interval)::date;
      v_top := null;
      if cardinality(v_ids) >= 4 then
        select coalesce(jsonb_agg(jsonb_build_object('nick', t.nick, 'me', t.id = v_sid) order by t.place), '[]'::jsonb) into v_top
          from (select s.id, s.nick, row_number() over (order by p.points desc, p.last_at, s.id) as place
                  from public._leader_points(v_ids, v_from, v_to) p join public.students s on s.id = p.student_id) t
         where t.place <= 3;
      end if;
      v_part := v_part || jsonb_build_object(v_unit, jsonb_build_object('top', v_top,
        'mine', coalesce((select p.points from public._leader_points(array[v_sid], v_from, v_to) p), 0),
        'before', coalesce((select p.points from public._leader_points(array[v_sid], v_prev, v_from) p), 0)));
    end loop;
    v_out := v_out || jsonb_build_array(v_part);
  end loop;
  return v_out;
end $$;

-- ------------------------------------------------------------------ the coach
create or replace function public.group_leaders(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := ((now() at time zone 'UTC') + interval '5 hours')::date;
  v_ids uuid[];
  v_out jsonb := '{}'::jsonb;
  v_unit text;
  v_from date;
  v_to date;
begin
  if not public.is_coach() or not exists (select 1 from public.groups g where g.id = p_group and g.coach_id = auth.uid()) then
    raise exception 'not_your_group' using errcode = '42501';
  end if;
  select coalesce(array_agg(m.student_id), '{}') into v_ids from public.group_members m where m.group_id = p_group;
  foreach v_unit in array array['week', 'month'] loop
    v_from := date_trunc(v_unit, v_today::timestamp)::date;
    v_to := (v_from + ('1 ' || v_unit)::interval)::date;
    v_out := v_out || jsonb_build_object(v_unit, (
      select coalesce(jsonb_agg(jsonb_build_object('student_id', s.id, 'points', coalesce(p.points, 0), 'fresh', coalesce(p.fresh, 0),
               'again', coalesce(p.again, 0), 'days', coalesce(p.days, 0)) order by coalesce(p.points, 0) desc, p.last_at, s.id), '[]'::jsonb)
        from public.students s left join public._leader_points(v_ids, v_from, v_to) p on p.student_id = s.id
       where s.id = any (v_ids)));
  end loop;
  return v_out;
end $$;

revoke all on function public.my_leaders(), public.group_leaders(uuid) from public, anon;
grant execute on function public.my_leaders(), public.group_leaders(uuid) to authenticated;

-- ------------------------------------------------------------------ whoami (+ leaders: true)
-- The same function as in 20261223000001_groups.sql; only 'leaders' is new: the app does not ask for
-- functions that may be missing.
create or replace function public.whoami() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid;
  v_nick text;
  v_coach text;
begin
  if auth.uid() is null then return jsonb_build_object('role', 'none'); end if;
  if public.is_coach() then
    return jsonb_build_object('role', 'coach', 'groups', true, 'leaders', true,
      'display_name', (select display_name from public.coaches where user_id = auth.uid()));
  end if;
  update public.students set last_seen_at = now() where user_id = auth.uid()
    returning id, nick into v_sid, v_nick;
  if v_sid is null then return jsonb_build_object('role', 'none', 'anonymous', public.is_anonymous()); end if;
  select c.display_name into v_coach from public.coaches c
    join public.students s on s.coach_id = c.user_id where s.id = v_sid;
  return jsonb_build_object('role', 'student', 'student_id', v_sid, 'nick', v_nick, 'coach_name', v_coach, 'leaders', true);
end $$;
revoke execute on function public.whoami() from public, anon;
grant execute on function public.whoami() to authenticated;

-- the API learns about the new column and functions at once
notify pgrst, 'reload schema';

select 'Таблица лидеров: готово' as "результат",
       (select count(*) from public.groups g where g.leaders) as "групп с включённой таблицей";
