-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Данные не удаляются: к партиям «Играть» добавляется режим (обычная, одним цветом, вслепую).
-- Файл можно выполнить повторно. Если позже ещё раз выполните файл возврата хода
-- (20261130000001_takeback.sql), после него выполните и этот.
-- Внизу появится одна строка: «Режимы партии: готово».
-- =====================================================================================
--
-- «Играть», the playing hall: how the players see the pieces. 'normal'; 'white' / 'black' — all pieces
-- are drawn in one colour; 'blind' — no pieces on the board. Only the drawing changes: the moves, the
-- rules, the clocks and the record are the same. The position still reaches the player's app (the app
-- needs it to check moves), so this is an exercise, not a secret kept from the player.
-- Idempotent. Needs 20261126000001_play.sql and 20261130000001_takeback.sql. Older versions of the app
-- keep working: play_start_hall is not touched, play_get only has one more field.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'play_games' and column_name = 'fen_hist') then
    raise exception 'Сначала запустите 20261130000001_takeback.sql (возврат хода)';
  end if;
end $$;

alter table public.play_games add column if not exists mode text not null default 'normal' check (mode in ('normal', 'white', 'black', 'blind'));

-- A hall in a given mode. All checks are in play_start_hall; the mode is set in the same transaction,
-- so a student never reads the game without it. The mode is also written into the title of the hall:
-- the coach sees it in the list of halls and in the student's games.
create or replace function public.play_start_hall_mode(p_title text, p_base integer, p_inc integer, p_pairs jsonb, p_bye uuid default null, p_bye_mode text default null, p_mode text default 'normal') returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_label text := case p_mode when 'white' then 'все белые' when 'black' then 'все чёрные' when 'blind' then 'вслепую' end;
  v_title text := btrim(coalesce(p_title, ''));
  r jsonb;
begin
  if p_mode is null or p_mode not in ('normal', 'white', 'black', 'blind') then return jsonb_build_object('ok', false, 'error', 'bad_mode'); end if;
  if v_label is not null then v_title := case when v_title = '' then v_label else left(v_title, 66) || ' · ' || v_label end; end if;
  r := public.play_start_hall(v_title, p_base, p_inc, p_pairs, p_bye, p_bye_mode);
  if (r ->> 'ok')::boolean and p_mode <> 'normal' then
    update public.play_games set mode = p_mode where hall_id = (r ->> 'hall_id')::uuid and coach_id = auth.uid();
  end if;
  return r;
end $$;
revoke execute on function public.play_start_hall_mode(text, integer, integer, jsonb, uuid, text, text) from public, anon;
grant execute on function public.play_start_hall_mode(text, integer, integer, jsonb, uuid, text, text) to authenticated;

-- the same as in 20261130000001_takeback.sql, plus 'mode'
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
    'tb_w', g.w_tbs, 'tb_b', g.b_tbs, 'mode', g.mode);
end $$;

select 'Режимы партии: готово' as result;
