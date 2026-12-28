import Component from '@glimmer/component';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import or from 'ember-truth-helpers/helpers/or';
import eq from 'ember-truth-helpers/helpers/eq';
import PlaceDetails from './place-details';
import PendingPhoto from './pending-photo';
import DrawerHeader from './drawer-header';
import Icon from './icon';
import humanizeOsmTag from '../helpers/humanize-osm-tag';
import { getLocalizedName, getPlaceName, getPlaceType } from '../utils/osm';
import { hasCoordinates } from '../utils/geo';
import { NEARBY_CATEGORY } from '../utils/poi-categories';
import restoreScroll from '../modifiers/restore-scroll';
import bottomSheet from '../modifiers/bottom-sheet';

export default class PlacesSidebar extends Component {
  @service storage;
  @service router;
  @service mapUi;
  @service nostrData;
  @service viewport;
  @service('photo-contribution') photoContribution;

  @action
  createNewPlace() {
    const qp = this.router.currentRoute.queryParams;
    const lat = qp.lat;
    const lon = qp.lon;

    if (hasCoordinates(parseFloat(lat), parseFloat(lon))) {
      this.router.transitionTo('place.new', { queryParams: { lat, lon } });
    } else {
      // Fallback (shouldn't happen in search context)
      this.router.transitionTo('place.new', {
        queryParams: { lat: 0, lon: 0 },
      });
    }
  }

  @action
  selectPlace(place) {
    if (this.args.onSelect) {
      this.args.onSelect(place);
    }
  }

  @action
  clearSelection() {
    // Going "back" clears the specific selection but keeps the sidebar open (showing list)
    if (this.args.onSelect) {
      this.args.onSelect(null);
    }
  }

  @action
  retrySearch() {
    if (this.router) {
      this.router.refresh();
    }
  }

  @action
  async toggleSave(place) {
    if (!place) return;

    if (place.createdAt) {
      // Direct delete without confirmation
      try {
        await this.storage.removePlace(place);
        console.debug('Place deleted:', place.title);

        // Notify parent to refresh map bookmarks
        if (this.args.onBookmarkChange) {
          this.args.onBookmarkChange();
        }

        if (this.args.onUpdate) {
          // Reconstruct the "original" place without ID/Geohash/CreatedAt
          const freshPlace = {
            ...place,
            id: undefined,
            geohash: undefined,
            createdAt: undefined,
          };
          this.args.onUpdate(freshPlace);
        }

        // Also fire onSelect if it exists (for list view)
        if (this.args.onSelect) {
          this.args.onSelect(null);
        }

        // Close sidebar after delete
        if (this.args.onClose) {
          this.args.onClose();
        }
      } catch (e) {
        console.error('Failed to delete:', e);
        alert('Failed to delete: ' + e.message);
      }
    } else {
      // It's a fresh POI -> Save it
      const placeData = {
        title: getLocalizedName(place.osmTags, 'Untitled Place'),
        lat: place.lat,
        lon: place.lon,
        tags: [],
        url: place.osmTags.website,
        osmId: String(place.osmId || place.id), // Ensure we grab osmId if available, or fallback to id
        osmType: place.osmType,
        osmTags: place.osmTags,
      };

      try {
        const savedPlace = await this.storage.storePlace(placeData);
        console.debug('Place saved:', placeData.title);

        // Notify parent to refresh map bookmarks
        if (this.args.onBookmarkChange) {
          this.args.onBookmarkChange();
        }

        // Update selection to the new saved place object
        if (this.args.onUpdate) {
          this.args.onUpdate(savedPlace);
        }

        // Update selection to the new saved place object
        if (this.args.onSelect) {
          this.args.onSelect(savedPlace);
        }
      } catch (error) {
        console.error('Failed to save place:', error);
        alert('Failed to save place: ' + error.message);
      }
    }
  }

  @action
  async updateBookmark(updatedPlace) {
    try {
      const savedPlace = await this.storage.updatePlace(updatedPlace);
      console.debug('Place updated:', savedPlace.title);

      // Notify parent to refresh map/lists
      if (this.args.onBookmarkChange) {
        this.args.onBookmarkChange();
      }

      // Update local view
      if (this.args.onUpdate) {
        this.args.onUpdate(savedPlace);
      }
    } catch (e) {
      console.error('Failed to update place:', e);
      alert('Failed to update place: ' + e.message);
    }
  }

