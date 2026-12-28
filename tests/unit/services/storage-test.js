import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';

// In-memory stand-in for the RemoteStorage places module. `addPlaceDelay` and
// the concurrency counters let tests observe how list writes are serialized.
function buildFakePlaces(initialLists = []) {
  const state = {
    lists: initialLists.map((l) => ({
      id: l.id,
      title: l.title,
      color: l.color,
      placeRefs: (l.placeRefs || []).map((r) => ({ ...r })),
    })),
    storeCalls: [],
    addPlaceCalls: [],
    removePlaceCalls: [],
    store: null,
    addPlaceDelay: 0,
    concurrent: 0,
    maxConcurrent: 0,
  };

  const places = {
    store: async (data) => {
      state.storeCalls.push(data);
      if (state.store) return state.store(data, state);
      return {
        ...data,
        id: `generated-${state.storeCalls.length}`,
        geohash: 'u33dc0',
        createdAt: '2024-01-01T00:00:00.000Z',
      };
    },
    remove: async (id, geohash) => {
      state.removePlaceCalls.push({ id, geohash });
    },
    lists: {
      initDefaults: async () => {},
      getAll: async () =>
        state.lists.map((l) => ({
          ...l,
          placeRefs: l.placeRefs.map((r) => ({ ...r })),
        })),
      getPlaces: async () => [],
      addPlace: async (listId, placeId, geohash) => {
        const list = state.lists.find((l) => l.id === listId);
        if (!list) throw new Error(`List not found: ${listId}`);

        state.concurrent += 1;
        state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent);
        if (state.addPlaceDelay) {
          await new Promise((resolve) =>
            setTimeout(resolve, state.addPlaceDelay)
          );
        }

        if (!list.placeRefs.some((r) => r.id === placeId)) {
          list.placeRefs.push({ id: placeId, geohash });
        }

        state.concurrent -= 1;
        state.addPlaceCalls.push({ listId, placeId, geohash });
        return { ...list, placeRefs: list.placeRefs.map((r) => ({ ...r })) };
      },
      removePlace: async (listId, placeId) => {
        const list = state.lists.find((l) => l.id === listId);
        if (!list) throw new Error(`List not found: ${listId}`);
        list.placeRefs = list.placeRefs.filter((r) => r.id !== placeId);
        state.removePlaceCalls.push({ listId, placeId });
        return { ...list };
      },
    },
  };

  return { places, state };
}

