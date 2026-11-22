-- =====================================================================================
-- Student games: a game the student records in the app («Тетрадь → + Новая партия») is sent
-- to the cloud and the coach sees it in the student's card («Партии ученика»).
-- Run once in the Supabase SQL Editor after the stage-6 migrations
-- (20261122000001..3). Safe to run again (idempotent).
--
-- Minimal data: moves (PGN movetext) and the start position, the opponent and the event as the
-- student typed them, result, the student's colour, the date, when the coach went through it.
-- No student name (the coach knows the nick), no device, no IP.
--
-- Access
--   * The student reads own games; the coach reads games of own students; nobody else.
--   * The student writes only own games and only through push_student_games() (SECURITY DEFINER,
--     empty search_path): at most 50 rows per call, movetext up to 20 000 characters, at most
--     300 games per student; texts are clipped; an older copy never overwrites a newer one; a game
--     id of another student is never touched. A student may delete own games (deleted: true).
--   * The coach can only mark a game as gone through: mark_game_reviewed().
--   * Nobody inserts, updates or deletes rows directly through the API.
--   * Deleting the student deletes the games (on delete cascade). cleanup_abandoned() removes only
--     anonymous auth users (devices); the students row stays, so the games of a student stay too.
-- =====================================================================================

create table if not exists public.student_games (
  id uuid primary key,                         -- generated on the device: re-sending is harmless
  student_id uuid not null references public.students (id) on delete cascade,
  start_fen text not null check (char_length(start_fen) between 15 and 100),
  movetext text not null default '' check (char_length(movetext) <= 20000),
  opponent text not null default '' check (char_length(opponent) <= 60),
  event text not null default '' check (char_length(event) <= 80),
  result text not null default '*' check (result in ('*', '1-0', '0-1', '1/2-1/2')),
  color text not null default 'w' check (color in ('w', 'b')),
  played_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index if not exists student_games_student_idx on public.student_games (student_id, created_at);

alter table public.student_games enable row level security;
revoke all on public.student_games from public, anon, authenticated;
grant select on public.student_games to authenticated;

drop policy if exists student_games_select on public.student_games;
create policy student_games_select on public.student_games for select to authenticated
  using (student_id = public.my_student_id() or public.owns_student(student_id));

-- Student uploads own games: [{id, start_fen, movetext, opponent, event, result, color,
-- played_on: 'YYYY-MM-DD', updated_at: ms}] or [{id, deleted: true}].
-- Returns {ok, saved, skipped, limit}: limit = true when a new game did not fit (300 per student).
create or replace function public.push_student_games(p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.my_student_id();
  v_saved integer := 0;
  v_skipped integer := 0;
  v_limit boolean := false;
  v_n integer;
  r jsonb;
  v_id uuid;
  v_at timestamptz;
  v_fen text;
  v_moves text;
  v_color text;
  v_result text;
  v_date date;
  v_old record;
begin
  if v_sid is null then raise exception 'not_a_student' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50 then
    raise exception 'bad_rows' using errcode = '22023';
  end if;
  for r in select x from jsonb_array_elements(p_rows) as t(x) loop
    if jsonb_typeof(r) <> 'object' or coalesce(r ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_skipped := v_skipped + 1; continue;
    end if;
    v_id := (r ->> 'id')::uuid;
    -- the device clock may be wrong: never in the future
    v_at := case when coalesce(r ->> 'updated_at', '') ~ '^[0-9]{1,15}(\.[0-9]+)?$'
                 then least(now(), to_timestamp((r ->> 'updated_at')::double precision / 1000)) else now() end;

    if r -> 'deleted' = 'true'::jsonb then
      delete from public.student_games g where g.id = v_id and g.student_id = v_sid;
      get diagnostics v_n = row_count;
      v_saved := v_saved + v_n;
      continue;
    end if;

    v_fen := coalesce(r ->> 'start_fen', '');
    v_moves := coalesce(r ->> 'movetext', '');
    v_color := r ->> 'color';
    v_result := case when r ->> 'result' in ('*', '1-0', '0-1', '1/2-1/2') then r ->> 'result' else '*' end;
    if v_fen !~ '^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,3} [0-9]{1,4}$'
       or char_length(v_moves) > 20000 or v_color is null or v_color not in ('w', 'b') then
      v_skipped := v_skipped + 1; continue;
    end if;
    v_date := null;
    if coalesce(r ->> 'played_on', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin v_date := (r ->> 'played_on')::date; exception when others then v_date := null; end;
    end if;

    select g.student_id, g.movetext, g.result, g.updated_at into v_old from public.student_games g where g.id = v_id;
    if found then
      -- someone else's id, or an older copy than the one in the cloud: leave it
      if v_old.student_id <> v_sid or v_at < v_old.updated_at then v_skipped := v_skipped + 1; continue; end if;
      update public.student_games g
         set start_fen = v_fen, movetext = v_moves,
             opponent = left(btrim(coalesce(r ->> 'opponent', '')), 60), event = left(btrim(coalesce(r ->> 'event', '')), 80),
             result = v_result, color = v_color, played_on = v_date, updated_at = v_at,
             -- the student changed the moves or the result after the coach went through it: new again
             reviewed_at = case when g.movetext is distinct from v_moves or g.result is distinct from v_result then null else g.reviewed_at end
       where g.id = v_id and g.student_id = v_sid;
    else
      if (select count(*) from public.student_games g where g.student_id = v_sid) >= 300 then
        v_limit := true; v_skipped := v_skipped + 1; continue;
      end if;
      insert into public.student_games (id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at)
      values (v_id, v_sid, v_fen, v_moves, left(btrim(coalesce(r ->> 'opponent', '')), 60), left(btrim(coalesce(r ->> 'event', '')), 80),
              v_result, v_color, v_date, now(), v_at)
      on conflict (id) do nothing;
      get diagnostics v_n = row_count;
      if v_n = 0 then v_skipped := v_skipped + 1; continue; end if;
    end if;
    v_saved := v_saved + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_saved, 'skipped', v_skipped, 'limit', v_limit);
end $$;

revoke all on function public.push_student_games(jsonb) from public, anon;
grant execute on function public.push_student_games(jsonb) to authenticated;

-- Coach: mark a game of an own student as gone through (p_reviewed = false: not yet).
create or replace function public.mark_game_reviewed(p_id uuid, p_reviewed boolean default true) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_at timestamptz;
begin
  update public.student_games g
     set reviewed_at = case when coalesce(p_reviewed, true) then coalesce(g.reviewed_at, now()) else null end
   where g.id = p_id and public.owns_student(g.student_id)
  returning g.reviewed_at into v_at;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'reviewed_at', v_at);
end $$;

revoke all on function public.mark_game_reviewed(uuid, boolean) from public, anon;
grant execute on function public.mark_game_reviewed(uuid, boolean) to authenticated;
