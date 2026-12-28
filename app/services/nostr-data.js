import Service, { service } from '@ember/service';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import {
  EMPTY,
  Subject,
  from,
  timeout,
  filter,
  connect,
  take,
  takeUntil,
  defer,
  of,
  firstValueFrom,
} from 'rxjs';
import { EventStore, DeleteManager } from 'applesauce-core/event-store';
import { ProfileModel } from 'applesauce-core/models/profile';
import { MailboxesModel } from 'applesauce-core/models/mailboxes';
import { ContactsModel } from 'applesauce-core/models/contacts';
import { isEventPointer, npubEncode } from 'applesauce-core/helpers/pointers';
import { persistEventsToCache } from 'applesauce-core/helpers/event-cache';
import { createEventLoaderForStore } from 'applesauce-loaders/loaders';
import { RelayGroup } from 'applesauce-relay';
import { NostrIDB, openDB } from 'nostr-idb';
import {
  excludeRequiredRelays,
  mergeRequiredRelays,
  normalizeRelayUrl,
  relayUrlMatches,
  uniqNormalizedRelays,
} from '../utils/nostr';
import { getGeohashPrefixesInBbox } from '../utils/geohash-coverage';
import { DEFAULT_BLOSSOM_SERVER } from './blossom';

const DIRECTORY_RELAYS = [
  'wss://relay.primal.net',
  'wss://nos.lol',
  'wss://relay.damus.io',
];

const DEFAULT_READ_RELAYS = ['wss://nostr.kosmos.org'];

// Public, open-write submission relay (see doc/nostr/relay-trust.md).
// Marco reads from it as an UNTRUSTED *configured* relay so freshly submitted
// content can be fetched and revealed on demand, but it is deliberately kept
// out of `requiredReadRelays` (which feeds `trustedRelays`). Content found here
// stays untrusted until it is also seen on a trusted relay such as
// nostr.kosmos.org. Users can remove it via `nostrReadRelayExclusions`.
const SUBMISSION_RELAY_URL = 'wss://submit.nostr.kosmos.org';
const DEFAULT_UNTRUSTED_READ_RELAYS = [SUBMISSION_RELAY_URL];

// Photos (and, later, reviews) are published to the submission relay, which
// the moderation service promotes to the trusted Kosmos relay. Kept in sync
// with the untrusted read relay above.
const DEFAULT_WRITE_RELAYS = [SUBMISSION_RELAY_URL];

// Content event kinds subject to relay-trust filtering. Adding `30360`
// (place reviews) here is the only change needed to extend the feature.
const TRUSTED_CONTENT_KINDS = [360];

// localforage store name for persisted relay provenance.
const PROVENANCE_STORE = 'event-relay-provenance';

// localforage store name for persisted kind-5 deletion events. The event store
// never writes kind 5 events to the nostr-idb cache (they are routed to its
// DeleteManager instead), so without this the in-memory deletion state would be
// lost on reload and previously-deleted photos would reappear from the cache.
const DELETIONS_STORE = 'event-deletions';

// Upper bound for the in-memory eventId -> author map used by the kind-5
// author check. Evicting an entry just means a later deletion's authorship is
// unverifiable, which is treated as "no match" (the fail-safe default).
export const MAX_TRACKED_EVENT_AUTHORS = 10_000;

// Replicates applesauce-relay's `completeWhen`: completes the source when the
// `operator` emits a truthy value. `completeWhen` is used internally by
// RelayGroup but not re-exported, so we recreate it from rxjs primitives.
function completeWhen(operator) {
  return connect((shared$) => {
    const complete$ = shared$.pipe(operator, filter(Boolean), take(1));
    return shared$.pipe(takeUntil(complete$));
  });
}

/**
 * A {@link DeleteManager} that persists kind-5 events so deletion state survives
 * a reload. Kind 5 never reaches the generic event cache (the store routes it
 * here instead), so it is stored separately by event id and replayed through
 * `store.add` at startup. `persist` handles its own de-duplication and errors.
 */
export class PersistedDeleteManager extends DeleteManager {
  constructor(persist) {
    super();
    this._persist = typeof persist === 'function' ? persist : null;
  }

  /**
   * Persists the signed event when it referenced at least one event; otherwise
   * just delegates to the base manager.
   *
   * @param {object} deleteEvent
   * @returns {object[]}
   */
  add(deleteEvent) {
    const notifications = super.add(deleteEvent);
    if (notifications.length > 0 && this._persist) {
      try {
        this._persist(deleteEvent);
      } catch (e) {
        console.debug('[nostr-data] Failed to persist deletion', e);
      }
    }
    return notifications;
  }

  /**
   * Forget all in-memory deletion state. Used by the "clear cache" action so a
   * cleared cache does not keep suppressing events that are re-fetched.
   */
  clear() {
    this.deletedIds.clear();
    this.deletedIdentifiers.clear();
  }
}

export default class NostrDataService extends Service {
  @service nostrRelay;
  @service nostrAuth;
  @service nostrRelayAuth;
  @service settings;
  @service localForage;

  store = new EventStore({
    deleteManager: new PersistedDeleteManager((event) => {
      void this._persistDeletion(event);
    }),
  });

  // Deletion ids already written to localForage, so replays are not rewritten.
  _persistedDeletionIds = new Set();
  // In-flight localForage writes, awaited before the cache is cleared.
  _pendingDeletionWrites = new Set();
  // Event ids referenced by a kind-5 event whose author is not (yet) known.
  // Drained by `_reconcileDeletedFromCache` so each deletion is queried once.
  _deletedReferencedIds = new Set();
  // True while hydrating persisted deletions. Per-pointer cache eviction is
  // skipped during restore; a bulk reconcile runs afterwards instead.
  _restoringDeletions = false;
  _reconcileTimer = null;

  @tracked profile = null;
  @tracked mailboxes = null;
  @tracked contacts = null;
  @tracked blossomServers = [];
  @tracked placePhotos = [];
  @tracked myContributionEvents = [];
  @tracked profiles = {};
  @tracked zapReceipts = {};

  // Relay-provenance trust state. `_eventRelays` maps eventId -> Set<relayUrl>
  // and accumulates every relay an event was seen on (unconditionally, so an
  // event first seen on an untrusted relay can be upgraded to trusted when it
  // later arrives from a trusted one). Hydrated from IDB at init so cached
  // events render with correct trust state instantly.
  _eventRelays = new Map();
  // Maps eventId -> author pubkey for events inserted into the store. Used to
  // enforce NIP-09 authorship on kind-5 deletions (a deletion is only honored
  // when its author matches the referenced event's author).
  _eventAuthors = new Map();
  _provenanceReady = null;
  // A second relay can establish trust without a new EventStore insertion.
  trustChanges$ = new Subject();

  // Set of pubkeys from the user's follow list (kind 3 contacts) for O(1)
  // trust lookups. Rebuilt whenever contacts change.
  _contactPubkeys = null;

  // Deferred that resolves when contacts are first loaded. Created in
  // loadProfile, resolved in the ContactsModel callback.
  _contactsResolver = null;
  _contactsPromise = null;
  // True once the kind 3 contacts event has actually been loaded. ContactsModel
  // emits an empty array *before* the event arrives, so a truthy
  // `_contactPubkeys` (e.g. an empty Set) does not mean contacts are ready.
  _contactsLoaded = false;
  _contactsLoadedCallbacks = new Set();

  // Session-only reveal toggle for untrusted content. Not persisted.
  @tracked showUntrustedContent = false;
  // Count of currently-hidden (untrusted) place photos for the selected place.
  @tracked untrustedContentCount = 0;
  // Untrusted authors whose content is revealed for the currently selected
  // place because the user followed a deep link to one of their photos. Kept
  // place-scoped (cleared in `loadPhotosForPlace`) so a reveal never leaks into
  // other places. Reassigned — never mutated — to stay reactive.
  @tracked revealedUntrustedAuthors = new Set();
  _allPlacePhotos = [];

