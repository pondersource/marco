import MapComponent from 'marco/components/map';
import { module, test } from 'qunit';

// A tiny stand-in for the OpenLayers viewport that behaves like a *rotated*
// view: the coordinate under a pixel is the view center plus the pixel offset
// from the viewport center, scaled by the resolution and rotated by the view
// rotation. Panning the map (moving the center) translates every coordinate by
// the same vector.
function createRotatedMapMock({ rotation, resolution, center, size }) {
  let currentCenter = center.slice();
  let animateCalls = 0;
  const viewportCenter = [size[0] / 2, size[1] / 2];

  const map = {
    getSize: () => size,
    getTargetElement: () => ({
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: size[0],
        height: size[1],
      }),
    }),
    getCoordinateFromPixel: (pixel) => {
      const dx = (pixel[0] - viewportCenter[0]) * resolution;
      const dy = (pixel[1] - viewportCenter[1]) * resolution;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);
      return [
        currentCenter[0] + dx * cos - dy * sin,
        currentCenter[1] + dx * sin + dy * cos,
      ];
    },
  };

  const view = {
    getResolution: () => resolution,
    getCenter: () => currentCenter.slice(),
    animate: ({ center: newCenter }) => {
      animateCalls++;
      currentCenter = newCenter.slice();
    },
  };

  map.getView = () => view;

  return {
    map,
    view,
    getCenter: () => currentCenter.slice(),
    getAnimateCalls: () => animateCalls,
  };
}

// A flat (north-up) map mock that follows OpenLayers' pixel convention: pixel y
// increases downward, map y increases upward. Records camera moves so mobile
// placement math can be asserted without a real view.
function createMobileMapMock({ resolution, center, size }) {
  let currentCenter = center.slice();
  const animateCalls = [];
  let cancelCount = 0;

  const view = {
    getResolution: () => resolution,
    getResolutionForZoom: () => resolution,
    getCenter: () => currentCenter.slice(),
    cancelAnimations: () => {
      cancelCount++;
    },
    animate: (options) => {
      animateCalls.push(options);
      if (options.center) currentCenter = options.center.slice();
    },
  };

  const map = {
    getSize: () => size,
    getView: () => view,
    getPixelFromCoordinate: (coord) => [
      size[0] / 2 + (coord[0] - currentCenter[0]) / resolution,
      size[1] / 2 - (coord[1] - currentCenter[1]) / resolution,
    ],
  };

  return {
    map,
    getAnimateCalls: () => animateCalls,
    getCancelCount: () => cancelCount,
  };
}

// The mobile viewport geometry reads the header height from the DOM. Add a
// real `.app-header` so the assertions exercise the measured height, and run
// `callback` with that element (read `offsetHeight` off it rather than assuming
// the stylesheet's box model).
function withHeader(callback) {
  const header = document.createElement('div');
  header.className = 'app-header';
  document.body.appendChild(header);
  try {
    return callback(header);
  } finally {
    header.remove();
  }
}

// Call a prototype method with a `this` that has the real helper methods the
// method depends on.
function callWithMap(method, fakeThis, ...args) {
  return MapComponent.prototype[method].call(
    {
      getMobileViewport: MapComponent.prototype.getMobileViewport,
      ...fakeThis,
    },
    ...args
  );
}

