import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import { Subject, EMPTY, of } from 'rxjs';
import Service from '@ember/service';
import NostrDataService, {
  MAX_TRACKED_EVENT_AUTHORS,
} from 'marco/services/nostr-data';
import { getGeohashPrefixesInBbox } from 'marco/utils/geohash-coverage';

function makePubkey(n) {
  return n.toString(16).padStart(64, '0');
}

function makeEventId(n) {
  return `e${n.toString(16).padStart(63, '0')}`;
}

function makeContactsEvent(pubkey, contactPubkeys, opts = {}) {
  const id = opts.id || makeEventId(1);
  const createdAt = opts.created_at || 1000;
  return {
    id,
    pubkey,
    kind: 3,
    created_at: createdAt,
    tags: contactPubkeys.map((pk) => ['p', pk, 'wss://relay.example']),
    content: '',
    sig: 'sig',
  };
}

function makePhotoEvent(pubkey, placeId, opts = {}) {
  const id = opts.id || makeEventId(100);
  const createdAt = opts.created_at || 2000;
  return {
    id,
    pubkey,
    kind: 360,
    created_at: createdAt,
    tags: [
      ['i', placeId],
      ['imeta', 'url https://example.com/photo.jpg', 'dim 800x600'],
    ],
    content: '',
    sig: 'sig',
  };
}

function makePhotoEventWithGeohash(pubkey, placeId, geohash, opts = {}) {
  const event = makePhotoEvent(pubkey, placeId, opts);
  event.tags.push(['g', geohash]);
  return event;
}

function makeDeletionEvent(pubkey, eventIds, opts = {}) {
  const id = opts.id || makeEventId(50);
  return {
    id,
    pubkey,
    kind: 5,
    created_at: opts.created_at || 5000,
    tags: eventIds.map((eid) => ['e', eid]),
    content: '',
    sig: 'sig',
  };
}

function makeZapReceiptEvent(pubkey, photoEventIds, opts = {}) {
  const id = opts.id || makeEventId(600);
  return {
    id,
    pubkey,
    kind: 9735,
    created_at: opts.created_at || 6000,
    tags: photoEventIds.map((eid) => ['e', eid]),
    content: '',
    sig: 'sig',
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Poll an async predicate until it is truthy. Condition-based, so tests wait
// only as long as the operation actually takes.
async function waitUntil(check, { timeout = 2000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await wait(interval);
  }
}

function setupNostrDataService(hooks) {
  setupTest(hooks);

  hooks.beforeEach(function () {
    const requestedFilters = [];
    const reqCalls = [];
    const reqMessages = new Subject();

    class StubNostrRelayService extends Service {
      pool = {
        relays$: new Subject(),
        request: (_relays, filters) => {
          requestedFilters.push(...filters);
          return EMPTY;
        },
        req: (_relays, filters) => {
          reqCalls.push(true);
          requestedFilters.push(...filters);
          return reqMessages;
        },
        publish: () => Promise.resolve([{ ok: true }]),
      };
    }

    this.owner.register('service:nostrRelay', StubNostrRelayService);
    this.owner.register('service:nostrData', NostrDataService);

    this.requestedFilters = requestedFilters;
    this.reqCalls = reqCalls;
    this.reqMessages = reqMessages;

    const service = this.owner.lookup('service:nostr-data');
    service.store.verifyEvent = undefined;
  });

  hooks.afterEach(async function () {
    const service = this.owner.lookup('service:nostr-data');
    await service.clearCache();
    await service.localForage.clear('event-relay-provenance');
  });
}

module('Unit | Service | nostr-data | contacts', function (hooks) {
  setupNostrDataService(hooks);

  test('loadProfile populates contacts from store via ContactsModel', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);
    const contactB = makePubkey(3);

    service.store.add(makeContactsEvent(pubkey, [contactA, contactB]));

    await service.loadProfile(pubkey);

    assert.ok(service.contacts, 'contacts is populated');
    assert.strictEqual(service.contacts.length, 2, 'two contacts');
    const pubkeys = service.contacts.map((c) => c.pubkey).sort();
    assert.deepEqual(
      pubkeys,
      [contactA, contactB].sort(),
      'contact pubkeys match'
    );
  });

  test('loadProfile tears down previous contacts subscription when called with a different pubkey', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkeyA = makePubkey(1);
    const pubkeyB = makePubkey(4);
    const contactA = makePubkey(2);

    service.store.add(makeContactsEvent(pubkeyA, [contactA]));
    await service.loadProfile(pubkeyA);

    assert.strictEqual(
      service.contacts.length,
      1,
      'contacts populated for pubkeyA'
    );

    // Switch to a different pubkey — this should tear down pubkeyA's subscription
    await service.loadProfile(pubkeyB);

    assert.deepEqual(
      service.contacts,
      [],
      'contacts is empty for pubkeyB (no kind 3 event)'
    );

    // Add a new contacts event for pubkeyA after the switch
    const newerEvent = makeContactsEvent(pubkeyA, [makePubkey(9)], {
      created_at: 2000,
    });
    service.store.add(newerEvent);

    // Give the subscriptions a tick to propagate
    await new Promise((r) => setTimeout(r, 50));

    assert.deepEqual(
      service.contacts,
      [],
      'contacts remains empty — old subscription was torn down'
    );
  });

  test('loadProfile network request includes kind 3', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkey = makePubkey(1);
    await service.loadProfile(pubkey);

    const kindsFilter = this.requestedFilters.find((f) =>
      f.authors?.includes(pubkey)
    );
    assert.ok(kindsFilter, 'filter with authors was requested');
    assert.ok(kindsFilter.kinds.includes(3), 'kinds includes 3 (contacts)');
    assert.deepEqual(
      kindsFilter.kinds.sort(),
      [0, 3, 10002, 10063].sort(),
      'kinds match expected set'
    );
  });

  test('whenContactsLoaded resolves after contacts are loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);

    // Start loadProfile (sets up the deferred + subscriptions)
    await service.loadProfile(pubkey);

    // Contacts not loaded yet — whenContactsLoaded should not resolve yet
    // (it will resolve after timeout, but we'll add the event first)

    // Add a contacts event to the store — the ContactsModel subscription fires
    service.store.add(makeContactsEvent(pubkey, [contactA]));

    // Give the model a tick to process
    await new Promise((r) => setTimeout(r, 50));

    await service.whenContactsLoaded();

    assert.ok(service._contactPubkeys, 'contacts loaded');
    assert.true(
      service._contactPubkeys.has(contactA),
      'contact pubkey present'
    );
  });

  test('whenContactsLoaded resolves immediately when contacts already loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);

    service.store.add(makeContactsEvent(pubkey, [contactA]));
    await service.loadProfile(pubkey);
    await new Promise((r) => setTimeout(r, 50));

    // Contacts are already loaded — whenContactsLoaded should resolve immediately
    await service.whenContactsLoaded();

    assert.true(service._contactPubkeys.has(contactA), 'contacts available');
  });

  test('whenContactsLoaded resolves immediately when no profile loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    // No loadProfile called — should resolve immediately
    await service.whenContactsLoaded();

    assert.true(true, 'resolved without hanging');
  });

  test('whenContactsLoaded does not resolve on an empty ContactsModel emission', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(1);

    // loadProfile subscribes to ContactsModel, which emits an empty array
    // *before* the kind 3 event exists. That must not count as "loaded".
    await service.loadProfile(pubkey);
    await new Promise((r) => setTimeout(r, 50));

    assert.false(service._contactsLoaded, 'not marked as loaded');
    assert.notOk(service._contactPubkeys?.size, 'no contact pubkeys yet');

    const loaded = await service.whenContactsLoaded(150);
    assert.false(loaded, 'times out without contacts');
  });

  test('onContactsLoaded fires once the kind 3 event loads', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);

    await service.loadProfile(pubkey);

    let fired = 0;
    const unsubscribe = service.onContactsLoaded(() => {
      fired++;
    });
    assert.strictEqual(fired, 0, 'not fired before contacts load');

    service.store.add(makeContactsEvent(pubkey, [contactA]));
    await new Promise((r) => setTimeout(r, 50));

    assert.strictEqual(fired, 1, 'fired after contacts load');
    unsubscribe();
  });

  test('onContactsLoaded fires immediately when contacts already loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);

    service.store.add(makeContactsEvent(pubkey, [contactA]));
    await service.loadProfile(pubkey);
    await new Promise((r) => setTimeout(r, 50));

    let fired = 0;
    service.onContactsLoaded(() => {
      fired++;
    });
    assert.strictEqual(fired, 1, 'fired synchronously');
  });

  test('kind 3 events are persisted to IDB cache', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    // Wait for the IDB cache to be ready before adding events
    await service._cachePromise;

    const pubkey = makePubkey(1);
    const contactA = makePubkey(2);
    const event = makeContactsEvent(pubkey, [contactA], { id: makeEventId(5) });

    service.store.add(event);

    // Wait for the persistEventsToCache batch (1s) plus some margin
    await new Promise((r) => setTimeout(r, 1500));

    const cached = await service.cache.query([
      { kinds: [3], authors: [pubkey] },
    ]);
    assert.strictEqual(cached.length, 1, 'kind 3 event is in IDB cache');
    assert.strictEqual(cached[0].id, event.id, 'cached event id matches');
  });
});