  _profileSub = null;
  _mailboxesSub = null;
  _contactsSub = null;
  _blossomSub = null;
  _photosSub = null;
  // Live network subscription for the selected place's photos (`#i`). Unlike
  // the one-shot loaders, it stays open while the place is selected so photos
  // from every relay arrive even if some respond after others have EOSE'd.
  _photosNetworkSub = null;
  _contributionsSub = null;
  _deletionsSub = null;
  _insertSub = null;
  _profileModelSubs = new Map();
  // Pubkeys whose profiles have already been requested at least once. Used to
  // distinguish a first lookup (handled by the ProfileModel loader) from a
  // retry on place re-entry, so we don't duplicate the initial request.
  _attemptedProfilePubkeys = new Set();

  _zapReceiptsSub = null;
  _zapReceiptsNetworkSub = null;
  _zapRefreshTimer = null;
  _lastPhotoIds = new Set();
  _incomingZapsNetworkSub = null;

  // Activity photos state: tracks the current time window and source mode
  // so that the contacts callback can re-trigger when contacts arrive.
  _activityPhotosSince = null;
  _activityPhotosMode = 'home';
  _activityPhotosNetworkSub = null;

  _requestSub = null;
  _cachePromise = null;
  _currentPlaceEntityId = null;
  loadedGeohashPrefixes = new Set();

  constructor() {
    super(...arguments);

    // Set up the event loader synchronously so that any subscription
    // (e.g. loadProfiles from a route's afterModel) can auto-fetch even
    // before the IndexedDB cache has finished opening. The cacheRequest
    // waits for `_cachePromise` so the cache is not queried before persisted
    // deletions have been hydrated; until then the loader falls through to
    // relay hints → lookup relays.
    createEventLoaderForStore(this.store, this.nostrRelay.pool, {
      cacheRequest: (filters) => {
        if (!this._cachePromise) return EMPTY;
        return from(
          this._cachePromise
            .then(() => this.cache.query(filters))
            .catch(() => [])
        );
      },
      // Ask the user's own relays for missing metadata (profiles, relay lists,
      // etc.) before falling back to the public directory relays. Without this,
      // events that only exist on the user's relays (e.g. a sender's kind 0
      // profile) are never resolved.
      extraRelays: defer(() => of(this.activeReadRelays)),
      lookupRelays: DIRECTORY_RELAYS,
    });

    // Initialize the IndexedDB cache
    this._cachePromise = openDB('applesauce-events').then(async (db) => {
      this.cache = new NostrIDB(db, {
        cacheIndexes: 1000,
        maxEvents: 10000,
      });

      await this.cache.start();

      // Never write a deleted event to the IDB cache, even if it was queued
      // before its kind-5 deletion arrived.
      if (this.cache.writeQueue) {
        this.cache.writeQueue.processEvents = (events) =>
          this.store.deletes.filter(events);
      }

      // Rebuild deletion state before any reader touches the cache, so a
      // deleted photo from IDB is never inserted (or briefly rendered).
      await this._hydrateDeletions();

      // Automatically persist new events to the cache
      this._stopPersisting = persistEventsToCache(
        this.store,
        async (events) => {
          // Only cache profiles, mailboxes, contacts, blossom servers, place
          // photos and zap receipts. (Kind 5 is never emitted on insert$.)
          const kindFiltered = events.filter(
            (e) =>
              e.kind === 0 ||
              e.kind === 3 ||
              e.kind === 10002 ||
              e.kind === 10063 ||
              e.kind === 360 ||
              e.kind === 9735
          );

          // An event can be buffered for up to `batchTime`; drop anything the
          // delete manager now considers deleted before writing it.
          const toCache = this.store.deletes.filter(kindFiltered);

          if (toCache.length > 0) {
            await Promise.all(toCache.map((event) => this.cache.add(event)));
          }
        },
        {
          batchTime: 1000, // Batch writes every 1 second
          maxBatchSize: 100,
        }
      );
    });

    // Hydrate relay provenance from IDB so cached events can be trust-checked
    // instantly without waiting for relay connections.
    this._provenanceReady = this._hydrateProvenance();

    // Track event authors so kind-5 deletions can be authorship-checked. The
    // store emits every newly inserted (non-deletion) event on `insert$`.
    this._insertSub = this.store.insert$.subscribe((event) => {
      this._trackEventAuthor(event?.id, event?.pubkey);
    });

    // Kind-5 events never enter the event database (the store routes them to
    // its DeleteManager), so listen to the deletion stream. Same-author
    // deletions drop provenance and evict the event from IDB; deletions with
    // an unknown referenced author are queued for a bulk reconcile.
    this._deletionsSub = this.store.deletes.deleted$.subscribe(
      ({ pointer }) => {
        if (!isEventPointer(pointer)) return;

        const referencedAuthor = this._eventAuthors.get(pointer.id);
        if (!referencedAuthor) {
          this._deletedReferencedIds.add(pointer.id);
          if (!this._restoringDeletions) this._scheduleCacheReconcile();
          return;
        }

        // NIP-09: only the author may delete their own event. Unknown or
        // mismatched authors never drop provenance or evict a cached event.
        if (referencedAuthor !== pointer.author) return;

        this._removeProvenance(pointer.id);
        this._evictFromCache(pointer.id);
      }
    );

    // Feed events from the relay pool into the event store
    this.nostrRelay.pool.relays$.subscribe(() => {
      // Setup relay subscription tracking if needed, or we just rely on request()
      // which returns an Observable<NostrEvent>
    });
  }

  get requiredReadRelays() {
    return DEFAULT_READ_RELAYS;
  }

  get requiredWriteRelays() {
    return DEFAULT_WRITE_RELAYS;
  }

  get mailboxReadRelays() {
    return (this.mailboxes?.inboxes || [])
      .map(normalizeRelayUrl)
      .filter(Boolean);
  }

  get mailboxWriteRelays() {
    return (this.mailboxes?.outboxes || [])
      .map(normalizeRelayUrl)
      .filter(Boolean);
  }

  get configuredReadRelays() {
    const configured = uniqNormalizedRelays([
      ...DEFAULT_UNTRUSTED_READ_RELAYS,
      ...this.mailboxReadRelays,
      ...(this.settings.nostrReadRelays || []),
    ]);

    return excludeRequiredRelays(
      configured,
      this.settings.nostrReadRelayExclusions || []
    );
  }

  get configuredWriteRelays() {
    const configured = uniqNormalizedRelays([
      ...this.mailboxWriteRelays,
      ...(this.settings.nostrWriteRelays || []),
    ]);

    return excludeRequiredRelays(
      configured,
      this.settings.nostrWriteRelayExclusions || []
    );
  }

  get activeReadRelays() {
    return mergeRequiredRelays(
      this.requiredReadRelays,
      this.configuredReadRelays
    );
  }

  get activeWriteRelays() {
    return mergeRequiredRelays(
      this.requiredWriteRelays,
      this.configuredWriteRelays
    );
  }

  // Write relays minus the ones the user declined to authorize (NIP-42). The
  // denial is account-scoped and overrides even required write relays, so a
  // relay the user refused to authenticate to is skipped until the decision is
  // cleared in settings. `activeWriteRelays` stays intact for read/discovery
  // paths that legitimately still use those relays.
  get writableRelays() {
    const pubkey = this.nostrAuth?.pubkey;
    if (!pubkey) return this.activeWriteRelays;
    return this.nostrRelayAuth.writableRelaysFor(
      pubkey,
      this.activeWriteRelays
    );
  }

  // Relays treated as "moderated" for content-trust filtering. Always includes
  // the required read relays (e.g. nostr.kosmos.org); `nostrTrustedRelays`
  // adds user-marked custom relays on top. Default (null) = required relays
  // only, so the app only surfaces content verified by those relays.
  get trustedRelays() {
    const configured = this.settings.nostrTrustedRelays || [];
    return uniqNormalizedRelays([...this.requiredReadRelays, ...configured]);
  }

