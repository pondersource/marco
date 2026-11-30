import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click, settled, waitUntil } from '@ember/test-helpers';
import PhotoCarousel from 'marco/components/photo-carousel';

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
});
