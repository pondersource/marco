import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';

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
});
