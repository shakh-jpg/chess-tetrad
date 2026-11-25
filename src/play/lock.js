// While a game is being played in «Играть», the analysis engine of «Тетрадь» is off — in this tab and
// in other tabs of the app in the same browser (localStorage + the 'storage' event). The playing tab
// renews the mark every few seconds; a closed or crashed tab releases it by itself after LOCK_TTL.
// This cannot stop another browser, another device or a separate chess program (see the report).
var KEY = 'st.play.lock';
export var LOCK_TTL = 25000;
var listeners = [];

function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
function notify() { var on = playLocked(); listeners.slice().forEach(function (f) { try { f(on); } catch (e) { /* a listener must not break the game */ } }); }

/** Is a game being played now (here or in another tab)? */
export function playLocked(now) {
  var v = read();
  return !!(v && typeof v.at === 'number' && (now || Date.now()) - v.at < LOCK_TTL);
}

/** The playing tab: on (renewed while playing) / off (the game is over). */
export function setPlayLock(on) {
  var was = playLocked();
  try { if (on) localStorage.setItem(KEY, JSON.stringify({ at: Date.now() })); else localStorage.removeItem(KEY); } catch (e) { /* private mode: this tab only */ }
  if (was !== playLocked()) notify();
}

/** fn(locked) when the lock changes (this tab or another one). */
export function onPlayLock(fn) {
  listeners.push(fn);
  if (listeners.length === 1 && typeof window !== 'undefined') {
    window.addEventListener('storage', function (e) { if (e.key === KEY) notify(); });
    // a mark left by a closed tab runs out without any event: check now and then
    var last = playLocked();
    setInterval(function () { var now = playLocked(); if (now !== last) { last = now; notify(); } }, 5000);
  }
}