module('Unit | Component | map', function () {
  test('it decodes Planetiler vector tile POI ids into OSM ids and types', function (assert) {
    const feature = {
      get(key) {
        if (key === 'mvt:layer') return 'poi';
        return undefined;
      },
      getId() {
        return 12342;
      },
    };

    const result = MapComponent.prototype.decodeVectorTileOsmFeature(feature);

    assert.deepEqual(result, {
      decoded: {
        osmId: '1234',
        osmType: 'way',
      },
      reason: null,
    });
  });

  test('it ignores non-POI vector tile features', function (assert) {
    const feature = {
      get(key) {
        if (key === 'mvt:layer') return 'transportation';
        return undefined;
      },
      getId() {
        return 12342;
      },
    };

    assert.deepEqual(
      MapComponent.prototype.decodeVectorTileOsmFeature(feature),
      {
        decoded: null,
        reason: 'unsupported source layer: transportation',
      }
    );
  });

  test('it ignores unsupported or invalid vector tile ids', function (assert) {
    const feature = {
      get(key) {
        if (key === 'mvt:layer') return 'poi';
        return undefined;
      },
      getId() {
        return 12340;
      },
    };

    assert.deepEqual(
      MapComponent.prototype.decodeVectorTileOsmFeature(feature),
      {
        decoded: null,
        reason: 'feature id suffix 0 is not an OSM type',
      }
    );
  });

  test('it puts the target coordinates under the crosshair on a rotated map', function (assert) {
    const size = [800, 600];
    const crosshairRect = { left: 340, top: 160, width: 24, height: 24 };
    const crosshairPixel = [
      crosshairRect.left + crosshairRect.width / 2,
      crosshairRect.top + crosshairRect.height / 2,
    ];

    const { map, getAnimateCalls } = createRotatedMapMock({
      rotation: Math.PI / 5,
      resolution: 2,
      center: [1000, 2000],
      size,
    });

    MapComponent.prototype.animateToCrosshair.call(
      {
        mapInstance: map,
        crosshairElement: {
          getBoundingClientRect: () => ({ ...crosshairRect }),
        },
      },
      [1500, 1200]
    );

    // The offset exceeds the dead zone, so the animation must have run...
    assert.strictEqual(getAnimateCalls(), 1, 'the map animates once');

    // ...and once it settles, the target must sit exactly under the crosshair.
    const coordsUnderCrosshair = map.getCoordinateFromPixel(crosshairPixel);
    assert.ok(
      Math.abs(coordsUnderCrosshair[0] - 1500) < 1e-6,
      'x converges under the crosshair'
    );
    assert.ok(
      Math.abs(coordsUnderCrosshair[1] - 1200) < 1e-6,
      'y converges under the crosshair'
    );
  });

  test('it does not re-animate when the target is already under the crosshair', function (assert) {
    const size = [800, 600];
    const crosshairRect = { left: 340, top: 160, width: 24, height: 24 };
    const crosshairPixel = [
      crosshairRect.left + crosshairRect.width / 2,
      crosshairRect.top + crosshairRect.height / 2,
    ];

    const { map, getCenter, getAnimateCalls } = createRotatedMapMock({
      rotation: Math.PI / 5,
      resolution: 2,
      center: [1000, 2000],
      size,
    });

    // Target exactly matches what is already under the crosshair.
    const target = map.getCoordinateFromPixel(crosshairPixel);

    MapComponent.prototype.animateToCrosshair.call(
      {
        mapInstance: map,
        crosshairElement: {
          getBoundingClientRect: () => ({ ...crosshairRect }),
        },
      },
      target
    );

    assert.strictEqual(getAnimateCalls(), 0, 'no animation is triggered');
    assert.deepEqual(getCenter(), [1000, 2000], 'the center is unchanged');
  });

  test('it measures the usable map area between the header and the mobile sheet', function (assert) {
    withHeader((header) => {
      const size = [390, 800];
      const { map } = createMobileMapMock({
        resolution: 1,
        center: [0, 0],
        size,
      });

      const viewport = MapComponent.prototype.getMobileViewport.call({
        mapInstance: map,
        mapUi: { sheetInsetPx: 300 },
      });

      const top = header.offsetHeight;
      assert.deepEqual(
        viewport,
        {
          top,
          bottom: 500,
          height: 500 - top,
          centerY: top + (500 - top) / 2,
          inset: 300,
        },
        'the visible area runs from the header down to the top of the sheet'
      );
    });
  });

  test('it centers the selected marker between the header and the mobile sheet', function (assert) {
    withHeader((header) => {
      const size = [390, 800];
      const coords = [1000, 2000];
      const { map, getAnimateCalls } = createMobileMapMock({
        resolution: 2,
        center: [0, 0],
        size,
      });

      callWithMap(
        'animateToSmartCenter',
        { mapInstance: map, mapUi: { sheetInsetPx: 300 } },
        coords
      );

      const calls = getAnimateCalls();
      assert.strictEqual(calls.length, 1, 'the camera animates once');

      // After the animation the marker's tip must land at the center of the
      // visible area, not at the map center (size[1] / 2 = 400).
      const centerY = header.offsetHeight + (500 - header.offsetHeight) / 2;
      const pixel = map.getPixelFromCoordinate(coords);
      assert.ok(
        Math.abs(pixel[1] - centerY) < 1e-6,
        `the marker lands at the visible center (got ${pixel[1]}, want ${centerY})`
      );
    });
  });

  test('it leaves the camera alone when the mobile sheet leaves no visible area', function (assert) {
    const size = [390, 800];
    const { map, getAnimateCalls } = createMobileMapMock({
      resolution: 2,
      center: [0, 0],
      size,
    });

    // Inset equal to the viewport height: nothing is visible above the sheet.
    callWithMap(
      'animateToSmartCenter',
      { mapInstance: map, mapUi: { sheetInsetPx: size[1] } },
      [1000, 2000]
    );

    assert.strictEqual(
      getAnimateCalls().length,
      0,
      'no animation is triggered when there is no usable area'
    );
  });

  test('it pans a mobile marker whose body is clipped by the header', function (assert) {
    withHeader((header) => {
      const size = [390, 800];
      const { map, getAnimateCalls } = createMobileMapMock({
        resolution: 2,
        center: [0, 0],
        size,
      });

      // pixel_y = 400 - coord_y / 2 = 20, i.e. above the header once the
      // 40px-tall marker body is taken into account.
      const coords = [0, 760];

      callWithMap(
        'panIfObscured',
        {
          mapInstance: map,
          mapUi: { sheetInsetPx: 300 },
          selectedPinElement: { offsetHeight: 40 },
          args: {},
        },
        coords
      );

      const calls = getAnimateCalls();
      assert.strictEqual(calls.length, 1, 'the camera pans once');
      const centerY = header.offsetHeight + (500 - header.offsetHeight) / 2;
      const pixel = map.getPixelFromCoordinate(coords);
      assert.ok(
        Math.abs(pixel[1] - centerY) < 1e-6,
        `the marker pans into the visible center (got ${pixel[1]}, want ${centerY})`
      );
    });
  });
});
