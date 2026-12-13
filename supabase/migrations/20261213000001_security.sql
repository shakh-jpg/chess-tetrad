-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Файл можно выполнить повторно. Данные не удаляются и не меняются: добавляются два столбца
-- со значением по умолчанию и заменяются три функции.
-- =====================================================================================
--
-- Security fixes after the audit of 13.12.2026 (reports/2026-12-13_security_audit.md).
-- Run once in the Supabase SQL Editor after 20261204000001_admin_delete_coach.sql. Safe to run again.
-- The app works the same before and after it (only the limits below are new).
--
-- 1. student_login(): besides 10 wrong tries per 15 minutes, at most 30 wrong tries per login and
--    per device in 24 hours. Before, anybody with the public key could try ~960 passwords a day
--    against one known login by switching anonymous sessions.
-- 2. set_student_login(): passwords that are guessed first are refused ('weak_password'): one
--    repeated symbol, a run of digits (12345678, 87654321), a short list of well-known passwords,
--    the login itself. The app checks the same rule before sending (src/sync/code.js weakPassword).
--    Existing passwords are not touched.
-- 3. play_takeback() (asking to take a move back):
--    * «cancel» now gives the same 10-second pause as a refusal (before, ask → cancel → ask kept the
--      opponent from moving without any pause);
--    * at most 10 requests per player and game (counted when asked; 3 accepted takebacks as before);
--    * the time a request was open is given back to the player to move when the request is
--      cancelled or declined (the asker cannot run the opponent's clock down with requests).
-- =====================================================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------ 1-2. student passwords
create or replace function public._weak_student_password(p_password text, p_login text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
       lower(p_password) ~ '^(.)\1+$'
    or (p_password ~ '^[0-9]+$' and (strpos(repeat('0123456789', 4), p_password) > 0 or strpos(repeat('9876543210', 4), p_password) > 0))
    or lower(p_password) in ('password', 'password1', 'password123', 'qwerty123', 'qwertyui', 'qwertyuiop', '1q2w3e4r', '1q2w3e4r5t',
                             'iloveyou', 'abcdefgh', 'abc12345', '123qweasd', 'qwerty12', 'asdfghjk', 'zxcvbnm1', 'йцукенгш', 'пароль123')
    or (coalesce(p_login, '') <> '' and lower(p_password) = lower(btrim(p_login))), false)
$$;

create or replace function public.set_student_login(p_login text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_sid uuid := public.my_student_id();
  v_login text := lower(trim(coalesce(p_login, '')));
begin
  if v_sid is null then return jsonb_build_object('ok', false, 'error', 'not_student'); end if;
  if v_login !~ '^[a-z0-9]{3,30}$' then return jsonb_build_object('ok', false, 'error', 'bad_login'); end if;
  if length(coalesce(p_password, '')) < 8 or length(p_password) > 72 then
    return jsonb_build_object('ok', false, 'error', 'bad_password');
  end if;
  if public._weak_student_password(p_password, v_login) then
    return jsonb_build_object('ok', false, 'error', 'weak_password');
  end if;
  if exists (select 1 from public.student_logins where login = v_login and student_id <> v_sid) then
    return jsonb_build_object('ok', false, 'error', 'login_taken');
  end if;
  insert into public.student_logins (student_id, login, password_hash, updated_at)
  values (v_sid, v_login, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now())
  on conflict (student_id) do update
    set login = excluded.login, password_hash = excluded.password_hash, updated_at = now();
  update public.students set has_password = true where id = v_sid;
  return jsonb_build_object('ok', true, 'login', v_login);
end $$;

create or replace function public.student_login(p_login text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_login text := lower(trim(coalesce(p_login, '')));
  v_row public.student_logins%rowtype;
  v_nick text;
  v_coach text;
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'no_session'); end if;
  -- a coach session must never become a student's device (same rule as redeem_invite_code)
  if public.is_coach() then return jsonb_build_object('ok', false, 'error', 'coach_cannot_join'); end if;
  if (select count(*) from public.login_attempts
       where not ok and at > now() - interval '15 minutes'
         and (login = v_login or user_id = auth.uid())) >= 10
     -- new: a daily cap, so that new anonymous sessions do not give an attacker more tries
     or (select count(*) from public.login_attempts
       where not ok and at > now() - interval '24 hours'
         and (login = v_login or user_id = auth.uid())) >= 30 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;
  select * into v_row from public.student_logins where login = v_login;
  if not found then
    perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10)); -- same work as a real check
    insert into public.login_attempts (login, user_id, ok) values (v_login, auth.uid(), false);
    return jsonb_build_object('ok', false, 'error', 'invalid_login');
  end if;
  if v_row.password_hash <> extensions.crypt(coalesce(p_password, ''), v_row.password_hash) then
    insert into public.login_attempts (login, user_id, ok) values (v_login, auth.uid(), false);
    return jsonb_build_object('ok', false, 'error', 'invalid_login');
  end if;
  update public.students set user_id = null where user_id = auth.uid() and id <> v_row.student_id;
  update public.students set user_id = auth.uid(), bound_at = now(), last_seen_at = now()
   where id = v_row.student_id returning nick into v_nick;
  insert into public.login_attempts (login, user_id, ok) values (v_login, auth.uid(), true);
  select c.display_name into v_coach from public.coaches c
    join public.students s on s.coach_id = c.user_id where s.id = v_row.student_id;
  return jsonb_build_object('ok', true, 'student_id', v_row.student_id, 'nick', v_nick, 'coach_name', v_coach);