module('Unit | Service | nostr-data | relay configuration', function (hooks) {
  setupNostrDataService(hooks);

  test('mailboxReadRelays normalizes mailbox inbox URLs', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(service.mailboxReadRelays, [], 'empty when no mailboxes');

    service.mailboxes = {
      inboxes: ['WSS://Relay.Example.COM/', 'relay.two.example'],
      outboxes: [],
    };

    assert.deepEqual(
      service.mailboxReadRelays,
      ['wss://relay.example.com', 'wss://relay.two.example'],
      'normalizes and filters invalid URLs'
    );
  });

  test('mailboxWriteRelays returns empty array without mailboxes', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(service.mailboxWriteRelays, [], 'empty when no mailboxes');

    service.mailboxes = {
      inboxes: [],
      outboxes: ['WSS://Outbox.Example.COM/'],
    };

    assert.deepEqual(
      service.mailboxWriteRelays,
      ['wss://outbox.example.com'],
      'normalizes outbox URLs'
    );
  });

  test('configuredReadRelays includes the untrusted submission relay and merges mailbox and custom relays with dedupe and exclusions', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.configuredReadRelays,
      ['wss://submit.nostr.kosmos.org'],
      'submission relay is a configured (untrusted) read relay by default'
    );

    service.mailboxes = { inboxes: ['wss://a.example'], outboxes: [] };
    service.settings.nostrReadRelays = ['wss://a.example/', 'wss://b.example'];

    assert.deepEqual(
      service.configuredReadRelays,
      ['wss://submit.nostr.kosmos.org', 'wss://a.example', 'wss://b.example'],
      'merges and deduplicates (normalized)'
    );

    service.settings.nostrReadRelayExclusions = ['wss://a.example'];

    assert.deepEqual(
      service.configuredReadRelays,
      ['wss://submit.nostr.kosmos.org', 'wss://b.example'],
      'exclusions remove mailbox relays'
    );

    service.settings.nostrReadRelayExclusions = [
      'wss://submit.nostr.kosmos.org',
    ];

    assert.deepEqual(
      service.configuredReadRelays,
      ['wss://a.example', 'wss://b.example'],
      'the submission relay can be excluded by the user'
    );
  });

  test('requiredReadRelays does not include the untrusted submission relay', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.requiredReadRelays,
      ['wss://nostr.kosmos.org'],
      'required read relays stay kosmos-only'
    );
    assert.notOk(
      service.requiredReadRelays.includes('wss://submit.nostr.kosmos.org'),
      'submission relay is never a required (and therefore trusted) relay'
    );
  });

  test('configuredWriteRelays merges mailbox outboxes with custom write relays', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.mailboxes = { inboxes: [], outboxes: ['wss://out.example'] };
    service.settings.nostrWriteRelays = ['wss://custom.example'];

    assert.deepEqual(
      service.configuredWriteRelays,
      ['wss://out.example', 'wss://custom.example'],
      'merges mailbox and custom write relays'
    );

    service.settings.nostrWriteRelayExclusions = ['wss://out.example'];

    assert.deepEqual(
      service.configuredWriteRelays,
      ['wss://custom.example'],
      'exclusions apply to write relays'
    );
  });

  test('activeReadRelays puts required relays first and appends custom', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.activeReadRelays,
      ['wss://nostr.kosmos.org', 'wss://submit.nostr.kosmos.org'],
      'default is required plus the untrusted submission relay'
    );

    service.settings.nostrReadRelays = ['wss://custom.example'];

    assert.deepEqual(
      service.activeReadRelays,
      [
        'wss://nostr.kosmos.org',
        'wss://submit.nostr.kosmos.org',
        'wss://custom.example',
      ],
      'required first, then configured defaults, then custom'
    );
  });

  test('requiredWriteRelays defaults to the submission relay', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.requiredWriteRelays,
      ['wss://submit.nostr.kosmos.org'],
      'photos are published to the submission relay by default'
    );
  });

  test('activeWriteRelays returns the submission relay when nothing else is configured', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.activeWriteRelays,
      ['wss://submit.nostr.kosmos.org'],
      'submission relay is the only default write relay'
    );
  });

  test('trustedRelays includes required read relays plus user-marked trusted relays', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    assert.deepEqual(
      service.trustedRelays,
      ['wss://nostr.kosmos.org'],
      'default is required read relays only'
    );

    service.settings.nostrTrustedRelays = ['wss://custom.example'];

    assert.deepEqual(
      service.trustedRelays,
      ['wss://nostr.kosmos.org', 'wss://custom.example'],
      'merges custom trusted relays'
    );
  });
});

