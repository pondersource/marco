import Service, { service } from '@ember/service';
import RemoteStorage from 'remotestoragejs';
import { withChanges } from '@pondersource/rs-apps';
import storageApiKeys from '../config/storage-providers';
import { configureProviderRedirects } from '../utils/provider-redirects';
import Places from '@remotestorage/module-places';
import Widget from 'remotestorage-widget';
import { tracked } from '@glimmer/tracking';
import { getGeohashPrefixesInBbox } from '../utils/geohash-coverage';
import { hasCoordinates } from '../utils/geo';
import { action } from '@ember/object';
import { debounceTask } from 'ember-lifeline';
import Geohash from 'latlon-geohash';
import { getLocalizedName } from '../utils/osm';

// Shown while the storage has no lists. They are only written once we know that
// it has none, or when the user puts a place on one of them.
const PLACEHOLDER_LISTS = [
  { id: 'to-go', title: 'Want to go', color: '#2e9e4f' },
  { id: 'to-do', title: 'To do', color: '#2a7fff' },
].map((list) => ({ ...list, placeRefs: [], isPlaceholder: true }));

// The parts of a place that only the user changes. Everything else comes from
// OpenStreetMap or is filled in by the app.
function hasSameUserFields(a, b) {
  return (
    (a?.title || '') === (b?.title || '') &&
    (a?.description || '') === (b?.description || '')
  );
}

export default class StorageService extends Service {
  @service osm;
  @service toast;
  rs;
  widget;
  @tracked placesInView = [];
  @tracked savedPlaces = [];
  @tracked loadedPrefixes = [];
  @tracked currentBbox = null;
  @tracked lists = [];
  @tracked version = 0; // Shared version tracker for bookmarks
  @tracked initialSyncDone = false;
  @tracked connected = false;
  @tracked userAddress = null;
  @tracked isWidgetOpen = false;
  // Changes of the user that lost from a version on the storage.
  @tracked conflicts = [];
  isNewConnection = true;
  // Whether a sync has completed since connecting. Until then, lists that we
  // can't find may still exist on the storage.
  _hasSynced = false;

  // Place writes that are currently in flight, keyed by a stable identity.
  // Two operations on the same still-unsaved place share one write so we never
  // create duplicate places.
  _placeWrites = new Map();
  // Serializes every mutation that touches list objects. The storage module
  // reads a whole list, mutates it and writes it back, so concurrent mutations
  // would otherwise overwrite each other.
  _listWriteQueue = Promise.resolve();
  // Monotonic token used to drop stale list loads that resolve out of order.
  _listsLoadToken = 0;

