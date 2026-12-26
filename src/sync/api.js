// Thin API over a Supabase client. The client is injected (a fake one in tests).
// All calls go through Row Level Security; nothing here needs a privileged key.
import { normalizeCode } from './code.js';
import { normEmail } from './auth-landing.js';
import { newUuid } from './model.js';

function unwrap(res) {
  if (res && res.error) { var e = new Error(res.error.message || String(res.error)); e.code = res.error.code; throw e; }
  return res ? res.data : null;
}

// The cloud has no table / function from a later migration yet (PostgREST / Postgres error).
export function isMissing(e, name) {
  var m = String((e && (e.message || e.code)) || e || '');
  return new RegExp(name).test(m) && /PGRST20[25]|42883|42P01|schema cache|does not exist|Could not find/i.test(m + ' ' + ((e && e.code) || ''));
}

// PostgREST returns at most 1000 rows per request (Supabase default): read page by page.
// build(from, to) -> query with .range(from, to). Returns { data, error }.
export async function fetchAll(build, pageSize) {
  pageSize = pageSize || 1000;
  var out = [];
  for (var from = 0; from < 200000; from += pageSize) {
    var r = await build(from, from + pageSize - 1);
    if (r && r.error) return { data: null, error: r.error };
    var rows = (r && r.data) || [];
    out = out.concat(rows);
    if (rows.length < pageSize) break;
  }
  return { data: out, error: null };
}

// All rows of a table (through RLS), page by page, in a stable order (paging needs one).
function pageAll(client, table, cols, orders) {
  return fetchAll(function (a, b) {
    var q = client.from(table).select(cols);
    (orders || []).forEach(function (o) { q = q.order(o); });
    return q.range(a, b);
  });
}

// the students' games in the coach's overview (without the moves)
var TOPIC_COLS = 'id, level, section, position, title, note, tpl, links, deleted, changed_at';
var GAME_COLS = 'id, student_id, opponent, event, result, color, played_on, created_at, updated_at, reviewed_at';

