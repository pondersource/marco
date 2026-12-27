import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { modifier } from 'ember-modifier';
import { on } from '@ember/modifier';
import Icon from '#components/icon';

/**
 * "Add photo" entry point for the photo-first contribution flow. Opens the
 * native file picker and hands the choice to the shared photo-contribution
 * service, which extracts the location locally and starts the search.
 */
export default class AddPhotoButton extends Component {
  @service('photo-contribution') photoContribution;

  fileInput = null;

  captureInput = modifier((element) => {
    this.fileInput = element;
  });

  @action
  openPicker() {
    this.fileInput?.click();
  }

  @action
  async handleSelect(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    // Validates the file, extracts its GPS location and moves to / refreshes
    // the search route. The service owns the toasts and stale-read guards.
    await this.photoContribution.choose(file);
  }

  <template>
    <div class="add-photo-action">
      <button
        type="button"
        class="add-photo-btn btn-press"
        aria-label="Add photo"
        title="Add photo"
        disabled={{this.photoContribution.isReadingLocation}}
        {{on "click" this.openPicker}}
      >
        <Icon @name="feather-camera" @size={{20}} @color="white" />
      </button>
      <input
        type="file"
        accept="image/*"
        class="visually-hidden"
        aria-label="Choose a photo"
        {{this.captureInput}}
        {{on "change" this.handleSelect}}
      />
    </div>
  </template>
}
