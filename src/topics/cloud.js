// @ts-check
// «Темы» ↔ the cloud (coach only). One round: read the coach's rows, merge (topics/sync.js), send what
// is newer here. Runs when the coach signs in, comes back to the app or online, and 2 s after a local
// change. Before the 20261203 migration the cloud has no table: the topics stay on this device, no
// error is shown (just the line «только на этом устройстве»).
import { rowsToPush, ackPushed, mergeRows, pendingCount } from './sync.js';
import { cleanLinks } from './model.js';

/**
 * @param {{
 *   topics: {data: () => Promise<any>, persist: () => any, redraw: () => void, setCloud: (t: string) => void, useOwner?: (uid: string) => Promise<boolean>},
 *   api: () => any,               // the cloud API while a coach is signed in, else null
 *   online?: () => boolean,
 *   delay?: number
 * }} o
 */
export function createTopicsCloud(o) {
  var running = null, again = false, timer = null, state = 'off', tooBig = [];
  var online = o.online || function () { return typeof navigator === 'undefined' || navigator.onLine !== false; };

  function line(data) {
    if (state === 'off') return '';
    if (state === 'nosql') return 'Темы хранятся только на этом устройстве: облако для тем ещё не включено.';
    var big = tooBig.map(function (id) { var t = data.topics.filter(function (/** @type {any} */ x) { return x.id === id; })[0]; return t ? '«' + t.title + '»' : ''; }).filter(Boolean);
    if (big.length) return 'Не помещается в облако (слишком много привязок): ' + big.join(', ') + '. Уберите часть привязок или разделите тему; остальные темы сохранены.';
    var n = pendingCount(data);
    if (state === 'error' || state === 'offline') return n ? 'Нет связи с облаком: изменений ждут отправки — ' + n + '.' : 'Нет связи с облаком.';
    return n ? 'Облако: отправляю изменения (' + n + ')…' : 'Облако: темы сохранены и есть на других ваших устройствах.';
  }

  async function round() {
    var api = o.api();
    if (!api || !api.fetchTopics) { state = 'off'; o.topics.setCloud(''); return state; }
    var data = await o.topics.data();
    if (!online()) { state = 'offline'; o.topics.setCloud(line(data)); return state; }
    try {
      // whose topics: another coach signed in on this device gets their own record
      if (o.topics.useOwner && api.session) {
        var s = await api.session();
        if (s && s.user && s.user.id && await o.topics.useOwner(s.user.id)) data = await o.topics.data();
      }
      var rows = await api.fetchTopics();
      if (rows === null) { state = 'nosql'; o.topics.setCloud(line(data)); return state; }
      var changed = mergeRows(data, rows, cleanLinks);
      var out = rowsToPush(data);
      tooBig = [];
      for (var i = 0; i < out.length; i += 500) {
        var part = out.slice(i, i + 500);
        var r = await api.pushTopics(part);
        if (r === null) { state = 'nosql'; break; }
        if (!r || !r.ok) throw new Error((r && r.error) || 'push_topics');
        // rows the cloud did not take because of the size: stay to be sent, the coach is told
        var big = Array.isArray(r.too_big) ? r.too_big : [];
        tooBig = tooBig.concat(big);
        ackPushed(data, part.filter(function (x) { return big.indexOf(x.id) < 0; }));
      }
      if (state !== 'nosql') state = 'ok';
      await o.topics.persist();
      if (changed) o.topics.redraw();
    } catch (e) {
      state = 'error';
    }
    o.topics.setCloud(line(data));
    return state;
  }

  /** Sync now (one round at a time; a call during a round runs one more round after it). */
  function sync() {
    if (running) { again = true; return running; }
    running = round().finally(function () {
      running = null;
      if (again) { again = false; return sync(); }
    });
    return running;
  }
  /** After a local change: a round in a moment (many quick changes → one round). */
  function soon() {
    if (!o.api()) return;
    // the line shows at once that something waits («отправляю…»), not the state of the last round
    if (state === 'ok') o.topics.data().then(function (d) { if (state === 'ok') o.topics.setCloud(line(d)); });
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; sync(); }, o.delay == null ? 2000 : o.delay);
  }
  function stop() { if (timer) clearTimeout(timer); timer = null; state = 'off'; tooBig = []; o.topics.setCloud(''); }
  return { sync: sync, soon: soon, stop: stop, state: function () { return state; } };
}
