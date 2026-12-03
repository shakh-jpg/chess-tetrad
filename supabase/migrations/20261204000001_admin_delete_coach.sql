-- ===== КАК ВЫПОЛНИТЬ =================================================================
-- Вставьте весь этот файл в Supabase → SQL Editor и нажмите «Run». Вписывать ничего не нужно.
-- Supabase покажет предупреждение «potential destructive operation» (в файле есть слово delete):
-- это нормально, нажмите «Run this query». Сам файл никого не удаляет — он только добавляет
-- кнопку «Удалить» администратору (тренера удаляете вы сами в «Профиль → Тренеры») и убирает
-- случайно вписанный пример почты 'твоя@почта.com' из списка администраторов.
-- =====================================================================================
--
-- The administrator deletes a coach («Профиль → Тренеры → Удалить»).
-- Run once in the Supabase SQL Editor after 20261203000001_topics_coaches.sql. Safe to run again
-- (idempotent): functions are replaced; nothing is deleted until the administrator presses «Удалить».
-- The app works without it (no «Удалить» button).
--
-- 1. admin_coaches(): every coach now also has user_id and the NUMBER of students (no names: the
--    administrator still sees nothing about other coaches' students).
-- 2. admin_delete_coach(p_user): administrator only; not yourself, not another administrator; the
--    target must be a coach. In one transaction:
--      * the coach's e-mail leaves coach_allowlist (the old way must not make it a coach again);
--      * the coach's auth user is deleted. Foreign keys cascade: coaches -> students (-> invites,
--        logins, assignments, progress, attempts, student_games, play games), sets (-> items,
--        assignments, progress, attempts), lessons, coach_topics, play_halls, play_games;
--        coach_invites.created_by / used_by become null (the history of invitations stays);
--      * the ANONYMOUS device accounts of this coach's students are deleted as well (they belonged
--        only to those students; nothing is left orphaned). An e-mail account that was bound as one of
--        these students is not deleted (it is a real person's sign-in); another coach is never touched;
--      * service rows of the deleted users (sign-in tries) are deleted.
--    The e-mail is free afterwards: a new sign-up with it makes a fresh account (no coach, no data).
--    If the database refuses the deletion (e.g. no right to delete from auth.users), NOTHING is
--    changed and the answer is {ok: false, error: 'delete_failed', code: <sqlstate>}.
-- 3. Cleanup: the example e-mail 'твоя@почта.com' from an instruction was inserted into app_admins
--    by mistake; it is removed (it is not a real address, nobody can sign in with it).
-- =====================================================================================

-- ------------------------------------------------------------------ 1. admin_coaches (+ user_id, students count)
create or replace function public.admin_coaches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_admin'); end if;
  return jsonb_build_object('ok', true,
    'coaches', coalesce((select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', c.display_name, 'email', u.email,
        'since_ms', (extract(epoch from c.created_at) * 1000)::bigint, 'me', c.user_id = auth.uid(),
        'students', (select count(*) from public.students s where s.coach_id = c.user_id)) order by c.created_at, c.user_id)
      from public.coaches c left join auth.users u on u.id = c.user_id), '[]'::jsonb),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'note', i.note,
        'created_ms', (extract(epoch from i.created_at) * 1000)::bigint, 'expires_ms', (extract(epoch from i.expires_at) * 1000)::bigint,
        'used_ms', (extract(epoch from i.used_at) * 1000)::bigint, 'revoked_ms', (extract(epoch from i.revoked_at) * 1000)::bigint,
        'used_by', case when i.used_at is null then null else coalesce(
          (select c.display_name from public.coaches c where c.user_id = i.used_by), '—') end,
        'used_email', (select u.email from auth.users u where u.id = i.used_by),
        'status', case when i.used_at is not null then 'used' when i.revoked_at is not null then 'revoked'
                       when i.expires_at <= now() then 'expired' else 'open' end) order by i.created_at desc)
      from (select * from public.coach_invites order by created_at desc limit 100) i), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------ 2. admin_delete_coach
create or replace function public.admin_delete_coach(p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email text;
  v_students integer;
  v_devices uuid[];
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_admin'); end if;
  if p_user is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_user = auth.uid() then return jsonb_build_object('ok', false, 'error', 'self'); end if;
  -- the coach row is locked: no new student can be added to this coach while it is being deleted
  perform 1 from public.coaches c where c.user_id = p_user for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  if v_email is not null and exists (select 1 from public.app_admins a where a.email = v_email) then
    return jsonb_build_object('ok', false, 'error', 'admin');
  end if;
  select count(*) into v_students from public.students s where s.coach_id = p_user;
  -- anonymous device accounts of this coach's students (never a coach, never the target itself)
  select coalesce(array_agg(u.id), '{}') into v_devices
    from public.students s join auth.users u on u.id = s.user_id
   where s.coach_id = p_user and u.is_anonymous is true and u.id <> p_user
     and not exists (select 1 from public.coaches c where c.user_id = u.id);
  begin
    if v_email is not null then delete from public.coach_allowlist a where a.email = v_email; end if;
    delete from auth.users u where u.id = p_user;            -- cascades through public.coaches
    delete from auth.users u where u.id = any (v_devices);   -- the students' devices (their rows are gone already)
    delete from public.redeem_attempts r where r.user_id = p_user or r.user_id = any (v_devices);
    delete from public.login_attempts l where l.user_id = p_user or l.user_id = any (v_devices);
    delete from public.coach_invite_attempts t where t.user_id = p_user;
  exception when others then
    -- everything inside this block is rolled back: the coach and all the data stay as they were
    return jsonb_build_object('ok', false, 'error', 'delete_failed', 'code', sqlstate);
  end;
  return jsonb_build_object('ok', true, 'students', v_students);
end $$;

-- ------------------------------------------------------------------ privileges
revoke execute on function public.admin_coaches(), public.admin_delete_coach(uuid) from public, anon;
grant execute on function public.admin_coaches(), public.admin_delete_coach(uuid) to authenticated;

-- ------------------------------------------------------------------ 3. cleanup
-- The example e-mail from the instruction of 20261203000001 was inserted into app_admins by mistake.
-- It is not a real address; removing it changes nothing for the real administrator.
delete from public.app_admins where email = 'твоя@почта.com';
