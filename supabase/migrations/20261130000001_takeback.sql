-- «Попросить вернуть ход» in a game between two people (coach <-> student, two students in a hall).
-- Idempotent: can be run again without errors; existing data is not changed (only columns with
-- defaults are added, functions are replaced). The app works without it (the button is just absent).
--
-- The rule: only the player who has just moved can ask (his move is the last one); the opponent
-- answers «Принять» / «Отклонить»; the move is taken back on the server in ONE statement, after the
-- opponent's consent; while a request is open nobody moves; one open request per game (60 s), 10 s pause
-- after a refusal, at most 3 takebacks per player and game. Nothing is granted on the table: only the
-- functions below change a game, and they check that the caller is a player of this game
-- (_play_side) - a coach who only watches a hall game, another student or a stranger gets «not_found».

alter table public.play_games add column if not exists fen_hist text[] not null default '{}' check (cardinality(fen_hist) <= 600);
alter table public.play_games add column if not exists tb_by text check (tb_by is null or tb_by in ('w', 'b'));
alter table public.play_games add column if not exists tb_at timestamptz;
alter table public.play_games add column if not exists tb_wait_until timestamptz;
alter table public.play_games add column if not exists w_tbs smallint not null default 0;
alter table public.play_games add column if not exists b_tbs smallint not null default 0;