module('Unit | Service | nostr-data | provenance', function (hooks) {
  setupNostrDataService(hooks);

  test('_recordProvenance accumulates relays for an event and persists them', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const eventId = makeEventId(900);

    service._recordProvenance(eventId, 'wss://one.example');
    service._recordProvenance(eventId, 'wss://two.example');
    service._recordProvenance(eventId, 'wss://one.example'); // duplicate

    const relays = service._eventRelays.get(eventId);
    assert.strictEqual(relays.size, 2, 'accumulates unique relays');
    assert.true(relays.has('wss://one.example'), 'has first relay');
    assert.true(relays.has('wss://two.example'), 'has second relay');

    const persisted = await service.localForage.get(
      'event-relay-provenance',
      eventId
    );
    assert.deepEqual(
      persisted.sort(),
      ['wss://one.example', 'wss://two.example'],
      'persists to localForage'
    );
  });

  test('kind 5 deletion events remove provenance for referenced events by the same author', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const deadId = makeEventId(901);
    const author = makePubkey(50);

    // The referenced event must be known to the store so its authorship can
    // be verified against the deletion.
    service.store.add(makePhotoEvent(author, 'osm:node:901', { id: deadId }));
    service._recordProvenance(deadId, 'wss://one.example');

    // The store routes kind-5 events to its DeleteManager, which emits
    // deleted$ synchronously from add() — provenance is dropped immediately.
    service.store.add(makeDeletionEvent(author, [deadId]));

    assert.false(
      service._eventRelays.has(deadId),
      'provenance removed from memory'
    );
    const persisted = await service.localForage.get(
      'event-relay-provenance',
      deadId
    );
    assert.strictEqual(persisted, null, 'provenance removed from localForage');
  });

  test('kind 5 deletion events by a different author do not remove provenance', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const victimId = makeEventId(903);
    const victimAuthor = makePubkey(51);
    const attackerAuthor = makePubkey(52);

    service.store.add(
      makePhotoEvent(victimAuthor, 'osm:node:903', { id: victimId })
    );
    service._recordProvenance(victimId, 'wss://one.example');

    // Attacker tries to delete the victim's event.
    service.store.add(makeDeletionEvent(attackerAuthor, [victimId]));

    assert.true(
      service._eventRelays.has(victimId),
      'provenance is preserved for a cross-author deletion'
    );
    const persisted = await service.localForage.get(
      'event-relay-provenance',
      victimId
    );
    assert.deepEqual(
      persisted,
      ['wss://one.example'],
      'persisted provenance is preserved'
    );
  });

  test('kind 5 deletion events referencing an unknown event do not remove provenance', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const unknownId = makeEventId(904);
    const author = makePubkey(53);

    service._recordProvenance(unknownId, 'wss://one.example');

    service.store.add(makeDeletionEvent(author, [unknownId]));

    assert.true(
      service._eventRelays.has(unknownId),
      'provenance is preserved when authorship cannot be verified'
    );
  });

  test('_eventAuthors is bounded and evicts the oldest entries', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    for (let i = 0; i <= MAX_TRACKED_EVENT_AUTHORS; i++) {
      service._trackEventAuthor(makeEventId(i), makePubkey(i));
    }

    assert.strictEqual(
      service._eventAuthors.size,
      MAX_TRACKED_EVENT_AUTHORS,
      'map stays at the cap'
    );
    assert.false(
      service._eventAuthors.has(makeEventId(0)),
      'oldest entry was evicted'
    );
    assert.strictEqual(
      service._eventAuthors.get(makeEventId(MAX_TRACKED_EVENT_AUTHORS)),
      makePubkey(MAX_TRACKED_EVENT_AUTHORS),
      'newest entry is retained'
    );
  });

  test('_hydrateProvenance restores persisted provenance', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const eventId = makeEventId(902);

    await service.localForage.set('event-relay-provenance', eventId, [
      'wss://x.example',
    ]);

    await service._hydrateProvenance();

    const relays = service._eventRelays.get(eventId);
    assert.ok(relays, 'provenance restored');
    assert.true(relays.has('wss://x.example'), 'contains the relay');
  });

  test('_requestContentWithProvenance records provenance and adds events to the store', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const eventId = makeEventId(903);
    const pubkey = makePubkey(60);

    service._requestContentWithProvenance(
      ['wss://relay.test'],
      [{ kinds: [360] }],
      'test'
    );

    const photoEvent = makePhotoEvent(pubkey, 'osm:node:1', { id: eventId });
    this.reqMessages.next({
      type: 'EVENT',
      event: photoEvent,
      from: 'wss://relay.test',
    });

    await wait(50);

    const relays = service._eventRelays.get(eventId);
    assert.ok(relays, 'provenance recorded');
    assert.true(
      relays.has('wss://relay.test'),
      'contains the relay the event came from'
    );
    assert.true(service.store.hasEvent(eventId), 'event added to store');
  });

  test('getEventRelays returns normalized relays for an event', function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const eventId = makeEventId(904);

    service._recordProvenance(eventId, 'wss://one.example/');
    service._recordProvenance(eventId, 'WSS://Two.Example');

    assert.deepEqual(
      service.getEventRelays(eventId).sort(),
      ['wss://one.example', 'wss://two.example'],
      'returns normalized, unique relays'
    );
    assert.deepEqual(
      service.getEventRelays('unknown-event'),
      [],
      'returns an empty array for unknown events'
    );
  });

  test('recordPublishResult records only successful relays into provenance', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const eventId = makeEventId(905);

    service.recordPublishResult(eventId, [
      { ok: true, from: 'wss://accepted.example' },
      { ok: false, from: 'wss://rejected.example', message: 'blocked' },
    ]);

    const relays = service._eventRelays.get(eventId);
    assert.ok(relays, 'provenance recorded');
    assert.true(
      relays.has('wss://accepted.example'),
      'accepted relay is recorded'
    );
    assert.false(
      relays.has('wss://rejected.example'),
      'rejected relay is not recorded'
    );

    const persisted = await service.localForage.get(
      'event-relay-provenance',
      eventId
    );
    assert.deepEqual(
      persisted,
      ['wss://accepted.example'],
      'accepted relay is persisted'
    );
  });
});

module('Unit | Service | nostr-data | trust evaluation', function (hooks) {
  setupNostrDataService(hooks);

  test('isTrustedEvent trusts content from followed contacts', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const followedPubkey = makePubkey(2);

    // User follows followedPubkey
    service.store.add(makeContactsEvent(userPubkey, [followedPubkey]));
    await service.loadProfile(userPubkey);

    // Photo from followed contact (no trusted relay provenance)
    const photoEvent = makePhotoEvent(followedPubkey, 'osm:node:123', {
      id: makeEventId(200),
    });
    service.store.add(photoEvent);

    assert.true(
      service.isTrustedEvent(photoEvent),
      'photo from followed contact is trusted'
    );
  });

  test('isTrustedEvent does not trust content from unfollowed pubkeys', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const followedPubkey = makePubkey(2);
    const unfollowedPubkey = makePubkey(3);

    // User follows followedPubkey (but NOT unfollowedPubkey)
    service.store.add(makeContactsEvent(userPubkey, [followedPubkey]));
    await service.loadProfile(userPubkey);

    // Photo from unfollowed pubkey (no trusted relay provenance)
    const photoEvent = makePhotoEvent(unfollowedPubkey, 'osm:node:123', {
      id: makeEventId(201),
    });
    service.store.add(photoEvent);

    assert.false(
      service.isTrustedEvent(photoEvent),
      'photo from unfollowed pubkey is not trusted'
    );
  });

  test('isTrustedEvent still trusts own content (regression)', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    service.nostrAuth = { pubkey: userPubkey };

    await service.loadProfile(userPubkey);

    // Photo from the user themselves
    const photoEvent = makePhotoEvent(userPubkey, 'osm:node:123', {
      id: makeEventId(202),
    });
    service.store.add(photoEvent);

    assert.true(service.isTrustedEvent(photoEvent), 'own photo is trusted');
  });

  test('isTrustedEvent still trusts content from trusted relays (regression)', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const randomPubkey = makePubkey(99);

    await service.loadProfile(userPubkey);

    // Photo from random pubkey
    const photoEvent = makePhotoEvent(randomPubkey, 'osm:node:123', {
      id: makeEventId(203),
    });
    service.store.add(photoEvent);

    // Simulate provenance: photo was seen on a trusted relay
    const trustedRelay = 'wss://nostr.kosmos.org';
    service._recordProvenance(photoEvent.id, trustedRelay);

    assert.true(
      service.isTrustedEvent(photoEvent),
      'photo from trusted relay is trusted'
    );
  });

  test('submission-relay content stays untrusted until seen on nostr.kosmos.org', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const randomPubkey = makePubkey(99);

    await service.loadProfile(userPubkey);

    const photoEvent = makePhotoEvent(randomPubkey, 'osm:node:123', {
      id: makeEventId(205),
    });
    service.store.add(photoEvent);

    const submissionRelay = 'wss://submit.nostr.kosmos.org';
    service._recordProvenance(photoEvent.id, submissionRelay);

    assert.deepEqual(
      service.activeReadRelays,
      ['wss://nostr.kosmos.org', submissionRelay],
      'submission relay is configured for reads'
    );
    assert.notOk(
      service.trustedRelays.includes(submissionRelay),
      'submission relay is not trusted'
    );
    assert.false(
      service.isTrustedEvent(photoEvent),
      'content seen only on the submission relay is not trusted'
    );

    // Now the event is also observed on the trusted relay
    service._recordProvenance(photoEvent.id, 'wss://nostr.kosmos.org');

    assert.true(
      service.isTrustedEvent(photoEvent),
      'content is trusted once seen on nostr.kosmos.org'
    );
  });

  test('isTrustedEvent re-evaluates when contacts change', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const followedPubkey = makePubkey(2);

    // Load profile first (no contacts yet)
    await service.loadProfile(userPubkey);

    // Create a photo from followedPubkey (who is not yet followed)
    const photoEvent = makePhotoEvent(followedPubkey, 'osm:node:456', {
      id: makeEventId(204),
    });

    // Photo should be untrusted initially (no contacts loaded yet)
    assert.false(
      service.isTrustedEvent(photoEvent),
      'photo is untrusted before contacts load'
    );

    // Now load contacts (user follows followedPubkey)
    service.store.add(
      makeContactsEvent(userPubkey, [followedPubkey], {
        id: makeEventId(300),
        created_at: 3000,
      })
    );

    // Give the contacts subscription a tick to propagate
    await new Promise((r) => setTimeout(r, 50));

    // Photo should now be trusted (contacts loaded)
    assert.true(
      service.isTrustedEvent(photoEvent),
      'photo is trusted after contacts load'
    );
  });

  test('partitionByTrust always passes kind 5 deletions through as trusted', function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const untrustedPk = makePubkey(70);
    const authorPk = makePubkey(71);

    const untrustedPhoto = makePhotoEvent(untrustedPk, 'osm:node:1', {
      id: makeEventId(904),
    });
    const deletion = makeDeletionEvent(authorPk, [untrustedPhoto.id], {
      id: makeEventId(905),
    });

    const { trusted, untrusted } = service.partitionByTrust([
      untrustedPhoto,
      deletion,
    ]);

    assert.strictEqual(trusted.length, 1, 'one trusted event');
    assert.strictEqual(trusted[0].kind, 5, 'deletion is trusted');
    assert.strictEqual(untrusted.length, 1, 'one untrusted event');
    assert.strictEqual(untrusted[0].kind, 360, 'photo is untrusted');
  });
});

