// @ts-check
// Sections of the app and their addresses in the hash (#/tetrad, #/add, #/students, #/profile,
// #/tasks, #/new, #/students/<id>). Pure functions: no DOM, no history (see ui/shell.js).
//
// Roles:
//   'coach'   — signed in as a coach: Тетрадь, Добавить, Играть, Ученики, Темы, Профиль
//   'student' — signed in as a student: Задания, Тетрадь, Играть, Профиль (no coach tools)
//   'local'   — no cloud or not signed in: Тетрадь, Добавить, Играть (with the engine), Профиль.
//               #/students still opens and explains how to connect the cloud, but has no tab.

/** @typedef {'coach'|'student'|'local'} Role */
/** @typedef {{section: string, id?: string, sub?: string}} Route sub: a part of a student's card (#/students/<id>/games) */

export var SECTIONS = {
  tetrad: { title: 'Тетрадь' },
  add: { title: 'Добавить' },
  students: { title: 'Ученики' },
  profile: { title: 'Профиль' },
  tasks: { title: 'Задания' },
  play: { title: 'Играть' },
  topics: { title: 'Темы' },
  new: { title: 'Новая партия' }
};

/** Tabs of the section bar, in order. @param {Role} role @returns {string[]} */
export function tabsFor(role) {
  if (role === 'student') return ['tasks', 'tetrad', 'play', 'profile'];
  if (role === 'coach') return ['tetrad', 'add', 'play', 'students', 'topics', 'profile'];
  return ['tetrad', 'add', 'play', 'profile'];
}

/** Where the app opens without an address. @param {Role} role */
export function defaultSection(role) { return role === 'student' ? 'tasks' : 'tetrad'; }

/**
 * Sections that can be opened by address. A student never gets the coach's sections; a coach
 * has no «Задания». «Новая партия» is for everybody.
 * @param {Role} role @param {string} section
 */
export function allowed(role, section) {
  if (section === 'new' || section === 'tetrad' || section === 'profile' || section === 'play') return true;
  if (section === 'tasks') return role === 'student';
  if (section === 'add') return role !== 'student';
  if (section === 'students') return role !== 'student'; // 'local': a page that explains how to connect
  if (section === 'topics') return role === 'coach'; // «Темы»: the coach's curriculum (prototype)
  return false;
}

/**
 * Reads '#/students/abc' -> { section: 'students', id: 'abc' }. Anything that is not '#/<section>'
 * (an empty hash, an old link, a sign-in callback) gives null: the hash is not ours, keep it.
 * @param {string} hash
 * @returns {Route|null}
 */
export function parseHash(hash) {
  var m = /^#\/([a-z]+)(?:\/([^/?#]{1,80})(?:\/([a-z]{1,20}))?)?\/?$/.exec(String(hash || ''));
  if (!m || !Object.prototype.hasOwnProperty.call(SECTIONS, m[1]) || (m[3] && m[1] !== 'students')) return null;
  /** @type {Route} */
  var r = { section: m[1] };
  if (m[2] && m[1] === 'students') {
    try { r.id = decodeURIComponent(m[2]); if (m[3]) r.sub = m[3]; } catch (e) { /* a broken escape: the list */ }
  }
  return r;
}

/** @param {Route} r */
export function toHash(r) {
  return '#/' + r.section + (r.id ? '/' + encodeURIComponent(r.id) + (r.sub ? '/' + r.sub : '') : '');
}

/**
 * The route to show for this role: a section the role may not open falls back to the default one.
 * @param {Route|null} r @param {Role} role @returns {Route}
 */
export function resolve(r, role) {
  if (!r || !allowed(role, r.section)) return { section: defaultSection(role) };
  return r;
}

/** Title in the header (a student's page shows the nick, given by the caller). @param {Route} r */
export function titleOf(r) { return (SECTIONS[/** @type {keyof typeof SECTIONS} */ (r.section)] || SECTIONS.tetrad).title; }

/** The tab that is lit for a route (the student's card belongs to «Ученики», «Новая партия» to «Тетрадь»). @param {Route} r */
export function tabOf(r) { return r.section === 'new' ? 'tetrad' : r.section; }