  /**
   * Returns true if an event should be considered trusted:
   *   - authored by the connected user (own uploads), OR
   *   - authored by a pubkey the user follows (kind 3 contacts), OR
   *   - seen on at least one trusted (moderated) relay.
   */
  isTrustedEvent(event) {
    if (!event) return false;
    const myPubkey = this.nostrAuth?.pubkey;
    if (myPubkey && event.pubkey === myPubkey) return true;

    if (this._contactPubkeys?.has(event.pubkey)) return true;

    const relays = this._eventRelays.get(event.id);
    if (!relays || relays.size === 0) return false;
    const trusted = this.trustedRelays;
    for (const url of relays) {
      if (relayUrlMatches(url, trusted)) return true;
    }
    return false;
  }

  /**
   * Splits content events into trusted / untrusted buckets. Non-content kinds
   * (e.g. kind 5 deletions) are always treated as trusted so they pass through.
   */
  partitionByTrust(events) {
    const trusted = [];
    const untrusted = [];
    for (const event of events) {
      if (
        !TRUSTED_CONTENT_KINDS.includes(event.kind) ||
        this.isTrustedEvent(event)
      ) {
        trusted.push(event);
      } else {
        untrusted.push(event);
      }
    }
    return { trusted, untrusted };
  }

  // Hydrate the in-memory provenance map from the IDB store.
  async _hydrateProvenance() {
    try {
      await this.localForage.iterate(PROVENANCE_STORE, (value, key) => {
        this._eventRelays.set(key, new Set(value || []));
      });
    } catch (e) {
      console.debug('[nostr-data] Failed to hydrate relay provenance', e);
    }
    this.trustChanges$.next();
  }

  // Record that `eventId` was seen on `relayUrl`. Merges into the existing
  // set (accumulates across sightings) and persists fire-and-forget.
  _recordProvenance(eventId, relayUrl) {
    if (!eventId || !relayUrl) return;
    let set = this._eventRelays.get(eventId);
    if (!set) {
      set = new Set();
      this._eventRelays.set(eventId, set);
    }
    if (set.has(relayUrl)) return;
    set.add(relayUrl);
    this.trustChanges$.next(eventId);
    const urls = Array.from(set);
    // Fire-and-forget persistence; never blocks the render path.
    this.localForage.set(PROVENANCE_STORE, eventId, urls).catch((e) => {
      console.debug('[nostr-data] Failed to persist relay provenance', e);
    });
  }

  // Track an event's author for the kind-5 authorship check, bounded to
  // `MAX_TRACKED_EVENT_AUTHORS` entries. The Map's insertion order is the
  // eviction order (FIFO/LRU): re-inserting refreshes recency and the oldest
  // entry is dropped once the cap is exceeded.
  _trackEventAuthor(eventId, pubkey) {
    if (!eventId || !pubkey) return;
    this._eventAuthors.delete(eventId);
    this._eventAuthors.set(eventId, pubkey);
    while (this._eventAuthors.size > MAX_TRACKED_EVENT_AUTHORS) {
      const oldestId = this._eventAuthors.keys().next().value;
      this._eventAuthors.delete(oldestId);
    }
  }

  // Remove provenance for a deleted event (called on kind-5 processing).
  _removeProvenance(eventId) {
    if (!eventId) return;
    this._eventAuthors.delete(eventId);
    if (!this._eventRelays.delete(eventId)) return;
    this.localForage.remove(PROVENANCE_STORE, eventId).catch((e) => {
      console.debug('[nostr-data] Failed to remove relay provenance', e);
    });
  }

  // Persist a kind-5 deletion event to localForage, keyed by its id. Replays are
  // skipped; a failure is logged and left for a later sighting to retry.
  _persistDeletion(event) {
    if (!event?.id || event.kind !== 5) return Promise.resolve();
    if (this._persistedDeletionIds.has(event.id)) return Promise.resolve();
    this._persistedDeletionIds.add(event.id);

    const write = this.localForage
      .set(DELETIONS_STORE, event.id, event)
      .catch((e) => {
        this._persistedDeletionIds.delete(event.id);
        console.debug('[nostr-data] Failed to persist deletion event', e);
      });

    this._pendingDeletionWrites.add(write);
    void write.finally(() => this._pendingDeletionWrites.delete(write));
    return write;
  }

  // Forget a persisted deletion record that is corrupt or fails verification.
  async _forgetPersistedDeletion(eventId) {
    if (!eventId) return;
    this._persistedDeletionIds.delete(eventId);
    try {
      await this.localForage.remove(DELETIONS_STORE, eventId);
    } catch (e) {
      console.debug('[nostr-data] Failed to remove persisted deletion', e);
    }
  }

  // Replay every persisted kind-5 deletion through `store.add` to rebuild the
  // delete manager before readers touch the cache. Corrupt entries are dropped.
  async _hydrateDeletions() {
    this._restoringDeletions = true;
    try {
      await this.localForage.iterate(DELETIONS_STORE, (event, key) => {
        try {
          if (!event || event.kind !== 5 || !event.id) {
            void this._forgetPersistedDeletion(key);
            return;
          }
          this._persistedDeletionIds.add(event.id);
          if (!this.store.add(event)) {
            // Invalid signature: drop the corrupt record.
            void this._forgetPersistedDeletion(event.id);
          }
        } catch (e) {
          console.debug('[nostr-data] Failed to restore persisted deletion', e);
          void this._forgetPersistedDeletion(key);
        }
      });
    } catch (e) {
      console.debug('[nostr-data] Failed to hydrate persisted deletions', e);
    } finally {
      this._restoringDeletions = false;
    }
    await this._reconcileDeletedFromCache();
  }

  // Evict a deleted event from IDB. The caller has verified the deletion is
  // same-author, so this never removes a cross-author event, and it works even
  // when the event only exists on disk.
  _evictFromCache(eventId) {
    if (!this.cache || !eventId) return;
    this.cache.deleteEvent(eventId).catch((e) => {
      console.debug('[nostr-data] Failed to evict deleted event from cache', e);
    });
  }

  // Coalesce bursts of deletions into a single bulk reconcile on the next task.
  _scheduleCacheReconcile() {
    if (this._reconcileTimer) return;
    this._reconcileTimer = setTimeout(() => {
      this._reconcileTimer = null;
      void this._reconcileDeletedFromCache();
    }, 0);
  }

  // Evict stale entries from IDB: query the pending referenced ids in one bulk
  // call, let the delete manager's author check decide, and drop the matches.
  // The ids are drained so later deletions do not re-query earlier history.
  async _reconcileDeletedFromCache() {
    if (!this.cache) return;
    if (this._deletedReferencedIds.size === 0) return;
    const ids = [...this._deletedReferencedIds];
    this._deletedReferencedIds.clear();
    try {
      const events = await this.cache.query([{ ids }]);
      for (const event of events || []) {
        if (!this.store.deletes.check(event)) continue;
        this._removeProvenance(event.id);
        await this.cache.deleteEvent(event.id).catch((e) => {
          console.debug(
            '[nostr-data] Failed to evict deleted event from cache',
            e
          );
        });
      }
    } catch (e) {
      // Re-queue so a later reconcile can retry.
      for (const id of ids) this._deletedReferencedIds.add(id);
      console.debug('[nostr-data] Failed to reconcile deleted events', e);
    }
  }

  // Public getter for the normalized relays an event is known to have been
  // seen on. Used to build shareable `nevent` pointers with relay hints.
  getEventRelays(eventId) {
    const relays = this._eventRelays.get(eventId);
    return relays ? uniqNormalizedRelays([...relays]) : [];
  }

