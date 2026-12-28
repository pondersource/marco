import Service, { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

export default class MapUiService extends Service {
  @service nostrData;

  @tracked selectedPlace = null;
  @tracked isSearching = false;
  @tracked isCreating = false;
  @tracked creationCoordinates = null;
  @tracked returnToSearch = false;
  @tracked returnToRoute = null;
  @tracked profileFromActivity = false;
  @tracked currentCenter = null;
  @tracked currentBounds = null;
  @tracked currentZoom = null;
  @tracked searchBoxHasFocus = false;
  @tracked selectionOptions = {};
  @tracked preventNextZoom = false;
  @tracked searchResults = [];
  @tracked currentSearch = null;
  // The photo sequence the current search was run for (null for ordinary
  // searches). Kept separate from `currentSearch` because that object is passed
  // straight to the router as query params.
  @tracked currentSearchPhotoSeq = null;
  // True when the last search attempt failed, so the UI can offer a retry.
  @tracked searchFailed = false;
  @tracked loadingState = null;
  @tracked isSidebarVisible = false;
  @tracked isSidebarOpening = false;
  // Mobile bottom-sheet state. `sheetInsetPx` is how many pixels the sheet
  // currently covers from the bottom of the viewport, and `sheetSnapSeq` bumps
  // whenever a drag settles so the map can react once (not per frame).
  //
  // `sheetDetents` remembers the detent per sheet, keyed by sheet identity
  // (route name), so a sheet reopens at the size the user last dragged it to.
  // `sheetDetent` mirrors the interactive (top) sheet's current detent. Both
  // are intentionally NOT tracked: the modifier reads them while setting up to
  // restore the previous position, and reading a tracked value there would
  // re-run setup on every drag frame.
  @tracked sheetInsetPx = 0;
  @tracked sheetSnapSeq = 0;
  sheetDetents = {};
  sheetDetent = null;
  // The modifier that currently owns the covered-height signal. A plain field
  // so it is safe to write during render. Writes to sheetInsetPx/sheetSnapSeq
  // are gated on this owner so a stale modifier can never corrupt the value
  // (see the ownership-token note on the setters below).
  sheetInsetOwner = null;
  // The sheet identity (route name) the owner was claimed with, and whether it
  // has settled and published its inset yet. The Map reads these (outside
  // tracking) to tell the outgoing sheet from the incoming one when deciding
  // whether it can position a newly selected place. Plain fields for the same
  // reason as sheetInsetOwner.
  sheetInsetKey = null;
  sheetInsetReady = false;

  scrollPositions = {};

  @action
  saveScrollPosition(key, value) {
    this.scrollPositions[key] = value;
  }

  @action
  getScrollPosition(key) {
    return this.scrollPositions[key] || 0;
  }

  showSidebar() {
    if (!this.isSidebarVisible) {
      this.isSidebarVisible = true;
      this.isSidebarOpening = true;
      setTimeout(() => {
        this.isSidebarOpening = false;
      }, 250);
    }
  }

  hideSidebar() {
    this.isSidebarVisible = false;
    this.isSidebarOpening = false;
    this.resetSheet();
  }

  // --- Bottom-sheet covered-height signal ----------------------------------
  //
  // The Map reads sheetInsetPx during render, so the modifier must never write
  // it (or sheetSnapSeq) while a render is in progress. Instead the modifier
  // owns the slot and writes through an afterRender flush. Ownership makes the
  // result independent of the order in which a stale modifier's release and a
  // live modifier's flush land in the afterRender queue.

  claimSheetInset(owner, key = null) {
    this.sheetInsetOwner = owner;
    this.sheetInsetKey = key;
    // A fresh claim has not published a height yet; it becomes ready when it
    // first settles (snapSheetFor).
    this.sheetInsetReady = false;
  }

  setSheetInsetFor(owner, px) {
    if (owner !== this.sheetInsetOwner) return;
    const next = Math.max(0, Math.round(px));
    // Guard against no-op writes: this build's tracked setter invalidates even
    // when the value is unchanged, and the drag calls this per frame.
    if (next !== this.sheetInsetPx) {
      this.sheetInsetPx = next;
    }
  }

  snapSheetFor(owner) {
    if (owner !== this.sheetInsetOwner) return;
    // A settle means this owner has a real, published height.
    this.sheetInsetReady = true;
    this.sheetSnapSeq++;
  }

  releaseSheetInset(owner) {
    if (owner !== this.sheetInsetOwner) return;
    this.sheetInsetOwner = null;
    this.sheetInsetKey = null;
    this.sheetInsetReady = false;
    if (this.sheetInsetPx !== 0) {
      this.sheetInsetPx = 0;
    }
  }

  getSheetDetent(key) {
    return this.sheetDetents[key] ?? null;
  }

  // A null name forgets the sheet (used when a drag dismisses it), so the next
  // open falls back to the sheet's declared default.
  setSheetDetent(key, name) {
    if (key == null) return;
    if (name == null) {
      delete this.sheetDetents[key];
    } else {
      this.sheetDetents[key] = name;
    }
    this.sheetDetent = name ?? null;
  }

  resetSheet() {
    this.sheetInsetOwner = null;
    this.sheetInsetKey = null;
    this.sheetInsetReady = false;
    this.sheetInsetPx = 0;
    this.sheetDetents = {};
    this.sheetDetent = null;
  }

  selectPlace(place, options = {}) {
    this.selectedPlace = place;
    this.selectionOptions = options;
    this.nostrData.loadPhotosForPlace(place);
  }

  clearSelection() {
    this.selectedPlace = null;
    this.selectionOptions = {};
    this.preventNextZoom = false;
    this.nostrData.loadPhotosForPlace(null);
  }

  setSearchResults(results) {
    this.searchResults = results || [];
  }

  clearSearchResults() {
    this.searchResults = [];
    this.currentSearch = null;
    this.currentSearchPhotoSeq = null;
    this.searchFailed = false;
  }

  startSearch() {
    this.isSearching = true;
    this.isCreating = false;
    this.preventNextZoom = false;
    this.searchFailed = false;
  }

  stopSearch() {
    this.isSearching = false;
  }

  startCreating() {
    this.isCreating = true;
    this.isSearching = false;
  }

  stopCreating() {
    this.isCreating = false;
    this.creationCoordinates = null;
  }

  updateCreationCoordinates(lat, lon) {
    this.creationCoordinates = { lat, lon };
  }

  setSearchBoxFocus(isFocused) {
    this.searchBoxHasFocus = isFocused;
  }

  updateCenter(lat, lon) {
    this.currentCenter = { lat, lon };
  }

  updateZoom(zoom) {
    this.currentZoom = zoom;
  }

  updateBounds(bounds) {
    this.currentBounds = bounds;
  }

  startLoading(type, value) {
    this.loadingState = { type, value };
  }

  stopLoading(type = null, value = null) {
    // If no arguments provided, force stop (legacy/cleanup)
    if (!type && !value) {
      this.loadingState = null;
      return;
    }

    // Only clear if the current state matches the request
    // This prevents a previous search from clearing the state of a new search
    if (
      this.loadingState &&
      this.loadingState.type === type &&
      this.loadingState.value === value
    ) {
      this.loadingState = null;
    }
  }
}