module('Unit | Service | nostr-data | geohash loading', function (hooks) {
  setupNostrDataService(hooks);

  const BERLIN_BBOX = {
    minLat: 52.5,
    minLon: 13.4,
    maxLat: 52.55,
    maxLon: 13.45,
  };

  test('requests kind 360 events for missing geohash prefixes and marks them loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const expected = getGeohashPrefixesInBbox(BERLIN_BBOX);
    assert.ok(expected.length > 0, 'bbox produces prefixes');

    await service.loadPlacesInBounds(BERLIN_BBOX);

    assert.strictEqual(this.reqCalls.length, 1, 'one network request made');
    const filter = this.requestedFilters.find((f) => f['#g']);
    assert.ok(filter, 'geohash filter was requested');
    assert.deepEqual(filter.kinds, [360], 'requests kind 360');
    assert.deepEqual(
      filter['#g'].sort(),
      expected.sort(),
      'covers all prefixes'
    );
    for (const p of expected) {
      assert.true(
        service.loadedGeohashPrefixes.has(p),
        `prefix ${p} marked loaded`
      );
    }
  });

  test('skips prefixes that were already loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPlacesInBounds(BERLIN_BBOX);
    const firstReqCalls = this.reqCalls.length;

    await service.loadPlacesInBounds(BERLIN_BBOX);

    assert.strictEqual(
      this.reqCalls.length,
      firstReqCalls,
      'no additional network request'
    );
  });

  test('hydrates matching cached photos into the store', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    await service._cachePromise;

    const pk = makePubkey(80);
    const geohash = getGeohashPrefixesInBbox(BERLIN_BBOX)[0];
    const cached = makePhotoEventWithGeohash(pk, 'osm:node:700', geohash, {
      id: makeEventId(700),
      created_at: 4000,
    });
    await service.cache.add(cached);

    await service.loadPlacesInBounds(BERLIN_BBOX);

    assert.true(
      service.store.hasEvent(cached.id),
      'cached photo added to store'
    );
  });
});

