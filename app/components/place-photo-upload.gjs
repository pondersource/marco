import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import { modifier } from 'ember-modifier';
import { scheduleTask } from 'ember-lifeline';
import { EventFactory } from 'applesauce-core';
import { task } from 'ember-concurrency';
import PlacePhotoUploadItem from './place-photo-upload-item';
import PhotoUploadFilmstrip from './photo-upload-filmstrip';
import Icon from '#components/icon';
import { getSuggestedPhotoTags } from '../utils/photo-tag-suggestions';
import {
  buildPlacePhotoTags,
  dateStringToCapturedAt,
} from '../utils/photo-tags';
import {
  shouldApplyExifDate,
  shouldApplyExifDescription,
} from '../utils/photo-exif';
import { withMarcoClientTag } from '../utils/client-tag';
import PhotoUploadEntry, {
  ENTRY_STATUS,
  publishPayloadKey,
  entryHashes,
  collectProtectedHashes,
  missingUploadParts,
} from '../utils/photo-upload-entry';
import {
  categorizeProcessingError,
  categorizeUploadError,
  categorizePublishError,
  categoryLabel,
  errorMessage,
} from '../utils/photo-upload-errors';
import capitalize from '../helpers/capitalize';
import includes from '../helpers/includes';
import { fn } from '@ember/helper';
import { not } from 'ember-truth-helpers';

const MAX_IMAGE_DIMENSION = 1920;
const IMAGE_QUALITY = 0.85;
const MAX_THUMBNAIL_DIMENSION = 350;
const THUMBNAIL_QUALITY = 0.9;

// One photo is decoded/resized at a time so a large batch cannot pin several
// full-size bitmaps in memory at once.
const MAX_CONCURRENT_PROCESSING = 1;

// The uploads are serialised: one photo's bytes move at a time, which also
// serialises the signer prompts they trigger (one prompt per request).
const MAX_CONCURRENT_UPLOADING = 1;

/**
 * Assembles the `photo` object `buildPlacePhotoTags` expects from an entry.
 *
 * @param {PhotoUploadEntry} entry
 * @returns {object}
 */
function photoPayload(entry) {
  return {
    url: entry.uploaded?.url,
    fallbackUrls: entry.uploaded?.fallbackUrls,
    type: entry.uploaded?.type || 'image/jpeg',
    hash: entry.uploaded?.hash,
    thumbUrl: entry.thumbnailUploaded?.url,
    thumbHash: entry.thumbnailUploaded?.hash,
    blurhash: entry.blurhash,
    dim: entry.dim,
  };
}

/**
 * Known-place photo upload dialog.
 *
 * Supports adding several photos (picker or drag & drop) and publishing each
 * one as its own kind 360 event. Uploads run in the background as photos are
 * added; publishing is always an explicit, one-photo-at-a-time action.
 *
 * The dialog owns the whole pipeline:
 * - a bounded, selection-first queue for local processing and uploads,
 * - signer serialisation (one prompt at a time via `_withSignerLock`),
 * - per-photo errors with a category, technical details and a targeted retry
 *   routed by the stage that actually failed,
 * - "Skip for now" that only navigates to another pending photo (the skipped
 *   photo stays fully retryable),
 * - a count-aware discard confirmation that safely cleans up unpublished
 *   uploads, deleting each hash once and never deleting media another entry
 *   (or an unconfirmed publication) still references.
 */
export default class PlacePhotoUpload extends Component {
  @service nostrAuth;
  @service nostrData;
  @service blossom;
  @service toast;
  @service photoExif;
  @service imageProcessor;

  @tracked entries = [];
  @tracked selectedId = null;
  @tracked isPublishing = false;
  @tracked isDragging = false;
  @tracked globalError = '';
  @tracked discardCount = 0;
  @tracked isDiscarding = false;
  _uncertainHashes = new Set();

  // Tracks the `@initialFile` we have already loaded, so passing the same file
  // again (e.g. a re-render) never restarts the upload.
  _lastInitialFile = null;

  _processingQueue = [];
  _uploadQueue = [];
  _processingCount = 0;
  _uploadingCount = 0;

  // Promise chain used to serialise all signer interactions. Media deletes are
  // signed too, so they share this lock and never run concurrently.
  _signerChain = Promise.resolve();

  // Every media hash that has already been handed to a delete, so cleanup
  // never removes the same blob twice.
  _cleanedHashes = new Set();

  _resolveDiscard = null;
  _discardPromise = null;
  _formElement = null;
  _fileInput = null;

  constructor() {
    super(...arguments);
    // Let the owner ask us whether it is safe to close: when unpublished
    // photos exist this resolves after the discard confirmation.
    this.args.registerCloseGuard?.(this.requestClose);
  }

