import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click, settled, waitUntil } from '@ember/test-helpers';
import PhotoCarousel from 'marco/components/photo-carousel';
import {
  contentPointUnder,
  disableHarnessScale,
  photoCenter,
  scaleOf,
  translationOf,
  triggerPointer,
} from 'marco/tests/helpers/photo-zoom';

module('Integration | Component | photo-carousel', function (hooks) {
  setupRenderingTest(hooks);

  test('it renders gracefully with no photos', async function (assert) {
    this.photos = [];

    await render(
      <template><PhotoCarousel @photos={{this.photos}} /></template>
    );

    assert
      .dom('.photo-carousel')
      .doesNotExist('it does not render the wrapper when there are no photos');
  });

  test('it renders a single photo without navigation chevrons', async function (assert) {
    this.photos = [
      {
        url: 'photo1.jpg',
        thumbUrl: 'thumb1.jpg',
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        ratio: 1.5,
        isLandscape: true,
      },
    ];

    await render(
      <template>
        <div class="test-container">
          <PhotoCarousel @photos={{this.photos}} />
        </div>
      </template>
    );

    assert.dom('.photo-carousel').exists('it renders the wrapper');
    assert
      .dom('.carousel-slide:not(.carousel-placeholder)')
      .exists({ count: 1 }, 'it renders one real photo slide');
    assert
      .dom('.carousel-placeholder')
      .exists({ count: 1 }, 'it renders one placeholder');
    assert
      .dom('img.place-header-photo')
      .hasAttribute('data-src', 'photo1.jpg', 'it sets the data-src correctly');

    // There should be no chevrons when there's only 1 photo
    assert
      .dom('.carousel-nav-btn')
      .doesNotExist('it does not render chevrons for a single photo');
  });

  test('it renders the blurhash at the photo aspect ratio', async function (assert) {
    this.photos = [
      {
        url: 'portrait.jpg',
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        aspectRatio: 3 / 4,
        isLandscape: false,
      },
    ];

    await render(
      <template>
        <div class="test-container">
          <PhotoCarousel @photos={{this.photos}} />
        </div>
      </template>
    );

    const canvas = document.querySelector('.blurhash-canvas');
    assert.strictEqual(
      canvas.height,
      32,
      'a portrait photo decodes the blurhash tall'
    );
    assert.strictEqual(
      canvas.width,
      24,
      'a portrait photo decodes the blurhash narrow'
    );
  });

  test('it renders multiple photos and shows chevrons', async function (assert) {
    this.photos = [
      {
        url: 'photo1.jpg',
        thumbUrl: 'thumb1.jpg',
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        ratio: 1.5,
        isLandscape: true,
      },
      {
        url: 'photo2.jpg',
        thumbUrl: 'thumb2.jpg',
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        ratio: 1.0,
        isLandscape: false,
      },
      {
        url: 'photo3.jpg',
        thumbUrl: 'thumb3.jpg',
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        ratio: 0.8,
        isLandscape: false,
      },
    ];

    await render(
      <template>
        <div class="test-container">
          <PhotoCarousel @photos={{this.photos}} />
        </div>
      </template>
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.dom('.carousel-slide').exists({ count: 3 }, 'it renders all slides');
    assert
      .dom('.carousel-nav-btn')
      .exists({ count: 2 }, 'it renders both chevrons');

    // Initially, it shouldn't be able to scroll left
    assert
      .dom('.carousel-nav-btn.prev')
      .hasClass('disabled', 'the prev button is disabled initially');
    assert
      .dom('.carousel-nav-btn.next')
      .doesNotHaveClass('disabled', 'the next button is enabled initially');

    // We can't perfectly test native scroll behavior easily in JSDOM/QUnit without mocking the DOM elements' scroll properties,
    // but we can test that clicking the next button triggers the scrolling method.
    // However, since we mock scrollLeft in the component logic implicitly via template action, let's at least ensure clicking doesn't throw.
    await click('.carousel-nav-btn.next');

    assert.ok(true, 'clicking next button does not throw');
  });

  test('it marks the deep-linked photo as active', async function (assert) {
    this.photos = [
      {
        eventId: 'event-1',
        url: 'photo1.jpg',
        thumbUrl: 'thumb1.jpg',
        isLandscape: true,
      },
      {
        eventId: 'event-2',
        url: 'photo2.jpg',
        thumbUrl: 'thumb2.jpg',
        isLandscape: true,
      },
      {
        eventId: 'event-3',
        url: 'photo3.jpg',
        thumbUrl: 'thumb3.jpg',
        isLandscape: true,
      },
    ];
    this.focusEventId = 'event-2';

    await render(
      <template>
        <div class="test-container">
          <PhotoCarousel
            @photos={{this.photos}}
            @scrollToEventId={{this.focusEventId}}
          />
        </div>
      </template>
    );

    assert
      .dom('[data-event-id="event-2"]')
      .hasClass('active', 'the deep-linked photo is marked active');
    assert
      .dom('[data-event-id="event-1"]')
      .doesNotHaveClass('active', 'other photos stay inactive');
    assert
      .dom('[data-event-id="event-3"]')
      .doesNotHaveClass('active', 'other photos stay inactive');
  });

  test('it re-aligns to the focused photo when the list changes under it', async function (assert) {
    const originalOffsetLeft = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetLeft'
    );

    // Simulate the carousel layout: each slide is one track-width wide (100px),
    // so its offset is its index among the current slides.
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get() {
        if (!this.dataset?.eventId) return 0;
        const slides = [
          ...(this.parentElement?.querySelectorAll('.carousel-slide') ?? []),
        ];
        return slides.indexOf(this) * 100;
      },
    });

    try {
      this.photos = [
        { eventId: 'event-a', url: 'a.jpg', isLandscape: true },
        { eventId: 'event-b', url: 'b.jpg', isLandscape: true },
      ];
      this.focusEventId = 'event-b';

      await render(
        <template>
          <div class="test-container">
            <PhotoCarousel
              @photos={{this.photos}}
              @scrollToEventId={{this.focusEventId}}
            />
          </div>
        </template>
      );

      // Track scrollLeft directly; the real one would clamp without layout.
      const track = document.querySelector('.photo-carousel-track');
      let scrollLeft = 0;
      Object.defineProperty(track, 'scrollLeft', {
        configurable: true,
        get: () => scrollLeft,
        set: (value) => {
          scrollLeft = value;
        },
      });

      // A new photo is prepended, shifting the focused photo (event-b) from
      // index 1 to index 2, without the focused event changing.
      this.set('photos', [
        { eventId: 'event-c', url: 'c.jpg', isLandscape: true },
        { eventId: 'event-a', url: 'a.jpg', isLandscape: true },
        { eventId: 'event-b', url: 'b.jpg', isLandscape: true },
      ]);
      await settled();

      await waitUntil(() => scrollLeft === 200, { timeout: 1000 });

      assert.strictEqual(
        scrollLeft,
        200,
        'the track re-aligns to the shifted focused photo'
      );
    } finally {
      if (originalOffsetLeft) {
        Object.defineProperty(
          HTMLElement.prototype,
          'offsetLeft',
          originalOffsetLeft
        );
      } else {
        delete HTMLElement.prototype.offsetLeft;
      }
    }
  });

  module('photo zoom', function (hooks) {
    disableHarnessScale(hooks);

    hooks.beforeEach(function () {
      this.photos = [{ eventId: 'event-1', url: 'photo1.jpg' }];
      this.focusEventId = 'event-1';
    });

    // The gallery's main carousel in a box with a definite size, so the photo's
    // geometry — and with it the panning bounds — are known. The test context is
    // passed in explicitly: a template uses the `this` of the scope it is written
    // in, which is not the test context here.
    const renderCarousel = (context) =>
      render(
        <template>
          {{! template-lint-disable no-inline-styles }}
          <div class="test-container" style="width: 800px; height: 300px">
            <PhotoCarousel
              @variant="gallery-main"
              @photos={{context.photos}}
              @scrollToEventId={{context.focusEventId}}
            />
          </div>
        </template>
      );

    const mainPhoto = () =>
      document.querySelector('.carousel-slide img.place-header-photo');
    const mainTrack = () => document.querySelector('.photo-carousel-track');
    const touch = (element, type, id, x, y) =>
      triggerPointer(element, type, { id, x, y });

    // Two fingers centred on `midpoint`, `span` pixels apart, spreading to
    // `nextSpan`. Both stay down, so the caller can keep going.
    async function spread(element, midpoint, span, nextSpan) {
      await touch(element, 'pointerdown', 1, midpoint.x - span / 2, midpoint.y);
      await touch(element, 'pointerdown', 2, midpoint.x + span / 2, midpoint.y);
      await touch(
        element,
        'pointermove',
        1,
        midpoint.x - nextSpan / 2,
        midpoint.y
      );
      await touch(
        element,
        'pointermove',
        2,
        midpoint.x + nextSpan / 2,
        midpoint.y
      );
    }

    async function lift(element, midpoint, span) {
      await touch(element, 'pointerup', 2, midpoint.x + span / 2, midpoint.y);
      await touch(element, 'pointerup', 1, midpoint.x - span / 2, midpoint.y);
    }

    test('it pinch-zooms the main photo in the gallery variant', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const track = mainTrack();
      const mid = photoCenter(img);

      assert.strictEqual(img.style.transform, '', 'starts at natural size');
      assert.dom(track).doesNotHaveClass('is-zoomed', 'starts unzoomed');

      await spread(img, mid, 200, 400);

      assert.dom(track).hasClass('is-zoomed', 'the track reports the zoom');
      assert.strictEqual(
        scaleOf(img.style.transform),
        2,
        'the photo is magnified twice'
      );

      await lift(img, mid, 400);

      assert.strictEqual(
        scaleOf(img.style.transform),
        2,
        'the zoom survives the fingers leaving the screen'
      );
    });

    test('it returns to natural size when the pinch closes again', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const track = mainTrack();
      const mid = photoCenter(img);

      await spread(img, mid, 200, 400);
      assert.strictEqual(scaleOf(img.style.transform), 2);

      // Pinch back to the original finger distance.
      await touch(img, 'pointermove', 1, mid.x - 100, mid.y);
      await touch(img, 'pointermove', 2, mid.x + 100, mid.y);

      assert.strictEqual(img.style.transform, '', 'the transform is dropped');
      assert
        .dom(track)
        .doesNotHaveClass(
          'is-zoomed',
          'native swiping is handed back to the browser'
        );
    });

    test('it keeps the point under the fingers while zooming', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const mid = { ...photoCenter(img) };
      mid.x += 60;
      mid.y += 40;

      const before = contentPointUnder(img, mid);

      await spread(img, mid, 200, 300);

      assert.strictEqual(scaleOf(img.style.transform), 1.5, 'zoomed to 1.5x');
      const after = contentPointUnder(img, mid);
      assert.ok(
        Math.abs(after.x - before.x) < 0.5,
        `the photo does not slide out from under the fingers (x: ${before.x} -> ${after.x})`
      );
      assert.ok(
        Math.abs(after.y - before.y) < 0.5,
        `the photo does not slide out from under the fingers (y: ${before.y} -> ${after.y})`
      );
    });

    test('it keeps the point under the fingers when a new pinch starts on a panned photo', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const mid = { ...photoCenter(img) };
      mid.x += 60;
      mid.y += 40;

      // Zoom to 1.5x, then drag the photo 80px sideways with one finger.
      await spread(img, mid, 200, 300);
      await touch(img, 'pointerup', 2, mid.x + 150, mid.y);
      await touch(img, 'pointermove', 1, mid.x - 150 + 80, mid.y);
      await touch(img, 'pointerup', 1, mid.x - 70, mid.y);

      const panned = translationOf(img.style.transform);
      assert.true(
        panned.x > 0,
        `the photo is panned off centre (x=${panned.x})`
      );

      // A fresh pinch has to anchor on the photo, not on the panned box: the point
      // under the fingers must not jump.
      const before = contentPointUnder(img, mid);
      await spread(img, mid, 200, 240);
      const after = contentPointUnder(img, mid);
      assert.ok(
        Math.abs(after.x - before.x) < 0.5,
        `x stays anchored (${before.x} -> ${after.x})`
      );
      assert.ok(
        Math.abs(after.y - before.y) < 0.5,
        `y stays anchored (${before.y} -> ${after.y})`
      );
    });

    test('it carries the photo along a two-finger drag', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const mid = photoCenter(img);

      await spread(img, mid, 200, 400);
      const zoomed = translationOf(img.style.transform);

      // Both fingers drag 60px to the right. The second move restores the finger
      // distance, so the scale ends where it started and the photo has to have
      // followed the fingers exactly.
      await touch(img, 'pointermove', 1, mid.x - 140, mid.y);
      await touch(img, 'pointermove', 2, mid.x + 260, mid.y);

      const dragged = translationOf(img.style.transform);
      assert.strictEqual(
        dragged.x,
        zoomed.x + 60,
        'the photo follows the fingers'
      );
      assert.strictEqual(dragged.y, zoomed.y, 'nothing moves vertically');
    });

    test('it pans a zoomed photo with one finger and clamps it to the photo', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      const mid = photoCenter(img);

      await spread(img, mid, 200, 400);
      await touch(img, 'pointerup', 2, mid.x + 200, mid.y);

      // One finger left: the gesture continues as a pan, and the photo stops at
      // its edge instead of revealing the letterbox. The unloaded image falls back
      // to the box size, so at 2x it may travel 400x150 from the centre.
      await touch(img, 'pointermove', 1, mid.x + 5000, mid.y + 5000);
      const clamped = translationOf(img.style.transform);
      assert.strictEqual(
        clamped.x,
        400,
        'clamped to the horizontal content edge'
      );
      assert.strictEqual(
        clamped.y,
        150,
        'clamped to the vertical content edge'
      );
    });

    test('it relaxes from a pinned edge instead of flinging across', async function (assert) {
      await renderCarousel(this);

      const img = mainPhoto();
      // A 1600x900 photo in an 800x300 box is drawn 533px wide, so the fingers can
      // sit in the letterbox and still pin the photo against its edge.
      Object.defineProperty(img, 'naturalWidth', {
        configurable: true,
        get: () => 1600,
      });
      Object.defineProperty(img, 'naturalHeight', {
        configurable: true,
        get: () => 900,
      });

      const center = photoCenter(img);
      const mid = { x: center.x - 300, y: center.y };

      await spread(img, mid, 200, 400);
      await lift(img, mid, 400);

      const pinned = translationOf(img.style.transform);
      assert.true(
        pinned.x > 130,
        `pinned against the content edge (x=${pinned.x})`
      );

      // A fresh pinch at the same spot, closing to 1.75x. The photo has to stay on
      // the edge it is pinned to instead of being thrown across to the other one.
      await spread(img, mid, 200, 175);

      const relaxed = translationOf(img.style.transform);
      assert.strictEqual(
        scaleOf(img.style.transform),
        1.75,
        'the scale follows back'
      );
      assert.true(
        relaxed.x > 0,
        `the photo stays on the side it was pinned to (x=${relaxed.x})`
      );
      assert.true(relaxed.x < pinned.x, 'it only moves inward');
    });

    test('it does not handle gestures outside the gallery variant', async function (assert) {
      this.photos = [{ eventId: 'event-1', url: 'photo1.jpg' }];
      this.focusEventId = 'event-1';

      await render(
        <template>
          <div class="test-container">
            <PhotoCarousel
              @photos={{this.photos}}
              @scrollToEventId={{this.focusEventId}}
            />
          </div>
        </template>
      );

      const track = mainTrack();
      const img = mainPhoto();
      const mid = photoCenter(img);

      await spread(img, mid, 200, 400);

      assert.strictEqual(
        img.style.transform,
        '',
        'the inline carousel photo is left alone'
      );
      assert.dom(track).doesNotHaveClass('is-zoomed');
    });

    test('it drops the zoom when the focused photo changes', async function (assert) {
      this.photos = [
        { eventId: 'event-1', url: 'photo1.jpg', isLandscape: true },
        { eventId: 'event-2', url: 'photo2.jpg', isLandscape: true },
      ];

      await renderCarousel(this);

      const track = mainTrack();
      const img = mainPhoto();
      const mid = photoCenter(img);

      await spread(img, mid, 200, 400);
      assert.strictEqual(scaleOf(img.style.transform), 2);

      this.set('focusEventId', 'event-2');
      await settled();

      assert.strictEqual(
        img.style.transform,
        '',
        'the previous photo is back at natural size'
      );
      assert
        .dom(track)
        .doesNotHaveClass(
          'is-zoomed',
          'so swiping to the next photo still works'
        );
    });
  });
});
