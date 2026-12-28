import Component from '@glimmer/component';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import { scheduleTask } from 'ember-lifeline';
import { modifier } from 'ember-modifier';
import { task } from 'ember-concurrency';
import { htmlSafe } from '@ember/template';
import { humanizeOsmTag } from '../utils/format-text';
import { getLocalizedName, getPlaceType } from '../utils/osm';
import { mapToStorageSchema } from '../utils/place-mapping';
import { getSocialInfo } from '../utils/social-links';
import { parsePlacePhotos } from '../utils/nostr';
import { parseWikipediaTag, wikipediaPageUrl } from '../utils/wikipedia';
import Icon from '../components/icon';
import PlaceEditForm from './place-edit-form';
import PlaceListsManager from './place-lists-manager';
import PlacePhotoUpload from './place-photo-upload';
import PendingPhoto from './pending-photo';
import NostrConnect from './nostr-connect';
import Modal from './modal';
import PhotoCarousel from './photo-carousel';
import PhotoGallery from './photo-gallery';
import PlacePaymentMethods from './place-payment-methods';
import PlaceShareMenu from './place-share-menu';
import {
  canWebShare,
  canCopyText,
  hasPublicPlaceId,
  buildShareText,
  buildCoordsText,
  toAbsoluteUrl,
} from '../utils/share';

import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

// A coordinate is usable when it is an actual number, including 0 (equator /
// prime meridian). Accepts numeric strings the same way the rest of the app
// coerces coordinates.
function isCoordinate(value) {
  if (value === null || value === undefined || value === '') return false;
  return Number.isFinite(Number(value));
}

export default class PlaceDetails extends Component {
  @service storage;
  @service nostrAuth;
  @service nostrData;
  @service mapUi;
  @service toast;
  @service router;
  @service viewport;
  @service('wikipedia-photos') wikiPhotoService;
  @service('photo-contribution') photoContribution;
  @tracked isEditing = false;
  @tracked showLists = false;
  @tracked showShareMenu = false;
  // True only while a publish is in flight: the modal refuses to close then.
  // Background uploads do not block closing — the uploader asks for a
  // count-aware discard confirmation instead.
  @tracked isPhotoUploadActive = false;
  // Close guard registered by the upload dialog so the owner can ask it whether
  // closing is safe (i.e. whether unpublished photos would be discarded).
  @tracked uploadCloseGuard = null;
  @tracked isConnectingNostr = false;
  @tracked isGalleryOpen = false;
  @tracked selectedGalleryPhoto = null;
  @tracked isPhotoUploadModalOpen = false;
  @tracked isNostrConnectModalOpen = false;
  @tracked newlyUploadedPhotoId = null;
  // A pending photo handed to the upload form by the photo-first flow. Passed
  // as `@initialFile` so the uploader starts with it already selected.
  @tracked initialUploadFile = null;
  // Event id of the deep-linked photo we already auto-opened the gallery for,
  // so late-arriving photos or extra renders never reopen it. A plain field
  // (not rendered) so the render-time modifier can read and write it freely.
  autoOpenedPhotoEventId = null;

  // Opens the gallery for a deep-linked photo (from `/e/:event_id`). Photos
  // load asynchronously (cache first, then relays) and more can arrive at any
  // time, so wait until the linked photo is present — revealing its author's
  // untrusted photos first if it is hidden — then open exactly once.
  //
  // State changes are deferred to the `actions` queue: the modifier runs during
  // the render, and both opening the gallery and revealing photos mutate
  // tracked state that is already being consumed by this render.
  syncDeepLinkedPhoto = modifier((element, [focusEventId, photos]) => {
    if (!focusEventId || this.autoOpenedPhotoEventId === focusEventId) return;

    const photo = photos?.find((p) => p.eventId === focusEventId);
    if (photo) {
      this.autoOpenedPhotoEventId = focusEventId;
      scheduleTask(this, 'actions', () => this.openGallery(photo));
      return;
    }

    // Not visible yet: if it is in the timeline but hidden as untrusted,
    // reveal its author's untrusted photos for this place. The resulting
    // `placePhotos` update re-runs this modifier, which then opens the gallery.
    scheduleTask(this, 'actions', () =>
      this.nostrData.revealPlacePhotoAuthor?.(focusEventId)
    );
  });

