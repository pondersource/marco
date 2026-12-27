import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import {
  NEARBY_RADIUS_METERS,
  WIDER_NEARBY_RADIUS_METERS,
} from 'marco/services/nearby-search';

module('Unit | Service | nearby-search', function (hooks) {
  setupTest(hooks);

  function registerOsm(owner, getNearbyPois) {
    class MockOsmService extends Service {
      getNearbyPois(lat, lon, radius) {
        return getNearbyPois(lat, lon, radius);
      }
    }
    owner.register('service:osm', MockOsmService);
  }

  function registerStorage(owner, savedPlaces = []) {
    class MockStorageService extends Service {
      savedPlaces = savedPlaces;
    }
    owner.register('service:storage', MockStorageService);
  }

  test('merges saved places and sorts by distance', async function (assert) {
    registerOsm(this.owner, () =>
      Promise.resolve([
        { title: 'Far OSM', lat: 10.001, lon: 20, osmId: '1' },
        { title: 'Near OSM', lat: 10.0001, lon: 20, osmId: '2' },
      ])
    );
    registerStorage(this.owner, [
      { title: 'Saved', lat: 10.00005, lon: 20, id: 'saved-1' },
      // A saved place that mirrors an OSM result must not be duplicated.
      { title: 'Dup', lat: 10.001, lon: 20, osmId: '1' },
    ]);

    const service = this.owner.lookup('service:nearby-search');
    const results = await service.perform(10, 20);

    assert.deepEqual(
      results.map((p) => p.title),
      ['Saved', 'Near OSM', 'Far OSM']
    );
    assert.true(results.every((p) => typeof p._distance === 'number'));
  });

  test('uses the default radius', async function (assert) {
    let requestedRadius = null;
    registerOsm(this.owner, (lat, lon, radius) => {
      requestedRadius = radius;
      return Promise.resolve([]);
    });
    registerStorage(this.owner);

    const service = this.owner.lookup('service:nearby-search');
    await service.perform(10, 20);

    assert.strictEqual(requestedRadius, NEARBY_RADIUS_METERS);
  });

  test('performWidening keeps the first pass when it is not thin', async function (assert) {
    const radii = [];
    registerOsm(this.owner, (lat, lon, radius) => {
      radii.push(radius);
      return Promise.resolve([
        { title: 'A', lat: lat, lon: lon, osmId: '1' },
        { title: 'B', lat: lat, lon: lon, osmId: '2' },
        { title: 'C', lat: lat, lon: lon, osmId: '3' },
      ]);
    });
    registerStorage(this.owner);

    const service = this.owner.lookup('service:nearby-search');
    const results = await service.performWidening(10, 20);

    assert.strictEqual(results.length, 3);
    assert.deepEqual(radii, [NEARBY_RADIUS_METERS]);
  });

  test('performWidening widens once when the first pass is thin', async function (assert) {
    const radii = [];
    registerOsm(this.owner, (lat, lon, radius) => {
      radii.push(radius);
      const count = radius === NEARBY_RADIUS_METERS ? 1 : 4;
      return Promise.resolve(
        Array.from({ length: count }, (_, i) => ({
          title: `Place ${i}`,
          lat,
          lon,
          osmId: String(i),
        }))
      );
    });
    registerStorage(this.owner);

    const service = this.owner.lookup('service:nearby-search');
    const results = await service.performWidening(10, 20);

    assert.deepEqual(radii, [NEARBY_RADIUS_METERS, WIDER_NEARBY_RADIUS_METERS]);
    assert.strictEqual(results.length, 4);
  });

  test('performWidening keeps the first results when the wider lookup fails', async function (assert) {
    registerOsm(this.owner, (lat, lon, radius) => {
      if (radius === NEARBY_RADIUS_METERS) {
        return Promise.resolve([
          { title: 'Nearby Cafe', lat, lon, osmId: '1' },
        ]);
      }
      return Promise.reject(new Error('Overpass unavailable'));
    });
    registerStorage(this.owner);

    const service = this.owner.lookup('service:nearby-search');
    const results = await service.performWidening(10, 20);

    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0].title, 'Nearby Cafe');
  });
});
