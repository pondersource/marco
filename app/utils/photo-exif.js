/**
 * Formats a Date as a local `YYYY-MM-DD` string.
 *
 * EXIF `DateTimeOriginal` carries no timezone. exifr revives it into a Date
 * built in the runtime's local timezone, so the local calendar components are
 * exactly the recorded wall-clock date. Using UTC components would shift the
 * date for viewers behind or ahead of UTC.
 *
 * @param {Date} date
 * @returns {string}
 */
export function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// GPS coordinates are rounded to ~0.1 m, which is far finer than any GPS fix
// and matches the precision Marco stores for places elsewhere. Rounding also
// removes the small floating-point noise from exifr's degrees/minutes/seconds
// conversion (e.g. 52.519999999999996 -> 52.52).
export const LOCATION_PRECISION = 6;

/**
 * Normalizes raw GPS coordinates read from photo metadata into a validated
 * `{ lat, lon }` pair, or `null` when they are missing or out of range.
 *
 * Zero is a legitimate coordinate (equator, prime meridian), so validation must
 * never use truthiness. Non-finite and out-of-range values are rejected so a
 * malformed EXIF block can never move the map somewhere absurd.
 *
 * @param {*} latitude
 * @param {*} longitude
 * @returns {{ lat: number, lon: number } | null}
 */
export function normalizeLocation(latitude, longitude) {
  if (typeof latitude !== 'number' || typeof longitude !== 'number')
    return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90) return null;
  if (longitude < -180 || longitude > 180) return null;

  const factor = 10 ** LOCATION_PRECISION;
  const round = (value) => Math.round(value * factor) / factor;

  return { lat: round(latitude), lon: round(longitude) };
}

/**
 * Whether an EXIF-derived capture date should prefill the upload form.
 *
 * Only genuinely older photos qualify: today's and future dates are ignored
 * (a same-day capture needs no `captured_at`, and a future date points at a bad
 * camera clock). An existing user-entered value is never overwritten.
 *
 * @param {string|null} exifDate `YYYY-MM-DD` read from EXIF
 * @param {string} todayDateString Local `YYYY-MM-DD` for today
 * @param {string} currentValue The form's current date value
 * @returns {boolean}
 */
export function shouldApplyExifDate(exifDate, todayDateString, currentValue) {
  if (!exifDate || !todayDateString) return false;
  if (currentValue) return false;
  return exifDate < todayDateString;
}

/**
 * Upper bound for an automatically prefilled photo description. Longer
 * metadata values are usually generated documents or blobs, not captions.
 */
export const MAX_METADATA_DESCRIPTION_LENGTH = 500;

// Generic descriptions written by cameras or capture software rather than
// chosen by a person.
const CAMERA_PLACEHOLDERS = new Set([
  'digital camera',
  'olympus digital camera',
]);

function normalizeLanguage(language) {
  if (typeof language !== 'string') return '';
  return language.trim().toLowerCase().replace(/_/g, '-');
}

function baseLanguage(language) {
  return language.split('-')[0];
}

function normalizeMetadataText(value) {
  if (typeof value !== 'string') return '';
  let printable = '';
  for (const char of value) {
    const code = char.codePointAt(0);
    printable += code < 32 || code === 127 ? ' ' : char;
  }
  return printable.replace(/\s+/g, ' ').trim();
}

/**
 * Turns a metadata text value into candidate strings in language preference
 * order. Handles plain strings, XMP `{ lang, value }` entries and arrays of
 * either (including repeated IPTC fields). For XMP values, an exact
 * `navigator.language` match wins, then the same base language, then English,
 * then `x-default`, then any remaining entries in their original order.
 *
 * @param {*} value
 * @param {string} preferredLanguage
 * @returns {Array<string>}
 */
function metadataTextCandidates(value, preferredLanguage) {
  const items = Array.isArray(value) ? value : [value];
  const entries = [];

  for (const item of items) {
    if (typeof item === 'string') {
      entries.push({ lang: '', value: item });
    } else if (
      item &&
      typeof item === 'object' &&
      typeof item.value === 'string'
    ) {
      entries.push({
        lang: normalizeLanguage(item.lang),
        value: item.value,
      });
    }
  }

  const preferred = normalizeLanguage(preferredLanguage);
  const preferredBase = baseLanguage(preferred);

  const score = (lang) => {
    const base = baseLanguage(lang);
    if (preferred && lang === preferred) return 0;
    if (preferredBase && base === preferredBase) return 1;
    if (base === 'en') return 2;
    if (lang === 'x-default') return 3;
    return 4;
  };

  return entries
    .map((entry, index) => ({ ...entry, score: score(entry.lang), index }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.value);
}

function isPlaceholderDescription(text, metadata, filename) {
  const lower = text.toLowerCase();
  if (CAMERA_PLACEHOLDERS.has(lower)) return true;

  const ifd0 = metadata?.ifd0 || {};
  const make = normalizeMetadataText(ifd0.Make).toLowerCase();
  const model = normalizeMetadataText(ifd0.Model).toLowerCase();

  if (make && lower === make) return true;
  if (model && lower === model) return true;
  if (make && model && lower === `${make} ${model}`) return true;

  if (typeof filename === 'string' && filename) {
    const lowerFilename = filename.trim().toLowerCase();
    const stem = lowerFilename.replace(/\.[^.]+$/, '');
    if (lower === lowerFilename || (stem && lower === stem)) return true;
  }

  return false;
}

/**
 * Picks the best human-written description from parsed image metadata.
 * Explicit captions/descriptions are preferred over titles; a title is used
 * only when no description is available. Camera placeholders, filenames and
 * values over the length limit are skipped so the next candidate can win.
 *
 * @param {object} metadata Parsed metadata, grouped by source (`ifd0`, `dc`,
 *   `photoshop`, `iptc`)
 * @param {object} [options]
 * @param {string} [options.language] Viewer language, e.g. `navigator.language`
 * @param {string} [options.filename] Original file name, used to skip name-only values
 * @returns {string|null}
 */
export function descriptionFromMetadata(metadata, options = {}) {
  const { language = '', filename = '' } = options;
  const ifd0 = metadata?.ifd0 || {};
  const dc = metadata?.dc || {};
  const photoshop = metadata?.photoshop || {};
  const iptc = metadata?.iptc || {};

  const candidates = [
    ...metadataTextCandidates(dc.description, language),
    ...metadataTextCandidates(iptc.Caption, language),
    ...metadataTextCandidates(ifd0.ImageDescription, language),
    ...metadataTextCandidates(ifd0.XPComment, language),
    ...metadataTextCandidates(ifd0.XPSubject, language),
    ...metadataTextCandidates(dc.title, language),
    ...metadataTextCandidates(iptc.ObjectName, language),
    ...metadataTextCandidates(iptc.Headline, language),
    ...metadataTextCandidates(photoshop.Headline, language),
    ...metadataTextCandidates(ifd0.XPTitle, language),
  ];

  for (const candidate of candidates) {
    const text = normalizeMetadataText(candidate);
    if (!text) continue;
    if (text.length > MAX_METADATA_DESCRIPTION_LENGTH) continue;
    if (isPlaceholderDescription(text, metadata, filename)) continue;
    return text;
  }

  return null;
}

/**
 * Whether an EXIF-derived description should prefill the upload form. An
 * existing value is never overwritten, so text the user already entered (or
 * typed while metadata was still being read) wins.
 *
 * @param {string|null} exifDescription
 * @param {string} currentValue
 * @returns {boolean}
 */
export function shouldApplyExifDescription(exifDescription, currentValue) {
  return Boolean(exifDescription && !currentValue);
}