  // Photos fetched from the place's linked Wikipedia article. Kept separate
  // from the Nostr photos so the two sources can be merged and rendered in
  // order (user photos first).
  @tracked wikiPhotos = [];
  // The `lang:title` key `wikiPhotos` belongs to. When the place (and thus its
  // Wikipedia link) changes, the getter below stops using the stale photos
  // immediately, without mutating state during render.
  @tracked wikiPhotosKey = null;
  // The article the photos were actually loaded from — the app-language version
  // when one exists — so the "Wikipedia" link matches what is shown.
  @tracked wikiPhotosArticle = null;
  lastWikiTagKey = null;

  get wikipediaTag() {
    return parseWikipediaTag(this.tags);
  }

  get wikipediaTagKey() {
    const tag = this.wikipediaTag;
    return tag ? `${tag.lang}:${tag.title}` : null;
  }

  // The app's language, used to prefer a Wikipedia article in that language over
  // the one named by the OSM tag.
  get appLanguage() {
    if (typeof navigator === 'undefined') return 'en';
    const [language] = navigator.languages || [navigator.language || 'en'];
    return (language || 'en').split('-')[0].toLowerCase();
  }

  get wikipediaUrl() {
    const article =
      this.wikiPhotosKey === this.wikipediaTagKey && this.wikiPhotosArticle
        ? this.wikiPhotosArticle
        : this.wikipediaTag;
    return article ? wikipediaPageUrl(article.lang, article.title) : null;
  }

  // Loads the article's photos in the background, after the first render, so
  // they never hold up the place details. Re-runs only when the linked article
  // changes; the restartable task cancels an in-flight load for the previous
  // place, and the service caches successful results.
  syncWikipediaPhotos = modifier((element, [tagKey]) => {
    if (tagKey === this.lastWikiTagKey) return;
    this.lastWikiTagKey = tagKey;
    if (!tagKey) return;

    const parsed = this.wikipediaTag;
    scheduleTask(this, 'actions', () => this.loadWikiPhotos.perform(parsed));
  });

  loadWikiPhotos = task({ restartable: true }, async (parsed) => {
    const key = parsed ? `${parsed.lang}:${parsed.title}` : null;
    const preferredLang = this.appLanguage;
    const photos = await this.wikiPhotoService.fetchPhotos(
      parsed,
      preferredLang
    );
    if (this.isDestroyed || this.isDestroying) return;

    this.wikiPhotos = photos.map((photo) => ({
      ...photo,
      style: htmlSafe(`--slide-ratio: ${photo.aspectRatio};`),
    }));
    this.wikiPhotosArticle =
      this.wikiPhotoService.resolvedArticle(parsed, preferredLang) || parsed;
    this.wikiPhotosKey = key;
  });

  @action
  handleUploadStateChange(isActive) {
    this.isPhotoUploadActive = isActive;
  }

  // The upload dialog registers a guard so closing can be deferred until a
  // discard confirmation is answered.
  @action
  registerPhotoUploadCloseGuard(guard) {
    this.uploadCloseGuard = guard;
  }

  // Whether a photo is waiting to be attached to a place.
  get hasPendingPhoto() {
    return this.photoContribution.hasPendingPhoto;
  }

  // Explicit confirmation for the photo-first flow. Attaching a pending photo
  // only ever happens through this action (the panel's "Add photo here"), so
  // merely rendering these details while a photo is pending can never start an
  // upload.
  @action
  usePlaceForPendingPhoto() {
    if (!this.photoContribution.hasPendingPhoto) return;
    if (!this.place.osmId) return;

    this.initialUploadFile = this.photoContribution.file;
    this.openPhotoUploadModal();
  }