  /**
   * Records the result of publishing an event to relays.
   *
   * Successful relays are merged into the provenance map so the event gets
   * correct relay hints (e.g. in `nevent` pointers) and trust checks. The full
   * per-relay responses are only debug-logged for now; this is the intended
   * hook for a future publishing-status store/UI.
   *
   * @param {string} eventId The published event id
   * @param {Array<{ok: boolean, message?: string, from: string}>} responses
   */
  recordPublishResult(eventId, responses = []) {
    console.debug('[nostr-data] Publish result', eventId, responses);
    for (const res of responses || []) {
      if (res?.ok && res.from) {
        this._recordProvenance(eventId, res.from);
      }
    }
  }

  /**
   * Central publish path for user-authored events.
   *
   * Publishes a signed event to the writable relays (i.e. the active write
   * relays minus any the user declined to authorize) and defers any NIP-42
   * auth decision to the user's signer via `nostrRelayAuth`. The per-relay
   * results are recorded for provenance and returned so callers can check
   * whether at least one relay accepted the event.
   *
   * @param {object} event A signed Nostr event
   * @returns {Promise<Array<{ok: boolean, message?: string, from: string}>>}
   */
  async publishEvent(event) {
    const pubkey = this.nostrAuth?.pubkey;

    // The event is signed by the caller; make sure it still belongs to the
    // active account so an account switch cannot publish under the wrong key.
    if (pubkey && event?.pubkey && event.pubkey !== pubkey) {
      throw new Error('The signed event belongs to a different account.');
    }

    const relays = this.writableRelays;
    if (!relays || relays.length === 0) {
      throw new Error(
        'No write relays are available. Authorize a relay in Settings → Nostr.'
      );
    }

    const responses = await this.nostrRelay.publish(
      relays,
      event,
      this.nostrRelayAuth.authOptionsFor(pubkey)
    );
    this.recordPublishResult(event.id, responses);
    return responses;
  }

  /**
   * Extracts a human-readable reason from a failed publish so callers can
   * surface the relay's own verdict (e.g. `auth-required:` or a payment
   * restriction) instead of a generic failure.
   *
   * @param {Array<{ok: boolean, message?: string, error?: unknown}>} responses
   * @returns {string}
   */
  publishFailureMessage(responses = []) {
    const failed = (responses || []).find((res) => !res?.ok);
    const detail =
      failed?.message ||
      (failed?.error instanceof Error ? failed.error.message : null);
    return detail || 'no relay accepted the event';
  }

  /**
   * Request content events from relays while capturing full provenance.
   *
   * This mirrors `RelayGroup.request()` completion semantics (wait for the
   * first relay EOSE + 5s grace period, or all relays EOSE; 30s hard
   * timeout) but uses `pool.req()` so each `EVENT` message retains its
   * `from` relay URL. Every sighting is recorded in the provenance map
   * (unconditionally, including duplicates) so an event first seen on an
   * untrusted relay can be upgraded to trusted when it later arrives from
   * a trusted one. Events are always added to the store regardless of trust
   * status; filtering happens at presentation time.
   */
  _requestContentWithProvenance(relays, filters, errorLabel) {
    const complete = RelayGroup.completeOnAny(
      RelayGroup.completeAfterFirstRelay(5_000),
      RelayGroup.completeOnAllEose()
    );
    return this.nostrRelay.pool
      .req(relays, filters)
      .pipe(
        completeWhen(complete),
        timeout({ first: 30_000 }),
        // Only EVENT messages carry content; ignore OPEN/EOSE/CLOSED/ERROR.
        // We deliberately do NOT dedupe so we see every relay's copy and can
        // accumulate full provenance across relays.
        filter((message) => message.type === 'EVENT')
      )
      .subscribe({
        next: (message) => {
          this._recordProvenance(message.event.id, message.from);
          this.store.add(message.event);
        },
        error: (err) => {
          console.error(errorLabel, err);
        },
      });
  }

  /**
   * Opens a LIVE subscription to `filters` across `relays`, recording relay
   * provenance and adding events to the store as they arrive.
   *
   * Unlike `_requestContentWithProvenance`, this does NOT complete on the first
   * relay's EOSE. `completeOnAllEose()` only accounts for relays that have
   * reported so far, so a one-shot request can finish right after the fastest
   * relay and drop the rest (e.g. a place whose photos live on a relay that
   * answers later than the submission relay). Keeping the subscription open
   * lets every relay's events stream in, and keeps new events arriving live.
   * The caller is responsible for unsubscribing.
   */
  _subscribeContentWithProvenance(relays, filters, errorLabel) {
    return this.nostrRelay.pool
      .req(relays, filters)
      .pipe(
        // Only EVENT messages carry content; ignore OPEN/EOSE/CLOSED/ERROR.
        // We deliberately do NOT dedupe so we see every relay's copy and can
        // accumulate full provenance across relays.
        filter((message) => message.type === 'EVENT')
      )
      .subscribe({
        next: (message) => {
          this._recordProvenance(message.event.id, message.from);
          this.store.add(message.event);
        },
        error: (err) => {
          console.error(errorLabel, err);
        },
      });
  }

  async loadPlacesInBounds(bbox) {
    const requiredPrefixes = getGeohashPrefixesInBbox(bbox);

    const missingPrefixes = requiredPrefixes.filter(
      (p) => !this.loadedGeohashPrefixes.has(p)
    );

    if (missingPrefixes.length === 0) {
      return;
    }

    console.debug(
      '[nostr-data] Loading place photos for prefixes:',
      missingPrefixes
    );

    try {
      await this._cachePromise;

      const cachedEvents = await this.cache.query([
        {
          kinds: [360],
          '#g': missingPrefixes,
        },
      ]);

      if (cachedEvents && cachedEvents.length > 0) {
        for (const event of cachedEvents) {
          this.store.add(event);
        }
      }
    } catch (e) {
      console.warn(
        '[nostr-data] Failed to read photos from local Nostr IDB cache',
        e
      );
    }

    // Fire network request for new prefixes (captures relay provenance for
    // trust filtering; events are added to the store regardless of trust).
    this._requestContentWithProvenance(
      this.activeReadRelays,
      [{ kinds: [360], '#g': missingPrefixes }],
      '[nostr-data] Error fetching place photos by geohash:'
    );

    for (const p of missingPrefixes) {
      this.loadedGeohashPrefixes.add(p);
    }
  }

  async loadPhotosForPlace(place) {
    const entityId =
      place && place.osmId && place.osmType
        ? `osm:${place.osmType}:${place.osmId}`
        : null;

    // Skip the full reset if we're loading the same place again (e.g. from
    // checkUpdates calling selectPlace a second time). This prevents tearing
    // down timeline and profile subscriptions that are still in-flight.
    if (entityId && entityId === this._currentPlaceEntityId) {
      return;
    }

    if (this._photosSub) {
      this._photosSub.unsubscribe();
      this._photosSub = null;
    }

    if (this._photosNetworkSub) {
      this._photosNetworkSub.unsubscribe();
      this._photosNetworkSub = null;
    }

    this._cleanupZapReceiptSubs();
    this._clearZapRefreshTimer();

    this.placePhotos = [];
    this.revealedUntrustedAuthors = new Set();
    this.zapReceipts = {};
    this._lastPhotoIds = new Set();
    this._clearProfileSubs();
    this._currentPlaceEntityId = entityId;

    if (!entityId) {
      return;
    }

    // Setup reactive store query
    this._photosSub = this.store
      .timeline([
        {
          kinds: [360],
          '#i': [entityId],
        },
      ])
      .subscribe((events) => {
        this._allPlacePhotos = events;
        this._updatePlacePhotos();
        const pubkeys = [...new Set(events.map((e) => e.pubkey))];
        this.loadProfiles(pubkeys);
        this._scheduleZapReceiptRefresh(events);
      });

    try {
      await this._cachePromise;

      const cachedEvents = await this.cache.query([
        {
          kinds: [360, 5],
          '#i': [entityId],
        },
      ]);

      if (cachedEvents && cachedEvents.length > 0) {
        for (const event of cachedEvents) {
          this.store.add(event);
        }
      }
    } catch (e) {
      console.warn(
        '[nostr-data] Failed to read photos for place from local Nostr IDB cache',
        e
      );
    }

    // Open a live subscription for this place (captures provenance). It stays
    // open until the place changes, so photos from slower relays — and new
    // photos — still arrive after the first render.
    this._photosNetworkSub = this._subscribeContentWithProvenance(
      this.activeReadRelays,
      [{ kinds: [360, 5], '#i': [entityId] }],
      '[nostr-data] Error in place photos subscription:'
    );
  }

