-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Данные не удаляются: добавляется консультационная игра (команда против команды) в «Играть».
-- Файл можно выполнить повторно. Если позже ещё раз выполните файлы «Играть», «возврат хода» или
-- «режимы партии», после них выполните и этот.
-- Внизу появится одна строка: «Консультационная игра: готово».
-- =====================================================================================
--
-- «Консультационная игра»: two teams play one common game. Each team has a captain (chosen by the coach):
-- only the captains move. A team talks (by voice) over its own trial board; the other team cannot read it.
-- When the side to move has 5 minutes left, the common game is divided: every pair (seat 1 with seat 1, …)
-- goes on alone from the same position with the same clocks. With an odd number the last student goes on
-- against the coach or the engine (on the student's device; the moves are checked here).
-- The common game is an ordinary row of play_games between the two captains, so moves, draws, resignation
-- and the rules are the existing functions. The boards after the division are an ordinary playing hall.
-- Idempotent. Needs 20270101000001_play_modes.sql and 20261227000001_move_check.sql.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'play_games' and column_name = 'mode')
     or to_regprocedure('public._chess_move(text, text)') is null then
    raise exception 'Сначала запустите 20270101000001_play_modes.sql (режимы партии) и 20261227000001_move_check.sql (проверка ходов)';
  end if;
end $$;

