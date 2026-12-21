import Service from '@ember/service';
import { localDateString } from '../utils/photo-exif';

export default class PhotoExifService extends Service {
  /**
   * Reads the EXIF `DateTimeOriginal` from an image file.
   *
   * @param {File|Blob} file
   * @returns {Promise<string|null>} Local `YYYY-MM-DD`, or null when the
   *   capture date is absent or the file cannot be parsed
   */
  async readCapturedAt(file) {
    if (!file) return null;
    try {
      // Lazy-loaded so the parser stays out of the main bundle. The lite build
      // covers JPEG and HEIC (the formats that carry camera EXIF); its `pick`
      // option is broken, so filter within the exif block instead.
      const { default: exifr } = await import('exifr/dist/lite.esm.mjs');
      const exif = await exifr.parse(file, { exif: ['DateTimeOriginal'] });
      const date = exif?.DateTimeOriginal;
      if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
      return localDateString(date);
    } catch {
      return null;
    }
  }
}
