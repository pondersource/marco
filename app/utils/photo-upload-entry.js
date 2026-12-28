import { tracked } from '@glimmer/tracking';

/**
 * Lifecycle of a single photo in the upload dialog.
 *
 * `queued -> processing -> uploading -> ready -> publishing -> published`.
 * Any stage can instead end in an error state (`upload-error` before
 * publishing, `publish-error` during publishing). The filmstrip renders these
 * states directly because they are tracked.
 */
export const ENTRY_STATUS = {
  QUEUED: 'queued',
  PROCESSING: 'processing',
  UPLOADING: 'uploading',
  READY: 'ready',
  UPLOAD_ERROR: 'upload-error',
  PUBLISHING: 'publishing',
  PUBLISH_ERROR: 'publish-error',
  PUBLISHED: 'published',
};

let nextId = 0;

/**
 * In-memory state for one photo. Plain tracked fields only — the dialog owns
 * every state transition and the network/signing work, so this class stays
 * free of services and can be unit tested.
 */
export default class PhotoUploadEntry {
  id = ++nextId;

  /** The original File the user picked. */
  @tracked file;

  /** Object URL of the preview (the processed thumbnail once available). */
  @tracked previewUrl = '';

  /** BlurHash of the processed thumbnail, used as the loading placeholder. */
  @tracked blurhash = '';

  /** One of `ENTRY_STATUS`. */
  @tracked status = ENTRY_STATUS.QUEUED;

  /** Short, transient progress label (e.g. "Uploading photo"). */
  @tracked statusText = '';

  /** The current pipeline phase: `processing`, `signing` or `uploading`. */
  @tracked phase = null;

  /** `{ category, message, details }` for the last failure, or null. */
  @tracked error = null;

  /**
   * A local validation message for this photo (e.g. an out-of-range capture
   * date). Kept per photo so it sticks to the photo it belongs to.
   */
  @tracked validationError = '';

  /** The fully uploaded main image (`{ url, hash, fallbackUrls, type }`). */
  @tracked uploaded = null;

  /** The fully uploaded thumbnail (`{ url, hash, type }`). */
  @tracked thumbnailUploaded = null;

  /** `imeta` `dim` value of the processed main image. */
  @tracked dim = '';

  /** True once the main image reached every media server. */
  @tracked mainReady = false;

  /** True once the thumbnail reached every media server. */
  @tracked thumbReady = false;

  /** True once the local worker produced both derived images. */
  @tracked processed = false;

  /** True once the kind 360 event was accepted by at least one relay. */
  @tracked published = false;

  /** The signed event, kept so an unchanged retry can reuse it. */
  @tracked signedEvent = null;

  /** Snapshot key of the payload the signed event was built from. */
  @tracked signedKey = null;

  /** The event id returned by the relay, once published. */
  @tracked eventId = null;

  /** True when the entry is being discarded (uploads must be cleaned up). */
  cancelled = false;

  // Live object URLs / blobs that must be released. Untracked: they never
  // need to trigger a re-render.
  mainBlob = null;
  thumbBlob = null;

  // Per-photo, independent form values.
  @tracked altText = '';
  @tracked capturedAtDate = '';
  @tracked selectedTags = [];
  @tracked isCapturedAtOpen = false;

  constructor(file) {
    this.file = file;
    if (file) {
      this.previewUrl = URL.createObjectURL(file);
    }
  }

  /** Replaces the preview with a small processed URL, freeing the old one. */
  setPreviewBlob(blob) {
    const previous = this.previewUrl;
    this.previewUrl = blob ? URL.createObjectURL(blob) : '';
    if (previous) URL.revokeObjectURL(previous);
  }

  releaseObjectUrls() {
    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = '';
    }
  }

  /** Frees the processed blobs kept for retrying a partial upload. */
  releaseBlobs() {
    this.mainBlob = null;
    this.thumbBlob = null;
  }

  get isBusy() {
    return (
      this.status === ENTRY_STATUS.PROCESSING ||
      this.status === ENTRY_STATUS.UPLOADING ||
      this.status === ENTRY_STATUS.PUBLISHING
    );
  }

  get isSigning() {
    return this.phase === 'signing' || this.status === ENTRY_STATUS.PUBLISHING;
  }

  /** A photo that still has work left: not published yet. */
  get isPending() {
    return !this.published;
  }

  /** A pending photo that needs a user decision because it errored. */
  get needsAttention() {
    return this.isPending && Boolean(this.error);
  }

  /** Whether the photo can be published right now. */
  get isReadyToPublish() {
    return (
      this.isPending &&
      this.mainReady &&
      this.thumbReady &&
      this.status !== ENTRY_STATUS.PUBLISHING
    );
  }
}

/**
 * Whether an entry has a completed upload for the given part.
 *
 * @param {PhotoUploadEntry} entry
 * @param {'main'|'thumb'} part
 * @returns {boolean}
 */
export function partUploaded(entry, part) {
  return part === 'main' ? entry.mainReady : entry.thumbReady;
}

/**
 * The upload parts still missing for an entry, used by "Retry Upload" so it
 * only re-uploads what never landed.
 *
 * @param {PhotoUploadEntry} entry
 * @returns {Array<'main'|'thumb'>}
 */
export function missingUploadParts(entry) {
  const missing = [];
  if (!entry.mainReady) missing.push('main');
  if (!entry.thumbReady) missing.push('thumb');
  return missing;
}

/**
 * Every media hash an entry references (main + thumbnail), de-duplicated.
 *
 * @param {PhotoUploadEntry} entry
 * @returns {Array<string>}
 */
export function entryHashes(entry) {
  return [entry.uploaded?.hash, entry.thumbnailUploaded?.hash].filter(
    (hash, index, all) => hash && all.indexOf(hash) === index
  );
}

/**
 * The set of media hashes that must never be deleted.
 *
 * A hash is protected when any *other* entry still references it, and always
 * while a relay may still be accepting the event. The dialog separately
 * remembers uncertain outcomes after a request ends.
 *
 * @param {Array<PhotoUploadEntry>} entries All entries in the dialog
 * @param {Set<PhotoUploadEntry>} [excluded] Entries whose hashes are about to
 *   be discarded
 * @returns {Set<string>}
 */
export function collectProtectedHashes(entries, excluded = new Set()) {
  const protectedHashes = new Set();
  for (const entry of entries) {
    if (
      excluded.has(entry) &&
      !entry.published &&
      entry.status !== ENTRY_STATUS.PUBLISHING
    )
      continue;
    for (const hash of entryHashes(entry)) protectedHashes.add(hash);
  }
  return protectedHashes;
}

/**
 * A stable key describing the exact payload a kind 360 event is built from.
 * When it is unchanged across a retry, the previously signed event can be
 * re-published as-is instead of re-signing — important after an unconfirmed
 * publish, where re-signing would produce a *different* event id.
 *
 * @param {Array<Array<string>>} tags Public tags of the event
 * @returns {string}
 */
export function publishPayloadKey(tags) {
  return JSON.stringify(tags);
}