  // Recompute `placePhotos` from `_allPlacePhotos` applying the trust filter,
  // the session-only reveal toggle and the per-place author reveals. Called
  // whenever the timeline emits, the user flips `showUntrustedContent` or a
  // deep link reveals an author.
  _updatePlacePhotos() {
    const events = this._allPlacePhotos;
    const { trusted, untrusted } = this.partitionByTrust(events);
    const trustedIds = new Set(trusted.map((e) => e.id));
    const hidden = untrusted.filter(
      (e) => !this.revealedUntrustedAuthors.has(e.pubkey)
    );
    this.untrustedContentCount = hidden.length;
    this.placePhotos = this.showUntrustedContent
      ? events
      : events.filter(
          (e) =>
            trustedIds.has(e.id) || this.revealedUntrustedAuthors.has(e.pubkey)
        );
  }

  @action
  toggleShowUntrustedContent() {
    this.showUntrustedContent = !this.showUntrustedContent;
    this._updatePlacePhotos();
  }

  /**
   * Reveals all untrusted photos by the author of `eventId` for the current
   * place, so following a deep link to one untrusted photo also shows the rest
   * of that author's contribution. Other authors' hidden content stays hidden.
   *
   * Returns `true` when the event is present in the place timeline (hidden or
   * not) and `false` while it has not loaded yet, so callers can retry.
   *
   * @param {string} eventId
   * @returns {boolean}
   */
  revealPlacePhotoAuthor(eventId) {
    if (!eventId) return false;

    const event = this._allPlacePhotos.find((e) => e.id === eventId);
    if (!event) return false;

    if (!this.revealedUntrustedAuthors.has(event.pubkey)) {
      this.revealedUntrustedAuthors = new Set([
        ...this.revealedUntrustedAuthors,
        event.pubkey,
      ]);
      this._updatePlacePhotos();
    }

    return true;
  }

  async loadMyContributions(pubkey) {
    if (!pubkey) return;

    // Reset state and unsubscribe from any previous subscription
    this.myContributionEvents = [];
    if (this._contributionsSub) {
      this._contributionsSub.unsubscribe();
      this._contributionsSub = null;
    }

    const filters = [{ kinds: [360, 5], authors: [pubkey] }];

    // 1. Set up reactive store subscription so the timeline updates as events arrive
    this._contributionsSub = this.store
      .timeline(filters)
      .subscribe((events) => {
        this.myContributionEvents = events;
      });

    await this.loadContributions(pubkey);
  }

  // Populate the shared store without changing the connected account's timeline.
  async loadContributions(pubkey) {
    if (!pubkey) return;
    const filters = [{ kinds: [360, 5], authors: [pubkey] }];
    try {
      await Promise.all([this._cachePromise, this._provenanceReady]);

      const cachedEvents = await this.cache.query(filters);

      if (cachedEvents && cachedEvents.length > 0) {
        for (const event of cachedEvents) {
          this.store.add(event);
        }
      }
    } catch (e) {
      console.warn(
        '[nostr-data] Failed to read contributions from local Nostr IDB cache',
        e
      );
    }

    return this._requestContentWithProvenance(
      this.activeReadRelays,
      filters,
      '[nostr-data] Error fetching contribution events:'
    );
  }

  /**
   * Hydrates the store with incoming zap receipts (kind 9735) where the user is
   * the recipient (`#p` filter). Loads from the IDB cache first (instant), then
   * fires a network request. Called by the `activity` service.
   *
   * @param {string} pubkey The user's Nostr pubkey
   */
  async loadIncomingZaps(pubkey) {
    if (!pubkey) return;

    const filters = [{ kinds: [9735], '#p': [pubkey] }];

    console.debug('[nostr-data] Requesting incoming zap receipts from relays', {
      filters,
      relays: this.activeReadRelays,
    });

    if (this._incomingZapsNetworkSub) {
      this._incomingZapsNetworkSub.unsubscribe();
      this._incomingZapsNetworkSub = null;
    }

    // 1. Populate the store from the local Nostr IDB cache (instant)
    try {
      await this._cachePromise;

      const cachedEvents = await this.cache.query(filters);

      if (cachedEvents && cachedEvents.length > 0) {
        for (const event of cachedEvents) {
          this.store.add(event);
        }
      }
    } catch (e) {
      console.warn(
        '[nostr-data] Failed to read incoming zap receipts from local Nostr IDB cache',
        e
      );
    }

    // 2. Request fresh events from the network in the background
    this._incomingZapsNetworkSub = this._requestContentWithProvenance(
      this.activeReadRelays,
      filters,
      '[nostr-data] Error fetching incoming zap receipts:'
    );
  }

  /**
   * Loads kind 360 (Place Photo) events for the activity feed, scoped to the
   * given time window and source mode.
   *
   * - `'home'` mode: fetches photos authored by the user's followed contacts
   *   (followees). If contacts haven't loaded yet (`_contactPubkeys` is null or
   *   empty), this returns early and is re-triggered automatically by the
   *   `ContactsModel` subscription callback when contacts arrive.
   * - `'explore'` mode: fetches all kind 360 photos in the time window from
   *   trusted relays (no authors filter). Provenance is captured so
   *   `isTrustedEvent` can filter at presentation time.
   *
   * @param {number} since Unix timestamp (seconds) for the start of the window
   * @param {string} [mode='home'] Source mode
   */
  async loadActivityPhotos(since, mode = 'home') {
    this._activityPhotosSince = since;
    this._activityPhotosMode = mode;

    if (this._activityPhotosNetworkSub) {
      this._activityPhotosNetworkSub.unsubscribe();
      this._activityPhotosNetworkSub = null;
    }

    if (mode === 'home') {
      this._loadFolloweePhotos(since);
    } else if (mode === 'explore') {
      this._loadTrustedRelaysPhotos(since);
    }
  }

  /**
   * Fetches kind 360 photos from the user's followees (followed contacts),
   * batched by author pubkey (≤100 per filter to stay under relay REQ limits).
   * Defers if contacts haven't loaded yet.
   */
  _loadFolloweePhotos(since) {
    const pubkeys = this._contactPubkeys
      ? Array.from(this._contactPubkeys)
      : [];

    if (pubkeys.length === 0) {
      console.debug(
        '[nostr-data] No contacts loaded yet, deferring followee photo load'
      );
      return;
    }

    const filters = this._batchAuthorFilters(pubkeys, [360], since);

    console.debug('[nostr-data] Loading followee photos', {
      filterCount: filters.length,
      pubkeyCount: pubkeys.length,
      since,
    });

    // 1. Populate the store from the local Nostr IDB cache (instant)
    this._cachePromise
      .then(() => this.cache.query(filters))
      .then((cachedEvents) => {
        if (cachedEvents && cachedEvents.length > 0) {
          for (const event of cachedEvents) {
            this.store.add(event);
          }
        }
      })
      .catch((e) => {
        console.warn(
          '[nostr-data] Failed to read followee photos from local Nostr IDB cache',
          e
        );
      });

    // 2. Request fresh events from the network (captures provenance for trust)
    this._activityPhotosNetworkSub = this._requestContentWithProvenance(
      this.activeReadRelays,
      filters,
      '[nostr-data] Error fetching followee photos:'
    );
  }

