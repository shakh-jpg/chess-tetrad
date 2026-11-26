-- =====================================================================================
-- «Играть»: games coach <-> student and the coach's playing hall (pairs of students), plus the
-- source of a student's game (engine / coach / hall / over the board) in student_games.
-- Run once in the Supabase SQL Editor after 20261123000001_student_games.sql. Safe to run again.
--
-- What is stored (minimum)
--   * play_halls: the coach's hall: title, time control, who rests (bye) and how, time.
--   * play_games: one game: who plays white / black (a student id, or NULL = the coach), time
--     control, moves (UCI and SAN as the players' apps send them), the current position, the
--     clocks, a draw offer, the result. Nothing else: no names (nicks are read from students),
--     no device, no IP. Rows older than 30 days are removed when the coach creates a new game.
--   * A finished game is copied into student_games of every student who played it
--     (source 'coach' or 'room'), so the coach sees it in «Партии ученика» and the student keeps it.
--
-- Access
--   * Nobody reads or writes the tables directly; everything goes through the functions below
--     (SECURITY DEFINER, empty search_path).
--   * A student sees only own games (and own invitations); the opponent's nick only inside the
--     game. The coach sees the games of own students.
--   * Moves: only the player whose turn it is, only the next move, only while the game is live
--     (12 hours at most). The server keeps the time: the clocks are computed from its now(),
--     so a slow or paused device does not change them. A flag is decided by the server too.
--   * Realtime: PRIVATE channel play:<game id>. Players read and send; the coach of the game
--     reads (watches the hall). Nobody else can join. Realtime Settings → "Allow public access"
--     must be OFF (as for the online lesson).
--   * Limits: at most 60 open games and 1 pending invitation per student per coach; 15 pairs per
--     hall; 3 draw offers per side; 600 plies per game.
--
-- What the server does NOT check: whether a move is legal (there is no chess engine in the
-- database). The apps check every move with chess.js before sending and when receiving; a game
-- with an illegal move stops at the last legal position in the honest player's app.
-- =====================================================================================

-- ------------------------------------------------------------------ student_games: source
alter table public.student_games add column if not exists source text not null default 'otb';
alter table public.student_games add column if not exists engine_level smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'student_games_source_check') then
    alter table public.student_games add constraint student_games_source_check check (source in ('otb', 'engine', 'coach', 'room'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'student_games_engine_level_check') then
    alter table public.student_games add constraint student_games_engine_level_check check (engine_level is null or engine_level between 1 and 8);
  end if;
end $$;

-- Same as 20261123000001, plus: source 'engine' | 'otb' (+ engine_level 1..8) from the student.
-- Games written by the server (source 'coach' / 'room': played in the app against the coach or in
-- the hall) cannot be changed by the student, only deleted.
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
  v_source text;
  v_level smallint;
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
    v_source := case when r ->> 'source' = 'engine' then 'engine' else 'otb' end;
    v_level := case when v_source = 'engine' and coalesce(r ->> 'engine_level', '') ~ '^[1-8]$' then (r ->> 'engine_level')::smallint else null end;
    if v_fen !~ '^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,3} [0-9]{1,4}$'
       or char_length(v_moves) > 20000 or v_color is null or v_color not in ('w', 'b') then
      v_skipped := v_skipped + 1; continue;
    end if;
    v_date := null;
    if coalesce(r ->> 'played_on', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      begin v_date := (r ->> 'played_on')::date; exception when others then v_date := null; end;
    end if;

    select g.student_id, g.movetext, g.result, g.updated_at, g.source into v_old from public.student_games g where g.id = v_id;
    if found then
      if v_old.student_id <> v_sid or v_at < v_old.updated_at or v_old.source in ('coach', 'room') then v_skipped := v_skipped + 1; continue; end if;
      update public.student_games g
         set start_fen = v_fen, movetext = v_moves,
             opponent = left(btrim(coalesce(r ->> 'opponent', '')), 60), event = left(btrim(coalesce(r ->> 'event', '')), 80),
             result = v_result, color = v_color, played_on = v_date, updated_at = v_at,
             source = v_source, engine_level = v_level,
             reviewed_at = case when g.movetext is distinct from v_moves or g.result is distinct from v_result then null else g.reviewed_at end
       where g.id = v_id and g.student_id = v_sid;
    else
      if (select count(*) from public.student_games g where g.student_id = v_sid) >= 300 then
        v_limit := true; v_skipped := v_skipped + 1; continue;
      end if;
      insert into public.student_games (id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, source, engine_level)
      values (v_id, v_sid, v_fen, v_moves, left(btrim(coalesce(r ->> 'opponent', '')), 60), left(btrim(coalesce(r ->> 'event', '')), 80),
              v_result, v_color, v_date, now(), v_at, v_source, v_level)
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

-- ------------------------------------------------------------------ tables
create table if not exists public.play_halls (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (user_id) on delete cascade,
  title text not null default '' check (char_length(title) <= 80),
  base_s integer not null default 0,
  inc_s integer not null default 0,
  bye_sid uuid references public.students (id) on delete set null,
  bye_mode text check (bye_mode is null or bye_mode in ('rest', 'engine')),
  created_at timestamptz not null default now()
);
create index if not exists play_halls_coach_idx on public.play_halls (coach_id, created_at);

create table if not exists public.play_games (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (user_id) on delete cascade,
  hall_id uuid references public.play_halls (id) on delete cascade,
  kind text not null check (kind in ('coach', 'room')),
  white_sid uuid references public.students (id) on delete cascade,  -- NULL: the coach plays white
  black_sid uuid references public.students (id) on delete cascade,  -- NULL: the coach plays black
  status text not null default 'invited' check (status in ('invited', 'live', 'over', 'declined', 'cancelled')),
  base_s integer not null default 0 check (base_s between 0 and 5400),
  inc_s integer not null default 0 check (inc_s between 0 and 60),
  start_fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' check (char_length(fen) <= 100),
  moves text[] not null default '{}' check (cardinality(moves) <= 600),
  sans text[] not null default '{}' check (cardinality(sans) <= 600),
  white_ms bigint,
  black_ms bigint,
  last_move_at timestamptz,
  draw_offer text check (draw_offer is null or draw_offer in ('w', 'b')),
  w_offers smallint not null default 0,
  b_offers smallint not null default 0,
  result text not null default '*' check (result in ('*', '1-0', '0-1', '1/2-1/2')),
  reason text check (reason is null or reason in ('mate', 'resign', 'flag', 'flag_draw', 'agreed', 'stalemate', 'insufficient', 'repetition', 'fifty')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  check ((kind = 'coach' and (white_sid is null) <> (black_sid is null))
      or (kind = 'room' and white_sid is not null and black_sid is not null and white_sid <> black_sid))
);
-- board number in the hall (1, 2, …): the order the coach set the pairs
alter table public.play_games add column if not exists board smallint;
create index if not exists play_games_coach_idx on public.play_games (coach_id, status, created_at);
create index if not exists play_games_white_idx on public.play_games (white_sid, status);
create index if not exists play_games_black_idx on public.play_games (black_sid, status);
create index if not exists play_games_hall_idx on public.play_games (hall_id);

alter table public.play_halls enable row level security;
alter table public.play_games enable row level security;
-- no policies and no grants: only the functions below read and write
revoke all on public.play_halls from public, anon, authenticated;
revoke all on public.play_games from public, anon, authenticated;

-- ------------------------------------------------------------------ helpers (not callable through the API)
create or replace function public._play_ms(p_at timestamptz) returns bigint
language sql immutable set search_path = '' as $$ select (extract(epoch from p_at) * 1000)::bigint $$;

-- allowed time controls: no clock, or 1..90 minutes (whole minutes) + 0..60 s per move
create or replace function public._play_tc_ok(p_base integer, p_inc integer) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce((p_base = 0 and p_inc = 0) or (p_base between 60 and 5400 and p_base % 60 = 0 and p_inc between 0 and 60), false)
$$;

-- a game accepts moves while it is live and not older than 12 hours
create or replace function public._play_open(p_status text, p_started timestamptz) returns boolean
language sql stable set search_path = '' as $$ select p_status = 'live' and p_started > now() - interval '12 hours' $$;

-- an invitation waits 30 minutes
create or replace function public._play_invite_open(p_status text, p_created timestamptz) returns boolean
language sql stable set search_path = '' as $$ select p_status = 'invited' and p_created > now() - interval '30 minutes' $$;

-- The caller's side in a game: 'w' | 'b' | null (not a player).
create or replace function public._play_side(p_white uuid, p_black uuid, p_coach uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_sid uuid := public.my_student_id(); v_coach boolean := p_coach = auth.uid() and public.is_coach();
begin
  if auth.uid() is null then return null; end if;
  if v_sid is not null and v_sid = p_white then return 'w'; end if;
  if v_sid is not null and v_sid = p_black then return 'b'; end if;
  if v_coach and p_white is null then return 'w'; end if;
  if v_coach and p_black is null then return 'b'; end if;
  return null;
end $$;

-- Can p_side still checkmate by material? false: a bare king, or one knight / bishop against a bare king.
-- (Used when the opponent runs out of time: then the game is drawn instead of lost.)
create or replace function public._play_can_mate(p_fen text, p_side text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare b text := split_part(coalesce(p_fen, ''), ' ', 1); v_mine text; v_theirs text;
begin
  if p_side = 'w' then v_mine := regexp_replace(b, '[^PNBRQ]', '', 'g'); v_theirs := regexp_replace(b, '[^pnbrq]', '', 'g');
  else v_mine := regexp_replace(b, '[^pnbrq]', '', 'g'); v_theirs := regexp_replace(b, '[^PNBRQ]', '', 'g'); end if;
  if v_mine = '' then return false; end if;
  if char_length(v_mine) = 1 and lower(v_mine) in ('n', 'b') and v_theirs = '' then return false; end if;
  return true;
end $$;

create or replace function public._play_movetext(p_sans text[]) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(case when t.i % 2 = 1 then ((t.i + 1) / 2)::text || '. ' || t.s else t.s end, ' ' order by t.i), '')
    from unnest(coalesce(p_sans, '{}')) with ordinality as t(s, i)
$$;

create or replace function public._play_name(p_sid uuid, p_coach uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p_sid is null then coalesce((select c.display_name from public.coaches c where c.user_id = p_coach), 'Тренер')
              else coalesce((select s.nick from public.students s where s.id = p_sid), '?') end
$$;

-- A finished game goes into student_games of each student who played it (at most 300 per student).
create or replace function public._play_store(p_game uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  g public.play_games%rowtype;
  v_event text;
  v_moves text;
  v_side record;
begin
  select * into g from public.play_games where id = p_game;
  if not found or g.status <> 'over' then return; end if;
  if g.kind = 'room' then
    v_event := left('Игровой зал' || coalesce(nullif(' · ' || (select h.title from public.play_halls h where h.id = g.hall_id), ' · '), ''), 80);
  else
    v_event := 'Партия с тренером';
  end if;
  v_moves := left(public._play_movetext(g.sans), 20000);
  for v_side in
    select g.white_sid as sid, 'w'::text as color, g.id as row_id, public._play_name(g.black_sid, g.coach_id) as opp
    union all
    select g.black_sid, 'b', case when g.kind = 'room' then md5(g.id::text || ':b')::uuid else g.id end, public._play_name(g.white_sid, g.coach_id)
  loop
    continue when v_side.sid is null;
    continue when exists (select 1 from public.student_games x where x.id = v_side.row_id);
    continue when (select count(*) from public.student_games x where x.student_id = v_side.sid) >= 300;
    insert into public.student_games (id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, source)
    values (v_side.row_id, v_side.sid, g.start_fen, v_moves, left(v_side.opp, 60), v_event, g.result, v_side.color, (now() at time zone 'utc')::date, now(), now(), g.kind)
    on conflict (id) do nothing;
  end loop;
end $$;

-- Ends a live game (once) and stores it for the students. The clock of the side to move stops at
-- the time it really had (never below zero), so a finished game shows the final clocks.
create or replace function public._play_finish(p_game uuid, p_result text, p_reason text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare v_used bigint;
begin
  select public._play_ms(now()) - public._play_ms(g.last_move_at) into v_used from public.play_games g where g.id = p_game;
  update public.play_games g set status = 'over', result = p_result, reason = p_reason, ended_at = now(), draw_offer = null,
         white_ms = case when g.base_s > 0 and cardinality(g.moves) % 2 = 0 then greatest(0, g.white_ms - coalesce(v_used, 0)) else g.white_ms end,
         black_ms = case when g.base_s > 0 and cardinality(g.moves) % 2 = 1 then greatest(0, g.black_ms - coalesce(v_used, 0)) else g.black_ms end,
         last_move_at = now()
   where g.id = p_game and g.status = 'live';
  if not found then return false; end if;
  perform public._play_store(p_game);
  return true;
end $$;

-- The side to move ran out of time (server clock)? Then the game ends: the opponent wins, or a draw
-- if the opponent cannot checkmate by material. Returns true if the game was ended by this call.
create or replace function public._play_check_flag(p_game uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_turn text; v_left bigint; v_win text;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found or g.status <> 'live' or g.base_s = 0 or g.last_move_at is null then return false; end if;
  v_turn := case when cardinality(g.moves) % 2 = 0 then 'w' else 'b' end;
  v_left := case when v_turn = 'w' then g.white_ms else g.black_ms end - (public._play_ms(now()) - public._play_ms(g.last_move_at));
  if v_left > 0 then return false; end if;
  v_win := case when v_turn = 'w' then 'b' else 'w' end;
  if public._play_can_mate(g.fen, v_win) then
    return public._play_finish(g.id, case when v_win = 'w' then '1-0' else '0-1' end, 'flag');
  end if;
  return public._play_finish(g.id, '1/2-1/2', 'flag_draw');
end $$;

-- Old rows of this coach (the games themselves are kept in student_games).
create or replace function public._play_tidy() returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.play_games where coach_id = auth.uid() and created_at < now() - interval '30 days';
  delete from public.play_halls h where h.coach_id = auth.uid() and h.created_at < now() - interval '30 days'
     and not exists (select 1 from public.play_games g where g.hall_id = h.id);
$$;

-- ------------------------------------------------------------------ coach: challenge a student
-- p_color: the STUDENT's colour 'w' | 'b' | 'r' (random). p_base seconds, p_inc seconds per move.
create or replace function public.play_challenge(p_student uuid, p_color text, p_base integer, p_inc integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_color text; v_id uuid;
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  if not public.owns_student(p_student) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_tc_ok(p_base, p_inc) then return jsonb_build_object('ok', false, 'error', 'bad_time'); end if;
  v_color := case when p_color in ('w', 'b') then p_color when random() < 0.5 then 'w' else 'b' end;
  perform public._play_tidy();
  -- one pending invitation per student: a new one replaces it
  update public.play_games set status = 'cancelled', ended_at = now()
   where coach_id = auth.uid() and status = 'invited' and (white_sid = p_student or black_sid = p_student);
  if (select count(*) from public.play_games where coach_id = auth.uid() and status in ('invited', 'live')
        and created_at > now() - interval '12 hours') >= 60 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.play_games (coach_id, kind, white_sid, black_sid, base_s, inc_s)
  values (auth.uid(), 'coach', case when v_color = 'w' then p_student end, case when v_color = 'b' then p_student end, p_base, p_inc)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'game_id', v_id, 'student_color', v_color);
end $$;

-- coach: take back an invitation that was not accepted yet
create or replace function public.play_cancel(p_game uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.play_games set status = 'cancelled', ended_at = now()
   where id = p_game and coach_id = auth.uid() and public.is_coach() and status = 'invited';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- student: accept or decline the coach's invitation. Accepted: the game starts, white's clock runs.
create or replace function public.play_respond(p_game uuid, p_accept boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_sid uuid := public.my_student_id();
begin
  if v_sid is null then return jsonb_build_object('ok', false, 'error', 'not_a_student'); end if;
  select * into g from public.play_games where id = p_game and kind = 'coach' and (white_sid = v_sid or black_sid = v_sid) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_invite_open(g.status, g.created_at) then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if not coalesce(p_accept, false) then
    update public.play_games set status = 'declined', ended_at = now() where id = g.id;
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;
  update public.play_games set status = 'live', started_at = now(), last_move_at = now(),
         white_ms = case when base_s > 0 then base_s * 1000 end, black_ms = case when base_s > 0 then base_s * 1000 end
   where id = g.id;
  return jsonb_build_object('ok', true, 'status', 'live', 'game_id', g.id);
end $$;

-- ------------------------------------------------------------------ coach: the playing hall
-- p_pairs: [{"w": student id, "b": student id}, ...] (1..15 pairs, every student once).
-- p_bye: the student who does not play (odd number), p_bye_mode 'rest' | 'engine'.
-- All games start at once (white's clocks run).
create or replace function public.play_start_hall(p_title text, p_base integer, p_inc integer, p_pairs jsonb, p_bye uuid default null, p_bye_mode text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_hall uuid;
  v_ids uuid[] := '{}';
  v_pair jsonb;
  v_w uuid;
  v_b uuid;
  v_games jsonb := '[]'::jsonb;
  v_gid uuid;
  v_board smallint := 0;
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  if not public._play_tc_ok(p_base, p_inc) then return jsonb_build_object('ok', false, 'error', 'bad_time'); end if;
  if jsonb_typeof(p_pairs) <> 'array' or jsonb_array_length(p_pairs) < 1 or jsonb_array_length(p_pairs) > 15 then
    return jsonb_build_object('ok', false, 'error', 'bad_pairs');
  end if;
  for v_pair in select x from jsonb_array_elements(p_pairs) as t(x) loop
    if jsonb_typeof(v_pair) <> 'object'
       or coalesce(v_pair ->> 'w', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(v_pair ->> 'b', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return jsonb_build_object('ok', false, 'error', 'bad_pairs');
    end if;
    v_ids := v_ids || (v_pair ->> 'w')::uuid || (v_pair ->> 'b')::uuid;
  end loop;
  if p_bye is not null then v_ids := v_ids || p_bye; end if;
  -- every student once, and only this coach's students
  if (select count(distinct x) from unnest(v_ids) as x) <> cardinality(v_ids) then return jsonb_build_object('ok', false, 'error', 'twice'); end if;
  if exists (select 1 from unnest(v_ids) as x where not public.owns_student(x)) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public._play_tidy();
  if (select count(*) from public.play_games where coach_id = auth.uid() and status in ('invited', 'live')
        and created_at > now() - interval '12 hours') + jsonb_array_length(p_pairs) > 60 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.play_halls (coach_id, title, base_s, inc_s, bye_sid, bye_mode)
  values (auth.uid(), left(btrim(regexp_replace(coalesce(p_title, ''), '[[:cntrl:]]', ' ', 'g')), 80), p_base, p_inc, p_bye,
          case when p_bye is null then null when p_bye_mode = 'engine' then 'engine' else 'rest' end)
  returning id into v_hall;
  for v_pair in select x from jsonb_array_elements(p_pairs) as t(x) loop
    v_w := (v_pair ->> 'w')::uuid; v_b := (v_pair ->> 'b')::uuid; v_board := v_board + 1;
    insert into public.play_games (coach_id, hall_id, kind, white_sid, black_sid, status, base_s, inc_s, started_at, last_move_at, white_ms, black_ms, board)
    values (auth.uid(), v_hall, 'room', v_w, v_b, 'live', p_base, p_inc, now(), now(),
            case when p_base > 0 then p_base * 1000 end, case when p_base > 0 then p_base * 1000 end, v_board)
    returning id into v_gid;
    v_games := v_games || jsonb_build_object('id', v_gid, 'w', v_w, 'b', v_b);
  end loop;
  return jsonb_build_object('ok', true, 'hall_id', v_hall, 'games', v_games);
end $$;

-- ------------------------------------------------------------------ playing
-- One move by the player whose turn it is. p_ply = number of moves already played (must match).
-- p_uci 'e2e4' / 'e7e8q', p_san as shown, p_fen the position after the move, p_end when the move
-- ends the game: 'mate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty'.
-- Clock: the server subtracts the time since the previous move (its own now()) and adds the increment.
create or replace function public.play_move(p_game uuid, p_ply integer, p_uci text, p_san text, p_fen text, p_end text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  g public.play_games%rowtype;
  v_side text;
  v_turn text;
  v_used bigint;
  v_left bigint;
  v_w bigint;
  v_b bigint;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  v_turn := case when cardinality(g.moves) % 2 = 0 then 'w' else 'b' end;
  if v_side <> v_turn then return jsonb_build_object('ok', false, 'error', 'not_your_turn'); end if;
  if p_ply is distinct from cardinality(g.moves) then return jsonb_build_object('ok', false, 'error', 'bad_ply', 'ply', cardinality(g.moves)); end if;
  if coalesce(p_uci, '') !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' or coalesce(p_san, '') !~ '^[A-Za-z0-9+#=x-]{2,10}$'
     or coalesce(p_fen, '') !~ '^[1-8pnbrqkPNBRQK/]{15,71} [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) [0-9]{1,3} [0-9]{1,4}$'
     or split_part(p_fen, ' ', 2) = v_turn
     or (p_end is not null and p_end not in ('mate', 'stalemate', 'insufficient', 'repetition', 'fifty')) then
    return jsonb_build_object('ok', false, 'error', 'bad_move');
  end if;
  if cardinality(g.moves) >= 600 then return jsonb_build_object('ok', false, 'error', 'too_long'); end if;
  v_w := g.white_ms; v_b := g.black_ms;
  if g.base_s > 0 then
    v_used := public._play_ms(now()) - public._play_ms(g.last_move_at);
    v_left := case when v_turn = 'w' then g.white_ms else g.black_ms end - v_used;
    if v_left <= 0 then
      perform public._play_check_flag(g.id);
      return jsonb_build_object('ok', false, 'error', 'flag');
    end if;
    if v_turn = 'w' then v_w := v_left + g.inc_s * 1000; else v_b := v_left + g.inc_s * 1000; end if;
  end if;
  update public.play_games
     set moves = moves || p_uci, sans = sans || p_san, fen = p_fen, white_ms = v_w, black_ms = v_b, last_move_at = now(),
         -- a move answers an open draw offer of the opponent with «no»; the mover's own offer stays
         draw_offer = case when draw_offer = v_turn then draw_offer else null end
   where id = g.id;
  if p_end = 'mate' then perform public._play_finish(g.id, case when v_turn = 'w' then '1-0' else '0-1' end, 'mate');
  elsif p_end is not null then perform public._play_finish(g.id, '1/2-1/2', p_end);
  end if;
  return jsonb_build_object('ok', true, 'ply', cardinality(g.moves) + 1, 'white_ms', v_w, 'black_ms', v_b, 'at_ms', public._play_ms(now()));
end $$;

-- Either player (or the coach watching) asks the server to check the clock of the side to move.
create or replace function public.play_flag(p_game uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype;
begin
  select * into g from public.play_games where id = p_game;
  if not found or (public._play_side(g.white_sid, g.black_sid, g.coach_id) is null and not (g.coach_id = auth.uid() and public.is_coach())) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'ended', public._play_check_flag(g.id));
end $$;

create or replace function public.play_resign(p_game uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_side text;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  -- time ran out before the resignation: the flag decides
  if public._play_check_flag(g.id) then return jsonb_build_object('ok', false, 'error', 'flag'); end if;
  perform public._play_finish(g.id, case when v_side = 'w' then '0-1' else '1-0' end, 'resign');
  return jsonb_build_object('ok', true);
end $$;

-- p_action: 'offer' | 'accept' | 'decline'. At most 3 offers per side and game.
create or replace function public.play_draw(p_game uuid, p_action text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_side text; v_other text;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  v_other := case when v_side = 'w' then 'b' else 'w' end;
  if p_action = 'offer' then
    if g.draw_offer = v_other then return jsonb_build_object('ok', false, 'error', 'answer_first'); end if;
    if g.draw_offer = v_side then return jsonb_build_object('ok', true); end if;
    if (case when v_side = 'w' then g.w_offers else g.b_offers end) >= 3 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
    update public.play_games set draw_offer = v_side,
           w_offers = w_offers + case when v_side = 'w' then 1 else 0 end, b_offers = b_offers + case when v_side = 'b' then 1 else 0 end
     where id = g.id;
    return jsonb_build_object('ok', true);
  elsif p_action = 'accept' then
    if g.draw_offer is distinct from v_other then return jsonb_build_object('ok', false, 'error', 'no_offer'); end if;
    if public._play_check_flag(g.id) then return jsonb_build_object('ok', false, 'error', 'flag'); end if;
    perform public._play_finish(g.id, '1/2-1/2', 'agreed');
    return jsonb_build_object('ok', true);
  elsif p_action = 'decline' then
    update public.play_games set draw_offer = null where id = g.id and draw_offer = v_other;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'error', 'bad_action');
end $$;

-- One game with everything the players' apps need (null: no such game, or not yours).
-- Names: the nicks of the two players (the coach's display name for the coach's side).
create or replace function public.play_get(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_side text;
begin
  select * into g from public.play_games where id = p_game;
  if not found then return null; end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null and not (g.coach_id = auth.uid() and public.is_coach()) then return null; end if;
  return jsonb_build_object(
    'id', g.id, 'kind', g.kind, 'hall_id', g.hall_id, 'status', g.status,
    'live', public._play_open(g.status, g.started_at), 'result', g.result, 'reason', g.reason,
    'base_s', g.base_s, 'inc_s', g.inc_s, 'start_fen', g.start_fen, 'fen', g.fen,
    'moves', to_jsonb(g.moves), 'sans', to_jsonb(g.sans),
    'white_ms', g.white_ms, 'black_ms', g.black_ms, 'last_move_ms', public._play_ms(g.last_move_at),
    'draw_offer', g.draw_offer, 'my_side', v_side,
    'white_name', public._play_name(g.white_sid, g.coach_id), 'black_name', public._play_name(g.black_sid, g.coach_id),
    'started_ms', public._play_ms(g.started_at), 'now_ms', public._play_ms(now()));
end $$;

-- What the caller has to play or watch now.
--   student: invitations of the own coach (30 minutes), own live games, the hall where the student rests
--   coach: own invitations (last 30 minutes), own live games against students, halls of the last 12 hours
create or replace function public.my_play() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sid uuid := public.my_student_id();
begin
  if v_sid is not null then
    return jsonb_build_object('role', 'student', 'now_ms', public._play_ms(now()),
      'invites', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'color', case when g.white_sid = v_sid then 'w' else 'b' end,
            'base_s', g.base_s, 'inc_s', g.inc_s, 'coach_name', public._play_name(null, g.coach_id), 'created_ms', public._play_ms(g.created_at)) order by g.created_at desc)
          from public.play_games g where (g.white_sid = v_sid or g.black_sid = v_sid) and public._play_invite_open(g.status, g.created_at)), '[]'::jsonb),
      'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'hall_id', g.hall_id, 'color', case when g.white_sid = v_sid then 'w' else 'b' end,
            'opponent', case when g.white_sid = v_sid then public._play_name(g.black_sid, g.coach_id) else public._play_name(g.white_sid, g.coach_id) end,
            'base_s', g.base_s, 'inc_s', g.inc_s, 'started_ms', public._play_ms(g.started_at)) order by g.started_at desc)
          from public.play_games g where (g.white_sid = v_sid or g.black_sid = v_sid) and public._play_open(g.status, g.started_at)), '[]'::jsonb),
      'bye', (select jsonb_build_object('hall_id', h.id, 'mode', h.bye_mode, 'title', h.title, 'created_ms', public._play_ms(h.created_at))
                from public.play_halls h where h.bye_sid = v_sid and h.created_at > now() - interval '3 hours' order by h.created_at desc limit 1));
  end if;
  if not public.is_coach() then return null; end if;
  return jsonb_build_object('role', 'coach', 'now_ms', public._play_ms(now()),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'status', g.status, 'student_id', coalesce(g.white_sid, g.black_sid),
          'nick', public._play_name(coalesce(g.white_sid, g.black_sid), g.coach_id), 'student_color', case when g.white_sid is null then 'b' else 'w' end,
          'base_s', g.base_s, 'inc_s', g.inc_s, 'created_ms', public._play_ms(g.created_at)) order by g.created_at desc)
        from public.play_games g where g.coach_id = auth.uid() and g.kind = 'coach' and g.status in ('invited', 'declined', 'cancelled')
         and g.created_at > now() - interval '30 minutes'), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'color', case when g.white_sid is null then 'w' else 'b' end,
          'opponent', public._play_name(coalesce(g.white_sid, g.black_sid), g.coach_id), 'base_s', g.base_s, 'inc_s', g.inc_s, 'started_ms', public._play_ms(g.started_at)) order by g.started_at desc)
        from public.play_games g where g.coach_id = auth.uid() and g.kind = 'coach' and public._play_open(g.status, g.started_at)), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'base_s', h.base_s, 'inc_s', h.inc_s, 'created_ms', public._play_ms(h.created_at),
          'bye', case when h.bye_sid is null then null else jsonb_build_object('name', public._play_name(h.bye_sid, h.coach_id), 'mode', h.bye_mode) end,
          'games', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'white_name', public._play_name(g.white_sid, g.coach_id), 'black_name', public._play_name(g.black_sid, g.coach_id),
                'white_sid', g.white_sid, 'black_sid', g.black_sid,
                'status', g.status, 'live', public._play_open(g.status, g.started_at), 'result', g.result, 'reason', g.reason, 'ply', cardinality(g.moves), 'fen', g.fen,
                'last', g.moves[cardinality(g.moves)], 'white_ms', g.white_ms, 'black_ms', g.black_ms, 'last_move_ms', public._play_ms(g.last_move_at), 'draw_offer', g.draw_offer, 'board', g.board) order by g.board, g.created_at, g.id)
              from public.play_games g where g.hall_id = h.id), '[]'::jsonb)) order by h.created_at desc)
        from public.play_halls h where h.coach_id = auth.uid() and h.created_at > now() - interval '12 hours'), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------ Realtime: play:<game id>