module('Unit | Service | nostr-data | place photos', function (hooks) {
  setupNostrDataService(hooks);

  test('sets entity id and streams photos for the place', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pk = makePubkey(81);
    const photoId = makeEventId(800);

    await service.loadPhotosForPlace({ osmId: '800', osmType: 'node' });
    assert.strictEqual(
      service._currentPlaceEntityId,
      'osm:node:800',
      'entity id set'
    );

    service._recordProvenance(photoId, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pk, 'osm:node:800', { id: photoId }));

    // v7 batches timeline emissions on a ~16ms window; wait for the flush.
    await wait(50);

    assert.strictEqual(service.placePhotos.length, 1, 'photo visible');
  });

  test('calling with the same place twice does not tear down subscriptions', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPhotosForPlace({ osmId: '800', osmType: 'node' });
    const firstSub = service._photosSub;

    await service.loadPhotosForPlace({ osmId: '800', osmType: 'node' });

    assert.strictEqual(
      service._photosSub,
      firstSub,
      'same subscription retained'
    );
  });

  test('switching places resets state and re-subscribes', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pk = makePubkey(82);
    const idA = makeEventId(801);
    const idB = makeEventId(802);

    await service.loadPhotosForPlace({ osmId: '800', osmType: 'node' });
    service._recordProvenance(idA, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pk, 'osm:node:800', { id: idA }));
    await wait(50);
    assert.strictEqual(service.placePhotos.length, 1, 'place 800 has photo');

    await service.loadPhotosForPlace({ osmId: '801', osmType: 'node' });
    assert.deepEqual(service.placePhotos, [], 'photos cleared');
    assert.strictEqual(
      service._currentPlaceEntityId,
      'osm:node:801',
      'entity id updated'
    );

    service._recordProvenance(idB, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pk, 'osm:node:801', { id: idB }));
    await wait(50);
    assert.strictEqual(service.placePhotos.length, 1, 'new place has photo');
    assert.strictEqual(service.placePhotos[0].id, idB);
  });

  test('null place clears state and tears down subscription', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pk = makePubkey(83);
    const idA = makeEventId(803);

    await service.loadPhotosForPlace({ osmId: '800', osmType: 'node' });
    service._recordProvenance(idA, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pk, 'osm:node:800', { id: idA }));
    await wait(50);
    assert.strictEqual(service.placePhotos.length, 1);

    await service.loadPhotosForPlace(null);

    assert.deepEqual(service.placePhotos, [], 'photos cleared');
    assert.strictEqual(
      service._currentPlaceEntityId,
      null,
      'entity id cleared'
    );
    assert.strictEqual(service._photosSub, null, 'subscription torn down');
  });

  test('placePhotos hides untrusted photos by default and counts them', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pkA = makePubkey(84);
    const pkB = makePubkey(85);
    const trustedId = makeEventId(900);
    const untrustedId = makeEventId(901);

    await service.loadPhotosForPlace({ osmId: '900', osmType: 'node' });

    service._recordProvenance(trustedId, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pkA, 'osm:node:900', { id: trustedId }));
    service.store.add(makePhotoEvent(pkB, 'osm:node:900', { id: untrustedId }));

    await wait(50);

    assert.deepEqual(
      service.placePhotos.map((e) => e.id),
      [trustedId],
      'only trusted shown'
    );
    assert.strictEqual(service.untrustedContentCount, 1, 'untrusted counted');
  });

  test('toggleShowUntrustedContent reveals all photos and toggles back', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pkA = makePubkey(86);
    const pkB = makePubkey(87);
    const trustedId = makeEventId(902);
    const untrustedId = makeEventId(903);

    await service.loadPhotosForPlace({ osmId: '901', osmType: 'node' });

    service._recordProvenance(trustedId, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pkA, 'osm:node:901', { id: trustedId }));
    service.store.add(makePhotoEvent(pkB, 'osm:node:901', { id: untrustedId }));

    await wait(50);

    service.toggleShowUntrustedContent();
    assert.strictEqual(service.placePhotos.length, 2, 'all photos shown');
    assert.strictEqual(service.untrustedContentCount, 1, 'count unchanged');

    service.toggleShowUntrustedContent();
    assert.strictEqual(service.placePhotos.length, 1, 'back to trusted only');
  });

  test('revealPlacePhotoAuthor reveals only that author and recounts', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pkA = makePubkey(88);
    const pkB = makePubkey(89);
    const trustedId = makeEventId(910);
    const authorAId = makeEventId(911);
    const authorBId = makeEventId(912);

    await service.loadPhotosForPlace({ osmId: '910', osmType: 'node' });

    service._recordProvenance(trustedId, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pkA, 'osm:node:910', { id: trustedId }));
    service.store.add(makePhotoEvent(pkA, 'osm:node:910', { id: authorAId }));
    service.store.add(makePhotoEvent(pkB, 'osm:node:910', { id: authorBId }));

    await wait(50);

    assert.deepEqual(
      service.placePhotos.map((e) => e.id),
      [trustedId],
      'only trusted shown initially'
    );
    assert.strictEqual(
      service.untrustedContentCount,
      2,
      'two untrusted hidden'
    );

    assert.true(
      service.revealPlacePhotoAuthor(authorAId),
      'returns true for a known event'
    );

    assert.deepEqual(
      service.placePhotos.map((e) => e.id).sort(),
      [trustedId, authorAId].sort(),
      "author A's untrusted photo is revealed"
    );
    assert.false(
      service.placePhotos.some((e) => e.id === authorBId),
      "author B's untrusted photo stays hidden"
    );
    assert.strictEqual(service.untrustedContentCount, 1, 'count decremented');
  });

  test('revealPlacePhotoAuthor returns false for an event that is not loaded', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPhotosForPlace({ osmId: '911', osmType: 'node' });

    assert.false(
      service.revealPlacePhotoAuthor(makeEventId(999)),
      'returns false for an unknown event'
    );
    assert.strictEqual(service.untrustedContentCount, 0, 'nothing to reveal');
  });

  test('revealPlacePhotoAuthor is cleared when the place changes', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pk = makePubkey(90);
    const untrustedId = makeEventId(920);

    await service.loadPhotosForPlace({ osmId: '920', osmType: 'node' });
    service.store.add(makePhotoEvent(pk, 'osm:node:920', { id: untrustedId }));

    await wait(50);

    service.revealPlacePhotoAuthor(untrustedId);
    assert.strictEqual(service.placePhotos.length, 1, 'author revealed');

    await service.loadPhotosForPlace({ osmId: '921', osmType: 'node' });

    assert.deepEqual(
      [...service.revealedUntrustedAuthors],
      [],
      'revealed authors cleared for the next place'
    );
  });

  test('own photos are shown without provenance', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const myPubkey = makePubkey(95);
    service.nostrAuth = { pubkey: myPubkey };
    const ownId = makeEventId(950);

    await service.loadPhotosForPlace({ osmId: '950', osmType: 'node' });
    service.store.add(makePhotoEvent(myPubkey, 'osm:node:950', { id: ownId }));

    await wait(50);

    assert.strictEqual(
      service.placePhotos.length,
      1,
      'own photo shown without provenance'
    );
    assert.strictEqual(service.untrustedContentCount, 0);
  });

  test('keeps streaming place photos after a relay EOSEs', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pk = makePubkey(90);
    const slowId = makeEventId(904);

    await service.loadPhotosForPlace({ osmId: '902', osmType: 'node' });

    // The submission relay answers first (EOSE). A one-shot request with
    // `completeOnAllEose()` would complete here and drop the slower relay.
    this.reqMessages.next({
      type: 'EOSE',
      from: 'wss://submit.nostr.kosmos.org',
    });

    // The trusted relay answers afterwards with the actual place photo.
    this.reqMessages.next({
      type: 'EVENT',
      from: 'wss://nostr.kosmos.org',
      event: makePhotoEvent(pk, 'osm:node:902', { id: slowId }),
    });

    await wait(50);

    assert.deepEqual(
      service.placePhotos.map((e) => e.id),
      [slowId],
      'photo from the slower relay is shown'
    );
  });

  test('keeps the live place photo subscription for the same place', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPhotosForPlace({ osmId: '903', osmType: 'node' });
    const first = service._photosNetworkSub;

    await service.loadPhotosForPlace({ osmId: '903', osmType: 'node' });

    assert.strictEqual(
      service._photosNetworkSub,
      first,
      'same live subscription retained'
    );
    assert.notOk(first.closed, 'it is still open');
  });

  test('loadProfile keeps the live place photo subscription alive (regression)', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const userPubkey = makePubkey(90);
    const pk = makePubkey(91);
    const newPhotoId = makeEventId(910);

    // Simulate a place opened via deep link before the stored Nostr session
    // finishes restoring: the place photo subscriptions are already open.
    await service.loadPhotosForPlace({ osmId: '910', osmType: 'node' });
    const timelineSub = service._photosSub;
    const networkSub = service._photosNetworkSub;
    assert.ok(timelineSub, 'place photo timeline subscription open');

    // Session restore then loads the user's profile.
    await service.loadProfile(userPubkey);

    assert.strictEqual(
      service._photosSub,
      timelineSub,
      'loadProfile did not tear down the place photo timeline subscription'
    );
    assert.strictEqual(
      service._photosNetworkSub,
      networkSub,
      'loadProfile did not tear down the live place photo subscription'
    );
    assert.notOk(timelineSub.closed, 'timeline subscription still open');

    // A photo uploaded afterwards must show up without reopening the place.
    service._recordProvenance(newPhotoId, 'wss://nostr.kosmos.org');
    service.store.add(makePhotoEvent(pk, 'osm:node:910', { id: newPhotoId }));
    await wait(50);

    assert.deepEqual(
      service.placePhotos.map((e) => e.id),
      [newPhotoId],
      'newly uploaded photo is streamed into placePhotos'
    );
  });

  test('closes the live place photo subscription when switching places', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPhotosForPlace({ osmId: '903', osmType: 'node' });
    const first = service._photosNetworkSub;

    await service.loadPhotosForPlace({ osmId: '904', osmType: 'node' });

    assert.ok(first.closed, 'previous live subscription closed');
    assert.notStrictEqual(
      service._photosNetworkSub,
      first,
      'a new live subscription was opened'
    );
  });

  test('closes the live place photo subscription for a null place', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadPhotosForPlace({ osmId: '905', osmType: 'node' });
    const sub = service._photosNetworkSub;

    await service.loadPhotosForPlace(null);

    assert.ok(sub.closed, 'live subscription closed');
    assert.strictEqual(service._photosNetworkSub, null);
  });
});

