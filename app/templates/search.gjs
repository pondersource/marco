import Component from '@glimmer/component';
import PlacesSidebar from '#components/places-sidebar';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { withCurrentPlaces } from '../utils/place-mapping';

export default class SearchTemplate extends Component {
  @service router;
  @service mapUi;
  @service storage;

  get searchResults() {
    return withCurrentPlaces(this.mapUi.searchResults, this.storage);
  }

  @action
  selectPlace(place) {
    if (place) {
      const sidebarContent = document.querySelector(
        '.sheet-top .sidebar-content'
      );
      if (sidebarContent) {
        this.mapUi.saveScrollPosition('search', sidebarContent.scrollTop);
      }
      this.mapUi.returnToSearch = true;
      this.mapUi.showSidebar();
      this.mapUi.preventNextZoom = true;
      // We don't need to manually set currentSearch here because
      // it was already set in the search controller
      this.router.transitionTo('place', place);
    }
  }

  @action
  close() {
    // With no results there is nothing to keep around (no map markers), so
    // dismissing the drawer clears the search route entirely.
    if (this.mapUi.searchResults.length === 0) {
      this.router.replaceWith('index');
    } else {
      this.mapUi.hideSidebar();
    }
  }

  <template>
    {{#if this.mapUi.isSidebarVisible}}
      <PlacesSidebar
        @places={{this.searchResults}}
        @scrollTop={{this.mapUi.getScrollPosition "search"}}
        @onSelect={{this.selectPlace}}
        @onClose={{this.close}}
      />
    {{/if}}
  </template>
}
