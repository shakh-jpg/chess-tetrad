-- ===== ШАГ 1. ВПИШИТЕ СВОЮ ПОЧТУ =====================================================
-- Замените ВПИШИТЕ_СВОЮ_ПОЧТУ ниже на свою почту (ту, с которой вы входите как тренер).
-- Кавычки оставьте. Пример: select set_config('tetrad.admin_email', 'name@example.com', false);
-- Если почту не вписать, всё остальное всё равно установится, только приглашения тренеров
-- будут недоступны (их можно включить позже: вписать почту и выполнить блок ещё раз).
-- ШАГ 2. Supabase покажет предупреждение «potential destructive operation» (в блоке есть
-- drop policy / alter table) — это нормально: нажмите «Run this query». Данные не удаляются.
-- ШАГ 3. Проверьте: Supabase → Authentication → Sign In / Providers → Email → «Confirm email»
-- включено (без подтверждения почты ни приглашение, ни вход тренера не сработают).
select set_config('tetrad.admin_email', 'ВПИШИТЕ_СВОЮ_ПОЧТУ', false);
-- =====================================================================================
--
-- «Темы» in the cloud + coach invitations by link + the student sees the topic of a set.
-- Run once in the Supabase SQL Editor after 20261130000001_takeback.sql. Safe to run again
-- (idempotent): only new tables / a nullable column are added, functions are replaced; existing
-- data is not changed. The app works without it (topics stay on the device, no invitations).
--
-- 1. coach_topics: the coach's list of topics (level, section, title, note, order) with LINKS to the
--    coach's own puzzles / sets / books: ids and titles only. Books, PDFs and positions never go
--    here (they stay on the coach's device). The coach reads own rows only; writes only through
--    push_topics() (last change wins: changed_at = the device's time of the change; a deleted topic
--    is kept as a row with deleted = true so other devices delete it too).
--    Limits: 500 live topics and 3000 rows per coach, 300 links per topic (128 KB at most), 600 rows
--    per call. A row over a limit is skipped and named in the answer (too_big / limit); the other rows
--    of the same call are saved.
-- 2. sets.topic: the topic name of an assigned set (null for older sets). The student reads it with
--    the set (existing RLS: only own assigned sets).
-- 3. Coach invitations. app_admins: the administrator's e-mail (step 1). The administrator creates a
--    one-time link (admin_create_coach_invite): a random token of 192 bits; the database keeps only
--    its sha256 hash; valid 7 days. A new coach opens the link, signs up with an e-mail, confirms it,
--    and after the sign-in accept_coach_invite() makes them a coach and spends the token in ONE
--    statement (a second use, an expired or revoked link does not work). 10 wrong tries per hour per
--    user. The administrator sees coaches (name, e-mail, since when) and invitations, and can revoke
--    an unused one. The administrator does NOT get access to other coaches' students: there is no
--    function or policy for that. The old way (coach_allowlist + become_coach) still works.
--    app_admins, coach_invites, coach_invite_attempts: no API access (RLS on, no policies, no grants).
-- 4. become_coach() (the old way through coach_allowlist): refuses a session that is already a
--    student's device (an e-mail user who joined with a student's code must not become a coach with
--    that student attached) and, for a NEW coach, an unconfirmed e-mail (as the invitations do).
--    A user who is a coach already keeps working (no new check for them).
-- =====================================================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------ 1. coach_topics
create table if not exists public.coach_topics (
  coach_id uuid not null references public.coaches (user_id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  level text not null check (level in ('novice', 'r34', 'r12', 'cms')),
  section text not null check (section in ('tactics', 'endgame', 'strategy', 'opening', 'calc')),
  position integer not null default 0 check (position between 0 and 100000),
  title text not null default '' check (char_length(title) <= 120),
  note text not null default '' check (char_length(note) <= 200),
  tpl text check (tpl is null or tpl ~ '^[A-Za-z0-9_-]{1,64}$'),
  links jsonb not null default '[]'::jsonb
    check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 300 and pg_column_size(links) <= 131072),
  deleted boolean not null default false,
  changed_at bigint not null default 0 check (changed_at >= 0),
  updated_at timestamptz not null default now(),
  primary key (coach_id, id),
  check (deleted or char_length(title) >= 1)
);
create index if not exists coach_topics_updated_idx on public.coach_topics (coach_id, updated_at);

