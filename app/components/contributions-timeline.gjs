import Component from '@glimmer/component';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { on } from '@ember/modifier';
import Icon from './icon';
import DrawerHeader from './drawer-header';
import ContributionPhoto from './contribution-photo';
import Modal from './modal';
import NostrConnect from './nostr-connect';
import eq from 'ember-truth-helpers/helpers/eq';
import not from 'ember-truth-helpers/helpers/not';
import or from 'ember-truth-helpers/helpers/or';
import restoreScroll from '../modifiers/restore-scroll';
import bottomSheet from '../modifiers/bottom-sheet';

export default class ContributionsTimelineComponent extends Component {
  @tracked isNostrConnectModalOpen = false;

  @action
  openNostrConnectModal(event) {
    event.preventDefault();
    this.isNostrConnectModalOpen = true;
  }

  @action
  closeNostrConnectModal() {
    this.isNostrConnectModalOpen = false;
  }

  @action
  onNostrConnected() {
    this.closeNostrConnectModal();
    this.args.onNostrConnected?.();
  }

  <template>
    <div class="sidebar" {{bottomSheet detent="medium" onDismiss=@onClose}}>
      <DrawerHeader
        @title={{or @profile.title "My Contributions"}}
        @profile={{@profile}}
        @icon="user-check"
        @onBack={{@onBack}}
        @onClose={{@onClose}}
      />

      <div
        class="sidebar-content"
        {{restoreScroll (if @isLoading 0 @scrollTop)}}
      >
        {{#if @isLoading}}
          <div class="sidebar-loading">
            <Icon @name="loading-ring" @size={{24}} @color="#898989" />
          </div>
        {{else if (not (or @profile @isConnected))}}
          <p class="empty-state">
            <a
              href="#"
              role="button"
              tabindex="0"
              {{on "click" this.openNostrConnectModal}}
            >Connect your Nostr account</a>
            to see your contributions.
          </p>
        {{else if (not @items.length)}}
          {{#if @profile}}
            <p class="empty-state">No contributions yet.</p>
          {{else}}
            <p class="empty-state">No contributions yet. Start by adding photos
              to places.</p>
          {{/if}}
        {{else}}
          <ul class="contributions-list">
            {{#each @items as |item|}}
              {{#if (eq item.type "photo")}}
                <ContributionPhoto @item={{item}} @onSelect={{@onSelect}} />
              {{/if}}
            {{/each}}
          </ul>
        {{/if}}
      </div>
    </div>

    {{#if this.isNostrConnectModalOpen}}
      <Modal @onClose={{this.closeNostrConnectModal}}>
        <NostrConnect @onConnect={{this.onNostrConnected}} />
      </Modal>
    {{/if}}
  </template>
}
