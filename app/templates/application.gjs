import Component from '@glimmer/component';
import { pageTitle } from 'ember-page-title';
import Map from '#components/map';
import AppHeader from '#components/app-header';
import Toast from '#components/toast';
import ConflictNotices from '#components/conflict-notices';
import BackgroundSheets from '#components/background-sheets';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
import { parentTransitionFor } from '../utils/sheet-parent';

export default class ApplicationComponent extends Component {
  @service storage;
  @service mapUi;
  @service router;
  @service viewport;

  get isSidebarOpen() {
    // We consider the sidebar "open" if we are in search, menu, lists, contributions or place routes AND it's visible.
    // This helps the map know if it should shift the center or adjust view.
    const name = this.router.currentRouteName;
    return (
      this.mapUi.isSidebarVisible &&
      (name === 'place' ||
        name === 'place.new' ||
        name === 'search' ||
        name === 'menu' ||
        name === 'contributions' ||
        name === 'activity' ||
        name === 'profile' ||
        name.startsWith('lists'))
    );
  }

  constructor() {
    super(...arguments);
    console.debug('Application component constructed');
    // Access the service to ensure it is instantiated
    this.storage;
  }

  @action
  toggleAppMenu() {
    if (this.router.currentRouteName === 'menu') {
      this.router.transitionTo('index');
    } else {
      this.router.transitionTo('menu');
    }
  }

  @action
  handleOutsideClick() {
    const name = this.router.currentRouteName;
    const isSheetRoute =
      name === 'search' ||
      name === 'place' ||
      name === 'menu' ||
      name === 'contributions' ||
      name === 'activity' ||
      name === 'profile' ||
      name.startsWith('lists');
    if (!isSheetRoute) return;

    this.mapUi.clearSelection();

    // Mobile: pop to the parent sheet and keep the session (and its remembered
    // detent) alive, so the parent is revealed underneath instead of the whole
    // stack being torn down. Routes with no parent fall through to close-all.
    if (this.viewport.isMobile) {
      const parent = parentTransitionFor(name, this.mapUi);
      if (parent) {
        this.transitionToParent(parent);
        return;
      }
    }

    // Desktop, or a mobile route with no parent: today's close-all.
    this.mapUi.hideSidebar();

    if (
      name === 'menu' ||
      name === 'contributions' ||
      name === 'activity' ||
      name === 'profile' ||
      name.startsWith('lists')
    ) {
      this.router.transitionTo('index');
    } else if (name === 'place') {
      if (this.mapUi.returnToSearch && this.mapUi.currentSearch) {
        this.router.transitionTo('search', {
          queryParams: this.mapUi.currentSearch,
        });
      } else {
        this.router.transitionTo('index');
      }
    } else if (name === 'search' && this.mapUi.searchResults.length === 0) {
      // An empty search has no markers worth keeping, so clear the route
      this.router.replaceWith('index');
    }
  }

  transitionToParent(parent) {
    if (parent.model !== undefined) {
      this.router.transitionTo(parent.name, parent.model);
    } else if (parent.queryParams) {
      this.router.transitionTo(parent.name, {
        queryParams: parent.queryParams,
      });
    } else {
      this.router.transitionTo(parent.name);
    }
  }

  @action
  refreshBookmarks() {
    this.storage.notifyChange();
  }

  <template>
    {{pageTitle "Marco"}}

    <div class={{if this.mapUi.isSidebarOpening "sidebar-opening"}}>
      <AppHeader @onToggleMenu={{this.toggleAppMenu}} />

      <div
        id="rs-widget-container"
        class={{if this.storage.isWidgetOpen "visible"}}
      ></div>

      {{#if this.storage.isWidgetOpen}}
        <div
          class="rs-backdrop"
          role="button"
          {{on "click" this.storage.closeWidget}}
        ></div>
      {{/if}}

      <Map
        @isSidebarOpen={{this.isSidebarOpen}}
        @onOutsideClick={{this.handleOutsideClick}}
      />

      <Toast />
      <ConflictNotices />

      {{! Rendered before the outlet so the top sheet paints above it. }}
      <BackgroundSheets @isMobile={{this.viewport.isMobile}} />

      {{outlet}}
    </div>
  </template>
}
