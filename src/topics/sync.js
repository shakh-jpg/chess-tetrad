// @ts-check
// «Темы» between the coach's devices through the cloud (table coach_topics, migration 20261203000001).
// Pure functions over the record of topics/model.js — no network, no storage.
//
// Rule: the last change wins, topic by topic. Every topic carries upd (the time of its last change);
// a deleted topic leaves a tombstone (gone[id] = time). The server keeps a row only if it is newer
// (push_topics compares changed_at), the device takes a cloud row only if it is newer than its own.
// The untouched template (upd 0) is never sent: every device has it already, so there are no
// duplicates after the first upload. Books never leave the device: a link holds ids and a title.
import { LEVELS, SECTIONS } from './template.js';
import { clip, sortTopics } from './model.js';

var LEVEL_IDS = LEVELS.map(function (l) { return l.id; }), SECTION_IDS = SECTIONS.map(function (s) { return s.id; });
var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Rows to upload: the changed topics and deletions (dirty). Each row has changed_at = its upd.
 * @param {any} data
 */
export function rowsToPush(data) {
  var out = [];
  Object.keys(data.dirty || {}).forEach(function (id) {
    if (!ID_RE.test(id)) { delete data.dirty[id]; return; }
    var t = data.topics.filter(function (/** @type {any} */ x) { return x.id === id; })[0];
    if (t) {
      /** @type {any} */
      var row = { id: t.id, level: t.level, section: t.section, position: t.pos, title: t.title, note: t.note || '', links: t.links, deleted: false, changed_at: t.upd };
      if (t.tpl) row.tpl = t.tpl;
      out.push(row);
    } else if (data.gone[id]) {
      out.push({ id: id, level: 'novice', section: 'tactics', deleted: true, changed_at: data.gone[id] });
    } else delete data.dirty[id];
  });
  return out;
}

/**
 * After a successful upload: rows that did not change meanwhile are no longer dirty.
 * @param {any} data @param {any[]} sent
 */
export function ackPushed(data, sent) {
  sent.forEach(function (r) {
    var t = data.topics.filter(function (/** @type {any} */ x) { return x.id === r.id; })[0];
    var now = t ? t.upd : data.gone[r.id];
    if (now === r.changed_at && (!t) === !!r.deleted) delete data.dirty[r.id];
  });
}

/** A cloud row checked like any input. @param {any} r */
function cleanRow(r) {
  if (!r || typeof r.id !== 'string' || !ID_RE.test(r.id)) return null;
  var at = Number(r.changed_at);
  if (!(at >= 0) || LEVEL_IDS.indexOf(r.level) < 0 || SECTION_IDS.indexOf(r.section) < 0) return null;
  if (r.deleted === true) return { id: r.id, deleted: true, at: at };
  var title = clip(r.title, 120);
  if (!title) return null;
  return { id: r.id, deleted: false, at: at, level: r.level, section: r.section, pos: Math.max(0, Math.min(100000, Math.floor(Number(r.position) || 0))),
    title: title, note: clip(r.note, 200), tpl: typeof r.tpl === 'string' && ID_RE.test(r.tpl) ? r.tpl : null, links: Array.isArray(r.links) ? r.links : [] };
}

/**
 * Takes the cloud's rows (all of this coach: live and deleted). Newer rows replace the local topic or
 * delete it; local changes that are newer (or absent in the cloud) are marked to be sent.
 * cleanLinks: model's link check (passed in to keep one definition).
 * Returns the number of local changes (0: nothing to redraw).
 * @param {any} data @param {any[]} rows @param {(links: any[]) => any[]} cleanLinks
 */
export function mergeRows(data, rows, cleanLinks) {
  var changed = 0, inCloud = {};
  (rows || []).forEach(function (raw) {
    var r = cleanRow(raw);
    if (!r) return;
    inCloud[r.id] = r.at;
    var t = data.topics.filter(function (/** @type {any} */ x) { return x.id === r.id; })[0];
    var mine = t ? t.upd : (data.gone[r.id] || -1);
    if (r.at < mine) { data.dirty[r.id] = true; return; }
    if (r.at === mine) { if (!t === r.deleted) delete data.dirty[r.id]; else data.dirty[r.id] = true; return; }
    // the cloud is newer
    delete data.dirty[r.id];
    if (r.deleted) {
      if (t) { data.topics.splice(data.topics.indexOf(t), 1); changed++; }
      data.gone[r.id] = r.at;
      return;
    }
    delete data.gone[r.id];
    /** @type {any} */
    var nt = { id: r.id, level: r.level, section: r.section, pos: r.pos, upd: r.at, title: r.title, note: r.note, links: cleanLinks(r.links) };
    if (r.tpl) nt.tpl = r.tpl;
    if (t) data.topics[data.topics.indexOf(t)] = nt; else data.topics.push(nt);
    changed++;
  });
  // changed here, but not in the cloud at all (the first upload, or the cloud lost it): send
  data.topics.forEach(function (/** @type {any} */ t) { if (t.upd > 0 && !(t.id in inCloud)) data.dirty[t.id] = true; });
  Object.keys(data.gone).forEach(function (id) { if (!(id in inCloud)) data.dirty[id] = true; });
  if (changed) sortTopics(data);
  return changed;
}

/** How many changes wait for the cloud. @param {any} data */
export function pendingCount(data) { return Object.keys((data && data.dirty) || {}).length; }

/**
 * A whole record (a library backup) as cloud-like rows, to be merged with mergeRows: every topic and
 * every deletion, with its time. The untouched template (upd 0) is included but never wins.
 * @param {any} rec a record already checked by model.js load
 */
export function recordToRows(rec) {
  var out = rec.topics.map(function (/** @type {any} */ t) {
    return { id: t.id, level: t.level, section: t.section, position: t.pos, title: t.title, note: t.note || '', tpl: t.tpl || null, links: t.links, deleted: false, changed_at: t.upd };
  });
  Object.keys(rec.gone || {}).forEach(function (id) { out.push({ id: id, level: 'novice', section: 'tactics', deleted: true, changed_at: rec.gone[id] }); });
  return out;
}
