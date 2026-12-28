// Helpers for working with OSM `wikipedia` tags and the media of the linked
// Wikipedia article (see `app/services/wikipedia-photos.js`).

// A language-qualified title, e.g. `en:Ilopango International Airport`.
const LANG_PREFIX = /^([a-z][a-z0-9-]*):(.+)$/i;

function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16))
    )
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/**
 * Strips HTML markup and decodes the common entities that appear in Wikimedia
 * `extmetadata` values (e.g. the `Artist` field is an anchor tag). Use this
 * before rendering a value as plain text.
 *
 * @param {string} value
 * @returns {string}
 */
export function stripHtml(value) {
  if (typeof value !== 'string' || !value) return '';
  // Remove tags, then decode entities. Run the decode twice so escaped
  // entities like `&amp;nbsp;` collapse correctly.
  const withoutTags = value.replace(/<[^>]*>/g, '');
  return decodeEntities(decodeEntities(withoutTags))
    .replace(/\s+/g, ' ')
    .trim();
}

// Layout the author fields use: a hidden span repeats the name for the
// machine-readable value, and list/row/line boundaries separate contributors.
const HIDDEN_SPAN =
  /<\w+[^>]*style="[^"]*display:\s*none[^"]*"[^>]*>[\s\S]*?<\/\w+>/gi;
const NAME_BREAK = /<\/?(?:li|dd|dt|br|p|div|tr|td|h[1-6])\b[^>]*>|[\n\r]+/gi;

// Custom upload templates embed whole sentences in the author field, e.g. a
// "do not overwrite this image" warning. Anything longer than a handful of
// words is prose, not a name.
const MAX_NAME_WORDS = 8;

function attribute(attrs, name) {
  const match = attrs.match(
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'i')
  );
  return match ? match[1] : '';
}

