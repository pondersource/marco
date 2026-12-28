/**
 * Pure geometry for the gallery's pinch-zoom gesture.
 *
 * Keeping the maths out of the modifier makes the limits (scale, panning
 * bounds, focal point) unit-testable without simulating touch events.
 */

// How far a photo may be magnified. The issue leaves the ceiling open; 4x keeps
// the largest derivable image useful without turning into a pixel soup.
export const MAX_PHOTO_SCALE = 4;

/**
 * Clamps a scale factor to the supported range, guarding `NaN` (a degenerate
 * pinch where both touches report the same position).
 */
export function clampScale(scale, max = MAX_PHOTO_SCALE) {
  if (Number.isNaN(scale)) return 1;
  return Math.min(Math.max(scale, 1), max);
}

/**
 * The rendered size of an `object-fit: contain` image inside a `boxW`x`boxH`
 * box. The scale is applied to the *content*, not the element, so panning bounds
 * must use these dimensions or the photo could be panned into the letterbox.
 *
 * Falls back to the box size when the intrinsic dimensions are unknown (image
 * not loaded yet).
 */
export function fittedContentSize(boxW, boxH, naturalW, naturalH) {
  if (!naturalW || !naturalH || boxW <= 0 || boxH <= 0) {
    return { width: boxW || 0, height: boxH || 0 };
  }

  const boxAspect = boxW / boxH;
  const naturalAspect = naturalW / naturalH;

  if (naturalAspect > boxAspect) {
    return { width: boxW, height: boxW / naturalAspect };
  }

  return { width: boxH * naturalAspect, height: boxH };
}

/**
 * How far the scaled content may be panned from the box centre before one of
 * its edges would leave the box. Zero means the axis stays centred (the scaled
 * content still fits) and must not be panned.
 */
export function panBounds(contentW, contentH, boxW, boxH, scale) {
  return {
    x: Math.max(0, (contentW * scale - boxW) / 2),
    y: Math.max(0, (contentH * scale - boxH) / 2),
  };
}

/**
 * Clamps a translation to the panning bounds on each axis.
 */
export function clampTranslation(tx, ty, bounds) {
  return {
    x: Math.min(Math.max(tx, -bounds.x), bounds.x),
    y: Math.min(Math.max(ty, -bounds.y), bounds.y),
  };
}

/**
 * The translation that keeps the content point under the fingers while both the
 * scale and the fingers move.
 *
 * A point at unscaled offset `p` from the box centre is drawn at
 * `translation + scale * p`, so the content point under the previous finger
 * midpoint is `(previousFocal - translation) / previousScale`. Keeping that same
 * point under the new midpoint gives
 *
 *   translation = focal - scale * (previousFocal - translation) / previousScale
 *
 * Zooming about the point the fingers hold and a two-finger drag both fall out
 * of this. Crucially it is fed the *live* transform every frame: a frame that
 * was clamped at the content edge is the base for the next one, so an edge can
 * never leave an offset behind for the next movement to make up. Anchoring to
 * the start of the gesture instead made the photo drift — and, right after
 * touching an edge, jump clear across to the opposite one.
 */
export function pinchTranslation({
  translation,
  previousFocal,
  previousScale,
  focal,
  scale,
}) {
  const ratio = scale / previousScale;
  return {
    x: focal.x - ratio * (previousFocal.x - translation.x),
    y: focal.y - ratio * (previousFocal.y - translation.y),
  };
}

/**
 * Distance between two pointer positions.
 */
export function pointerDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Midpoint between two pointer positions.
 */
export function pointerMidpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
