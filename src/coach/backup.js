// @ts-check
// "Скачать копию облака": everything the coach has in the cloud, as one JSON file.
// Fields are whitelisted: no passwords, hashes, invite codes, device / auth ids.
// "Восстановить из копии": the file is untrusted input; it is validated and can be viewed
// (statistics) or its sets added to the local library. Nothing is written back to the cloud.
import { rowToItem } from '../sync/model.js';

export var CLOUD_BACKUP_FORMAT = 'shakhmatnaya-tetrad-cloud';
export var CLOUD_BACKUP_VERSION = 1;

var F = {
  student: ['id', 'nick', 'created_at', 'bound_at', 'last_seen_at', 'has_password', 'consent_at'],
  set: ['id', 'title', 'source', 'created_at', 'allow_solution', 'topic'],
  item: ['id', 'set_id', 'position', 'kind', 'title', 'start_fen', 'movetext', 'created_at'],
  assignment: ['set_id', 'student_id', 'assigned_at'],
  progress: ['student_id', 'item_id', 'n', 'ok', 'clean', 'fail', 'box', 'last_at', 'due_at', 'res', 'updated_at'],
  attempt: ['id', 'student_id', 'item_id', 'result', 'mistakes', 'hints', 'seconds', 'at'],
  lesson: ['id', 'students', 'status', 'started_at', 'ended_at'],
  game: ['id', 'student_id', 'start_fen', 'movetext', 'opponent', 'event', 'result', 'color', 'played_on', 'created_at', 'updated_at', 'reviewed_at', 'source', 'engine_level'],
  group: ['id', 'name', 'created_at', 'students'], // (20261223) students: ids
  // «Темы» (20261203): titles, notes, order and links (ids and titles); deleted ones as tombstones
  topic: ['id', 'level', 'section', 'position', 'title', 'note', 'tpl', 'links', 'deleted', 'changed_at']
};
var LINK_KEYS = ['k', 'b', 'i', 's', 't'];

/** @param {any} o @param {string[]} keys */
function pick(o, keys) {
  /** @type {Record<string, any>} */
  var out = {};
  if (!o || typeof o !== 'object') return out;
  keys.forEach(function (k) { if (o[k] !== undefined) out[k] = o[k]; });
  return out;
}
/** @param {any} a @param {string[]} keys */
function list(a, keys) { return Array.isArray(a) ? a.filter(function (x) { return x && typeof x === 'object'; }).map(function (x) { return pick(x, keys); }) : []; }

/**
 * raw: { coach: {display_name}, students, sets, items, assignments, progress, attempts, lessons, games, topics, groups, members }
 * @returns {Record<string, any>}
 */
export function makeCloudBackup(raw, now) {
  raw = raw || {};
  var items = list(raw.items, F.item);
  var sets = list(raw.sets, F.set).map(function (s) {
    return Object.assign(s, {
      items: items.filter(function (i) { return i.set_id === s.id; }).sort(function (a, b) { return (a.position || 0) - (b.position || 0); })
        .map(function (i) { var c = Object.assign({}, i); delete c.set_id; return c; })
    });
  });
  return {
    app: CLOUD_BACKUP_FORMAT, version: CLOUD_BACKUP_VERSION, created: new Date(now || Date.now()).toISOString(),
    note: 'Копия данных тренера из облака. Без паролей, кодов и служебных идентификаторов входа.',
    coach: { display_name: raw.coach && typeof raw.coach.display_name === 'string' ? raw.coach.display_name : '' },
    students: list(raw.students, F.student),
    sets: sets,
    assignments: list(raw.assignments, F.assignment),
    progress: list(raw.progress, F.progress),
    attempts: list(raw.attempts, F.attempt),
    lessons: list(raw.lessons, F.lesson),
    games: list(raw.games, F.game),
    topics: list(raw.topics, F.topic),
    groups: list(raw.groups, F.group).map(function (g) {
      return Object.assign(g, { students: Array.isArray(g.students) ? g.students : list(raw.members, ['group_id', 'student_id']).filter(function (m) { return m.group_id === g.id; }).map(function (m) { return m.student_id; }) });
    })
  };
}

