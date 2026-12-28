import { triggerEvent } from '@ember/test-helpers';

/**
 * Helpers for driving the gallery's pinch-zoom gesture
 * (see `app/modifiers/photo-zoom.js`) in tests.
 *
 * Touch pointers are simulated through pointer events, which is what the
 * modifier listens to. `isPrimary` only marks the first finger of a sequence.
 */
export function triggerPointer(element, type, pointer) {
  return triggerEvent(element, type, {
    pointerId: pointer.id,
    pointerType: pointer.type ?? 'touch',
    isPrimary: pointer.primary === true,
    clientX: pointer.x,
    clientY: pointer.y,
  });
}

/**
 * The zoom maths is about exact screen geometry, but the test harness renders
 * `#ember-testing` at 50%: a rect in viewport pixels is then half the app's own
 * pixels, and the modifier — which assumes the two are the same, as they are in
 * the app — would be fed inconsistent numbers. Drop the scale for these tests.
 */
export function disableHarnessScale(hooks) {
  hooks.beforeEach(function () {
    this.testingElement = document.getElementById('ember-testing');
    this.testingElement.style.transform = 'none';
  });

  hooks.afterEach(function () {
    this.testingElement.style.removeProperty('transform');
  });
}

/**
 * Two fingers centred on the photo, spread to twice their distance: a 2x pinch.
 * Both stay down, so the caller can keep panning or lift them.
 */
export async function pinchOut(element) {
  const mid = photoCenter(element);
  await triggerPointer(element, 'pointerdown', {
    id: 1,
    x: mid.x - 50,
    y: mid.y,
  });
  await triggerPointer(element, 'pointerdown', {
    id: 2,
    x: mid.x + 50,
    y: mid.y,
  });
  await triggerPointer(element, 'pointermove', {
    id: 1,
    x: mid.x - 100,
    y: mid.y,
  });
  await triggerPointer(element, 'pointermove', {
    id: 2,
    x: mid.x + 100,
    y: mid.y,
  });
}

/**
 * The scale encoded in an inline `transform`, 1 when there is none.
 */
export function scaleOf(transform) {
  const match = transform.match(/scale\(([\d.]+)\)/);
  return match ? Number(match[1]) : 1;
}

/**
 * The translation encoded in an inline `transform`, zeroed when there is none.
 * Browsers serialise the z component as `0px`, which is why it is optional here.
 */
export function translationOf(transform) {
  const match = transform.match(
    /translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0(?:px)?\)/
  );
  return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
}

/**
 * The centre of the photo's box as it is drawn right now: the transform origin
 * plus the current translation.
 */
export function photoCenter(img) {
  const rect = img.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * The point in the photo's own (unscaled) space that is drawn at a viewport
 * position right now. The photo is translated and then scaled about its centre,
 * so the offset from its drawn centre divided by the scale is the photo-space
 * point. Anything the zoom gets wrong shows up here as the photo sliding out
 * from under the fingers.
 */
export function contentPointUnder(img, point) {
  const center = photoCenter(img);
  const scale = scaleOf(img.style.transform);
  return {
    x: (point.x - center.x) / scale,
    y: (point.y - center.y) / scale,
  };
}