export function createApi(client, opts) {
  opts = opts || {};
  var redirectTo = opts.redirectTo || null;
  // opts.captcha: () => Promise<token> when CAPTCHA is switched on (sync/captcha.js); otherwise null
  var captcha = typeof opts.captcha === 'function' ? opts.captcha : null;
  async function withCaptcha(o) { if (captcha) o.captchaToken = await captcha(); return o; }
  async function anonSignIn() { return client.auth.signInAnonymously(captcha ? { options: await withCaptcha({}) } : undefined); }
  async function rpc(fn, args) { return unwrap(await client.rpc(fn, args || {})); }
  // the row of a new set
  function setRow(coachId, set) {
    var row = { coach_id: coachId, title: set.title, source: set.source };
    // allow_solution comes with the 20261118 migration; it is sent only when the coach ticks it
    if (set.allowSolution) row.allow_solution = true;
    // topic (the name of a «Темы» topic) comes with the 20261203 migration: without it the set is created without the name
    if (set.topic) row.topic = String(set.topic).slice(0, 120);
    return row;
  }
  // The students who have a set.
  async function setStudents(setId) {
    return (unwrap(await fetchAll(function (a, b) { return client.from('assignments').select('student_id').eq('set_id', setId).order('student_id').range(a, b); })) || []).map(function (r) { return r.student_id; });
  }
  // The coach's set with the same name, source, setting and exactly the same records, or null.
  async function findSameSet(coachId, set) {
    // all columns: allow_solution may be missing in an older cloud
    var sets = unwrap(await client.from('sets').select('*').eq('coach_id', coachId).eq('title', set.title).eq('source', set.source).order('created_at')) || [];
    var line = function (r) { return JSON.stringify([r.position, r.kind, r.title, r.start_fen, r.movetext]); };
    var want = set.rows.map(line).sort().join();
    for (var i = 0; i < sets.length; i++) {
      if (!!sets[i].allow_solution !== !!set.allowSolution) continue;
      var id = sets[i].id;
      var items = unwrap(await fetchAll(function (a, b) { return client.from('set_items').select('position, kind, title, start_fen, movetext').eq('set_id', id).order('id').range(a, b); })) || [];
      if (items.map(line).sort().join() === want) return id;
    }
    return null;
  }
  // The coach's groups of students (migration 20261223000001): {groups, members}, or null before it.
  // whoami() says whether the tables are there: a question to a missing table is a 404 in the console.
  async function fetchGroups() {
    var me = await rpc('whoami');
    if (!me || me.groups !== true) return null;
    var r = await Promise.all([pageAll(client, 'groups', 'id, name, created_at' + (me.leaders === true ? ', leaders' : ''), ['created_at', 'id']), pageAll(client, 'group_members', 'group_id, student_id', ['group_id', 'student_id'])]);
    if (r.some(function (x) { return x.error && isMissing(x.error, 'group'); })) return null; // right after the SQL the API may not know the tables yet
    return { groups: unwrap(r[0]) || [], members: unwrap(r[1]) || [], leaders: me.leaders === true };
  }
  async function session() { var r = await client.auth.getSession(); return (r && r.data && r.data.session) || null; }

  return {
    session: session,
    whoami: function () { return rpc('whoami'); },
    onAuthChange: function (cb) { return client.auth.onAuthStateChange(function (ev, s) { cb(ev, s); }); },

    // ---- coach ----
    // The e-mail is trimmed and lower-cased before every auth call; the password is sent exactly as
    // typed (never trimmed), the same way on sign-up, sign-in and a new password.
    coachSignIn: async function (email, password) {
      var o = await withCaptcha({});
      var e = normEmail(email);
      return unwrap(await client.auth.signInWithPassword(captcha ? { email: e, password: password, options: o } : { email: e, password: password }));
    },
    // invite: a coach invitation token (or null). It is kept in the new account's metadata, so the
    // invitation works whichever browser opens the confirmation e-mail (an iPhone's Gmail opens its own).
    coachSignUp: async function (email, password, invite) {
      var o = redirectTo ? { emailRedirectTo: redirectTo } : {};
      if (invite) o.data = { coach_invite: invite };
      return unwrap(await client.auth.signUp({ email: normEmail(email), password: password, options: await withCaptcha(o) }));
    },
    sendMagicLink: async function (email, invite) {
      var o = Object.assign({ shouldCreateUser: true }, redirectTo ? { emailRedirectTo: redirectTo } : {});
      if (invite) o.data = { coach_invite: invite };
      return unwrap(await client.auth.signInWithOtp({ email: normEmail(email), options: await withCaptcha(o) }));
    },
    // «Забыли пароль?»: an e-mail with a link back to the app (?reset=1 marks it, so that a link opened
    // in another browser gets its own message). Supabase answers the same for an unknown e-mail.
    resetPassword: async function (email) {
      var o = redirectTo ? { redirectTo: redirectTo + (redirectTo.indexOf('?') >= 0 ? '&' : '?') + 'reset=1' } : {};
      return unwrap(await client.auth.resetPasswordForEmail(normEmail(email), await withCaptcha(o)));
    },
    // a link of the e-mail template with the token hash (works in any browser): signs in
    verifyEmailLink: async function (tokenHash, type) {
      return unwrap(await client.auth.verifyOtp({ token_hash: tokenHash, type: type }));
    },
    // the new password of the signed-in user (after the reset link)
    setPassword: async function (password) {
      return unwrap(await client.auth.updateUser({ password: password }));
    },
    // the invitation token kept in the signed-in user's metadata (or null); dropped once spent
    accountInvite: async function () {
      var s = await session();
      var t = s && s.user && s.user.user_metadata && s.user.user_metadata.coach_invite;
      return typeof t === 'string' ? t : null;
    },
    dropAccountInvite: async function () {
      try { await client.auth.updateUser({ data: { coach_invite: null } }); } catch (e) { /* the server spent it anyway */ }
    },
    becomeCoach: function (name) { return rpc('become_coach', { p_display_name: name || null }); },
    signOut: async function () { return unwrap(await client.auth.signOut()); },

    listStudents: async function () {
      // has_password comes with the 20261116 migration; before it is run, list without it
      var r = await client.from('students').select('id, nick, bound_at, last_seen_at, created_at, has_password').order('created_at');
      if (r.error && /has_password/.test(r.error.message || '')) r = await client.from('students').select('id, nick, bound_at, last_seen_at, created_at').order('created_at');
      return unwrap(r);
    },
    // Stage 6: a student is created only with the parent's consent (the cloud stores the date).
    // A cloud without migration 20261122000002 has only the old one-argument function: then the
    // consent is checked by the app only and the date is not stored (consentNotStored).
    createStudent: async function (nick, parentConsent) {
      if (parentConsent !== true) return { ok: false, error: 'consent_required' };
      try { return await rpc('create_student', { p_nick: nick, p_parent_consent: true }); }
      catch (e) {
        if (!isMissing(e, 'create_student')) throw e;
        var r = await rpc('create_student', { p_nick: nick });
        if (r && r.ok) r.consentNotStored = true;
        return r;
      }
    },
    setParentConsent: function (studentId) { return rpc('set_parent_consent', { p_student_id: studentId }); },
    reissueInvite: function (studentId) { return rpc('reissue_invite', { p_student_id: studentId }); },
    deleteStudent: async function (studentId) { return unwrap(await client.from('students').delete().eq('id', studentId)); },
    renameStudent: async function (studentId, nick) { return unwrap(await client.from('students').update({ nick: nick }).eq('id', studentId)); },

    // set = { title, source, rows: [{position, kind, title, start_fen, movetext}] }
    createSetAndAssign: async function (coachId, set, studentIds) {
      var row = setRow(coachId, set);
      var res = await client.from('sets').insert(row).select('id').single();
      if (res.error && row.topic && /topic/.test(res.error.message || '')) { delete row.topic; res = await client.from('sets').insert(row).select('id').single(); }
      var created = unwrap(res);
      var setId = created.id;
      if (set.rows.length) unwrap(await client.from('set_items').insert(set.rows.map(function (r) { return Object.assign({ set_id: setId }, r); })));
      if (studentIds.length) unwrap(await client.from('assignments').insert(studentIds.map(function (sid) { return { set_id: setId, student_id: sid }; })));
      return setId;
    },
    // A set for a whole group: one set in the cloud, every student at most once. The caller keeps `plan`
    // ({} at first) between presses of the button: after a lost connection the same call goes on with the
    // same set (the ids are chosen here, rows that arrived are skipped). A set of this coach with the same
    // name, source, setting and records is used again instead of a copy.
    // Returns the students who had the set before: { setId, already: [ids] }
    assignSet: async function (coachId, set, studentIds, plan) {
      if (!plan.setId) {
        var twin = await findSameSet(coachId, set);
        plan.itemIds = twin ? [] : set.rows.map(function () { return newUuid(); });
        plan.ready = !!twin;
        plan.setId = twin || newUuid();
      }
      if (!plan.ready) {
        var skip = { onConflict: 'id', ignoreDuplicates: true };
        var row = Object.assign({ id: plan.setId }, setRow(coachId, set));
        var res = await client.from('sets').upsert(row, skip);
        if (res.error && row.topic && /topic/.test(res.error.message || '')) { delete row.topic; res = await client.from('sets').upsert(row, skip); }
        unwrap(res);
        unwrap(await client.from('set_items').upsert(set.rows.map(function (r, i) { return Object.assign({ id: plan.itemIds[i], set_id: plan.setId }, r); }), skip));
        plan.ready = true;
      }
      var have = await setStudents(plan.setId);
      var rest = studentIds.filter(function (id) { return have.indexOf(id) < 0; });
      if (rest.length) {
        unwrap(await client.from('assignments').upsert(rest.map(function (sid) { return { set_id: plan.setId, student_id: sid }; }), { onConflict: 'set_id,student_id', ignoreDuplicates: true }));
      }
      return { setId: plan.setId, already: studentIds.filter(function (id) { return have.indexOf(id) >= 0; }) };
    },
    setStudents: setStudents,
    // false: there is no such set any more
    renameSet: async function (id, title) { return (unwrap(await client.from('sets').update({ title: title }).eq('id', id).select('id')) || []).length > 0; },
    // Everything the coach's screen needs. since: attempts newer than this (ms); default 5 weeks.
    // Tables of later migrations may be missing: then the field is empty and flagged.
    coachOverview: async function (since) {
      var sinceIso = new Date(since || Date.now() - 35 * 864e5).toISOString();
      var page = function (table, cols, orders) { return pageAll(client, table, cols, orders); };
      var r = await Promise.all([
        page('students', 'id, nick, bound_at, last_seen_at, created_at, has_password, consent_at', ['created_at', 'id']),
        page('sets', 'id, title, source, created_at, allow_solution', ['created_at', 'id']),
        page('assignments', 'set_id, student_id, assigned_at', ['set_id', 'student_id']),
        page('set_items', 'id, set_id, position, kind, title', ['id']),
        page('progress', 'student_id, item_id, n, ok, clean, fail, box, res, due_at, last_at', ['student_id', 'item_id']),
        fetchAll(function (a, b) { return client.from('attempts').select('id, student_id, item_id, result, mistakes, hints, seconds, at').gte('at', sinceIso).order('at').order('id').range(a, b); }),
        // the students' games without the moves (they are read when the coach opens a game)
        page('student_games', GAME_COLS + ', source, engine_level', ['created_at', 'id']),
        fetchGroups()
      ]);
      var missing = [];
      // older clouds: consent_at (20261122000002), has_password (20261116000001), allow_solution (20261118000001)
      if (r[0].error && /consent_at|has_password/.test(r[0].error.message || '')) {
        missing.push('consent');
        r[0] = await page('students', 'id, nick, bound_at, last_seen_at, created_at, has_password', ['created_at', 'id']);
        if (r[0].error && /has_password/.test(r[0].error.message || '')) r[0] = await page('students', 'id, nick, bound_at, last_seen_at, created_at', ['created_at', 'id']);
      }
      if (r[1].error && /allow_solution/.test(r[1].error.message || '')) r[1] = await page('sets', 'id, title, source, created_at', ['created_at', 'id']);
      var attempts = [];
      if (r[5].error) { if (isMissing(r[5].error, 'attempts')) missing.push('attempts'); else unwrap(r[5]); }
      else attempts = r[5].data || [];
      var games = [];
      // source / engine_level come with the «Играть» migration (20261126000001)
      if (r[6].error && /source|engine_level/.test(r[6].error.message || '')) { missing.push('play'); r[6] = await page('student_games', GAME_COLS, ['created_at', 'id']); }
      if (r[6].error) { if (isMissing(r[6].error, 'student_games')) missing.push('games'); else unwrap(r[6]); }
      else games = r[6].data || [];
      return { students: unwrap(r[0]), sets: unwrap(r[1]), assignments: unwrap(r[2]), items: unwrap(r[3]), progress: unwrap(r[4]), attempts: attempts, games: games,
        groups: r[7] ? r[7].groups : null, members: r[7] ? r[7].members : [], leaders: !!r[7] && r[7].leaders, missing: missing };
    },
    // ---- groups of students (migration 20261223000001). The owner is always the signed-in coach; the
    // database refuses another coach's group or student.
    createGroup: async function (name) { return unwrap(await client.from('groups').insert({ name: name }).select('id, name, created_at').single()); },
    // false: there is no such group any more
    renameGroup: async function (id, name) { return (unwrap(await client.from('groups').update({ name: name }).eq('id', id).select('id')) || []).length > 0; },
    // the leaderboard (migration 20261226000001): whoami() says leaders: true when it is there
    setGroupLeaders: async function (id, on) { return (unwrap(await client.from('groups').update({ leaders: on }).eq('id', id).select('id')) || []).length > 0; },
    groupLeaders: function (id) { return rpc('group_leaders', { p_group: id }); },
    myLeaders: function () { return rpc('my_leaders'); },
    deleteGroup: async function (id) { return unwrap(await client.from('groups').delete().eq('id', id)); },
    // rows: [{group_id, student_id}]; those already there (another device) are skipped
    addGroupMembers: async function (rows) { return unwrap(await client.from('group_members').upsert(rows, { onConflict: 'group_id,student_id', ignoreDuplicates: true })); },
    removeGroupMembers: async function (groupIds, studentIds) { return unwrap(await client.from('group_members').delete().in('group_id', groupIds).in('student_id', studentIds)); },

    // One student's game with the moves (RLS: the coach of this student, or the student).
    studentGame: async function (id) {
      var cols = 'id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, reviewed_at';
      var r = await client.from('student_games').select(cols + ', source, engine_level').eq('id', id).single();
      if (r.error && /source|engine_level/.test(r.error.message || '')) r = await client.from('student_games').select(cols).eq('id', id).single();
      return unwrap(r);
    },
    // The coach marks a game as gone through (or not). Returns { ok, reviewed_at } / { ok: false, error }.
    markGameReviewed: function (id, reviewed) { return rpc('mark_game_reviewed', { p_id: id, p_reviewed: reviewed !== false }); },

    // Everything of this coach for «Скачать копию облака». Only whitelisted columns are read:
    // no user ids of devices, no codes, no password hashes (those tables are closed to the API anyway).
    coachBackup: async function () {
      var page = function (table, cols, orders) { return pageAll(client, table, cols, orders); };
      var optional = async function (table, cols, fallbackCols, orders) {
        var r = await page(table, cols, orders);
        if (r.error && fallbackCols && /consent_at|has_password|allow_solution|source|engine_level|topic/.test(r.error.message || '')) r = await page(table, fallbackCols, orders);
        if (r.error && fallbackCols && /allow_solution/.test(r.error.message || '') && table === 'sets') r = await page(table, 'id, title, source, created_at', orders);
        if (r.error && isMissing(r.error, table)) return [];
        return unwrap(r);
      };
      var r = await Promise.all([
        page('coaches', 'display_name', ['user_id']),
        optional('students', 'id, nick, created_at, bound_at, last_seen_at, has_password, consent_at', 'id, nick, created_at, bound_at, last_seen_at', ['created_at', 'id']),
        optional('sets', 'id, title, source, created_at, allow_solution, topic', 'id, title, source, created_at, allow_solution', ['created_at', 'id']),
        page('set_items', 'id, set_id, position, kind, title, start_fen, movetext, created_at', ['set_id', 'position', 'id']),
        page('assignments', 'set_id, student_id, assigned_at', ['set_id', 'student_id']),
        page('progress', 'student_id, item_id, n, ok, clean, fail, box, last_at, due_at, res, updated_at', ['student_id', 'item_id']),
        optional('attempts', 'id, student_id, item_id, result, mistakes, hints, seconds, at', null, ['at', 'id']),
        optional('lessons', 'id, students, status, started_at, ended_at', null, ['started_at', 'id']),
        optional('student_games', 'id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, reviewed_at, source, engine_level',
          'id, student_id, start_fen, movetext, opponent, event, result, color, played_on, created_at, updated_at, reviewed_at', ['created_at', 'id']),
        // «Темы» (20261203): titles, notes and links (ids and names) only
        optional('coach_topics', TOPIC_COLS, null, ['id']),
        fetchGroups()
      ]);
      var coach = unwrap(r[0]);
      return { coach: (coach && coach[0]) || {}, students: r[1], sets: r[2], items: unwrap(r[3]), assignments: unwrap(r[4]), progress: unwrap(r[5]), attempts: r[6], lessons: r[7], games: r[8], topics: r[9],
        groups: r[10] ? r[10].groups : [], members: r[10] ? r[10].members : [] };
    },

    // ---- student ----
    // Signs in anonymously if needed, then redeems the invite code. Returns {ok, error?, student_id, nick, coach_name}.
    studentJoin: async function (input) {
      var c = normalizeCode(input);
      if (!c.valid) return { ok: false, error: 'invalid_code' };
      if (!(await session())) {
        var a;
        try { a = await anonSignIn(); } catch (e) { return { ok: false, error: 'captcha', message: e && e.message }; }
        if (a && a.error) return { ok: false, error: 'anon_failed', message: a.error.message };
      }
      return rpc('redeem_invite_code', { p_code: c.code });
    },
    // Login + password (no e-mail): a new anonymous session takes over the student. Same answer as studentJoin.
    studentLogin: async function (login, pass) {
      if (!(await session())) {
        var a;
        try { a = await anonSignIn(); } catch (e) { return { ok: false, error: 'captcha', message: e && e.message }; }
        if (a && a.error) return { ok: false, error: 'anon_failed', message: a.error.message };
      }
      return rpc('student_login', { p_login: String(login || '').trim(), p_password: pass });
    },
    setStudentLogin: function (login, pass) { return rpc('set_student_login', { p_login: String(login || '').trim(), p_password: pass }); },
    myStudentLogin: async function () { try { return await rpc('my_student_login', {}); } catch (e) { return null; } },
    fetchAssigned: async function () {
      var items = 'set_items(id, position, kind, title, start_fen, movetext)';
      var r = await Promise.all([
        client.from('sets').select('id, title, source, created_at, allow_solution, topic, ' + items),
        client.from('progress').select('item_id, n, ok, clean, fail, box, last_at, due_at, res')
      ]);
      // before the 20261203 migration there is no topic column (the set has no topic name)
      if (r[0].error && /topic/.test(r[0].error.message || '')) r[0] = await client.from('sets').select('id, title, source, created_at, allow_solution, ' + items);
      // before the 20261118 migration there is no allow_solution column (the solution stays hidden)
      if (r[0].error && /allow_solution/.test(r[0].error.message || '')) r[0] = await client.from('sets').select('id, title, source, created_at, ' + items);
      return { sets: unwrap(r[0]) || [], progress: unwrap(r[1]) || [] };
    },
    pushProgress: function (rows) { return rpc('push_progress', { p_rows: rows }); },
    pushAttempts: function (rows) { return rpc('push_attempts', { p_rows: rows }); },
    // the student's own recorded games: [{id, start_fen, movetext, opponent, event, result, color, played_on, updated_at}] or {id, deleted}
    pushGames: function (rows) { return rpc('push_student_games', { p_rows: rows }); },

    // ---- «Темы» in the cloud (migration 20261203000001) ----
    // All rows of the coach (live and deleted): null when the cloud has no such table yet.
    fetchTopics: async function () {
      var r = await pageAll(client, 'coach_topics', TOPIC_COLS, ['id']);
      if (r.error && isMissing(r.error, 'coach_topics')) return null;
      return unwrap(r) || [];
    },
    // {ok, saved, skipped, limit} | null when the cloud has no push_topics yet
    pushTopics: async function (rows) {
      try { return await rpc('push_topics', { p_rows: rows }); }
      catch (e) { if (isMissing(e, 'push_topics')) return null; throw e; }
    },

    // ---- coach invitations (migration 20261203000001) ----
    // false also when the cloud has no such function yet
    isAdmin: async function () { try { return (await rpc('is_admin', {})) === true; } catch (e) { if (isMissing(e, 'is_admin')) return false; throw e; } },
    adminCoaches: function () { return rpc('admin_coaches', {}); },
    adminCreateInvite: function (note) { return rpc('admin_create_coach_invite', { p_note: note || null }); },
    adminRevokeInvite: function (id) { return rpc('admin_revoke_coach_invite', { p_id: id }); },
    // migration 20261204000001; before it the function is missing -> a clear code instead of an error
    adminDeleteCoach: async function (userId) {
      try { return await rpc('admin_delete_coach', { p_user: userId }); } catch (e) { if (isMissing(e, 'admin_delete_coach')) return { ok: false, error: 'no_delete' }; throw e; }
    },
    // {ok, already?} | {ok: false, error}; error 'no_invites' when the cloud has no such function yet
    acceptCoachInvite: async function (token, name) {
      try { return await rpc('accept_coach_invite', { p_token: token, p_display_name: name || null }); }
      catch (e) { if (isMissing(e, 'accept_coach_invite')) return { ok: false, error: 'no_invites' }; throw e; }
    },

    // ---- online lesson (migration 20261118000001) ----
    startLesson: function (studentIds) { return rpc('start_lesson', { p_students: studentIds }); },
    endLesson: function (lessonId) { return rpc('end_lesson', { p_lesson: lessonId }); },
    // student: { lesson_id, coach_name, started_at } or null
    myLiveLesson: function () { return rpc('my_live_lesson', {}); },
    // coach: the lesson that is still running (after a page reload), or null
    myCoachLesson: async function () {
      var since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
      var rows = unwrap(await client.from('lessons').select('id, students, started_at').eq('status', 'live').gt('started_at', since).order('started_at', { ascending: false }).limit(1));
      return rows && rows[0] ? { lesson_id: rows[0].id, students: rows[0].students, started_at: rows[0].started_at } : null;
    }
  };
}
