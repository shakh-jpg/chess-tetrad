// @ts-check
// «Темы»: the data and every change to it. Pure functions — no DOM, no storage.
//
// One record on the coach's device (IndexedDB, the 'books' store, id '__topics' — a service record
// like '__recog': the library skips it):
//   { id: '__topics', v: 1, updated, topics: [Topic], gone: {id: ms}, dirty: {id: true} }
//   Topic: { id, level, section, pos, upd, title, note, tpl?, links: [Link] }
//     order on screen: the array order (kept sorted by level, section, pos);
//     upd: the time of the last change of this topic on any device (ms; 0 = the untouched template);
//   gone: deleted topics (the time of the deletion), so other devices delete them too;
//   dirty: topics / deletions not sent to the cloud yet (topics/sync.js);
//   owner: the coach account (user id) the record belongs to, set at the first sync. Another coach
//   signing in on this device gets their own record; the previous one is kept as '__topics-<owner>'.
//   Link:  { k: 'item', b: bookId, i: itemId, t? }   — one puzzle or game of the notebook (a reference, not a copy)
//          { k: 'sec',  b: bookId, s: section, t? }  — a set: a section of a book (all its items)
//          { k: 'book', b: bookId, t? }              — a book the topic is studied from (stays with the coach)
//          t: the title (item title / book name), shown on another device where the book is absent.
// The cloud copy (table coach_topics) holds the same fields: ids and titles only, never a book.
import { LEVELS, SECTIONS, templateTopics } from './template.js';

export var RECORD_ID = '__topics';
var MAX_TOPICS = 500, MAX_LINKS = 300;
// The cloud keeps at most 128 KB of links per topic (coach_topics_links_check). The app stops well
// before it (JSON text in UTF-8; the stored jsonb is about the same size).
export var LINKS_MAX_BYTES = 96 * 1024;
/** Size of the links as UTF-8 JSON. @param {any[]} links */
export function linksBytes(links) {
  var s = JSON.stringify(links || []), n = 0;
  for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? 2 : 3; }
  return n;
}
/** No more links fit into this topic (count or size). @param {any} topic */
export function linksFull(topic) { return topic.links.length >= MAX_LINKS || linksBytes(topic.links) > LINKS_MAX_BYTES - 1024; }
var LEVEL_IDS = LEVELS.map(function (l) { return l.id; }), SECTION_IDS = SECTIONS.map(function (s) { return s.id; });

