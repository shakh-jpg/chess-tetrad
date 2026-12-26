// The app's sections: section bar (tabs on top on a computer, bottom bar on a phone), header
// title and back button, hash addresses (#/tetrad …) and the browser's «Назад».
// Rules (who sees what) are in ui/router.js; the sections' content is rendered by their modules
// through onShow(section, fn).
import { parseHash, toHash, resolve, tabsFor, titleOf, tabOf } from './router.js';
import { lsGet, lsSet } from './util.js';

var ROLE_KEY = 'st.role'; // last known role (a student offline still gets the student's sections)
var state = { role: 'local', profile: null, route: { section: 'tetrad' }, prev: null };
var hooks = {}, roleHooks = [], titleOverride = '';
// «Играть»: while a game is on, leaving the section asks first. guard(section) -> true: go on;
// false: the guard has shown its warning and calls nav.go(section, id, { force: true }) if confirmed.
var guard = null, leaveHook = null;
// «Ученики»: where the header «Назад» leads from a page of the section (an id, or null: the section itself)
var parentOf = function () { return null; };
var bound = false;

function $(s) { return document.querySelector(s); }

function setTitle() {
  var t = $('#sec-title'); if (t) t.textContent = titleOverride || titleOf(state.route);
}

function render() {
  var app = $('#app'); if (!app) return;
  var r = state.route, tabs = tabsFor(state.role);
  app.setAttribute('data-role', state.role);
  app.setAttribute('data-section', r.section);
  document.querySelectorAll('.sec').forEach(function (el) { el.hidden = el.id !== 'sec-' + r.section; });
  document.querySelectorAll('.secnav-i').forEach(function (a) {
    var sec = a.getAttribute('data-sec');
    a.hidden = tabs.indexOf(sec) < 0;
    if (sec === tabOf(r)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  var chip = $('#role-chip');
  if (chip) { chip.hidden = state.role === 'local'; chip.textContent = state.role === 'coach' ? 'Тренер' : state.role === 'student' ? 'Ученик' : ''; }
  var back = $('#sec-back');
  if (back) back.hidden = !(r.section === 'new' || (r.section === 'students' && r.id && r.id !== 'groups'));
  titleOverride = '';
  setTitle();
}

// Shows the route from the address bar (after a link, «Назад», a role change).
function apply() {
  var parsed = parseHash(location.hash);
  var r = resolve(parsed, state.role);
  // an address this role may not open: show the default section and fix the address quietly
  if (parsed && toHash(parsed) !== toHash(r)) {
    try { history.replaceState(history.state, '', location.pathname + location.search + toHash(r)); } catch (e) { /* file:// or sandbox */ }
  }
  var changed = toHash(r) !== toHash(state.route);
  // the browser's «Назад» cannot be asked first: the section is told (it warns, the game goes on)
  if (changed && leaveHook && state.route.section !== r.section) { try { leaveHook(state.route.section, r.section); } catch (e) { /* must not break navigation */ } }
  state.prev = state.route;
  state.route = r;
  render();
  var fn = hooks[r.section];
  if (fn) { try { fn(r, state.prev, changed); } catch (e) { setTimeout(function () { throw e; }); } }
  // a new screen starts at its top (also a student's card that replaces the list on a phone)
  if (changed) { var sc = document.querySelector('#sec-' + r.section + '.sec-page'); if (sc) sc.scrollTop = 0; }
}

export var nav = {
  role: function () { return state.role; },
  profile: function () { return state.profile; },
  route: function () { return state.route; },
  section: function () { return state.route.section; },
  // role: 'coach' | 'student' | anything else = no account
  setRole: function (role, profile) {
    var r = role === 'coach' || role === 'student' ? role : 'local';
    state.profile = profile || null;
    lsSet(ROLE_KEY, r === 'local' ? null : r);
    if (r === state.role) { render(); return; }
    state.role = r;
    roleHooks.forEach(function (f) { try { f(r); } catch (e) { /* a listener must not break navigation */ } });
    apply();
  },
  onRole: function (fn) { roleHooks.push(fn); },
  // a section's content is (re)rendered when it is shown: fn(route, previousRoute, changed)
  onShow: function (section, fn) {
    hooks[section] = fn;
    if (bound && state.route.section === section) { try { fn(state.route, null, true); } catch (e) { setTimeout(function () { throw e; }); } }
  },
  // go('students', 's1') / go('students', 's1/games') / go('tetrad', null, { replace: true })
  go: function (section, id, opts) {
    if (guard && !(opts && opts.force) && section !== state.route.section && !guard(section, id)) return;
    var part = section === 'students' && /^([^/]+)\/([a-z]+)$/.exec(id || '');
    var h = toHash(part ? { section: section, id: part[1], sub: part[2] } : { section: section, id: id || undefined });
    if (location.hash === h && toHash(state.route) === h) { apply(); return; }
    try {
      if (opts && opts.replace) history.replaceState(history.state, '', location.pathname + location.search + h);
      else history.pushState({ inApp: true }, '', location.pathname + location.search + h);
    } catch (e) { location.hash = h; return; }
    apply();
  },
  // header «Назад»: the previous screen of the app, or the parent section if the page was opened by a link
  // (in «Ученики» always one step up: a part -> the student -> the list or the group it was opened from)
  back: function () {
    var r = state.route, p = state.prev, inApp = !!(history.state && history.state.inApp);
    if (r.section === 'students' && r.id) {
      var up = parentOf(r) || null;
      if (inApp && p && p.section === 'students' && (p.id ? p.id + (p.sub ? '/' + p.sub : '') : null) === up) history.back();
      else nav.go('students', up, { replace: true });
      return;
    }
    if (inApp) { history.back(); return; }
    nav.go(r.section === 'students' ? 'students' : 'tetrad', null, { replace: true });
  },
  setTitle: function (t) { titleOverride = t || ''; setTitle(); },
  setStudentsParent: function (fn) { parentOf = fn; },
  setGuard: function (fn) { guard = fn || null; },
  onLeave: function (fn) { leaveHook = fn || null; },
  refresh: apply
};

export function initShell() {
  if (bound) return nav;
  bound = true;
  var cached = lsGet(ROLE_KEY, null);
  if ((cached === 'coach' || cached === 'student') && lsGet('st.cloud', false)) state.role = cached;
  window.addEventListener('popstate', apply);
  window.addEventListener('hashchange', function () { if (toHash(resolve(parseHash(location.hash), state.role)) !== toHash(state.route)) apply(); });
  // in-app links (#/…) keep a history entry marked as ours, so the header «Назад» knows it may go back
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (!a) return;
    var r = parseHash(a.getAttribute('href'));
    if (!r) return;
    e.preventDefault();
    nav.go(r.section, r.sub ? r.id + '/' + r.sub : r.id);
  });
  var back = $('#sec-back'); if (back) back.addEventListener('click', function () { nav.back(); });
  apply();
  return nav;
}