  constructor() {
    super(...arguments);

    this.checkInitialConnectionState();

    const sdk = new URL('atomic-sdk/index.mjs', document.baseURI);
    RemoteStorage.Atomic.loadSDK = () => import(/* @vite-ignore */ sdk.href);
    this.rs = new RemoteStorage({
      modules: [withChanges(Places, 'onChange', '')],
    });

    this.rs.setApiKeys(storageApiKeys);

    configureProviderRedirects(this.rs);
    this.rs.access.claim('places', 'rw');
    this.rs.caching.enable('/places/');

    window.remoteStorage = this.rs;

    this.widget = new Widget(this.rs, {
      solidProviders: { allowAnyProvider: true },
      leaveOpen: true,
      skipInitial: true,
    });
    // Attach after feature initialization: Solid can discover pods before
    // rs.js is ready to replay that pending condition to the widget.
    const revealPodSelection = () => this.showConnectWidget();
    this.rs.on('features-loaded', () => {
      this.rs.removeEventListener('pod-not-selected', revealPodSelection);
      this.rs.on('pod-not-selected', revealPodSelection);
      // The widget finishes an LWS login, and rs.js waits for it, so attach it
      // when the login page sends the user back.
      if (RemoteStorage.LWS?.isRedirect(window.location.href)) {
        this.showConnectWidget();
      }
    });

    this.rs.on('ready', () => {
      // console.debug('[rs] client ready');
    });

    this.rs.on('error', (error) => {
      if (!error) return;
      console.info('[rs] Error —', `${error.name}: ${error.message}`);
      if (error.name === 'Unauthorized') {
        this.showConnectWidget();
      }
    });

    this.rs.on('connected', () => {
      this.connected = true;
      this.userAddress = this.rs.remote.userAddress;
      this.initialSyncDone = false;
      this._hasSynced = false;

      if (this.isNewConnection) {
        this.toast.show('Remote storage connected', 3000);
        this.isNewConnection = false;
      }

      this.loadLists();
    });

    this.rs.on('not-connected', () => {
      this.initialSyncDone = true;
      this.loadLists();
    });

    this.rs.on('disconnected', () => {
      this.connected = false;
      this.userAddress = null;
      this.placesInView = [];
      this.savedPlaces = [];
      this.loadedPrefixes = [];
      this.lists = [];
      this.conflicts = [];
      this.initialSyncDone = false;
      this._hasSynced = false;
      this.isNewConnection = true;
    });

    this.rs.on('sync-done', (result) => {
      // console.debug('[rs] sync done:', result);
      const isFirst = !this.initialSyncDone;
      const isFirstCompleted = !this._hasSynced && result?.completed === true;
      this.initialSyncDone = true;
      this._hasSynced ||= isFirstCompleted;
      if (isFirst || isFirstCompleted) this.loadLists();
    });

    this.rs.places.onChange((event) => {
      // console.debug(event);
      if (event.relativePath.startsWith('_lists/')) {
        if (event.origin === 'conflict') this.reportListConflict(event);
        this.loadLists();
      } else {
        this.handlePlaceChange(event);
        if (event.origin === 'conflict') this.reportPlaceConflict(event);
        debounceTask(this, 'reloadCurrentView', 200);
      }
    });
  }

  checkInitialConnectionState() {
    this.isNewConnection = true;
    try {
      if (window.localStorage) {
        const keys = [
          'remotestorage:wireclient',
          'remotestorage:dropbox',
          'remotestorage:googledrive',
        ];
        for (const key of keys) {
          const data = window.localStorage.getItem(key);
          if (data) {
            const parsed = JSON.parse(data);
            if (parsed && parsed.token) {
              this.isNewConnection = false;
              break;
            }
          }
        }
      }
    } catch (e) {
      console.warn('Failed to check localStorage for existing connection:', e);
    }
  }

  handlePlaceChange(event) {
    const { newValue, relativePath } = event;

    // Extract ID from path (structure: <2-char>/<2-char>/<id>)
    const pathParts = relativePath.split('/');
    const id = pathParts[pathParts.length - 1];

    if (!newValue) {
      // Deletion
      this.savedPlaces = this.savedPlaces.filter((p) => p.id !== id);
      this.placesInView = this.placesInView.filter((p) => p.id !== id);
    } else {
      // Add or Update
      // Ensure the object has the ID (it should)
      const place = { ...newValue, id };
      place._listIds = this.lists
        .filter((list) => list.placeRefs?.some((ref) => ref.id === id))
        .map((list) => list.id);

      // Update existing or add new
      const index = this.savedPlaces.findIndex((p) => p.id === id);
      if (index !== -1) {
        // Replace
        const newPlaces = [...this.savedPlaces];
        newPlaces[index] = place;
        this.savedPlaces = newPlaces;
      } else {
        // Add
        this.savedPlaces = [...this.savedPlaces, place];
      }

      // Places outside the current view are not reloaded, so replace it here.
      if (this.placesInView.some((p) => p.id === id)) {
        this.placesInView = this.placesInView.map((p) =>
          p.id === id ? place : p
        );
      }
    }
  }