  // The uploader removed its file: drop the pending photo and the initial file
  // so it cannot be resurrected when the modal is reopened.
  @action
  handleUploadFileRemoved() {
    this.initialUploadFile = null;
    this.photoContribution.cancel();
  }

  @action
  openPhotoUploadModal(e) {
    if (e) {
      e.preventDefault();
    }
    if (!this.nostrAuth.isConnected) {
      this.isNostrConnectModalOpen = true;
    } else {
      this.isPhotoUploadModalOpen = true;
    }
  }

  @action
  async closePhotoUploadModal(eventId) {
    if (typeof eventId === 'string') {
      // The pending photo(s) were published: the contribution is complete.
      this.isPhotoUploadModalOpen = false;
      this.uploadCloseGuard = null;
      this.photoContribution.complete();
      this.initialUploadFile = null;
      this.newlyUploadedPhotoId = eventId;

      // Allow DOM to update first, then scroll to the top to show the new photo in the carousel
      setTimeout(() => {
        const sidebar = document.querySelector('.sheet-top .sidebar-content');
        if (sidebar) {
          sidebar.scrollTop = 0;
        }
      }, 50);
      return;
    }

    if (this.isPhotoUploadActive) return;

    // Ask the uploader whether closing is safe; it confirms discarding any
    // unpublished photos.
    if (this.uploadCloseGuard) {
      const allowed = await this.uploadCloseGuard();
      if (!allowed) return;
    }

    this.isPhotoUploadModalOpen = false;
    this.uploadCloseGuard = null;
  }

  @action
  closeNostrConnectModal() {
    this.isNostrConnectModalOpen = false;
  }

  @action
  onNostrConnected() {
    this.isNostrConnectModalOpen = false;
    this.isPhotoUploadModalOpen = true;
  }

  get isSaved() {
    return this.storage.isPlaceSaved(this.place.id || this.place.osmId);
  }

  get place() {
    return this.args.place || {};
  }

  get isMobile() {
    return this.viewport.isMobile;
  }

  get saveablePlace() {
    if (this.place.createdAt) {
      return this.place;
    }

    return mapToStorageSchema(this.place);
  }

  get marcoUrl() {
    if (!hasPublicPlaceId(this.place)) return null;
    return toAbsoluteUrl(this.router.urlFor('place', this.place));
  }

  get shareCoordsText() {
    return buildCoordsText(this.place);
  }

  get showShareButton() {
    if (this.isEditing) return false;
    if (!this.marcoUrl && !this.shareCoordsText) return false;
    return canWebShare() || canCopyText();
  }

  get tags() {
    return this.place.osmTags || {};
  }

  get name() {
    return this.place.title || getLocalizedName(this.tags) || 'Unnamed Place';
  }

  get photos() {
    const rawPhotos = this.nostrData.placePhotos;
    const parsedPhotos = parsePlacePhotos(rawPhotos);

    const nostrPhotos = parsedPhotos.map((photo) => ({
      ...photo,
      style: htmlSafe(`--slide-ratio: ${photo.aspectRatio};`),
    }));

    // User photos come first; Wikipedia photos are appended once they arrive
    // (and only while they belong to the currently shown place).
    // `this.wikiPhotos` is read unconditionally so the getter tracks it.
    const wikiPhotos = this.wikiPhotos;
    const matchingWikiPhotos =
      this.wikiPhotosKey === this.wikipediaTagKey ? wikiPhotos : [];

    return [...nostrPhotos, ...matchingWikiPhotos];
  }

  get hasUntrustedContent() {
    return (
      this.nostrData.untrustedContentCount > 0 &&
      !this.nostrData.showUntrustedContent
    );
  }

  // The event id the inline carousel should focus: a deep-linked photo from the
  // route's `photo` query param (see the `/e/:event_id` route), or a photo just
  // uploaded on this page.
  get focusPhotoEventId() {
    return this.deepLinkedPhotoEventId || this.newlyUploadedPhotoId || null;
  }

