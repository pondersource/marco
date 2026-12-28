import Geohash from 'latlon-geohash';

// A coordinate is usable when it is an actual number, including 0 (equator /
// prime meridian). Accepts numeric strings like the rest of the app.
function hasCoordinates(lat, lon) {
  if (lat === null || lat === undefined || lat === '') return false;
  if (lon === null || lon === undefined || lon === '') return false;
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lon));
}

/**
 * Builds the public tags for a kind 360 (Place Photo) event.
 *
 * One top-level `x` tag is emitted per distinct file the event references:
 * the primary media first, then the thumbnail (when its hash is known). The
 * primary hash is also emitted inside `imeta` (per NIP-92), where it anchors
 * which of the top-level hashes belongs to the primary media. When no hash is
 * available for a file, no `x` tag is emitted for it and the event remains
 * valid.
 *
 * @param {object} photo Uploaded photo data (`url`, `type`, `hash`,
 *   `thumbHash`, `previewHash`, `dim`, `fallbackUrls`, `thumbUrl`, `blurhash`)
 * @param {object} place Place data (`osmId`, `osmType`, `lat`, `lon`)
 * @param {object} [options]
 * @param {Array<string>} [options.tags] Hashtags to attach
 * @param {string} [options.alt] Accessibility description/caption
 * @param {number} [options.capturedAt] Unix seconds when the photo was captured
 * @returns {Array<Array<string>>} The event's public tags
 */
export function buildPlacePhotoTags(photo, place, options = {}) {
  const { tags = [], alt = '', capturedAt = null } = options;
  const { osmId, lat, lon } = place || {};
  const osmType = place?.osmType || 'node';

  const result = [['i', `osm:${osmType}:${osmId}`]];

  for (const tag of tags) {
    result.push(['t', tag]);
  }

  if (hasCoordinates(lat, lon)) {
    result.push(['g', Geohash.encode(lat, lon, 4)]);
    result.push(['g', Geohash.encode(lat, lon, 6)]);
    result.push(['g', Geohash.encode(lat, lon, 7)]);
    result.push(['g', Geohash.encode(lat, lon, 9)]);
  }

  if (capturedAt) {
    // Marco only captures a date, so the value is day-precision and anchored at
    // midnight UTC (see the captured_at spec).
    result.push(['captured_at', String(capturedAt), 'day']);
  }

  const imeta = ['imeta', `url ${photo.url}`];
  imeta.push(`m ${photo.type}`);

  if (photo.hash) {
    imeta.push(`x ${photo.hash}`);
  }

  if (photo.dim) {
    imeta.push(`dim ${photo.dim}`);
  }

  const trimmedAlt = (alt || '').trim();
  if (trimmedAlt) {
    imeta.push(`alt ${trimmedAlt}`);
  }

  if (photo.fallbackUrls && photo.fallbackUrls.length > 0) {
    for (const fallbackUrl of photo.fallbackUrls) {
      imeta.push(`fallback ${fallbackUrl}`);
    }
  }

  if (photo.thumbUrl) {
    imeta.push(`thumb ${photo.thumbUrl}`);
  }

  if (photo.blurhash) {
    imeta.push(`blurhash ${photo.blurhash}`);
  }

  result.push(imeta);

  const hashes = [photo.hash, photo.thumbHash, photo.previewHash].filter(
    (hash, index, all) => hash && all.indexOf(hash) === index
  );

  for (const hash of hashes) {
    result.push(['x', hash]);
  }

  return result;
}

/**
 * Extracts the media hashes from a kind 360 event.
 *
 * The `imeta` `x` field, when present, identifies the primary media's hash;
 * top-level `x` tags cover every distinct file the event references (primary
 * and derived images). If the `imeta` hash is not among the top-level values,
 * the event's hashes are treated as untrusted and no hashes are returned.
 *
 * @param {object} event A kind 360 Nostr event
 * @param {Array<string>} [imeta] The event's `imeta` tag, if already located
 * @returns {{ primary: string|null, hashes: Array<string> }}
 */
export function extractMediaHashes(event, imeta) {
  const topLevel = [];

  for (const tag of event?.tags || []) {
    if (tag[0] === 'x' && tag[1] && !topLevel.includes(tag[1])) {
      topLevel.push(tag[1]);
    }
  }

  const imetaTag = imeta || (event?.tags || []).find((t) => t[0] === 'imeta');

  let nested = null;
  if (imetaTag) {
    for (const field of imetaTag.slice(1)) {
      if (field.startsWith('x ')) {
        nested = field.substring(2).trim() || null;
        break;
      }
    }
  }

  if (nested && topLevel.length > 0 && !topLevel.includes(nested)) {
    return { primary: null, hashes: [] };
  }

  let primary = nested || null;
  if (!primary && topLevel.length === 1) {
    primary = topLevel[0];
  }

  const hashes = topLevel.length > 0 ? topLevel : nested ? [nested] : [];

  return { primary, hashes };
}

/**
 * Converts a `YYYY-MM-DD` date string into Unix seconds at 00:00:00 UTC.
 *
 * `captured_at` is day-precision when the author only knows the capture date,
 * so it is anchored at midnight UTC. Consumers must not read midnight as an
 * exact capture time.
 *
 * @param {string} dateStr
 * @returns {number|null}
 */
export function dateStringToCapturedAt(dateStr) {
  if (!dateStr) return null;
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}