create table if not exists public.play_consults (
  id uuid primary key default gen_random_uuid(),
  coach_id uuid not null references public.coaches (user_id) on delete cascade,
  title text not null default '' check (char_length(title) <= 80),
  base_s integer not null check (base_s between 600 and 5400),
  game_id uuid not null unique references public.play_games (id) on delete cascade,
  hall_id uuid references public.play_halls (id) on delete set null, -- the boards after the division
  solo_mode text check (solo_mode is null or solo_mode in ('coach', 'engine')),
  solo_level smallint check (solo_level is null or solo_level between 1 and 8),
  -- the trial boards: moves from the position after p_ply moves of the common game
  w_line text[] not null default '{}' check (cardinality(w_line) <= 60),
  b_line text[] not null default '{}' check (cardinality(b_line) <= 60),
  w_ply integer not null default 0,
  b_ply integer not null default 0,
  w_rev integer not null default 0,
  b_rev integer not null default 0,
  -- the student without a pair against the engine
  e_sid uuid references public.students (id) on delete set null,
  e_moves text[] not null default '{}' check (cardinality(e_moves) <= 600),
  e_sans text[] not null default '{}',
  e_fen text,
  e_white_ms bigint,
  e_black_ms bigint,
  e_result text not null default '*' check (e_result in ('*', '1-0', '0-1', '1/2-1/2')),
  e_reason text,
  created_at timestamptz not null default now(),
  split_at timestamptz
);
create index if not exists play_consults_coach_idx on public.play_consults (coach_id, created_at);
create table if not exists public.play_consult_members (
  consult_id uuid not null references public.play_consults (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  side text not null check (side in ('w', 'b')),
  seat smallint not null check (seat between 1 and 8),
  primary key (consult_id, student_id),
  unique (consult_id, side, seat)
);
create index if not exists play_consult_members_student_idx on public.play_consult_members (student_id);
alter table public.play_consults enable row level security;
alter table public.play_consult_members enable row level security;
-- no policies and no grants: only the functions below read and write
revoke all on public.play_consults, public.play_consult_members from public, anon, authenticated;

-- ------------------------------------------------------------------ helpers (not callable through the API)
-- The caller's team in the common game: 'w' | 'b' | null.
create or replace function public._consult_side(p_game uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.side from public.play_consults c join public.play_consult_members m on m.consult_id = c.id
   where c.game_id = p_game and m.student_id = public.my_student_id()
$$;

-- The common game ended by itself (mate, a draw, resignation): every member gets it.
create or replace function public._consult_store(p_game uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; c public.play_consults%rowtype; m record;
begin
  select * into g from public.play_games where id = p_game;
  select * into c from public.play_consults where game_id = p_game;
  if c.id is null or g.status <> 'over' or g.result = '*' then return; end if;
  for m in select x.student_id, x.side from public.play_consult_members x where x.consult_id = c.id loop
    continue when (select count(*) from public.student_games x where x.student_id = m.student_id) >= 300;
    insert into public.student_games (id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, source)
    values (md5(g.id::text || m.student_id::text)::uuid, m.student_id, g.start_fen, left(public._play_movetext(g.sans), 20000),
            left(public._play_name(case when m.side = 'w' then g.black_sid else g.white_sid end, g.coach_id) || ' и команда', 60),
            left('Консультационная игра' || case when c.title = '' then '' else ' · ' || c.title end, 80), g.result, m.side,
            (now() at time zone 'utc')::date, now(), now(), 'room')
    on conflict (id) do nothing;
  end loop;
end $$;

-- ------------------------------------------------------------------ changed functions of «Играть»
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
  if exists (select 1 from public.play_consults c where c.game_id = g.id) then perform public._consult_store(g.id); return; end if;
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

create or replace function public._play_check_flag(p_game uuid) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_turn text; v_left bigint; v_win text;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found or g.status <> 'live' or g.base_s = 0 or g.last_move_at is null then return false; end if;
  -- the common game of two teams never ends on time: at 5 minutes it is divided (consult_split)
  if exists (select 1 from public.play_consults c where c.game_id = g.id) then return false; end if;
  v_turn := case when cardinality(g.moves) % 2 = 0 then 'w' else 'b' end;
  v_left := case when v_turn = 'w' then g.white_ms else g.black_ms end - (public._play_ms(now()) - public._play_ms(g.last_move_at));
  if v_left > 0 then return false; end if;
  v_win := case when v_turn = 'w' then 'b' else 'w' end;
  if public._play_can_mate(g.fen, v_win) then
    return public._play_finish(g.id, case when v_win = 'w' then '1-0' else '0-1' end, 'flag');
  end if;
  return public._play_finish(g.id, '1/2-1/2', 'flag_draw');
end $$;

-- as in 20270101000001, plus: the whole team reads the common game
create or replace function public.play_get(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_side text; v_open boolean; v_team boolean;
begin
  select * into g from public.play_games where id = p_game;
  if not found then return null; end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  v_team := exists (select 1 from public.play_consults c where c.game_id = g.id);
  if v_side is null and public._consult_side(g.id) is null and not (g.coach_id = auth.uid() and public.is_coach()) then return null; end if;
  v_open := public._play_tb_open(g.tb_by, g.tb_at);
  return jsonb_build_object(
    'id', g.id, 'kind', g.kind, 'hall_id', g.hall_id, 'status', g.status,
    'live', public._play_open(g.status, g.started_at), 'result', g.result, 'reason', g.reason,
    'base_s', g.base_s, 'inc_s', g.inc_s, 'start_fen', g.start_fen, 'fen', g.fen,
    'moves', to_jsonb(g.moves), 'sans', to_jsonb(g.sans),
    'white_ms', g.white_ms, 'black_ms', g.black_ms, 'last_move_ms', public._play_ms(g.last_move_at),
    'draw_offer', g.draw_offer, 'my_side', v_side,
    'white_name', public._play_name(g.white_sid, g.coach_id) || case when v_team then ' и команда' else '' end,
    'black_name', public._play_name(g.black_sid, g.coach_id) || case when v_team then ' и команда' else '' end,
    'started_ms', public._play_ms(g.started_at), 'now_ms', public._play_ms(now()),
    'tb_ok', not v_team, 'tb_by', case when v_open then g.tb_by end,
    'tb_left_ms', case when v_open then greatest(0, 60000 - (public._play_ms(now()) - public._play_ms(g.tb_at))) else 0 end,
    'tb_wait_ms', case when g.tb_wait_until is not null and g.tb_wait_until > now() then public._play_ms(g.tb_wait_until) - public._play_ms(now()) else 0 end,
    'tb_w', g.w_tbs, 'tb_b', g.b_tbs, 'mode', g.mode);
end $$;

create or replace function public.play_topic_ok(p_topic text, p_extension text, p_write boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_m text[]; g public.play_games%rowtype; v_side text;
begin
  if auth.uid() is null or p_topic is null then return false; end if;
  v_m := regexp_match(p_topic, '^play:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::([wb]))?$');
  if v_m is null then return false; end if;
  select * into g from public.play_games where id = v_m[1]::uuid;
  if not found or g.status not in ('live', 'over') or g.started_at is null or g.started_at < now() - interval '12 hours' then return false; end if;
  if p_extension not in ('broadcast', 'presence') then return false; end if;
  -- play:<game>:w | :b  the trial board of a team: the team reads and sends, the coach only reads, the other team nothing
  if v_m[2] is not null then
    if not exists (select 1 from public.play_consults c where c.game_id = g.id) then return false; end if;
    return public._consult_side(g.id) is not distinct from v_m[2] or (not coalesce(p_write, true) and g.coach_id = auth.uid() and public.is_coach());
  end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is not null then return true; end if;
  -- the team reads the common game; only its captain moves
  if public._consult_side(g.id) is not null then return not coalesce(p_write, true); end if;
  return not coalesce(p_write, true) and g.coach_id = auth.uid() and public.is_coach();
end $$;

-- ------------------------------------------------------------------ coach: start, captain, stop
-- p_white / p_black: student ids in the order of the seats (seat 1 plays seat 1 after the division).
create or replace function public.consult_start(p_title text, p_base integer, p_white jsonb, p_black jsonb, p_white_cap uuid, p_black_cap uuid, p_solo_mode text default null, p_solo_level integer default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_w uuid[]; v_b uuid[]; v_all uuid[]; v_game uuid; v_id uuid; v_odd boolean;
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  if p_base is null or p_base not between 600 and 5400 or p_base % 60 <> 0 then return jsonb_build_object('ok', false, 'error', 'bad_time'); end if;
  if jsonb_typeof(p_white) is distinct from 'array' or jsonb_typeof(p_black) is distinct from 'array'
     or jsonb_array_length(p_white) not between 1 and 8 or jsonb_array_length(p_black) not between 1 and 8 then
    return jsonb_build_object('ok', false, 'error', 'bad_teams');
  end if;
  if exists (select 1 from jsonb_array_elements_text(p_white || p_black) as t(x) where coalesce(t.x, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    return jsonb_build_object('ok', false, 'error', 'bad_teams');
  end if;
  select array_agg(t.x::uuid order by t.i) into v_w from jsonb_array_elements_text(p_white) with ordinality as t(x, i);
  select array_agg(t.x::uuid order by t.i) into v_b from jsonb_array_elements_text(p_black) with ordinality as t(x, i);
  v_all := v_w || v_b;
  if cardinality(v_all) < 3 or abs(cardinality(v_w) - cardinality(v_b)) > 1 then return jsonb_build_object('ok', false, 'error', 'bad_teams'); end if;
  if (select count(distinct x) from unnest(v_all) as x) <> cardinality(v_all) then return jsonb_build_object('ok', false, 'error', 'twice'); end if;
  if exists (select 1 from unnest(v_all) as x where not public.owns_student(x)) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_white_cap is null or p_black_cap is null or not p_white_cap = any (v_w) or not p_black_cap = any (v_b) then return jsonb_build_object('ok', false, 'error', 'bad_captain'); end if;
  v_odd := cardinality(v_w) <> cardinality(v_b);
  if v_odd and (p_solo_mode is null or p_solo_mode not in ('coach', 'engine') or (p_solo_mode = 'engine' and coalesce(p_solo_level, 0) not between 1 and 8)) then
    return jsonb_build_object('ok', false, 'error', 'bad_solo');
  end if;
  perform public._play_tidy();
  if (select count(*) from public.play_games where coach_id = auth.uid() and status in ('invited', 'live') and created_at > now() - interval '12 hours') + 8 > 60 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  insert into public.play_games (coach_id, kind, white_sid, black_sid, status, base_s, inc_s, started_at, last_move_at, white_ms, black_ms)
  values (auth.uid(), 'room', p_white_cap, p_black_cap, 'live', p_base, 0, now(), now(), p_base * 1000, p_base * 1000) returning id into v_game;
  insert into public.play_consults (coach_id, title, base_s, game_id, solo_mode, solo_level)
  values (auth.uid(), left(btrim(regexp_replace(coalesce(p_title, ''), '[[:cntrl:]]', ' ', 'g')), 60), p_base, v_game,
          case when v_odd then p_solo_mode end, case when v_odd and p_solo_mode = 'engine' then p_solo_level end) returning id into v_id;
  insert into public.play_consult_members (consult_id, student_id, side, seat)
  select v_id, t.x, 'w', t.i from unnest(v_w) with ordinality as t(x, i) union all select v_id, t.x, 'b', t.i from unnest(v_b) with ordinality as t(x, i);
  return jsonb_build_object('ok', true, 'id', v_id, 'game_id', v_game);
end $$;

-- Another captain of the same team (the captain lost the connection).
create or replace function public.consult_captain(p_consult uuid, p_student uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.play_consults%rowtype; v_side text; v_n integer;
begin
  select * into c from public.play_consults where id = p_consult;
  if c.id is null or c.coach_id is distinct from auth.uid() or not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select m.side into v_side from public.play_consult_members m where m.consult_id = c.id and m.student_id = p_student;
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update public.play_games g set white_sid = case when v_side = 'w' then p_student else g.white_sid end, black_sid = case when v_side = 'b' then p_student else g.black_sid end
   where g.id = c.game_id and public._play_open(g.status, g.started_at);
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- The coach stops the common game: no result, nothing is stored.
create or replace function public.consult_close(p_consult uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.play_games g set status = 'over', ended_at = now(), draw_offer = null
    from public.play_consults c where c.id = p_consult and g.id = c.game_id and c.coach_id = auth.uid() and public.is_coach() and g.status = 'live';
  return jsonb_build_object('ok', found);
end $$;

-- ------------------------------------------------------------------ the team's trial board
-- p_line: the moves tried from the position of the common game after p_ply moves. The last one wins.
create or replace function public.consult_trial(p_consult uuid, p_ply integer, p_line jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.play_consults%rowtype; g public.play_games%rowtype; v_side text; v_line text[]; v_rev integer;
begin
  select * into c from public.play_consults where id = p_consult for update;
  if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  v_side := public._consult_side(c.game_id);
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into g from public.play_games where id = c.game_id;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  if p_ply is distinct from cardinality(g.moves) then return jsonb_build_object('ok', false, 'error', 'bad_ply', 'ply', cardinality(g.moves)); end if;
  if jsonb_typeof(p_line) is distinct from 'array' or jsonb_array_length(p_line) > 60
     or exists (select 1 from jsonb_array_elements_text(p_line) as t(x) where coalesce(t.x, '') !~ '^[a-h][1-8][a-h][1-8][qrbn]?$') then
    return jsonb_build_object('ok', false, 'error', 'bad_line');
  end if;
  select coalesce(array_agg(t.x order by t.i), '{}') into v_line from jsonb_array_elements_text(p_line) with ordinality as t(x, i);
  if v_side = 'w' then
    update public.play_consults set w_line = v_line, w_ply = p_ply, w_rev = w_rev + 1 where id = c.id returning w_rev into v_rev;
  else
    update public.play_consults set b_line = v_line, b_ply = p_ply, b_rev = b_rev + 1 where id = c.id returning b_rev into v_rev;
  end if;
  return jsonb_build_object('ok', true, 'rev', v_rev);
end $$;

-- ------------------------------------------------------------------ the division at 5 minutes
-- Any member (or the coach) asks; the server decides by its own clock. Asking again changes nothing.
-- The moment of the division is 5:00 even when the request came a little later.
create or replace function public.consult_split(p_consult uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.play_consults%rowtype; g public.play_games%rowtype; v_hall uuid; v_used bigint; v_w bigint; v_b bigint; n integer; i integer; v_solo record;
  v_split constant bigint := 300000;
begin
  select * into c from public.play_consults where id = p_consult for update;
  if c.id is null or (public._consult_side(c.game_id) is null and not (c.coach_id = auth.uid() and public.is_coach())) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if c.split_at is not null then return jsonb_build_object('ok', true, 'again', true); end if;
  select * into g from public.play_games where id = c.game_id for update;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  v_used := public._play_ms(now()) - public._play_ms(g.last_move_at);
  v_w := g.white_ms - case when cardinality(g.moves) % 2 = 0 then v_used else 0 end;
  v_b := g.black_ms - case when cardinality(g.moves) % 2 = 1 then v_used else 0 end;
  if least(v_w, v_b) > v_split then return jsonb_build_object('ok', false, 'error', 'early', 'left_ms', least(v_w, v_b) - v_split); end if;
  v_w := greatest(v_w, v_split); v_b := greatest(v_b, v_split);

  insert into public.play_halls (coach_id, title, base_s, inc_s) values (c.coach_id, case when c.title = '' then '' else c.title || ' · ' end || 'консультационная', c.base_s, 0) returning id into v_hall;
  select least(count(*) filter (where m.side = 'w'), count(*) filter (where m.side = 'b')) into n from public.play_consult_members m where m.consult_id = c.id;
  for i in 1..n loop
    insert into public.play_games (coach_id, hall_id, kind, white_sid, black_sid, status, base_s, inc_s, start_fen, fen, moves, sans, fen_hist, started_at, last_move_at, white_ms, black_ms, board)
    values (c.coach_id, v_hall, 'room',
      (select m.student_id from public.play_consult_members m where m.consult_id = c.id and m.side = 'w' and m.seat = i),
      (select m.student_id from public.play_consult_members m where m.consult_id = c.id and m.side = 'b' and m.seat = i),
      'live', c.base_s, 0, g.start_fen, g.fen, g.moves, g.sans, g.fen_hist, now(), now(), v_w, v_b, i);
  end loop;
  select m.student_id as sid, m.side into v_solo from public.play_consult_members m where m.consult_id = c.id and m.seat = n + 1;
  if v_solo.sid is not null and c.solo_mode = 'engine' then
    update public.play_consults set e_sid = v_solo.sid, e_moves = g.moves, e_sans = g.sans, e_fen = g.fen, e_white_ms = v_w, e_black_ms = v_b where id = c.id;
  elsif v_solo.sid is not null then
    insert into public.play_games (coach_id, hall_id, kind, white_sid, black_sid, status, base_s, inc_s, start_fen, fen, moves, sans, fen_hist, started_at, last_move_at, white_ms, black_ms, board)
    values (c.coach_id, v_hall, 'coach', case when v_solo.side = 'w' then v_solo.sid end, case when v_solo.side = 'b' then v_solo.sid end,
      'live', c.base_s, 0, g.start_fen, g.fen, g.moves, g.sans, g.fen_hist, now(), now(), v_w, v_b, n + 1);
  end if;
  update public.play_games set status = 'over', ended_at = now(), draw_offer = null, white_ms = v_w, black_ms = v_b, last_move_at = now() where id = g.id;
  update public.play_consults set split_at = now(), hall_id = v_hall where id = c.id;
  return jsonb_build_object('ok', true);
end $$;

-- The game of the student without a pair against the engine, sent from the student's device after every
-- move. The moves are checked; a mate or a draw by the position is decided here. Time and resignation are
-- the device's word (the engine runs there).
create or replace function public.consult_engine(p_consult uuid, p_moves jsonb, p_white_ms bigint, p_black_ms bigint, p_result text default '*', p_reason text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.play_consults%rowtype; v_moves text[]; v_sans text[]; v_fen text; v_m jsonb; i integer; v_side text; v_result text := '*'; v_reason text;
begin
  select * into c from public.play_consults where id = p_consult for update;
  if c.id is null or c.e_sid is null or c.e_sid is distinct from public.my_student_id() then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if c.e_result <> '*' then return jsonb_build_object('ok', true, 'result', c.e_result); end if;
  if c.split_at < now() - interval '12 hours' then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  if jsonb_typeof(p_moves) is distinct from 'array' or jsonb_array_length(p_moves) > 600 then return jsonb_build_object('ok', false, 'error', 'bad_line'); end if;
  select coalesce(array_agg(t.x order by t.i), '{}') into v_moves from jsonb_array_elements_text(p_moves) with ordinality as t(x, i);
  -- a late message with fewer moves changes nothing
  if cardinality(v_moves) < cardinality(c.e_moves) then return jsonb_build_object('ok', true, 'result', '*'); end if;
  if v_moves[1:cardinality(c.e_moves)] is distinct from c.e_moves then return jsonb_build_object('ok', false, 'error', 'bad_line'); end if;
  v_fen := c.e_fen; v_sans := c.e_sans;
  for i in cardinality(c.e_moves) + 1 .. cardinality(v_moves) loop
    v_m := public._chess_move(v_fen, v_moves[i]);
    if v_m is null or v_reason is not null then return jsonb_build_object('ok', false, 'error', 'bad_move'); end if;
    v_fen := v_m ->> 'fen'; v_sans := v_sans || (v_m ->> 'san');
    if v_m ->> 'end' = 'mate' then v_result := case when i % 2 = 1 then '1-0' else '0-1' end; v_reason := 'mate';
    elsif v_m ->> 'end' is not null then v_result := '1/2-1/2'; v_reason := v_m ->> 'end'; end if;
  end loop;
  select m.side into v_side from public.play_consult_members m where m.consult_id = c.id and m.student_id = c.e_sid;
  if v_reason is null and p_reason = 'resign' then v_result := case when v_side = 'w' then '0-1' else '1-0' end; v_reason := 'resign';
  elsif v_reason is null and p_reason = 'flag' and p_result in ('1-0', '0-1') then v_result := p_result; v_reason := 'flag';
  elsif v_reason is null and p_reason in ('flag_draw', 'repetition', 'fifty') then v_result := '1/2-1/2'; v_reason := p_reason; end if;
  update public.play_consults set e_moves = v_moves, e_sans = v_sans, e_fen = v_fen, e_result = v_result, e_reason = v_reason,
         e_white_ms = least(c.e_white_ms, greatest(0, coalesce(p_white_ms, 0))), e_black_ms = least(c.e_black_ms, greatest(0, coalesce(p_black_ms, 0))) where id = c.id;
  return jsonb_build_object('ok', true, 'result', v_result);
end $$;

-- ------------------------------------------------------------------ reading
-- A member sees the members of both teams, the own trial board and the results of all boards; the coach
-- sees both trial boards. The positions of the other boards are not given to students.
create or replace function public.consult_get(p_consult uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.play_consults%rowtype; g public.play_games%rowtype; v_sid uuid := public.my_student_id(); v_side text; v_coach boolean;
begin
  select * into c from public.play_consults where id = p_consult;
  if c.id is null then return null; end if;
  v_coach := c.coach_id = auth.uid() and public.is_coach();
  v_side := public._consult_side(c.game_id);
  if v_side is null and not v_coach then return null; end if;
  select * into g from public.play_games where id = c.game_id;
  return jsonb_build_object('id', c.id, 'title', c.title, 'base_s', c.base_s, 'game_id', c.game_id, 'hall_id', case when v_coach then c.hall_id end,
    'phase', case when c.split_at is not null then 'boards' when public._play_open(g.status, g.started_at) then 'team' else 'over' end,
    'result', g.result, 'side', v_side, 'solo_mode', c.solo_mode, 'solo_level', c.solo_level, 'ply', cardinality(g.moves), 'now_ms', public._play_ms(now()),
    'members', (select jsonb_agg(jsonb_build_object('id', case when v_coach then m.student_id end, 'nick', public._play_name(m.student_id, c.coach_id), 'side', m.side, 'seat', m.seat,
                  'captain', m.student_id in (g.white_sid, g.black_sid), 'me', m.student_id is not distinct from v_sid) order by m.side desc, m.seat)
                from public.play_consult_members m where m.consult_id = c.id),
    'w_trial', case when v_coach or v_side = 'w' then jsonb_build_object('ply', c.w_ply, 'line', to_jsonb(c.w_line), 'rev', c.w_rev) end,
    'b_trial', case when v_coach or v_side = 'b' then jsonb_build_object('ply', c.b_ply, 'line', to_jsonb(c.b_line), 'rev', c.b_rev) end,
    'boards', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'board', x.board, 'white_name', public._play_name(x.white_sid, x.coach_id), 'black_name', public._play_name(x.black_sid, x.coach_id),
                  'result', x.result, 'live', public._play_open(x.status, x.started_at), 'me', coalesce(v_sid in (x.white_sid, x.black_sid), false) or (v_coach and x.kind = 'coach')) order by x.board)
                from public.play_games x where c.hall_id is not null and x.hall_id = c.hall_id), '[]'::jsonb),
    'engine', case when c.e_sid is null then null else jsonb_build_object('name', public._play_name(c.e_sid, c.coach_id), 'level', c.solo_level, 'me', c.e_sid is not distinct from v_sid,
                  'side', (select m.side from public.play_consult_members m where m.consult_id = c.id and m.student_id = c.e_sid),
                  'result', c.e_result, 'reason', c.e_reason, 'live', c.e_result = '*' and c.split_at > now() - interval '12 hours')
                || case when v_coach or c.e_sid is not distinct from v_sid then jsonb_build_object('moves', to_jsonb(c.e_moves), 'white_ms', c.e_white_ms, 'black_ms', c.e_black_ms) else '{}'::jsonb end end);
end $$;

-- The caller's consultation games of the last 12 hours, the newest first.
create or replace function public.my_consults() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'game_id', c.game_id, 'base_s', c.base_s,
      'solo_live', c.e_sid is not null and c.e_sid is not distinct from public.my_student_id() and c.e_result = '*',
      'phase', case when c.split_at is not null then 'boards' when public._play_open(g.status, g.started_at) then 'team' else 'over' end,
      'boards', coalesce((select jsonb_agg(x.id) from public.play_games x where c.hall_id is not null and x.hall_id = c.hall_id), '[]'::jsonb)) order by c.created_at desc), '[]'::jsonb)
    from public.play_consults c join public.play_games g on g.id = c.game_id
   where c.created_at > now() - interval '12 hours'
     and ((c.coach_id = auth.uid() and public.is_coach())
       or exists (select 1 from public.play_consult_members m where m.consult_id = c.id and m.student_id = public.my_student_id()))
$$;

-- ------------------------------------------------------------------ privileges
revoke execute on function public._consult_side(uuid), public._consult_store(uuid) from public, anon, authenticated;
revoke execute on function public.consult_start(text, integer, jsonb, jsonb, uuid, uuid, text, integer), public.consult_captain(uuid, uuid), public.consult_close(uuid),
  public.consult_trial(uuid, integer, jsonb), public.consult_split(uuid), public.consult_engine(uuid, jsonb, bigint, bigint, text, text), public.consult_get(uuid), public.my_consults()
  from public, anon;
grant execute on function public.consult_start(text, integer, jsonb, jsonb, uuid, uuid, text, integer), public.consult_captain(uuid, uuid), public.consult_close(uuid),
  public.consult_trial(uuid, integer, jsonb), public.consult_split(uuid), public.consult_engine(uuid, jsonb, bigint, bigint, text, text), public.consult_get(uuid), public.my_consults()
  to authenticated;

select 'Консультационная игра: готово' as result;