  /**
   * Fetches all kind 360 photos in the time window from trusted relays (no
   * authors filter). Provenance is captured so `isTrustedEvent` can filter
   * at presentation time. Fires immediately — no contacts dependency.
   */
  _loadTrustedRelaysPhotos(since) {
    const filters = [{ kinds: [360], since }];

    console.debug('[nostr-data] Loading trusted relay photos', { since });

    // 1. Populate the store from the local Nostr IDB cache (instant)
    this._cachePromise
      .then(() => this.cache.query(filters))
      .then((cachedEvents) => {
        if (cachedEvents && cachedEvents.length > 0) {
          for (const event of cachedEvents) {
            this.store.add(event);
          }
        }
      })
      .catch((e) => {
        console.warn(
          '[nostr-data] Failed to read trusted relay photos from local Nostr IDB cache',
          e
        );
      });

    // 2. Request fresh events from the network (captures provenance for trust)
    this._activityPhotosNetworkSub = this._requestContentWithProvenance(
      this.activeReadRelays,
      filters,
      '[nostr-data] Error fetching trusted relay photos:'
    );
  }

  /**
   * Fetches events from the network as a Promise that resolves on EOSE.
   * Records provenance for each event and adds them to the store.
   *
   * @param {object[]} filters Nostr filters
   * @param {string} errorLabel Log label for errors
   * @returns {Promise<object[]>} Deduplicated events received from relays
   */
  async _fetchEventsWithProvenance(filters, errorLabel) {
    const complete = RelayGroup.completeOnAny(
      RelayGroup.completeAfterFirstRelay(5_000),
      RelayGroup.completeOnAllEose()
    );

    const seen = new Set();
    const events = [];

    return new Promise((resolve) => {
      this.nostrRelay.pool
        .req(this.activeReadRelays, filters)
        .pipe(
          completeWhen(complete),
          timeout({ first: 30_000 }),
          filter((message) => message.type === 'EVENT')
        )
        .subscribe({
          next: (message) => {
            this._recordProvenance(message.event.id, message.from);
            this.store.add(message.event);
            if (!seen.has(message.event.id)) {
              seen.add(message.event.id);
              events.push(message.event);
            }
          },
          error: (err) => {
            console.error(errorLabel, err);
            resolve(events);
          },
          complete: () => resolve(events),
        });
    });
  }

  /**
   * Requests kind-5 deletions referencing the given photo ids, batched by `#e`
   * and without time limits so a deletion is found regardless of when it was
   * published. Fire-and-forget; results flow into the store's delete manager.
   *
   * @param {string[]} eventIds Photo event ids to look up deletions for
   */
  _fetchDeletionsForEventIds(eventIds) {
    const unique = [...new Set((eventIds || []).filter(Boolean))];
    if (unique.length === 0) return;

    const BATCH_SIZE = 100;
    const filters = [];
    for (let i = 0; i < unique.length; i += BATCH_SIZE) {
      filters.push({
        kinds: [5],
        '#e': unique.slice(i, i + BATCH_SIZE),
      });
    }

    this._requestContentWithProvenance(
      this.activeReadRelays,
      filters,
      '[nostr-data] Error fetching deletions for activity photos:'
    );
  }

  /**
   * Fetches kind 360 (Place Photo) events for the activity feed.
   *
   * Returns `{ cacheEvents, networkEvents }` so the caller can show cached
   * items instantly while the network request resolves on EOSE.
   *
   * - `'home'` mode: fetches photos authored by the user's followed contacts
   *   (followees), batched by author pubkey.
   * - `'explore'` mode: fetches all kind 360 photos in the time window from
   *   trusted relays (no authors filter).
   *
   * @param {number} since Unix timestamp (seconds) for the start of the window
   * @param {number} [until] Unix timestamp (seconds) for the end of the window
   * @param {string} [mode='home'] Source mode
   * @returns {Promise<{cacheEvents: object[], networkEvents: Promise<object[]>}>}
   */
  async fetchActivityPhotos(since, until, mode = 'home') {
    let filters;
    if (mode === 'home') {
      const pubkeys = this._contactPubkeys
        ? Array.from(this._contactPubkeys)
        : [];
      if (pubkeys.length === 0)
        return { cacheEvents: [], networkEvents: Promise.resolve([]) };
      filters = this._batchAuthorFilters(pubkeys, [360], since, until);
    } else if (mode === 'explore') {
      const filter = { kinds: [360], since };
      if (until !== undefined) filter.until = until;
      filters = [filter];
    } else {
      return { cacheEvents: [], networkEvents: Promise.resolve([]) };
    }

    // 1. Populate the store from the local Nostr IDB cache (instant)
    const seen = new Set();
    const cacheResult = [];

    const cacheEvents = await this._cachePromise
      .then(() => this.cache.query(filters))
      .catch(() => []);

    if (cacheEvents) {
      for (const event of cacheEvents) {
        if (seen.has(event.id)) continue;
        // store.add ignores deleted photos, so filter the raw array too.
        if (this.store.deletes.check(event)) continue;
        seen.add(event.id);
        cacheResult.push(event);
        this.store.add(event);
      }
    }

    // Kind 5 usually carries no `#i` tag, so deletions are looked up by `#e`.
    void this._fetchDeletionsForEventIds(cacheResult.map((e) => e.id));

    // 2. Request fresh events from the network (resolves on EOSE)
    const networkEvents = this._fetchEventsWithProvenance(
      filters,
      '[nostr-data] Error fetching activity photos:'
    ).then((events) => {
      const result = [];
      for (const event of events) {
        if (seen.has(event.id)) continue;
        if (this.store.deletes.check(event)) continue;
        seen.add(event.id);
        result.push(event);
      }
      // The deletion may have been published since the photo request, or only
      // be discoverable via a targeted `#e` request.
      void this._fetchDeletionsForEventIds(result.map((e) => e.id));
      return result;
    });

    return { cacheEvents: cacheResult, networkEvents };
  }

  /**
   * Fetches incoming zap receipts (kind 9735) where the user is the recipient.
   *
   * Returns `{ cacheEvents, networkEvents }` so the caller can show cached
   * items instantly while the network request resolves on EOSE.
   *
   * @param {string} pubkey The user's Nostr pubkey
   * @param {number} [since] Unix timestamp (seconds) for the start of the window
   * @param {number} [until] Unix timestamp (seconds) for the end of the window
   * @returns {Promise<{cacheEvents: object[], networkEvents: Promise<object[]>}>}
   */
  async fetchIncomingZaps(pubkey, since, until) {
    if (!pubkey) return { cacheEvents: [], networkEvents: Promise.resolve([]) };

    const filter = { kinds: [9735], '#p': [pubkey] };
    if (since !== undefined) filter.since = since;
    if (until !== undefined) filter.until = until;
    const filters = [filter];

    const seen = new Set();
    const cacheResult = [];

    // 1. IDB cache
    const cacheEvents = await this._cachePromise
      .then(() => this.cache.query(filters))
      .catch(() => []);

    if (cacheEvents) {
      for (const event of cacheEvents) {
        if (!seen.has(event.id)) {
          seen.add(event.id);
          cacheResult.push(event);
          this.store.add(event);
        }
      }
    }

    // 2. Network (resolves on EOSE)
    const networkEvents = this._fetchEventsWithProvenance(
      filters,
      '[nostr-data] Error fetching incoming zap receipts:'
    ).then((events) => {
      const result = [];
      for (const event of events) {
        if (!seen.has(event.id)) {
          seen.add(event.id);
          result.push(event);
        }
      }
      return result;
    });

    return { cacheEvents: cacheResult, networkEvents };
  }

  /**
   * Builds an array of Nostr filters, each with ≤ `BATCH_SIZE` author pubkeys.
   *
   * @param {string[]} pubkeys Author pubkeys to batch
   * @param {number[]} kinds Event kinds to request
   * @param {number} since Unix timestamp (seconds) for the start of the window
   * @returns {object[]} Array of filter objects
   */
  _batchAuthorFilters(pubkeys, kinds, since, until) {
    const BATCH_SIZE = 100;
    const filters = [];
    for (let i = 0; i < pubkeys.length; i += BATCH_SIZE) {
      const filter = {
        kinds,
        authors: pubkeys.slice(i, i + BATCH_SIZE),
        since,
      };
      if (until !== undefined) filter.until = until;
      filters.push(filter);
    }
    return filters;
  }

