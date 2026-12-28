import { modifier } from 'ember-modifier';
import {
  clampScale,
  clampTranslation,
  fittedContentSize,
  panBounds,
  pinchTranslation,
  pointerDistance,
  pointerMidpoint,
} from '../utils/photo-zoom';

// Movement beyond this many pixels turns a pending tap into a drag.
const TAP_SLOP_PX = 8;

// A click synthesised after a zoom or pan must not reach the gallery overlay,
// where it would close the viewer. The window also expires, so a stray gesture
// can never swallow a deliberate later tap.
const CLICK_SUPPRESS_MS = 500;

/**
 * Pinch-to-zoom and panning for the gallery's main photo.
 *
 * Only the focused `<img>` is transformed. While it sits at its natural scale
 * the track keeps its native horizontal scrolling, so swiping between photos is
 * untouched; the `touch-action` from the base carousel styles deliberately still
 * blocks zooming the whole app. As soon as a pinch starts, the track switches to
 * `touch-action: none` (through the `is-zoomed` class) and the modifier owns
 * one-finger drags to pan the photo.
 *
 * Args: the focused photo's event id (resolves the zoom target and provides the
 * reset key — the modifier re-runs when the focus moves) and whether this
 * carousel is the gallery's main view. A third arg, `resetKey`, lets a caller
 * force a reset on a layout change of its own (the gallery passes its caption
 * fold state): the modifier re-runs and tears the zoom down like a resize.
 */
