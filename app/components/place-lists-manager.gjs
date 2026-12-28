import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import { htmlSafe } from '@ember/template';
import onClickOutside from '../modifiers/on-click-outside';
import Icon from './icon';

export default class PlaceListsManager extends Component {
  @service storage;
  @service router;
  @service toast;

  // True while a storage operation is in flight. Controls are disabled to keep
  // rapid clicks from starting conflicting operations.
  @tracked isBusy = false;
  // Set right after a successful deletion so the menu stops showing the place
  // as saved, even if the surrounding view hasn't re-rendered yet.
  @tracked _forceClear = false;

  get isSaved() {
    if (this._forceClear) return false;
    return this.args.isSaved;
  }

  get placeListIds() {
    if (this._forceClear) return [];
    return this.args.place?._listIds || [];
  }

  styleFor(color) {
    return htmlSafe(`background-color: ${color}`);
  }

  @action
  isInList(list) {
    return this.placeListIds.includes(list.id);
  }

  @action
  async toggleSaved() {
    if (this.isBusy) return;

    if (this.isSaved) {
      await this.unsavePlace();
    } else {
      await this.savePlace();
    }
  }

  async savePlace() {
    this.isBusy = true;
    try {
      await this.storage.storePlace(this.args.place);
    } catch (e) {
      console.error('Failed to save place:', e);
      this.toast.show("Couldn't save this place. Please try again.");
    } finally {
      this.isBusy = false;
    }
  }

  async unsavePlace() {
    const { osmId, osmType } = this.args.place || {};

    this.isBusy = true;
    try {
      await this.storage.removePlace(this.args.place);
      this._forceClear = true;

      if (osmId && osmType) {
        // Transition to the canonical "fresh OSM result" state.
        const rawPlace = { ...this.args.place };
        delete rawPlace.id;
        delete rawPlace.createdAt;
        delete rawPlace.geohash;
        delete rawPlace._listIds;
        this.router.transitionTo('place', rawPlace);
      } else {
        // Custom place deleted -> go home.
        this.router.transitionTo('index');
      }

      this.args.onClose?.();
    } catch (e) {
      console.error('Failed to remove place:', e);
      this.toast.show("Couldn't remove this place. Please try again.");
    } finally {
      this.isBusy = false;
    }
  }

  @action
  async toggleList(list) {
    if (this.isBusy) return;

    const shouldAdd = !this.placeListIds.includes(list.id);

    this.isBusy = true;
    try {
      // The storage service creates the place first when it isn't saved yet,
      // then adds it to the list.
      await this.storage.togglePlaceList(this.args.place, list.id, shouldAdd);
    } catch (e) {
      console.error('Failed to update list:', e);
      if (shouldAdd && e?.placeSaved) {
        // The place was saved, but adding it to the list failed.
        this.toast.show(
          `Place saved, but couldn't add it to “${list.title}”. Please try again.`
        );
      } else if (shouldAdd) {
        this.toast.show(
          `Couldn't add this place to “${list.title}”. Please try again.`
        );
      } else {
        this.toast.show(
          `Couldn't remove this place from “${list.title}”. Please try again.`
        );
      }
    } finally {
      this.isBusy = false;
    }
  }

  @action
  editPlace() {
    this.args.onClose?.();
    this.args.onEdit?.();
  }

  <template>
    <div class="place-lists-manager" {{onClickOutside @onClose}}>
      <div class="list-item master-toggle">
        <label>
          <input
            type="checkbox"
            checked={{this.isSaved}}
            disabled={{this.isBusy}}
            {{on "change" this.toggleSaved}}
          />
          <span class="list-color-dot"></span>
          <span class="list-name">Saved places</span>
        </label>
      </div>

      <div class="divider"></div>

      <div class="lists-container">
        {{#each this.storage.lists as |list|}}
          <div class="list-item">
            <label>
              <input
                type="checkbox"
                checked={{this.isInList list}}
                disabled={{this.isBusy}}
                {{on "change" (fn this.toggleList list)}}
              />
              {{! template-lint-disable no-inline-styles }}
              <span
                class="list-color-dot"
                style={{this.styleFor list.color}}
              ></span>
              <span class="list-name">{{list.title}}</span>
            </label>
          </div>
        {{/each}}
      </div>

      {{#if this.isSaved}}
        <div class="divider"></div>
        <button type="button" class="edit-item" {{on "click" this.editPlace}}>
          <Icon @name="edit" />
          <span class="list-name">Edit saved place</span>
        </button>
      {{/if}}
    </div>
  </template>
}