  loadProfiles(pubkeys) {
    const newPubkeys = pubkeys.filter(
      (pk) => pk && !this._profileModelSubs.has(pk)
    );

    const retryPubkeys = [];

    for (const pubkey of newPubkeys) {
      const sub = this.store
        .model(ProfileModel, pubkey)
        .subscribe((profileContent) => {
          this.profiles = { ...this.profiles, [pubkey]: profileContent };
        });
      this._profileModelSubs.set(pubkey, sub);

      // If we already tried this pubkey before (e.g. selecting the same place
      // again) and it still isn't in the store, explicitly re-request it. The
      // ProfileModel loader only runs once per cached model, so without this a
      // profile published after the first lookup would never be retried.
      if (
        this._attemptedProfilePubkeys.has(pubkey) &&
        !this.store.getReplaceable(0, pubkey)
      ) {
        retryPubkeys.push(pubkey);
      }
      this._attemptedProfilePubkeys.add(pubkey);
    }

    if (retryPubkeys.length > 0) {
      void this.refreshProfiles(retryPubkeys);
    }
  }

  /**
   * Re-requests kind 0 metadata for the given pubkeys from the directory and
   * active read relays, adding any results to the event store.
   *
   * Used to retry profiles that were not available on a first lookup (e.g. the
   * author published their metadata after their content was loaded, or a
   * cached applesauce model prevented the fallback loader from running again).
   * Inserting the events into the store notifies any active `ProfileModel`
   * subscriptions, so callers don't need to manage subscriptions themselves.
   *
   * @param {string[]} pubkeys Pubkeys to refresh
   * @returns {Promise<void>}
   */
  async refreshProfiles(pubkeys) {
    const unique = [...new Set(pubkeys)].filter(Boolean);
    if (unique.length === 0) return;

    const relays = uniqNormalizedRelays([
      ...DIRECTORY_RELAYS,
      ...this.activeReadRelays,
    ]);
    const filters = this._batchAuthorFilters(unique, [0]);

    await new Promise((resolve) => {
      this.nostrRelay.pool
        .request(relays, filters)
        .pipe(timeout({ first: 15_000 }))
        .subscribe({
          next: (event) => {
            this.store.add(event);
          },
          error: () => resolve(),
          complete: () => resolve(),
        });
    });
  }

  getProfile(pubkey) {
    return this.profiles[pubkey];
  }

  /**
   * Resolves a NIP-19 event reference (an `EventPointer` or `AddressPointer`)
   * to a concrete event, using the store's loader: cache first, then relay
   * hints attached to the pointer, then the active read relays and the public
   * directory relays. Returns `null` if nothing is found within `timeoutMs`.
   *
   * Used by the `/e/:event_id` route to find the place a shared event belongs
   * to.
   *
   * @param {object|null} pointer EventPointer or AddressPointer
   * @param {number} [timeoutMs=15000]
   * @returns {Promise<object|null>}
   */
  async loadEventByPointer(pointer, timeoutMs = 15_000) {
    if (!pointer) return null;

    try {
      return await firstValueFrom(
        this.store
          .event(pointer)
          .pipe(filter(Boolean), timeout({ first: timeoutMs }))
      );
    } catch (e) {
      console.debug(
        '[nostr-data] Failed to load event for pointer',
        pointer,
        e
      );
      return null;
    }
  }

  _clearProfileSubs() {
    for (const sub of this._profileModelSubs.values()) {
      sub.unsubscribe();
    }
    this._profileModelSubs.clear();
    this.profiles = {};
  }

  async loadProfile(pubkey) {
    if (!pubkey) return;

    // Reset state
    this.profile = null;
    this.mailboxes = null;
    this.contacts = null;
    this._contactPubkeys = null;
    this._contactsLoaded = false;
    this.blossomServers = [];

    // Create a deferred that resolves when contacts are first loaded
    this._contactsPromise = new Promise((resolve) => {
      this._contactsResolver = resolve;
    });

    // Only tear down the previous account's profile-scoped subscriptions here.
    // `loadProfile` runs on app start (session restore) and must NOT cancel
    // unrelated live subscriptions — most importantly the selected place's
    // photo subscription, which is opened while the place route is active.
    // Cancelling it meant a place opened via a deep link stopped receiving
    // newly uploaded photos until the place was reopened.
    this._cleanupProfileSubscriptions();

    // Setup models to track state reactively FIRST
    // This way, if cached events populate the store, the UI updates instantly.
    this._profileSub = this.store
      .model(ProfileModel, pubkey)
      .subscribe((profileContent) => {
        this.profile = profileContent;
      });

    this._mailboxesSub = this.store
      .model(MailboxesModel, pubkey)
      .subscribe((mailboxesData) => {
        this.mailboxes = mailboxesData;
      });

    this._contactsSub = this.store
      .model(ContactsModel, pubkey)
      .subscribe((contacts) => {
        this.contacts = contacts;
        this._contactPubkeys = new Set(contacts.map((c) => c.pubkey));
        this.trustChanges$.next();

        // ContactsModel emits an empty array before the kind 3 event is loaded,
        // so only resolve "contacts loaded" once the event is actually present.
        if (!this._contactsLoaded && this.store.getReplaceable(3, pubkey)) {
          this._contactsLoaded = true;
          // Resolve the deferred so callers awaiting whenContactsLoaded proceed.
          this._contactsResolver?.();
          this._contactsResolver = null;
          for (const callback of this._contactsLoadedCallbacks) {
            try {
              callback();
            } catch (e) {
              console.debug('[nostr-data] contacts-loaded callback failed', e);
            }
          }
        }

        this._updatePlacePhotos();
        // Re-trigger activity photo load now that contacts are available.
        // If no activity load has been requested yet, _activityPhotosSince
        // is null and the call is a no-op.
        if (this._activityPhotosSince !== null) {
          this.loadActivityPhotos(
            this._activityPhotosSince,
            this._activityPhotosMode
          );
        }
      });

    this._blossomSub = this.store
      .replaceable(10063, pubkey)
      .subscribe((event) => {
        if (event && event.tags) {
          this.blossomServers = event.tags
            .filter((t) => t[0] === 'server' && t[1])
            .map((t) => t[1]);
        } else {
          this.blossomServers = [];
        }

        if (this.blossomServers.length > 0) {
          const current = this.settings.nostrMediaServer;
          if (
            current === DEFAULT_BLOSSOM_SERVER ||
            !this.blossomServers.includes(current)
          ) {
            this.settings.update('nostrMediaServer', this.blossomServers[0]);
          }
        }
      });

    // 1. Await cache initialization and populate the EventStore with local data
    try {
      await this._cachePromise;

      const cachedEvents = await this.cache.query([
        {
          authors: [pubkey],
          kinds: [0, 3, 10002, 10063],
        },
      ]);

      if (cachedEvents && cachedEvents.length > 0) {
        for (const event of cachedEvents) {
          this.store.add(event);
        }
      }
    } catch (e) {
      console.warn('Failed to read from local Nostr IDB cache', e);
    }

    // 2. Request new events from the network in the background and dump them into the store
    // Note: this also queries `activeWriteRelays`, which now includes the
    // submission relay, so profile lookups reach it too. That is harmless:
    // kind 0 is only read here (Marco never publishes it), and untrusted
    // relays cannot make content trusted.
    const profileRelays = Array.from(
      new Set([...DIRECTORY_RELAYS, ...this.activeWriteRelays])
    );
    this._requestSub = this.nostrRelay.pool
      .request(profileRelays, [
        {
          authors: [pubkey],
          kinds: [0, 3, 10002, 10063],
        },
      ])
      .subscribe({
        next: (event) => {
          this.store.add(event);
        },
        error: (err) => {
          console.error('Error fetching profile events:', err);
        },
      });
  }