  // Another device changed the same place, and the storage has that version.
  // Tells the user, unless only data that Marco updates by itself was lost.
  reportPlaceConflict({ relativePath, oldValue, newValue, lastCommonValue }) {
    const id = relativePath.split('/').pop();

    if (!oldValue) {
      if (!newValue) return;
      this.addConflict({
        id,
        message: `“${newValue.title}” was changed on another device after you removed it here. That version is shown now.`,
        action: 'Remove it again',
        restore: () => this.removePlace({ ...newValue, id }),
      });
      return;
    }

    if (lastCommonValue && hasSameUserFields(oldValue, lastCommonValue)) return;

    if (!newValue) {
      this.addConflict({
        id,
        message: `“${oldValue.title}” was removed on another device.`,
        restore: () => this.storePlace({ ...oldValue, id }),
      });
    } else if (!hasSameUserFields(oldValue, newValue)) {
      const { title, description } = oldValue;
      this.addConflict({
        id,
        message: `“${title}” was also changed on another device. That version is shown now.`,
        // Keeps newer map data, and works if the place is gone by now.
        restore: () =>
          this.storePlace({
            ...(this.savedPlaces.find((p) => p.id === id) || oldValue),
            title,
            description,
          }),
      });
    }
  }

  // The same for a list. The user's version is the current list with the places
  // that the user added and removed, so nothing from the other device is lost.
  reportListConflict({ relativePath, oldValue, newValue, lastCommonValue }) {
    if (!oldValue) return;

    const id = relativePath.split('/').pop();
    const has = (list, ref) => !!list?.placeRefs?.some((r) => r.id === ref.id);
    const stillSaved = (ref) => this.savedPlaces.some((p) => p.id === ref.id);

    const mine = (oldValue.placeRefs || []).filter(stillSaved);
    const added = mine.filter(
      (ref) => !has(lastCommonValue, ref) && !has(newValue, ref)
    );
    const removed = (lastCommonValue?.placeRefs || [])
      .filter(stillSaved)
      .filter((ref) => !has(oldValue, ref) && has(newValue, ref));
    if (!added.length && !removed.length) return;

    this.addConflict({
      id: `list:${id}`,
      message: `The list “${oldValue.title}” was also changed on another device. That version is shown now.`,
      restore: async () => {
        await this._runExclusive(async () => {
          const { lists } = this.places;
          if (!newValue) {
            await lists.create(id, oldValue.title, oldValue.color);
          }
          for (const ref of newValue ? added : mine) {
            await lists.addPlace(id, ref.id, ref.geohash);
          }
          for (const ref of removed) await lists.removePlace(id, ref.id);
        });
        await this.syncListsAfterWrite();
      },
    });
  }

  addConflict(conflict) {
    this.conflicts = [
      ...this.conflicts.filter((c) => c.id !== conflict.id),
      { action: 'Use my version', ...conflict },
    ];
  }

  @action
  dismissConflict({ id }) {
    if (this.conflicts.some((c) => c.id === id)) {
      this.conflicts = this.conflicts.filter((c) => c.id !== id);
    }
  }

  @action
  async restoreMyVersion(conflict) {
    try {
      await conflict.restore();
      this.dismissConflict(conflict);
      this.notifyChange();
    } catch (e) {
      console.error('Failed to restore the version of this device:', e);
      this.toast.show("Couldn't bring back your version. Please try again.");
    }
  }

  get places() {
    return this.rs.places;
  }

  notifyChange() {
    this.version++;
    debounceTask(this, 'reloadCurrentView', 200);
  }

  reloadCurrentView() {
    if (!this.currentBbox) return;

    // Recalculate prefixes for the current view
    const required = getGeohashPrefixesInBbox(this.currentBbox);
    console.debug('Reloading view due to changes, prefixes:', required);

    // Force load these prefixes (bypassing the 'already loaded' check in loadPlacesInBounds)
    this.loadAllPlaces(required);
  }

  // Safe variant used by event handlers: never rejects, so a storage error
  // can't surface as an unhandled rejection.
  async loadLists() {
    try {
      await this.refreshLists();
    } catch (e) {
      console.error('Failed to load lists:', e);
    }
  }

