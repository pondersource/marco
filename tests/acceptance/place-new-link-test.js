import { module, test } from 'qunit';
import { visit, click, fillIn, waitUntil } from '@ember/test-helpers';
import { setupApplicationTest } from 'marco/tests/helpers';
import Service from '@ember/service';

module('Acceptance | link to a new place', function (hooks) {
  setupApplicationTest(hooks);

  test('opening the link directly saves the place at its coordinates', async function (assert) {
    let stored;
    this.owner.register(
      'service:storage',
      class extends Service {
        rs = { on: () => {} };
        placesInView = [];
        savedPlaces = [];
        lists = [];
        loadPlacesInBounds() {
          return Promise.resolve();
        }
        findPlaceById() {
          return null;
        }
        async storePlace(place) {
          stored = place;
          throw new Error('stop here');
        }
      }
    );
    const originalAlert = window.alert;
    window.alert = () => {};

    try {
      await visit('/place/new?lat=52.1&lon=5.13');
      const mapUi = this.owner.lookup('service:map-ui');
      await waitUntil(
        () => Math.abs(mapUi.creationCoordinates?.lat - 52.1) < 0.001,
        { timeout: 5000 }
      );
      await fillIn('.sidebar input[type="text"]', 'Test');
      await click('.sidebar button[type="submit"]');
    } finally {
      window.alert = originalAlert;
    }

    assert.ok(Math.abs(stored.lat - 52.1) < 0.001, `latitude ${stored.lat}`);
    assert.ok(Math.abs(stored.lon - 5.13) < 0.001, `longitude ${stored.lon}`);
  });
});
