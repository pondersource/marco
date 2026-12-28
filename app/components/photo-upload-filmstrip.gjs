import Component from '@glimmer/component';
import { action } from '@ember/object';
import { modifier } from 'ember-modifier';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import { eq, or } from 'ember-truth-helpers';
import { ENTRY_STATUS } from '../utils/photo-upload-entry';
import Icon from '#components/icon';

/**
 * The horizontal thumbnail filmstrip shown when more than one photo is queued.
 *
 * It is presentational: it renders each entry's state (spinner, warning,
 * published checkmark, dimmed/disabled) and reports selection changes. All
 * work (processing, uploading, publishing) happens in the dialog.
 *
 * Only photos whose *processed* thumbnail exists render an image; a raw,
 * full-size file is never decoded here, so adding a large batch cannot pin
 * several full-resolution bitmaps in memory at once. A placeholder is shown
 * until each photo has been processed.
 *
 * Keyboard support: the strip is a single tab stop with a roving tabindex; the
 * arrow keys, Home and End move the selection and the focus. Each thumbnail has
 * an accessible label naming its position and state.
 */
export default class PhotoUploadFilmstrip extends Component {
  elements = new Map();

  // Captures the button element for an entry so focus can be moved to it after
  // a keyboard selection.
  captureElement = modifier((element, [id]) => {
    this.elements.set(id, element);
    return () => this.elements.delete(id);
  });

  // Bring the selected thumbnail into view whenever the selection changes.
  scrollSelectedIntoView = modifier((element, [isSelected]) => {
    if (isSelected) {
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });

  get entries() {
    return this.args.entries || [];
  }

  get locked() {
    return Boolean(this.args.locked);
  }

  // Published photos are terminal and are skipped by keyboard navigation, so
  // the strip only walks the photos still being worked on.
  get selectable() {
    return this.entries.filter((entry) => !entry.published);
  }

  @action
  statusLabel(entry) {
    if (entry.published) return 'published';
    if (entry.error) return 'needs attention';
    if (entry.status === ENTRY_STATUS.PROCESSING) return 'processing';
    if (entry.status === ENTRY_STATUS.UPLOADING) return 'uploading';
    if (entry.status === ENTRY_STATUS.PUBLISHING) return 'publishing';
    if (entry.status === ENTRY_STATUS.QUEUED) return 'waiting';
    return 'ready to publish';
  }

  @action
  labelFor(entry, index) {
    return `Photo ${index + 1} of ${this.entries.length}, ${this.statusLabel(entry)}`;
  }

  @action
  classFor(entry) {
    const classes = ['filmstrip-thumb'];
    if (entry.id === this.args.selectedId) classes.push('is-selected');
    if (entry.published) classes.push('is-published');
    if (entry.error) classes.push('has-error');
    if (entry.isBusy) classes.push('is-busy');
    return classes.join(' ');
  }

  @action
  select(entry) {
    if (this.locked) return;
    if (entry.id !== this.args.selectedId) {
      this.args.onSelect?.(entry);
    }
  }

  @action
  handleKeydown(event) {
    if (this.locked) return;
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();

    const candidates = this.selectable;
    if (candidates.length === 0) return;

    const current = candidates.findIndex((e) => e.id === this.args.selectedId);
    const from = current === -1 ? 0 : current;
    let next;
    if (event.key === 'ArrowRight') {
      next = Math.min(from + 1, candidates.length - 1);
    } else if (event.key === 'ArrowLeft') {
      next = Math.max(from - 1, 0);
    } else if (event.key === 'Home') {
      next = 0;
    } else {
      next = candidates.length - 1;
    }

    const target = candidates[next];
    if (!target) return;
    this.select(target);

    // Move focus with the selection so the strip behaves like one list.
    const element = this.elements.get(target.id);
    element?.focus();
  }

  @action
  handleClick(entry) {
    this.select(entry);
  }

  @action
  handleAddClick() {
    if (this.locked) return;
    this.args.onAddMore?.();
  }

  <template>
    <div class="photo-filmstrip" role="group" aria-label="Photos to publish">
      {{#each this.entries as |entry index|}}
        <button
          type="button"
          class={{this.classFor entry}}
          aria-current={{if (eq entry.id @selectedId) "true" "false"}}
          aria-label={{this.labelFor entry index}}
          disabled={{or entry.published @locked}}
          tabindex={{if (eq entry.id @selectedId) "0" "-1"}}
          data-entry-id={{entry.id}}
          {{this.captureElement entry.id}}
          {{this.scrollSelectedIntoView (eq entry.id @selectedId)}}
          {{on "click" (fn this.handleClick entry)}}
          {{on "keydown" this.handleKeydown}}
        >
          {{#if entry.processed}}
            <img src={{entry.previewUrl}} alt="" decoding="async" />
          {{else}}
            <span class="filmstrip-placeholder">
              <Icon @name="feather-camera" @size={{20}} @color="#898989" />
            </span>
          {{/if}}

          {{#if entry.published}}
            <span class="filmstrip-badge filmstrip-published">
              <Icon @name="check" @size={{14}} @color="white" />
            </span>
          {{else if entry.error}}
            <span class="filmstrip-badge filmstrip-error">
              <Icon @name="alert-triangle" @size={{14}} @color="white" />
            </span>
          {{else if entry.isBusy}}
            {{! Deliberately faint: this sits on top of the photo for the whole
                upload, so it stays translucent white instead of a filled badge. }}
            <span class="filmstrip-badge filmstrip-busy">
              <Icon
                @name="loading-ring"
                @size={{16}}
                @color="rgb(255 255 255 / 70%)"
                class="spin-animation"
              />
            </span>
          {{/if}}
        </button>
      {{/each}}

      <button
        type="button"
        class="filmstrip-thumb filmstrip-add"
        aria-label="Add more photos"
        title="Add more photos"
        disabled={{@locked}}
        {{on "click" this.handleAddClick}}
      >
        <Icon @name="plus" @size={{20}} @color="#898989" />
      </button>
    </div>
  </template>
}
