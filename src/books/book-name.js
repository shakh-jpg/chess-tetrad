// @ts-check
// Clean, readable book and set titles from raw filenames or user input.
// Pure functions: no DOM, no storage, no network.

export var BOOK_NAME_MAX = 120;

/**
 * One line of plain text: strips invisible/control characters, collapses whitespace, limits length.
 * @param {any} s
 * @param {number} [max]
 * @returns {string}
 */
export function cleanTitle(s, max) {
  var lim = max && max > 0 ? max : BOOK_NAME_MAX;
  var t = String(s == null ? '' : s)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  return Array.from(t).slice(0, lim).join('').trim();
}

/**
 * Turns a book filename into a clean title:
 * - strips path prefix and file extension (keeps dots inside the name)
 * - removes duplicate-copy tails like « (1)»
 * - replaces underscores and redundant hyphens with spaces (keeps meaningful hyphens when spaces exist)
 * - moves a leading 4-digit year to the end in parentheses: «Praktikum po shakhmatnoy taktike (2015)»
 * - capitalizes the first letter without transliterating Latin to Cyrillic
 * - preserves names that already have spaces and Cyrillic
 * @param {any} fileName
 * @param {number} [max]
 * @returns {string}
 */
export function niceBookName(fileName, max) {
  var lim = max && max > 0 ? max : BOOK_NAME_MAX;
  var s = String(fileName == null ? '' : fileName)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/^.*[/\\]/, '')
    .trim();
  if (!s) return '';

  // Remove duplicate copy tails before and after extension stripping (e.g. «book (1).pdf», «book.pdf (1)»)
  s = s.replace(/(\s*\(\d{1,2}\))+\s*$/, '').trim();
  // Strip trailing file extension (1–5 ASCII alphanumerics) while preserving dots inside the name
  s = s.replace(/\.([a-z0-9]{1,5})$/i, '').trim();
  s = s.replace(/(\s*\(\d{1,2}\))+\s*$/, '').trim();
  if (!s) return '';

  // Remember whether the original name already had spaces before replacing underscores
  var hasSpaces = /\s/.test(s);

  // Extract a leading 4-digit year (1800–2099) when followed by a title
  var year = '';
  var ym = /^(?:[([]\s*)?((?:18|19|20)\d{2})(?:\s*[)\]])?[\s._\-–—]+(.+)$/.exec(s);
  if (ym && ym[2].trim()) {
    year = ym[1];
    s = ym[2].trim();
  }

  // Replace underscores with spaces; replace hyphens with spaces in slug-like names without spaces
  s = s.replace(/_/g, ' ');
  if (!hasSpaces) s = s.replace(/-/g, ' ');
  else s = s.replace(/-{2,}/g, ' ');

  // Clean control chars, collapse whitespace, trim stray leading/trailing dashes
  s = s.replace(/[\s\p{Cc}]+/gu, ' ').replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim();
  if (!s) return year ? year : '';

  // Capitalize the first letter (Unicode lowercase -> uppercase)
  s = s.replace(/^\p{Ll}/u, function (c) { return c.toUpperCase(); });

  // Append year in parentheses unless already present at the end
  var suffix = year && s.slice(-year.length - 2) !== '(' + year + ')' ? ' (' + year + ')' : '';
  var chars = Array.from(s);
  var budget = Math.max(1, lim - Array.from(suffix).length);
  if (chars.length > budget) {
    s = chars.slice(0, budget).join('').replace(/[-–—\s]+$/, '').trim();
  }
  return (s + suffix).trim();
}

/**
 * Legacy scan book name formula (used before niceBookName) so previously scanned books are still found.
 * @param {string} file
 * @returns {string}
 */
export function legacyScanBookName(file) {
  return String(file || 'Скан').replace(/\.[^.]+$/, '').slice(0, 80) + ' (скан)';
}

/**
 * Finds an existing local book for a scan by fingerprint, current name, legacy name, or item fingerprint.
 * @param {any[]} books
 * @param {string} fp
 * @param {string} name
 * @param {string} [legacyName]
 * @returns {any | null}
 */
export function findScanBook(books, fp, name, legacyName) {
  var local = (books || []).filter(function (b) { return b && !b.remote; });
  if (fp) {
    var byFp = local.filter(function (b) { return b.scanFp === fp; })[0];
    if (byFp) return byFp;
  }
  var byName = local.filter(function (b) { return b.name === name; })[0];
  if (byName) return byName;
  if (legacyName && legacyName !== name) {
    var byLegacy = local.filter(function (b) { return b.name === legacyName; })[0];
    if (byLegacy) return byLegacy;
  }
  if (fp) {
    var byItemFp = local.filter(function (b) {
      return Array.isArray(b.items) && b.items.some(function (it) { return it && it.fp === fp; });
    })[0];
    if (byItemFp) return byItemFp;
  }
  return null;
}
