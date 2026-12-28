import { module, test } from 'qunit';
import {
  clampScale,
  clampTranslation,
  fittedContentSize,
  MAX_PHOTO_SCALE,
  panBounds,
  pinchTranslation,
  pointerDistance,
  pointerMidpoint,
} from 'marco/utils/photo-zoom';

module('Unit | Utility | photo-zoom', function () {
  test('clampScale keeps the scale between natural size and the ceiling', function (assert) {
    assert.strictEqual(clampScale(1), 1);
    assert.strictEqual(clampScale(0.5), 1, 'never shrinks below natural size');
    assert.strictEqual(clampScale(2.5), 2.5);
    assert.strictEqual(
      clampScale(10),
      MAX_PHOTO_SCALE,
      'clamped to the ceiling'
    );
  });

  test('clampScale treats a degenerate pinch as natural size', function (assert) {
    assert.strictEqual(clampScale(NaN), 1);
    assert.strictEqual(clampScale(Infinity), MAX_PHOTO_SCALE);
  });

  test('fittedContentSize letterboxes a wide photo inside a tall box', function (assert) {
    // 4:3 photo in a 1:1 box: full width, reduced height.
    const content = fittedContentSize(400, 400, 1600, 1200);
    assert.strictEqual(content.width, 400);
    assert.strictEqual(content.height, 300);
  });

  test('fittedContentSize pillarboxes a tall photo inside a wide box', function (assert) {
    // 1:2 photo in a 2:1 box: full height, reduced width.
    const content = fittedContentSize(800, 400, 500, 1000);
    assert.strictEqual(content.width, 200);
    assert.strictEqual(content.height, 400);
  });

  test('fittedContentSize falls back to the box before the image loads', function (assert) {
    const content = fittedContentSize(400, 300, 0, 0);
    assert.strictEqual(content.width, 400);
    assert.strictEqual(content.height, 300);
  });

  test('panBounds are zero while the content still fits', function (assert) {
    const bounds = panBounds(400, 300, 400, 400, 1);
    assert.strictEqual(bounds.x, 0, 'nothing to pan horizontally');
    assert.strictEqual(bounds.y, 0, 'nothing to pan vertically');
  });

  test('panBounds allow panning to the scaled content edges', function (assert) {
    const bounds = panBounds(400, 300, 400, 400, 2);
    // 400 * 2 = 800 wide against a 400 wide box: 200px each side.
    assert.strictEqual(bounds.x, 200);
    // 300 * 2 = 600 tall against a 400 tall box: 100px each side.
    assert.strictEqual(bounds.y, 100);
  });

  test('panBounds stay zero on an axis whose content still fits when zoomed', function (assert) {
    // A tall photo pillarboxed in a wide box: zooming does not widen it past
    // the box yet.
    const bounds = panBounds(200, 400, 800, 400, 2);
    assert.strictEqual(bounds.x, 0);
    assert.strictEqual(bounds.y, 200);
  });

  test('clampTranslation keeps a translation inside the bounds', function (assert) {
    const bounds = { x: 100, y: 50 };
    assert.deepEqual(clampTranslation(40, -20, bounds), { x: 40, y: -20 });
    assert.deepEqual(clampTranslation(500, 500, bounds), { x: 100, y: 50 });
    assert.deepEqual(clampTranslation(-500, -500, bounds), { x: -100, y: -50 });
  });

  test('pinchTranslation keeps the point under the fingers fixed while zooming', function (assert) {
    // Zooming from 1x to 2x around a point 100px right of the centre: the
    // translation has to move left so that point stays put.
    const translation = pinchTranslation({
      translation: { x: 0, y: 0 },
      previousFocal: { x: 100, y: -50 },
      previousScale: 1,
      focal: { x: 100, y: -50 },
      scale: 2,
    });
    assert.deepEqual(translation, { x: -100, y: 50 });
  });

  test('pinchTranslation rebases on the live scale, not the start of the gesture', function (assert) {
    // Zooming out from 3x to 2x around a point 60px from the centre. Anchoring
    // to a 1x start would ask for 60px here; the point has to stay put instead.
    const translation = pinchTranslation({
      translation: { x: 0, y: 0 },
      previousFocal: { x: 60, y: 0 },
      previousScale: 3,
      focal: { x: 60, y: 0 },
      scale: 2,
    });
    assert.strictEqual(translation.x, 20);
  });

  test('pinchTranslation is a no-op when nothing changed', function (assert) {
    const translation = pinchTranslation({
      translation: { x: 30, y: -45 },
      previousFocal: { x: 100, y: 100 },
      previousScale: 2,
      focal: { x: 100, y: 100 },
      scale: 2,
    });
    assert.deepEqual(translation, { x: 30, y: -45 });
  });

  test('pinchTranslation carries the photo along a two-finger drag', function (assert) {
    const translation = pinchTranslation({
      translation: { x: 40, y: 10 },
      previousFocal: { x: 0, y: 0 },
      previousScale: 2,
      focal: { x: 35, y: -12 },
      scale: 2,
    });
    assert.deepEqual(
      translation,
      { x: 75, y: -2 },
      'a constant scale moves the photo exactly with the fingers'
    );
  });

  test('pinchTranslation rebases on a translation clamped at the edge', function (assert) {
    // The photo sits pinned at the right edge (200) while the fingers are 100px
    // to the left of the centre. Zooming out a little must not compute a
    // position from the *unclamped* ideal and fling the photo across.
    const translation = pinchTranslation({
      translation: { x: 200, y: 0 },
      previousFocal: { x: -100, y: 0 },
      previousScale: 2,
      focal: { x: -100, y: 0 },
      scale: 1.9,
    });
    assert.strictEqual(
      translation.x,
      185,
      'the photo stays near the edge it is pinned to'
    );
  });

  test('pointerDistance and pointerMidpoint measure two touches', function (assert) {
    const a = { x: 0, y: 0 };
    const b = { x: 300, y: 400 };
    assert.strictEqual(pointerDistance(a, b), 500);
    assert.deepEqual(pointerMidpoint(a, b), { x: 150, y: 200 });
  });
});
