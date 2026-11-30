import Component from '@glimmer/component';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { fn } from '@ember/helper';
import { service } from '@ember/service';
import eq from 'ember-truth-helpers/helpers/eq';
import bottomSheet from '../../modifiers/bottom-sheet';

import AppMenuHome from './home';
import AppMenuSettings from './settings';
import AppMenuAbout from './about';

export default class AppMenu extends Component {
  @service router;
  @tracked currentView = 'menu'; // 'menu', 'settings', 'about'

  @action
  setView(view) {
    this.currentView = view;
  }

  @action
  goToSavedPlaces() {
    this.router.transitionTo('lists.index');
  }

  @action
  goToContributions() {
    this.router.transitionTo('contributions');
  }

  @action
  goToActivity() {
    this.router.transitionTo('activity');
  }

  <template>
    <div
      class="sidebar app-menu-pane"
      {{bottomSheet
        detent="expanded"
        onDismiss=@onClose
        background=@background
      }}
    >
      {{#if (eq this.currentView "menu")}}
        <AppMenuHome
          @onNavigate={{this.setView}}
          @onClose={{@onClose}}
          @onSavedPlaces={{this.goToSavedPlaces}}
          @onContributions={{this.goToContributions}}
          @onActivity={{this.goToActivity}}
        />

      {{else if (eq this.currentView "settings")}}
        <AppMenuSettings
          @onBack={{fn this.setView "menu"}}
          @onClose={{@onClose}}
        />

      {{else if (eq this.currentView "about")}}
        <AppMenuAbout
          @onBack={{fn this.setView "menu"}}
          @onClose={{@onClose}}
        />
      {{/if}}
    </div>
  </template>
}
