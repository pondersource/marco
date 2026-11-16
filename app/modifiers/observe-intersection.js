import { modifier } from 'ember-modifier';

// Reports the element's intersection state to `onVisibilityChange(isVisible)`
// whenever it changes (and once on first observe). `disabled` removes the
// observer entirely.
//
// This only reports visibility; it deliberately does not call a "load" callback
// on every intersection. The decision to load lives in the activity service,
// which keeps loading while the sentinel is visible instead of relying on
// modifier re-runs and IntersectionObserver initial callbacks.
export default modifier((element, [onVisibilityChange, disabled]) => {
  if (disabled || typeof onVisibilityChange !== 'function') return;

  let observer;
  let cancelled = false;
  let lastVisible = null;

  observer = new IntersectionObserver(
    (entries) => {
      if (cancelled) return;
      const isVisible = !!entries[0]?.isIntersecting;
      if (isVisible === lastVisible) return;
      lastVisible = isVisible;
      onVisibilityChange(isVisible);
    },
    {
      root: null,
      rootMargin: '200px',
      threshold: 0,
    }
  );

  observer.observe(element);

  return () => {
    cancelled = true;
    if (observer) {
      observer.disconnect();
    }
  };
});