/** @param {unknown} v @param {number} max */
export function clip(v, max) { return String(v == null ? '' : v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
function isLevel(l) { return LEVELS.some(function (x) { return x.id === l; }); }
function isSection(s) { return SECTIONS.some(function (x) { return x.id === s; }); }

/** A fresh record from the template. @param {number} now */
export function fromTemplate(now) {
  /** @type {Record<string, number>} */
  var pos = {};
  return { id: RECORD_ID, v: 1, updated: now, gone: {}, dirty: {}, topics: templateTopics().map(function (t) {
    var k = t.level + '/' + t.section; pos[k] = pos[k] || 0;
    return Object.assign({ pos: pos[k]++, upd: 0, links: [] }, t);
  }) };
}

/** Screen order: level, section, pos (then id, so every device gets the same order). @param {any} data */
export function sortTopics(data) {
  data.topics.sort(function (/** @type {any} */ a, /** @type {any} */ b) {
    return (LEVEL_IDS.indexOf(a.level) - LEVEL_IDS.indexOf(b.level)) || (SECTION_IDS.indexOf(a.section) - SECTION_IDS.indexOf(b.section)) ||
      (a.pos - b.pos) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  return data;
}
/** The next free place at the end of a section. @param {any} data @param {string} level @param {string} section */
function nextPos(data, level, section) {
  var p = -1;
  data.topics.forEach(function (/** @type {any} */ t) { if (t.level === level && t.section === section && t.pos > p) p = t.pos; });
  return p + 1;
}
/** A topic changed now: newer than any copy, to be sent. @param {any} data @param {any} t @param {number} now */
function mark(data, t, now) {
  t.upd = Math.max(now, (t.upd || 0) + 1);
  data.dirty[t.id] = true;
  delete data.gone[t.id];
}

/** @param {any} l */
function cleanLink(l) {
  if (!l || typeof l.b !== 'string' || !l.b || l.b.length > 100) return null;
  /** @type {any} */
  var out = null;
  if (l.k === 'item' && typeof l.i === 'string' && l.i && l.i.length <= 100) out = { k: 'item', b: l.b, i: l.i };
  else if (l.k === 'sec' && typeof l.s === 'string' && l.s) out = { k: 'sec', b: l.b, s: clip(l.s, 300) };
  else if (l.k === 'book') out = { k: 'book', b: l.b };
  var t = out && clip(l.t, 120);
  if (t) out.t = t;
  return out;
}

/**
 * Reads a stored record (or nothing: the template). Everything is checked — it may come from an
 * older version or a damaged store.
 * @param {any} rec @param {number} now
 */
export function load(rec, now) {
  if (!rec || rec.v !== 1 || !Array.isArray(rec.topics)) return fromTemplate(now);
  /** @type {Record<string, any>} */
  var seen = {}, dirty = {}, gone = {}, pos = {}, tpl = {};
  /** @type {any[]} */
  var topics = [];
  // a record of the prototype (before the cloud): no upd / pos. Template topics as they were in the
  // template stay «untouched» (0); everything else counts as changed at the record's time.
  var legacy = !rec.dirty;
  templateTopics().forEach(function (t) { tpl[t.id] = t; });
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
    var k = t.level + '/' + t.section;
    pos[k] = pos[k] || 0;
    out.pos = typeof t.pos === 'number' && t.pos >= 0 && t.pos <= 100000 ? Math.floor(t.pos) : pos[k];
    pos[k] = Math.max(pos[k], out.pos) + 1;
    if (typeof t.upd === 'number' && t.upd >= 0) out.upd = Math.floor(t.upd);
    else {
      var orig = tpl[t.id];
      var same = orig && orig.title === out.title && orig.note === out.note && orig.level === out.level && orig.section === out.section && !links.length;
      out.upd = same ? 0 : (Number(rec.updated) || now);
    }
    if ((rec.dirty && rec.dirty[t.id]) || (legacy && out.upd > 0)) dirty[t.id] = true;
    topics.push(out);
  });
  if (rec.gone && typeof rec.gone === 'object') {
    Object.keys(rec.gone).slice(0, 5000).forEach(function (id) {
      var at = Number(rec.gone[id]);
      if (seen[id] || !(at > 0) || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return;
      gone[id] = at;
      if (rec.dirty && rec.dirty[id]) dirty[id] = true;
    });
  }
  /** @type {any} */
  var out = sortTopics({ id: RECORD_ID, v: 1, updated: Number(rec.updated) || now, topics: topics, gone: gone, dirty: dirty });
  // the coach account these topics belong to (set at the first sync; another coach on this device gets their own)
  if (typeof rec.owner === 'string' && rec.owner && rec.owner.length <= 64) out.owner = rec.owner;
  return out;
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
  var t = { id: id, level: o.level, section: o.section, pos: nextPos(data, o.level, o.section), upd: 0, title: title, note: clip(o.note, 200), links: [] };
  data.topics.push(t);
  mark(data, t, now);
  sortTopics(data);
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
    t.pos = nextPos(data, lv, sc);
    t.level = lv; t.section = sc;
    sortTopics(data);
  }
  mark(data, t, now);
  touched(data, now);
  return true;
}

/** @param {any} data @param {string} id @param {number} now @returns {{topic: any, index: number}|null} (for «Вернуть») */
export function removeTopic(data, id, now) {
  var t = find(data, id);
  if (!t) return null;
  var i = data.topics.indexOf(t);
  data.topics.splice(i, 1);
  data.gone[id] = Math.max(now, (t.upd || 0) + 1);
  data.dirty[id] = true;
  touched(data, now);
  return { topic: t, index: i };
}
/** Puts a removed topic back where it was. @param {any} data @param {{topic: any, index: number}} r @param {number} now */
export function restoreTopic(data, r, now) {
  if (!r || find(data, r.topic.id)) return false;
  data.topics.push(r.topic);
  r.topic.upd = Math.max(r.topic.upd || 0, data.gone[r.topic.id] || 0);
  mark(data, r.topic, now);
  sortTopics(data);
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
  var o = list[j], p = t.pos;
  // positions are swapped; equal positions (two devices added at once) are made distinct first
  if (o.pos === p) { list.forEach(function (/** @type {any} */ x, /** @type {number} */ k) { if (x.pos !== k) { x.pos = k; mark(data, x, now); } }); p = t.pos; }
  t.pos = o.pos; o.pos = p;
  mark(data, t, now); mark(data, o, now);
  sortTopics(data);
  touched(data, now);
  return true;
}

/** «Вернуть шаблон»: the template again; links of topics that are still in it are kept. @param {any} data @param {number} now */
export function resetTemplate(data, now) {
  var keep = {};
  data.topics.forEach(function (t) { if (t.tpl && t.links.length) keep[t.tpl] = t.links; });
  var fresh = fromTemplate(now), ids = {}, old = {};
  fresh.topics.forEach(function (t) { ids[t.id] = true; });
  data.topics.forEach(function (/** @type {any} */ t) {
    old[t.id] = t;
    // topics that are not in the template: deleted everywhere
    if (!ids[t.id]) { data.gone[t.id] = Math.max(now, (t.upd || 0) + 1); data.dirty[t.id] = true; }
  });
  fresh.topics.forEach(function (t) {
    if (keep[t.tpl]) t.links = keep[t.tpl];
    t.upd = Math.max((old[t.id] && old[t.id].upd) || 0, data.gone[t.id] || 0);
    mark(data, t, now); // the template wins over older changes on other devices
  });
  data.topics = fresh.topics;
  return touched(data, now);
}

/** Adds links (duplicates are skipped). Returns how many were added. @param {any} data @param {string} id @param {any[]} links @param {number} now */
export function addLinks(data, id, links, now) {
  var t = find(data, id);
  if (!t) return 0;
  var have = {}, n = 0, size = linksBytes(t.links);
  t.links.forEach(function (l) { have[linkKey(l)] = true; });
  (links || []).forEach(function (l) {
    var c = cleanLink(l); if (!c || have[linkKey(c)] || t.links.length >= MAX_LINKS) return;
    var add = linksBytes([c]) - 1; // one more element: its JSON and a comma
    if (size + add > LINKS_MAX_BYTES) return; // the topic is full: the rest is not added (the screen says so)
    have[linkKey(c)] = true; t.links.push(c); n++; size += add;
  });
  if (n) { mark(data, t, now); touched(data, now); }
  return n;
}
/** @param {any} data @param {string} id @param {string} key @param {number} now */
export function removeLink(data, id, key, now) {
  var t = find(data, id);
  if (!t) return false;
  var before = t.links.length;
  t.links = t.links.filter(function (l) { return linkKey(l) !== key; });
  if (t.links.length !== before) { mark(data, t, now); touched(data, now); }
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

/** Links from outside (the cloud): checked, without duplicates, at most 300. @param {any[]} list */
export function cleanLinks(list) {
  var out = [], seen = {}, size = 2;
  (Array.isArray(list) ? list : []).slice(0, MAX_LINKS).forEach(function (l) {
    var c = cleanLink(l); if (!c) return;
    var k = linkKey(c); if (seen[k]) return;
    var add = linksBytes([c]) - 1; if (size + add > LINKS_MAX_BYTES) return;
    seen[k] = true; out.push(c); size += add;
  });
  return out;
}