/** A topic row of a file: every field checked (links: known keys, strings clipped). @param {any} t */
function topicRow(t) {
  if (!t || typeof t.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(t.id)) return null;
  if (['novice', 'r34', 'r12', 'cms'].indexOf(t.level) < 0 || ['tactics', 'endgame', 'strategy', 'opening', 'calc'].indexOf(t.section) < 0) return null;
  var links = (Array.isArray(t.links) ? t.links : []).slice(0, 300).filter(function (l) { return l && typeof l === 'object' && ['item', 'sec', 'book'].indexOf(l.k) >= 0; })
    .map(function (l) {
      /** @type {Record<string, string>} */
      var o = {};
      LINK_KEYS.forEach(function (k) { if (typeof l[k] === 'string' && l[k]) o[k] = l[k].slice(0, k === 's' ? 300 : k === 't' ? 120 : 100); });
      return o;
    });
  return { id: t.id, level: t.level, section: t.section, position: num(t.position, 0, 100000), title: str(t.title, 120), note: str(t.note, 200),
    tpl: typeof t.tpl === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.tpl) ? t.tpl : null, links: t.deleted === true ? [] : links,
    deleted: t.deleted === true, changed_at: num(t.changed_at, 0, 1e15) };
}

function str(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
function num(v, lo, hi) { var n = Math.floor(Number(v)); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; }
function date(v) { return typeof v === 'string' && !isNaN(Date.parse(v)) ? v : null; }
function id(v) { return typeof v === 'string' && v.length > 0 && v.length <= 64 ? v : null; }

/**
 * Validates a backup file. Unknown fields are dropped (also any password / hash a tampered file may add).
 * @param {string} text
 * @returns {{ok: true, backup: any, summary: Record<string, number>} | {ok: false, error: string}}
 */
export function parseCloudBackup(text) {
  if (typeof text !== 'string' || text.length > 60 * 1024 * 1024) return { ok: false, error: 'Файл слишком большой или пустой.' };
  var o;
  try { o = JSON.parse(text); } catch (e) { return { ok: false, error: 'Это не JSON-файл.' }; }
  if (!o || o.app !== CLOUD_BACKUP_FORMAT) return { ok: false, error: 'Это не копия облака «Шахматной тетради». Копия библиотеки открывается в «Данные → Восстановить».' };
  if (num(o.version, 0, 1e6) > CLOUD_BACKUP_VERSION) return { ok: false, error: 'Копия сделана более новой версией приложения. Обновите приложение.' };
  var b = makeCloudBackup({
    coach: o.coach,
    students: (Array.isArray(o.students) ? o.students : []).map(function (s) {
      return { id: id(s && s.id), nick: str(s && s.nick, 40), created_at: date(s && s.created_at), bound_at: date(s && s.bound_at),
        last_seen_at: date(s && s.last_seen_at), has_password: !!(s && s.has_password), consent_at: date(s && s.consent_at) };
    }).filter(function (s) { return s.id; }),
    sets: (Array.isArray(o.sets) ? o.sets : []).map(function (s) {
      return { id: id(s && s.id), title: str(s && s.title, 120) || 'Набор', source: str(s && s.source, 200), created_at: date(s && s.created_at), allow_solution: !!(s && s.allow_solution), topic: str(s && s.topic, 120) || null };
    }).filter(function (s) { return s.id; }),
    items: [].concat.apply([], (Array.isArray(o.sets) ? o.sets : []).map(function (s) {
      return (s && Array.isArray(s.items) ? s.items : []).map(function (i) {
        return { id: id(i && i.id), set_id: id(s.id), position: num(i && i.position, 0, 1e6), kind: i && i.kind === 'game' ? 'game' : 'puzzle',
          title: str(i && i.title, 120), start_fen: str(i && i.start_fen, 100), movetext: str(i && i.movetext, 20000), created_at: date(i && i.created_at) };
      }).filter(function (i) { return i.id && i.set_id; });
    })),
    assignments: (Array.isArray(o.assignments) ? o.assignments : []).map(function (a) {
      return { set_id: id(a && a.set_id), student_id: id(a && a.student_id), assigned_at: date(a && a.assigned_at) };
    }).filter(function (a) { return a.set_id && a.student_id; }),
    progress: (Array.isArray(o.progress) ? o.progress : []).map(function (p) {
      return { student_id: id(p && p.student_id), item_id: id(p && p.item_id), n: num(p && p.n, 0, 1e6), ok: num(p && p.ok, 0, 1e6), clean: num(p && p.clean, 0, 1e6),
        fail: num(p && p.fail, 0, 1e6), box: num(p && p.box, 0, 5), last_at: date(p && p.last_at), due_at: date(p && p.due_at),
        res: p && ['clean', 'help', 'fail'].indexOf(p.res) >= 0 ? p.res : '', updated_at: date(p && p.updated_at) };
    }).filter(function (p) { return p.student_id && p.item_id; }),
    attempts: (Array.isArray(o.attempts) ? o.attempts : []).map(function (a) {
      return { id: id(a && a.id), student_id: id(a && a.student_id), item_id: id(a && a.item_id), result: a && ['clean', 'help', 'fail'].indexOf(a.result) >= 0 ? a.result : null,
        mistakes: num(a && a.mistakes, 0, 99), hints: num(a && a.hints, 0, 9), seconds: a && a.seconds != null ? num(a.seconds, 0, 86400) : null, at: date(a && a.at) };
    }).filter(function (a) { return a.student_id && a.item_id && a.result && a.at; }),
    lessons: (Array.isArray(o.lessons) ? o.lessons : []).map(function (l) {
      return { id: id(l && l.id), students: Array.isArray(l && l.students) ? l.students.filter(id).slice(0, 30) : [], status: l && l.status === 'live' ? 'live' : 'ended',
        started_at: date(l && l.started_at), ended_at: date(l && l.ended_at) };
    }).filter(function (l) { return l.id; }),
    games: (Array.isArray(o.games) ? o.games : []).map(function (g) {
      return { id: id(g && g.id), student_id: id(g && g.student_id), start_fen: str(g && g.start_fen, 100), movetext: str(g && g.movetext, 20000),
        opponent: str(g && g.opponent, 60), event: str(g && g.event, 80), result: g && ['*', '1-0', '0-1', '1/2-1/2'].indexOf(g.result) >= 0 ? g.result : '*',
        color: g && g.color === 'b' ? 'b' : 'w', played_on: g && typeof g.played_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g.played_on) ? g.played_on : null,
        created_at: date(g && g.created_at), updated_at: date(g && g.updated_at), reviewed_at: date(g && g.reviewed_at),
        source: g && ['engine', 'coach', 'room'].indexOf(g.source) >= 0 ? g.source : 'otb', engine_level: g && g.source === 'engine' && g.engine_level != null ? num(g.engine_level, 1, 8) : null };
    }).filter(function (g) { return g.id && g.student_id; }),
    topics: (Array.isArray(o.topics) ? o.topics : []).slice(0, 5000).map(topicRow).filter(Boolean),
    groups: (Array.isArray(o.groups) ? o.groups : []).slice(0, 200).map(function (g) {
      return { id: id(g && g.id), name: str(g && g.name, 40), created_at: date(g && g.created_at), students: Array.isArray(g && g.students) ? g.students.filter(id).slice(0, 100) : [] };
    }).filter(function (g) { return g.id && g.name; })
  }, Date.parse(o.created) || Date.now());
  b.created = date(o.created) || b.created;
  var items = b.sets.reduce(function (n, s) { return n + s.items.length; }, 0);
  return { ok: true, backup: b, summary: { students: b.students.length, sets: b.sets.length, items: items, assignments: b.assignments.length, progress: b.progress.length, attempts: b.attempts.length, games: b.games.length,
    topics: b.topics.filter(function (t) { return !t.deleted; }).length, groups: b.groups.length } };
}

/** The backup in the shape coach/stats.js expects (view mode). */
export function backupToData(b) {
  return {
    students: b.students, sets: b.sets, assignments: b.assignments, progress: b.progress, attempts: b.attempts, games: b.games || [], missing: [],
    items: [].concat.apply([], b.sets.map(function (s) { return s.items.map(function (i) { return Object.assign({ set_id: s.id }, i); }); }))
  };
}

export var RESTORED_PREFIX = 'cloud-copy-';

/**
 * Sets from the backup as the coach's own local books (not linked to the cloud; can be assigned again).
 * Items with an invalid position are skipped.
 */
export function backupSetsToBooks(b, now) {
  now = now || Date.now();
  return b.sets.map(function (s, k) {
    var items = s.items.map(function (i) { return rowToItem(i); }).filter(Boolean);
    return { id: RESTORED_PREFIX + s.id, name: (s.title || 'Набор') + ' (из копии облака)', created: now + k, items: items };
  }).filter(function (bk) { return bk.items.length > 0; });
}