-- Players read and send (broadcast and presence); the coach of the game only reads (watching).
create or replace function public.play_topic_ok(p_topic text, p_extension text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_m text[]; g public.play_games%rowtype; v_side text;
begin
  if auth.uid() is null or p_topic is null then return false; end if;
  v_m := regexp_match(p_topic, '^play:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if v_m is null then return false; end if;
  select * into g from public.play_games where id = v_m[1]::uuid;
  if not found or g.status not in ('live', 'over') or g.started_at is null or g.started_at < now() - interval '12 hours' then return false; end if;
  if p_extension not in ('broadcast', 'presence') then return false; end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is not null then return true; end if;
  return not coalesce(p_write, true) and g.coach_id = auth.uid() and public.is_coach();
end $$;

drop policy if exists play_members_receive on realtime.messages;
create policy play_members_receive on realtime.messages for select to authenticated
  using (public.play_topic_ok((select realtime.topic()), realtime.messages.extension, false));
drop policy if exists play_members_send on realtime.messages;
create policy play_members_send on realtime.messages for insert to authenticated
  with check (public.play_topic_ok((select realtime.topic()), realtime.messages.extension, true));

-- ------------------------------------------------------------------ privileges
revoke execute on function public._play_ms(timestamptz), public._play_tc_ok(integer, integer), public._play_open(text, timestamptz),
  public._play_invite_open(text, timestamptz), public._play_side(uuid, uuid, uuid), public._play_can_mate(text, text),
  public._play_movetext(text[]), public._play_name(uuid, uuid), public._play_store(uuid), public._play_finish(uuid, text, text),
  public._play_check_flag(uuid), public._play_tidy()
  from public, anon, authenticated;
revoke execute on function public.play_challenge(uuid, text, integer, integer), public.play_cancel(uuid), public.play_respond(uuid, boolean),
  public.play_start_hall(text, integer, integer, jsonb, uuid, text), public.play_move(uuid, integer, text, text, text, text),
  public.play_flag(uuid), public.play_resign(uuid), public.play_draw(uuid, text), public.play_get(uuid), public.my_play(),
  public.play_topic_ok(text, text, boolean)
  from public, anon;
grant execute on function public.play_challenge(uuid, text, integer, integer), public.play_cancel(uuid), public.play_respond(uuid, boolean),
  public.play_start_hall(text, integer, integer, jsonb, uuid, text), public.play_move(uuid, integer, text, text, text, text),
  public.play_flag(uuid), public.play_resign(uuid), public.play_draw(uuid, text), public.play_get(uuid), public.my_play(),
  public.play_topic_ok(text, text, boolean)
  to authenticated;
