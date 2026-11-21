-- =====================================================================================
-- Stage 6: attempts log for the coach's statistics (activity by day, mistakes, time).
-- Run once in the Supabase SQL Editor after the previous migrations. Safe to run again.
--
-- Why a new table: public.progress keeps one row per puzzle (the latest state for spaced
-- repetition). It cannot show "how many puzzles a day during the last 4 weeks" or "mistakes
-- this week". public.attempts keeps one small row per finished attempt:
--   which puzzle, result (clean / help / fail), number of wrong moves, hints, seconds, when.
-- Nothing else: no device, no IP, no text. Rows are deleted with the student (on delete cascade)
-- and by public.cleanup_abandoned() after 400 days (migration 20261122000003).
--
-- Access
--   * The student adds own attempts only through push_attempts() (only for assigned puzzles;
--     values are clamped; the id comes from the device, so a repeated upload is ignored).
--   * The student reads own rows; the coach reads rows of own students; nobody else.
--   * Nobody updates rows; direct insert/delete through the API is not granted.
-- =====================================================================================

create table if not exists public.attempts (
  id uuid primary key,                       -- generated on the device: re-sending is harmless
  student_id uuid not null references public.students (id) on delete cascade,
  item_id uuid not null references public.set_items (id) on delete cascade,
  result text not null check (result in ('clean', 'help', 'fail')),
  mistakes smallint not null default 0 check (mistakes between 0 and 99),
  hints smallint not null default 0 check (hints between 0 and 9),
  seconds integer check (seconds between 0 and 86400),
  at timestamptz not null default now()
);
create index if not exists attempts_student_at_idx on public.attempts (student_id, at);
create index if not exists attempts_item_idx on public.attempts (item_id);

alter table public.attempts enable row level security;
revoke all on public.attempts from public, anon, authenticated;
grant select on public.attempts to authenticated;

drop policy if exists attempts_select on public.attempts;
create policy attempts_select on public.attempts for select to authenticated
  using (student_id = public.my_student_id() or public.owns_student(student_id));

-- Student uploads finished attempts: [{id, item_id, result, mistakes, hints, seconds, at(ms)}].
-- Returns the number of new rows. Unknown / not assigned puzzles and bad rows are skipped.
create or replace function public.push_attempts(p_rows jsonb) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.my_student_id();
  v_count integer;
begin
  if v_sid is null then raise exception 'not_a_student' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'bad_rows' using errcode = '22023';
  end if;
  with src as (
    select r ->> 'id' as id_txt, r ->> 'item_id' as item_txt, r ->> 'result' as result,
           r ->> 'mistakes' as mistakes, r ->> 'hints' as hints, r ->> 'seconds' as seconds, r ->> 'at' as at_ms
      from jsonb_array_elements(p_rows) as r
     where jsonb_typeof(r) = 'object'
  ), ok as (
    select s.id_txt::uuid as id, s.item_txt::uuid as item_id, s.result,
           least(99, greatest(0, coalesce(floor(s.mistakes::numeric), 0)))::smallint as mistakes,
           least(9, greatest(0, coalesce(floor(s.hints::numeric), 0)))::smallint as hints,
           case when s.seconds is null then null
                else least(86400, greatest(0, floor(s.seconds::numeric)))::integer end as seconds,
           -- the device clock may be wrong: never in the future, never older than 400 days
           least(now(), greatest(now() - interval '400 days',
             coalesce(to_timestamp(s.at_ms::double precision / 1000), now()))) as at
      from src s
     where s.id_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and s.item_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and s.result in ('clean', 'help', 'fail')
       and coalesce(s.mistakes, '0') ~ '^[0-9]{1,6}(\.[0-9]+)?$'
       and coalesce(s.hints, '0') ~ '^[0-9]{1,6}(\.[0-9]+)?$'
       and coalesce(s.seconds, '0') ~ '^[0-9]{1,9}(\.[0-9]+)?$'
       and coalesce(s.at_ms, '0') ~ '^[0-9]{1,15}(\.[0-9]+)?$'
  ), ins as (
    insert into public.attempts (id, student_id, item_id, result, mistakes, hints, seconds, at)
    select o.id, v_sid, o.item_id, o.result, o.mistakes, o.hints, o.seconds, o.at
      from ok o
     where public.item_assigned_to_me(o.item_id)
    on conflict (id) do nothing
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end $$;

revoke all on function public.push_attempts(jsonb) from public, anon;
grant execute on function public.push_attempts(jsonb) to authenticated;
