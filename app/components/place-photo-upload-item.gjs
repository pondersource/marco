import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
import Icon from '#components/icon';
import Blurhash from './blurhash';

/**
 * The large preview of the selected photo.
 *
 * Presentational only: the upload dialog owns processing/uploading/publishing,
 * and this component renders the current entry's preview with its progress
 * overlay, warning marker and remove button.
 */
export default class PlacePhotoUploadItem extends Component {
  @service toast;

  get entry() {
    return this.args.entry;
  }

  get locked() {
    return Boolean(this.args.locked);
  }

  @action
  showErrorToast() {
    if (this.entry?.error) {
      this.toast.show(this.entry.error.message);
    }
  }

  @action
  remove() {
    if (this.locked) return;
    this.args.onRemove?.(this.entry);
  }

  <template>
    <div
      class="photo-upload-item
        {{if this.entry.isBusy 'is-uploading'}}
        {{if this.entry.error 'has-error'}}
        {{if this.entry.published 'is-published'}}"
    >
      {{#if this.entry.blurhash}}
        <Blurhash
          @hash={{this.entry.blurhash}}
          class="place-header-photo-blur"
        />
      {{/if}}
      {{#if this.entry.previewUrl}}
        <img src={{this.entry.previewUrl}} alt="" decoding="async" />
      {{/if}}

      {{#if this.entry.isBusy}}
        <div class="overlay">
          <Icon
            @name="loading-ring"
            @size={{24}}
            @color="white"
            class="spin-animation"
          />
          {{#if this.entry.statusText}}
            <span class="upload-status-text">{{this.entry.statusText}}</span>
          {{/if}}
        </div>
      {{/if}}

      {{#if this.entry.error}}
        <button
          type="button"
          class="overlay error-overlay"
          title={{this.entry.error.message}}
          aria-label={{this.entry.error.message}}
          {{on "click" this.showErrorToast}}
        >
          <Icon @name="alert-circle" @size={{24}} @color="white" />
        </button>
      {{/if}}

      {{#if @positionLabel}}
        <span class="photo-upload-position">{{@positionLabel}}</span>
      {{/if}}

      <button
        type="button"
        class="btn-remove-photo"
        aria-label="Remove photo"
        title="Remove photo"
        disabled={{this.locked}}
        {{on "click" this.remove}}
      >
        <Icon @name="x" @size={{16}} @color="white" />
      </button>
    </div>
  </template>
}
