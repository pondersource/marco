import Component from '@glimmer/component';
import { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { modifier } from 'ember-modifier';
import { on } from '@ember/modifier';
import { or } from 'ember-truth-helpers';
import Icon from '#components/icon';

/**
 * Compact indicator for the photo-first flow, shown above the search results
 * while a photo is pending so the user always knows a photo is waiting for a
 * place.
 *
 * It is deliberately separate from `place-photo-upload-item`: this component
 * only shows a local preview and must never start an upload while the user is
 * still looking for a place.
 */
export default class PendingPhoto extends Component {
  @service('photo-contribution') photoContribution;

  @tracked isReplacing = false;
  fileInput = null;

  captureInput = modifier((element) => {
    this.fileInput = element;
  });

  @action
  openPicker() {
    this.fileInput?.click();
  }

  @action
  async handleReplace(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    this.isReplacing = true;
    try {
      // Shared with the header button: validates, extracts the location and
      // re-runs the search (even on the same route/params).
      await this.photoContribution.choose(file);
    } finally {
      this.isReplacing = false;
    }
  }

  @action
  cancel() {
    this.photoContribution.cancel();
  }

  <template>
    <div class="pending-photo" role="status">
      <div class="pending-photo-preview">
        {{#if this.photoContribution.previewUrl}}
          <img
            src={{this.photoContribution.previewUrl}}
            alt=""
            decoding="async"
          />
        {{else}}
          <div class="pending-photo-placeholder">
            <Icon @name="feather-camera" @size={{24}} @color="#898989" />
          </div>
        {{/if}}
      </div>

      <div class="pending-photo-body">
        {{#if this.photoContribution.isReadingLocation}}
          <p class="pending-photo-title">
            <Icon @name="loading-ring" @size={{14}} class="spin-animation" />
            Reading photo location…
          </p>
        {{else if this.photoContribution.hasLocation}}
          <p class="pending-photo-title">Choose a place</p>
          <p class="pending-photo-hint">
            Open a nearby place and choose “Use this place”.
          </p>
        {{else}}
          <p class="pending-photo-title">No location found</p>
          <p class="pending-photo-hint">
            This photo has no GPS coordinates. Find the place manually, or
            choose another photo.
          </p>
        {{/if}}
      </div>

      <div class="pending-photo-actions">
        <button
          type="button"
          class="btn-link pending-photo-replace"
          disabled={{or
            this.isReplacing
            this.photoContribution.isReadingLocation
          }}
          {{on "click" this.openPicker}}
        >
          {{#if this.isReplacing}}Replacing…{{else}}Replace photo{{/if}}
        </button>
        <button
          type="button"
          class="btn-link text-danger pending-photo-cancel"
          {{on "click" this.cancel}}
        >
          Cancel
        </button>
      </div>

      <input
        type="file"
        accept="image/*"
        class="visually-hidden"
        aria-label="Choose a replacement photo"
        {{this.captureInput}}
        {{on "change" this.handleReplace}}
      />
    </div>
  </template>
}
