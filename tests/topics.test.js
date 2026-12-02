// «Темы» (prototype): the template and every change to the coach's topics (topics/model.js).
import { describe, it, expect } from 'vitest';
import { LEVELS, SECTIONS, templateTopics } from '../src/topics/template.js';
import * as M from '../src/topics/model.js';

const T0 = 1764700000000;
const books = () => [
  { id: 'b1', name: 'Учебник', created: 1, items: [
    { id: 'i1', type: 'puzzle', title: 'Вилка 1', startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', section: 'Двойной удар' },
    { id: 'i2', type: 'puzzle', title: 'Вилка 2', startFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', section: 'Двойной удар' },
    { id: 'i3', type: 'game', title: 'Партия Морфи', startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' }
  ] },
  { id: 'b2', name: 'Эндшпиль', created: 2, items: [{ id: 'e1', type: 'puzzle', title: 'Лусена', startFen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1', section: 'Ладейные' }] },
  { id: 'set-X', name: 'Набор тренера', remote: { setId: 'X' }, items: [{ id: 'r1', type: 'puzzle', title: 'Чужая', startFen: '' }] }
];

describe('template', () => {
  it('4 levels, 5 sections, 60–100 topics, each with a one-line note; stable ids', () => {
    const t = templateTopics();
    expect(LEVELS.map((l) => l.title)).toEqual(['Новичок', 'IV–III разряд', 'II–I разряд', 'КМС']);
    expect(SECTIONS.map((s) => s.id)).toEqual(['tactics', 'endgame', 'strategy', 'opening', 'calc']);
    expect(t.length).toBeGreaterThanOrEqual(60);
    expect(t.length).toBeLessThanOrEqual(100);
    for (const x of t) {
      expect(x.title.length).toBeGreaterThan(2);
      expect(x.note.length).toBeGreaterThan(10);
      expect(x.note.length).toBeLessThanOrEqual(120); // one line
      expect(x.note).not.toMatch(/\n/);
    }
    expect(new Set(t.map((x) => x.id)).size).toBe(t.length);
    for (const l of LEVELS) for (const s of SECTIONS) expect(t.some((x) => x.level === l.id && x.section === s.id)).toBe(true);
    expect(templateTopics()[0].id).toBe(t[0].id);
  });
});

describe('model', () => {
  it('load: no record -> the template; junk is dropped; links are checked', () => {
    expect(M.load(null, T0).topics.length).toBe(templateTopics().length);
    const d = M.load({ v: 1, topics: [null, { id: 'a', level: 'x', section: 'tactics' }, { id: 'b', level: 'cms', section: 'calc', title: '<b>\u0000Т', links: [{ k: 'item', b: 'b1', i: 'i1' }, { k: 'item', b: 'b1', i: 'i1' }, { k: 'evil' }, { k: 'sec', b: 'b1', s: 'Двойной удар' }] }, { id: 'b', level: 'cms', section: 'calc' }] }, T0);
    expect(d.topics.length).toBe(1);
    expect(d.topics[0].title).toBe('<b> Т');
    expect(d.topics[0].links).toEqual([{ k: 'item', b: 'b1', i: 'i1' }, { k: 'sec', b: 'b1', s: 'Двойной удар' }]);
    expect(M.load({ v: 2 }, T0).topics.length).toBe(templateTopics().length);
  });

  it('add, rename, move to another section, reorder, delete and put back', () => {
    const d = M.fromTemplate(T0);
    const before = M.topicsOf(d, 'novice', 'tactics').map((t) => t.id);
    const t = M.addTopic(d, { level: 'novice', section: 'tactics', title: '  Мат конём  ', note: 'проба' }, 'x1', T0 + 1);
    expect(t.title).toBe('Мат конём');
    expect(M.topicsOf(d, 'novice', 'tactics').map((x) => x.id)).toEqual([...before, 'x1']);
    expect(M.addTopic(d, { level: 'novice', section: 'tactics', title: '   ' }, 'x2', T0)).toBeNull();
    expect(M.addTopic(d, { level: 'gm', section: 'tactics', title: 'a' }, 'x3', T0)).toBeNull();
    expect(M.editTopic(d, 'x1', { title: 'Мат слоном' }, T0 + 2)).toBe(true);
    expect(M.find(d, 'x1').title).toBe('Мат слоном');
    expect(M.editTopic(d, 'x1', { title: '' }, T0)).toBe(false);
    expect(M.moveTopic(d, 'x1', -1, T0)).toBe(true);
    expect(M.topicsOf(d, 'novice', 'tactics').slice(-2).map((x) => x.id)).toEqual(['x1', before[before.length - 1]]);
    expect(M.moveTopic(d, before[0], -1, T0)).toBe(false); // already first
    M.editTopic(d, 'x1', { level: 'cms', section: 'endgame' }, T0);
    expect(M.topicsOf(d, 'cms', 'endgame').slice(-1)[0].id).toBe('x1');
    const r = M.removeTopic(d, 'x1', T0);
    expect(M.find(d, 'x1')).toBeNull();
    expect(M.restoreTopic(d, r, T0)).toBe(true);
    expect(M.topicsOf(d, 'cms', 'endgame').slice(-1)[0].id).toBe('x1');
    expect(d.updated).toBe(T0);
  });

  it('links are references: items, sets (book sections), books; duplicates skipped; deleted things show as missing', () => {
    const d = M.fromTemplate(T0), id = d.topics[2].id, bs = books();
    expect(M.addLinks(d, id, [{ k: 'item', b: 'b1', i: 'i3' }, { k: 'sec', b: 'b1', s: 'Двойной удар' }, { k: 'book', b: 'b2' }, { k: 'item', b: 'b1', i: 'i3' }], T0)).toBe(3);
    const t = M.find(d, id);
    expect(M.linkCounts(t)).toEqual({ item: 1, sec: 1, book: 1 });
    expect(M.resolveLink(t.links[0], bs).item.title).toBe('Партия Морфи');
    expect(M.resolveLink(t.links[1], bs).items.map((i) => i.id)).toEqual(['i1', 'i2']);
    expect(M.resolveLink({ k: 'item', b: 'b1', i: 'gone' }, bs).missing).toBe(true);
    expect(M.resolveLink({ k: 'book', b: 'gone' }, bs).missing).toBe(true);
    // the item is the same object as in the book: a link, not a copy
    expect(M.resolveLink(t.links[0], bs).item).toBe(bs[0].items[2]);
    expect(M.removeLink(d, id, M.linkKey(t.links[2]), T0)).toBe(true);
    expect(M.linkCounts(M.find(d, id))).toEqual({ item: 1, sec: 1, book: 0 });
  });

  it('«Назначить ученику»: a temporary book of items and sets (never a book), source = the books; nothing -> null', () => {
    const d = M.fromTemplate(T0), id = d.topics[0].id, bs = books();
    M.addLinks(d, id, [{ k: 'book', b: 'b2' }], T0);
    expect(M.assignBook(M.find(d, id), bs)).toBeNull(); // a book alone is not sent
    M.addLinks(d, id, [{ k: 'item', b: 'b2', i: 'e1' }, { k: 'sec', b: 'b1', s: 'Двойной удар' }, { k: 'item', b: 'b1', i: 'i1' }], T0);
    const bk = M.assignBook(M.find(d, id), bs);
    expect(bk.items.map((i) => i.id)).toEqual(['e1', 'i1', 'i2']); // i1 once
    expect(bk.name).toBe('Эндшпиль, Учебник');
    expect(bk.remote).toBeUndefined();
  });

  it('search and sets come from the coach\'s own books only', () => {
    const bs = books();
    expect(M.searchItems(bs, 'вилка').map((x) => x.item.id)).toEqual(['i1', 'i2']);
    expect(M.searchItems(bs, 'учебник', 'game').map((x) => x.item.id)).toEqual(['i3']);
    expect(M.searchItems(bs, 'чужая')).toEqual([]);
    expect(M.bookSections(bs).map((x) => [x.book.id, x.section, x.count])).toEqual([['b1', 'Двойной удар', 2], ['b2', 'Ладейные', 1]]);
  });

  it('«Вернуть шаблон»: the template again, links of template topics kept, own topics gone', () => {
    const d = M.fromTemplate(T0), first = d.topics[0];
    M.addLinks(d, first.id, [{ k: 'item', b: 'b1', i: 'i1' }], T0);
    M.editTopic(d, first.id, { title: 'Переименовано' }, T0);
    M.addTopic(d, { level: 'novice', section: 'tactics', title: 'Своя' }, 'own', T0);
    M.removeTopic(d, d.topics[5].id, T0);
    M.resetTemplate(d, T0 + 5);
    expect(d.topics.length).toBe(templateTopics().length);
    expect(M.find(d, 'own')).toBeNull();
    expect(d.topics[0].title).toBe(templateTopics()[0].title);
    expect(d.topics[0].links).toEqual([{ k: 'item', b: 'b1', i: 'i1' }]);
    expect(d.updated).toBe(T0 + 5);
  });
});
