import { module, test } from 'qunit';
import {
  visit,
  click,
  currentURL,
  triggerEvent,
  waitFor,
  waitUntil,
} from '@ember/test-helpers';
import { setupApplicationTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import sinon from 'sinon';

class MockOsmService extends Service {
  async getNearbyPois() {
    return [
      {
        osmId: '123',
        lat: 1,
        lon: 1,
        osmTags: { name: 'Test Place', amenity: 'cafe' },
        osmType: 'node',
      },
    ];
  }
  async getPoiById() {
    return null;
  }
  async fetchOsmObject(id, type) {
    return {
      osmId: id,
      osmType: type,
      lat: 1,
      lon: 1,
      osmTags: { name: 'Test Place' },
      title: 'Test Place',
    };
  }
}

class MockStorageService extends Service {
  initialSyncDone = true;
  savedPlaces = [];
  findPlaceById() {
    return null;
  }
  isPlaceSaved() {
    return false;
  }
  loadPlacesInBounds() {
    return [];
  }
  get placesInView() {
    return [];
  }
  rs = {
    on: () => {},
  };
}

const MOBILE_QUERY = '(max-width: 768px)';

// @ember/test-helpers 5.4 has no setViewport helper, so simulate the mobile
// media query directly. The bottom-sheet modifier reads window.matchMedia at
// setup, so this must be installed before the route is visited.
function installMobileMatchMedia() {
  return sinon.stub(window, 'matchMedia').callsFake((query) => ({
    matches: typeof query === 'string' && query.includes(MOBILE_QUERY),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  }));
}

module('Acceptance | bottom sheet', function (hooks) {
  setupApplicationTest(hooks);

  hooks.beforeEach(function () {
    this.owner.register('service:osm', MockOsmService);
    this.owner.register('service:storage', MockStorageService);
  });

  test('does not inject the drag handle at desktop width', async function (assert) {
    await visit('/menu');

    assert.dom('.sidebar').exists('sheet is rendered');
    assert
      .dom('[data-test-sheet-handle]')
      .doesNotExist('no drag handle on desktop');
  });

  test('injects a handle and a pixel offset on mobile', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    try {
      const mapUi = this.owner.lookup('service:map-ui');
      await visit('/menu');
      await waitUntil(() => mapUi.sheetDetent !== null);

      assert.dom('[data-test-sheet-handle]').exists('drag handle is injected');

      const sheet = document.querySelector('.sidebar');
      const offset = sheet.style.getPropertyValue('--sheet-offset');
      assert.true(
        /px$/.test(offset),
        `--sheet-offset is a pixel value (${offset})`
      );
      assert.strictEqual(
        mapUi.sheetDetent,
        'expanded',
        'the app menu opens at the expanded detent'
      );
    } finally {
      matchMediaStub.restore();
    }
  });

  test('dragging the handle moves the sheet to another detent', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    try {
      const mapUi = this.owner.lookup('service:map-ui');
      await visit('/menu');
      await waitUntil(() => mapUi.sheetDetent !== null);

      const sheet = document.querySelector('.sidebar');
      const handle = sheet.querySelector('[data-test-sheet-handle]');
      const before = parseFloat(sheet.style.getPropertyValue('--sheet-offset'));

      // Drag downward well past the threshold. Pointer events bubble to the
      // window-level listeners the modifier installs on pointerdown. The first
      // small move crosses the drag threshold (which rebases the gesture on the
      // live offset); the second move performs the actual drag.
      await triggerEvent(handle, 'pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 100,
        button: 0,
      });
      await triggerEvent(handle, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 110,
      });
      await triggerEvent(handle, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 450,
      });
      await triggerEvent(handle, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 450,
      });

      const after = parseFloat(sheet.style.getPropertyValue('--sheet-offset'));
      assert.true(after > before, `sheet moved down (${before} -> ${after})`);
      assert.notStrictEqual(
        mapUi.sheetDetent,
        'expanded',
        'sheet left the expanded detent'
      );
      // The inset is published on a deferred animation-frame flush.
      await waitUntil(() => mapUi.sheetInsetPx > 0);
      assert.true(mapUi.sheetInsetPx > 0, 'map inset is reported');
    } finally {
      matchMediaStub.restore();
    }
  });

  test('opening a place from search results does not crash (mobile)', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    try {
      const mapUi = this.owner.lookup('service:map-ui');

      await visit('/search?lat=1&lon=1');
      assert.dom('.place-item').exists('search results are rendered');

      // This is the search→place transition that used to throw the
      // backtracking assertion (Map re-renders in the same pass that installs
      // the new sheet's modifier). click() already settles.
      await click('.place-item');

      assert.dom('.sheet-top').exists('the place sheet is rendered');
      assert.ok(currentURL().includes('/place/'), 'navigated to the place');

      await waitUntil(() => mapUi.sheetInsetPx > 0);
      assert.true(
        mapUi.sheetInsetPx > 0,
        'the map inset reflects the open sheet'
      );
    } finally {
      matchMediaStub.restore();
    }
  });

  test('opening a place keeps the search sheet stacked behind it (mobile)', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    try {
      await visit('/search?lat=1&lon=1');
      assert.dom('.place-item').exists('search results are rendered');

      await click('.place-item');

      assert.dom('.sheet-top').exists('the interactive top sheet is marked');
      assert
        .dom('.sheet-top.sheet-background')
        .doesNotExist('the top sheet is not a background sheet');
      assert
        .dom('.sheet-background')
        .exists('the parent sheet is rendered behind the top sheet');
      assert
        .dom('.sheet-background-layer[inert]')
        .exists('the background layer is inert');
      assert
        .dom('.sheet-background .place-item')
        .exists('the parent shows the search results');
    } finally {
      matchMediaStub.restore();
    }
  });

  test('tapping the map on mobile pops to the parent search sheet (mobile)', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    window.localStorage.setItem(
      'marco:map-view',
      JSON.stringify({ center: [13.4, 52.5], zoom: 18 })
    );
    try {
      const mapUi = this.owner.lookup('service:map-ui');

      await visit('/search?lat=1&lon=1');
      await click('.place-item');
      assert.ok(currentURL().includes('/place/'), 'on the place sheet');
      assert.strictEqual(
        mapUi.sheetDetent,
        'medium',
        'the place sheet opened at the medium detent'
      );

      await waitFor('canvas', { timeout: 2000 });
      const canvas = document.querySelector('canvas');
      await triggerEvent(canvas, 'pointerdown', {
        clientX: 200,
        clientY: 120,
        button: 0,
        isPrimary: true,
      });
      await triggerEvent(canvas, 'pointerup', {
        clientX: 200,
        clientY: 120,
        button: 0,
        isPrimary: true,
      });
      await triggerEvent(canvas, 'click', {
        clientX: 200,
        clientY: 120,
        bubbles: true,
      });

      await waitUntil(() => currentURL().includes('/search'));
      assert.ok(
        currentURL().includes('/search'),
        'the outside tap popped back to the search route'
      );
      assert.strictEqual(
        mapUi.sheetDetent,
        'medium',
        'the remembered detent survives the pop'
      );
      assert.dom('.sheet-top').exists('a top sheet is still open');
    } finally {
      matchMediaStub.restore();
      window.localStorage.removeItem('marco:map-view');
    }
  });

  test('dragging past the collapsed detent dismisses the sheet', async function (assert) {
    const matchMediaStub = installMobileMatchMedia();
    try {
      const mapUi = this.owner.lookup('service:map-ui');
      await visit('/menu');
      await waitUntil(() => mapUi.sheetDetent !== null);

      const sheet = document.querySelector('.sidebar');
      const handle = sheet.querySelector('[data-test-sheet-handle]');

      await triggerEvent(handle, 'pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 100,
        button: 0,
      });
      await triggerEvent(handle, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 110,
      });
      await triggerEvent(handle, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 1400,
      });
      await triggerEvent(handle, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 1400,
      });

      assert.strictEqual(
        mapUi.sheetDetent,
        null,
        'the remembered detent is cleared on dismiss'
      );

      // dismiss() waits for the slide-out transition before calling onDismiss,
      // so settled() is not enough.
      await waitUntil(() => !document.querySelector('.sidebar'), {
        timeout: 3000,
      });
      assert.dom('.sidebar').doesNotExist('the sheet closed after dismissing');
    } finally {
      matchMediaStub.restore();
    }
  });
});
