import Service from '@ember/service';
import { tracked } from '@glimmer/tracking';

// Must match the CSS `width <= 768px` query and the modifier's MOBILE_QUERY.
const MOBILE_QUERY = '(max-width: 768px)';

// Tracked breakpoint state so "desktop renders one sheet, mobile renders the
// stack" can re-render when the viewport crosses the breakpoint. Backed by
// matchMedia rather than a resize listener so it stays in sync with the CSS
// media queries that drive the sheet layout.
export default class ViewportService extends Service {
  @tracked isMobile = false;
  mediaQuery = null;

  constructor() {
    super(...arguments);
    if (typeof window === 'undefined' || !window.matchMedia) return;

    this.mediaQuery = window.matchMedia(MOBILE_QUERY);
    this.isMobile = this.mediaQuery.matches;
    this.onChange = (event) => {
      this.isMobile = event.matches;
    };
    this.mediaQuery.addEventListener('change', this.onChange);
  }

  willDestroy() {
    if (this.mediaQuery && this.onChange) {
      this.mediaQuery.removeEventListener('change', this.onChange);
    }
    super.willDestroy(...arguments);
  }
}
