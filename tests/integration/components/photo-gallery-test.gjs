import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import {
  render,
  click,
  triggerKeyEvent,
  triggerEvent,
  settled,
} from '@ember/test-helpers';
import Service from '@ember/service';
import { decodePointer } from 'applesauce-core/helpers/pointers';
import PhotoGallery from 'marco/components/photo-gallery';
import { setupNostrMocks } from 'marco/tests/helpers/mock-nostr';
import { pinchOut, triggerPointer } from 'marco/tests/helpers/photo-zoom';
import sinon from 'sinon';

const USER_A = 'a'.repeat(64);
const USER_B = 'b'.repeat(64);

class MockBlossomService extends Service {
  async delete() {
    return true;
  }
}

class MockToastService extends Service {
  show() {}
}

function restoreProperty(target, key, descriptor) {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    delete target[key];
  }
}

module('Integration | Component | photo-gallery', function (hooks) {
  setupRenderingTest(hooks);
  setupNostrMocks(hooks);

  let originalClipboard;
  let originalIsSecureContext;
  let originalExecCommand;

  hooks.beforeEach(function () {
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    originalIsSecureContext = Object.getOwnPropertyDescriptor(
      window,
      'isSecureContext'
    );
    originalExecCommand = document.execCommand;

    this.owner.register('service:blossom', MockBlossomService);
    this.owner.register('service:toast', MockToastService);

    this.blossom = this.owner.lookup('service:blossom');
    this.nostrAuth = this.owner.lookup('service:nostrAuth');
    this.nostrData = this.owner.lookup('service:nostrData');
    this.nostrRelay = this.owner.lookup('service:nostrRelay');
    this.toast = this.owner.lookup('service:toast');
    this.settings = this.owner.lookup('service:settings');

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        placeIdentifier: 'osm:node:12345',
        url: 'https://example.com/a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1.jpg',
        thumbUrl:
          'https://example.com/b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1.jpg',
      },
      {
        eventId: 'event2',
        pubkey: USER_B,
        placeIdentifier: 'osm:node:12345',
        url: 'photo2.jpg',
      },
    ];
  });

  hooks.afterEach(function () {
    sinon.restore();
    restoreProperty(navigator, 'clipboard', originalClipboard);
    restoreProperty(window, 'isSecureContext', originalIsSecureContext);
    document.execCommand = originalExecCommand;
    localStorage.removeItem('marco:settings');
  });

  test('it does not show delete button if user is not creator', async function (assert) {
    this.nostrAuth.pubkey = USER_B; // Different from photo1's pubkey
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    // Open dropdown
    await click('.dropdown-trigger-btn');

    assert.dom('.dropdown-popover').exists('Dropdown opened');
    assert
      .dom('.dropdown-item.text-danger')
      .doesNotExist('Delete button is hidden for non-creator');
  });

  test('it shows delete button if user is creator and setting is enabled', async function (assert) {
    this.nostrAuth.pubkey = USER_A; // Matches photo1's pubkey
    this.settings.update('experimentalEnablePhotoDeletion', true); // Enable the setting
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    // Open dropdown
    await click('.dropdown-trigger-btn');

    assert.dom('.dropdown-popover').exists('Dropdown opened');
    assert
      .dom('.dropdown-item.text-danger')
      .exists('Delete button is visible for creator when setting is enabled');
  });

  test('it handles cancellation of deletion', async function (assert) {
    this.nostrAuth.pubkey = USER_A;
    this.settings.update('experimentalEnablePhotoDeletion', true);
    this.selectedPhoto = this.photos[0];

    const confirmStub = sinon.stub(window, 'confirm').returns(false);
    const blossomSpy = sinon.spy(this.blossom, 'delete');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');
    await click('.dropdown-item.text-danger');

    assert.ok(confirmStub.calledOnce, 'confirmation dialog was shown');
    assert.ok(blossomSpy.notCalled, 'blossom.delete was NOT called');
    assert
      .dom('.dropdown-popover')
      .doesNotExist('dropdown menu was closed on cancel');
  });

  test('it performs full deletion flow when confirmed', async function (assert) {
    this.nostrAuth.pubkey = USER_A;
    this.settings.update('experimentalEnablePhotoDeletion', true);
    // Override the mock's getter just for this test
    Object.defineProperty(this.nostrAuth, 'signer', {
      configurable: true,
      get: () => ({
        signEvent: async (e) => ({
          ...e,
          id: 'a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          sig: 'b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          pubkey: USER_A,
        }),
        getPublicKey: async () => USER_A,
      }),
    });
    this.selectedPhoto = this.photos[0];

    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    const confirmStub = sinon.stub(window, 'confirm').returns(true);
    const blossomStub = sinon.stub(this.blossom, 'delete').resolves();
    const publishStub = sinon
      .stub(this.nostrRelay, 'publish')
      .resolves([{ ok: true, from: 'wss://relay.test' }]);
    const storeStub = sinon.stub(this.nostrData.store, 'add');
    const recordPublishSpy = sinon.spy(this.nostrData, 'recordPublishResult');
    const toastSpy = sinon.spy(this.toast, 'show');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');
    await click('.dropdown-item.text-danger');

    assert.ok(confirmStub.calledOnce, 'confirmation dialog was shown');

    // Check blossom deletions
    assert.ok(
      blossomStub.calledTwice,
      'blossom.delete was called twice (main + thumb)'
    );
    assert.strictEqual(
      blossomStub.firstCall.args[0],
      'a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
      'extracted correct hash for main image'
    );
    assert.strictEqual(
      blossomStub.secondCall.args[0],
      'b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
      'extracted correct hash for thumb image'
    );

    // Check Nostr kind 5
    assert.ok(publishStub.calledOnce, 'nostrRelay.publish was called');
    const publishedEvent = publishStub.firstCall.args[1];
    assert.strictEqual(publishedEvent.kind, 5, 'published event is kind 5');
    assert.deepEqual(
      publishedEvent.tags[0],
      ['e', 'event1'],
      'event tags reference the deleted photo'
    );
    assert.deepEqual(
      publishedEvent.tags[1],
      ['i', 'osm:node:12345'],
      'event tags include the place identifier'
    );

    // Check store update
    assert.ok(storeStub.calledOnce, 'nostrData.store.add was called');
    assert.strictEqual(
      storeStub.firstCall.args[0].kind,
      5,
      'added kind 5 event to local store'
    );

    // Check publish result recording
    assert.ok(
      recordPublishSpy.calledOnce,
      'nostrData.recordPublishResult was called'
    );
    assert.strictEqual(
      recordPublishSpy.firstCall.args[0],
      publishedEvent.id,
      'publish result recorded for the deletion event'
    );

    // Check UX
    assert.ok(
      toastSpy.calledWith('Photo deleted successfully'),
      'success toast was shown'
    );
    assert
      .dom('.dropdown-popover')
      .doesNotExist('dropdown menu was closed after deletion');
    assert.notOk(closed, 'gallery was kept open after deletion');
  });

  test('it deletes blobs by x hashes when the URLs do not embed them', async function (assert) {
    this.nostrAuth.pubkey = USER_A;
    this.settings.update('experimentalEnablePhotoDeletion', true);
    Object.defineProperty(this.nostrAuth, 'signer', {
      configurable: true,
      get: () => ({
        signEvent: async (e) => ({
          ...e,
          id: 'a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          sig: 'b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          pubkey: USER_A,
        }),
        getPublicKey: async () => USER_A,
      }),
    });

    const mainHash =
      'd3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1';
    const thumbHash =
      'e3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1';

    this.photos[0] = {
      ...this.photos[0],
      url: 'https://example.com/photo.jpg',
      thumbUrl: 'https://example.com/thumb.jpg',
      hash: mainHash,
      hashes: [mainHash, thumbHash],
    };
    this.selectedPhoto = this.photos[0];

    sinon.stub(window, 'confirm').returns(true);
    const blossomStub = sinon.stub(this.blossom, 'delete').resolves();
    sinon
      .stub(this.nostrRelay, 'publish')
      .resolves([{ ok: true, from: 'wss://relay.test' }]);
    sinon.stub(this.nostrData.store, 'add');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');
    await click('.dropdown-item.text-danger');

    assert.ok(blossomStub.calledTwice, 'deleted both referenced blobs');
    assert.strictEqual(blossomStub.firstCall.args[0], mainHash);
    assert.strictEqual(blossomStub.secondCall.args[0], thumbHash);
  });

  test('it closes the gallery when deleting the last remaining photo', async function (assert) {
    this.nostrAuth.pubkey = USER_A;
    this.settings.update('experimentalEnablePhotoDeletion', true);
    Object.defineProperty(this.nostrAuth, 'signer', {
      configurable: true,
      get: () => ({
        signEvent: async (e) => ({
          ...e,
          id: 'a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          sig: 'b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          pubkey: USER_A,
        }),
        getPublicKey: async () => USER_A,
      }),
    });

    this.set('photos', [this.photos[0]]);
    this.selectedPhoto = this.photos[0];

    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    sinon.stub(window, 'confirm').returns(true);
    sinon.stub(this.blossom, 'delete').resolves();
    sinon
      .stub(this.nostrRelay, 'publish')
      .resolves([{ ok: true, from: 'wss://relay.test' }]);
    sinon.stub(this.nostrData.store, 'add');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');
    await click('.dropdown-item.text-danger');

    assert.ok(closed, 'gallery was closed when last photo was deleted');
  });

  test('it completes the Blossom cleanup when the real close unmounts the gallery', async function (assert) {
    this.nostrAuth.pubkey = USER_A;
    this.settings.update('experimentalEnablePhotoDeletion', true);
    Object.defineProperty(this.nostrAuth, 'signer', {
      configurable: true,
      get: () => ({
        signEvent: async (e) => ({
          ...e,
          id: 'a3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          sig: 'b3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1',
          pubkey: USER_A,
        }),
        getPublicKey: async () => USER_A,
      }),
    });

    const mainHash =
      'd3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1';
    const thumbHash =
      'e3b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1';

    this.set('photos', [
      {
        ...this.photos[0],
        url: 'https://example.com/photo.jpg',
        thumbUrl: 'https://example.com/thumb.jpg',
        hash: mainHash,
        hashes: [mainHash, thumbHash],
      },
    ]);
    this.selectedPhoto = this.photos[0];

    // Real close: unmounts the gallery, so a task that closed the component
    // before finishing its Blossom cleanup would be cancelled.
    this.open = true;
    this.close = () => this.set('open', false);

    sinon.stub(window, 'confirm').returns(true);
    const blossomStub = sinon.stub(this.blossom, 'delete').resolves();
    sinon
      .stub(this.nostrRelay, 'publish')
      .resolves([{ ok: true, from: 'wss://relay.test' }]);
    sinon.stub(this.nostrData.store, 'add');
    const toastSpy = sinon.spy(this.toast, 'show');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          {{#if this.open}}
            <PhotoGallery
              @photos={{this.photos}}
              @selectedPhoto={{this.selectedPhoto}}
              @onClose={{this.close}}
            />
          {{/if}}
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');
    await click('.dropdown-item.text-danger');

    assert.strictEqual(
      blossomStub.callCount,
      2,
      'both blobs were deleted before the gallery unmounted'
    );
    assert.ok(
      toastSpy.calledWith('Photo deleted successfully'),
      'the success toast fired'
    );
    assert
      .dom('.photo-gallery-content')
      .doesNotExist('the gallery closed after the deletion');
  });

  test('it copies event id to clipboard', async function (assert) {
    const eventId = '1'.repeat(64);
    this.nostrAuth.pubkey = USER_A;
    this.photos = [
      {
        eventId,
        pubkey: USER_A,
        placeIdentifier: 'osm:node:12345',
        url: 'photo.jpg',
      },
    ];
    this.selectedPhoto = this.photos[0];

    sinon
      .stub(this.nostrData, 'getEventRelays')
      .returns([
        'wss://a.test',
        'wss://b.test',
        'wss://c.test',
        'wss://d.test',
        'wss://e.test',
      ]);
    const clipboardStub = sinon
      .stub(navigator.clipboard, 'writeText')
      .resolves();
    const toastSpy = sinon.spy(this.toast, 'show');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    // Find the copy button (it should be the first one)
    const items = document.querySelectorAll('.dropdown-item');
    let copyBtn;
    items.forEach((item) => {
      if (item.textContent.includes('Copy photo event ID')) {
        copyBtn = item;
      }
    });

    await click(copyBtn);

    const copied = clipboardStub.firstCall.args[0];
    assert.ok(
      copied.startsWith('nevent1'),
      'copied value is an nevent identifier'
    );
    const decoded = decodePointer(copied);
    assert.strictEqual(decoded.type, 'nevent', 'decoded value is an nevent');
    assert.strictEqual(
      decoded.data.id,
      eventId,
      'decoded nevent references the correct event id'
    );
    assert.deepEqual(
      decoded.data.relays,
      ['wss://a.test', 'wss://b.test', 'wss://c.test'],
      'decoded nevent includes at most 3 relay hints'
    );
    assert.ok(
      toastSpy.calledWith('Event ID copied to clipboard'),
      'success toast was shown'
    );
  });

  test('it copies a share link that resolves the photo via the /e/ route', async function (assert) {
    const eventId = '3'.repeat(64);
    this.nostrAuth.pubkey = USER_A;
    this.photos = [
      {
        eventId,
        pubkey: USER_A,
        placeIdentifier: 'osm:node:12345',
        url: 'photo.jpg',
      },
    ];
    this.selectedPhoto = this.photos[0];

    sinon
      .stub(this.nostrData, 'getEventRelays')
      .returns(['wss://a.test', 'wss://b.test']);
    const clipboardStub = sinon
      .stub(navigator.clipboard, 'writeText')
      .resolves();
    const toastSpy = sinon.spy(this.toast, 'show');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    const items = document.querySelectorAll('.dropdown-item');
    let shareBtn;
    items.forEach((item) => {
      if (item.textContent.includes('Copy share link')) {
        shareBtn = item;
      }
    });

    await click(shareBtn);

    const copied = clipboardStub.firstCall.args[0];
    const prefix = `${window.location.origin}/e/`;
    assert.true(
      copied.startsWith(`${prefix}nevent1`),
      'copied value is an absolute /e/ share link'
    );
    const decoded = decodePointer(copied.slice(prefix.length));
    assert.strictEqual(
      decoded.data.id,
      eventId,
      'share link references the correct event id'
    );
    assert.ok(
      toastSpy.calledWith('Share link copied to clipboard'),
      'success toast was shown'
    );
  });

  test('it copies the event id on a non-secure origin without the async Clipboard API', async function (assert) {
    const eventId = '2'.repeat(64);
    this.nostrAuth.pubkey = USER_A;
    this.photos = [
      {
        eventId,
        pubkey: USER_A,
        placeIdentifier: 'osm:node:12345',
        url: 'photo.jpg',
      },
    ];
    this.selectedPhoto = this.photos[0];

    sinon.stub(this.nostrData, 'getEventRelays').returns([]);

    // Simulate a LAN dev server over plain http: no async Clipboard API and a
    // non-secure context, so the copy must fall back to execCommand.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, 'isSecureContext', {
      configurable: true,
      value: false,
    });
    let usedExecCommand = false;
    document.execCommand = (command) => {
      usedExecCommand = command === 'copy';
      return true;
    };
    const toastSpy = sinon.spy(this.toast, 'show');

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    const items = document.querySelectorAll('.dropdown-item');
    let copyBtn;
    items.forEach((item) => {
      if (item.textContent.includes('Copy photo event ID')) {
        copyBtn = item;
      }
    });

    await click(copyBtn);

    assert.true(usedExecCommand, 'execCommand("copy") was invoked');
    assert.ok(
      toastSpy.calledWith('Event ID copied to clipboard'),
      'success toast was shown'
    );
  });

  test('keyboard navigation changes photos', async function (assert) {
    this.photos = [
      { eventId: 'event1', url: 'photo1.jpg' },
      { eventId: 'event2', url: 'photo2.jpg' },
      { eventId: 'event3', url: 'photo3.jpg' },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event1');

    // Right Arrow
    await triggerKeyEvent(document, 'keydown', 'ArrowRight');

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event2');

    // Right Arrow again
    await triggerKeyEvent(document, 'keydown', 'ArrowRight');

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event3');

    // Left Arrow
    await triggerKeyEvent(document, 'keydown', 'ArrowLeft');

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event2');
  });

  test('keeps the focused photo when new photos are added', async function (assert) {
    this.photos = [
      { eventId: 'event1', url: 'photo1.jpg' },
      { eventId: 'event2', url: 'photo2.jpg' },
    ];
    this.selectedPhoto = this.photos[1];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('.photo-gallery-content')
      .hasAttribute('data-current-event-id', 'event2');

    // Another photo streams in first, as fresh objects (parsePlacePhotos
    // rebuilds every photo on each update).
    this.set('photos', [
      { eventId: 'event0', url: 'photo0.jpg' },
      { eventId: 'event1', url: 'photo1.jpg' },
      { eventId: 'event2', url: 'photo2.jpg' },
    ]);
    await settled();

    assert
      .dom('.photo-gallery-content')
      .hasAttribute(
        'data-current-event-id',
        'event2',
        'focus does not jump to the newly added photo'
      );
  });

  test('escape key closes gallery', async function (assert) {
    this.selectedPhoto = this.photos[0];
    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    await triggerKeyEvent(document, 'keydown', 'Escape');
    assert.ok(closed, 'gallery was closed on escape key');
  });

  test('a pinch over the main photo does not close the gallery', async function (assert) {
    this.selectedPhoto = this.photos[0];
    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    const track = document.querySelector(
      '.photo-carousel.gallery-main .photo-carousel-track'
    );
    const img = document.querySelector(
      '.photo-carousel.gallery-main .carousel-slide img.place-header-photo'
    );

    await pinchOut(img);

    assert.dom(track).hasClass('is-zoomed', 'the photo is zoomed');

    // A browser can synthesise a click once the fingers leave the screen; the
    // modifier has to keep it away from the overlay's close handler.
    await triggerPointer(img, 'pointerup', { id: 2, x: 250, y: 100 });
    await triggerPointer(img, 'pointerup', { id: 1, x: 50, y: 100 });
    await triggerEvent(img, 'click');
    assert.false(closed, 'the gallery stays open');
  });

  test('tapping a zoomed photo resets the zoom instead of closing', async function (assert) {
    this.selectedPhoto = this.photos[0];
    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    const track = document.querySelector(
      '.photo-carousel.gallery-main .photo-carousel-track'
    );
    const img = document.querySelector(
      '.photo-carousel.gallery-main .carousel-slide img.place-header-photo'
    );

    await pinchOut(img);
    await triggerPointer(img, 'pointerup', { id: 2, x: 250, y: 100 });
    await triggerPointer(img, 'pointerup', { id: 1, x: 50, y: 100 });
    assert.dom(track).hasClass('is-zoomed');

    // A clean tap (no movement): reset instead of closing.
    await triggerPointer(img, 'pointerdown', { id: 3, x: 120, y: 120 });
    await triggerPointer(img, 'pointerup', { id: 3, x: 120, y: 120 });

    assert.dom(track).doesNotHaveClass('is-zoomed', 'the zoom is reset');
    assert.strictEqual(img.style.transform, '', 'the photo is natural again');

    await triggerEvent(img, 'click');
    assert.false(
      closed,
      'the tap that reset the zoom did not close the gallery'
    );
  });

  test('tapping the main photo at natural size still closes the gallery', async function (assert) {
    this.selectedPhoto = this.photos[0];
    let closed = false;
    this.handleClose = () => {
      closed = true;
    };

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.handleClose}}
          />
        </div>
      </template>
    );

    const img = document.querySelector(
      '.photo-carousel.gallery-main .carousel-slide img.place-header-photo'
    );

    await triggerPointer(img, 'pointerdown', { id: 1, x: 120, y: 120 });
    await triggerPointer(img, 'pointerup', { id: 1, x: 120, y: 120 });
    await triggerEvent(img, 'click');

    assert.true(closed, 'the gallery closes as before');
  });

  test('it renders uploader name and date when profile is loaded', async function (assert) {
    const displayName = 'Alice';
    const publishedAt = Math.floor(Date.now() / 1000) - 60 * 60 * 24; // 1 day ago

    this.nostrData.profiles = {
      [USER_A]: { displayName, display_name: 'ignored', name: 'ignored' },
    };

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        placeIdentifier: 'osm:node:12345',
        url: 'https://example.com/photo.jpg',
        publishedAt,
        createdAt: publishedAt + 10,
      },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('.photo-gallery-uploader-name')
      .hasText(displayName, 'uploader name is rendered');
    assert
      .dom('.photo-gallery-uploader-date')
      .exists('date element is rendered');
  });

  test('it prefers published_at over created_at for the date', async function (assert) {
    this.nostrData.profiles = {
      [USER_A]: { displayName: 'Alice' },
    };

    const publishedAt = Math.floor(Date.now() / 1000) - 60 * 60 * 24 * 3; // 3 days ago
    const createdAt = Math.floor(Date.now() / 1000) - 60; // 1 min ago

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        url: 'https://example.com/photo.jpg',
        publishedAt,
        createdAt,
      },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    // Should show "3 days ago" (publishedAt), not "just now" (createdAt)
    assert.dom('.photo-gallery-uploader-date').hasText('3 days ago');
  });

  test('it prefers captured_at over published_at and created_at for the date', async function (assert) {
    this.nostrData.profiles = {
      [USER_A]: { displayName: 'Alice' },
    };

    const capturedAt = Math.floor(Date.now() / 1000) - 60 * 60 * 24 * 5; // 5 days ago
    const publishedAt = Math.floor(Date.now() / 1000) - 60 * 60 * 24 * 3; // 3 days ago
    const createdAt = Math.floor(Date.now() / 1000) - 60; // 1 min ago

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        url: 'https://example.com/photo.jpg',
        capturedAt,
        capturedAtPrecision: 'day',
        publishedAt,
        createdAt,
      },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert.dom('.photo-gallery-uploader-date').hasText('5 days ago');
  });

  test('it does not render uploader info when profile is missing', async function (assert) {
    this.nostrData.profiles = {};

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        url: 'https://example.com/photo.jpg',
        createdAt: Math.floor(Date.now() / 1000),
      },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('.photo-gallery-uploader-name')
      .doesNotExist('uploader name is not rendered without profile');
    // Date should still render since createdAt is present
    assert.dom('.photo-gallery-uploader-date').exists('date is still rendered');
  });

  test('it falls back through displayName -> display_name -> name', async function (assert) {
    this.nostrData.profiles = {
      [USER_A]: { display_name: 'Bob', name: 'Robert' },
    };

    this.photos = [
      {
        eventId: 'event1',
        pubkey: USER_A,
        url: 'https://example.com/photo.jpg',
        createdAt: Math.floor(Date.now() / 1000) - 60,
      },
    ];
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('.photo-gallery-uploader-name')
      .hasText('Bob', 'falls back to display_name when displayName is missing');
  });

  test('it shows Zap this photo in the dropdown', async function (assert) {
    this.nostrAuth.pubkey = USER_B;
    this.nostrAuth.signerType = 'connect';
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    let zapBtn;
    document.querySelectorAll('.dropdown-item').forEach((item) => {
      if (item.textContent.includes('Zap this photo')) {
        zapBtn = item;
      }
    });

    assert.ok(zapBtn, 'Zap this photo dropdown item exists');
  });

  test('it opens zap modal when Zap this photo is clicked', async function (assert) {
    this.nostrAuth.pubkey = USER_B;
    this.nostrAuth.signerType = 'connect';
    this.selectedPhoto = this.photos[0];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    let zapBtn;
    document.querySelectorAll('.dropdown-item').forEach((item) => {
      if (item.textContent.includes('Zap this photo')) {
        zapBtn = item;
      }
    });

    await click(zapBtn);

    assert.dom('.zap-photo-modal').exists('zap modal is rendered');
  });

  test('it shows Wikimedia credit and hides event actions for a Wikipedia photo', async function (assert) {
    const wikiPhoto = {
      eventId: 'wiki-en-test-photo',
      url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
      thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb.jpg',
      alt: 'A test photo',
      credit: 'Jane Doe',
      license: 'CC BY-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
      source: 'wikipedia',
      dateYear: 2002,
    };
    this.selectedPhoto = wikiPhoto;
    this.photos = [wikiPhoto];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    // No uploader/date, but credit and license with a compliant license link.
    // The author name is plain text, not a link.
    assert.dom('.photo-gallery-uploader-name').hasText('Jane Doe');
    assert
      .dom('.photo-gallery-uploader-name a')
      .doesNotExist('the author name is not linked');
    assert
      .dom('.photo-gallery-uploader-date a')
      .hasAttribute('href', wikiPhoto.licenseUrl, 'license links out')
      .hasText('CC BY-SA 4.0');
    assert
      .dom('.photo-gallery-uploader-date-value')
      .hasText('2002', 'the Commons date is shown next to the license');
    assert
      .dom('.photo-gallery-uploader-date-sep')
      .hasText('·', 'the date and license are separated by a middot');

    await click('.dropdown-trigger-btn');

    assert.dom('.dropdown-popover').exists('Dropdown opened');
    assert
      .dom(`.dropdown-popover a[href="${wikiPhoto.sourceUrl}"]`)
      .exists('Commons link is offered')
      .hasText('View on Wikimedia Commons');
    assert
      .dom(`.dropdown-popover a[href="${wikiPhoto.licenseUrl}"]`)
      .exists('license link is offered')
      .hasText('License: CC BY-SA 4.0');

    let copiesEventId = false;
    document.querySelectorAll('.dropdown-item').forEach((item) => {
      if (item.textContent.includes('Copy photo event ID'))
        copiesEventId = true;
    });
    assert.notOk(copiesEventId, 'event id action is hidden for wiki photos');
  });

  test('it disables the license menu item when there is no license URL', async function (assert) {
    const wikiPhoto = {
      eventId: 'wiki-en-test-photo',
      url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
      alt: 'A test photo',
      credit: 'Jane Doe',
      license: 'CC BY-SA 3.0',
      licenseUrl: '',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
      source: 'wikipedia',
    };
    this.selectedPhoto = wikiPhoto;
    this.photos = [wikiPhoto];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('.dropdown-trigger-btn');

    assert
      .dom('.dropdown-popover button:disabled')
      .exists('the license item is a disabled button')
      .hasText('License: CC BY-SA 3.0');
    assert
      .dom('.dropdown-popover a[href=""]')
      .doesNotExist('no license link is rendered without a URL');
  });

  test('it renders a photo description that fits as plain text', async function (assert) {
    const photo = {
      eventId: 'wiki-en-short',
      url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
      thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb.jpg',
      alt: 'A test photo',
      description: 'A short caption',
      credit: 'Jane Doe',
      source: 'wikipedia',
    };
    this.selectedPhoto = photo;
    this.photos = [photo];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    assert
      .dom('p.photo-gallery-description')
      .exists('a description that fits is plain text')
      .hasText('A short caption');
    assert
      .dom('button.photo-gallery-description')
      .doesNotExist('there is nothing to fold out');
  });

  test('it folds a long photo description out on tap, without closing the gallery', async function (assert) {
    let closed = false;
    this.onClose = () => {
      closed = true;
    };

    const photo = {
      eventId: 'wiki-en-long',
      url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
      thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb.jpg',
      alt: 'A test photo',
      description:
        'The recently opened Ain Dubai is the largest observation wheel in the world, standing 250 metres tall on Bluewaters Island, photographed at sunset from the Palm Jumeirah with the Dubai Marina skyline behind it.',
      credit: 'Jane Doe',
      source: 'wikipedia',
    };
    this.selectedPhoto = photo;
    this.photos = [photo];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
            @onClose={{this.onClose}}
          />
        </div>
      </template>
    );

    assert
      .dom('button.photo-gallery-description')
      .exists('a description that does not fit becomes a control')
      .hasAttribute('aria-expanded', 'false');

    await click('button.photo-gallery-description');

    assert
      .dom('button.photo-gallery-description.expanded')
      .exists('it folds out')
      .hasAttribute('aria-expanded', 'true');
    assert.false(closed, 'tapping the caption does not close the gallery');

    await click('button.photo-gallery-description');

    assert
      .dom('button.photo-gallery-description.expanded')
      .doesNotExist('it folds back');
  });

  test('it collapses an expanded description when the photo changes', async function (assert) {
    const long = {
      eventId: 'wiki-en-long',
      url: 'https://upload.wikimedia.org/wikipedia/commons/full.jpg',
      thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/thumb.jpg',
      alt: 'A long photo',
      description:
        'The recently opened Ain Dubai is the largest observation wheel in the world, standing 250 metres tall on Bluewaters Island, photographed at sunset from the Palm Jumeirah with the Dubai Marina skyline behind it.',
      credit: 'Jane Doe',
      source: 'wikipedia',
    };
    const short = {
      eventId: 'wiki-en-short',
      url: 'https://upload.wikimedia.org/wikipedia/commons/short.jpg',
      thumbUrl: 'https://upload.wikimedia.org/wikipedia/commons/short-t.jpg',
      alt: 'A short photo',
      description: 'A short caption',
      credit: 'Jane Doe',
      source: 'wikipedia',
    };
    this.selectedPhoto = long;
    this.photos = [long, short];

    await render(
      <template>
        <div id="test-container">
          <div id="modal-portal"></div>
          <PhotoGallery
            @photos={{this.photos}}
            @selectedPhoto={{this.selectedPhoto}}
          />
        </div>
      </template>
    );

    await click('button.photo-gallery-description');
    assert
      .dom('button.photo-gallery-description.expanded')
      .exists('the long caption is folded out');

    await triggerKeyEvent(document, 'keydown', 'ArrowRight');

    assert
      .dom('button.photo-gallery-description.expanded')
      .doesNotExist('the fold is collapsed for the next photo');
    assert
      .dom('p.photo-gallery-description')
      .hasText('A short caption', 'the next photo shows its own description');
  });
});