end $$;

-- ------------------------------------------------------------------ 3. takeback requests
alter table public.play_games add column if not exists w_tb_asks smallint not null default 0;
alter table public.play_games add column if not exists b_tb_asks smallint not null default 0;

-- p_action: 'ask' | 'cancel' | 'accept' | 'decline' (same answers as in 20261130000001, plus the limits above)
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
    if (case when v_side = 'w' then g.w_tbs else g.b_tbs end) >= 3
       or (case when v_side = 'w' then g.w_tb_asks else g.b_tb_asks end) >= 10 then
      return jsonb_build_object('ok', false, 'error', 'too_many');
    end if;
    -- the position before the last move must be known (a game begun before this update may lack it)
    if v_n > 1 and cardinality(g.fen_hist) < v_n then return jsonb_build_object('ok', false, 'error', 'no_history'); end if;
    update public.play_games set tb_by = v_side, tb_at = now(),
           w_tb_asks = w_tb_asks + case when v_side = 'w' then 1 else 0 end,
           b_tb_asks = b_tb_asks + case when v_side = 'b' then 1 else 0 end
     where id = g.id;
    return jsonb_build_object('ok', true);

  elsif p_action = 'cancel' then
    -- the same pause as after a refusal; the opponent gets back the time the request was open
    update public.play_games
       set tb_by = null, tb_at = null, tb_wait_until = now() + interval '10 seconds',
           last_move_at = case when last_move_at is not null and tb_at > last_move_at then last_move_at + (now() - tb_at) else last_move_at end
     where id = g.id and tb_by = v_side and public._play_tb_open(tb_by, tb_at);
    return jsonb_build_object('ok', true);

  elsif p_action = 'decline' then
    if g.tb_by is distinct from v_other or not public._play_tb_open(g.tb_by, g.tb_at) then return jsonb_build_object('ok', false, 'error', 'no_request'); end if;
    update public.play_games
       set tb_by = null, tb_at = null, tb_wait_until = now() + interval '10 seconds',
           last_move_at = case when last_move_at is not null and tb_at > last_move_at then last_move_at + (now() - tb_at) else last_move_at end
     where id = g.id;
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

-- ------------------------------------------------------------------ privileges
revoke execute on function public._weak_student_password(text, text) from public, anon, authenticated;
revoke all on function public.set_student_login(text, text), public.student_login(text, text) from public, anon;
grant execute on function public.set_student_login(text, text), public.student_login(text, text) to authenticated;
revoke execute on function public.play_takeback(uuid, text) from public, anon;
grant execute on function public.play_takeback(uuid, text) to authenticated;