alter table public.coach_topics enable row level security;
revoke all on public.coach_topics from public, anon, authenticated;
grant select on public.coach_topics to authenticated;
drop policy if exists coach_topics_select_own on public.coach_topics;
create policy coach_topics_select_own on public.coach_topics for select to authenticated
  using (coach_id = (select auth.uid()) and public.is_coach());

-- Links are rebuilt from known keys only: {k: item|sec|book, b: book id, i: item id, s: section, t: title}.
create or replace function public._topic_links(p_links jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'k', e ->> 'k', 'b', left(e ->> 'b', 100),
           'i', case when e ->> 'k' = 'item' then left(e ->> 'i', 100) end,
           's', case when e ->> 'k' = 'sec' then left(e ->> 's', 300) end,
           't', nullif(left(regexp_replace(coalesce(e ->> 't', ''), '[[:cntrl:]]', ' ', 'g'), 120), ''))) order by n), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_links) = 'array' then p_links else '[]'::jsonb end) with ordinality as x(e, n)
   where n <= 300 and jsonb_typeof(e) = 'object' and e ->> 'k' in ('item', 'sec', 'book')
     and coalesce(e ->> 'b', '') <> ''
     and (e ->> 'k' <> 'item' or coalesce(e ->> 'i', '') <> '')
     and (e ->> 'k' <> 'sec' or coalesce(e ->> 's', '') <> '')
$$;

-- The coach uploads changed topics: [{id, level, section, position, title, note, tpl, links, deleted, changed_at(ms)}].
-- A row is written only if it is newer than the stored one (changed_at), so the order of uploads from
-- two devices does not matter. Bad rows are skipped. Returns {ok, saved, skipped, limit}.
create or replace function public.push_topics(p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r jsonb;
  v_saved integer := 0;
  v_skipped integer := 0;
  v_limit boolean := false;
  v_n integer;
  v_id text;
  v_at bigint;
  v_del boolean;
  v_title text;
  v_exists boolean;
  v_live boolean;
  v_links jsonb;
  v_big jsonb := '[]'::jsonb;
begin
  if not public.is_coach() then return jsonb_build_object('ok', false, 'error', 'not_a_coach'); end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 600 then
    return jsonb_build_object('ok', false, 'error', 'bad_rows');
  end if;
  for r in select x from jsonb_array_elements(p_rows) as t(x) loop
    v_id := r ->> 'id';
    if jsonb_typeof(r) <> 'object' or coalesce(v_id, '') !~ '^[A-Za-z0-9_-]{1,64}$'
       or coalesce(r ->> 'changed_at', '') !~ '^[0-9]{1,15}$'
       or coalesce(r ->> 'level', '') not in ('novice', 'r34', 'r12', 'cms')
       or coalesce(r ->> 'section', '') not in ('tactics', 'endgame', 'strategy', 'opening', 'calc') then
      v_skipped := v_skipped + 1; continue;
    end if;
    v_at := (r ->> 'changed_at')::bigint;
    v_del := coalesce(r -> 'deleted' = 'true'::jsonb, false);
    v_title := left(btrim(regexp_replace(coalesce(r ->> 'title', ''), '[[:cntrl:]]', ' ', 'g')), 120);
    if not v_del and v_title = '' then v_skipped := v_skipped + 1; continue; end if;
    select true, not t.deleted into v_exists, v_live from public.coach_topics t where t.coach_id = auth.uid() and t.id = v_id;
    v_exists := coalesce(v_exists, false);
    -- links over the size limit: this row is skipped (the whole call must not fail on one big topic)
    v_links := case when v_del then '[]'::jsonb else public._topic_links(r -> 'links') end;
    if pg_column_size(v_links) > 131072 then
      v_big := v_big || to_jsonb(v_id); v_skipped := v_skipped + 1; continue;
    end if;
    -- a new live topic: within the limits
    if not v_del and not coalesce(v_live, false)
       and (select count(*) from public.coach_topics t where t.coach_id = auth.uid() and not t.deleted) >= 500 then
      v_limit := true; v_skipped := v_skipped + 1; continue;
    end if;
    if not v_exists and (select count(*) from public.coach_topics t where t.coach_id = auth.uid()) >= 3000 then
      v_limit := true; v_skipped := v_skipped + 1; continue;
    end if;
    insert into public.coach_topics as c (coach_id, id, level, section, position, title, note, tpl, links, deleted, changed_at, updated_at)
    values (auth.uid(), v_id, r ->> 'level', r ->> 'section',
            case when coalesce(r ->> 'position', '') ~ '^[0-9]{1,5}$' then least(100000, (r ->> 'position')::integer) else 0 end,
            case when v_del then '' else v_title end,
            case when v_del then '' else left(btrim(regexp_replace(coalesce(r ->> 'note', ''), '[[:cntrl:]]', ' ', 'g')), 200) end,
            case when coalesce(r ->> 'tpl', '') ~ '^[A-Za-z0-9_-]{1,64}$' then r ->> 'tpl' end,
            v_links, v_del, v_at, now())
    on conflict (coach_id, id) do update
      set level = excluded.level, section = excluded.section, position = excluded.position, title = excluded.title,
          note = excluded.note, tpl = excluded.tpl, links = excluded.links, deleted = excluded.deleted,
          changed_at = excluded.changed_at, updated_at = now()
      where c.changed_at < excluded.changed_at;
    get diagnostics v_n = row_count;
    if v_n = 0 then v_skipped := v_skipped + 1; else v_saved := v_saved + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'saved', v_saved, 'skipped', v_skipped, 'limit', v_limit, 'too_big', v_big);
