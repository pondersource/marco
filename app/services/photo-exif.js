import Service from '@ember/service';
import { descriptionFromMetadata, localDateString } from '../utils/photo-exif';

// One option object so exifr can reuse its cached Options instance.
const METADATA_PARSE_OPTIONS = {
  mergeOutput: false,
  ifd0: [
    'ImageDescription',
    'XPTitle',
    'XPComment',
    'XPSubject',
    'Make',
    'Model',
  ],
  exif: ['DateTimeOriginal'],
  gps: false,
  xmp: true,
  iptc: true,
};

export default class PhotoExifService extends Service {
  /**
   * Reads the capture date and a human-written description from an image's
   * metadata. Covers TIFF/EXIF (including Windows XP fields), XMP and IPTC,
   * which is where editors commonly store titles and captions.
   *
   * @param {File|Blob} file
   * @returns {Promise<{capturedAt: string|null, description: string|null}>}
   *   Local `YYYY-MM-DD` capture date and normalized description; either is
   *   null when absent or the file cannot be parsed
   */
  async readMetadata(file) {
    const empty = { capturedAt: null, description: null };
    if (!file) return empty;

    try {
      // Lazy-loaded so the parser stays out of the main bundle. The full build
      // covers IPTC captions in addition to TIFF/EXIF and XMP. Its `pick`
      // filter is unreliable for some blocks, so select within each block and
      // read XMP/IPTC whole.
      const { default: exifr } = await import('exifr/dist/full.esm.mjs');
      const metadata = await exifr.parse(file, METADATA_PARSE_OPTIONS);

      const date = metadata?.exif?.DateTimeOriginal;
      const capturedAt =
        date instanceof Date && !Number.isNaN(date.getTime())
          ? localDateString(date)
          : null;

      const description = descriptionFromMetadata(metadata, {
        language: typeof navigator === 'undefined' ? '' : navigator.language,
        filename: typeof file.name === 'string' ? file.name : '',
      });

      return { capturedAt, description };
    } catch {
      return empty;
    }
  }
}
