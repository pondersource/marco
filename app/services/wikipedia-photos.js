import Service from '@ember/service';
import {
  authorNames,
  isMapOrSymbol,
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

// The cache is keyed by the preferred language as well as the tagged article, so
// a language change never serves stale results.
function cacheKey({ lang, title }, preferredLang) {
  return `${preferredLang || ''}:${lang}:${title}`;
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

  // The names only: Wikimedia's author fields wrap them in links and labels
  // ("derivative work:", a source file name), which `authorNames` strips.
  const credit =
    authorNames(ext.Artist?.value) || authorNames(ext.Credit?.value) || '';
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
    // The visible caption in the gallery: the article caption or the Commons
    // description, never the file-name fallback `alt` carries for screen readers.
    description: caption || description,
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
  // `preferred:lang:title` -> { photos, article, timestamp }. Only successful
  // loads are cached, so a transient error is retried on the next visit.
  cache = new Map();
  // `preferred:lang:title` -> in-flight promise, so concurrent callers share one
  // request.
  inflight = new Map();

  /**
   * Loads the photos used by a Wikipedia article, normalized to the shape the
   * photo carousel expects. Never throws: fetch failures resolve to an empty
   * list (and are not cached).
   *
   * @param {{lang: string, title: string}|null} parsed Result of
   *   `parseWikipediaTag`.
   * @param {string} [preferredLang] Wiki language to prefer over the tag (e.g.
   *   the app's language). Falls back to the tagged language when that wiki has
   *   no matching article.
   * @returns {Promise<object[]>}
   */
  async fetchPhotos(parsed, preferredLang) {
    if (!parsed || !parsed.lang || !parsed.title) return [];

    const key = cacheKey(parsed, preferredLang);

    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.photos;
    }

    if (this.inflight.has(key)) return this.inflight.get(key);

    const promise = (async () => {
      try {
        const { photos, article } = await this._load(parsed, preferredLang);
        this.cache.set(key, { photos, article, timestamp: Date.now() });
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

  /**
   * The article actually loaded for a parsed tag — the preferred-language
   * version when one exists, otherwise the tagged article — or `null` before (or
   * without) a successful load. `preferredLang` must match `fetchPhotos`.
   *
   * @param {{lang: string, title: string}|null} parsed
   * @param {string} [preferredLang]
   * @returns {{lang: string, title: string}|null}
   */
  resolvedArticle(parsed, preferredLang) {
    if (!parsed) return null;
    return this.cache.get(cacheKey(parsed, preferredLang))?.article ?? null;
  }

  async _load({ lang, title }, preferredLang) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      // Prefer an article in the app's language; the tagged one is the fallback.
      const article = await this._resolveArticle(
        lang,
        title,
        preferredLang,
        controller.signal
      );

      const items = await this._fetchMediaList(
        article.lang,
        article.title,
        controller.signal
      );
      const candidates = this._selectCandidates(items);
      if (candidates.length === 0) return { photos: [], article };

      const infoByTitle = await this._fetchImageInfo(
        article.lang,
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
          isMapOrSymbol(
            info.title || item.title,
            info.extmetadata?.Categories?.value
          )
        ) {
          continue;
        }
        photos.push(buildPhoto(article.lang, item, info));
      }
      return { photos, article };
    } finally {
      clearTimeout(timer);
    }
  }

  // Resolves `lang:title` to `preferredLang` through the article's language
  // links, so e.g. `de:München` becomes `en:Munich`. Falls back to the original
  // title when the preferred wiki has no matching article, when the languages
  // match, or when the request fails.
  async _resolveArticle(lang, title, preferredLang, signal) {
    if (!preferredLang || preferredLang === lang) return { lang, title };

    try {
      const url =
        `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*` +
        `&prop=langlinks&lllang=${encodeURIComponent(preferredLang)}&lllimit=1` +
        `&titles=${encodeURIComponent(title)}`;
      // eslint-disable-next-line warp-drive/no-external-request-patterns
      const res = await fetch(url, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return { lang, title };
      const data = await res.json();
      for (const page of Object.values(data?.query?.pages || {})) {
        const link = page?.langlinks?.[0];
        const linkTitle = link?.['*'] || link?.title;
        if (typeof linkTitle === 'string' && linkTitle.trim()) {
          return { lang: preferredLang, title: linkTitle.trim() };
        }
      }
    } catch (e) {
      console.debug('[wikipedia] Failed to resolve preferred language', e);
    }
    return { lang, title };
  }

  _selectCandidates(items) {
    if (!Array.isArray(items)) return [];
    const images = items
      .filter((item) => item && item.type === 'image')
      .filter((item) => item.showInGallery !== false)
      .filter((item) => typeof item.title === 'string' && item.title.trim())
      // Vector graphics are maps/diagrams rather than photos.
      .filter(
        (item) =>
          !/\.svg$/i.test(item.title) && !/\.svg\.png$/i.test(item.title)
      )
      // Drop maps, flags and other symbols by file name; the ones that only
      // reveal themselves through Commons categories go after the imageinfo
      // lookup below.
      .filter((item) => !isMapOrSymbol(item.title));

    // Prefer images from the lead section (infobox + lead): the inline images
    // deeper in an article are usually tangential, while Marco wants the place
    // itself. Fall back to every image when an article has none there — or the
    // API does not report sections — so a place never ends up empty.
    const lead = images.filter((item) => item.section_id === 0);
    return (lead.length ? lead : images).slice(0, MAX_PHOTOS);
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