// The wiki page an anchor points at (the title after `/wiki/`), or `null` for
// an external link or an anchor without a wiki target.
function wikiPage(attrs) {
  const match = attribute(attrs, 'href').match(/\/wiki\/([^?#]+)/);
  return match ? decodeURIComponent(match[1]).replace(/_/g, ' ') : null;
}

// Which role a link plays: a `name` (a `User:` page, a main-namespace article
// or an off-wiki site), a `label` (a `File:` page, skipped on its own), or
// `boilerplate` (any other namespace — `Template:`, `Help:`, `Category:`,
// `Special:`, …). A segment whose links are only boilerplate holds no name.
function linkKind(attrs) {
  const page = wikiPage(attrs);
  if (page !== null) {
    const namespace =
      (page.match(/^([A-Za-z][\w ]*):/) || [])[1]?.toLowerCase() || '';
    if (namespace === '' || namespace === 'user') return 'name';
    if (namespace === 'file') return 'label';
    return 'boilerplate';
  }
  return /^(?:https?:)?\/\//.test(attribute(attrs, 'href'))
    ? 'name'
    : 'boilerplate';
}

// A link to a page that does not exist. MediaWiki marks red links with the
// `new` class and, for `index.php` targets, a `redlink=1` parameter; the
// `title` attribute's "(page does not exist)" suffix is localized, so it is
// not used.
function isRedLink(attrs) {
  return (
    attribute(attrs, 'class').split(/\s+/).includes('new') ||
    /(?:^|[?&;])redlink=1(?:[&;]|$)/.test(attribute(attrs, 'href'))
  );
}

// The identity behind a link, so a person linked from several places — their
// name, but also a "message." or a translated phrase — is counted once.
function linkTarget(attrs) {
  const page = wikiPage(attrs);
  if (page !== null) return `wiki:${page.toLowerCase()}`;
  return `ext:${attribute(attrs, 'href')
    .replace(/^[a-z]+:/i, '')
    .replace(/^\/\//, '')
    .replace(/\/$/, '')
    .toLowerCase()}`;
}

function looksLikeName(text) {
  return Boolean(text) && text.split(/\s+/).length <= MAX_NAME_WORDS;
}

/**
 * Extracts the human names from a Wikimedia `Artist`/`Credit` value.
 *
 * These fields are HTML: a plain name, a link, or a list of contributors whose
 * entries carry labels ("derivative work:", a source file name) and trailing
 * locations. The names are the link texts, so a list item's links win (links to
 * `File:` pages are labels and are skipped); otherwise the item's text is used,
 * keeping only what follows the last colon. Hidden duplicates are dropped and
 * several names are joined with ", ".
 *
 * Custom upload templates can render the author name together with a prose
 * warning and boilerplate links, so the extraction is defensive: only links to
 * a person's page count, a person linked several times is listed once, prose is
 * rejected by length, and a segment that carries only boilerplate links is
 * dropped instead of falling back to its text.
 *
 * A red link (a page that does not exist) whose text is a single character is a
 * placeholder for an unknown or renamed account — `{{U|X}}` on
 * File:Rosenheim, X, aufgehellt.jpeg renders the red link "X" — so it names no
 * author. When a field holds only such a placeholder, the result is "Unknown".
 *
 * @param {string} value
 * @returns {string}
 */
export function authorNames(value) {
  if (typeof value !== 'string' || !value) return '';

  const names = [];
  const seenTargets = new Set();
  let placeholder = false;
  for (const item of value.replace(HIDDEN_SPAN, '').split(NAME_BREAK)) {
    const links = [];
    let hasNameLink = false;
    let boilerplate = false;
    for (const [, attrs, inner] of item.matchAll(
      /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
    )) {
      const kind = linkKind(attrs);
      if (kind === 'boilerplate') {
        boilerplate = true;
        continue;
      }
      if (kind !== 'name') continue;

      hasNameLink = true;
      const name = stripHtml(inner);
      if (!looksLikeName(name)) continue;
      // A red-linked single character is a placeholder, not a name. It still
      // identifies the segment, so the plain-text fallback must not read it.
      if (isRedLink(attrs) && name.length === 1) {
        placeholder = true;
        continue;
      }
      const target = linkTarget(attrs);
      if (seenTargets.has(target)) continue;
      seenTargets.add(target);
      links.push(name);
    }
    if (links.length) {
      names.push(...links);
      continue;
    }
    // A name link that was de-duplicated or too long already identifies the
    // segment; never read its prose, nor that of a boilerplate-only segment.
    if (hasNameLink || boilerplate) continue;

    const text = stripHtml(item);
    const name = (
      text.includes(':') ? text.slice(text.lastIndexOf(':') + 1) : text
    ).trim();
    if (looksLikeName(name)) names.push(name);
  }

  if (names.length) return [...new Set(names)].join(', ');
  return placeholder ? 'Unknown' : '';
}

function normalizeTitle(title) {
  return String(title).replace(/_/g, ' ').trim();
}

function buildTag(value, defaultLang, { detectPrefix }) {
  if (typeof value !== 'string') return null;

  // A tag can hold several semicolon-separated values; the first one wins.
  const first = value
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)[0];
  if (!first) return null;

  if (detectPrefix) {
    const match = first.match(LANG_PREFIX);
    if (match) {
      return { lang: match[1].toLowerCase(), title: normalizeTitle(match[2]) };
    }
  }

  return {
    lang: (defaultLang || 'en').toLowerCase(),
    title: normalizeTitle(first),
  };
}

/**
 * Parses the Wikipedia link of an OSM place from its tags.
 *
 * Handles the standard `wikipedia=lang:Title` form (language prefix optional)
 * as well as the `wikipedia:<lang>=Title` form. Only the exact `wikipedia` and
 * `wikipedia:<lang>` keys count — `operator:wikipedia` and `brand:wikipedia`
 * are intentionally ignored.
 *
 * @param {object} tags OSM tags
 * @returns {{lang: string, title: string}|null}
 */
export function parseWikipediaTag(tags) {
  if (!tags || typeof tags !== 'object') return null;

  if (typeof tags.wikipedia === 'string' && tags.wikipedia.trim()) {
    const parsed = buildTag(tags.wikipedia, 'en', { detectPrefix: true });
    if (parsed && parsed.title) return parsed;
  }

  for (const key of Object.keys(tags)) {
    const match = key.match(/^wikipedia:([a-z][a-z0-9-]*)$/i);
    if (!match) continue;
    const parsed = buildTag(tags[key], match[1], { detectPrefix: false });
    if (parsed && parsed.title) return parsed;
  }

  return null;
}

/**
 * The canonical reader URL for a Wikipedia article.
 *
 * @param {string} lang
 * @param {string} title
 * @returns {string}
 */
export function wikipediaPageUrl(lang, title) {
  const encoded = encodeURIComponent(normalizeTitle(title).replace(/ /g, '_'));
  return `https://${lang}.wikipedia.org/wiki/${encoded}`;
}

/**
 * Normalizes a `File:` title for matching between API responses (which
 * disagree on underscores vs spaces and casing).
 *
 * @param {string} title
 * @returns {string}
 */
export function normalizeFileTitle(title) {
  return String(title || '')
    .replace(/^File:/i, '')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase();
}

// Commons categories (always in English) that name a file as a map, flag or
// other symbol rather than a photo of the place. The phrases are deliberately
// specific — a bare "maps of" is avoided because genuine photos are sometimes
// categorised under e.g. "Maps of volcanoes in El Salvador".
const MAP_OR_SYMBOL_CATEGORY =
  /\b(?:(?:location|locator|topographic|street|road|blank|relief|orientation|thematic|political)\s+maps?|map\s+images?|openstreetmap\s+maps?|coats?\s+of\s+arms|flags?\s+of)\b/i;

// Filename tokens that name a map or symbol. Files come from every wiki, so the
// names may be in any language; tokens are matched whole (split on
// non-alphanumerics) so "Maple" or "bas-relief" never match "map"/"relief".
const MAP_OR_SYMBOL_TOKENS = new Set([
  'map',
  'maps',
  'karte',
  'karten',
  'reliefkarte',
  'infoboxkarte',
  'übersichtskarte',
  'flag',
  'flags',
  'flagge',
  'wappen',
  'coa',
  'logo',
  'emblem',
  'locator',
  'topographic',
  'subdivision',
  'subdivisions',
  'divisions',
]);

/**
 * Whether a Wikipedia file is a map, flag, coat of arms or other symbol rather
 * than a photo of the place, judged by its title and/or its Commons categories.
 *
 * @param {string} fileTitle The `File:…` title.
 * @param {string} [categories] Pipe-separated Commons categories.
 * @returns {boolean}
 */
export function isMapOrSymbol(fileTitle, categories) {
  if (
    typeof categories === 'string' &&
    MAP_OR_SYMBOL_CATEGORY.test(categories)
  ) {
    return true;
  }
  if (typeof fileTitle !== 'string') return false;
  const name = normalizeFileTitle(fileTitle).replace(/\.[a-z0-9]+$/i, '');
  return name
    .split(/[^0-9a-zäöüß]+/)
    .some((token) => MAP_OR_SYMBOL_TOKENS.has(token));
}

// English month names, as Wikimedia renders them. Matching only the first three
// letters lets "Jan", "Jan." and "January" share an entry.
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

function monthNumber(name) {
  const key = name.toLowerCase().replace(/\.$/, '').slice(0, 3);
  if (key.length < 3) return 0;
  const index = MONTHS.findIndex((month) => month.startsWith(key));
  return index === -1 ? 0 : index + 1;
}

function dayResult(year, month, day) {
  return {
    precision: 'day',
    timestamp: Date.UTC(year, month - 1, day) / 1000,
    year,
  };
}

function yearResult(year) {
  return { precision: 'year', timestamp: Date.UTC(year, 0, 1) / 1000, year };
}

/**
 * Parses a Wikimedia date value into either a day or a year.
 *
 * Two shapes are handled. The EXIF `DateTimeOriginal`/`DateTimeDigitized` fields
 * are a locale-independent `YYYY:MM:DD HH:MM:SS`; the `extmetadata` "Date" row is
 * free-form and rendered in the requesting wiki's language, and Wikimedia often
 * appends an annotation — an Exif note ("4 January 2022, 02:07 (according to
 * Exif data)") or structured-data qualifiers ("1652date QS:P571,…"). Each pattern
 * therefore matches a clean date at the start and ignores whatever follows. The
 * time is always dropped, and anything with no recognizable date — including the
 * literal "No" and ranges like "between 1771 and 1789" — yields `null`.
 *
 * @param {string} value
 * @returns {{precision: 'day'|'year', timestamp: number, year: number}|null}
 */
export function parseWikipediaDate(value) {
  if (typeof value !== 'string') return null;
  // Drop any markup (the Exif note is an anchor) and collapse whitespace, so the
  // date is a plain leading token.
  const text = stripHtml(value);
  if (!text) return null;

  // `2022-01-04`, `2016-05-20 12:37` and the EXIF `2022:01:04 02:07:49`.
  const numeric = text.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:\D|$)/);
  if (numeric) {
    const year = Number(numeric[1]);
    const month = Number(numeric[2]);
    const day = Number(numeric[3]);
    if (year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return dayResult(year, month, day);
    }
  }

  // `4 January 2022`, `23 November 1935date QS:P571,…`, `Taken on 5 March 2009`.
  const dayFirst = text
    .replace(/^(?:photo(?:graph)?\s+)?taken\s+on\s+/i, '')
    .match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = monthNumber(dayFirst[2]);
    const year = Number(dayFirst[3]);
    if (year >= 1 && month && day >= 1 && day <= 31) {
      return dayResult(year, month, day);
    }
  }

  // `January 4, 2022`.
  const monthFirst = text.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (monthFirst) {
    const month = monthNumber(monthFirst[1]);
    const day = Number(monthFirst[2]);
    const year = Number(monthFirst[3]);
    if (year >= 1 && month && day >= 1 && day <= 31) {
      return dayResult(year, month, day);
    }
  }

  // A bare year, with anything after it ignored (`2012`, `1652date QS:…`).
  const yearMatch = text.match(/^(\d{4})(?!\d)/);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    if (year >= 1) return yearResult(year);
  }

  return null;
}

// Small, stable, non-cryptographic hash so synthesized photo ids stay unique
// even when two file titles slugify to the same string.
function shortHash(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}

/**
 * Builds an attribute-selector-safe photo id for a Wikipedia file. The
 * carousel looks photos up with `[data-event-id="…"]`, so the value must not
 * contain quotes, colons or other selector-hostile characters.
 *
 * @param {string} lang
 * @param {string} fileTitle The `File:…` title from the API.
 * @returns {string}
 */
export function wikipediaPhotoId(lang, fileTitle) {
  const slug = normalizeFileTitle(fileTitle)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `wiki-${lang}-${slug || 'photo'}-${shortHash(
    normalizeFileTitle(fileTitle)
  )}`;
}
