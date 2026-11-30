import { module, test } from 'qunit';
import {
  computeDetentLayout,
  computeSheetHeight,
  findDetent,
  nearestDetentIndex,
  resolveSnap,
} from 'marco/utils/sheet-detents';

const VIEWPORT = 800;
// 0.92 * 800
const SHEET = computeSheetHeight(VIEWPORT); // 736
// expanded: 736 - 736 = 0, medium: 736 - 440 = 296, collapsed: 736 - 240 = 496
const LAYOUT = computeDetentLayout({
  viewportHeight: VIEWPORT,
  sheetHeight: SHEET,
});

module('Unit | Utility | sheet-detents', function () {
  test('computeSheetHeight caps the sheet to a fraction of the viewport', function (assert) {
    assert.strictEqual(computeSheetHeight(800), 736);
    assert.strictEqual(computeSheetHeight(1000, 0.5), 500);
  });

  test('computeDetentLayout produces ascending offsets with expanded first', function (assert) {
    assert.deepEqual(
      LAYOUT.map((detent) => detent.name),
      ['expanded', 'medium', 'collapsed'],
      'detents are ordered by ascending offset'
    );
    assert.strictEqual(findDetent(LAYOUT, 'expanded').offset, 0);
    assert.strictEqual(findDetent(LAYOUT, 'medium').offset, 296);
    assert.strictEqual(findDetent(LAYOUT, 'collapsed').offset, 496);
  });

  test('computeDetentLayout keeps a single clamped detent for short sheets', function (assert) {
    const layout = computeDetentLayout({
      viewportHeight: VIEWPORT,
      sheetHeight: 100,
    });

    assert.strictEqual(layout.length, 1, 'only one reachable position remains');
    assert.strictEqual(
      layout[0].offset,
      0,
      'the remaining detent is fully open'
    );
    assert.strictEqual(layout[0].visibleHeight, 100);
  });

  test('nearestDetentIndex picks the closest offset', function (assert) {
    assert.strictEqual(nearestDetentIndex(LAYOUT, 10), 0, 'near expanded');
    assert.strictEqual(nearestDetentIndex(LAYOUT, 300), 1, 'near medium');
    assert.strictEqual(nearestDetentIndex(LAYOUT, 480), 2, 'near collapsed');
  });

  test('resolveSnap snaps to the nearest detent without velocity', function (assert) {
    assert.strictEqual(
      resolveSnap({
        offset: 100,
        velocity: 0,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'expanded'
    );
    assert.strictEqual(
      resolveSnap({
        offset: 290,
        velocity: 0,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'medium'
    );
    assert.strictEqual(
      resolveSnap({
        offset: 490,
        velocity: 0,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'collapsed'
    );
  });

  test('resolveSnap flings one detent in the gesture direction', function (assert) {
    assert.strictEqual(
      resolveSnap({
        offset: 300,
        velocity: -0.8,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'expanded',
      'a fast upward flick moves to the next detent up'
    );
    assert.strictEqual(
      resolveSnap({
        offset: 290,
        velocity: 0.8,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'collapsed',
      'a fast downward flick moves to the next detent down'
    );
  });

  test('resolveSnap dismisses past the collapsed threshold', function (assert) {
    assert.strictEqual(
      resolveSnap({
        offset: 700,
        velocity: 0,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'dismissed',
      'dragging well past collapsed dismisses'
    );
    assert.strictEqual(
      resolveSnap({
        offset: 500,
        velocity: 0.6,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'dismissed',
      'a fast downward flick past collapsed dismisses'
    );
    assert.strictEqual(
      resolveSnap({
        offset: 500,
        velocity: 0,
        layout: LAYOUT,
        sheetHeight: SHEET,
      }),
      'collapsed',
      'the same offset without velocity just collapses'
    );
  });
});