module('Unit | Service | nostr-data | my contributions', function (hooks) {
  setupNostrDataService(hooks);

  test('returns early when pubkey is null', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    await service.loadMyContributions(null);

    assert.deepEqual(service.myContributionEvents, [], 'no events loaded');
    assert.strictEqual(
      service._contributionsSub,
      null,
      'no subscription created'
    );
  });

  test('loads own photos from store into myContributionEvents', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const myPk = makePubkey(60);
    const photoId = makeEventId(600);

    service.store.add(makePhotoEvent(myPk, 'osm:node:600', { id: photoId }));

    await service.loadMyContributions(myPk);

    assert.strictEqual(
      service.myContributionEvents.length,
      1,
      'photo in contributions'
    );
    assert.strictEqual(service.myContributionEvents[0].id, photoId);
    const subscription = service._contributionsSub;
    await service.loadContributions(makePubkey(62));
    assert.strictEqual(service._contributionsSub, subscription);
    assert.strictEqual(service.myContributionEvents[0].id, photoId);
  });

  test('requests own contributions from network with correct filter', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const myPk = makePubkey(61);

    await service.loadMyContributions(myPk);

    const filter = this.requestedFilters.find((f) => f.authors?.includes(myPk));
    assert.ok(filter, 'filter for own pubkey requested');
    assert.deepEqual(filter.kinds.sort(), [360, 5].sort(), 'kinds 360 and 5');
  });
});

module('Unit | Service | nostr-data | activity photos', function (hooks) {
  setupNostrDataService(hooks);

  test('loadActivityPhotos defers when contacts are not loaded yet', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    // _contactPubkeys is null initially (no loadProfile called)
    assert.strictEqual(service._contactPubkeys, null);

    await service.loadActivityPhotos(1000, 'home');

    // No network request should have been made
    const photoFilters = this.requestedFilters.filter(
      (f) => f.kinds?.includes(360) && f.authors
    );
    assert.strictEqual(photoFilters.length, 0, 'no request without contacts');
  });

  test('loadActivityPhotos batches >100 pubkeys into multiple filters', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    // Create 250 contact pubkeys
    const contactPubkeys = Array.from({ length: 250 }, (_, i) =>
      makePubkey(100 + i)
    );

    // Load contacts so _contactPubkeys is populated
    service.store.add(makeContactsEvent(userPubkey, contactPubkeys));
    await service.loadProfile(userPubkey);

    await service.loadActivityPhotos(1000, 'home');

    const photoFilters = this.requestedFilters.filter(
      (f) => f.kinds?.includes(360) && f.authors && f.since !== undefined
    );
    assert.strictEqual(
      photoFilters.length,
      3,
      '250 pubkeys → 3 filters (100+100+50)'
    );
    assert.strictEqual(photoFilters[0].authors.length, 100);
    assert.strictEqual(photoFilters[1].authors.length, 100);
    assert.strictEqual(photoFilters[2].authors.length, 50);
  });

  test('loadActivityPhotos includes since in filter', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const contactPubkey = makePubkey(2);

    service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
    await service.loadProfile(userPubkey);

    const since = 12345;
    await service.loadActivityPhotos(since, 'home');

    const photoFilter = this.requestedFilters.find(
      (f) => f.kinds?.includes(360) && f.authors && f.since !== undefined
    );
    assert.ok(photoFilter, 'photo filter with since found');
    assert.strictEqual(photoFilter.since, since, 'since value matches');
    assert.deepEqual(photoFilter.kinds, [360], 'requests kind 360');
  });

  test('loadActivityPhotos re-triggers when contacts arrive', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const contactPubkey = makePubkey(2);

    // Call loadActivityPhotos before contacts are loaded
    await service.loadActivityPhotos(1000, 'home');

    const beforeCount = this.requestedFilters.filter(
      (f) => f.kinds?.includes(360) && f.authors && f.since !== undefined
    ).length;
    assert.strictEqual(beforeCount, 0, 'no request before contacts');

    // Now load contacts — the ContactsModel callback should re-trigger
    service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
    await service.loadProfile(userPubkey);

    // Give the callback a tick to propagate
    await new Promise((r) => setTimeout(r, 50));

    const afterCount = this.requestedFilters.filter(
      (f) => f.kinds?.includes(360) && f.authors && f.since !== undefined
    ).length;
    assert.ok(afterCount > 0, 'request made after contacts arrived');
  });

  test("loadActivityPhotos in 'explore' mode fetches all photos without authors filter", async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const since = 9999;
    await service.loadActivityPhotos(since, 'explore');

    // Should make a request immediately (no contacts dependency)
    const photoFilter = this.requestedFilters.find(
      (f) => f.kinds?.includes(360) && f.since !== undefined && !f.authors
    );
    assert.ok(photoFilter, 'photo filter without authors found');
    assert.strictEqual(photoFilter.since, since, 'since value matches');
    assert.deepEqual(photoFilter.kinds, [360], 'requests kind 360');
    assert.notOk(photoFilter.authors, 'no authors filter in explore mode');
  });

  test('_batchAuthorFilters produces correct batches', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkeys = Array.from({ length: 250 }, (_, i) => makePubkey(i));
    const filters = service._batchAuthorFilters(pubkeys, [360], 1000);

    assert.strictEqual(filters.length, 3, '250 → 3 filters');
    assert.strictEqual(filters[0].authors.length, 100);
    assert.strictEqual(filters[1].authors.length, 100);
    assert.strictEqual(filters[2].authors.length, 50);
    assert.deepEqual(filters[0].kinds, [360]);
    assert.strictEqual(filters[0].since, 1000);
    assert.notOk(filters[0].until, 'no until when not provided');
  });

  test('_batchAuthorFilters includes until when provided', function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const pubkeys = Array.from({ length: 5 }, (_, i) => makePubkey(i));
    const filters = service._batchAuthorFilters(pubkeys, [360], 1000, 2000);

    assert.strictEqual(filters.length, 1);
    assert.strictEqual(filters[0].since, 1000);
    assert.strictEqual(filters[0].until, 2000);
  });
});

