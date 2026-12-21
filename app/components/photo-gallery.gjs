import Component from '@glimmer/component';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import { service } from '@ember/service';
import { modifier } from 'ember-modifier';
import { task } from 'ember-concurrency';
import { EventFactory } from 'applesauce-core';
import { encodePointer } from 'applesauce-core/helpers/pointers';
import { withMarcoClientTag } from '../utils/client-tag';
import { copyText, toAbsoluteUrl } from '../utils/share';
import or from 'ember-truth-helpers/helpers/or';
import config from 'marco/config/environment';
import DropdownMenu from './dropdown-menu';
import PhotoCarousel from './photo-carousel';
import ZapPhotoModal from './zap-photo-modal';
import Icon from './icon';
import formatRelativeDate from '../helpers/format-relative-date';
import { formatRelativeDate as formatDateValue } from '../utils/format-text';

const MAX_NEVENT_RELAY_HINTS = 3;

const GalleryContent = <template>
  <div
    class="photo-gallery-overlay {{if @photoDescription 'has-description'}}"
    role="dialog"
    tabindex="-1"
    {{on "click" @handleBackgroundClick}}
    {{@bindKeyboard @handleKeydown}}
  >
    {{! template-lint-disable no-invalid-interactive }}
    <div
      class="photo-gallery-content"
      data-current-event-id={{@currentPhoto.eventId}}
    >
      <div class="photo-gallery-header">
        <div class="actions-btn-container">
          <DropdownMenu
            @iconSize={{24}}
            @triggerIcon={{@triggerIcon}}
            @iconColor="white"
            as |closeMenu|
          >
            {{#if @isWikipediaPhoto}}
              <a
                class="dropdown-item"
                href={{@photoSourceUrl}}
                target="_blank"
                rel="noopener noreferrer"
                {{on "click" closeMenu}}
              >View on Wikimedia Commons</a>
              {{#if @photoLicense}}
                {{#if @photoLicenseUrl}}
                  <a
                    class="dropdown-item"
                    href={{@photoLicenseUrl}}
                    target="_blank"
                    rel="noopener noreferrer"
                    {{on "click" closeMenu}}
                  >License: {{@photoLicense}}</a>
                {{else}}
                  <button class="dropdown-item" type="button" disabled>
                    License:
                    {{@photoLicense}}
                  </button>
                {{/if}}
              {{/if}}
            {{else}}
              <button
                class="dropdown-item"
                type="button"
                {{on "click" (fn @copyEventId closeMenu)}}
              >Copy photo event ID</button>
              <button
                class="dropdown-item"
                type="button"
                {{on "click" (fn @copyShareLink closeMenu)}}
              >Copy share link</button>
            {{/if}}
            {{#if @canZapPhoto}}
              <button
                class="dropdown-item"
                type="button"
                {{on "click" (fn @openZap closeMenu)}}
              >Zap this photo</button>
            {{/if}}
            {{#if @canDeletePhoto}}
              <button
                class="dropdown-item text-danger"
                type="button"
                {{on "click" (fn @deletePhoto closeMenu)}}
              >Delete Photo</button>
            {{/if}}
          </DropdownMenu>
        </div>

        {{#if @isWikipediaPhoto}}
          <div class="photo-gallery-uploader-info">
            <span class="photo-gallery-uploader-name">
              {{if @photoCredit @photoCredit "Wikimedia Commons"}}
            </span>
            {{#if (or @photoDateLabel @photoLicense)}}
              <span class="photo-gallery-uploader-date">
                {{#if @photoDateLabel}}
                  <span
                    class="photo-gallery-uploader-date-value"
                  >{{~@photoDateLabel~}}</span>
                  {{#if @photoLicense}}
                    <span class="photo-gallery-uploader-date-sep">·</span>
                  {{/if}}
                {{/if}}
                {{#if @photoLicense}}
                  <span class="photo-gallery-uploader-license">
                    {{#if @photoLicenseUrl}}
                      <a
                        href={{@photoLicenseUrl}}
                        target="_blank"
                        rel="noopener noreferrer"
                      >{{@photoLicense}}</a>
                    {{else}}
                      {{@photoLicense}}
                    {{/if}}
                  </span>
                {{/if}}
              </span>
            {{/if}}
          </div>
        {{else if (or @uploaderName @photoDate)}}
          <div class="photo-gallery-uploader-info">
            {{#if @uploaderName}}
              <span class="photo-gallery-uploader-name">{{@uploaderName}}</span>
            {{/if}}
            {{#if @photoDate}}
              <span class="photo-gallery-uploader-date">
                {{formatRelativeDate @photoDate utc=@photoDateUtc}}
              </span>
            {{/if}}
          </div>
        {{/if}}
      </div>

      <button
        type="button"
        class="close-btn btn-text"
        {{on "click" @handleClose}}
        aria-label="Close gallery"
        title="Close"
      >
        <Icon @name="x" @size={{24}} @color="white" />
      </button>

      <div class="main-photo-container">
        <PhotoCarousel
          @variant="gallery-main"
          @photos={{@photos}}
          @scrollToEventId={{@currentPhoto.eventId}}
          @onVisiblePhotoChange={{@handleVisiblePhotoChange}}
          @name={{@placeName}}
          @zoomResetKey={{@captionExpanded}}
        />
      </div>

      {{#if @photoDescription}}
        {{#if @captionClamped}}
          <button
            type="button"
            class="photo-gallery-description {{if @captionExpanded 'expanded'}}"
            aria-expanded={{if @captionExpanded "true" "false"}}
            {{@measureCaption @currentPhoto.eventId}}
            {{on "click" @toggleCaption}}
          >
            <span
              class="photo-gallery-description-text"
            >{{@photoDescription}}</span>
            <Icon
              class="photo-gallery-description-chevron"
              @name={{if @captionExpanded "chevron-down" "chevron-up"}}
              @size={{16}}
              @color="currentColor"
              aria-hidden="true"
            />
            <span class="visually-hidden">
              {{if
                @captionExpanded
                "Hide full photo description"
                "Show full photo description"
              }}
            </span>
          </button>
        {{else}}
          <p
            class="photo-gallery-description"
            {{@measureCaption @currentPhoto.eventId}}
          >
            <span
              class="photo-gallery-description-text"
            >{{@photoDescription}}</span>
          </p>
        {{/if}}
      {{/if}}

      <div class="thumbnail-strip-container">
        <PhotoCarousel
          @variant="gallery-thumbnails"
          @photos={{@photos}}
          @scrollToEventId={{@currentPhoto.eventId}}
          @onPhotoClick={{@selectPhoto}}
          @name={{@placeName}}
        />
      </div>
    </div>

    {{#if @zapModalOpen}}
      <ZapPhotoModal @photo={{@currentPhoto}} @onClose={{@closeZap}} />
    {{/if}}
  </div>
</template>;

export default class PhotoGallery extends Component {
  get isTesting() {
    return config.environment === 'test';
  }

  get destinationElement() {
    return document.getElementById('modal-portal') || document.body;
  }

  @service toast;
  @service nostrAuth;
  @service nostrData;
  @service nostrRelay;
  @service nostrZap;
  @service blossom;
  @service settings;

  // The focused photo. `parsePlacePhotos` rebuilds the photo objects on every
  // update, so identity is unstable — comparisons below go through `eventId`
  // instead. The referenced Nostr event is immutable, so a held object stays
  // valid even when a newer object for the same event replaces it.
  @tracked currentPhoto = this.args.selectedPhoto || this.args.photos?.[0];
  @tracked zapModalOpen = false;
  // Whether the photo description is folded out. Reset on every photo switch, so
  // a swipe never leaves the previous caption expanded.
  @tracked captionExpanded = false;
  // Whether the description is longer than the collapsed single line. Only then
  // is it a control; a caption that fits renders as plain text, with no chevron
  // and no tappable target.
  @tracked captionClamped = false;

  get triggerIcon() {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      return 'more-vertical';
    }
    return 'more-horizontal';
  }

  get isCreator() {
    return (
      this.currentPhoto?.pubkey &&
      this.nostrAuth.pubkey &&
      this.currentPhoto.pubkey === this.nostrAuth.pubkey
    );
  }

  get isWikipediaPhoto() {
    return this.currentPhoto?.source === 'wikipedia';
  }

  get photoCredit() {
    return this.currentPhoto?.credit || '';
  }

  get photoLicense() {
    return this.currentPhoto?.license || '';
  }

  get photoLicenseUrl() {
    return this.currentPhoto?.licenseUrl || '';
  }

  get photoSourceUrl() {
    return this.currentPhoto?.sourceUrl || '';
  }

  // A Wikipedia photo's date, as either a year or a day (never a time). `null`
  // when the Commons "Date" is absent or not parsable.
  get photoDateLabel() {
    const photo = this.currentPhoto;
    if (!photo) return null;
    if (photo.dateYear) return String(photo.dateYear);
    if (!photo.capturedAt) return null;
    return formatDateValue(photo.capturedAt, {
      utc: photo.capturedAtPrecision === 'day',
    });
  }

  get canDeletePhoto() {
    return (
      !this.isWikipediaPhoto &&
      this.isCreator &&
      this.settings.experimentalEnablePhotoDeletion === true
    );
  }

  get canZapPhoto() {
    return (
      !this.isWikipediaPhoto &&
      !this.isCreator &&
      this.nostrAuth.isConnected &&
      !!this.nostrZap.getLightningAddress(this.currentPhoto?.pubkey)
    );
  }

  get uploaderName() {
    const pubkey = this.currentPhoto?.pubkey;
    if (!pubkey) return null;
    const profile = this.nostrData.getProfile?.(pubkey);
    if (!profile) return null;
    return profile.displayName || profile.display_name || profile.name || null;
  }

  get photoDate() {
    const photo = this.currentPhoto;
    const ts =
      photo?.capturedAt || photo?.publishedAt || photo?.createdAt || null;
    return ts || null;
  }

  // A day-precision `captured_at` is anchored at midnight UTC, so its calendar
  // date must be rendered in UTC; exact (`second`) values are instants and
  // render in the viewer's local time.
  get photoDateUtc() {
    return this.currentPhoto?.capturedAtPrecision === 'day';
  }

  // The visible photo description: a Wikipedia photo's article caption or
  // Commons description (never the file-name fallback that `alt` carries for
  // screen readers), and a Nostr photo's `alt` tag.
  get photoDescription() {
    return this.currentPhoto?.description || '';
  }

  @action
  toggleCaption() {
    this.captionExpanded = !this.captionExpanded;
  }

  // Keeps the collapsed caption's overflow and its wrapped height in step with
  // the text. `--caption-full-height` is what the fold animates to, so it must be
  // the real height: animating `max-height` to a value far taller than the text
  // would finish in the first frame. The `eventId` argument re-runs this for each
  // photo; `resize` re-wraps the text at the new width.
  measureCaption = modifier((element, [eventId]) => {
    const measure = () => {
      // A resize listener can outlive the run it was added in by a frame; ignore
      // it once the focused photo has moved on.
      if (eventId !== this.currentPhoto?.eventId) return;

      const text = element.querySelector('.photo-gallery-description-text');
      if (!text) return;

      // Lift the clamp to read the height the text wants when wrapped.
      element.classList.add('is-measuring');
      const fullHeight = text.scrollHeight;
      element.classList.remove('is-measuring');
      element.style.setProperty('--caption-full-height', `${fullHeight}px`);

      // While expanded the text already wraps, so only the collapsed state can
      // tell whether it is truncated (and so whether the fold is worth offering).
      if (!element.classList.contains('expanded')) {
        this.captionClamped = text.scrollWidth > text.clientWidth + 1;
      }
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });

  bindKeyboard = modifier((element, [handler]) => {
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  });

  @action
  handleClose() {
    if (this.args.onClose) {
      this.args.onClose();
    }
  }

  @action
  handleBackgroundClick(e) {
    // Don't close if clicking on thumbnails, nav buttons, or the close button itself
    if (
      e.target.closest('.thumbnail-strip-container') ||
      e.target.closest('.carousel-nav-btn') ||
      e.target.closest('.close-btn') ||
      e.target.closest('.photo-gallery-header') ||
      e.target.closest('.photo-gallery-description') ||
      e.target.closest('.modal-overlay')
    ) {
      return;
    }

    this.handleClose();
  }

  // Every photo switch goes through here, so the caption fold state never leaks
  // from one photo to the next. Photos are compared by `eventId` because
  // `parsePlacePhotos` rebuilds the objects on every update.
  setCurrentPhoto(photo) {
    if (photo?.eventId !== this.currentPhoto?.eventId) {
      this.captionExpanded = false;
      this.captionClamped = false;
    }
    this.currentPhoto = photo;
  }

  @action
  selectPhoto(photo) {
    this.setCurrentPhoto(photo);
  }

  @action
  handleVisiblePhotoChange(photo) {
    this.setCurrentPhoto(photo);
  }

  @action
  handleKeydown(e) {
    if (!this.args.photos || this.args.photos.length === 0) return;

    if (e.key === 'Escape') {
      // Innermost first: an expanded description folds back before the gallery
      // itself closes.
      if (this.captionExpanded) {
        this.captionExpanded = false;
        return;
      }
      this.handleClose();
      return;
    }

    const currentIndex = this.args.photos.findIndex(
      (p) => p.eventId === this.currentPhoto?.eventId
    );
    if (currentIndex === -1) return;

    if (e.key === 'ArrowLeft' && currentIndex > 0) {
      this.setCurrentPhoto(this.args.photos[currentIndex - 1]);
    } else if (
      e.key === 'ArrowRight' &&
      currentIndex < this.args.photos.length - 1
    ) {
      this.setCurrentPhoto(this.args.photos[currentIndex + 1]);
    }
  }

  // Builds the most portable reference for the current photo: an `nevent1…`
  // with relay hints so other clients can resolve it, falling back to the raw
  // event id if encoding fails.
  buildEventReference() {
    const eventId = this.currentPhoto?.eventId;
    if (!eventId) return null;

    try {
      const nevent = encodePointer({
        id: eventId,
        relays: this.nostrData
          .getEventRelays(eventId)
          .slice(0, MAX_NEVENT_RELAY_HINTS),
        author: this.currentPhoto.pubkey,
        kind: 360,
      });
      if (nevent) return nevent;
    } catch (err) {
      console.warn('Failed to encode nevent, using raw event ID:', err);
    }

    return eventId;
  }

  @action
  async copyEventId(closeMenu, e) {
    e?.stopPropagation();
    const reference = this.buildEventReference();
    if (reference) {
      try {
        await copyText(reference);
        this.toast.show('Event ID copied to clipboard');
      } catch (err) {
        console.error('Failed to copy event ID:', err);
        this.toast.show('Failed to copy event ID');
      }
    }
    closeMenu();
  }

  @action
  async copyShareLink(closeMenu, e) {
    e?.stopPropagation();
    const reference = this.buildEventReference();
    if (reference) {
      try {
        await copyText(toAbsoluteUrl(`/e/${reference}`));
        this.toast.show('Share link copied to clipboard');
      } catch (err) {
        console.error('Failed to copy share link:', err);
        this.toast.show('Failed to copy share link');
      }
    }
    closeMenu();
  }

  @action
  openZap(closeMenu, e) {
    e?.stopPropagation();
    this.zapModalOpen = true;
    if (closeMenu) closeMenu();
  }

  @action
  closeZap() {
    this.zapModalOpen = false;
  }

  @action
  deletePhoto(closeMenu, e) {
    e?.stopPropagation();
    if (closeMenu) closeMenu();
    if (
      !confirm(
        'Are you sure you want to delete this photo? This cannot be undone.'
      )
    ) {
      return;
    }
    this.deletePhotoTask.perform();
  }

  deletePhotoTask = task(async () => {
    // Hold the photo for the duration of the task: `args.photos` may drop the
    // event once the kind 5 is added to the store below.
    const photo = this.currentPhoto;
    const deletedEventId = photo.eventId;
    const deletedIndex =
      this.args.photos?.findIndex((p) => p.eventId === deletedEventId) ?? -1;

    try {
      // Publish Nostr kind: 5 deletion event first so we don't end up with dead blossom links on a failure
      const tags = [['e', deletedEventId]];

      if (photo.placeIdentifier) {
        tags.push(['i', photo.placeIdentifier]);
      }

      const event = await withMarcoClientTag(
        EventFactory.fromKind(5)
          .content('Deleted photo')
          .modifyPublicTags(() => tags)
      )
        .as(this.nostrAuth.signer)
        .sign();
      const responses = await this.nostrRelay.publish(
        this.nostrData.activeWriteRelays,
        event
      );
      this.nostrData.recordPublishResult(event.id, responses);
      if (!responses?.some((res) => res.ok)) {
        throw new Error('Failed to publish deletion event.');
      }

      // Remove from local store by adding the kind 5 to it
      this.nostrData.store.add(event);

      // Now that the event is published, try to delete from Blossom.
      // Prefer the event's `x` hashes (primary + derived images); fall back
      // to extracting them from the URLs for legacy events without `x`.
      const hashRegex = /[0-9a-f]{64}/i;
      const hashes =
        photo.hashes?.length > 0
          ? photo.hashes
          : [photo.url, photo.thumbUrl]
              .map((url) => url?.match(hashRegex)?.[0])
              .filter(Boolean);

      for (const hash of new Set(hashes)) {
        try {
          await this.blossom.delete(hash);
        } catch (e) {
          console.warn(`Failed to delete blob ${hash} from blossom:`, e);
        }
      }

      this.toast.show('Photo deleted successfully');

      // Navigate to the next remaining photo, or close the gallery if none
      // left. `this.args.photos` may be stale until Glimmer re-renders, so
      // filter locally.
      const remaining = (this.args.photos || []).filter(
        (p) => p.eventId !== deletedEventId
      );
      if (remaining.length === 0) {
        this.handleClose();
      } else {
        this.setCurrentPhoto(
          remaining[Math.min(deletedIndex, remaining.length - 1)]
        );
      }
    } catch (e) {
      console.error('Failed to delete photo:', e);
      this.toast.show('Failed to delete photo: ' + e.message);
    }
  });

  <template>
    {{#if this.isTesting}}
      <GalleryContent
        @handleBackgroundClick={{this.handleBackgroundClick}}
        @bindKeyboard={{this.bindKeyboard}}
        @handleKeydown={{this.handleKeydown}}
        @copyEventId={{this.copyEventId}}
        @copyShareLink={{this.copyShareLink}}
        @canDeletePhoto={{this.canDeletePhoto}}
        @deletePhoto={{this.deletePhoto}}
        @handleClose={{this.handleClose}}
        @photos={{@photos}}
        @currentPhoto={{this.currentPhoto}}
        @handleVisiblePhotoChange={{this.handleVisiblePhotoChange}}
        @placeName={{@placeName}}
        @selectPhoto={{this.selectPhoto}}
        @uploaderName={{this.uploaderName}}
        @photoDate={{this.photoDate}}
        @photoDateUtc={{this.photoDateUtc}}
        @isWikipediaPhoto={{this.isWikipediaPhoto}}
        @photoCredit={{this.photoCredit}}
        @photoLicense={{this.photoLicense}}
        @photoLicenseUrl={{this.photoLicenseUrl}}
        @photoSourceUrl={{this.photoSourceUrl}}
        @photoDateLabel={{this.photoDateLabel}}
        @triggerIcon={{this.triggerIcon}}
        @openZap={{this.openZap}}
        @closeZap={{this.closeZap}}
        @zapModalOpen={{this.zapModalOpen}}
        @canZapPhoto={{this.canZapPhoto}}
        @photoDescription={{this.photoDescription}}
        @captionExpanded={{this.captionExpanded}}
        @captionClamped={{this.captionClamped}}
        @toggleCaption={{this.toggleCaption}}
        @measureCaption={{this.measureCaption}}
      />
    {{else}}
      {{#in-element this.destinationElement}}
        <GalleryContent
          @handleBackgroundClick={{this.handleBackgroundClick}}
          @bindKeyboard={{this.bindKeyboard}}
          @handleKeydown={{this.handleKeydown}}
          @copyEventId={{this.copyEventId}}
          @copyShareLink={{this.copyShareLink}}
          @canDeletePhoto={{this.canDeletePhoto}}
          @deletePhoto={{this.deletePhoto}}
          @handleClose={{this.handleClose}}
          @photos={{@photos}}
          @currentPhoto={{this.currentPhoto}}
          @handleVisiblePhotoChange={{this.handleVisiblePhotoChange}}
          @placeName={{@placeName}}
          @selectPhoto={{this.selectPhoto}}
          @uploaderName={{this.uploaderName}}
          @photoDate={{this.photoDate}}
          @photoDateUtc={{this.photoDateUtc}}
          @isWikipediaPhoto={{this.isWikipediaPhoto}}
          @photoCredit={{this.photoCredit}}
          @photoLicense={{this.photoLicense}}
          @photoLicenseUrl={{this.photoLicenseUrl}}
          @photoSourceUrl={{this.photoSourceUrl}}
          @photoDateLabel={{this.photoDateLabel}}
          @triggerIcon={{this.triggerIcon}}
          @openZap={{this.openZap}}
          @closeZap={{this.closeZap}}
          @zapModalOpen={{this.zapModalOpen}}
          @canZapPhoto={{this.canZapPhoto}}
          @photoDescription={{this.photoDescription}}
          @captionExpanded={{this.captionExpanded}}
          @captionClamped={{this.captionClamped}}
          @toggleCaption={{this.toggleCaption}}
          @measureCaption={{this.measureCaption}}
        />
      {{/in-element}}
    {{/if}}
  </template>
}