export default modifier((element, [selectedEventId, enabled]) => {
  if (!enabled) return;

  // Live pointers of the current sequence, keyed by pointerId. Touch pointers
  // are implicitly captured by their start target, so element-level listeners
  // see the whole gesture.
  const pointers = new Map();

  let mode = null; // null | 'pending' | 'pinch' | 'pan' | 'ignored'
  let handled = false; // the modifier owns the gesture; don't hand it to the browser
  let target = null; // the <img> being transformed
  let box = { width: 0, height: 0 }; // layout box of `target`, unaffected by transforms
  let content = { width: 0, height: 0 }; // rendered content size inside `box`
  let scale = 1;
  let translateX = 0;
  let translateY = 0;
  let anchor = null; // values captured when the current gesture began
  let suppressClick = false;
  let suppressUntil = 0;

  // The transform origin: the photo's box centre *before* the transform, which
  // is the point the translation is measured from. The live rect centre moves
  // with the translation, so it has to be subtracted back out. Captured once per
  // gesture — while the photo is panned, a stale origin would skew every focal
  // point (and with it the whole zoom) by the translation.
  const originOf = (img) => {
    const rect = img.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2 - translateX,
      y: rect.top + rect.height / 2 - translateY,
    };
  };

  // The focused slide, used when the pointer lands outside a photo (letterbox
  // area, blurhash).
  const focusedSlide = () =>
    Array.from(element.querySelectorAll('.carousel-slide')).find(
      (slide) => slide.dataset.eventId === selectedEventId
    );

  const measure = () => {
    const width = target.offsetWidth || target.getBoundingClientRect().width;
    const height = target.offsetHeight || target.getBoundingClientRect().height;
    box = { width, height };
    content = fittedContentSize(
      width,
      height,
      target.naturalWidth,
      target.naturalHeight
    );
  };

  const applyTransform = () => {
    if (scale <= 1) {
      resetZoom();
      return;
    }

    target.style.transform = `translate3d(${translateX}px, ${translateY}px, 0) scale(${scale})`;
    element.classList.add('is-zoomed');
  };

  const setZoom = (nextScale, x, y) => {
    const bounds = panBounds(
      content.width,
      content.height,
      box.width,
      box.height,
      nextScale
    );
    const clamped = clampTranslation(x, y, bounds);
    scale = nextScale;
    translateX = clamped.x;
    translateY = clamped.y;
    applyTransform();
  };

  const resetZoom = () => {
    scale = 1;
    translateX = 0;
    translateY = 0;
    if (target) {
      target.style.transform = '';
    }
    element.classList.remove('is-zoomed');
  };

  const suppress = () => {
    suppressClick = true;
    suppressUntil = performance.now() + CLICK_SUPPRESS_MS;
  };

  // --- gestures -------------------------------------------------------------

  const onPointerDown = (event) => {
    // Mouse users have no pinch, and dragging with the mouse should keep the
    // browser's own click/selection behaviour.
    if (event.pointerType === 'mouse') return;

    suppressClick = false;

    const slide =
      event.target instanceof Element
        ? event.target.closest('.carousel-slide')
        : null;
    const img = (slide || focusedSlide())?.querySelector(
      'img.place-header-photo'
    );
    if (!img) return;

    // A pointer on another photo than the transformed one starts over.
    if (target && target !== img) {
      resetZoom();
    }
    target = img;
    measure();

    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 1) {
      mode = 'pending';
      handled = false;
      anchor = { x: event.clientX, y: event.clientY };
    } else if (pointers.size === 2) {
      startPinch();
    }
  };

  const startPinch = () => {
    const [first, second] = Array.from(pointers.values());
    anchor = {
      distance: Math.max(pointerDistance(first, second), 1),
      origin: originOf(target),
      scale,
      // The midpoint of the previous frame. Zooming is rebased on it (and on the
      // live transform) every frame, so both the focal point and a two-finger
      // drag stay glued to the fingers.
      midpoint: pointerMidpoint(first, second),
    };
    mode = 'pinch';
    handled = true;
  };

  const onPointerMove = (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;

    if (mode === 'pending') {
      const dx = event.clientX - anchor.x;
      const dy = event.clientY - anchor.y;
      if (Math.hypot(dx, dy) < TAP_SLOP_PX) return;

      if (scale > 1) {
        // Pan the zoomed photo.
        mode = 'pan';
        handled = true;
        anchor = {
          x: event.clientX,
          y: event.clientY,
          translateX,
          translateY,
        };
      } else {
        // At the natural scale horizontal swipes belong to the browser's own
        // scrolling (it will cancel the pointer as soon as it takes over).
        mode = 'ignored';
        handled = false;
        return;
      }
    }

    if (mode === 'pan') {
      setZoom(
        scale,
        anchor.translateX + (event.clientX - anchor.x),
        anchor.translateY + (event.clientY - anchor.y)
      );
      return;
    }

    if (mode === 'pinch') {
      const [first, second] = Array.from(pointers.values());
      if (!second) return;
      const distance = Math.max(pointerDistance(first, second), 1);
      // Scale is measured from the start of the gesture, not from the previous
      // frame: repeated multiplication would drift, and clamping at the ceiling
      // would otherwise need the fingers to travel back before it responds.
      const nextScale = clampScale(anchor.scale * (distance / anchor.distance));
      const midpoint = pointerMidpoint(first, second);
      const previousFocal = {
        x: anchor.midpoint.x - anchor.origin.x,
        y: anchor.midpoint.y - anchor.origin.y,
      };
      const focal = {
        x: midpoint.x - anchor.origin.x,
        y: midpoint.y - anchor.origin.y,
      };
      const translation = pinchTranslation({
        translation: { x: translateX, y: translateY },
        previousFocal,
        previousScale: scale,
        focal,
        scale: nextScale,
      });
      setZoom(nextScale, translation.x, translation.y);
      anchor.midpoint = midpoint;
    }
  };

  const finishGesture = () => {
    if (handled) {
      // A zoom or pan was performed: swallow the click it may have generated.
      suppress();
    } else if (mode === 'pending' && scale > 1) {
      // A tap on a zoomed photo resets it instead of closing the gallery.
      resetZoom();
      suppress();
    }
    mode = null;
    handled = false;
    anchor = null;
  };

  const onPointerUp = (event) => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointers.delete(event.pointerId);

    if (pointers.size === 0) {
      finishGesture();
    } else if (pointers.size === 1 && scale > 1) {
      // A finger was lifted mid-pinch: continue as a one-finger pan from where
      // the photo currently sits.
      const [remaining] = Array.from(pointers.values());
      mode = 'pan';
      handled = true;
      anchor = {
        x: remaining.x,
        y: remaining.y,
        translateX,
        translateY,
      };
    }
  };

  const onPointerCancel = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size === 0) {
      mode = null;
      handled = false;
      anchor = null;
    }
  };

  // Belt and braces next to `touch-action`: keeps the browser from claiming a
  // pan or page zoom while the modifier owns the gesture.
  const onTouchMove = (event) => {
    if (!handled) return;
    if (event.cancelable) event.preventDefault();
  };

  // iOS Safari zooms the page through its own gesture events even where
  // `touch-action` is honoured; the modifier's own zoom is driven by pointer
  // events, which these do not affect.
  const preventPageZoom = (event) => {
    if (event.cancelable) event.preventDefault();
  };

  const onResize = () => resetZoom();

  // The track scrolls when its slides are re-aligned (a photo was added or the
  // focused one moved) or another photo was swiped into view. Slides are reused
  // by position, so a zoom left behind could then sit on a photo the user never
  // touched — and it would keep the track's swiping disabled. Ignore scrolls
  // that happen while a gesture is in progress (a running swipe can still be
  // firing momentum events when the next pinch begins).
  const onScroll = () => {
    if (pointers.size > 0) return;
    resetZoom();
  };

  // The synthesised click after a gesture lands on the photo and would bubble to
  // the overlay's close handler, so it is stopped in the capture phase.
  const onClickCapture = (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    if (performance.now() > suppressUntil) return;
    event.preventDefault();
    event.stopPropagation();
  };

  element.addEventListener('pointerdown', onPointerDown);
  element.addEventListener('pointermove', onPointerMove);
  element.addEventListener('pointerup', onPointerUp);
  element.addEventListener('pointercancel', onPointerCancel);
  element.addEventListener('click', onClickCapture, true);
  element.addEventListener('touchmove', onTouchMove, { passive: false });
  element.addEventListener('gesturestart', preventPageZoom);
  element.addEventListener('gesturechange', preventPageZoom);
  element.addEventListener('scroll', onScroll);
  window.addEventListener('resize', onResize);

  return () => {
    element.removeEventListener('pointerdown', onPointerDown);
    element.removeEventListener('pointermove', onPointerMove);
    element.removeEventListener('pointerup', onPointerUp);
    element.removeEventListener('pointercancel', onPointerCancel);
    element.removeEventListener('click', onClickCapture, true);
    element.removeEventListener('touchmove', onTouchMove);
    element.removeEventListener('gesturestart', preventPageZoom);
    element.removeEventListener('gesturechange', preventPageZoom);
    element.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);

    // The modifier re-runs whenever the focused photo changes, so drop any zoom
    // left on the previous photo with it.
    pointers.clear();
    for (const img of element.querySelectorAll('img.place-header-photo')) {
      img.style.transform = '';
    }
    element.classList.remove('is-zoomed');
  };
});
