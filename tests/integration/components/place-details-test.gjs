import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { tracked } from '@glimmer/tracking';
import Service from '@ember/service';
import PlaceDetails from 'marco/components/place-details';

module('Integration | Component | place-details', function (hooks) {
  setupRenderingTest(hooks);

  let copiedText = null;
  let originalClipboard;
  let originalIsSecureContext;

  function restoreProperty(target, key, descriptor) {
    if (descriptor) {
      Object.defineProperty(target, key, descriptor);
    } else {
      delete target[key];
    }
  }

  // Opt-in stub so the Share fallback menu renders its copy items in tests.
  function enableClipboard() {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          copiedText = text;
        },
      },
    });
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: true,
    });
  }

  // Simulate a non-secure origin without the async Clipboard API, to exercise
  // the legacy execCommand copy fallback.
  function disableClipboard() {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: false,
    });
  }

  class StorageService extends Service {
    lists = [
      { id: 'to-go', title: 'Want to go', color: '#2e9e4f' },
      { id: 'to-do', title: 'To do', color: '#2a7fff' },
    ];

    isPlaceSaved() {
      return false;
    }

    findPlaceById() {
      return null;
    }

    async storePlace(place) {
      return { ...place, id: '123', createdAt: new Date().toISOString() };
    }

    async removePlace() {
      return true;
    }

    async togglePlaceList() {
      return true;
    }
  }

  hooks.beforeEach(function () {
    this.owner.register('service:storage', StorageService);

    copiedText = null;
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    originalIsSecureContext = Object.getOwnPropertyDescriptor(
      window,
      'isSecureContext'
    );

    // Mock Router for all tests
    class MockRouter extends Service {
      transitionTo() {}
      urlFor(routeName, model) {
        return `/place/osm:${model.osmType}:${model.osmId}`;
      }
    }
    this.owner.register('service:router', MockRouter);
  });

  hooks.afterEach(function () {
    restoreProperty(navigator, 'clipboard', originalClipboard);
    restoreProperty(window, 'isSecureContext', originalIsSecureContext);
  });

  test('it formats coordinates correctly', async function (assert) {
    const place = {
      title: 'Test Place',
      lat: 52.520006789,
      lon: 13.404954123,
      description: 'A place for testing.',
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.place-details').exists();
    assert.dom('.place-details h3').hasText('Test Place');

    // Check for the formatted coordinates link text
    // "52.520007, 13.404954" (rounded)
    assert.dom('.meta-info a[href*="geo:"]').hasText('52.520007, 13.404954');
  });

  test('it handles missing coordinates gracefully', async function (assert) {
    const place = {
      title: 'Place without Coords',
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.place-details h3').hasText('Place without Coords');
    assert.dom('.meta-info a[href*="geo:"]').doesNotExist();
  });

  test('it links places on the prime meridian and the equator', async function (assert) {
    const meridian = { title: 'Prime meridian', lat: 51.4779, lon: 0 };
    const equator = { title: 'Equator', lat: 0, lon: 32.577 };

    await render(
      <template>
        <PlaceDetails @place={{meridian}} />
        <PlaceDetails @place={{equator}} />
      </template>
    );

    assert.dom('a[href^="geo:51.4779,0?"]').hasText('51.477900, 0.000000');
    assert.dom('a[href^="geo:0,32.577?"]').hasText('0.000000, 32.577000');
  });

  test('it reveals the list manager when save is clicked', async function (assert) {
    const place = {
      title: 'Cool Cafe',
      lat: 10,
      lon: 10,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Manager is initially hidden
    assert.dom('.place-lists-manager').doesNotExist();

    // Find the Save button
    // It's the first button in .actions
    const saveBtn = this.element.querySelector('.save-button-wrapper button');
    await click(saveBtn);

    // Manager should be visible now
    assert.dom('.place-lists-manager').exists();

    // Check for default lists from mock service
    assert.dom('.place-lists-manager').includesText('Want to go');
    assert.dom('.place-lists-manager').includesText('To do');
    assert.dom('.place-lists-manager').includesText('Saved');
  });

  test('it handles saving a new place via master toggle', async function (assert) {
    let storedPlace = null;

    // Override mock service specifically for this test to spy on storePlace
    class MockStorage extends Service {
      lists = [];
      async storePlace(place) {
        storedPlace = place;
        return { ...place, id: 'new-id', createdAt: new Date().toISOString() };
      }
      isPlaceSaved() {
        return false;
      }
      findPlaceById() {
        return null;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = {
      title: 'New Spot',
      lat: 20,
      lon: 20,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Open manager
    await click('.save-button-wrapper button');

    // Find master "Saved" toggle
    const masterToggle = this.element.querySelector(
      '.place-lists-manager .master-toggle input'
    );

    // It should be unchecked initially for a new place
    assert.dom(masterToggle).isNotChecked();

    // Click it to save
    await click(masterToggle);

    // Verify storePlace was called
    assert.ok(storedPlace, 'storePlace was called');
    assert.strictEqual(storedPlace.title, 'New Spot');
  });

  test('it handles removing a saved place via master toggle', async function (assert) {
    let removedPlaceId = null;

    class MockStorage extends Service {
      lists = [];
      async removePlace(place) {
        removedPlaceId = place.id;
      }
      isPlaceSaved() {
        return true;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = {
      id: 'saved-id',
      title: 'Saved Spot',
      lat: 30,
      lon: 30,
      createdAt: '2023-01-01', // Marks it as saved
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Open manager
    await click('.save-button-wrapper button');

    // Find master "Saved" toggle
    const masterToggle = this.element.querySelector(
      '.place-lists-manager .master-toggle input'
    );

    // It should be checked initially for a saved place
    assert.dom(masterToggle).isChecked();

    // Click it to remove
    await click(masterToggle);

    assert.strictEqual(removedPlaceId, 'saved-id', 'removePlace was called');

    // The component must not mutate the place it was given.
    assert.strictEqual(place.id, 'saved-id', 'place object was left intact');
  });

  test('it adds place to a list', async function (assert) {
    let listId = null;
    let placeArg = null;
    let shouldAdd = null;

    class MockStorage extends Service {
      lists = [{ id: 'favs', title: 'Favorites', color: 'red' }];
      async togglePlaceList(place, id, add) {
        placeArg = place;
        listId = id;
        shouldAdd = add;
      }
      isPlaceSaved() {
        return true;
      }
    }
    this.owner.register('service:storage', MockStorage);

    // Provide a place that is already saved
    const place = {
      id: 'p1',
      title: 'My Spot',
      createdAt: '2023-01-01',
      _listIds: [], // Not in any list yet
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Open manager
    await click('.save-button-wrapper button');

    // Find the checkbox for "Favorites"
    const checkbox = this.element.querySelectorAll(
      '.place-lists-manager input[type="checkbox"]'
    )[1]; // Index 1 because 0 is master toggle

    await click(checkbox);

    assert.strictEqual(listId, 'favs');
    assert.strictEqual(placeArg.id, 'p1');
    assert.true(shouldAdd);
  });

  test('it respects storage service state over stale place object', async function (assert) {
    class MockStorage extends Service {
      lists = [];
      isPlaceSaved() {
        return false;
      }
      findPlaceById() {
        return null;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = {
      id: 'stale-id',
      title: 'Stale Place',
      createdAt: '2023-01-01', // Looks saved
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Button should say "Save", not "Saved" because isPlaceSaved returns false
    assert.dom('.save-button-wrapper button').hasText('Save');
    assert.dom('.save-button-wrapper button').doesNotHaveClass('btn-secondary');
  });

  test('it aggregates phone and mobile tags without duplicates', async function (assert) {
    const place = {
      title: 'Phone Shop',
      osmTags: {
        phone: '+1-234-567-8900',
        'contact:phone': '+1-234-567-8900; +1 000 000 0000',
        mobile: '+1 987 654 3210',
        'contact:mobile': '+1 987 654 3210',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    // Use specific selector for the phone block since there's no cuisine or opening_hours
    const metaInfos = Array.from(
      this.element.querySelectorAll('.meta-info .content-with-icon')
    );
    const phoneBlock = metaInfos.find((el) => {
      const iconSpan = el.querySelector('span.icon[title="Phone"]');
      return !!iconSpan;
    });

    assert.ok(phoneBlock, 'Phone block is rendered');

    const links = phoneBlock.querySelectorAll('a[href^="tel:"]');
    assert.strictEqual(
      links.length,
      3,
      'Rendered exactly 3 unique phone links'
    );

    assert.strictEqual(links[0].getAttribute('href'), 'tel:+12345678900');
    assert.strictEqual(links[1].getAttribute('href'), 'tel:+10000000000');
    assert.strictEqual(links[2].getAttribute('href'), 'tel:+19876543210');

    assert.dom(links[0]).hasText('+1-234-567-8900');
    assert.dom(links[1]).hasText('+1 000 000 0000');
    assert.dom(links[2]).hasText('+1 987 654 3210');
  });

  test('it formats whatsapp tags into wa.me links', async function (assert) {
    const place = {
      title: 'Chat Shop',
      osmTags: {
        'contact:whatsapp': '+1 234-567 8900',
        whatsapp: '+44 987 654 321', // Also tests multiple values
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const metaInfos = Array.from(
      this.element.querySelectorAll('.meta-info .content-with-icon')
    );
    const whatsappBlock = metaInfos.find((el) => {
      const iconSpan = el.querySelector('span.icon[title="WhatsApp"]');
      return !!iconSpan;
    });

    assert.ok(whatsappBlock, 'WhatsApp block is rendered');

    const links = whatsappBlock.querySelectorAll('a[href^="https://wa.me/"]');
    assert.strictEqual(links.length, 2, 'Rendered exactly 2 WhatsApp links');

    // Verify it stripped the dashes, spaces and leading plus for the wa.me URL
    assert.strictEqual(
      links[0].getAttribute('href'),
      'https://wa.me/44987654321'
    );
    assert.strictEqual(
      links[1].getAttribute('href'),
      'https://wa.me/12345678900'
    );

    // Verify it kept the dashes and spaces for the visible text
    assert.dom(links[0]).hasText('+44 987 654 321');
    assert.dom(links[1]).hasText('+1 234-567 8900');
  });

  test('it strips parentheses, dots and the leading plus from whatsapp hrefs', async function (assert) {
    const place = {
      title: 'Chat Shop',
      osmTags: {
        whatsapp: '+504-9850-3802;(504) 9850.3802;+1.234.567.8900',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const links = this.element.querySelectorAll('a[href^="https://wa.me/"]');
    assert.strictEqual(links.length, 3, 'Rendered exactly 3 WhatsApp links');

    assert.strictEqual(
      links[0].getAttribute('href'),
      'https://wa.me/50498503802'
    );
    assert.strictEqual(
      links[1].getAttribute('href'),
      'https://wa.me/50498503802'
    );
    assert.strictEqual(
      links[2].getAttribute('href'),
      'https://wa.me/12345678900'
    );
  });

  test('it renders correct OpenStreetMap link for an OSM place', async function (assert) {
    const place = {
      title: 'OSM Place',
      osmId: '12345',
      osmType: 'node',
      lat: 52.520008,
      lon: 13.404954,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const osmLink = this.element.querySelector(
      '.meta-info a[href^="https://www.openstreetmap.org/node/12345"]'
    );
    assert.ok(osmLink, 'OpenStreetMap link is rendered');
    assert.strictEqual(
      osmLink.getAttribute('href'),
      'https://www.openstreetmap.org/node/12345'
    );

    assert.dom('button.btn-link').hasText('Add a photo');
  });

  test('it renders correct search-based OpenStreetMap link for a custom saved place', async function (assert) {
    class MockMapUi extends Service {
      currentCenter = { lat: 52.5, lon: 13.4 };
      currentZoom = 15.6;
    }
    this.owner.register('service:map-ui', MockMapUi);

    const place = {
      title: 'Custom Place',
      lat: 52.520008,
      lon: 13.404954,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const osmLink = this.element.querySelector(
      '.meta-info a[href^="https://www.openstreetmap.org/search"]'
    );
    assert.ok(osmLink, 'OpenStreetMap search link is rendered');
    assert.strictEqual(
      osmLink.getAttribute('href'),
      'https://www.openstreetmap.org/search?lat=52.520008&lon=13.404954&zoom=16#map=16/52.50000/13.40000'
    );

    assert.dom('button.btn-link').doesNotExist();
  });

  test('it renders payment methods when payment tags are present on place', async function (assert) {
    const place = {
      title: 'Coffee Place',
      lat: 52.52,
      lon: 13.4,
      osmTags: {
        'payment:cash': 'yes',
        'payment:cards': 'no',
        'currency:XBT': 'yes',
        'payment:lightning': 'yes',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.place-payment-methods').exists();
    assert.dom('[data-test-payment-method="cash"]').exists();
    assert.dom('[data-test-payment-method="cards"]').hasClass('is-denied');
    assert.dom('[data-test-payment-method="bitcoin"]').exists();
    assert.dom('[data-test-payment-badge="lightning"]').exists();

    const methodNames = Array.from(
      this.element.querySelectorAll('[data-test-payment-method]')
    ).map((el) => el.getAttribute('data-test-payment-method'));
    assert.deepEqual(
      methodNames,
      ['cash', 'cards', 'bitcoin'],
      'renders in stable order: cash, cards, bitcoin'
    );
  });

  test('it does not render payment methods when no payment tags are present on place', async function (assert) {
    const place = {
      title: 'Simple Place',
      lat: 52.52,
      lon: 13.4,
      osmTags: {
        amenity: 'bench',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.place-payment-methods').doesNotExist();
  });

  test('it renders the operator name with a briefcase icon', async function (assert) {
    const place = {
      title: 'Operated Cafe',
      osmTags: {
        operator: 'Le Méridien',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const operatorBlock = this.element.querySelector(
      '.meta-info .content-with-icon span.icon[title="Operator"]'
    );
    assert.ok(operatorBlock, 'Operator block is rendered');

    const row = operatorBlock.closest('.content-with-icon');
    assert.dom(row).includesText('Le Méridien');
  });

  test('it splits semicolon-separated operators onto separate lines', async function (assert) {
    const place = {
      title: 'Multi Operator Stop',
      osmTags: {
        operator: 'De Lijn;TEC',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const row = this.element
      .querySelector('span.icon[title="Operator"]')
      .closest('.content-with-icon');

    assert.dom(row).includesText('De Lijn');
    assert.dom(row).includesText('TEC');
    assert.true(
      row.querySelector('span:not(.icon)').innerHTML.includes('<br>'),
      'Operators are separated by a line break'
    );
  });

  test('it suppresses invalid operator values of yes and no', async function (assert) {
    const place = {
      title: 'Invalid Operator',
      osmTags: {
        operator: 'yes',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert
      .dom('span.icon[title="Operator"]')
      .doesNotExist('Operator block is hidden for operator=yes');
  });

  test('it renders operator wikidata and website links', async function (assert) {
    const place = {
      title: 'Linked Operator',
      osmTags: {
        operator: 'Flixbus',
        'operator:wikidata': 'Q15712278',
        'operator:website': 'https://www.flixbus.com/',
        'operator:wikipedia': 'en:FlixBus',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    const row = this.element
      .querySelector('span.icon[title="Operator"]')
      .closest('.content-with-icon');

    const wikidataLink = row.querySelector(
      'a[href="https://www.wikidata.org/wiki/Q15712278"]'
    );
    assert.ok(wikidataLink, 'Wikidata link is rendered');
    assert.dom(wikidataLink).hasText('Wikidata');

    const websiteLink = row.querySelector('a[href="https://www.flixbus.com/"]');
    assert.ok(websiteLink, 'Operator website link is rendered');
    assert.dom(websiteLink).hasText('www.flixbus.com');

    const wikipediaLink = row.querySelector(
      'a[href="https://en.wikipedia.org/wiki/FlixBus"]'
    );
    assert.ok(wikipediaLink, 'Operator Wikipedia link is rendered');
    assert.dom(wikipediaLink).hasText('Wikipedia');
  });

  test('it renders the operator block when only operator subkeys are present', async function (assert) {
    const place = {
      title: 'Subkey Only',
      osmTags: {
        'operator:wikidata': 'Q42',
      },
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert
      .dom('span.icon[title="Operator"]')
      .exists('Operator block is rendered from subkeys alone');
    assert
      .dom('a[href="https://www.wikidata.org/wiki/Q42"]')
      .exists('Wikidata link is rendered');
  });

  test('it shows a Share button and fallback menu for an OSM place', async function (assert) {
    enableClipboard();

    const place = {
      title: 'OSM Place',
      osmId: '123',
      osmType: 'node',
      lat: 52.520006789,
      lon: 13.404954123,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.share-button-wrapper button').exists();
    assert.dom('.share-button-wrapper button').hasText(/Share/);

    await click('.share-button-wrapper button');

    assert.dom('.place-share-menu').exists();
    assert.dom('.place-share-menu').includesText('Copy link');
    assert.dom('.place-share-menu').includesText('Copy coordinates');

    // A second click on the trigger closes the fallback menu again.
    await click('.share-button-wrapper button');
    assert.dom('.place-share-menu').doesNotExist();
  });

  test('it copies the public Marco URL for an OSM place', async function (assert) {
    enableClipboard();

    const place = {
      title: 'OSM Place',
      osmId: '123',
      osmType: 'node',
      lat: 52.52,
      lon: 13.4,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);
    await click('.share-button-wrapper button');

    const linkButton = Array.from(
      this.element.querySelectorAll('.place-share-menu button')
    ).find((el) => el.textContent.includes('Copy link'));

    await click(linkButton);

    assert.strictEqual(
      copiedText,
      `${window.location.origin}/place/osm:node:123`
    );
  });

  test('it never copies a Marco URL for a custom place', async function (assert) {
    enableClipboard();

    const place = {
      id: 'private-1',
      title: 'My Secret Spot',
      lat: 52.520006789,
      lon: 13.404954123,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);
    await click('.share-button-wrapper button');

    assert.dom('.place-share-menu').exists();
    assert.dom('.place-share-menu').doesNotIncludeText('Copy link');

    const coordsButton = Array.from(
      this.element.querySelectorAll('.place-share-menu button')
    ).find((el) => el.textContent.includes('Copy coordinates'));

    await click(coordsButton);

    assert.strictEqual(copiedText, '52.520007, 13.404954');
  });

  test('it hides the Share button while editing', async function (assert) {
    enableClipboard();

    class MockStorage extends Service {
      lists = [];
      isPlaceSaved() {
        return true;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = {
      id: 'saved-1',
      title: 'Saved Spot',
      lat: 40,
      lon: 40,
      createdAt: '2023-01-01',
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.share-button-wrapper').exists();

    await click('.save-button-wrapper button');
    await click('.place-lists-manager .edit-item');

    assert.dom('.share-button-wrapper').doesNotExist();
  });

  test('it hides the Share button when nothing is shareable', async function (assert) {
    const place = {
      title: 'Nothing to share',
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.share-button-wrapper').doesNotExist();
  });

  test('it still offers the Share menu without a secure context', async function (assert) {
    disableClipboard();

    const place = {
      title: 'LAN Place',
      osmId: '123',
      osmType: 'node',
      lat: 52.52,
      lon: 13.4,
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.share-button-wrapper button').exists();

    await click('.share-button-wrapper button');

    assert.dom('.place-share-menu').exists();
    assert.dom('.place-share-menu').includesText('Copy link');
    assert.dom('.place-share-menu').includesText('Copy coordinates');
  });

  test('it opens the edit form from the saved-place dropdown', async function (assert) {
    class SavedStorage extends Service {
      lists = [];
      isPlaceSaved() {
        return true;
      }
    }
    this.owner.register('service:storage', SavedStorage);

    const place = {
      id: 'saved-1',
      title: 'Saved Spot',
      lat: 40,
      lon: 40,
      createdAt: '2023-01-01',
    };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    assert.dom('.place-lists-manager').doesNotExist();
    assert.dom('.edit-form').doesNotExist();

    await click('.save-button-wrapper button');

    assert.dom('.place-lists-manager .edit-item').exists();
    assert
      .dom('.place-lists-manager .edit-item')
      .includesText('Edit saved place');

    await click('.place-lists-manager .edit-item');

    assert.dom('.place-lists-manager').doesNotExist();
    assert.dom('.edit-form').exists();
  });

  test('it does not offer the edit item for an unsaved place', async function (assert) {
    const place = { title: 'New Spot', lat: 41, lon: 41 };

    await render(<template><PlaceDetails @place={{place}} /></template>);

    await click('.save-button-wrapper button');

    assert.dom('.place-lists-manager').exists();
    assert.dom('.place-lists-manager .edit-item').doesNotExist();
  });

  function makePhoto(id, { pubkey = 'a'.repeat(64), created_at = 1 } = {}) {
    return {
      id,
      pubkey,
      kind: 360,
      created_at,
      tags: [
        ['i', 'osm:node:1'],
        ['imeta', `url https://example.com/${id}.jpg`, 'dim 800x600'],
      ],
    };
  }

  // Deep links render the gallery through `in-element`, so the test needs the
  // same `#modal-portal` the app provides.
  async function renderDetails(place) {
    await render(
      <template>
        <div id="modal-portal"></div>
        <PlaceDetails @place={{place}} />
      </template>
    );
  }

  function registerDeepLink(owner, { photo = 'event-2', NostrDataStub }) {
    class DebLinkRouter extends Service {
      currentRoute = { queryParams: { photo } };
      transitionTo() {}
      urlFor() {
        return '/place/osm:node:1';
      }
    }

    owner.register('service:nostr-data', NostrDataStub);
    owner.register('service:router', DebLinkRouter);
  }

  test('it focuses and opens a deep-linked photo from the photo query param', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-2')];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    assert
      .dom('.carousel-slide[data-event-id="event-2"]')
      .hasClass('active', 'the deep-linked photo is focused inline');
    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event-2',
        'the gallery opens on the deep-linked photo'
      );
  });

  test('it opens the gallery once the deep-linked photo arrives', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
      revealPlacePhotoAuthor() {
        return false;
      }
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the gallery waits for the photo to load');

    nostrData.placePhotos = [makePhoto('event-2')];
    await settled();

    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event-2',
        'the gallery opens once the photo arrives'
      );
  });

  test('it reveals the linked author before opening the gallery', async function (assert) {
    const linked = makePhoto('event-2');

    class NostrDataStub extends Service {
      @tracked placePhotos = [];
      untrustedContentCount = 1;
      showUntrustedContent = false;
      revealCalls = [];
      toggleShowUntrustedContent() {}
      revealPlacePhotoAuthor(eventId) {
        this.revealCalls.push(eventId);
        this.placePhotos = [linked];
        this.untrustedContentCount = 0;
        return true;
      }
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    assert.deepEqual(
      nostrData.revealCalls,
      ['event-2'],
      'the linked event was handed to the reveal'
    );
    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event-2',
        'the gallery opens after revealing the author'
      );
  });

  test('it keeps the deep-linked photo focused when photos are added later', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-2', { created_at: 2 })];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event-2');

    // Another author's photo streams in afterwards, with fresh objects.
    nostrData.placePhotos = [
      makePhoto('event-1', { pubkey: 'b'.repeat(64), created_at: 1 }),
      ...nostrData.placePhotos,
    ];
    await settled();

    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event-2',
        'the gallery stays focused on the deep-linked photo'
      );
  });

  test('it does not reopen the gallery after the user closes it', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-2')];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    await click('.photo-gallery-content .close-btn');

    assert.dom('.photo-gallery-content').doesNotExist('gallery closed');

    nostrData.placePhotos = [
      ...nostrData.placePhotos,
      makePhoto('event-1', { pubkey: 'b'.repeat(64), created_at: 3 }),
    ];
    await settled();

    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the gallery does not reopen after being closed');
  });

  test('it does not open the gallery without a deep link', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-2')];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
    }

    registerDeepLink(this.owner, { photo: null, NostrDataStub });

    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    assert.dom('.carousel-slide').exists('the inline carousel renders');
    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the gallery stays closed without a deep link');
  });

  test('it does not reopen the gallery if the linked photo arrives after a manual close', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-1')];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
      revealPlacePhotoAuthor() {
        return false;
      }
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    // The linked photo is not loaded yet. The user opens the gallery on
    // another photo, then closes it.
    await click('.carousel-slide[data-event-id="event-1"]');
    assert.dom('.photo-gallery-content').exists('the user opened the gallery');
    await click('.photo-gallery-content .close-btn');
    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the user closed the gallery');

    // The linked photo finally arrives; it must not reopen the gallery.
    nostrData.placePhotos = [...nostrData.placePhotos, makePhoto('event-2')];
    await settled();

    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the late linked photo does not reopen the gallery');
  });

  test('it does not hijack a gallery the user opened on another photo', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-1', { created_at: 2 })];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
      revealPlacePhotoAuthor() {
        return false;
      }
    }

    registerDeepLink(this.owner, { NostrDataStub });

    const nostrData = this.owner.lookup('service:nostr-data');
    const place = { title: 'Test Place', osmId: '1', osmType: 'node' };
    await renderDetails(place);

    await click('.carousel-slide[data-event-id="event-1"]');
    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event-1');

    nostrData.placePhotos = [
      ...nostrData.placePhotos,
      makePhoto('event-2', { created_at: 3 }),
    ];
    await settled();

    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event-1',
        'the late linked photo does not steal focus'
      );
  });

  test('it renders Wikipedia photos after user photos', async function (assert) {
    class NostrDataStub extends Service {
      @tracked placePhotos = [makePhoto('event-1')];
      untrustedContentCount = 0;
      showUntrustedContent = false;
      toggleShowUntrustedContent() {}
    }

    class WikiPhotosStub extends Service {
      async fetchPhotos() {
        return [
          {
            eventId: 'wiki-en-test-photo',
            url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
            thumbUrl:
              'https://upload.wikimedia.org/wikipedia/commons/thumb.jpg',
            alt: 'A test photo',
            isLandscape: true,
            aspectRatio: 1.5,
            credit: 'Jane Doe',
            license: 'CC BY-SA 4.0',
            licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
            sourceUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
            source: 'wikipedia',
          },
        ];
      }

      resolvedArticle() {
        return null;
      }
    }

    this.owner.register('service:nostr-data', NostrDataStub);
    this.owner.register('service:wikipedia-photos', WikiPhotosStub);

    const place = {
      title: 'Test Place',
      lat: 1,
      lon: 1,
      osmTags: { wikipedia: 'en:Test Article' },
    };

    await renderDetails(place);
    await settled();

    const slides = [...this.element.querySelectorAll('.carousel-slide')];
    assert.strictEqual(slides.length, 2, 'both user and wiki photos render');
    assert.strictEqual(
      slides[0].dataset.eventId,
      'event-1',
      'the user photo comes first'
    );
    assert.strictEqual(
      slides[1].dataset.eventId,
      'wiki-en-test-photo',
      'the Wikipedia photo is appended last'
    );
  });

  test('it links the tagged Wikipedia article when no app-language version is found', async function (assert) {
    class WikiPhotosStub extends Service {
      async fetchPhotos() {
        return [];
      }

      resolvedArticle() {
        return null;
      }
    }
    this.owner.register('service:wikipedia-photos', WikiPhotosStub);

    const place = {
      title: 'Test Place',
      lat: 1,
      lon: 1,
      osmTags: { wikipedia: 'de:Berlin' },
    };

    await renderDetails(place);
    await settled();

    assert
      .dom('a[href="https://de.wikipedia.org/wiki/Berlin"]')
      .exists('the tagged article URL is used');
  });

  test('it links the app-language Wikipedia article once photo discovery resolves one', async function (assert) {
    class WikiPhotosStub extends Service {
      async fetchPhotos() {
        return [];
      }

      resolvedArticle() {
        return { lang: 'en', title: 'Berlin' };
      }
    }
    this.owner.register('service:wikipedia-photos', WikiPhotosStub);

    const place = {
      title: 'Test Place',
      lat: 1,
      lon: 1,
      osmTags: { wikipedia: 'de:Berlin' },
    };

    await renderDetails(place);
    await settled();

    assert
      .dom('a[href="https://en.wikipedia.org/wiki/Berlin"]')
      .exists('the app-language article URL is used');
  });

  function registerConnectedAuth(owner) {
    class MockNostrAuth extends Service {
      get isConnected() {
        return true;
      }
      get signer() {
        return null;
      }
    }
    owner.register('service:nostrAuth', MockNostrAuth);

    class MockPhotoExif extends Service {
      readMetadata() {
        return Promise.resolve({ capturedAt: null, description: null });
      }
      readLocation() {
        return Promise.resolve(null);
      }
    }
    owner.register('service:photo-exif', MockPhotoExif);
  }

  function registerPendingPhoto(owner, file, onCancel) {
    class MockContribution extends Service {
      @tracked file = file;
      @tracked hasPendingPhoto = true;
      hasLocation = true;
      previewUrl = 'blob:preview';
      cancel() {
        this.hasPendingPhoto = false;
        this.file = null;
        if (onCancel) onCancel();
      }
    }
    owner.register('service:photo-contribution', MockContribution);
    return owner.lookup('service:photo-contribution');
  }

  test('it attaches a pending photo only through the explicit "Add photo here" action', async function (assert) {
    registerConnectedAuth(this.owner);
    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    registerPendingPhoto(this.owner, file);

    const place = {
      title: 'OSM Place',
      osmId: '123',
      osmType: 'node',
      lat: 1,
      lon: 1,
    };

    await renderDetails(place);

    assert
      .dom('.pending-photo')
      .exists('the pending photo panel replaces the link');
    assert
      .dom('.pending-photo-confirm')
      .hasText('Add photo here', 'the explicit action is offered')
      .hasClass('btn-primary', 'it is a primary button');
    assert
      .dom('.pending-photo-title')
      .doesNotExist('no heading is rendered on the place page');
    assert
      .dom('.meta-info')
      .doesNotIncludeText(
        'Add a photo',
        'the plain link is hidden while a photo is pending'
      );
    assert
      .dom('.place-photo-upload')
      .doesNotExist('rendering alone never opens the uploader');

    await click('.pending-photo-confirm');

    assert.dom('.place-photo-upload').exists('the upload form opens');
    assert.dom('#photo-alt-input').exists('the pending photo is selected');
  });

  test('cancelling the pending photo brings the "Add a photo" link back', async function (assert) {
    registerConnectedAuth(this.owner);
    registerPendingPhoto(
      this.owner,
      new File(['test'], 'photo.jpg', { type: 'image/jpeg' })
    );

    const place = {
      title: 'OSM Place',
      osmId: '123',
      osmType: 'node',
      lat: 1,
      lon: 1,
    };

    await renderDetails(place);
    assert.dom('.pending-photo').exists('the panel is shown');

    await click('.pending-photo-cancel');

    assert.dom('.pending-photo').doesNotExist('the preview is hidden');
    assert.dom('button.btn-link').hasText('Add a photo', 'the link is back');
  });

  test('it explains that a pending photo cannot be attached to a private place', async function (assert) {
    registerConnectedAuth(this.owner);
    registerPendingPhoto(
      this.owner,
      new File(['test'], 'photo.jpg', { type: 'image/jpeg' })
    );

    const place = { id: 'private-1', title: 'My Spot', lat: 1, lon: 1 };
    await renderDetails(place);

    assert.dom('.pending-photo').doesNotExist();
    assert.dom('.pending-photo-confirm').doesNotExist();
    assert.dom('.pending-photo-unsupported').exists();
  });

  test('removing the uploaded file clears the pending photo', async function (assert) {
    registerConnectedAuth(this.owner);
    let cancelCalls = 0;
    registerPendingPhoto(
      this.owner,
      new File(['test'], 'photo.jpg', { type: 'image/jpeg' }),
      () => cancelCalls++
    );

    const place = {
      title: 'OSM Place',
      osmId: '1',
      osmType: 'node',
      lat: 1,
      lon: 1,
    };
    await renderDetails(place);

    await click('.pending-photo-confirm');
    await click('.btn-remove-photo');

    assert.strictEqual(cancelCalls, 1, 'the pending photo is cleared');
    assert
      .dom('#photo-alt-input')
      .doesNotExist('the initial file is not resurrected');
  });
});
