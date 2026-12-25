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
});
