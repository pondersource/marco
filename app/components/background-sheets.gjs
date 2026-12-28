import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import eq from 'ember-truth-helpers/helpers/eq';
import PlacesSidebar from './places-sidebar';
import AppMenu from './app-menu/index';
import ListsIndexSheet from './lists-index-sheet';
import { withCurrentPlaces } from '../utils/place-mapping';
import { parentSheetFor } from '../utils/sheet-parent';

// Renders the parent ("background") sheet behind the current route's top sheet
// on mobile. It lives in application.gjs, before {{outlet}}, so it survives the
// route transition and paints below the top sheet at equal z-index (DOM order
// is the tiebreaker).
//
// The stack is derived from the URL + session flags; nothing is pushed or
// popped imperatively. Only service-driven parents are rendered in v1 (see
// utils/sheet-parent.js).
export default class BackgroundSheetsComponent extends Component {
  @service mapUi;
  @service router;
  @service storage;

  get searchResults() {
    return withCurrentPlaces(this.mapUi.searchResults, this.storage);
  }

  get parentType() {
    return (
      parentSheetFor(this.router.currentRouteName, this.mapUi)?.type ?? null
    );
  }

  get shouldRender() {
    return (
      this.args.isMobile &&
      this.mapUi.isSidebarVisible &&
      this.parentType !== null
    );
  }

  @action
  noop() {}

  <template>
    {{#if this.shouldRender}}
      {{! inert makes the whole subtree non-interactive and hidden from
          assistive tech, so taps and focus fall through to the top sheet. }}
      <div class="sheet-background-layer" inert>
        {{#if (eq this.parentType "search")}}
          <PlacesSidebar
            @places={{this.searchResults}}
            @scrollTop={{this.mapUi.getScrollPosition "search"}}
            @background={{true}}
            @onClose={{this.noop}}
            @onSelect={{this.noop}}
          />
        {{else if (eq this.parentType "lists-index")}}
          <ListsIndexSheet @background={{true}} />
        {{else if (eq this.parentType "menu")}}
          <AppMenu @background={{true}} @onClose={{this.noop}} />
        {{/if}}
      </div>
    {{/if}}
  </template>
}
