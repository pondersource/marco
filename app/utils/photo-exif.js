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