end $$;

-- ------------------------------------------------------------------ 2. sets.topic
alter table public.sets add column if not exists topic text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sets_topic_check') then
    alter table public.sets add constraint sets_topic_check check (topic is null or char_length(topic) between 1 and 120);
  end if;
end $$;
grant update (title, source, allow_solution, topic) on public.sets to authenticated;

-- ------------------------------------------------------------------ 3. coach invitations
create table if not exists public.app_admins (
  email text primary key check (email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+$')
);
create table if not exists public.coach_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),  -- sha256 of the token; the token itself is never stored
  note text not null default '' check (char_length(note) <= 60),           -- the administrator's note: for whom
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists coach_invites_created_idx on public.coach_invites (created_at);
create table if not exists public.coach_invite_attempts (
  user_id uuid not null,
  at timestamptz not null default now(),
  ok boolean not null
);
create index if not exists coach_invite_attempts_user_idx on public.coach_invite_attempts (user_id, at);

alter table public.app_admins enable row level security;
alter table public.coach_invites enable row level security;
alter table public.coach_invite_attempts enable row level security;
revoke all on public.app_admins, public.coach_invites, public.coach_invite_attempts from public, anon, authenticated;

-- step 1: the administrator's e-mail (skipped while the placeholder is not replaced)
do $$
declare v_email text := lower(btrim(coalesce(current_setting('tetrad.admin_email', true), '')));
begin
  if v_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    insert into public.app_admins (email) values (v_email) on conflict (email) do nothing;
  else
    raise notice 'Почта администратора не вписана: приглашения тренеров пока недоступны.';
  end if;
end $$;

