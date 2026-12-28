import {
  decodeAddressPointer,
  decodeEventPointer,
} from 'applesauce-core/helpers/pointers';

import { extractMediaHashes } from './photo-tags';

export function normalizeRelayUrl(url) {
  if (!url) return '';
  let normalized = url.trim().toLowerCase();
  if (!normalized) return '';

  if (!normalized.startsWith('ws://') && !normalized.startsWith('wss://')) {
    normalized = 'wss://' + normalized;
  }

  while (normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

export function uniqNormalizedRelays(relays = []) {
  return Array.from(new Set(relays.map(normalizeRelayUrl).filter(Boolean)));
}

export function mergeRequiredRelays(requiredRelays = [], customRelays = []) {
  const requiredSet = new Set(requiredRelays.filter(Boolean));
  const merged = [...requiredRelays.filter(Boolean)];

  for (const relay of uniqNormalizedRelays(customRelays)) {
    if (!requiredSet.has(relay)) {
      merged.push(relay);
    }
  }

  return merged;
}

export function excludeRequiredRelays(customRelays = [], requiredRelays = []) {
  const requiredSet = new Set(requiredRelays.filter(Boolean));
  return uniqNormalizedRelays(customRelays).filter((relay) => {
    return !requiredSet.has(relay);
  });
}

/**
 * Returns true if `relayUrl` matches any entry in `trustedRelays`.
 *
 * Comparison is performed on normalized relay URLs (lowercased, `wss://`
 * scheme ensured, trailing slashes stripped) via `normalizeRelayUrl`, so
 * callers may pass raw `wss://` URLs received from relays or bare hostnames.
 *
 * @param {string} relayUrl The relay URL a content event was seen on
 * @param {Array<string>} trustedRelays List of trusted relay URLs
 * @returns {boolean}
 */
export function relayUrlMatches(relayUrl, trustedRelays = []) {
  if (!relayUrl) return false;
  const target = normalizeRelayUrl(relayUrl);
  if (!target) return false;
  const trustedSet = new Set(
    uniqNormalizedRelays(trustedRelays || []).filter(Boolean)
  );
  return trustedSet.has(target);
}

/**
 * Extracts and normalizes photo data from NIP-360 (Place Photos) events.
 * Sorts chronologically and guarantees the first landscape photo (or first portrait) is at index 0.
 *
 * @param {Array} events NIP-360 events
 * @returns {Array} Array of photo objects
 */
export function parsePlacePhotos(events) {
  if (!events || events.length === 0) return [];

  const allPhotos = [];

  for (const event of events) {
    const eventTagValues = event.tags
      .filter((t) => t[0] === 't')
      .map((t) => t[1])
      .filter(Boolean);

    // Find all imeta tags
    const imetas = event.tags.filter((t) => t[0] === 'imeta');
    for (const imeta of imetas) {
      let url = null;
      let thumbUrl = null;
      let blurhash = null;
      let isLandscape = false;
      let aspectRatio = 16 / 9; // default
      let altText = null;
      let placeIdentifier = event.tags.find((t) => t[0] === 'i')?.[1];
      const publishedAtRaw = event.tags.find(
        (t) => t[0] === 'published_at'
      )?.[1];
      const publishedAt = publishedAtRaw ? Number(publishedAtRaw) : null;
      // `taken_at` was the pre-rename name; keep reading it for events already
      // published with it. `captured_at` wins when both are present.
      const capturedAtTag =
        event.tags.find((t) => t[0] === 'captured_at') ??
        event.tags.find((t) => t[0] === 'taken_at');
      const capturedAtRaw = capturedAtTag?.[1];
      const capturedAt = capturedAtRaw ? Number(capturedAtRaw) : null;
      const hasCapturedAt = Number.isFinite(capturedAt);
      // An omitted precision means an exact instant; only `day` is special.
      const capturedAtPrecision =
        capturedAtTag?.[2] === 'day' ? 'day' : 'second';

      for (const tag of imeta.slice(1)) {
        if (tag.startsWith('url ')) {
          url = tag.substring(4);
        } else if (tag.startsWith('thumb ')) {
          thumbUrl = tag.substring(6);
        } else if (tag.startsWith('blurhash ')) {
          blurhash = tag.substring(9);
        } else if (tag.startsWith('dim ')) {
          const dimStr = tag.substring(4);
          const [width, height] = dimStr.split('x').map(Number);
          if (width && height) {
            aspectRatio = width / height;
            if (width > height) {
              isLandscape = true;
            }
          }
        } else if (tag.startsWith('alt ')) {
          const alt = tag.substring(4).trim();
          // Strip the legacy placeholder we used to write on every event
          altText = alt === 'A photo of a place' ? null : alt || null;
        }
      }

      if (url) {
        const mediaHashes = extractMediaHashes(event, imeta);
        allPhotos.push({
          eventId: event.id,
          pubkey: event.pubkey,
          createdAt: event.created_at,
          publishedAt: publishedAt && publishedAt > 0 ? publishedAt : null,
          capturedAt: hasCapturedAt ? capturedAt : null,
          capturedAtPrecision: hasCapturedAt ? capturedAtPrecision : null,
          url,
          thumbUrl,
          blurhash,
          hash: mediaHashes.primary,
          hashes: mediaHashes.hashes,
          isLandscape,
          aspectRatio,
          placeIdentifier,
          tags: eventTagValues,
          alt: altText,
          // Shown as a visible caption in the gallery; the same text as `alt`,
          // which has no file-name-style fallback for Nostr photos.
          description: altText,
        });
      }
    }
  }

  if (allPhotos.length === 0) return [];

  // Newest first: order by when the photo was taken when known, otherwise when
  // it was published/created, so backfilled old photos sort into the past and
  // the oldest photos show last.
  allPhotos.sort((a, b) => {
    const aDate = a.capturedAt ?? a.publishedAt ?? a.createdAt;
    const bDate = b.capturedAt ?? b.publishedAt ?? b.createdAt;
    if (bDate !== aDate) return bDate - aDate;
    return b.createdAt - a.createdAt;
  });

  // Promote the landscape photo that was uploaded first (oldest created_at),
  // regardless of its capture date, to the front as the default/header image.
  // This is the one deliberate exception to the chronological order above.
  let promotedIndex = -1;
  let oldestCreatedAt = Infinity;
  allPhotos.forEach((photo, index) => {
    if (photo.isLandscape && photo.createdAt < oldestCreatedAt) {
      oldestCreatedAt = photo.createdAt;
      promotedIndex = index;
    }
  });

  if (promotedIndex > 0) {
    const [promoted] = allPhotos.splice(promotedIndex, 1);
    allPhotos.unshift(promoted);
  }

  return allPhotos;
}

// --- NIP-19 / NIP-21 event references (the `/e/:event_id` handler) ---------

const HEX_EVENT_ID = /^[0-9a-f]{64}$/i;
const ADDRESS_COORDINATE = /^(\d+):([0-9a-f]{64}):(.*)$/i;
const PLACE_IDENTIFIER = /^osm:(node|way|relation):\d+$/;

// Addressable ranges: NIP-01 replaceable (10xxx/10002) and parameterized
// replaceable (30000-39999). Only the latter can be referenced by `naddr`.
function isAddressableKind(kind) {
  return Number.isInteger(kind) && kind >= 30000 && kind < 40000;
}

function stripNostrScheme(value) {
  return value.toLowerCase().startsWith('nostr:')
    ? value.slice('nostr:'.length)
    : value;
}

// Reduces a full permalink (e.g. https://njump.me/nevent1…) to its last path
// segment; leaves bare references untouched.
function toReference(value) {
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const segments = new URL(value).pathname.split('/').filter(Boolean);
    return segments.length
      ? decodeURIComponent(segments[segments.length - 1])
      : '';
  } catch {
    return '';
  }
}

// Normalizes a user-supplied reference to its bare, single-segment form: drops
// an optional `nostr:` scheme and reduces a permalink to its last path segment.
// Returns an empty string for anything that isn't a usable string. Shared by
// `parseNostrEventReference` and `nostrEventRouteParam` so both agree on what
// counts as a reference.
function normalizeNostrReference(input) {
  if (typeof input !== 'string') return '';
  const candidate = toReference(stripNostrScheme(input.trim()));
  return candidate ? stripNostrScheme(candidate) : '';
}

/**
 * Parses a user-supplied event reference into an Applesauce pointer that
 * `EventStore.event()` / the event loader can resolve.
 *
 * Accepts a raw 64-hex event id, `note1`/`nevent1`/`naddr1` NIP-19 codes
 * (relay hints included), an optional `nostr:` scheme prefix (NIP-21), a raw
 * `kind:pubkey:d` coordinate, or a full permalink to any of those (resolved
 * via its last path segment).
 *
 * @param {string} input
 * @returns {{id: string, relays?: string[], author?: string, kind?: number}
 *   | {kind: number, pubkey: string, identifier: string, relays?: string[]}
 *   | null} An EventPointer or AddressPointer, or `null` if unrecognized
 */
export function parseNostrEventReference(input) {
  const reference = normalizeNostrReference(input);
  if (!reference) return null;

  if (HEX_EVENT_ID.test(reference)) {
    return { id: reference.toLowerCase() };
  }

  const eventPointer = decodeEventPointer(reference);
  if (eventPointer) return eventPointer;

  const addressPointer = decodeAddressPointer(reference);
  if (addressPointer && isAddressableKind(addressPointer.kind)) {
    return addressPointer;
  }

  const coordinate = ADDRESS_COORDINATE.exec(reference);
  if (coordinate) {
    const kind = Number(coordinate[1]);
    if (isAddressableKind(kind)) {
      return {
        kind,
        pubkey: coordinate[2].toLowerCase(),
        identifier: coordinate[3],
      };
    }
  }

  return null;
}

/**
 * Returns the single, URL-safe reference suitable for the `/e/:event_id`
 * route when `input` is a Nostr event reference Marco can open, or `null`
 * otherwise. Unlike `parseNostrEventReference`, a pasted `nostr:` prefix or
 * full permalink is reduced to its bare path segment so it can be used
 * directly as a router dynamic segment.
 *
 * @param {string} input
 * @returns {string | null}
 */
export function nostrEventRouteParam(input) {
  const reference = normalizeNostrReference(input);
  return reference && parseNostrEventReference(reference) ? reference : null;
}

/**
 * Returns the place identifier (e.g. `osm:node:123`) from a place photo or
 * review event's `i` tag, or `null` when the event is not linked to an OSM
 * element.
 *
 * @param {object} event A Nostr event
 * @returns {string | null}
 */
export function placeIdentifierFromEvent(event) {
  if (!event || !Array.isArray(event.tags)) return null;
  const value = event.tags.find((tag) => tag[0] === 'i')?.[1];
  return value && PLACE_IDENTIFIER.test(value) ? value : null;
}

// Event-kind labels for the search field's "Open …" row. Kept here so the
// (kind + place-link) rules are testable independently of the component.
export const NOSTR_PLACE_PHOTO_KIND = 360;
export const NOSTR_PLACE_REVIEW_KIND = 30360;

/**
 * Builds the title/description for the search field's result row of a resolved
 * Nostr event, reflecting what kind of event it is and whether it is linked to
 * a place.
 *
 * @param {object} event A resolved Nostr event
 * @returns {{title: string, description: string}}
 */
export function nostrEventLabel(event) {
  const kind = event?.kind;
  let title = 'Nostr event';
  if (kind === NOSTR_PLACE_PHOTO_KIND) {
    title = 'Place photo';
  } else if (kind === NOSTR_PLACE_REVIEW_KIND) {
    title = 'Place review';
  }

  let description;
  if (!placeIdentifierFromEvent(event)) {
    description = 'Not linked to a place';
  } else if (kind === NOSTR_PLACE_PHOTO_KIND) {
    description = 'Opens the linked place and photo';
  } else if (kind === NOSTR_PLACE_REVIEW_KIND) {
    description = 'Opens the linked place and review';
  } else {
    description = 'Opens the linked place';
  }

  return { title, description };
}