  // Loads the lists and updates the tracked state. Callers that need to know
  // whether the refresh succeeded can await this directly; it rethrows.
  async refreshLists() {
    if (!this.places || !this.places.lists) {
      // Module not ready yet; keep whatever we already have.
      return this.lists;
    }

    const token = ++this._listsLoadToken;

    let lists = await this.loadStoredLists();

    if (
      this._hasSynced &&
      this.rs.remote?.online !== false &&
      PLACEHOLDER_LISTS.some(({ id }) => !lists.some((l) => l.id === id))
    ) {
      try {
        // Asks the storage for each list and only creates the missing ones.
        await this._runExclusive(() => this.places.lists.initDefaults());
        lists = await this.loadStoredLists();
      } catch (e) {
        console.error('Failed to create the default lists:', e);
        this._hasSynced = false; // Try again after the next sync.
      }
    }

    // A newer refresh started while we were loading: never let an older
    // response overwrite fresher state.
    if (token !== this._listsLoadToken) {
      return this.lists;
    }

    this.lists = (lists.length ? lists : PLACEHOLDER_LISTS).map((list) =>
      this.decorateList(list)
    );
    this.refreshPlaceListAssociations();
    return this.lists;
  }

  async loadStoredLists() {
    const lists = await this.places.lists.getAll();
    return (lists || []).filter((list) => list?.id);
  }

  // Hardcoded icons for the default lists (in-memory only).
  decorateList(list) {
    if (list.id === 'to-go') return { ...list, icon: 'bookmark' };
    if (list.id === 'to-do') return { ...list, icon: 'check-square' };
    return list;
  }

  // Picks up the confirmed list write and refreshes the UI state. The write has
  // already succeeded at this point, so a refresh failure must never turn a
  // successful operation into a reported failure. The storage change event
  // will retry the refresh in the background.
  async syncListsAfterWrite() {
    try {
      await this.refreshLists();
    } catch (e) {
      console.error('Storage write succeeded, but refreshing lists failed:', e);
    }
  }