  /**
   * Returns a promise that resolves once the user's contacts (kind 3) have
   * actually loaded, or after `timeout` ms if they never arrive. Note that
   * `ContactsModel` emits an empty array before the event is loaded, so this
   * deliberately does not resolve based on `_contactPubkeys` alone.
   *
   * @param {number} [timeout=5000] Timeout in milliseconds
   * @returns {Promise<boolean>} True if contacts loaded, false on timeout
   */
  whenContactsLoaded(timeout = 5000) {
    if (this._contactsLoaded) return Promise.resolve(true);
    if (!this._contactsPromise) return Promise.resolve(false);
    return Promise.race([
      this._contactsPromise.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), timeout)),
    ]);
  }

  /**
   * Registers a callback that fires once the user's contacts have loaded (or
   * immediately if they already have). Useful for re-fetching data that
   * depends on the follow list. Returns an unsubscribe function.
   *
   * @param {() => void} callback
   * @returns {() => void}
   */
  onContactsLoaded(callback) {
    if (this._contactsLoaded) {
      callback();
      return () => {};
    }
    this._contactsLoadedCallbacks.add(callback);
    return () => this._contactsLoadedCallbacks.delete(callback);
  }

  get userDisplayName() {
    if (this.profile) {
      if (this.profile.nip05) {
        return this.profile.nip05;
      }
      if (this.profile.displayName || this.profile.display_name) {
        return this.profile.displayName || this.profile.display_name;
      }
      if (this.profile.name) {
        return this.profile.name;
      }
    }

    // Fallback to npub
    if (this.nostrAuth.pubkey) {
      try {
        const npub = npubEncode(this.nostrAuth.pubkey);
        return `${npub.slice(0, 9)}...${npub.slice(-4)}`;
      } catch {
        return this.nostrAuth.pubkey;
      }
    }

    return 'Not connected';
  }

  async clearCache() {
    await this._cachePromise;
    if (this.cache) {
      await this.cache.deleteAllEvents();
    }
    // Clear persisted deletion state too, after letting any in-flight writes
    // land so they cannot resurrect a deletion we are about to remove.
    await Promise.allSettled([...this._pendingDeletionWrites]);
    this._persistedDeletionIds.clear();
    this._deletedReferencedIds.clear();
    this.store.deletes.clear?.();
    try {
      await this.localForage.clear(DELETIONS_STORE);
    } catch (e) {
      console.debug('[nostr-data] Failed to clear persisted deletions', e);
    }
  }

  _scheduleZapReceiptRefresh(events) {
    const newIds = new Set(events.map((e) => e.id));

    let changed = false;
    if (newIds.size !== this._lastPhotoIds.size) {
      changed = true;
    } else {
      for (const id of newIds) {
        if (!this._lastPhotoIds.has(id)) {
          changed = true;
          break;
        }
      }
    }

    if (!changed) return;
    this._lastPhotoIds = newIds;

    this._clearZapRefreshTimer();
    this._zapRefreshTimer = setTimeout(() => {
      this._zapRefreshTimer = null;
      this._refreshZapReceiptSubscription([...newIds]);
    }, 100);
  }

  _clearZapRefreshTimer() {
    if (this._zapRefreshTimer) {
      clearTimeout(this._zapRefreshTimer);
      this._zapRefreshTimer = null;
    }
  }

  _refreshZapReceiptSubscription(photoIds) {
    this._cleanupZapReceiptSubs();

    if (!photoIds || photoIds.length === 0) return;

    // Batch IDs into filters of <=100 to stay under relay REQ limits
    const BATCH_SIZE = 100;
    const filters = [];
    for (let i = 0; i < photoIds.length; i += BATCH_SIZE) {
      filters.push({
        kinds: [9735],
        '#e': photoIds.slice(i, i + BATCH_SIZE),
      });
    }

    // Reactive local query — emits whenever matching events are in the store
    this._zapReceiptsSub = this.store.timeline(filters).subscribe((events) => {
      this._updateZapReceipts(events);
    });

    // Load from IDB cache (fire-and-forget — store.add triggers timeline)
    this._cachePromise
      .then(() => this.cache.query(filters))
      .then((cachedEvents) => {
        if (cachedEvents && cachedEvents.length > 0) {
          for (const event of cachedEvents) {
            this.store.add(event);
          }
        }
      })
      .catch((e) => {
        console.warn('[nostr-data] Failed to read zap receipts from cache', e);
      });

    // Network request (fire-and-forget)
    this._zapReceiptsNetworkSub = this.nostrRelay.pool
      .request(this.activeReadRelays, filters)
      .subscribe({
        next: (event) => {
          this.store.add(event);
        },
        error: (err) => {
          console.error('[nostr-data] Error fetching zap receipts:', err);
        },
      });
  }

  _updateZapReceipts(events) {
    const grouped = {};
    for (const receipt of events) {
      for (const tag of receipt.tags) {
        if (tag[0] === 'e' && tag[1]) {
          if (!grouped[tag[1]]) grouped[tag[1]] = [];
          grouped[tag[1]].push(receipt);
        }
      }
    }
    this.zapReceipts = { ...this.zapReceipts, ...grouped };
  }

  _cleanupZapReceiptSubs() {
    if (this._zapReceiptsSub) {
      this._zapReceiptsSub.unsubscribe();
      this._zapReceiptsSub = null;
    }
    if (this._zapReceiptsNetworkSub) {
      this._zapReceiptsNetworkSub.unsubscribe();
      this._zapReceiptsNetworkSub = null;
    }
  }

  _cleanupProfileSubscriptions() {
    if (this._requestSub) {
      this._requestSub.unsubscribe();
      this._requestSub = null;
    }
    if (this._profileSub) {
      this._profileSub.unsubscribe();
      this._profileSub = null;
    }
    if (this._mailboxesSub) {
      this._mailboxesSub.unsubscribe();
      this._mailboxesSub = null;
    }
    if (this._contactsSub) {
      this._contactsSub.unsubscribe();
      this._contactsSub = null;
      this._contactPubkeys = null;
      this._contactsLoaded = false;
    }
    if (this._blossomSub) {
      this._blossomSub.unsubscribe();
      this._blossomSub = null;
    }
  }

  _cleanupSubscriptions() {
    this._cleanupProfileSubscriptions();
    if (this._photosSub) {
      this._photosSub.unsubscribe();
      this._photosSub = null;
    }
    if (this._photosNetworkSub) {
      this._photosNetworkSub.unsubscribe();
      this._photosNetworkSub = null;
    }
    if (this._contributionsSub) {
      this._contributionsSub.unsubscribe();
      this._contributionsSub = null;
    }
    this._cleanupZapReceiptSubs();
    this._clearZapRefreshTimer();
    if (this._incomingZapsNetworkSub) {
      this._incomingZapsNetworkSub.unsubscribe();
      this._incomingZapsNetworkSub = null;
    }
    if (this._activityPhotosNetworkSub) {
      this._activityPhotosNetworkSub.unsubscribe();
      this._activityPhotosNetworkSub = null;
    }
  }

  willDestroy() {
    super.willDestroy(...arguments);
    this.trustChanges$.complete();
    this._cleanupSubscriptions();
    this._clearProfileSubs();
    this._attemptedProfilePubkeys.clear();
    this._contactsLoadedCallbacks.clear();

    if (this._deletionsSub) {
      this._deletionsSub.unsubscribe();
      this._deletionsSub = null;
    }

    if (this._reconcileTimer) {
      clearTimeout(this._reconcileTimer);
      this._reconcileTimer = null;
    }

    if (this._insertSub) {
      this._insertSub.unsubscribe();
      this._insertSub = null;
    }

    if (this._stopPersisting) {
      this._stopPersisting();
    }

    if (this.cache) {
      this.cache.stop();
    }
  }
}