  // The event id of a photo deep-linked via the route's `photo` query param.
  // Unlike `focusPhotoEventId`, this excludes freshly-uploaded photos, which
  // only scroll the inline carousel and must not auto-open the gallery.
  get deepLinkedPhotoEventId() {
    return this.router.currentRoute?.queryParams?.photo || null;
  }

  get hasMultipleUntrusted() {
    return this.nostrData.untrustedContentCount > 1;
  }

  @action
  startEditing() {
    if (!this.isSaved) return; // Only allow editing saved places
    this.isEditing = true;
  }

  @action
  cancelEditing() {
    this.isEditing = false;
  }

  @action
  toggleLists(event) {
    // Prevent this click from propagating to the document listener
    // which handles the "click outside" logic.
    if (event) {
      event.stopPropagation();
    }
    this.showLists = !this.showLists;
  }

  @action
  closeLists() {
    this.showLists = false;
  }

  @action
  async share(event) {
    if (event) {
      event.stopPropagation();
    }

    // No native share sheet (e.g. Firefox desktop, Chrome on Linux):
    // fall back to the copy menu instead.
    if (!canWebShare()) {
      this.showShareMenu = !this.showShareMenu;
      return;
    }

    const data = {
      title: this.name,
      text: buildShareText(this.place, this.name),
    };
    if (this.marcoUrl) {
      data.url = this.marcoUrl;
    }

    if (navigator.canShare && !navigator.canShare(data)) {
      this.showShareMenu = true;
      return;
    }

    try {
      await navigator.share(data);
    } catch (e) {
      // AbortError means the user dismissed the sheet; stay silent.
      if (e?.name !== 'AbortError') {
        this.toast.show('Could not share this place');
      }
    }
  }

  @action
  closeShareMenu() {
    this.showShareMenu = false;
  }

  @action
  async saveChanges(changes) {
    if (this.args.onSave) {
      await this.args.onSave({
        ...this.place,
        ...changes,
      });
    }
    this.isEditing = false;
  }

  get type() {
    return getPlaceType(this.tags);
  }

  get address() {
    const t = this.tags;
    const parts = [];

    // Helper to get value from multiple keys
    const get = (...keys) => {
      for (const k of keys) {
        if (t[k]) return t[k];
      }
      return null;
    };

    // Street + Number
    let street = get('addr:street', 'street');
    const number = get('addr:housenumber', 'housenumber');

    if (street) {
      if (number) {
        street = `${street} ${number}`;
      }
      parts.push(street);
    }

    // Postcode + City
    let city = get('addr:city', 'city');
    const postcode = get('addr:postcode', 'postcode');

    if (city) {
      if (postcode) {
        city = `${postcode} ${city}`;
      }
      parts.push(city);
    }

    // State + Country (if not already covered)
    const state = get('addr:state', 'state');
    const country = get('addr:country', 'country');

    if (state && state !== city) parts.push(state);
    if (country) parts.push(country);

    if (parts.length === 0) return null;
    return parts.join(', ');
  }

  formatMultiLine(val, type) {
    if (!val) return null;
    const parts = [
      ...new Set(
        val
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
      ),
    ];
    if (parts.length === 0) return null;

    if (type === 'phone') {
      return htmlSafe(
        parts
          .map((p) => {
            const safeTel = p.replace(/[\s-]+/g, '');
            return `<a href="tel:${safeTel}">${p}</a>`;
          })
          .join('<br>')
      );
    }

    if (type === 'email') {
      return htmlSafe(
        parts.map((p) => `<a href="mailto:${p}">${p}</a>`).join('<br>')
      );
    }

    if (type === 'whatsapp') {
      return htmlSafe(
        parts
          .map((p) => {
            const safeTel = p.replace(/[\s()+.-]/g, '');
            return `<a href="https://wa.me/${safeTel}" target="_blank" rel="noopener noreferrer">${p}</a>`;
          })
          .join('<br>')
      );
    }

    if (type === 'url') {
      return htmlSafe(
        parts
          .map(
            (url) =>
              `<a href="${url}" target="_blank" rel="noopener noreferrer">${this.getDomain(
                url
              )}</a>`
          )
          .join('<br>')
      );
    }

    return htmlSafe(parts.join('<br>'));
  }

