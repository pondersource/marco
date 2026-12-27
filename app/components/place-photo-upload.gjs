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
import capitalize from '../helpers/capitalize';
import includes from '../helpers/includes';
import { fn } from '@ember/helper';
import { or, not } from 'ember-truth-helpers';

export default class PlacePhotoUpload extends Component {
  @service nostrAuth;
  @service nostrData;
  @service blossom;
  @service toast;
  @service photoExif;

  @tracked file = null;
  @tracked uploadedPhoto = null;
  @tracked error = '';
  @tracked isPublishing = false;
  @tracked isDragging = false;
  @tracked selectedTags = [];
  @tracked altText = '';
  @tracked capturedAtDate = '';
  @tracked isCapturedAtOpen = false;

  // Tracks the `@initialFile` we have already loaded, so passing the same file
  // again (e.g. a re-render) never restarts the upload.
  lastInitialFile = null;

  // The uploader is only created after a place is confirmed, so it is safe to
  // start with the pending photo. The work is deferred to the `actions` queue
  // because the modifier runs during render and `addFile` mutates tracked state.
  initFromFile = modifier((element, [initialFile]) => {
    if (!initialFile || initialFile === this.lastInitialFile) return;
    this.lastInitialFile = initialFile;
    scheduleTask(this, 'actions', () => {
      if (this.isDestroying || this.isDestroyed) return;
      this.addFile(initialFile);
    });
  });

  get place() {
    return this.args.place || {};
  }

  get title() {
    return this.place.title || 'this place';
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

  // Human-readable capture date for the collapsed summary.
  get capturedAtLabel() {
    if (!this.capturedAtDate) return '';
    return new Date(`${this.capturedAtDate}T00:00:00Z`).toLocaleDateString(
      undefined,
      { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    );
  }

  get allUploaded() {
    return (
      this.file && this.uploadedPhoto && this.file === this.uploadedPhoto.file
    );
  }

  get suggestedTags() {
    return getSuggestedPhotoTags(this.place);
  }

  @action
  handleFileSelect(event) {
    this.addFile(event.target.files[0]);
    event.target.value = ''; // Reset input
  }

  @action
  handleDragOver(event) {
    event.preventDefault();
    this.isDragging = true;
  }

  @action
  handleDragLeave(event) {
    event.preventDefault();
    this.isDragging = false;
  }

  @action
  handleDrop(event) {
    event.preventDefault();
    this.isDragging = false;
    if (event.dataTransfer.files.length > 0) {
      this.addFile(event.dataTransfer.files[0]);
    }
  }

  addFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      this.error = 'Please select a valid image file.';
      return;
    }
    this.error = '';
    // If a photo was already uploaded but not published, delete it from the server
    if (this.uploadedPhoto) {
      this.deletePhotoTask.perform(this.uploadedPhoto);
    }
    this.file = file;
    this.uploadedPhoto = null;
    this.altText = '';
    this.capturedAtDate = '';
    this.detectMetadataTask.perform(file);
    if (this.args.onUploadStateChange) {
      this.args.onUploadStateChange(true);
    }
  }

  @action
  handleUploadSuccess(photoData) {
    this.uploadedPhoto = photoData;
  }

  @action
  removeFile() {
    if (this.uploadedPhoto) {
      this.deletePhotoTask.perform(this.uploadedPhoto);
    }
    this.file = null;
    this.uploadedPhoto = null;
    this.selectedTags = [];
    this.altText = '';
    this.capturedAtDate = '';
    // Let the owner drop any pending/initial file so it cannot be resurrected
    // when the modal is reopened.
    if (this.args.onFileRemoved) {
      this.args.onFileRemoved();
    }
    if (this.args.onUploadStateChange) {
      this.args.onUploadStateChange(false);
    }
  }

  @action
  toggleTag(tag) {
    if (this.selectedTags.includes(tag)) {
      this.selectedTags = [];
      return;
    }

    this.selectedTags = [tag];
  }

  @action
  updateAltText(event) {
    this.altText = event.target.value;
  }

  @action
  updateCapturedAt(event) {
    this.capturedAtDate = event.target.value;
  }

  @action
  clearCapturedAt() {
    this.capturedAtDate = '';
  }

  @action
  handleCapturedAtToggle(event) {
    this.isCapturedAtOpen = event.target.open;
  }

  // Prefill the capture date and description from the photo's embedded
  // metadata. Only genuinely older capture dates qualify (see
  // `shouldApplyExifDate`), and existing form values are never overwritten.
  // The prefilled values stay visible and editable in the form, so the user
  // can change or clear them before publishing.
  detectMetadataTask = task({ restartable: true }, async (file) => {
    const { capturedAt, description } = await this.photoExif.readMetadata(file);
    if (this.file !== file) return;

    if (
      shouldApplyExifDate(capturedAt, this.todayDateString, this.capturedAtDate)
    ) {
      this.capturedAtDate = capturedAt;
      this.isCapturedAtOpen = true;
    }

    if (shouldApplyExifDescription(description, this.altText)) {
      this.altText = description;
    }
  });