-- The caller is the administrator: a signed-in e-mail user with a CONFIRMED address from app_admins.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_anonymous() and exists (
    select 1 from auth.users u join public.app_admins a on a.email = lower(u.email)
     where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;

create or replace function public._invite_hash(p_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(p_token, 'sha256'), 'hex')
$$;

-- Administrator: a new one-time link. Returns the token ONCE (only its hash is stored).
-- At most 20 open invitations and 30 new ones per day.
create or replace function public.admin_create_coach_invite(p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token text;
  v_id uuid;
  v_exp timestamptz := now() + interval '7 days';
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_admin'); end if;
  if (select count(*) from public.coach_invites where used_at is null and revoked_at is null and expires_at > now()) >= 20
     or (select count(*) from public.coach_invites where created_at > now() - interval '1 day') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');  -- 32 symbols, 192 bits
  insert into public.coach_invites (token_hash, note, created_by, expires_at)
  values (public._invite_hash(v_token), left(btrim(regexp_replace(coalesce(p_note, ''), '[[:cntrl:]]', ' ', 'g')), 60), auth.uid(), v_exp)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'expires_ms', (extract(epoch from v_exp) * 1000)::bigint);
end $$;

-- Administrator: revoke an invitation that was not used yet.
create or replace function public.admin_revoke_coach_invite(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_admin'); end if;
  update public.coach_invites set revoked_at = now() where id = p_id and used_at is null and revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Administrator: coaches (name, e-mail, since) and invitations. Nothing about students.
create or replace function public.admin_coaches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then return jsonb_build_object('ok', false, 'error', 'not_admin'); end if;
  return jsonb_build_object('ok', true,
    'coaches', coalesce((select jsonb_agg(jsonb_build_object('name', c.display_name, 'email', u.email,
        'since_ms', (extract(epoch from c.created_at) * 1000)::bigint, 'me', c.user_id = auth.uid()) order by c.created_at, c.user_id)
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

-- A new coach after the sign-in: the token from the link makes this user a coach and is spent in
-- one statement. A student's device, an anonymous session or an unconfirmed e-mail cannot use it.
create or replace function public.accept_coach_invite(p_token text, p_display_name text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token text := btrim(coalesce(p_token, ''));
  v_name text := nullif(left(btrim(regexp_replace(coalesce(p_display_name, ''), '[[:cntrl:]]', ' ', 'g')), 60), '');
  v_hash text;
  v_id uuid;
  v_row public.coach_invites%rowtype;
begin
  if auth.uid() is null or public.is_anonymous() then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if not exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'email_not_confirmed');
  end if;
  if public.is_coach() then return jsonb_build_object('ok', true, 'already', true); end if;   -- the link stays unused
  if public.my_student_id() is not null then return jsonb_build_object('ok', false, 'error', 'student_cannot_coach'); end if;
  if (select count(*) from public.coach_invite_attempts
       where user_id = auth.uid() and not ok and at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;
  if v_token !~ '^[A-Za-z0-9_-]{20,100}$' then
    insert into public.coach_invite_attempts (user_id, ok) values (auth.uid(), false);
    return jsonb_build_object('ok', false, 'error', 'invite_invalid');
  end if;
  v_hash := public._invite_hash(v_token);
  update public.coach_invites set used_by = auth.uid(), used_at = now()
   where token_hash = v_hash and used_at is null and revoked_at is null and expires_at > now()
  returning id into v_id;
  if v_id is null then
    insert into public.coach_invite_attempts (user_id, ok) values (auth.uid(), false);
    select * into v_row from public.coach_invites where token_hash = v_hash;
    if not found then return jsonb_build_object('ok', false, 'error', 'invite_invalid'); end if;
    return jsonb_build_object('ok', false, 'error', case when v_row.used_at is not null then 'invite_used'
      when v_row.revoked_at is not null then 'invite_revoked' else 'invite_expired' end);
  end if;
  insert into public.coaches (user_id, display_name) values (auth.uid(), coalesce(v_name, 'Тренер'))
  on conflict (user_id) do nothing;
  insert into public.coach_invite_attempts (user_id, ok) values (auth.uid(), true);
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ 4. become_coach (old way + two checks for a new coach)
create or replace function public.become_coach(p_display_name text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_name text := nullif(btrim(coalesce(p_display_name, '')), '');
begin
  if auth.uid() is null or public.is_anonymous() then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in');
  end if;
  if not exists (select 1 from public.coach_allowlist a where a.email = v_email) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed');
  end if;
  if not public.is_coach() then
    if public.my_student_id() is not null then
      return jsonb_build_object('ok', false, 'error', 'student_cannot_coach');
    end if;
    if not exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null) then
      return jsonb_build_object('ok', false, 'error', 'email_not_confirmed');
    end if;
  end if;
  insert into public.coaches (user_id, display_name) values (auth.uid(), coalesce(left(v_name, 60), 'Тренер'))
  on conflict (user_id) do update set display_name = coalesce(left(v_name, 60), public.coaches.display_name);
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------ privileges
revoke execute on function public._topic_links(jsonb), public._invite_hash(text) from public, anon, authenticated;
revoke execute on function public.push_topics(jsonb), public.is_admin(), public.admin_create_coach_invite(text),
  public.admin_revoke_coach_invite(uuid), public.admin_coaches(), public.accept_coach_invite(text, text), public.become_coach(text)
  from public, anon;
grant execute on function public.push_topics(jsonb), public.is_admin(), public.admin_create_coach_invite(text),
  public.admin_revoke_coach_invite(uuid), public.admin_coaches(), public.accept_coach_invite(text, text), public.become_coach(text)
  to authenticated;
