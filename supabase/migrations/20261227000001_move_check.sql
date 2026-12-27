-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Данные не удаляются и не меняются: сервер начинает сам проверять ходы в «Играть».
-- Файл можно выполнить повторно. Если позже ещё раз выполните файл возврата хода
-- (20261130000001_takeback.sql), после него выполните и этот.
-- Внизу появится одна строка: «Проверка ходов: готово».
-- =====================================================================================
--
-- «Играть»: the server checks every move by the rules of chess (audit item M1 of 13.12).
-- Before: play_move stored what the app sent, so a player could send an impossible move from the
-- browser console and claim mate. Now the server plays the move itself: an impossible move is refused
-- ('bad_move'); the notation (SAN), the position (FEN) and the end of the game (mate, stalemate, no
-- material, repetition, 50 moves) are its own. What the app sends in p_san, p_fen, p_end is ignored;
-- the parameters stay, so older versions of the app keep working.
-- Idempotent: only functions are replaced, no data are changed. Needs 20261126000001_play.sql and
-- 20261130000001_takeback.sql. The same rules as the app (src/play/rules.js on chess.js), compared with
-- it on random games in tests/sql/chess-rules.test.js.
--
-- A board here is a text of 64 characters, a8 … h1, '.' is an empty square; squares are 0 … 63.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'play_games' and column_name = 'fen_hist') then
    raise exception 'Сначала запустите 20261130000001_takeback.sql (возврат хода)';
  end if;
end $$;

