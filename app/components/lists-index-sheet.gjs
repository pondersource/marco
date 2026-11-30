import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { fn } from '@ember/helper';
import { on } from '@ember/modifier';
import Icon from './icon';
import { htmlSafe } from '@ember/template';
import restoreScroll from '../modifiers/restore-scroll';
import bottomSheet from '../modifiers/bottom-sheet';

// The "Saved Places" collections index. Extracted from the route template so
// it can render both as the interactive top sheet and as an inert background
// sheet behind a list (see components/background-sheets.gjs).
export default class ListsIndexSheetComponent extends Component {
  @service storage;
  @service router;
  @service mapUi;

  savedList = {
    id: 'saved',
    title: 'Saved',
    color: 'var(--default-list-color)',
  };

  styleFor(color) {
    const finalColor =
      color ||
      getComputedStyle(document.documentElement)
        .getPropertyValue('--default-list-color')
        .trim();
    return htmlSafe(`background-color: ${finalColor}`);
  }

  get scrollTop() {
    return this.mapUi.getScrollPosition('lists-index');
  }

  @action
  selectList(listId) {
    // Scope to the interactive top sheet: a background parent may also have a
    // .sidebar-content, and that is not the element being scrolled.
    const sidebarContent = document.querySelector(
      '.sheet-top .sidebar-content'
    );
    if (sidebarContent) {
      this.mapUi.saveScrollPosition('lists-index', sidebarContent.scrollTop);
    }
    this.router.transitionTo('lists.list', listId);
  }

  @action
  close() {
    this.router.transitionTo('index');
  }

  @action
  backToMenu() {
    this.router.transitionTo('menu');
  }

  <template>
    <div
      class="sidebar"
      {{bottomSheet
        detent="medium"
        onDismiss=this.close
        background=@background
      }}
    >
      <div class="sidebar-header has-back-btn">
        <button type="button" class="back-btn" {{on "click" this.backToMenu}}>
          <Icon @name="arrow-left" @size={{20}} @color="#333" />
        </button>
        <h2 class="sidebar-header-text-centered">
          <span class="sidebar-header-icon-wrapper">
            <Icon @name="bookmark" @size={{20}} @color="#898989" />
          </span>
          Saved Places
        </h2>
        <button type="button" class="close-btn" {{on "click" this.close}}>
          <Icon @name="x" @size={{20}} @color="#333" />
        </button>
      </div>

      <div class="sidebar-content" {{restoreScroll this.scrollTop}}>
        <ul class="places-list">
          <li>
            <button
              type="button"
              class="lists-index-item"
              {{on "click" (fn this.selectList this.savedList.id)}}
            >
              <div class="lists-index-item-left">
                {{! template-lint-disable no-inline-styles }}
                <span
                  class="list-color-dot"
                  style={{this.styleFor this.savedList.color}}
                ></span>
                <div class="lists-index-name">{{this.savedList.title}}</div>
              </div>
              <div class="lists-index-count">
                {{#if this.storage.savedPlaces.length}}
                  {{this.storage.savedPlaces.length}}
                  places
                {{else}}
                  empty
                {{/if}}
              </div>
            </button>
          </li>
          {{#each this.storage.lists as |list|}}
            <li>
              <button
                type="button"
                class="lists-index-item"
                {{on "click" (fn this.selectList list.id)}}
              >
                <div class="lists-index-item-left">
                  {{! template-lint-disable no-inline-styles }}
                  <span
                    class="list-color-dot"
                    style={{this.styleFor list.color}}
                  ></span>
                  <div class="lists-index-name">{{list.title}}</div>
                </div>
                <div class="lists-index-count">
                  {{#if list.placeRefs.length}}
                    {{list.placeRefs.length}}
                    places
                  {{else}}
                    empty
                  {{/if}}
                </div>
              </button>
            </li>
          {{/each}}
        </ul>
      </div>
    </div>
  </template>
}