  deletePhotoTask = task(async (photoData) => {
    try {
      if (photoData.hash) {
        await this.blossom.delete(photoData.hash);
      }
      if (photoData.thumbHash) {
        await this.blossom.delete(photoData.thumbHash);
      }
    } catch (e) {
      this.toast.show(`Failed to delete photo from server: ${e.message}`, 5000);
    }
  });

  @action
  async publish() {
    if (!this.nostrAuth.isConnected) {
      this.error = 'You must connect Nostr first.';
      return;
    }

    if (!this.allUploaded) {
      this.error = 'Please wait for all photos to finish uploading.';
      return;
    }

    const { osmId } = this.place;

    if (!osmId) {
      this.error = 'This place does not have a valid OSM ID.';
      return;
    }

    // The date input's `min`/`max` cover this in the browser, but validate
    // again so an out-of-range date can never be published.
    if (this.capturedAtDate) {
      if (this.capturedAtDate > this.todayDateString) {
        this.error = "Date taken can't be in the future.";
        return;
      }
      if (this.capturedAtDate < '1900-01-01') {
        this.error = 'Date taken must be 1900 or later.';
        return;
      }
    }

    this.error = '';
    this.isPublishing = true;

    try {
      const tags = buildPlacePhotoTags(this.uploadedPhoto, this.place, {
        tags: this.selectedTags,
        alt: this.altText,
        capturedAt: dateStringToCapturedAt(this.capturedAtDate),
      });

      // NIP-XX draft Place Photo event
      const event = await withMarcoClientTag(
        EventFactory.fromKind(360)
          .content('')
          .modifyPublicTags(() => tags)
      )
        .as(this.nostrAuth.signer)
        .sign();
      const responses = await this.nostrData.publishEvent(event);
      if (!responses?.some((res) => res.ok)) {
        throw new Error(this.nostrData.publishFailureMessage(responses));
      }
      this.nostrData.store.add(event);

      this.toast.show('Photo published successfully');

      // Clear out the file so user can upload more or be done
      this.file = null;
      this.uploadedPhoto = null;
      this.altText = '';
      this.capturedAtDate = '';

      if (this.args.onUploadStateChange) {
        this.args.onUploadStateChange(false);
      }

      if (this.args.onClose) {
        this.args.onClose(event.id);
      }
    } catch (e) {
      this.error = 'Failed to publish: ' + e.message;
    } finally {
      this.isPublishing = false;
    }
  }

  <template>
    {{! template-lint-disable no-nested-interactive }}
    <div class="place-photo-upload" {{this.initFromFile @initialFile}}>
      <h2>Add Photo for {{this.title}}</h2>

      {{#if this.error}}
        <div class="alert alert-error">
          {{this.error}}
        </div>
      {{/if}}

      {{#if this.file}}
        <PlacePhotoUploadItem
          @file={{this.file}}
          @onSuccess={{this.handleUploadSuccess}}
          @onRemove={{this.removeFile}}
        />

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
                    {{if (includes this.selectedTags tag) 'is-selected'}}"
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
            value={{this.altText}}
            disabled={{this.isPublishing}}
            {{on "input" this.updateAltText}}
          />
        </div>

        <details
          class="photo-captured-at"
          open={{this.isCapturedAtOpen}}
          {{on "toggle" this.handleCapturedAtToggle}}
        >
          <summary>
            {{#if this.capturedAtDate}}
              Date taken:
              {{this.capturedAtLabel}}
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
              value={{this.capturedAtDate}}
              disabled={{this.isPublishing}}
              {{on "input" this.updateCapturedAt}}
            />
            <p class="photo-captured-at-hint">
              This date will be publicly visible.
              {{#if this.capturedAtDate}}
                <button
                  type="button"
                  class="text-danger photo-captured-at-clear"
                  {{on "click" this.clearCapturedAt}}
                >
                  Clear
                </button>
              {{/if}}
            </p>
          </div>
        </details>

        <button
          type="button"
          class="btn btn-primary btn-publish"
          disabled={{or (not this.allUploaded) this.isPublishing}}
          {{on "click" this.publish}}
        >
          {{#if this.isPublishing}}
            Publishing...
          {{else}}
            Publish Photo
          {{/if}}
        </button>
      {{else}}
        <div
          class="dropzone {{if this.isDragging 'is-dragging'}}"
          {{on "dragover" this.handleDragOver}}
          {{on "dragleave" this.handleDragLeave}}
          {{on "drop" this.handleDrop}}
        >
          <label for="photo-upload-input" class="dropzone-label">
            <Icon @name="upload-cloud" @size={{48}} @color="#ccc" />
            <p>Drag and drop a photo here, or click to browse</p>
          </label>
          <input
            id="photo-upload-input"
            type="file"
            accept="image/*"
            class="file-input-hidden"
            disabled={{this.isPublishing}}
            {{on "change" this.handleFileSelect}}
          />
        </div>
      {{/if}}
    </div>
  </template>
}