  // The uploader is only created after a place is confirmed, so it is safe to
  // start with the pending photo. The work is deferred to the `actions` queue
  // because the modifier runs during render and adding mutates tracked state.
  initFromFile = modifier((element, [initialFile]) => {
    if (!initialFile || initialFile === this._lastInitialFile) return;
    this._lastInitialFile = initialFile;
    scheduleTask(this, 'actions', () => {
      if (this.isDestroying || this.isDestroyed) return;
      this.addFiles([initialFile]);
    });
  });

  captureForm = modifier((element) => {
    this._formElement = element;
  });

  captureFileInput = modifier((element) => {
    this._fileInput = element;
  });

  // Bring the discard prompt into view and focus it so it is usable on mobile
  // and reachable by assistive technology.
  focusDiscard = modifier((element, [open]) => {
    if (!open) return;
    element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    element.focus();
  });

  get place() {
    return this.args.place || {};
  }

  get title() {
    return this.place.title || 'this place';
  }

  get selectedEntry() {
    return (
      this.entries.find((entry) => entry.id === this.selectedId) ||
      this.entries[0] ||
      null
    );
  }

  get selectedPosition() {
    const index = this.entries.findIndex(
      (entry) => entry.id === this.selectedId
    );
    return index === -1 ? 1 : index + 1;
  }

  get positionLabel() {
    return `Photo ${this.selectedPosition} of ${this.entries.length}`;
  }

  get discardMessage() {
    const count = this.discardCount;
    const kept = this.publishedCount
      ? ' Published photos will remain available.'
      : '';
    return `Discard ${count} unpublished photo${count === 1 ? '' : 's'} and unsaved edits?${kept}`;
  }

  get isMulti() {
    return this.entries.length > 1;
  }

  get hasEntries() {
    return this.entries.length > 0;
  }

  get publishedCount() {
    return this.entries.filter((entry) => entry.published).length;
  }

  get unpublishedCount() {
    return this.entries.filter((entry) => !entry.published).length;
  }

  // Photos that still need a decision (not published, not already discarded).
  // Used to decide whether closing warrants a discard prompt.
  get dirtyCount() {
    return this.entries.filter((entry) => !entry.published && !entry.cancelled)
      .length;
  }

  // Whether there is another pending photo to move to, which is what makes
  // "Skip for now" meaningful.
  get hasPendingOthers() {
    return this.entries.some(
      (entry) => entry.id !== this.selectedId && entry.isPending
    );
  }

  get publishLabel() {
    return this.hasPendingOthers ? 'Publish & Continue' : 'Publish Photo';
  }

  // Background upload signatures must not interrupt typing in the editor.
  get isLocked() {
    return this.isPublishing || this.isDiscardPromptOpen || this.isDiscarding;
  }

  get canPublish() {
    return Boolean(this.selectedEntry?.isReadyToPublish && !this.isLocked);
  }

  get isDiscardPromptOpen() {
    return this.discardCount > 0;
  }

  get suggestedTags() {
    return getSuggestedPhotoTags(this.place);
  }

