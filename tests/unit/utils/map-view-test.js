import { module, test } from 'qunit';
import OlMap from 'ol/Map.js';
import View from 'ol/View.js';
import { coordinateFromView } from 'marco/utils/map-view';

module('Unit | Utility | map-view', function () {
  test('coordinateFromView matches OpenLayers, also on a rotated map', function (assert) {
    const target = document.createElement('div');
    target.style.width = '400px';
    target.style.height = '300px';
    document.getElementById('ember-testing').append(target);

    for (const rotation of [0, 0.7, -2]) {
      const view = new View({
        center: [500000, 6800000],
        resolution: 10,
        constrainRotation: false,
        rotation,
      });
      const map = new OlMap({ target, view, controls: [] });
      const pixel = [310, 40];

      assert.strictEqual(
        map.getCoordinateFromPixel(pixel),
        null,
        'OpenLayers has no answer before the first frame'
      );
      const early = coordinateFromView(view, map.getSize(), pixel);

      map.renderSync();
      const drawn = map.getCoordinateFromPixel(pixel);
      assert.ok(Math.abs(early[0] - drawn[0]) < 0.01, `x at ${rotation}`);
      assert.ok(Math.abs(early[1] - drawn[1]) < 0.01, `y at ${rotation}`);

      map.setTarget(null);
    }

    target.remove();
  });
});
