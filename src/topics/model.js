// @ts-check
// «Темы» (prototype): the data and every change to it. Pure functions — no DOM, no storage.
//
// One record on the coach's device (IndexedDB, the 'books' store, id '__topics' — a service record
// like '__recog': the library skips it):
//   { id: '__topics', v: 1, updated, topics: [Topic] }
//   Topic: { id, level, section, title, note, tpl?, links: [Link] }   (order in the array = order on screen)
//   Link:  { k: 'item', b: bookId, i: itemId }   — one puzzle or game of the notebook (a reference, not a copy)
//          { k: 'sec',  b: bookId, s: section }  — a set: a section of a book (all its items)
//          { k: 'book', b: bookId }              — a book the topic is studied from (stays with the coach)
// Planned cloud copy (not applied): see reports/2026-12-03_topics_prototype.md, «План SQL».
import { LEVELS, SECTIONS, templateTopics } from './template.js';

export var RECORD_ID = '__topics';
var MAX_TOPICS = 500, MAX_LINKS = 300;

/** @param {unknown} v @param {number} max */
export function clip(v, max) { return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
function isLevel(l) { return LEVELS.some(function (x) { return x.id === l; }); }
function isSection(s) { return SECTIONS.some(function (x) { return x.id === s; }); }

/** A fresh record from the template. @param {number} now */
export function fromTemplate(now) {
  return { id: RECORD_ID, v: 1, updated: now, topics: templateTopics().map(function (t) { return Object.assign({ links: [] }, t); }) };
}

/** @param {any} l */
function cleanLink(l) {
  if (!l || typeof l.b !== 'string' || !l.b || l.b.length > 100) return null;
  if (l.k === 'item' && typeof l.i === 'string' && l.i && l.i.length <= 100) return { k: 'item', b: l.b, i: l.i };
  if (l.k === 'sec' && typeof l.s === 'string' && l.s) return { k: 'sec', b: l.b, s: clip(l.s, 300) };
  if (l.k === 'book') return { k: 'book', b: l.b };
  return null;
}

/**
 * Reads a stored record (or nothing: the template). Everything is checked — it may come from an
 * older version or a damaged store.
 * @param {any} rec @param {number} now
 */
export function load(rec, now) {
  if (!rec || rec.v !== 1 || !Array.isArray(rec.topics)) return fromTemplate(now);
  var seen = {}, topics = [];
  rec.topics.slice(0, MAX_TOPICS).forEach(function (/** @type {any} */ t) {
    if (!t || typeof t.id !== 'string' || !t.id || seen[t.id] || !isLevel(t.level) || !isSection(t.section)) return;
    seen[t.id] = true;
    var links = [], ls = {};
    (Array.isArray(t.links) ? t.links : []).slice(0, MAX_LINKS).forEach(function (/** @type {any} */ l) {
      var c = cleanLink(l); if (!c) return;
      var key = linkKey(c); if (ls[key]) return; ls[key] = true; links.push(c);
    });
    /** @type {any} */
    var out = { id: t.id, level: t.level, section: t.section, title: clip(t.title, 120) || 'Тема', note: clip(t.note, 200), links: links };
    if (typeof t.tpl === 'string') out.tpl = t.tpl;
    topics.push(out);
  });
  return { id: RECORD_ID, v: 1, updated: Number(rec.updated) || now, topics: topics };
}

/** @param {any} l */
export function linkKey(l) { return l.k + ':' + l.b + ':' + (l.k === 'item' ? l.i : l.k === 'sec' ? l.s : ''); }

/** Topics of one level and section, in order. @param {any} data @param {string} level @param {string} section */
export function topicsOf(data, level, section) {
  return data.topics.filter(function (t) { return t.level === level && t.section === section; });
}
/** @param {any} data @param {string} id */
export function find(data, id) { return data.topics.filter(function (t) { return t.id === id; })[0] || null; }

/** @param {any} data @param {number} now */
function touched(data, now) { data.updated = now; return data; }

/**
 * A new topic at the end of its section. Returns the topic (null: bad level/section, no title, too many).
 * @param {any} data @param {{level: string, section: string, title: string, note?: string}} o @param {string} id @param {number} now
 */
export function addTopic(data, o, id, now) {
  var title = clip(o.title, 120);
  if (!title || !isLevel(o.level) || !isSection(o.section) || data.topics.length >= MAX_TOPICS) return null;
  var t = { id: id, level: o.level, section: o.section, title: title, note: clip(o.note, 200), links: [] };
  // after the last topic of this section (the array keeps the screen order)
  var last = -1;
  data.topics.forEach(function (x, i) { if (x.level === o.level && x.section === o.section) last = i; });
  if (last < 0) data.topics.push(t); else data.topics.splice(last + 1, 0, t);
  touched(data, now);
  return t;
}

/**
 * Title, note, level or section. Moving to another section puts the topic at its end.
 * @param {any} data @param {string} id @param {{title?: string, note?: string, level?: string, section?: string}} o @param {number} now
 */
export function editTopic(data, id, o, now) {
  var t = find(data, id);
  if (!t) return false;
  if (o.title !== undefined) { var title = clip(o.title, 120); if (!title) return false; t.title = title; }
  if (o.note !== undefined) t.note = clip(o.note, 200);
  var lv = o.level !== undefined ? o.level : t.level, sc = o.section !== undefined ? o.section : t.section;
  if (!isLevel(lv) || !isSection(sc)) return false;
  if (lv !== t.level || sc !== t.section) {
    data.topics.splice(data.topics.indexOf(t), 1);
    t.level = lv; t.section = sc;
    var last = -1;
    data.topics.forEach(function (x, i) { if (x.level === lv && x.section === sc) last = i; });
    if (last < 0) data.topics.push(t); else data.topics.splice(last + 1, 0, t);
  }
  touched(data, now);
  return true;
}

/** @param {any} data @param {string} id @param {number} now @returns {{topic: any, index: number}|null} (for «Вернуть») */
export function removeTopic(data, id, now) {
  var t = find(data, id);
  if (!t) return null;
  var i = data.topics.indexOf(t);
  data.topics.splice(i, 1);
  touched(data, now);
  return { topic: t, index: i };
}
/** Puts a removed topic back where it was. @param {any} data @param {{topic: any, index: number}} r @param {number} now */
export function restoreTopic(data, r, now) {
  if (!r || find(data, r.topic.id)) return false;
  data.topics.splice(Math.min(r.index, data.topics.length), 0, r.topic);
  touched(data, now);
  return true;
}

/**
 * One step up (-1) or down (+1) inside its section. False at the edge.
 * @param {any} data @param {string} id @param {number} dir @param {number} now
 */
export function moveTopic(data, id, dir, now) {
  var t = find(data, id);
  if (!t) return false;
  var list = topicsOf(data, t.level, t.section), j = list.indexOf(t) + (dir < 0 ? -1 : 1);
  if (j < 0 || j >= list.length) return false;
  var a = data.topics.indexOf(t), b = data.topics.indexOf(list[j]);
  data.topics[a] = list[j]; data.topics[b] = t;
  touched(data, now);
  return true;
}

/** «Вернуть шаблон»: the template again; links of topics that are still in it are kept. @param {any} data @param {number} now */
export function resetTemplate(data, now) {
  var keep = {};
  data.topics.forEach(function (t) { if (t.tpl && t.links.length) keep[t.tpl] = t.links; });
  var fresh = fromTemplate(now);
  fresh.topics.forEach(function (t) { if (keep[t.tpl]) t.links = keep[t.tpl]; });
  data.topics = fresh.topics;
  return touched(data, now);
}

/** Adds links (duplicates are skipped). Returns how many were added. @param {any} data @param {string} id @param {any[]} links @param {number} now */
export function addLinks(data, id, links, now) {
  var t = find(data, id);
  if (!t) return 0;
  var have = {}, n = 0;
  t.links.forEach(function (l) { have[linkKey(l)] = true; });
  (links || []).forEach(function (l) {
    var c = cleanLink(l); if (!c || have[linkKey(c)] || t.links.length >= MAX_LINKS) return;
    have[linkKey(c)] = true; t.links.push(c); n++;
  });
  if (n) touched(data, now);
  return n;
}
/** @param {any} data @param {string} id @param {string} key @param {number} now */
export function removeLink(data, id, key, now) {
  var t = find(data, id);
  if (!t) return false;
  var before = t.links.length;
  t.links = t.links.filter(function (l) { return linkKey(l) !== key; });
  if (t.links.length !== before) touched(data, now);
  return t.links.length !== before;
}

/**
 * What a link points to in the coach's library now. Books of a coach's set on this device (remote)
 * and service records are not offered; a deleted book or item gives {missing: true}.
 * @param {any} link @param {any[]} books
 */
export function resolveLink(link, books) {
  var b = books.filter(function (x) { return x.id === link.b; })[0];
  if (!b) return { missing: true, book: null, items: [] };
  if (link.k === 'book') return { missing: false, book: b, items: [] };
  if (link.k === 'sec') {
    var its = (b.items || []).filter(function (i) { return i.section === link.s; });
    return { missing: !its.length, book: b, items: its };
  }
  var it = (b.items || []).filter(function (i) { return i.id === link.i; })[0];
  return it ? { missing: false, book: b, item: it, items: [it] } : { missing: true, book: b, items: [] };
}

/**
 * «Назначить ученику»: a temporary book of the topic's puzzles and games (item links and sets; books
 * themselves are never sent). Name = the source books (the set's «источник» is filled from it).
 * Returns null if there is nothing to assign.
 * @param {any} topic @param {any[]} books
 */
export function assignBook(topic, books) {
  var items = [], seen = {}, names = [];
  topic.links.forEach(function (l) {
    if (l.k === 'book') return;
    var r = resolveLink(l, books);
    r.items.forEach(function (it) {
      var key = r.book.id + '/' + it.id;
      if (seen[key]) return;
      seen[key] = true; items.push(it);
      if (names.indexOf(r.book.name) < 0) names.push(r.book.name);
    });
  });
  if (!items.length) return null;
  return { id: 'topic-' + topic.id, name: clip(names.join(', '), 200), created: 0, items: items };
}

/**
 * Items of the coach's own books for the picker: search by title (and section / book name).
 * @param {any[]} books @param {string} q @param {string} [type] 'puzzle' | 'game' | ''
 */
export function searchItems(books, q, type) {
  q = clip(q, 80).toLowerCase();
  var out = [];
  books.forEach(function (b) {
    if (b.remote || String(b.id).indexOf('__') === 0) return;
    (b.items || []).forEach(function (it) {
      if (type && (it.type === 'puzzle' ? 'puzzle' : 'game') !== type) return;
      var hay = (String(it.title || '') + ' ' + String(it.section || '') + ' ' + String(b.name || '')).toLowerCase();
      if (!q || hay.indexOf(q) >= 0) out.push({ book: b, item: it });
    });
  });
  return out;
}

/** Sets of the notebook: sections of the coach's books, with the number of items. @param {any[]} books */
export function bookSections(books) {
  var out = [];
  books.forEach(function (b) {
    if (b.remote || String(b.id).indexOf('__') === 0) return;
    var n = {}, order = [];
    (b.items || []).forEach(function (it) { if (it.section) { if (!n[it.section]) { n[it.section] = 0; order.push(it.section); } n[it.section]++; } });
    order.forEach(function (s) { out.push({ book: b, section: s, count: n[s] }); });
  });
  return out;
}

/** How many puzzles / games / sets / books a topic has. @param {any} topic */
export function linkCounts(topic) {
  var c = { item: 0, sec: 0, book: 0 };
  topic.links.forEach(function (l) { c[/** @type {'item'|'sec'|'book'} */ (l.k)]++; });
  return c;
}
