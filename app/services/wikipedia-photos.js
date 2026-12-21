import Service from '@ember/service';
import {
  isLocationMap,
  normalizeFileTitle,
  parseWikipediaDate,
  stripHtml,
  wikipediaPageUrl,
  wikipediaPhotoId,
} from '../utils/wikipedia';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_PHOTOS = 12;
const MIN_WIDTH = 320;
// The carousel renders thumbnails around 100–200px and the inline/gallery
// photos up to roughly 500–1300px wide, so ask Wikimedia for a thumb near the
// small end and use its 2x variant as the "full" size rather than the original
// (which can be several megabytes).
const THUMB_WIDTH = 640;
const REQUEST_TIMEOUT_MS = 10000;
const RASTER_MIME = /^image\/(jpeg|png|gif|webp)$/i;

// The raw EXIF capture date (`DateTimeOriginal`, else `DateTimeDigitized`) from
// `imageinfo`'s `metadata`, as `YYYY:MM:DD HH:MM:SS`. Unlike the `extmetadata`
// "Date" row — which Wikimedia renders in the requesting wiki's language — this
// is locale-independent, so it is the preferred source.
function exifCaptureDate(metadata) {
  if (!Array.isArray(metadata)) return null;
  const field = (name) => metadata.find((entry) => entry?.name === name)?.value;
  return field('DateTimeOriginal') || field('DateTimeDigitized') || null;
}

function buildPhoto(lang, item, info) {
  const ext = info.extmetadata || {};
  const width = Number(info.width) || 0;
  const height = Number(info.height) || 0;
  const fileTitle = info.title || item.title;

  const originalUrl = info.url || '';
  const thumbUrl = info.thumburl || originalUrl;
  const doubleUrl = info.responsiveUrls?.['2'] || '';
  // `responsiveUrls` is absent when the requested thumb can't be made smaller
  // than the original (small files), so fall back to the original.
  const url = doubleUrl || originalUrl || thumbUrl;

  const caption =
    typeof item.caption?.text === 'string' ? item.caption.text.trim() : '';
  const description = stripHtml(ext.ImageDescription?.value);
  const alt =
    caption ||
    description ||
    String(fileTitle || '')
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/_/g, ' ');

  const credit =
    stripHtml(ext.Artist?.value) || stripHtml(ext.Credit?.value) || '';
  const license =
    stripHtml(ext.LicenseShortName?.value) ||
    stripHtml(ext.UsageTerms?.value) ||
    '';
  const licenseUrl = ext.LicenseUrl?.value;

  // The capture date. Prefer the locale-independent EXIF value; fall back to
  // the Commons "Date" row, which Wikimedia renders in the wiki's language.
  const date =
    parseWikipediaDate(exifCaptureDate(info.metadata)) ||
    parseWikipediaDate(ext.DateTimeOriginal?.value);
  const hasDay = date?.precision === 'day';

  return {
    eventId: wikipediaPhotoId(lang, fileTitle),
    url,
    thumbUrl,
    blurhash: null,
    isLandscape: width && height ? width >= height : true,
    aspectRatio: width && height ? width / height : 16 / 9,
    alt,
    credit,
    license,
    licenseUrl: typeof licenseUrl === 'string' ? licenseUrl : '',
    sourceUrl: info.descriptionurl || wikipediaPageUrl(lang, fileTitle),
    source: 'wikipedia',
    capturedAt: hasDay ? date.timestamp : null,
    capturedAtPrecision: hasDay ? 'day' : null,
    dateYear: date?.precision === 'year' ? date.year : null,
  };
}

export default class WikipediaPhotosService extends Service {
  // `lang:title` -> { photos, timestamp }. Only successful loads are cached,
  // so a transient error is retried on the next visit.
  cache = new Map();
  // `lang:title` -> in-flight promise, so concurrent callers share one request.
  inflight = new Map();

  /**
   * Loads the photos used by a Wikipedia article, normalized to the shape the
   * photo carousel expects. Never throws: fetch failures resolve to an empty
   * list (and are not cached).
   *
   * @param {{lang: string, title: string}|null} parsed Result of
   *   `parseWikipediaTag`.
   * @returns {Promise<object[]>}
   */
  async fetchPhotos(parsed) {
    if (!parsed || !parsed.lang || !parsed.title) return [];

    const key = `${parsed.lang}:${parsed.title}`;

    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.photos;
    }

    if (this.inflight.has(key)) return this.inflight.get(key);

    const promise = (async () => {
      try {
        const photos = await this._load(parsed);
        this.cache.set(key, { photos, timestamp: Date.now() });
        return photos;
      } catch (e) {
        console.debug('[wikipedia] Failed to load article photos', e);
        return [];
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    return promise;
  }

  async _load({ lang, title }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const items = await this._fetchMediaList(lang, title, controller.signal);
      const candidates = this._selectCandidates(items);
      if (candidates.length === 0) return [];

      const infoByTitle = await this._fetchImageInfo(
        lang,
        candidates.map((item) => item.title),
        controller.signal
      );

      const photos = [];
      for (const item of candidates) {
        const info = infoByTitle.get(normalizeFileTitle(item.title));
        if (!info) continue;
        if (info.width && info.width < MIN_WIDTH) continue;
        if (info.mime && !RASTER_MIME.test(info.mime)) continue;
        if (
          isLocationMap(
            info.title || item.title,
            info.extmetadata?.Categories?.value
          )
        ) {
          continue;
        }
        photos.push(buildPhoto(lang, item, info));
      }
      return photos;
    } finally {
      clearTimeout(timer);
    }
  }

  _selectCandidates(items) {
    if (!Array.isArray(items)) return [];
    return (
      items
        .filter((item) => item && item.type === 'image')
        .filter((item) => item.showInGallery !== false)
        .filter((item) => typeof item.title === 'string' && item.title.trim())
        // Vector graphics are maps/diagrams rather than photos.
        .filter(
          (item) =>
            !/\.svg$/i.test(item.title) && !/\.svg\.png$/i.test(item.title)
        )
        // Skip location-map backgrounds identified by their file name; the
        // ones that only reveal themselves through Commons categories are
        // dropped after the imageinfo lookup below.
        .filter((item) => !isLocationMap(item.title))
        .slice(0, MAX_PHOTOS)
    );
  }

  async _fetchMediaList(lang, title, signal) {
    const path = encodeURIComponent(String(title).replace(/ /g, '_'));
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/media-list/${path}`;
    // eslint-disable-next-line warp-drive/no-external-request-patterns
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Wikipedia media-list request failed: ${res.status}`);
    }
    const data = await res.json();
    return data?.items || [];
  }

  async _fetchImageInfo(lang, fileTitles, signal) {
    const titles = fileTitles.join('|');
    const url =
      `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
      `&prop=imageinfo&iiprop=${encodeURIComponent('url|size|mime|extmetadata|metadata')}` +
      `&iiurlwidth=${THUMB_WIDTH}&titles=${encodeURIComponent(titles)}`;
    // eslint-disable-next-line warp-drive/no-external-request-patterns
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Wikipedia imageinfo request failed: ${res.status}`);
    }
    const data = await res.json();
    const pages = data?.query?.pages || {};

    const map = new Map();
    for (const page of Object.values(pages)) {
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      map.set(normalizeFileTitle(page.title), info);
    }
    return map;
  }
}