-- Is the square attacked by a side ('w' | 'b')?
create or replace function public._chess_attacked(p_b text, p_sq integer, p_by text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  f integer := p_sq % 8; r integer := p_sq / 8; x integer; y integer; i integer; n integer; c text; k text;
  dx constant integer[] := '{1,-1,0,0,1,1,-1,-1}'; dy constant integer[] := '{0,0,1,-1,1,-1,1,-1}';
  nx constant integer[] := '{1,2,2,1,-1,-2,-2,-1}'; ny constant integer[] := '{2,1,-1,-2,-2,-1,1,2}';
begin
  k := case when p_by = 'w' then 'N' else 'n' end;
  for i in 1..8 loop
    x := f + nx[i]; y := r + ny[i];
    if x between 0 and 7 and y between 0 and 7 and substr(p_b, y * 8 + x + 1, 1) = k then return true; end if;
  end loop;
  for i in 1..8 loop
    x := f; y := r; n := 0;
    loop
      x := x + dx[i]; y := y + dy[i]; n := n + 1;
      exit when x < 0 or x > 7 or y < 0 or y > 7;
      c := substr(p_b, y * 8 + x + 1, 1);
      continue when c = '.';
      exit when (ascii(c) < 97) <> (p_by = 'w'); -- a piece of the other side closes the line
      c := lower(c);
      if c = 'q' or (c = 'r' and i <= 4) or (c = 'b' and i > 4) or (c = 'k' and n = 1) then return true; end if;
      -- a white pawn attacks upwards (it stands one row below the square), a black one downwards
      if c = 'p' and n = 1 and i > 4 and dy[i] = (case when p_by = 'w' then 1 else -1 end) then return true; end if;
      exit;
    end loop;
  end loop;
  return false;
end $$;

-- The board after a move, or null if the rules do not allow it (the mover's king may not stay in check).
create or replace function public._chess_try(p_b text, p_turn text, p_castle text, p_ep integer, p_from integer, p_to integer, p_promo text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  p text := substr(p_b, p_from + 1, 1); t text := substr(p_b, p_to + 1, 1); k text; b text;
  w boolean := p_turn = 'w'; other text := case when p_turn = 'w' then 'b' else 'w' end;
  ff integer := p_from % 8; fr integer := p_from / 8; tf integer := p_to % 8; tr integer := p_to / 8;
  df integer := p_to % 8 - p_from % 8; dr integer := p_to / 8 - p_from / 8;
  d integer; s integer; n integer; i integer; v_take integer := null; v_rook integer := null; v_rook_to integer;
begin
  if p = '.' or (ascii(p) < 97) <> w or p_from = p_to then return null; end if;
  if t <> '.' and (ascii(t) < 97) = w then return null; end if;
  if lower(t) = 'k' then return null; end if;
  k := lower(p);
  if k = 'p' then
    d := case when w then -1 else 1 end;
    if (tr in (0, 7)) <> (p_promo is not null) then return null; end if;
    if df = 0 and t = '.' and dr = d then null;
    elsif df = 0 and t = '.' and dr = 2 * d and fr = (case when w then 6 else 1 end) and substr(p_b, (fr + d) * 8 + ff + 1, 1) = '.' then null;
    elsif abs(df) = 1 and dr = d and t <> '.' then null;
    elsif abs(df) = 1 and dr = d and p_to = p_ep then v_take := fr * 8 + tf;
    else return null; end if;
  elsif p_promo is not null then return null;
  elsif k = 'n' then
    if abs(df * dr) <> 2 then return null; end if;
  elsif k = 'k' then
    if abs(df) = 2 and dr = 0 then
      -- castling: the right to it, free squares, the king not in check and not through an attacked square
      if df = 2 then
        if position((case when w then 'K' else 'k' end) in p_castle) = 0 or substr(p_b, p_from + 2, 2) <> '..' then return null; end if;
        v_rook := p_from + 3; v_rook_to := p_from + 1;
      else
        if position((case when w then 'Q' else 'q' end) in p_castle) = 0 or substr(p_b, p_from - 2, 3) <> '...' then return null; end if;
        v_rook := p_from - 4; v_rook_to := p_from - 1;
      end if;
      if public._chess_attacked(p_b, p_from, other) or public._chess_attacked(p_b, v_rook_to, other) then return null; end if;
    elsif greatest(abs(df), abs(dr)) <> 1 then return null; end if;
  else
    if not ((k in ('r', 'q') and (df = 0 or dr = 0)) or (k in ('b', 'q') and abs(df) = abs(dr))) then return null; end if;
    s := sign(dr)::integer * 8 + sign(df)::integer; n := greatest(abs(df), abs(dr));
    for i in 1..n - 1 loop
      if substr(p_b, p_from + s * i + 1, 1) <> '.' then return null; end if;
    end loop;
  end if;
  b := overlay(p_b placing '.' from p_from + 1);
  b := overlay(b placing case when p_promo is null then p when w then upper(p_promo) else p_promo end from p_to + 1);
  if v_take is not null then b := overlay(b placing '.' from v_take + 1); end if;
  if v_rook is not null then
    b := overlay(b placing '.' from v_rook + 1);
    b := overlay(b placing case when w then 'R' else 'r' end from v_rook_to + 1);
  end if;
  if public._chess_attacked(b, position((case when w then 'K' else 'k' end) in b) - 1, other) then return null; end if;
  return b;
end $$;

-- Has the side to move any legal move? (Castling is never the only one: the king can then step aside.)
create or replace function public._chess_any(p_b text, p_turn text, p_ep integer) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  sq integer; c text; f integer; r integer; x integer; y integer; i integer; n integer;
  dx constant integer[] := '{1,-1,0,0,1,1,-1,-1}'; dy constant integer[] := '{0,0,1,-1,1,-1,1,-1}';
  nx constant integer[] := '{1,2,2,1,-1,-2,-2,-1}'; ny constant integer[] := '{2,1,-1,-2,-2,-1,1,2}';
begin
  for sq in 0..63 loop
    c := substr(p_b, sq + 1, 1);
    continue when c = '.' or (ascii(c) < 97) <> (p_turn = 'w');
    c := lower(c); f := sq % 8; r := sq / 8;
    if c = 'p' then
      y := case when p_turn = 'w' then -1 else 1 end;
      foreach n in array array[y * 8, y * 16, y * 8 - 1, y * 8 + 1] loop
        x := sq + n;
        continue when x < 0 or x > 63;
        if public._chess_try(p_b, p_turn, '', p_ep, sq, x, case when x / 8 in (0, 7) then 'q' end) is not null then return true; end if;
      end loop;
    else
      for i in 1..8 loop
        continue when (c = 'r' and i > 4) or (c = 'b' and i <= 4);
        for n in 1..case when c in ('n', 'k') then 1 else 7 end loop
          x := f + n * case when c = 'n' then nx[i] else dx[i] end; y := r + n * case when c = 'n' then ny[i] else dy[i] end;
          exit when x < 0 or x > 7 or y < 0 or y > 7;
          if public._chess_try(p_b, p_turn, '', p_ep, sq, y * 8 + x, null) is not null then return true; end if;
          exit when substr(p_b, y * 8 + x + 1, 1) <> '.';
        end loop;
      end loop;
    end if;
  end loop;
  return false;
end $$;

-- Nobody can mate: bare kings, one knight or bishop, or only bishops that all stand on one colour.
create or replace function public._chess_no_mate(p_b text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare v text := lower(replace(p_b, '.', '')); i integer; c integer; v_first integer := null;
begin
  if char_length(v) = 2 or (char_length(v) = 3 and v ~ '[nb]') then return true; end if;
  if v ~ '[^kb]' then return false; end if;
  for i in 0..63 loop
    continue when lower(substr(p_b, i + 1, 1)) <> 'b';
    c := (i / 8 + i % 8) % 2;
    if v_first is null then v_first := c; elsif c <> v_first then return false; end if;
  end loop;
  return true;
end $$;

-- Plays a move («e2e4», «e7e8q») in a position. Returns {fen, san, end} or null if the move is impossible.
-- end: 'mate' | 'stalemate' | 'insufficient' | null.
create or replace function public._chess_move(p_fen text, p_uci text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  b text; nb text; v_turn text := split_part(p_fen, ' ', 2); v_other text; w boolean; v_castle text := split_part(p_fen, ' ', 3);
  v_ep integer; v_from integer; v_to integer; v_promo text; p text; k text; v_cap boolean; v_check boolean; v_any boolean;
  v_san text; v_files integer := 0; v_ranks integer := 0; v_same integer := 0; i integer; v_new_ep text := '-'; v_out text; v_end text; v_half integer; sq text;
begin
  if coalesce(p_uci, '') !~ '^[a-h][1-8][a-h][1-8][qrbn]?$' then return null; end if;
  b := replace(split_part(p_fen, ' ', 1), '/', '');
  for i in 1..8 loop b := replace(b, i::text, repeat('.', i)); end loop;
  if char_length(b) <> 64 then return null; end if;
  w := v_turn = 'w'; v_other := case when w then 'b' else 'w' end;
  sq := split_part(p_fen, ' ', 4);
  v_ep := case when sq = '-' then -1 else (56 - ascii(substr(sq, 2, 1))) * 8 + ascii(sq) - 97 end;
  v_from := (56 - ascii(substr(p_uci, 2, 1))) * 8 + ascii(p_uci) - 97;
  v_to := (56 - ascii(substr(p_uci, 4, 1))) * 8 + ascii(substr(p_uci, 3, 1)) - 97;
  v_promo := nullif(substr(p_uci, 5, 1), '');
  nb := public._chess_try(b, v_turn, v_castle, v_ep, v_from, v_to, v_promo);
  if nb is null then return null; end if;
  p := substr(b, v_from + 1, 1); k := lower(p);
  v_cap := substr(b, v_to + 1, 1) <> '.' or (k = 'p' and v_from % 8 <> v_to % 8);

  -- castling rights: gone when the king or a rook leaves its square or a rook is taken there
  if 60 in (v_from, v_to) then v_castle := translate(v_castle, 'KQ', ''); end if;
  if 4 in (v_from, v_to) then v_castle := translate(v_castle, 'kq', ''); end if;
  if 63 in (v_from, v_to) then v_castle := replace(v_castle, 'K', ''); end if;
  if 56 in (v_from, v_to) then v_castle := replace(v_castle, 'Q', ''); end if;
  if 7 in (v_from, v_to) then v_castle := replace(v_castle, 'k', ''); end if;
  if 0 in (v_from, v_to) then v_castle := replace(v_castle, 'q', ''); end if;
  if v_castle = '' then v_castle := '-'; end if;
  v_ep := -1;
  if k = 'p' and abs(v_to - v_from) = 16 then
    v_ep := (v_from + v_to) / 2;
    v_new_ep := chr(97 + v_ep % 8) || (8 - v_ep / 8)::text;
  end if;

  v_check := public._chess_attacked(nb, position(case when w then 'k' else 'K' end in nb) - 1, v_turn);
  v_any := public._chess_any(nb, v_other, v_ep);
  v_end := case when not v_any and v_check then 'mate' when not v_any then 'stalemate' when public._chess_no_mate(nb) then 'insufficient' end;

  -- the notation
  if k = 'k' and abs(v_to - v_from) = 2 then v_san := case when v_to > v_from then 'O-O' else 'O-O-O' end;
  else
    if k = 'p' then v_san := case when v_cap then chr(97 + v_from % 8) else '' end;
    else
      v_san := upper(k);
      if k <> 'k' then
        for i in 0..63 loop -- another piece of the same kind that can go to the same square
          continue when i = v_from or substr(b, i + 1, 1) <> p;
          continue when public._chess_try(b, v_turn, '', -1, i, v_to, null) is null;
          v_same := v_same + 1;
          if i % 8 = v_from % 8 then v_files := v_files + 1; end if;
          if i / 8 = v_from / 8 then v_ranks := v_ranks + 1; end if;
        end loop;
      end if;
      if v_same > 0 then
        v_san := v_san || case when v_files > 0 and v_ranks > 0 then substr(p_uci, 1, 2) when v_files > 0 then substr(p_uci, 2, 1) else substr(p_uci, 1, 1) end;
      end if;
    end if;
    v_san := v_san || case when v_cap then 'x' else '' end || substr(p_uci, 3, 2) || coalesce('=' || upper(v_promo), '');
  end if;
  v_san := v_san || case when v_end = 'mate' then '#' when v_check then '+' else '' end;

  -- the position
  v_out := '';
  for i in 0..7 loop v_out := v_out || case when i > 0 then '/' else '' end || substr(nb, i * 8 + 1, 8); end loop;
  for i in reverse 8..1 loop v_out := replace(v_out, repeat('.', i), i::text); end loop;
  v_half := case when v_cap or k = 'p' then 0 else split_part(p_fen, ' ', 5)::integer + 1 end;
  v_out := v_out || ' ' || v_other || ' ' || v_castle || ' ' || v_new_ep || ' ' || v_half || ' ' || (split_part(p_fen, ' ', 6)::integer + case when w then 0 else 1 end);
  return jsonb_build_object('fen', v_out, 'san', v_san, 'end', v_end);
end $$;

-- Is this the third time the position is on the board? (Without the move counters, like in the app.)
create or replace function public._chess_repeated(p_hist text[], p_fen text) returns boolean
language sql immutable set search_path = '' as $$
  select count(*) >= 2 from unnest(p_hist) as t(f)
   where regexp_replace(t.f, ' [0-9]+ [0-9]+$', '') = regexp_replace(p_fen, ' [0-9]+ [0-9]+$', '')
$$;

-- play_move: as in 20261130000001, but the server decides what the move is and how the game ends.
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
  v_m jsonb;
  v_fen text;
  v_end text;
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
  -- the rules: an impossible move is refused; the notation, the position and the end are the server's own
  v_m := public._chess_move(g.fen, p_uci);
  if v_m is null then return jsonb_build_object('ok', false, 'error', 'bad_move'); end if;
  v_fen := v_m ->> 'fen';
  v_end := v_m ->> 'end';
  if v_end is null and public._chess_repeated(g.fen_hist || g.fen, v_fen) then v_end := 'repetition'; end if;
  if v_end is null and split_part(v_fen, ' ', 5)::integer >= 100 then v_end := 'fifty'; end if;
  update public.play_games
     set moves = moves || p_uci, sans = sans || (v_m ->> 'san'), fen = v_fen, white_ms = v_w, black_ms = v_b, last_move_at = now(),
         -- the position before this move (only while the history is complete: games begun before the update have none)
         fen_hist = case when cardinality(fen_hist) = cardinality(moves) then fen_hist || g.fen else fen_hist end,
         tb_by = null, tb_at = null,
         -- a move answers an open draw offer of the opponent with «no»; the mover's own offer stays
         draw_offer = case when draw_offer = v_turn then draw_offer else null end
   where id = g.id;
  if v_end = 'mate' then perform public._play_finish(g.id, case when v_turn = 'w' then '1-0' else '0-1' end, 'mate');
  elsif v_end is not null then perform public._play_finish(g.id, '1/2-1/2', v_end);
  end if;
  return jsonb_build_object('ok', true, 'ply', cardinality(g.moves) + 1, 'end', v_end, 'white_ms', v_w, 'black_ms', v_b, 'at_ms', public._play_ms(now()));
end $$;

revoke execute on function public._chess_attacked(text, integer, text), public._chess_try(text, text, text, integer, integer, integer, text),
  public._chess_any(text, text, integer), public._chess_no_mate(text), public._chess_move(text, text), public._chess_repeated(text[], text)
  from public, anon, authenticated;
revoke all on function public.play_move(uuid, integer, text, text, text, text) from public, anon;
grant execute on function public.play_move(uuid, integer, text, text, text, text) to authenticated;

select case when public._chess_move('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4') ->> 'san' = 'e4'
             and public._chess_move('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'd1h5') is null
            then 'Проверка ходов: готово' else 'ОШИБКА: пришлите эту строку Claude' end as "результат";