module('Unit | Service | storage', function (hooks) {
  setupTest(hooks);

  test('reopens the connect widget after its container is replaced', async function (assert) {
    const service = this.owner.lookup('service:storage');
    await new Promise((resolve) => service.rs.on('features-loaded', resolve));
    const container = document.createElement('div');
    container.id = 'rs-widget-container';
    document.body.appendChild(container);
    try {
      service.showConnectWidget();
      const first = service.widget;
      container.replaceChildren();
      service.closeWidget();
      service.showConnectWidget();
      assert.notStrictEqual(
        service.widget,
        first,
        'releases the detached widget'
      );
      assert.strictEqual(container.querySelectorAll('.rs-widget').length, 1);
      assert.strictEqual(
        container.querySelectorAll('.rs-choose-solid').length,
        1
      );
    } finally {
      service.widget.destroy();
      container.remove();
    }
  });

  for (const [name, pendingState, attached] of [
    ['attaches the widget to finish an LWS login', 'lws-state', 1],
    ['leaves the login of another storage to rs.js', 'other-state', 0],
  ]) {
    test(name, async function (assert) {
      const pendingKey = 'remotestorage:lws:openid-pending';
      const originalUrl = window.location.href;
      const redirectUri = new URL(window.location.pathname, originalUrl).href;
      const container = document.createElement('div');
      container.id = 'rs-widget-container';
      document.body.appendChild(container);
      window.sessionStorage.setItem(
        pendingKey,
        JSON.stringify({ redirectUri, state: pendingState })
      );
      window.history.replaceState(null, '', '?code=test&state=lws-state');
      let service;
      try {
        service = this.owner.lookup('service:storage');
        await new Promise((resolve) =>
          service.rs.on('features-loaded', resolve)
        );
        assert.strictEqual(
          container.querySelectorAll('.rs-widget').length,
          attached
        );
        assert.strictEqual(service.isWidgetOpen, attached === 1);
      } finally {
        window.history.replaceState(null, '', originalUrl);
        window.sessionStorage.removeItem(pendingKey);
        service?.widget.destroy();
        container.remove();
      }
    });
  }

  test('refreshPlace skips invalid places', async function (assert) {
    let service = this.owner.lookup('service:storage');
    let result = await service.refreshPlace({});
    assert.strictEqual(result, null);
  });

  test('refreshPlace detects coordinate drift', async function (assert) {
    let service = this.owner.lookup('service:storage');

    // Stub OSM Service
    let capturedOptions;
    class OsmStub extends Service {
      async fetchOsmObject(id, type, options) {
        capturedOptions = options;
        return {
          osmId: id,
          osmType: type,
          lat: 52.5201, // Changed significantly from 52.5200
          lon: 13.405,
          osmTags: { name: 'Foo' },
        };
      }
    }
    this.owner.register('service:osm', OsmStub);

    // Mock storage update
    let updatePlaceCalled = false;
    service.updatePlace = async (place) => {
      updatePlaceCalled = true;
      return place;
    };

    let place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      osmTags: { name: 'Foo' },
      title: 'Foo',
    };

    let result = await service.refreshPlace(place);

    assert.ok(updatePlaceCalled, 'updatePlace should be called');
    assert.strictEqual(result.lat, 52.5201, 'Latitude updated');
    assert.ok(
      capturedOptions?.forceFresh,
      'refreshPlace fetches fresh OSM data (forceFresh: true)'
    );
  });

  test('refreshPlace ignores tiny coordinate drift', async function (assert) {
    let service = this.owner.lookup('service:storage');

    class OsmStub extends Service {
      async fetchOsmObject(id, type) {
        return {
          osmId: id,
          osmType: type,
          lat: 52.5200005, // Tiny change (< 0.00001)
          lon: 13.405,
          osmTags: { name: 'Foo' },
        };
      }
    }
    this.owner.register('service:osm', OsmStub);

    let updatePlaceCalled = false;
    service.updatePlace = async () => {
      updatePlaceCalled = true;
    };

    let place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      osmTags: { name: 'Foo' },
      title: 'Foo',
    };

    await service.refreshPlace(place);

    assert.notOk(updatePlaceCalled, 'updatePlace should NOT be called');
  });

  test('refreshPlace detects tag changes', async function (assert) {
    let service = this.owner.lookup('service:storage');

    class OsmStub extends Service {
      async fetchOsmObject(id, type) {
        return {
          osmId: id,
          osmType: type,
          lat: 52.52,
          lon: 13.405,
          osmTags: { name: 'Bar' }, // Changed name
        };
      }
    }
    this.owner.register('service:osm', OsmStub);

    let updatePlaceCalled = false;
    service.updatePlace = async (place) => {
      updatePlaceCalled = true;
      return place;
    };

    let place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      osmTags: { name: 'Foo' },
      title: 'Foo',
    };

    let result = await service.refreshPlace(place);

    assert.ok(updatePlaceCalled, 'updatePlace should be called');
    assert.strictEqual(result.osmTags.name, 'Bar', 'Tags updated');
  });

  test('refreshPlace updates title if it was default', async function (assert) {
    let service = this.owner.lookup('service:storage');

    class OsmStub extends Service {
      async fetchOsmObject(id, type) {
        return {
          osmId: id,
          osmType: type,
          lat: 52.52,
          lon: 13.405,
          osmTags: { name: 'New Name' },
        };
      }
    }
    this.owner.register('service:osm', OsmStub);

    service.updatePlace = async (place) => place;

    let place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      osmTags: { name: 'Old Name' },
      title: 'Old Name', // Matches default
    };

    let result = await service.refreshPlace(place);

    assert.strictEqual(result.title, 'New Name', 'Title should update');
  });

  test('refreshPlace preserves custom title', async function (assert) {
    let service = this.owner.lookup('service:storage');

    class OsmStub extends Service {
      async fetchOsmObject(id, type) {
        return {
          osmId: id,
          osmType: type,
          lat: 52.52,
          lon: 13.405,
          osmTags: { name: 'New Name' },
        };
      }
    }
    this.owner.register('service:osm', OsmStub);

    service.updatePlace = async (place) => place;

    let place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      osmTags: { name: 'Old Name' },
      title: 'My Custom Place', // User renamed it
    };

    let result = await service.refreshPlace(place);

    assert.strictEqual(
      result.title,
      'My Custom Place',
      'Title should NOT update'
    );
    assert.strictEqual(
      result.osmTags.name,
      'New Name',
      'Tags should still update'
    );
  });

  test('addPlaceToList saves an unsaved place once, then adds it to the list', async function (assert) {
    let service = this.owner.lookup('service:storage');
    const { places, state } = buildFakePlaces([
      { id: 'to-go', title: 'Want to go', color: '#2e9e4f' },
    ]);
    service.rs = { places };

    const result = await service.togglePlaceList(
      { title: 'Cafe', lat: 52.5, lon: 13.4 },
      'to-go',
      true
    );

    assert.strictEqual(state.storeCalls.length, 1, 'place stored exactly once');
    assert.strictEqual(
      state.addPlaceCalls.length,
      1,
      'added to the list exactly once'
    );
    assert.strictEqual(state.addPlaceCalls[0].listId, 'to-go');
    assert.strictEqual(
      state.addPlaceCalls[0].placeId,
      'generated-1',
      'list reference uses the generated place id'
    );
    assert.strictEqual(
      state.addPlaceCalls[0].geohash,
      'u33dc0',
      'list reference uses the generated geohash'
    );
    assert.ok(result, 'returns the saved place');
    assert.ok(result.id, 'returned place has an id');
    assert.ok(
      service.lists
        .find((l) => l.id === 'to-go')
        .placeRefs.some((r) => r.id === 'generated-1'),
      'list state reflects the new membership'
    );
  });

  test('addPlaceToList does not re-save an already saved place', async function (assert) {
    let service = this.owner.lookup('service:storage');
    service.savedPlaces = [
      {
        id: 'p1',
        osmId: '42',
        osmType: 'node',
        geohash: 'u33dc0',
        title: 'Foo',
        _listIds: [],
      },
    ];

    const { places, state } = buildFakePlaces([
      { id: 'to-go', title: 'Want to go' },
    ]);
    service.rs = { places };

    await service.togglePlaceList(
      { osmId: '42', osmType: 'node', lat: 1, lon: 2, title: 'Foo' },
      'to-go',
      true
    );

    assert.strictEqual(
      state.storeCalls.length,
      0,
      'existing place is not stored again'
    );
    assert.strictEqual(state.addPlaceCalls.length, 1);
    assert.strictEqual(
      state.addPlaceCalls[0].placeId,
      'p1',
      'uses the existing place id'
    );
  });

  test('addPlaceToList keeps the saved place when the list write fails', async function (assert) {
    let service = this.owner.lookup('service:storage');
    // No lists available, so addPlace rejects with "List not found".
    const { places, state } = buildFakePlaces([]);
    service.rs = { places };

    let error;
    try {
      await service.togglePlaceList(
        { title: 'Cafe', lat: 1, lon: 2 },
        'missing-list',
        true
      );
    } catch (e) {
      error = e;
    }

    assert.ok(error, 'the operation rejects');
    assert.true(error.placeSaved, 'error is flagged as "place was saved"');
    assert.strictEqual(state.storeCalls.length, 1, 'place was still saved');
    assert.strictEqual(
      service.savedPlaces.length,
      1,
      'saved place is kept for the user'
    );
  });

  test('addPlaceToList does not touch the list when saving the place fails', async function (assert) {
    let service = this.owner.lookup('service:storage');
    const { places, state } = buildFakePlaces([
      { id: 'to-go', title: 'Want to go' },
    ]);
    state.store = () => {
      throw new Error('storage is full');
    };
    service.rs = { places };

    let error;
    try {
      await service.togglePlaceList(
        { title: 'Cafe', lat: 1, lon: 2 },
        'to-go',
        true
      );
    } catch (e) {
      error = e;
    }

    assert.ok(error, 'the operation rejects');
    assert.notOk(error.placeSaved, 'error is not flagged as "place was saved"');
    assert.strictEqual(
      state.addPlaceCalls.length,
      0,
      'no list write was attempted'
    );
  });

  test('concurrent additions of the same place create it only once', async function (assert) {
    let service = this.owner.lookup('service:storage');
    const { places, state } = buildFakePlaces([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ]);
    service.rs = { places };

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await Promise.all([
      service.togglePlaceList(place, 'a', true),
      service.togglePlaceList(place, 'b', true),
    ]);

    assert.strictEqual(state.storeCalls.length, 1, 'place stored exactly once');
    assert.strictEqual(state.addPlaceCalls.length, 2, 'added to both lists');
  });

  test('concurrent list writes are serialized so no membership is lost', async function (assert) {
    let service = this.owner.lookup('service:storage');
    const { places, state } = buildFakePlaces([
      { id: 'shared', title: 'Shared' },
    ]);
    state.addPlaceDelay = 5;
    service.rs = { places };

    await Promise.all([
      service.togglePlaceList(
        { id: 'p1', geohash: 'g1', title: 'One' },
        'shared',
        true
      ),
      service.togglePlaceList(
        { id: 'p2', geohash: 'g2', title: 'Two' },
        'shared',
        true
      ),
    ]);

    assert.strictEqual(
      state.maxConcurrent,
      1,
      'list writes never run at the same time'
    );
    assert.strictEqual(
      state.lists[0].placeRefs.length,
      2,
      'both memberships were preserved'
    );
  });

  test('stale list refreshes do not overwrite newer state', async function (assert) {
    let service = this.owner.lookup('service:storage');
    const { places } = buildFakePlaces([{ id: 'a', title: 'A' }]);
    service.rs = { places };
    // Ignore background refreshes triggered by connection events so only the
    // two refreshes below hit the fake storage module.
    service.loadLists = async () => {};

    const deferred = [];
    places.lists.getAll = () =>
      new Promise((resolve) => {
        deferred.push(resolve);
      });

    const first = service.refreshLists();
    const second = service.refreshLists();

    // Let both calls reach getAll (after initDefaults resolves).
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.strictEqual(deferred.length, 2, 'both refreshes requested lists');

    // The newer refresh resolves first...
    deferred[1]([{ id: 'b', title: 'B', placeRefs: [] }]);
    await second;
    assert.strictEqual(service.lists[0].id, 'b', 'newer refresh applied');

    // ...then the older one resolves and must be ignored.
    deferred[0]([{ id: 'a', title: 'A', placeRefs: [] }]);
    await first;

    assert.strictEqual(service.lists.length, 1, 'one list loaded');
    assert.strictEqual(
      service.lists[0].id,
      'b',
      'stale refresh did not overwrite newer state'
    );
  });

  test('refreshPlace keeps a change made while OpenStreetMap answers', async function (assert) {
    const service = this.owner.lookup('service:storage');
    const place = {
      id: '123',
      osmId: '456',
      osmType: 'node',
      lat: 52.52,
      lon: 13.405,
      title: 'Before',
      osmTags: { name: 'Old' },
    };
    service.savedPlaces = [place];

    class OsmStub extends Service {
      async fetchOsmObject() {
        service.savedPlaces = [{ ...place, title: 'From another device' }];
        return { ...place, osmTags: { name: 'New' } };
      }
    }
    this.owner.register('service:osm', OsmStub);
    service.updatePlace = async (updated) => updated;

    const result = await service.refreshPlace(place);
    assert.strictEqual(result.title, 'From another device');
    assert.strictEqual(result.osmTags.name, 'New');
  });

  test('default lists are only written after a completed sync', async function (assert) {
    const service = this.owner.lookup('service:storage');
    const { places, state } = buildFakePlaces();
    service.loadLists = async () => {};
    let created = 0;
    places.lists.initDefaults = async () => {
      created += 1;
      state.lists = [
        { id: 'to-go', title: 'Want to go', placeRefs: [] },
        { id: 'to-do', title: 'To do', placeRefs: [] },
      ];
    };
    service.rs = { places };
    service._hasSynced = false;

    const ids = () => service.lists.map((list) => list.id);
    await service.refreshLists();
    assert.deepEqual(ids(), ['to-go', 'to-do'], 'shows them right away');
    assert.strictEqual(created, 0, 'does not write them yet');

    service._hasSynced = true;
    await service.refreshLists();
    assert.deepEqual(ids(), ['to-go', 'to-do']);
    assert.strictEqual(created, 1, 'writes them when there are none');

    await service.refreshLists();
    assert.strictEqual(created, 1, 'leaves existing lists alone');
  });

  test('a conflict over data that Marco updates itself is not reported', async function (assert) {
    const service = this.owner.lookup('service:storage');
    const report = (oldValue, newValue, lastCommonValue) =>
      service.reportPlaceConflict({
        relativePath: 'u1/78/1',
        oldValue,
        newValue,
        lastCommonValue,
      });
    const place = { id: '1', title: 'Cabin', osmTags: {} };
    const refreshed = { ...place, osmTags: { name: 'Cabin' } };

    report(refreshed, { ...place, title: 'Theirs' }, place);
    report(refreshed, undefined, place);
    report({ ...place, title: 'Same' }, { ...refreshed, title: 'Same' }, place);
    assert.strictEqual(service.conflicts.length, 0);

    report({ ...place, title: 'Mine' }, { ...place, title: 'Theirs' }, place);
    assert.strictEqual(service.conflicts.length, 1);
  });
});
