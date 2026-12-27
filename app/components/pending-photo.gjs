import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
import Icon from '#components/icon';

/**
 * Preview of the pending photo in the photo-first flow.
 *
 * It is shown in two places:
 * - Above the search results, while the user is still looking for a place.
 * - On a place page, in place of the "Add a photo" link, once they have found
 *   one. Passing `@onConfirm` switches it to that variant, which offers the
 *   primary "Add photo here" action.
 *
 * It is deliberately separate from `place-photo-upload-item`: this component
 * only shows a local preview and must never start an upload on its own.
 */
export default class PendingPhoto extends Component {
  @service('photo-contribution') photoContribution;

  // The place-page variant confirms the pending photo for the place being
  // viewed; the search variant only explains what to do next.
  get isPlacePage() {
    return Boolean(this.args.onConfirm);
  }

  get confirmLabel() {
    return this.args.confirmLabel || 'Add photo here';
  }

  @action
  cancel() {
    this.photoContribution.cancel();
  }

  <template>
    <div
      class="pending-photo {{if this.isPlacePage 'pending-photo-place'}}"
      role="status"
    >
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

      {{#unless this.isPlacePage}}
        <div class="pending-photo-body">
          {{#if this.photoContribution.isReadingLocation}}
            <p class="pending-photo-title">
              <Icon @name="loading-ring" @size={{14}} class="spin-animation" />
              Reading photo location…
            </p>
          {{else if this.photoContribution.hasLocation}}
            <p class="pending-photo-title">Choose a place</p>
            <p class="pending-photo-hint">
              Open a nearby place to add your photo.
            </p>
          {{else}}
            <p class="pending-photo-title">No location found</p>
            <p class="pending-photo-hint">
              This photo has no GPS coordinates. Find the place manually, or
              cancel and choose another photo.
            </p>
          {{/if}}
        </div>
      {{/unless}}

      <div class="pending-photo-actions">
        {{#if @onConfirm}}
          <button
            type="button"
            class="btn btn-primary pending-photo-confirm"
            {{on "click" @onConfirm}}
          >
            {{this.confirmLabel}}
          </button>
        {{/if}}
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
