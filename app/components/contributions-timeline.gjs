import Component from '@glimmer/component';
import { action } from '@ember/object';
import { cached, tracked } from '@glimmer/tracking';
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
import { getContributionStats } from '../utils/contributions';

function formatCount(count) {
  return count.toLocaleString();
}

export default class ContributionsTimelineComponent extends Component {
  @tracked isNostrConnectModalOpen = false;

  @cached
  get stats() {
    return getContributionStats(this.args.items);
  }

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
          <div class="contribution-stats">
            <span>
              <Icon @name="map-pin" @size={{16}} @color="currentColor" />
              <strong>{{formatCount this.stats.placeCount}}</strong>
              {{if (eq this.stats.placeCount 1) "place" "places"}}
            </span>
            <span>
              <Icon @name="feather-camera" @size={{16}} @color="currentColor" />
              <strong>{{formatCount this.stats.photoCount}}</strong>
              {{if (eq this.stats.photoCount 1) "photo" "photos"}}
            </span>
          </div>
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