  // Today's date in the viewer's local calendar, as `YYYY-MM-DD`, used as the
  // native date input's `max`. Using the local date (not UTC) keeps "today"
  // selectable for viewers ahead of UTC.
  get todayDateString() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  // Human-readable capture date for the selected photo's collapsed summary.
  get selectedCapturedAtLabel() {
    const value = this.selectedEntry?.capturedAtDate;
    if (!value) return '';
    return new Date(`${value}T00:00:00Z`).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  errorLabel(entry) {
    return entry?.error ? categoryLabel(entry.error.category) : '';
  }

  // Retry is routed by the stage that actually failed, not by the error
  // category: a publish failure (including auth or a cancelled signature) must
  // always offer "Retry Publishing", never "Retry Upload".
  isPublishRetry(entry) {
    return entry?.status === ENTRY_STATUS.PUBLISH_ERROR;
  }

  retryLabel(entry) {
    if (!entry) return 'Retry Upload';
    if (entry.status === ENTRY_STATUS.PUBLISH_ERROR) return 'Retry Publishing';
    const missing = missingUploadParts(entry);
    if (missing.length === 1 && missing[0] === 'thumb') {
      return 'Retry Thumbnail Upload';
    }
    return 'Retry Upload';
  }

  // ---------------------------------------------------------------------------
  // Adding photos
  // ---------------------------------------------------------------------------

  @action
  handleFileSelect(event) {
    if (this.isLocked) return;
    const files = Array.from(event.target.files || []);
    event.target.value = ''; // Reset so the same file can be picked again
    this.addFiles(files);
  }

  @action
  handleDragOver(event) {
    if (!this._hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.isLocked) return;
    this.isDragging = true;
  }

  @action
  handleDragLeave(event) {
    if (!this._hasFiles(event)) return;
    event.preventDefault();
    this.isDragging = false;
  }

  @action
  handleDrop(event) {
    this.isDragging = false;
    if (!this._hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.isLocked) return;
    this.addFiles(Array.from(event.dataTransfer?.files || []));
  }

  _hasFiles(event) {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  }

  @action
  openPicker(event) {
    event?.preventDefault?.();
    if (this.isLocked) return;
    this._fileInput?.click();
  }

  addFiles(files) {
    const valid = (files || []).filter(
      (file) => file && file.type?.startsWith('image/')
    );
    const rejected = (files || []).length - valid.length;

    if (rejected > 0) {
      this.globalError = valid.length
        ? 'Some files were skipped because they are not images.'
        : 'Please select a valid image file.';
    } else {
      this.globalError = '';
    }

    if (valid.length === 0) return;

    const added = valid.map((file) => new PhotoUploadEntry(file));
    this.entries = [...this.entries, ...added];

    if (!this.selectedId) {
      this.selectedId = added[0].id;
    }

    for (const entry of added) {
      this._enqueueProcess(entry);
      this.detectMetadataTask.perform(entry);
    }
  }

  // Prefill the capture date and description from each photo's embedded
  // metadata. Only genuinely older capture dates qualify, and existing form
  // values are never overwritten. The prefilled values stay editable.
  detectMetadataTask = task(
    { maxConcurrency: 3, enqueue: true },
    async (entry) => {
      const { capturedAt, description } = await this.photoExif.readMetadata(
        entry.file
      );
      if (this.isDestroyed || !this.entries.includes(entry)) return;

      // The date is prefilled but the section stays collapsed: the summary
      // already shows the detected date, so expanding would only add noise.
      if (
        shouldApplyExifDate(
          capturedAt,
          this.todayDateString,
          entry.capturedAtDate
        )
      ) {
        entry.capturedAtDate = capturedAt;
      }

      if (shouldApplyExifDescription(description, entry.altText)) {
        entry.altText = description;
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Bounded processing / upload queues (selection first)
  // ---------------------------------------------------------------------------

  _takeNext(queue) {
    let index = queue.findIndex((entry) => entry.id === this.selectedId);
    if (index === -1) index = 0;
    return queue.splice(index, 1)[0];
  }

  _enqueueProcess(entry) {
    if (!entry || entry.cancelled || entry.processed) return;
    if (this._processingQueue.includes(entry)) return;
    this._processingQueue.push(entry);
    this._pumpProcessing();
  }

  _pumpProcessing() {
    while (
      this._processingCount < MAX_CONCURRENT_PROCESSING &&
      this._processingQueue.length > 0
    ) {
      const entry = this._takeNext(this._processingQueue);
      if (!entry) break;
      if (entry.cancelled || entry.processed) continue;

      this._processingCount++;
      this._processEntry(entry).finally(() => {
        this._processingCount--;
        this._pumpProcessing();
      });
    }
  }

  async _processEntry(entry) {
    if (entry.cancelled || entry.processed) return;

    entry.error = null;
    entry.status = ENTRY_STATUS.PROCESSING;
    entry.phase = 'processing';
    entry.statusText = 'Processing';

    try {
      const { mainBlob, mainDim, thumbBlob, blurhash } =
        await this.imageProcessor.processPhoto(entry.file, {
          maxDimension: MAX_IMAGE_DIMENSION,
          quality: IMAGE_QUALITY,
          thumbMaxDimension: MAX_THUMBNAIL_DIMENSION,
          thumbQuality: THUMBNAIL_QUALITY,
          computeBlurhash: true,
        });

      if (entry.cancelled || this.isDestroyed) return;

      entry.mainBlob = mainBlob;
      entry.thumbBlob = thumbBlob;
      entry.dim = mainDim;
      entry.blurhash = blurhash;
      entry.setPreviewBlob(thumbBlob);
      entry.processed = true;
      entry.status = ENTRY_STATUS.QUEUED;
      entry.phase = null;
      entry.statusText = '';

      this._enqueueUpload(entry);
    } catch (e) {
      if (entry.cancelled || this.isDestroyed) return;
      entry.error = categorizeProcessingError(e);
      entry.status = ENTRY_STATUS.UPLOAD_ERROR;
      entry.phase = null;
      entry.statusText = '';
    }
  }

  _enqueueUpload(entry) {
    if (!entry || entry.cancelled || entry.published) return;
    if (this._uploadQueue.includes(entry)) return;
    this._uploadQueue.push(entry);
    this._pumpUpload();
  }

  _pumpUpload() {
    while (
      this._uploadingCount < MAX_CONCURRENT_UPLOADING &&
      this._uploadQueue.length > 0
    ) {
      const entry = this._takeNext(this._uploadQueue);
      if (!entry) break;
      if (entry.cancelled || entry.published) continue;

      this._uploadingCount++;
      this._uploadEntry(entry).finally(() => {
        this._uploadingCount--;
        this._pumpUpload();
      });
    }
  }

  async _uploadEntry(entry) {
    if (entry.cancelled || this.isDestroyed) return;
    if (!entry.processed) {
      this._enqueueProcess(entry);
      return;
    }

    entry.error = null;
    entry.status = ENTRY_STATUS.UPLOADING;

    try {
      // The main image first, then the thumbnail. `sequential: true` also
      // serialises the per-server fallback uploads, so never more than one
      // signer prompt is in flight for this entry.
      if (!entry.mainReady) {
        const mainResult = await this._withSignerLock(() =>
          this.blossom.upload(entry.mainBlob, {
            sequential: true,
            onProgress: (status) =>
              this._setUploadProgress(entry, status, 'photo'),
          })
        );
        if (entry.cancelled) {
          await this._deleteHash(mainResult.hash, this._protectedFor(entry));
          return;
        }
        entry.uploaded = mainResult;
        entry.mainReady = true;
      }

      if (!entry.thumbReady) {
        const thumbResult = await this._withSignerLock(() =>
          this.blossom.upload(entry.thumbBlob, {
            sequential: true,
            onProgress: (status) =>
              this._setUploadProgress(entry, status, 'thumbnail'),
          })
        );
        if (entry.cancelled) {
          await this._deleteHash(thumbResult.hash, this._protectedFor(entry));
          return;
        }
        entry.thumbnailUploaded = thumbResult;
        entry.thumbReady = true;
      }

      entry.releaseBlobs();
      entry.status = ENTRY_STATUS.READY;
      entry.phase = null;
      entry.statusText = '';
    } catch (e) {
      if (entry.cancelled || this.isDestroyed) return;
      entry.error = categorizeUploadError(e, {
        part: entry.mainReady ? 'thumb' : 'main',
      });
      entry.status = ENTRY_STATUS.UPLOAD_ERROR;
      entry.phase = null;
      entry.statusText = '';
    }
  }

  _setUploadProgress(entry, status, kind) {
    if (entry.cancelled) return;
    entry.phase = status;
    if (status === 'signing') {
      entry.statusText = `Signing ${kind} upload`;
    } else if (status === 'uploading') {
      entry.statusText = `Uploading ${kind}`;
    }
  }

  // Serialises every signer interaction: uploads, publishes and media deletes
  // wait for each other, so the user is only ever asked to sign one thing at a
  // time.
  _withSignerLock(fn) {
    const run = this._signerChain.then(() => fn());
    this._signerChain = run.then(
      () => {},
      () => {}
    );
    return run;
  }

  // ---------------------------------------------------------------------------
  // Selection and removal
  // ---------------------------------------------------------------------------

  @action
  selectEntry(entry) {
    if (this.isLocked) return;
    if (entry && entry.id !== this.selectedId) {
      this.selectedId = entry.id;
    }
  }

  bringFormTopIntoView() {
    // The form element is stable across selection changes, so it can be
    // scrolled straight away without waiting for the next render.
    this._formElement?.scrollIntoView({ block: 'start' });
  }

  @action
  removeEntry(entry) {
    if (!entry || entry.published || this.isLocked) return;
    const index = this.entries.indexOf(entry);
    const wasInitial = entry.file === this.args.initialFile;

    entry.cancelled = true;
    this._removeFromQueues(entry);
    this._deleteEntryUploads(entry, this._protectedFor(entry));
    entry.releaseBlobs();
    entry.releaseObjectUrls();

    this.entries = this.entries.filter((item) => item !== entry);
    if (wasInitial) this.args.onFileRemoved?.();

    this._advanceAfterRemoval(index);
  }

  _removeFromQueues(entry) {
    this._processingQueue = this._processingQueue.filter(
      (item) => item !== entry
    );
    this._uploadQueue = this._uploadQueue.filter((item) => item !== entry);
  }

  // After a removal, only a pending photo can be selected. When none is left
  // but published photos remain, the dialog finishes.
  _advanceAfterRemoval(index) {
    const pending = this.entries.filter((entry) => entry.isPending);
    if (pending.length > 0) {
      if (pending.some((entry) => entry.id === this.selectedId)) return;
      const after = this.entries
        .slice(Math.min(index, this.entries.length))
        .find((entry) => entry.isPending);
      this.selectedId = (after || pending[pending.length - 1]).id;
      return;
    }

    if (this.publishedCount > 0) {
      this._finish();
    } else {
      this.selectedId = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Per-photo form
  // ---------------------------------------------------------------------------

  @action
  toggleTag(tag) {
    if (this.isLocked) return;
    const entry = this.selectedEntry;
    if (!entry) return;
    if (entry.selectedTags.includes(tag)) {
      entry.selectedTags = [];
      return;
    }
    entry.selectedTags = [tag];
  }

  @action
  updateAltText(event) {
    if (this.selectedEntry) this.selectedEntry.altText = event.target.value;
  }

  @action
  updateCapturedAt(event) {
    const entry = this.selectedEntry;
    if (!entry) return;
    entry.capturedAtDate = event.target.value;
    entry.validationError = '';
  }

  @action
  clearCapturedAt() {
    const entry = this.selectedEntry;
    if (!entry) return;
    entry.capturedAtDate = '';
    entry.validationError = '';
  }

  @action
  handleCapturedAtToggle(event) {
    if (this.selectedEntry) {
      this.selectedEntry.isCapturedAtOpen = event.target.open;
    }
  }

  // ---------------------------------------------------------------------------
  // Publishing (one kind 360 at a time)
  // ---------------------------------------------------------------------------

  @action
  async publish() {
    const entry = this.selectedEntry;
    if (!entry || this.isLocked) return;

    this.globalError = '';
    entry.validationError = '';

    if (!this.nostrAuth.isConnected) {
      this.globalError = 'You must connect Nostr first.';
      return;
    }

    if (!entry.isReadyToPublish) {
      this.globalError = entry.error
        ? 'Resolve this photo before publishing.'
        : 'Please wait for this photo to finish uploading.';
      return;
    }

    const { osmId } = this.place;
    if (!osmId) {
      this.globalError = 'This place does not have a valid OSM ID.';
      return;
    }

    // The validation error sticks to the photo it belongs to, so switching to
    // another photo never shows it there.
    const dateError = this._validateDate(entry.capturedAtDate);
    if (dateError) {
      entry.validationError = dateError;
      return;
    }

    this.isPublishing = true;
    this.args.onUploadStateChange?.(true);

    try {
      const tags = buildPlacePhotoTags(photoPayload(entry), this.place, {
        tags: entry.selectedTags,
        alt: entry.altText,
        capturedAt: dateStringToCapturedAt(entry.capturedAtDate),
      });
      const key = publishPayloadKey(tags);

      // Reuse a previously signed event when nothing that affects the payload
      // has changed. This is what makes a retry after an *unconfirmed* publish
      // safe: republishing the exact same event cannot create a duplicate.
      let event = entry.signedEvent;
      if (
        !event ||
        entry.signedKey !== key ||
        event.pubkey !== this.nostrAuth.pubkey
      ) {
        event = await this._withSignerLock(() =>
          withMarcoClientTag(
            EventFactory.fromKind(360)
              .content('')
              .modifyPublicTags(() => tags)
          )
            .as(this.nostrAuth.signer)
            .sign()
        );
        if (this.isDestroyed) return;
        entry.signedEvent = event;
        entry.signedKey = key;
      }

      entry.status = ENTRY_STATUS.PUBLISHING;
      const responses = await this.nostrData.publishEvent(event);

      if (!responses?.some((res) => res.ok)) {
        if (!responses?.length || responses.some((res) => res.error)) {
          this._protectUnconfirmed(entry);
        }
        entry.error = categorizePublishError(
          new Error(this.nostrData.publishFailureMessage(responses)),
          { responses }
        );
        entry.status = ENTRY_STATUS.PUBLISH_ERROR;
        return;
      }

      this._markPublished(entry, event);
      this.nostrData.store.add(event);
      this._afterPublishSuccess(entry);
    } catch (e) {
      if (this.isDestroyed || entry.cancelled) return;
      if (entry.published) {
        this._afterPublishSuccess(entry);
        return;
      }
      if (entry.status === ENTRY_STATUS.PUBLISHING)
        this._protectUnconfirmed(entry);
      entry.error = categorizePublishError(e);
      entry.status = ENTRY_STATUS.PUBLISH_ERROR;
    } finally {
      this.isPublishing = false;
      if (!this.isDestroyed) this.args.onUploadStateChange?.(false);
    }
  }

  _validateDate(value) {
    if (!value) return '';
    if (value > this.todayDateString) {
      return "Date taken can't be in the future.";
    }
    if (value < '1900-01-01') {
      return 'Date taken must be 1900 or later.';
    }
    return '';
  }

  _markPublished(entry, event) {
    entry.published = true;
    entry.eventId = event.id;
    entry.signedEvent = event;
    entry.error = null;
    entry.validationError = '';
    entry.status = ENTRY_STATUS.PUBLISHED;
    entry.statusText = '';
    entry.phase = null;
    entry.releaseBlobs();
  }

  // After a successful publish, move to the next pending photo (photos still
  // being worked on) before any that needs attention. Only when nothing is
  // left does the dialog finish.
  _afterPublishSuccess(entry) {
    const others = this.entries.filter(
      (item) => item !== entry && item.isPending
    );
    const next =
      others.find((item) => !item.error) || others.find((item) => item.error);

    if (next) {
      this.selectedId = next.id;
      this.bringFormTopIntoView();
      return;
    }

    this._finish();
  }

  @action
  retryUpload(entry) {
    if (!entry || entry.published || entry.cancelled || this.isLocked) return;
    entry.error = null;
    entry.status = ENTRY_STATUS.QUEUED;

    const canReuse = entry.processed && entry.mainBlob && entry.thumbBlob;
    if (canReuse) {
      this._enqueueUpload(entry);
    } else {
      this._enqueueProcess(entry);
    }
  }

  @action
  retryPublish(entry) {
    if (!entry || this.isLocked) return;
    this.selectedId = entry.id;
    entry.error = null;
    entry.status = ENTRY_STATUS.READY;
    this.publish();
  }

  // "Skip for now" only navigates to another pending photo. The photo left
  // behind keeps its full state and error, so the success-first advance can
  // return to it later; nothing is cancelled or deleted.
  @action
  skip() {
    const entry = this.selectedEntry;
    if (!entry || this.isLocked) return;
    const candidates = this.entries.filter(
      (item) => item !== entry && item.isPending
    );
    const next = candidates.find((item) => !item.error) || candidates[0];
    if (!next) return;
    this.selectedId = next.id;
    this.bringFormTopIntoView();
  }

  // ---------------------------------------------------------------------------
  // Cleanup / discard
  // ---------------------------------------------------------------------------

  // The hashes that must survive if `entry` is discarded: everything
  // referenced by another entry, plus anything this entry already signed for.
  _protectedFor(entry) {
    return collectProtectedHashes(this.entries, new Set([entry]));
  }

  // A timed-out relay may have stored the event even when a later retry
  // receives an explicit rejection. Protect its media across removals.
  _protectUnconfirmed(entry) {
    for (const hash of entryHashes(entry)) this._uncertainHashes.add(hash);
  }

  async _deleteHash(hash, protectedHashes) {
    if (!hash) return;
    if (protectedHashes?.has(hash) || this._uncertainHashes.has(hash)) return;
    if (this._cleanedHashes.has(hash)) return;
    this._cleanedHashes.add(hash);

    try {
      // Deleting signs an auth event, so it shares the signer lock with
      // uploads and publishes and never runs concurrently.
      await this._withSignerLock(() => this.blossom.delete(hash));
    } catch (e) {
      this.toast.show(
        `Failed to delete an unpublished photo from the server: ${errorMessage(e)}`,
        5000
      );
    }
  }

  async _deleteEntryUploads(entry, protectedHashes) {
    for (const hash of entryHashes(entry)) {
      await this._deleteHash(hash, protectedHashes);
    }
  }

  // Marks every unpublished photo as cancelled (so in-flight tasks do not
  // resurrect state) and deletes their uploaded media exactly once, skipping
  // anything another entry or an unconfirmed publication still references.
  async cleanupUnpublished() {
    const discarded = this.entries.filter(
      (entry) => !entry.published && !entry.cancelled
    );
    for (const entry of discarded) {
      entry.cancelled = true;
      this._removeFromQueues(entry);
    }

    const toDiscard = new Set(this.entries.filter((entry) => !entry.published));
    const protectedHashes = collectProtectedHashes(this.entries, toDiscard);
    let removedInitial = false;
    for (const entry of this.entries) {
      if (entry.published) continue;
      if (entry.file === this.args.initialFile) removedInitial = true;
      await this._deleteEntryUploads(entry, protectedHashes);
      entry.releaseBlobs();
      entry.releaseObjectUrls();
    }

    if (removedInitial) this.args.onFileRemoved?.();
  }

  // The close guard registered with the owner. Resolves `true` once it is safe
  // to close (nothing unpublished, or the user confirmed discarding).
  requestClose = async () => {
    if (this.isLocked) return false;
    if (this.dirtyCount === 0) return true;

    this._discardPromise = new Promise((resolve) => {
      this._resolveDiscard = resolve;
    });
    this.discardCount = this.unpublishedCount;

    const allowed = await this._discardPromise;
    this._discardPromise = null;
    this._resolveDiscard = null;
    this.discardCount = 0;

    if (this.isDestroying || this.isDestroyed) return false;
    if (!allowed) return false;

    this.isDiscarding = true;
    await this.cleanupUnpublished();
    return true;
  };

  @action
  confirmDiscard() {
    this._resolveDiscard?.(true);
  }

  @action
  cancelDiscard() {
    this._resolveDiscard?.(false);
  }

  async _finish() {
    const published = this.entries.filter((entry) => entry.published);

    await this.cleanupUnpublished();
    if (this.isDestroying || this.isDestroyed) return;

    if (published.length > 0) {
      this.toast.show(
        published.length === 1
          ? 'Photo published successfully'
          : `${published.length} photos published`
      );
    }

    const finalEventId = published.length
      ? published[published.length - 1].eventId
      : undefined;
    this.args.onClose?.(finalEventId);
  }

  willDestroy() {
    super.willDestroy(...arguments);
    this.args.registerCloseGuard?.(null);
    this._resolveDiscard?.(false);

    // Discard anything not published, using the same once-per-hash protection
    // as the interactive cleanup.
    const toDiscard = new Set(this.entries.filter((entry) => !entry.published));
    const protectedHashes = collectProtectedHashes(this.entries, toDiscard);
    for (const entry of this.entries) {
      if (!entry.published) {
        entry.cancelled = true;
        this._deleteEntryUploads(entry, protectedHashes);
      }
      entry.releaseObjectUrls();
      entry.releaseBlobs();
    }
  }

  <template>
    {{! template-lint-disable no-nested-interactive }}
    <div
      class="place-photo-upload {{if this.isDragging 'is-dragging'}}"
      {{this.captureForm}}
      {{this.initFromFile @initialFile}}
      {{on "dragover" this.handleDragOver}}
      {{on "dragleave" this.handleDragLeave}}
      {{on "drop" this.handleDrop}}
    >
      <h2>{{if this.isMulti "Add Photos" "Add Photo"}} for {{this.title}}</h2>

      {{#if this.globalError}}
        <div class="alert alert-error" role="alert">{{this.globalError}}</div>
      {{/if}}

      {{#if this.hasEntries}}
        {{#if this.isMulti}}
          <PhotoUploadFilmstrip
            @entries={{this.entries}}
            @selectedId={{this.selectedId}}
            @locked={{this.isLocked}}
            @onSelect={{this.selectEntry}}
            @onAddMore={{this.openPicker}}
          />
        {{/if}}

        <div class="photo-upload-preview">
          <PlacePhotoUploadItem
            @entry={{this.selectedEntry}}
            @positionLabel={{if this.isMulti this.positionLabel}}
            @locked={{this.isLocked}}
            @onRemove={{this.removeEntry}}
          />
        </div>

        {{#if this.selectedEntry}}
          <div class="photo-upload-form">
            {{#if this.suggestedTags.length}}
              <div class="photo-tag-suggestions">
                <p class="photo-tag-suggestions-title">
                  Choose a tag/category (optional):
                </p>
                <div class="photo-tag-suggestions-list">
                  {{#each this.suggestedTags as |tag|}}
                    <button
                      type="button"
                      class="photo-tag-chip
                        {{if
                          (includes this.selectedEntry.selectedTags tag)
                          'is-selected'
                        }}"
                      disabled={{this.isLocked}}
                      {{on "click" (fn this.toggleTag tag)}}
                    >
                      {{capitalize tag}}
                    </button>
                  {{/each}}
                </div>
              </div>
            {{/if}}

            <div class="form-group">
              <label for="photo-alt-input">Description (optional):</label>
              <input
                id="photo-alt-input"
                type="text"
                class="form-control"
                placeholder="Describe this photo"
                value={{this.selectedEntry.altText}}
                disabled={{this.isLocked}}
                {{on "input" this.updateAltText}}
              />
            </div>

            <details
              class="photo-captured-at"
              open={{this.selectedEntry.isCapturedAtOpen}}
              {{on "toggle" this.handleCapturedAtToggle}}
            >
              <summary>
                {{#if this.selectedEntry.capturedAtDate}}
                  Date taken:
                  {{this.selectedCapturedAtLabel}}
                {{else}}
                  Date taken (optional)
                {{/if}}
              </summary>
              <div class="photo-captured-at-content">
                <label for="photo-captured-at-input" class="visually-hidden">
                  When was this photo taken?
                </label>
                <input
                  id="photo-captured-at-input"
                  type="date"
                  class="form-control"
                  min="1900-01-01"
                  max={{this.todayDateString}}
                  value={{this.selectedEntry.capturedAtDate}}
                  disabled={{this.isLocked}}
                  {{on "input" this.updateCapturedAt}}
                />
                <p class="photo-captured-at-hint">
                  This date will be publicly visible.
                  {{#if this.selectedEntry.capturedAtDate}}
                    <button
                      type="button"
                      class="text-danger photo-captured-at-clear"
                      disabled={{this.isLocked}}
                      {{on "click" this.clearCapturedAt}}
                    >
                      Clear
                    </button>
                  {{/if}}
                </p>
              </div>
            </details>

            {{#if this.selectedEntry.validationError}}
              <p class="photo-upload-validation-error" role="alert">
                {{this.selectedEntry.validationError}}
              </p>
            {{/if}}
          </div>
        {{/if}}

        {{#if this.selectedEntry.error}}
          <div class="photo-upload-error" role="alert">
            <p class="photo-upload-error-title">
              <Icon @name="alert-triangle" @size={{16}} />
              {{this.errorLabel this.selectedEntry}}
            </p>
            <p class="photo-upload-error-message">
              {{this.selectedEntry.error.message}}
            </p>
            <details class="photo-upload-error-details">
              <summary>Technical details</summary>
              <pre>{{this.selectedEntry.error.details}}</pre>
            </details>
            <div class="photo-upload-error-actions">
              {{#if (this.isPublishRetry this.selectedEntry)}}
                <button
                  type="button"
                  class="btn btn-primary"
                  disabled={{this.isLocked}}
                  {{on "click" (fn this.retryPublish this.selectedEntry)}}
                >
                  {{this.retryLabel this.selectedEntry}}
                </button>
              {{else}}
                <button
                  type="button"
                  class="btn"
                  disabled={{this.isLocked}}
                  {{on "click" (fn this.retryUpload this.selectedEntry)}}
                >
                  {{this.retryLabel this.selectedEntry}}
                </button>
              {{/if}}
              {{#if this.hasPendingOthers}}
                <button
                  type="button"
                  class="btn btn-outline photo-upload-skip"
                  disabled={{this.isLocked}}
                  {{on "click" this.skip}}
                >
                  Skip for now
                </button>
              {{/if}}
            </div>
          </div>
        {{else}}
          <div class="photo-upload-actions">
            <button
              type="button"
              class="btn btn-primary btn-publish"
              disabled={{not this.canPublish}}
              {{on "click" this.publish}}
            >
              {{#if this.isPublishing}}
                Publishing...
              {{else}}
                {{this.publishLabel}}
              {{/if}}
            </button>

            {{#if this.selectedEntry.statusText}}
              <p class="photo-upload-status">
                {{this.selectedEntry.statusText}}
              </p>
            {{/if}}
          </div>
        {{/if}}

        {{#unless this.isMulti}}
          <button
            type="button"
            class="btn-link photo-upload-add-more"
            disabled={{this.isLocked}}
            {{on "click" this.openPicker}}
          >
            Add more photos
          </button>
        {{/unless}}
      {{else}}
        <div class="dropzone {{if this.isDragging 'is-dragging'}}">
          <label for="photo-upload-input" class="dropzone-label">
            <Icon @name="upload-cloud" @size={{48}} @color="#ccc" />
            <p>Drag and drop photos here, or click to browse</p>
          </label>
        </div>
      {{/if}}

      <input
        id="photo-upload-input"
        type="file"
        accept="image/*"
        multiple
        class="file-input-hidden"
        disabled={{this.isLocked}}
        {{this.captureFileInput}}
        {{on "change" this.handleFileSelect}}
      />

      {{#if this.isDiscardPromptOpen}}
        <div
          class="photo-upload-discard"
          role="alertdialog"
          aria-label="Discard unpublished photos"
          tabindex="-1"
          {{this.focusDiscard this.isDiscardPromptOpen}}
        >
          <p>{{this.discardMessage}}</p>
          <div class="photo-upload-discard-actions">
            <button
              type="button"
              class="btn btn-outline"
              {{on "click" this.cancelDiscard}}
            >
              Keep editing
            </button>
            <button
              type="button"
              class="btn btn-danger"
              {{on "click" this.confirmDiscard}}
            >
              Discard
            </button>
          </div>
        </div>
      {{/if}}
    </div>
  </template>
}
