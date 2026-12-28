import Component from '@glimmer/component';
import { on } from '@ember/modifier';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

export default class PlaceEditForm extends Component {
  // What the user typed. A field that wasn't touched follows the saved place,
  // so saving never puts back an older value.
  @tracked typedTitle = null;
  @tracked typedDescription = null;
  originalPlace = this.args.place;

  // A place that was removed on another device lost its title and notes.
  get place() {
    return this.args.place?.createdAt ? this.args.place : this.originalPlace;
  }

  get title() {
    return this.typedTitle ?? this.place?.title ?? '';
  }

  get description() {
    return this.typedDescription ?? this.place?.description ?? '';
  }

  get shouldAutofocus() {
    if (typeof window !== 'undefined') {
      return window.innerWidth > 768;
    }
    return false;
  }

  @action
  handleSubmit(event) {
    event.preventDefault();
    if (this.args.onSave) {
      this.args.onSave({
        title: this.title,
        description: this.description,
      });
    }
  }

  @action
  updateTitle(e) {
    this.typedTitle = e.target.value;
  }

  @action
  updateDescription(e) {
    this.typedDescription = e.target.value;
  }

  <template>
    <form class="edit-form" {{on "submit" this.handleSubmit}}>
      <div class="form-group">
        <label for="edit-title">Title</label>
        {{! template-lint-disable no-autofocus-attribute }}
        <input
          id="edit-title"
          type="text"
          value={{this.title}}
          {{on "input" this.updateTitle}}
          class="form-control"
          placeholder="Name of the place"
          autofocus={{this.shouldAutofocus}}
        />
      </div>
      <div class="form-group">
        <label for="edit-desc">Notes</label>
        <textarea
          id="edit-desc"
          value={{this.description}}
          {{on "input" this.updateDescription}}
          class="form-control"
          rows="3"
          placeholder="Personal notes for this place"
        ></textarea>
      </div>
      <div class="edit-actions">
        <button type="submit" class="btn btn-blue">Save</button>
        <button
          type="button"
          class="btn btn-outline"
          {{on "click" @onCancel}}
        >Cancel</button>
      </div>
    </form>
  </template>
}