module('Unit | Service | nostr-data | fetchActivityPhotos', function (hooks) {
  setupNostrDataService(hooks);

  test('fetchActivityPhotos in home mode returns events from network', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const contactPubkey = makePubkey(2);
    const photo = makePhotoEvent(contactPubkey, 'osm:node:100', {
      id: makeEventId(100),
    });

    service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
    await service.loadProfile(userPubkey);

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return of({
        type: 'EVENT',
        event: photo,
        from: 'wss://relay.example',
      });
    };

    const result = await service.fetchActivityPhotos(1000, undefined, 'home');
    const networkEvents = await result.networkEvents;

    assert.ok(
      networkEvents.some((e) => e.id === photo.id),
      'photo event from network returned'
    );
  });

  test('fetchActivityPhotos includes until in filters', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const contactPubkey = makePubkey(2);

    service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
    await service.loadProfile(userPubkey);

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return EMPTY;
    };

    await service.fetchActivityPhotos(1000, 2000, 'home');

    const photoFilter = this.requestedFilters.find(
      (f) => f.kinds?.includes(360) && f.authors
    );
    assert.ok(photoFilter, 'photo filter found');
    assert.strictEqual(photoFilter.since, 1000, 'since value matches');
    assert.strictEqual(photoFilter.until, 2000, 'until value matches');
  });

  test('fetchActivityPhotos in explore mode does not include authors filter', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return EMPTY;
    };

    await service.fetchActivityPhotos(9999, undefined, 'explore');

    const photoFilter = this.requestedFilters.find(
      (f) => f.kinds?.includes(360) && !f.authors
    );
    assert.ok(photoFilter, 'photo filter without authors found');
    assert.strictEqual(photoFilter.since, 9999);
    assert.notOk(photoFilter.until, 'no until when not provided');
  });

  test('fetchActivityPhotos in explore mode includes until', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return EMPTY;
    };

    await service.fetchActivityPhotos(1000, 2000, 'explore');

    const photoFilter = this.requestedFilters.find(
      (f) => f.kinds?.includes(360) && !f.authors
    );
    assert.ok(photoFilter, 'photo filter found');
    assert.strictEqual(photoFilter.since, 1000);
    assert.strictEqual(photoFilter.until, 2000);
  });

  test('fetchActivityPhotos returns empty array when no contacts in home mode', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.nostrRelay.pool.req = () => EMPTY;

    const result = await service.fetchActivityPhotos(1000, undefined, 'home');

    assert.strictEqual(
      result.cacheEvents.length,
      0,
      'empty cache events when no contacts'
    );
    const networkEvents = await result.networkEvents;
    assert.strictEqual(
      networkEvents.length,
      0,
      'empty network events when no contacts'
    );
  });

  test('fetchActivityPhotos deduplicates cache and network events', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    const userPubkey = makePubkey(1);
    const contactPubkey = makePubkey(2);
    const photo = makePhotoEvent(contactPubkey, 'osm:node:100', {
      id: makeEventId(100),
    });

    service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
    await service.loadProfile(userPubkey);

    // Add to IDB cache
    await service.cache.add(photo);

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return of({
        type: 'EVENT',
        event: photo,
        from: 'wss://relay.example',
      });
    };

    const result = await service.fetchActivityPhotos(1000, undefined, 'home');
    const networkEvents = await result.networkEvents;

    assert.strictEqual(
      result.cacheEvents.filter((e) => e.id === photo.id).length,
      1,
      'photo appears once in cache events'
    );
    assert.strictEqual(
      networkEvents.filter((e) => e.id === photo.id).length,
      0,
      'photo not in network events (deduplicated against cache)'
    );
  });

  test('fetchIncomingZaps includes since and until in filter', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return EMPTY;
    };

    await service.fetchIncomingZaps(makePubkey(1), 1000, 2000);

    const zapFilter = this.requestedFilters.find((f) =>
      f.kinds?.includes(9735)
    );
    assert.ok(zapFilter, 'zap filter found');
    assert.strictEqual(zapFilter.since, 1000, 'since value matches');
    assert.strictEqual(zapFilter.until, 2000, 'until value matches');
  });

  test('fetchIncomingZaps without since/until does not include them', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');

    service.nostrRelay.pool.req = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return EMPTY;
    };

    await service.fetchIncomingZaps(makePubkey(1));

    const zapFilter = this.requestedFilters.find((f) =>
      f.kinds?.includes(9735)
    );
    assert.ok(zapFilter, 'zap filter found');
    assert.notOk('since' in zapFilter, 'no since when not provided');
    assert.notOk('until' in zapFilter, 'no until when not provided');
  });
});

module('Unit | Service | nostr-data | zap receipts', function (hooks) {
  setupNostrDataService(hooks);

  test('_refreshZapReceiptSubscription batches >100 IDs into multiple filters', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const photoIds = Array.from({ length: 250 }, (_, i) =>
      makeEventId(1000 + i)
    );

    service._refreshZapReceiptSubscription(photoIds);

    const filters = this.requestedFilters.filter((f) =>
      f.kinds?.includes(9735)
    );
    assert.strictEqual(filters.length, 3, '250 IDs → 3 filters (100+100+50)');
    assert.strictEqual(filters[0]['#e'].length, 100);
    assert.strictEqual(filters[1]['#e'].length, 100);
    assert.strictEqual(filters[2]['#e'].length, 50);
  });

  test('_updateZapReceipts groups receipts by photo event id', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const photoA = makeEventId(2000);
    const photoB = makeEventId(2001);

    const receipt1 = makeZapReceiptEvent(makePubkey(70), [photoA], {
      id: makeEventId(2100),
    });
    const receipt2 = makeZapReceiptEvent(makePubkey(71), [photoA, photoB], {
      id: makeEventId(2101),
    });
    const receipt3 = makeZapReceiptEvent(makePubkey(72), [photoB], {
      id: makeEventId(2102),
    });

    service._updateZapReceipts([receipt1, receipt2, receipt3]);

    assert.strictEqual(
      service.zapReceipts[photoA].length,
      2,
      'photoA has 2 receipts'
    );
    assert.strictEqual(
      service.zapReceipts[photoB].length,
      2,
      'photoB has 2 receipts'
    );
    assert.deepEqual(
      service.zapReceipts[photoA].map((r) => r.id).sort(),
      [makeEventId(2100), makeEventId(2101)],
      'receipts for photoA match'
    );
  });
});

module('Unit | Service | nostr-data | profiles', function (hooks) {
  setupNostrDataService(hooks);

  function makeProfileEvent(pubkey, content, opts = {}) {
    return {
      id: opts.id || makeEventId(3000),
      pubkey,
      kind: 0,
      created_at: opts.created_at || 1000,
      tags: [],
      content: JSON.stringify(content),
      sig: 'sig',
    };
  }

  test('refreshProfiles requests kind 0 for the given pubkeys', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(80);

    await service.refreshProfiles([pubkey]);

    const filter = this.requestedFilters.find((f) => f.kinds?.includes(0));
    assert.ok(filter, 'requested kind 0');
    assert.deepEqual(filter.authors, [pubkey], 'requested the pubkey');
  });

  test('refreshProfiles adds returned profiles to the store', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(81);
    const event = makeProfileEvent(pubkey, { name: 'Alice' });

    service.nostrRelay.pool.request = (_relays, filters) => {
      this.requestedFilters.push(...filters);
      return of(event);
    };

    await service.refreshProfiles([pubkey]);

    assert.true(service.store.hasReplaceable(0, pubkey), 'profile stored');
  });

  test('refreshProfiles deduplicates input and skips empty input', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(82);

    await service.refreshProfiles([pubkey, pubkey, null]);
    await service.refreshProfiles([]);

    const filters = this.requestedFilters.filter((f) => f.kinds?.includes(0));
    assert.strictEqual(filters.length, 1, 'one request for deduped input');
    assert.deepEqual(filters[0].authors, [pubkey], 'deduped authors');
  });

  test('loadProfiles re-requests an unresolved profile on a second call', async function (assert) {
    const service = this.owner.lookup('service:nostr-data');
    const pubkey = makePubkey(83);

    // First call: the ProfileModel loader handles it, no explicit refresh.
    service.loadProfiles([pubkey]);
    assert.strictEqual(
      this.requestedFilters.filter((f) => f.kinds?.includes(0)).length,
      0,
      'first lookup is not refreshed explicitly'
    );

    // Re-entering the place clears the model subscriptions, but the ProfileModel
    // stays cached and its loader won't run again. The second call should retry.
    service._clearProfileSubs();
    service.loadProfiles([pubkey]);

    const filters = this.requestedFilters.filter((f) => f.kinds?.includes(0));
    assert.strictEqual(
      filters.length,
      1,
      'second lookup refreshes the profile'
    );
    assert.deepEqual(
      filters[0].authors,
      [pubkey],
      'refreshes the missing pubkey'
    );
  });
});