  get phone() {
    const rawValues = [
      this.tags.phone,
      this.tags['contact:phone'],
      this.tags.mobile,
      this.tags['contact:mobile'],
    ].filter(Boolean);

    if (rawValues.length === 0) return null;

    return this.formatMultiLine(rawValues.join(';'), 'phone');
  }

  get whatsapp() {
    const rawValues = [
      this.tags.whatsapp,
      this.tags['contact:whatsapp'],
    ].filter(Boolean);

    if (rawValues.length === 0) return null;

    return this.formatMultiLine(rawValues.join(';'), 'whatsapp');
  }

  get email() {
    const val = this.tags.email || this.tags['contact:email'];
    return this.formatMultiLine(val, 'email');
  }

  get website() {
    const val =
      this.place.url || this.tags.website || this.tags['contact:website'];
    return this.formatMultiLine(val, 'url');
  }

  getDomain(urlStr) {
    try {
      const url = new URL(urlStr);
      return url.hostname;
    } catch {
      return urlStr;
    }
  }

  get openingHours() {
    const val = this.tags.opening_hours;
    return this.formatMultiLine(val);
  }

  get operatorNames() {
    const raw = this.tags.operator;
    if (!raw) return null;
    const values = raw
      .split(';')
      .map((value) => value.trim())
      .filter(
        (value) =>
          value && value.toLowerCase() !== 'yes' && value.toLowerCase() !== 'no'
      );
    if (values.length === 0) return null;
    return this.formatMultiLine(values.join(';'));
  }

  get operatorWebsite() {
    const val = this.tags['operator:website'];
    return val ? val.trim() : null;
  }

  get operatorWebsiteLabel() {
    return this.operatorWebsite ? this.getDomain(this.operatorWebsite) : null;
  }

  get operatorWikidata() {
    const val = this.tags['operator:wikidata'];
    if (!val) return null;
    return (
      val
        .split(';')
        .map((v) => v.trim())
        .filter(Boolean)[0] || null
    );
  }

  get operatorWikipedia() {
    const val = this.tags['operator:wikipedia'];
    if (!val) return null;
    return (
      val
        .split(';')
        .map((v) => v.trim())
        .filter(Boolean)[0] || null
    );
  }

  get operatorWikipediaUrl() {
    const val = this.operatorWikipedia;
    if (!val) return null;
    const match = val.match(/^([a-z-]+):(.+)$/i);
    if (match) {
      return `https://${match[1]}.wikipedia.org/wiki/${match[2]}`;
    }
    return `https://wikipedia.org/wiki/${val}`;
  }

  get showOperator() {
    return !!(
      this.operatorNames ||
      this.operatorWebsite ||
      this.operatorWikidata ||
      this.operatorWikipedia
    );
  }

  get cuisine() {
    if (!this.tags.cuisine) return null;
    return this.tags.cuisine
      .split(';')
      .map((c) => humanizeOsmTag(c))
      .join(', ');
  }

  get facebook() {
    return getSocialInfo(this.tags, 'facebook');
  }

  get instagram() {
    return getSocialInfo(this.tags, 'instagram');
  }

  get geoLink() {
    const lat = this.place.lat;
    const lon = this.place.lon;
    if (!isCoordinate(lat) || !isCoordinate(lon)) return '#';
    const label = encodeURIComponent(this.name);
    return `geo:${lat},${lon}?q=${lat},${lon}(${label})`;
  }

  get visibleGeoLink() {
    const lat = this.place.lat;
    const lon = this.place.lon;
    if (!isCoordinate(lat) || !isCoordinate(lon)) return '';
    return `${Number(lat).toFixed(6)}, ${Number(lon).toFixed(6)}`;
  }