  // Runs `task` exclusively, so list mutations can't interleave and lose
  // updates. Returns the task's result (including its rejection).
  _runExclusive(task) {
    const result = this._listWriteQueue.then(() => task());
    // Keep the queue alive even when the task rejects.
    this._listWriteQueue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  refreshPlaceListAssociations() {
    // 1. Build an index of PlaceID -> ListID[]
    const placeToListMap = new Map();

    this.lists.forEach((list) => {
      if (list.placeRefs && Array.isArray(list.placeRefs)) {
        list.placeRefs.forEach((ref) => {
          if (!ref.id) return;
          if (!placeToListMap.has(ref.id)) {
            placeToListMap.set(ref.id, []);
          }
          placeToListMap.get(ref.id).push(list.id);
        });
      }
    });

    // 2. Helper to attach lists to a place object
    const attachLists = (place) => {
      const listIds = placeToListMap.get(place.id) || [];
      // Assign directly to object property (non-tracked mutation is fine as we trigger updates below)
      place._listIds = listIds;
      return place;
    };

    // 3. Update savedPlaces
    this.savedPlaces = this.savedPlaces.map((p) => attachLists({ ...p }));

    // 4. Update placesInView
    this.placesInView = this.placesInView.map((p) => attachLists({ ...p }));
  }

  async togglePlaceList(place, listId, shouldBeInList) {
    if (!place || !listId) return null;

    return shouldBeInList
      ? this.addPlaceToList(place, listId)
      : this.removePlaceFromList(place, listId);
  }

  // Adds a place to a list, creating the place first if it isn't saved yet.
  //
  // Failure handling: if saving the place fails, no list write happens. If the
  // list write fails afterwards, the place stays saved (we deliberately don't
  // roll it back) and the thrown error is tagged with `placeSaved: true` so the
  // UI can tell the user what actually happened.
  async addPlaceToList(place, listId) {
    const savedPlace = await this.ensureSaved(place);

    if (!savedPlace || !savedPlace.id || !savedPlace.geohash) {
      const error = new Error('The place could not be saved');
      error.placeSaved = false;
      throw error;
    }

    try {
      await this._runExclusive(async () => {
        if (this.lists.find((l) => l.id === listId)?.isPlaceholder) {
          await this.places.lists.initDefaults();
        }
        await this.places.lists.addPlace(
          listId,
          savedPlace.id,
          savedPlace.geohash
        );
      });
    } catch (e) {
      const error = new Error(
        e?.message || 'Failed to add the place to the list'
      );
      error.placeSaved = true; // The place exists; only the list write failed.
      error.cause = e;
      throw error;
    }

    await this.syncListsAfterWrite();

    // Return the canonical, up-to-date place.
    return this.findPlaceById(savedPlace.id) || savedPlace;
  }

  async removePlaceFromList(place, listId) {
    const savedPlace = this.findSavedPlace(place);
    if (!savedPlace || !savedPlace.id) {
      // Nothing saved to remove from a list.
      return null;
    }

    try {
      await this._runExclusive(() =>
        this.places.lists.removePlace(listId, savedPlace.id)
      );
    } catch (e) {
      const error = new Error(
        e?.message || 'Failed to remove the place from the list'
      );
      error.placeSaved = true;
      error.cause = e;
      throw error;
    }

    await this.syncListsAfterWrite();

    return this.findPlaceById(savedPlace.id) || savedPlace;
  }

  // Returns the stored place matching the given (possibly unsaved) place, if
  // there is one. Matches by internal id first, then by OSM id + type.
  findSavedPlace(place) {
    if (!place) return undefined;

    if (place.id) {
      const byId = this.findPlaceById(place.id);
      if (byId) return byId;
    }

    if (place.osmId) {
      return this.savedPlaces.find(
        (p) =>
          String(p.osmId) === String(place.osmId) &&
          (!place.osmType || !p.osmType || p.osmType === place.osmType)
      );
    }

    return undefined;
  }

  // Stable key for a place's identity, used to deduplicate concurrent writes.
  placeIdentityKey(place) {
    if (!place) return null;
    if (place.id) return `id:${place.id}`;
    if (place.osmId) return `osm:${place.osmType || ''}:${place.osmId}`;
    if (typeof place.lat === 'number' && typeof place.lon === 'number') {
      return `geo:${place.lat.toFixed(6)},${place.lon.toFixed(6)}`;
    }
    return null;
  }

  // Ensures the place exists in storage, creating it exactly once even when
  // several operations race on the same unsaved place. Returns the saved place.
  async ensureSaved(place) {
    if (!place) return null;

    const existing = this.findSavedPlace(place);
    if (existing) return existing;

    // A place that already carries both an id and a geohash is already stored,
    // even if it isn't in our in-memory lists (yet). Never create a duplicate.
    if (place.id && place.geohash) return place;

    const key = this.placeIdentityKey(place);

    if (key) {
      const inFlight = this._placeWrites.get(key);
      if (inFlight) return inFlight;
    }

    const write = this.storePlace(place);

    if (key) {
      this._placeWrites.set(key, write);
      const cleanup = () => {
        if (this._placeWrites.get(key) === write) {
          this._placeWrites.delete(key);
        }
      };
      // Clean up on both success and failure (a rejected handler here would
      // otherwise become an unhandled rejection).
      write.then(cleanup, cleanup);
    }

    return await write;
  }

  async getPlacesInList(listId) {
    if (!this.places || !this.places.lists) return [];
    return this.places.lists.getPlaces(listId);
  }

  async loadPlacesInBounds(bbox) {
    // 1. Calculate required prefixes
    const requiredPrefixes = getGeohashPrefixesInBbox(bbox);

    // 2. Filter out prefixes we've already loaded
    const missingPrefixes = requiredPrefixes.filter(
      (p) => !this.loadedPrefixes.includes(p)
    );

    if (missingPrefixes.length === 0) {
      return;
    }

    console.debug('Loading new prefixes:', missingPrefixes);

    // 3. Load places for only the new prefixes
    await this.loadAllPlaces(missingPrefixes);

    // 4. Update our tracked list of loaded prefixes
    this.loadedPrefixes = [...this.loadedPrefixes, ...missingPrefixes];
    this.currentBbox = bbox;
  }

  async loadAllPlaces(prefixes = null) {
    try {
      // If prefixes is null, it loads everything (recursive scan).
      // If prefixes is an array ['w1q7'], it loads just that sector.
      const places = await this.places.getPlaces(prefixes);

      if (places && Array.isArray(places)) {
        if (prefixes) {
          // Identify existing places that belong to the reloaded prefixes and remove them
          const prefixSet = new Set(prefixes);

          const keptPlaces = this.placesInView.filter((place) => {
            if (!hasCoordinates(place.lat, place.lon)) return false;
            try {
              // Calculate 4-char geohash for the existing place
              const hash = Geohash.encode(place.lat, place.lon, 4);
              // If the hash is in the set of reloaded prefixes, we discard the old version
              // (because the 'places' array contains the authoritative new state for this prefix)
              return !prefixSet.has(hash);
            } catch {
              return true; // Keep malformed/unknown places safe
            }
          });

          // Merge the kept places (from other areas) with the fresh places (from these areas)
          this.placesInView = [...keptPlaces, ...places];
        } else {
          // Full reload
          this.placesInView = places;
        }
        // Refresh list associations
        this.refreshPlaceListAssociations();
      } else {
        if (!prefixes) this.placesInView = [];
      }
      console.debug('Loaded saved places:', this.placesInView.length);
    } catch (e) {
      console.error('Failed to load places:', e);
    }
  }

  findPlaceById(id) {
    if (!id) return undefined;
    const strId = String(id);

    // Search by internal ID first (loose comparison via string cast)
    let place = this.savedPlaces.find((p) => p.id && String(p.id) === strId);
    if (place) return place;

    // Check placesInView as fallback
    place = this.placesInView.find((p) => p.id && String(p.id) === strId);
    if (place) return place;

    // Then search by OSM ID
    place = this.savedPlaces.find((p) => p.osmId && String(p.osmId) === strId);
    if (place) return place;

    place = this.placesInView.find((p) => p.osmId && String(p.osmId) === strId);
    return place;
  }

  isPlaceSaved(id) {
    return !!this.findPlaceById(id);
  }

  async storePlace(placeData) {
    const savedPlace = await this.places.store(placeData);

    // Optimistic Update: Global List
    if (!this.savedPlaces.some((p) => p.id === savedPlace.id)) {
      this.savedPlaces = [...this.savedPlaces, savedPlace];
    } else {
      // Update if exists
      this.savedPlaces = this.savedPlaces.map((p) =>
        p.id === savedPlace.id ? savedPlace : p
      );
    }

    // Optimistic Update: Map View (same logic as Global List)
    if (!this.placesInView.some((p) => p.id === savedPlace.id)) {
      this.placesInView = [...this.placesInView, savedPlace];
    } else {
      this.placesInView = this.placesInView.map((p) =>
        p.id === savedPlace.id ? savedPlace : p
      );
    }

    return savedPlace;
  }

  async updatePlace(placeData) {
    const savedPlace = await this.places.store(placeData);
    const previous = this.findPlaceById(savedPlace.id);
    // A newer edit of the user settles the conflict.
    if (previous && !hasSameUserFields(previous, savedPlace)) {
      this.dismissConflict(savedPlace);
    }

    // Optimistic Update: Global List
    const index = this.savedPlaces.findIndex((p) => p.id === savedPlace.id);
    if (index !== -1) {
      const newPlaces = [...this.savedPlaces];
      newPlaces[index] = savedPlace;
      this.savedPlaces = newPlaces;
    }

    // Update Map View
    this.placesInView = this.placesInView.map((p) =>
      p.id === savedPlace.id ? savedPlace : p
    );

    return savedPlace;
  }

  async removePlace(place) {
    if (!place) return;

    // The module also strips the place from every list, so this whole operation
    // must not interleave with a list mutation.
    await this._runExclusive(() => this.places.remove(place.id, place.geohash));
    this.dismissConflict(place);

    // Update both lists
    this.savedPlaces = this.savedPlaces.filter((p) => p.id !== place.id);
    if (this.placesInView.length > 0) {
      this.placesInView = this.placesInView.filter((p) => p.id !== place.id);
    }

    await this.syncListsAfterWrite();
  }

  async refreshPlace(place) {
    if (!place || !place.id || !place.osmId || !place.osmType) {
      return null;
    }

    const wasSaved = this.savedPlaces.some((p) => p.id === place.id);

    try {
      console.debug(`Checking for updates for ${place.title} (${place.osmId})`);
      const freshData = await this.osm.fetchOsmObject(
        place.osmId,
        place.osmType,
        { forceFresh: true }
      );

      if (!freshData) {
        console.warn('Could not fetch fresh data for', place.osmId);
        return null;
      }

      // The place may have changed while we waited, here or on another device.
      // Never write the version from before that back.
      if (wasSaved) {
        place = this.savedPlaces.find((p) => p.id === place.id);
        if (!place) return null;
      }

      // Check for changes
      let hasChanges = false;
      const changes = {};

      // 1. Check Coordinates (allow tiny drift < ~1m)
      const latDiff = Math.abs(place.lat - freshData.lat);
      const lonDiff = Math.abs(place.lon - freshData.lon);
      if (latDiff > 0.00001 || lonDiff > 0.00001) {
        hasChanges = true;
        changes.lat = freshData.lat;
        changes.lon = freshData.lon;
      }

      // 2. Check Tags
      const oldTags = place.osmTags || {};
      const newTags = freshData.osmTags || {};
      const allKeys = new Set([
        ...Object.keys(oldTags),
        ...Object.keys(newTags),
      ]);

      for (const key of allKeys) {
        if (oldTags[key] !== newTags[key]) {
          hasChanges = true;
          changes.osmTags = newTags;
          break;
        }
      }

      if (!hasChanges) {
        console.debug('No changes detected for', place.title);
        return null;
      }

      console.debug('Changes detected:', changes);

      // 3. Prepare Update
      const updatedPlace = {
        ...place,
        ...changes,
      };

      // If the current title matches the old localized name, update it to the
      // new localized name. If the user renamed it (custom title), keep it.
      const oldDefaultName = getLocalizedName(oldTags);
      const newDefaultName = getLocalizedName(newTags);

      if (place.title === oldDefaultName && oldDefaultName !== newDefaultName) {
        updatedPlace.title = newDefaultName;
      }

      // 4. Save
      return await this.updatePlace(updatedPlace);
    } catch (e) {
      console.error('Failed to refresh place:', e);
      return null;
    }
  }

  @action
  showConnectWidget() {
    this.isWidgetOpen = true;

    // Check if widget is already attached
    if (!document.querySelector('.rs-widget')) {
      // Route rendering can replace the widget container. Release the old
      // attachment before mounting a fresh widget in the current element.
      this.widget.destroy();
      this.widget = new Widget(this.rs, {
        solidProviders: { allowAnyProvider: true },
        leaveOpen: true,
        skipInitial: true,
      });
      // Attach to our specific container
      this.widget.attach('rs-widget-container');
    }
  }

  @action
  closeWidget() {
    this.isWidgetOpen = false;
  }

  @action
  disconnect() {
    this.rs.disconnect();
    this.isWidgetOpen = false;
  }
}
