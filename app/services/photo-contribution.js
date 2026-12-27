import Service, { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';

/**
 * In-memory state for the "photo-first" contribution flow.
 *
 * A user picks a photo; we read its GPS location locally and keep the file
 * around while they look for the matching place. Nothing here is persisted —
 * no localStorage, no RemoteStorage — so a page refresh (or a completed /
 * cancelled contribution) always starts clean. The only OS-level resource we
 * hold is the preview object URL, which is always released.
 *
 * This service also owns the shared "select a photo and start its search" logic
 * used by both the header entry point and the pending-photo panel, so the two
 * can never drift apart.
 */
export default class PhotoContributionService extends Service {
  @service photoExif;
  @service router;
  @service mapUi;
  @service toast;

  /** The selected photo file, or null when no contribution is in progress. */
  @tracked file = null;
  /** Object URL for the pending photo's thumbnail preview. */
  @tracked previewUrl = null;
  /** `{ lat, lon }` read from the photo's EXIF GPS, or null. */
  @tracked location = null;
  /** True while the GPS location is being extracted. */
  @tracked isReadingLocation = false;
  /** True once extraction finished without a usable location. */
  @tracked locationError = false;
  /**
   * Bumped whenever a new photo is selected. Lets route-driven searches notice
   * that the location may have changed even though it is never in the URL.
   */
  @tracked locationSeq = 0;
  /** Validation error for the last selection (e.g. not an image). */
  @tracked error = '';

  /**
   * Monotonic token identifying the latest selection. A newer selection, a
   * cancel, or a completed contribution invalidates any in-flight GPS read so a
   * slow extraction can never drive a stale navigation or toast.
   */
  _selectionToken = 0;

  get hasPendingPhoto() {
    return Boolean(this.file);
  }

  get hasLocation() {
    return Boolean(this.location);
  }

  isCurrentSelection(token) {
    return this._selectionToken === token;
  }

  /**
   * Selects (or replaces) the pending photo and extracts its GPS location.
   *
   * @param {File|Blob} file
   * @returns {Promise<'located'|'no-location'|'invalid'|'superseded'>}
   */
  async select(file) {
    if (!file || !file.type?.startsWith('image/')) {
      // Keep whatever photo was already pending (and any in-flight read for it)
      // so an accidental bad pick neither discards the user's choice nor leaves
      // the panel stuck on "reading".
      this.error = 'Please select a valid image file.';
      return 'invalid';
    }

    const token = ++this._selectionToken;

    this.error = '';
    this.releasePreview();

    this.file = file;
    this.previewUrl = URL.createObjectURL(file);
    this.location = null;
    this.locationError = false;
    this.isReadingLocation = true;
    this.locationSeq++;

    const location = await this.photoExif.readLocation(file).catch(() => null);

    // A slow read must never overwrite a newer selection (or a cancellation).
    if (!this.isCurrentSelection(token) || this.file !== file) {
      return 'superseded';
    }

    this.location = location;
    this.locationError = !location;
    this.isReadingLocation = false;
    this.locationSeq++;

    return location ? 'located' : 'no-location';
  }

  /**
   * Shared by the header button and the pending panel's Replace action: select a
   * photo, report invalid choices distinctly, and (re)run the search for it.
   *
   * @param {File|Blob} file
   * @returns {Promise<'located'|'no-location'|'invalid'|'superseded'>}
   */
  async choose(file) {
    const status = await this.select(file);

    if (status === 'superseded') return status;
    if (status === 'invalid') {
      this.toast.show(this.error);
      return status;
    }
    if (status === 'no-location') {
      this.toast.show(
        'No location found in this photo. Find the place manually.'
      );
    }

    this.startSearch();
    return status;
  }

  /**
   * Moves to (or refreshes) the search route for the current selection.
   *
   * The photo's coordinates stay in memory; the URL only carries the search
   * mode. A stale `selected` query param is cleared so the search controller
   * can never auto-jump to a place. Replacing a photo re-runs the search even
   * when the route and its params are unchanged.
   */
  startSearch() {
    const target = this.hasLocation
      ? { category: 'nearby', q: null, lat: null, lon: null, selected: null }
      : { q: null, category: null, lat: null, lon: null, selected: null };

    this.mapUi.clearSearchResults();

    if (this.router.currentRouteName !== 'search') {
      this.router.transitionTo('search', { queryParams: target });
      return;
    }

    const current = this.router.currentRoute?.queryParams || {};
    const sameParams =
      (current.category ?? null) === (target.category ?? null) &&
      !current.q &&
      !current.lat &&
      !current.lon &&
      !current.selected;

    if (sameParams) {
      this.router.refresh();
    } else {
      this.router.transitionTo('search', { queryParams: target });
    }
  }

  /** Discards the pending photo and all of its temporary state. */
  cancel() {
    // Invalidate an in-flight read so it cannot navigate or toast afterwards.
    this._selectionToken++;
    this.releasePreview();
    this.file = null;
    this.location = null;
    this.locationError = false;
    this.isReadingLocation = false;
    this.error = '';
    this.locationSeq++;
  }

  /** Called once the pending photo has been published with a place. */
  complete() {
    this.cancel();
  }

  /** Releases the preview object URL without touching any other state. */
  releasePreview() {
    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = null;
    }
  }

  willDestroy() {
    super.willDestroy(...arguments);
    this.releasePreview();
  }
}