module(
  'Unit | Service | nostr-data | kind 5 deletion persistence',
  function (hooks) {
    setupNostrDataService(hooks);

    test('persists a deletion and replays it on restart to evict a stale cached photo', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;

      const author = makePubkey(100);
      const photo = makePhotoEvent(author, 'osm:node:1', {
        id: makeEventId(700),
        created_at: 100,
      });
      const deletion = makeDeletionEvent(author, [photo.id], {
        id: makeEventId(701),
        created_at: 200,
      });

      // Seed a stale photo into IDB while no deletion is known yet.
      await service.cache.add(photo);
      await service.cache.writeQueue.flush();
      assert.strictEqual(
        (await service.cache.query([{ ids: [photo.id] }])).length,
        1,
        'stale photo seeded in IDB'
      );

      // The deletion was seen (and persisted) in a previous session. Suppress
      // the live reconcile so the seeded photo stays stale for the restart.
      service._scheduleCacheReconcile = () => {};
      service.store.add(deletion);
      await Promise.allSettled([...service._pendingDeletionWrites]);
      assert.ok(
        await service.localForage.get('event-deletions', deletion.id),
        'deletion persisted to localForage'
      );

      // Restart: forget in-memory state and replay from localForage.
      service.store.deletes.clear();
      service._deletedReferencedIds.clear();
      await service._hydrateDeletions();

      assert.true(
        service.store.deletes.check(photo),
        'deletion replayed into the delete manager'
      );
      assert.false(
        service.store.hasEvent(photo.id),
        'deleted photo is never re-inserted'
      );
      assert.strictEqual(
        (await service.cache.query([{ ids: [photo.id] }])).length,
        0,
        'replay evicted the stale cached photo'
      );
    });

    test('does not re-persist a replayed deletion event', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      const author = makePubkey(101);
      const deletion = makeDeletionEvent(author, [makeEventId(702)], {
        id: makeEventId(703),
      });

      let setCalls = 0;
      const realSet = service.localForage.set.bind(service.localForage);
      service.localForage.set = (storeName, key, value) => {
        if (storeName === 'event-deletions') setCalls++;
        return realSet(storeName, key, value);
      };

      service.store.add(deletion);
      await Promise.allSettled([...service._pendingDeletionWrites]);
      service.store.add(deletion); // replay (e.g. cache + relay)
      await Promise.allSettled([...service._pendingDeletionWrites]);

      assert.strictEqual(setCalls, 1, 'replayed deletion was written once');
    });

    test('evicts a deleted photo from the cache even when it only exists on disk', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;

      const author = makePubkey(102);
      const photo = makePhotoEvent(author, 'osm:node:1', {
        id: makeEventId(704),
        created_at: 100,
      });
      await service.cache.add(photo);
      await service.cache.writeQueue.flush();

      // Author is known (the photo was inserted at some point), but the event is
      // not in the store anymore — only in IDB.
      service._trackEventAuthor(photo.id, author);

      service.store.add(
        makeDeletionEvent(author, [photo.id], { id: makeEventId(705) })
      );

      await waitUntil(
        async () =>
          (await service.cache.query([{ ids: [photo.id] }])).length === 0
      );
      assert.strictEqual(
        (await service.cache.query([{ ids: [photo.id] }])).length,
        0,
        'disk-only photo evicted from IDB'
      );
    });

    test('a cross-author deletion never evicts a cached photo', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;

      const author = makePubkey(103);
      const attacker = makePubkey(104);
      const photo = makePhotoEvent(author, 'osm:node:1', {
        id: makeEventId(706),
        created_at: 100,
      });
      await service.cache.add(photo);
      await service.cache.writeQueue.flush();
      service._trackEventAuthor(photo.id, author);
      service._recordProvenance(photo.id, 'wss://one.example');

      service.store.add(
        makeDeletionEvent(attacker, [photo.id], { id: makeEventId(707) })
      );

      assert.strictEqual(
        (await service.cache.query([{ ids: [photo.id] }])).length,
        1,
        'cross-author deletion did not evict'
      );
      assert.true(
        service._eventRelays.has(photo.id),
        'cross-author deletion did not drop provenance'
      );
    });

    test('does not write a photo to the cache if its deletion arrives before the batch flush', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;

      const author = makePubkey(105);
      const photo = makePhotoEvent(author, 'osm:node:1', {
        id: makeEventId(708),
        created_at: 100,
      });
      // A live control event in the same batch proves the batch has flushed.
      const control = makePhotoEvent(author, 'osm:node:2', {
        id: makeEventId(709),
        created_at: 101,
      });

      service.store.add(photo);
      service.store.add(control);
      service.store.add(
        makeDeletionEvent(author, [photo.id], { id: makeEventId(710) })
      );

      await waitUntil(
        async () =>
          (await service.cache.query([{ ids: [control.id] }])).length === 1
      );

      assert.strictEqual(
        (await service.cache.query([{ ids: [photo.id] }])).length,
        0,
        'deleted photo never written'
      );
    });

    test('cache writeQueue.processEvents drops a queued event deleted before it is written', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;
      assert.ok(service.cache.writeQueue, 'writeQueue is available');

      const author = makePubkey(107);
      const photo = makePhotoEvent(author, 'osm:node:1', {
        id: makeEventId(712),
        created_at: 100,
      });

      // Register the deletion without triggering the live eviction, then queue
      // the photo: only `processEvents` can drop it.
      service._scheduleCacheReconcile = () => {};
      service.store.add(
        makeDeletionEvent(author, [photo.id], { id: makeEventId(713) })
      );
      await service.cache.add(photo);
      await service.cache.writeQueue.flush();

      assert.strictEqual(
        await service.cache.event(photo.id),
        undefined,
        'queued deleted event was not written to the DB'
      );
    });

    test('_fetchDeletionsForEventIds issues bounded kind 5 #e requests without time limits', function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      const ids = Array.from({ length: 150 }, (_, i) => makeEventId(800 + i));

      service._fetchDeletionsForEventIds(ids);

      const filters = this.requestedFilters.filter((f) => f.kinds?.includes(5));
      assert.strictEqual(filters.length, 2, '150 ids → 2 filters');
      assert.strictEqual(filters[0]['#e'].length, 100);
      assert.strictEqual(filters[1]['#e'].length, 50);
      for (const filter of filters) {
        assert.notOk('since' in filter, 'no since');
        assert.notOk('until' in filter, 'no until');
      }
    });

    test('fetchActivityPhotos filters deleted photos from cache and network arrays', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');

      const userPubkey = makePubkey(1);
      const contactPubkey = makePubkey(2);
      const photo = makePhotoEvent(contactPubkey, 'osm:node:100', {
        id: makeEventId(100),
      });
      const deletion = makeDeletionEvent(contactPubkey, [photo.id], {
        id: makeEventId(101),
      });

      service.store.add(makeContactsEvent(userPubkey, [contactPubkey]));
      await service.loadProfile(userPubkey);

      await service.cache.add(photo);
      await service.cache.writeQueue.flush();

      // Keep the deletion known without letting the bulk reconcile evict the
      // cached copy, so this exercises the fetch-time filter.
      service._scheduleCacheReconcile = () => {};
      service.store.add(deletion);

      service.nostrRelay.pool.req = (_relays, filters) => {
        this.requestedFilters.push(...filters);
        return of({
          type: 'EVENT',
          event: photo,
          from: 'wss://relay.example',
        });
      };

      const result = await service.fetchActivityPhotos(1000, undefined, 'home');
      const networkEvents = await result.networkEvents;

      assert.deepEqual(result.cacheEvents, [], 'cached deleted photo excluded');
      assert.strictEqual(
        networkEvents.length,
        0,
        'network deleted photo excluded'
      );
    });

    test('loadMyContributions omits a cached photo that has been deleted', async function (assert) {
      const service = this.owner.lookup('service:nostr-data');
      await service._cachePromise;

      const myPk = makePubkey(106);
      const photo = makePhotoEvent(myPk, 'osm:node:1', {
        id: makeEventId(710),
        created_at: 100,
      });
      await service.cache.add(photo);
      await service.cache.writeQueue.flush();

      service._scheduleCacheReconcile = () => {};
      service.store.add(
        makeDeletionEvent(myPk, [photo.id], { id: makeEventId(711) })
      );

      await service.loadMyContributions(myPk);

      assert.deepEqual(
        service.myContributionEvents,
        [],
        'deleted own photo is not in contributions'
      );
    });
  }
);
