import { module, test } from 'qunit';
import {
  visit,
  currentURL,
  triggerEvent,
  click,
  waitFor,
  waitUntil,
} from '@ember/test-helpers';
import { setupApplicationTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import MapComponent from 'marco/components/map';
import { fromLonLat } from 'ol/proj.js';
import sinon from 'sinon';

function registerPhotoExif(owner, location) {
  class MockPhotoExifService extends Service {
    readLocation() {
      return Promise.resolve(location);
    }
    readMetadata() {
      return Promise.resolve({ capturedAt: null, description: null });
    }
  }
  owner.register('service:photo-exif', MockPhotoExifService);
}

function registerOsm(owner, getNearbyPois) {
  class MockOsmService extends Service {
    cancelAll() {}
    getNearbyPois(lat, lon, radius) {
      return getNearbyPois(lat, lon, radius);
    }
    async getCategoryPois() {
      return [];
    }
  }
  owner.register('service:osm', MockOsmService);
}

function registerStorage(owner) {
  class MockStorageService extends Service {
    savedPlaces = [];
    findPlaceById() {
      return null;
    }
    isPlaceSaved() {
      return false;
    }
    loadPlacesInBounds() {
      return Promise.resolve();
    }
    notifyChange() {}
    get placesInView() {
      return [];
    }
    rs = { on: () => {} };
  }
  owner.register('service:storage', MockStorageService);
}

async function selectPhoto(
  file,
  inputSelector = '.add-photo-action input[type="file"]'
) {
  const input = document.querySelector(inputSelector);
  Object.defineProperty(input, 'files', {
    value: [file],
    configurable: true,
  });
  await triggerEvent(input, 'change');
}

function mapDrag(type, dataTransfer) {
  const event = new DragEvent(type, {
    dataTransfer,
    bubbles: true,
    cancelable: true,
  });
  document.querySelector('.map-container .ol-viewport').dispatchEvent(event);
  return event.defaultPrevented;
}

module('Acceptance | photo-first contribution', function (hooks) {
  setupApplicationTest(hooks);
  hooks.afterEach(() => sinon.restore());

  hooks.beforeEach(function () {
    registerStorage(this.owner);

    // The header entry point only renders for a connected identity, so the
    // tests that use it need one.
    this.owner.lookup('service:nostrAuth').pubkey = 'a'.repeat(64);

    class MockPhotonService extends Service {
      async search() {
        return [];
      }
    }
    this.owner.register('service:photon', MockPhotonService);
  });

  test('desktop map drops start and replace a photo search; leaving cancels the overlay', async function (assert) {
    this.owner.lookup('service:viewport').isMobile = false;
    registerPhotoExif(this.owner, { lat: 52, lon: 13 });
    registerOsm(this.owner, async () => []);
    await visit('/');

    const transfer = new DataTransfer();
    transfer.items.add(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));
    assert.true(mapDrag('dragover', transfer));
    assert
      .dom('.photo-drop-overlay')
      .isVisible()
      .hasText('Drop photo to add it');
    mapDrag('dragleave', transfer);
    assert.dom('.photo-drop-overlay').isNotVisible();
    assert.strictEqual(currentURL(), '/');

    mapDrag('dragenter', transfer);
    assert.true(mapDrag('drop', transfer));
    assert.dom('.photo-drop-overlay').isNotVisible();
    await waitFor('.pending-photo');
    assert.true(currentURL().includes('category=nearby'));
    const contribution = this.owner.lookup('service:photo-contribution');
    assert.strictEqual(contribution.file.name, 'one.jpg');

    this.owner.lookup('service:photo-exif').readLocation = async () => null;
    const replacement = new DataTransfer();
    replacement.items.add(new File(['two'], 'two.jpg', { type: 'image/jpeg' }));
    mapDrag('drop', replacement);
    await waitUntil(() => currentURL() === '/search');
    await waitFor('.pending-photo-title');
    assert.dom('.pending-photo-title').hasText('No location found');
    assert.strictEqual(contribution.file.name, 'two.jpg');
  });

  test('map leaves text drags alone and rejects multiple files and drops during creation', async function (assert) {
    this.owner.lookup('service:viewport').isMobile = false;
    await visit('/');
    const text = new DataTransfer();
    text.setData('text/plain', 'hello');
    assert.false(mapDrag('dragover', text));
    assert.false(mapDrag('drop', text));
    assert.dom('.photo-drop-overlay').isNotVisible();

    const transfer = new DataTransfer();
    transfer.items.add(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));
    transfer.items.add(new File(['two'], 'two.jpg', { type: 'image/jpeg' }));
    assert.true(mapDrag('drop', transfer));
    await waitFor('.toast-notification');
    assert.dom('.toast-notification').includesText('one photo at a time');
    transfer.items.remove(1);
    this.owner.lookup('service:map-ui').isCreating = true;
    await waitFor('.map-crosshair.visible');
    mapDrag('dragover', transfer);
    assert.dom('.photo-drop-overlay').isNotVisible();
    mapDrag('drop', transfer);
    assert.false(
      this.owner.lookup('service:photo-contribution').hasPendingPhoto
    );
  });

  test('the map drop is disabled while no identity is connected', async function (assert) {
    this.owner.lookup('service:viewport').isMobile = false;
    this.owner.lookup('service:nostrAuth').pubkey = null;
    await visit('/');

    const transfer = new DataTransfer();
    transfer.items.add(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));

    mapDrag('dragover', transfer);
    assert.dom('.photo-drop-overlay').isNotVisible('no drop hint is offered');

    assert.true(
      mapDrag('drop', transfer),
      'the browser default is still prevented, so the file does not open'
    );
    assert.false(
      this.owner.lookup('service:photo-contribution').hasPendingPhoto,
      'no contribution is started'
    );
    assert.strictEqual(currentURL(), '/');
  });

  test('a photo with GPS starts a nearby search without putting its coordinates in the URL', async function (assert) {
    registerPhotoExif(this.owner, { lat: 52.52, lon: 13.405 });
    registerOsm(this.owner, () =>
      Promise.resolve([
        {
          title: 'Nearby Cafe',
          lat: 52.521,
          lon: 13.406,
          osmId: '789',
          osmType: 'node',
        },
      ])
    );

    await visit('/');
    await selectPhoto(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    await waitUntil(() => currentURL().includes('category=nearby'), {
      timeout: 5000,
    });

    assert.ok(currentURL().startsWith('/search'), 'lands on the search route');
    assert.ok(currentURL().includes('category=nearby'));
    assert.false(
      currentURL().includes('lat='),
      'the latitude is never put in the URL'
    );
    assert.false(
      currentURL().includes('lon='),
      'the longitude is never put in the URL'
    );
    assert.false(
      currentURL().includes('52.52'),
      'the camera coordinates never reach the URL'
    );
    await waitFor('.pending-photo');
    assert.dom('.pending-photo-title').hasText('Choose a place');
    assert.dom('.places-list li .place-name').hasText('Nearby Cafe');
  });

  test('selecting a result keeps the photo marker without refocusing it', async function (assert) {
    registerPhotoExif(this.owner, { lat: 52.52, lon: 13.405 });
    const place = {
      title: 'Cafe',
      lat: 52.55,
      lon: 13.45,
      osmId: '789',
      osmType: 'node',
    };
    registerOsm(this.owner, async () => [place]);
    const center = sinon.spy(MapComponent.prototype, 'animateToSmartCenter');
    await visit('/');
    await selectPhoto(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));
    await waitFor('.place-item');
    await waitUntil(() => center.called);
    const map = center.lastCall.thisValue.mapInstance;
    await waitUntil(() => !map.getView().getAnimating(), { timeout: 3000 });
    center.resetHistory();

    await click('.place-item');
    assert.dom('.photo-marker.active').exists();
    assert.deepEqual(
      center.lastCall?.args[0],
      fromLonLat([place.lon, place.lat]),
      'the final camera move targets the selected place'
    );
  });

  test('a photo without GPS keeps the normal manual search flow', async function (assert) {
    registerPhotoExif(this.owner, null);
    registerOsm(this.owner, () => Promise.resolve([]));

    await visit('/');
    await selectPhoto(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    await waitUntil(() => currentURL() === '/search', { timeout: 5000 });

    await waitFor('.pending-photo');
    assert.dom('.pending-photo-title').hasText('No location found');
    assert.dom('.pending-photo-hint').includesText('no GPS coordinates');
  });

  test('an invalid file is reported distinctly without navigating', async function (assert) {
    registerPhotoExif(this.owner, { lat: 1, lon: 2 });
    registerOsm(this.owner, () => Promise.resolve([]));

    await visit('/');
    await selectPhoto(new File(['data'], 'notes.txt', { type: 'text/plain' }));

    await waitFor('.toast-notification');
    assert
      .dom('.toast-notification')
      .includesText('Please select a valid image file.');
    assert.strictEqual(currentURL(), '/', 'the map is left untouched');
    assert.dom('.pending-photo').doesNotExist('no pending photo is created');
  });

  test('replacing the pending photo from the header keeps the search and updates the preview', async function (assert) {
    registerPhotoExif(this.owner, null);
    registerOsm(this.owner, () => Promise.resolve([]));

    await visit('/');
    await selectPhoto(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));
    await waitUntil(() => currentURL() === '/search', { timeout: 5000 });
    await waitFor('.pending-photo-preview img');

    const firstSrc = this.element
      .querySelector('.pending-photo-preview img')
      .getAttribute('src');

    await selectPhoto(new File(['two'], 'two.jpg', { type: 'image/jpeg' }));

    await waitUntil(
      () =>
        this.element
          .querySelector('.pending-photo-preview img')
          ?.getAttribute('src') !== firstSrc,
      { timeout: 5000 }
    );

    assert.strictEqual(currentURL(), '/search', 'stays on the search route');
    assert.dom('.pending-photo').exists('the replacement is still pending');
  });

  test('replacing a geotagged photo refreshes nearby results at the same URL', async function (assert) {
    const center = sinon.spy(MapComponent.prototype, 'animateToSmartCenter');
    const location = { lat: 52, lon: 13 };
    registerPhotoExif(this.owner, location);
    registerOsm(this.owner, async (lat, lon) => [
      { title: `Cafe ${lat}`, lat, lon, osmId: String(lat), osmType: 'node' },
    ]);

    await visit('/');
    await selectPhoto(new File(['one'], 'one.jpg', { type: 'image/jpeg' }));
    const result = () =>
      this.element
        .querySelector('.places-list .place-name')
        ?.textContent.trim();
    await waitUntil(() => result() === 'Cafe 52');
    const firstURL = currentURL();

    location.lat = 53;
    await selectPhoto(new File(['two'], 'two.jpg', { type: 'image/jpeg' }));
    await waitUntil(() => result() === 'Cafe 53');
    assert.deepEqual(center.lastCall?.args[0], fromLonLat([13, 53]));
    assert.strictEqual(currentURL(), firstURL);
    assert.dom('.places-list .place-name').exists({ count: 1 });
  });

  test('a failed wider lookup keeps the first nearby results', async function (assert) {
    registerPhotoExif(this.owner, { lat: 52.52, lon: 13.405 });
    registerOsm(this.owner, (lat, lon, radius) => {
      if (radius === 50) {
        return Promise.resolve([
          {
            title: 'Nearby Cafe',
            lat: 52.521,
            lon: 13.406,
            osmId: '789',
            osmType: 'node',
          },
        ]);
      }
      return Promise.reject(new Error('Overpass unavailable'));
    });

    await visit('/');
    await selectPhoto(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    await waitUntil(() => currentURL().includes('category=nearby'), {
      timeout: 5000,
    });
    await waitFor('.places-list li .place-name');

    assert.dom('.places-list li .place-name').hasText('Nearby Cafe');
    assert.dom('.search-error').doesNotExist('no failure is surfaced');
  });

  test('cancelling removes the pending photo panel', async function (assert) {
    registerPhotoExif(this.owner, null);
    registerOsm(this.owner, () => Promise.resolve([]));

    await visit('/');
    await selectPhoto(
      new File(['pixels'], 'photo.jpg', { type: 'image/jpeg' })
    );

    await waitFor('.pending-photo');
    await click('.pending-photo-cancel');

    assert.dom('.pending-photo').doesNotExist();
  });
});