  get isNearbySearch() {
    const qp = this.router.currentRoute.queryParams;
    // New searches use ?category=nearby; keep supporting legacy lat/lon-only URLs
    return (
      qp.category === NEARBY_CATEGORY.id ||
      (!qp.q &&
        !qp.category &&
        hasCoordinates(parseFloat(qp.lat), parseFloat(qp.lon)))
    );
  }

  get isMobile() {
    return this.viewport.isMobile;
  }

  // The pending-photo indicator belongs above the search results, not on a
  // selected place's details.
  get showPendingPhoto() {
    return !this.args.selectedPlace && this.photoContribution.hasPendingPhoto;
  }

  // The place-details drawer header shows the place name as its title on
  // mobile; on desktop the name stays in the body above the photo carousel.
  get placeName() {
    return getPlaceName(this.args.selectedPlace);
  }

  get hasHeaderPhoto() {
    return (
      this.args.selectedPlace &&
      this.nostrData.placePhotos &&
      this.nostrData.placePhotos.length > 0
    );
  }

  <template>
    <div
      class="sidebar"
      {{bottomSheet detent="medium" onDismiss=@onClose background=@background}}
    >
      {{#if @selectedPlace}}
        <DrawerHeader
          @title={{if this.isMobile this.placeName null}}
          @variant="place"
          @onBack={{this.clearSelection}}
          @onClose={{@onClose}}
          @noBorder={{or this.hasHeaderPhoto this.isMobile}}
        />
      {{else if @onBack}}
        <DrawerHeader
          @title={{@title}}
          @icon="bookmark"
          @iconColor={{or @color "#898989"}}
          @onBack={{@onBack}}
          @onClose={{@onClose}}
        />
      {{else if this.isNearbySearch}}
        <DrawerHeader
          @title="Nearby"
          @icon="target"
          @iconColor="#ea4335"
          @onClose={{@onClose}}
        />
      {{else}}
        <DrawerHeader
          @title="Results"
          @icon="search"
          @iconColor="#333"
          @onClose={{@onClose}}
        />
      {{/if}}

      {{#if this.showPendingPhoto}}
        <PendingPhoto />
      {{/if}}

      <div
        class="sidebar-content {{if @selectedPlace 'sidebar-content-place'}}"
        {{restoreScroll @scrollTop}}
      >
        {{#if @selectedPlace}}
          <PlaceDetails
            @place={{@selectedPlace}}
            @onToggleSave={{this.toggleSave}}
            @onSave={{this.updateBookmark}}
          />
        {{else}}
          {{#if @isLoading}}
            <div class="sidebar-loading">
              <Icon @name="loading-ring" @size={{24}} @color="#898989" />
            </div>
          {{else}}
            {{#if this.mapUi.searchFailed}}
              <div class="search-error" role="alert">
                <p class="empty-state">Search failed.</p>
                <button
                  type="button"
                  class="btn btn-outline retry-search"
                  {{on "click" this.retrySearch}}
                >
                  Retry
                </button>
              </div>
            {{/if}}
            {{#if @places}}
              <ul class="places-list">
                {{#each @places as |place|}}
                  <li>
                    <button
                      type="button"
                      class="place-item"
                      {{on "click" (fn this.selectPlace place)}}
                    >
                      <div class="place-name">{{or
                          place.title
                          place.osmTags.name
                          place.osmTags.name:en
                          "Unnamed Place"
                        }}</div>
                      <div class="place-type">
                        {{#if (eq place.source "osm")}}
                          {{humanizeOsmTag place.type}}
                        {{else if (eq place.source "photon")}}
                          {{place.description}}
                        {{else if (getPlaceType place.osmTags)}}
                          {{getPlaceType place.osmTags}}
                        {{else}}
                          Saved place
                        {{/if}}
                      </div>
                    </button>
                  </li>
                {{/each}}
              </ul>
            {{else}}
              {{#if this.isNearbySearch}}
                <p class="empty-state">No places found nearby.</p>
              {{else}}
                <p class="empty-state">No results found.</p>
              {{/if}}
            {{/if}}

            <button
              type="button"
              class="btn btn-outline create-place"
              {{on "click" this.createNewPlace}}
            >
              <Icon @name="plus" @size={{18}} @color="var(--link-color)" />
              Create new place
            </button>
          {{/if}}
        {{/if}}
      </div>
    </div>
  </template>
}
