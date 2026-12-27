import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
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
            cancel and choose another photo.
          </p>
        {{/if}}
      </div>

      <div class="pending-photo-actions">
        <button
          type="button"
          class="btn-link text-danger pending-photo-cancel"
          {{on "click" this.cancel}}
        >
          Cancel
        </button>
      </div>
    </div>
  </template>
}