-- a request is open for 60 seconds
create or replace function public._play_tb_open(p_by text, p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$ select p_by is not null and p_at is not null and p_at > now() - interval '60 seconds' $$;

-- play_move: the same as before, plus: no move while a takeback request is open (the opponent's answer
-- comes first), and the position before every move is kept (to take a move back).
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
  if public._play_tb_open(g.tb_by, g.tb_at) then return jsonb_build_object('ok', false, 'error', 'takeback_pending'); end if;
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
         -- the position before this move (only while the history is complete: games begun before the update have none)
         fen_hist = case when cardinality(fen_hist) = cardinality(moves) then fen_hist || g.fen else fen_hist end,
         tb_by = null, tb_at = null,
         -- a move answers an open draw offer of the opponent with «no»; the mover's own offer stays
         draw_offer = case when draw_offer = v_turn then draw_offer else null end
   where id = g.id;
  if p_end = 'mate' then perform public._play_finish(g.id, case when v_turn = 'w' then '1-0' else '0-1' end, 'mate');
  elsif p_end is not null then perform public._play_finish(g.id, '1/2-1/2', p_end);
  end if;
  return jsonb_build_object('ok', true, 'ply', cardinality(g.moves) + 1, 'white_ms', v_w, 'black_ms', v_b, 'at_ms', public._play_ms(now()));
end $$;

-- p_action: 'ask' | 'cancel' | 'accept' | 'decline'
create or replace function public.play_takeback(p_game uuid, p_action text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  g public.play_games%rowtype;
  v_side text; v_other text; v_n integer; v_last text; v_prev text; v_wait integer;
begin
  select * into g from public.play_games where id = p_game for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  -- only a player of THIS game (a watching coach, another student, a stranger: not_found)
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not public._play_open(g.status, g.started_at) then return jsonb_build_object('ok', false, 'error', 'over'); end if;
  v_other := case when v_side = 'w' then 'b' else 'w' end;
  v_n := cardinality(g.moves);
  v_last := case when v_n % 2 = 1 then 'w' else 'b' end; -- who made the last move

  if p_action = 'ask' then
    if public._play_check_flag(g.id) then return jsonb_build_object('ok', false, 'error', 'flag'); end if;
    if v_n = 0 or v_side <> v_last then return jsonb_build_object('ok', false, 'error', 'not_last'); end if;
    if public._play_tb_open(g.tb_by, g.tb_at) then
      if g.tb_by = v_side then return jsonb_build_object('ok', true); end if;
      return jsonb_build_object('ok', false, 'error', 'pending');
    end if;
    if g.tb_wait_until is not null and g.tb_wait_until > now() then
      v_wait := ceil(extract(epoch from (g.tb_wait_until - now())))::integer;
      return jsonb_build_object('ok', false, 'error', 'wait', 'wait_s', v_wait);
    end if;
    if (case when v_side = 'w' then g.w_tbs else g.b_tbs end) >= 3 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
    -- the position before the last move must be known (a game begun before this update may lack it)
    if v_n > 1 and cardinality(g.fen_hist) < v_n then return jsonb_build_object('ok', false, 'error', 'no_history'); end if;
    update public.play_games set tb_by = v_side, tb_at = now() where id = g.id;
    return jsonb_build_object('ok', true);

  elsif p_action = 'cancel' then
    update public.play_games set tb_by = null, tb_at = null where id = g.id and tb_by = v_side;
    return jsonb_build_object('ok', true);

  elsif p_action = 'decline' then
    if g.tb_by is distinct from v_other or not public._play_tb_open(g.tb_by, g.tb_at) then return jsonb_build_object('ok', false, 'error', 'no_request'); end if;
    update public.play_games set tb_by = null, tb_at = null, tb_wait_until = now() + interval '10 seconds' where id = g.id;
    return jsonb_build_object('ok', true);

  elsif p_action = 'accept' then
    -- only the opponent of the asker, only while the request is open and the asker's move is still the last one
    if g.tb_by is distinct from v_other or not public._play_tb_open(g.tb_by, g.tb_at) then return jsonb_build_object('ok', false, 'error', 'no_request'); end if;
    if v_other <> v_last or v_n = 0 then
      update public.play_games set tb_by = null, tb_at = null where id = g.id;
      return jsonb_build_object('ok', false, 'error', 'no_request');
    end if;
    if public._play_check_flag(g.id) then return jsonb_build_object('ok', false, 'error', 'flag'); end if;
    if v_n = 1 then v_prev := g.start_fen;
    elsif cardinality(g.fen_hist) >= v_n then v_prev := g.fen_hist[v_n];
    else return jsonb_build_object('ok', false, 'error', 'no_history'); end if;
    -- one statement: the move, its notation, the position, the history; the asker's clock starts again
    update public.play_games
       set moves = g.moves[1:v_n - 1], sans = g.sans[1:v_n - 1], fen = v_prev, fen_hist = g.fen_hist[1:v_n - 1],
           tb_by = null, tb_at = null, draw_offer = null, last_move_at = now(),
           w_tbs = w_tbs + case when v_other = 'w' then 1 else 0 end, b_tbs = b_tbs + case when v_other = 'b' then 1 else 0 end
     where id = g.id;
    return jsonb_build_object('ok', true, 'ply', v_n - 1);
  end if;
  return jsonb_build_object('ok', false, 'error', 'bad_action');
end $$;

-- play_get: the same as before, plus the takeback state (tb_ok tells the app that the update is there)
create or replace function public.play_get(p_game uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare g public.play_games%rowtype; v_side text; v_open boolean;
begin
  select * into g from public.play_games where id = p_game;
  if not found then return null; end if;
  v_side := public._play_side(g.white_sid, g.black_sid, g.coach_id);
  if v_side is null and not (g.coach_id = auth.uid() and public.is_coach()) then return null; end if;
  v_open := public._play_tb_open(g.tb_by, g.tb_at);
  return jsonb_build_object(
    'id', g.id, 'kind', g.kind, 'hall_id', g.hall_id, 'status', g.status,
    'live', public._play_open(g.status, g.started_at), 'result', g.result, 'reason', g.reason,
    'base_s', g.base_s, 'inc_s', g.inc_s, 'start_fen', g.start_fen, 'fen', g.fen,
    'moves', to_jsonb(g.moves), 'sans', to_jsonb(g.sans),
    'white_ms', g.white_ms, 'black_ms', g.black_ms, 'last_move_ms', public._play_ms(g.last_move_at),
    'draw_offer', g.draw_offer, 'my_side', v_side,
    'white_name', public._play_name(g.white_sid, g.coach_id), 'black_name', public._play_name(g.black_sid, g.coach_id),
    'started_ms', public._play_ms(g.started_at), 'now_ms', public._play_ms(now()),
    'tb_ok', true, 'tb_by', case when v_open then g.tb_by end,
    'tb_left_ms', case when v_open then greatest(0, 60000 - (public._play_ms(now()) - public._play_ms(g.tb_at))) else 0 end,
    'tb_wait_ms', case when g.tb_wait_until is not null and g.tb_wait_until > now() then public._play_ms(g.tb_wait_until) - public._play_ms(now()) else 0 end,
    'tb_w', g.w_tbs, 'tb_b', g.b_tbs);
end $$;

revoke execute on function public._play_tb_open(text, timestamptz) from public, anon, authenticated;
revoke execute on function public.play_takeback(uuid, text) from public, anon;
grant execute on function public.play_takeback(uuid, text) to authenticated;