  get osmUrl() {
    const id = this.place.osmId;
    if (id) {
      const type = this.place.osmType || 'node';
      return `https://www.openstreetmap.org/${type}/${id}`;
    }

    const lat = this.place.lat;
    const lon = this.place.lon;
    if (!isCoordinate(lat) || !isCoordinate(lon)) return null;

    const viewLat = this.mapUi.currentCenter?.lat ?? lat;
    const viewLon = this.mapUi.currentCenter?.lon ?? lon;
    const zoom = this.mapUi.currentZoom ?? 17;
    const roundedZoom = Math.round(zoom);

    return `https://www.openstreetmap.org/search?lat=${lat}&lon=${lon}&zoom=${roundedZoom}#map=${roundedZoom}/${Number(viewLat).toFixed(5)}/${Number(viewLon).toFixed(5)}`;
  }

  get gmapsUrl() {
    const id = this.place.gmapsId || this.place.osmId;
    if (!id) return null;
    return `https://www.google.com/maps/search/?api=1&query=${this.name}&query=${this.place.lat},${this.place.lon}`;
  }

  get showDescription() {
    // If it's a Photon result, the description IS the address.
    // Since we are showing the address in the meta section (bottom),
    // we should hide the description to avoid duplication.
    if (this.place.source === 'photon') return false;

    // Otherwise (e.g. saved place with custom description), show it.
    return !!this.place.description;
  }

  // A manual open or close means the user has taken over the gallery, so the
  // pending deep link is considered handled and must not hijack it later (e.g.
  // when the linked photo arrives after the user opened or closed the gallery).
  consumeDeepLink() {
    if (this.deepLinkedPhotoEventId && !this.autoOpenedPhotoEventId) {
      this.autoOpenedPhotoEventId = this.deepLinkedPhotoEventId;
    }
  }

  @action
  openGallery(photo) {
    this.consumeDeepLink();
    this.selectedGalleryPhoto = photo;
    this.isGalleryOpen = true;
  }

  @action
  closeGallery() {
    this.consumeDeepLink();
    this.isGalleryOpen = false;
    this.selectedGalleryPhoto = null;
  }

  <template>
    <div
      class="place-details"
      {{this.syncDeepLinkedPhoto this.deepLinkedPhotoEventId this.photos}}
      {{this.syncWikipediaPhotos this.wikipediaTagKey}}
    >
      {{#if this.isEditing}}
        <PlaceEditForm
          @place={{this.place}}
          @onSave={{this.saveChanges}}
          @onCancel={{this.cancelEditing}}
        />
      {{else if this.isMobile}}
        {{! Mobile: the name is the drawer header title, so the body starts at
            the type and the photos sit directly below it. }}
        <p class="place-type">
          {{this.type}}
        </p>
        <PhotoCarousel
          @variant="inline"
          @photos={{this.photos}}
          @name={{this.name}}
          @resetKey={{this.place.osmId}}
          @scrollToEventId={{this.focusPhotoEventId}}
          @onPhotoClick={{this.openGallery}}
        />
        {{#if this.showDescription}}
          <p class="place-description">
            {{this.place.description}}
          </p>
        {{/if}}
      {{else}}
        <PhotoCarousel
          @variant="inline"
          @photos={{this.photos}}
          @name={{this.name}}
          @resetKey={{this.place.osmId}}
          @scrollToEventId={{this.focusPhotoEventId}}
          @onPhotoClick={{this.openGallery}}
        />
        <h3>{{this.name}}</h3>
        <p class="place-type">
          {{this.type}}
        </p>
        {{#if this.showDescription}}
          <p class="place-description">
            {{this.place.description}}
          </p>
        {{/if}}
      {{/if}}

      <div class="actions">
        <div class="save-button-wrapper">
          <button
            type="button"
            class={{if this.isSaved "btn btn-secondary" "btn btn-outline"}}
            {{on "click" this.toggleLists}}
          >
            <Icon
              @name="bookmark"
              @color={{if this.isSaved "currentColor" "var(--link-color)"}}
            />
            {{if this.isSaved "Saved" "Save"}}
          </button>

          {{#if this.showLists}}
            <PlaceListsManager
              @place={{this.saveablePlace}}
              @onClose={{this.closeLists}}
              @onEdit={{this.startEditing}}
              @isSaved={{this.isSaved}}
            />
          {{/if}}
        </div>

        {{#if this.showShareButton}}
          <div class="share-button-wrapper">
            <button
              type="button"
              class="btn btn-outline"
              aria-haspopup="menu"
              aria-expanded={{if this.showShareMenu "true" "false"}}
              {{on "click" this.share}}
            >
              <Icon @name="share" @color="var(--link-color)" />
              Share
            </button>

            {{#if this.showShareMenu}}
              <PlaceShareMenu
                @url={{this.marcoUrl}}
                @coordsText={{this.shareCoordsText}}
                @onClose={{this.closeShareMenu}}
              />
            {{/if}}
          </div>
        {{/if}}
      </div>

      <PlacePaymentMethods @tags={{this.tags}} />

      <div class="meta-info">

        {{#if this.cuisine}}
          <p class="content-with-icon">
            <Icon @name="fork-and-knife" @title="Cuisine" />
            <span>
              {{this.cuisine}}
            </span>
          </p>
        {{/if}}

        {{#if this.openingHours}}
          <p class="content-with-icon">
            <Icon @name="clock" @title="Opening hours" />
            <span>
              {{this.openingHours}}
            </span>
          </p>
        {{/if}}

        {{#if this.phone}}
          <p class="content-with-icon">
            <Icon @name="phone" @title="Phone" />
            <span>
              {{this.phone}}
            </span>
          </p>
        {{/if}}

        {{#if this.whatsapp}}
          <p class="content-with-icon">
            <Icon @name="whatsapp" @title="WhatsApp" />
            <span>
              {{this.whatsapp}}
            </span>
          </p>
        {{/if}}

        {{#if this.website}}
          <p class="content-with-icon">
            <Icon @name="globe" @title="Website" />
            <span>
              {{this.website}}
            </span>
          </p>
        {{/if}}

        {{#if this.email}}
          <p class="content-with-icon">
            <Icon @name="mail" @title="Email" />
            <span>
              {{this.email}}
            </span>
          </p>
        {{/if}}

        {{#if this.facebook}}
          <p class="content-with-icon">
            <Icon @name="facebook" @title="Facebook" />
            <span>
              <a
                href={{this.facebook.url}}
                target="_blank"
                rel="noopener noreferrer"
              >
                {{this.facebook.username}}
              </a>
            </span>
          </p>
        {{/if}}

        {{#if this.instagram}}
          <p class="content-with-icon">
            <Icon @name="instagram" @title="Instagram" />
            <span>
              <a
                href={{this.instagram.url}}
                target="_blank"
                rel="noopener noreferrer"
              >
                {{this.instagram.username}}
              </a>
            </span>
          </p>
        {{/if}}

        {{#if this.wikipediaUrl}}
          <p class="content-with-icon">
            <Icon @name="wikipedia" @title="Wikipedia" />
            <span>
              <a
                href={{this.wikipediaUrl}}
                target="_blank"
                rel="noopener noreferrer"
              >
                Wikipedia
              </a>
            </span>
          </p>
        {{/if}}

        {{#if this.showOperator}}
          <p class="content-with-icon">
            <Icon @name="briefcase" @title="Operator" />
            <span>
              {{this.operatorNames}}
              {{#if this.operatorWebsite}}
                <br />
                <a
                  href={{this.operatorWebsite}}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {{this.operatorWebsiteLabel}}
                </a>
              {{/if}}
              {{#if this.operatorWikidata}}
                <br />
                <a
                  href="https://www.wikidata.org/wiki/{{this.operatorWikidata}}"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Wikidata
                </a>
              {{/if}}
              {{#if this.operatorWikipedia}}
                <br />
                <a
                  href={{this.operatorWikipediaUrl}}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Wikipedia
                </a>
              {{/if}}
            </span>
          </p>
        {{/if}}

      </div>
      <div class="meta-info">

        {{#if this.address}}
          <p class="content-with-icon">
            <Icon @name="home" @title="Address" />
            <span>{{this.address}}</span>
          </p>
        {{/if}}

        <p class="content-with-icon">
          <Icon @name="map-pin" @title="Geo link" />
          <span>
            <a href={{this.geoLink}} target="_blank" rel="noopener noreferrer">
              {{this.visibleGeoLink}}
            </a>
          </span>
        </p>

        {{#if this.osmUrl}}
          <p class="content-with-icon">
            <Icon @name="map" />
            <span>
              <a href={{this.osmUrl}} target="_blank" rel="noopener noreferrer">
                OpenStreetMap
              </a>
            </span>
          </p>
        {{/if}}

        {{#if this.gmapsUrl}}
          <p class="content-with-icon">
            <Icon @name="map" />
            <span>
              <a
                href={{this.gmapsUrl}}
                target="_blank"
                rel="noopener noreferrer"
              >
                Google Maps
              </a>
            </span>
          </p>
        {{/if}}

      </div>

      {{#if this.place.osmId}}
        <div class="meta-info">
          {{#if this.hasPendingPhoto}}
            <div class="pending-photo-row">
              <PendingPhoto @onConfirm={{this.usePlaceForPendingPhoto}} />
            </div>
          {{else}}
            <p class="content-with-icon">
              <Icon @name="feather-camera" />
              <span>
                <button
                  type="button"
                  class="btn-link"
                  {{on "click" this.openPhotoUploadModal}}
                >
                  Add a photo
                </button>
              </span>
            </p>
          {{/if}}
          {{#if this.hasUntrustedContent}}
            <p class="content-with-icon">
              <Icon @name="shield" />
              <span>
                <button
                  type="button"
                  class="btn-link"
                  {{on "click" this.nostrData.toggleShowUntrustedContent}}
                >
                  Show
                  {{this.nostrData.untrustedContentCount}}
                  hidden photo{{if this.hasMultipleUntrusted "s" ""}}
                  (untrusted relays)
                </button>
              </span>
            </p>
          {{/if}}
        </div>
      {{else if this.hasPendingPhoto}}
        <div class="meta-info">
          <p class="content-with-icon">
            <Icon @name="feather-camera" />
            <span class="pending-photo-unsupported">
              Photos can only be added to OpenStreetMap places, so your selected
              photo can’t be attached to this private place.
            </span>
          </p>
        </div>
      {{/if}}
    </div>

    {{#if this.isPhotoUploadModalOpen}}
      <Modal
        @onClose={{this.closePhotoUploadModal}}
        @disableClose={{this.isPhotoUploadActive}}
      >
        <PlacePhotoUpload
          @place={{this.saveablePlace}}
          @initialFile={{this.initialUploadFile}}
          @onClose={{this.closePhotoUploadModal}}
          @onUploadStateChange={{this.handleUploadStateChange}}
          @onFileRemoved={{this.handleUploadFileRemoved}}
          @registerCloseGuard={{this.registerPhotoUploadCloseGuard}}
        />
      </Modal>
    {{/if}}

    {{#if this.isNostrConnectModalOpen}}
      <Modal @onClose={{this.closeNostrConnectModal}}>
        <NostrConnect @onConnect={{this.onNostrConnected}} />
      </Modal>
    {{/if}}

    {{#if this.isGalleryOpen}}
      <PhotoGallery
        @photos={{this.photos}}
        @selectedPhoto={{this.selectedGalleryPhoto}}
        @placeName={{this.name}}
        @onClose={{this.closeGallery}}
      />
    {{/if}}
  </template>
}
