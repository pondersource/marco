import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import {
  render,
  click,
  fillIn,
  settled,
  triggerEvent,
  triggerKeyEvent,
  waitFor,
  waitUntil,
} from '@ember/test-helpers';
import Service from '@ember/service';
import { tracked } from '@glimmer/tracking';
import sinon from 'sinon';
import PlacePhotoUpload from 'marco/components/place-photo-upload';

module('Integration | Component | place-photo-upload', function (hooks) {
  setupRenderingTest(hooks);

  let signerCounter = 0;

  class MockNostrAuthService extends Service {
    isConnected = true;
    pubkey = 'a'.repeat(64);
    signer = {
      getPublicKey: async () => 'a'.repeat(64),
      signEvent: sinon.spy(async (event) => ({
        ...event,
        id: `event-${++signerCounter}`,
        sig: 'sig',
        pubkey: 'a'.repeat(64),
      })),
    };
  }

  class MockImageProcessorService extends Service {
    processPhoto() {
      return Promise.resolve({
        mainBlob: new Blob(['main'], { type: 'image/jpeg' }),
        mainDim: '800x600',
        thumbBlob: new Blob(['thumb'], { type: 'image/jpeg' }),
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      });
    }
  }

  class MockBlossomService extends Service {
    async upload() {
      return {
        url: 'https://blossom.test/photo.jpg',
        fallbackUrls: [],
        hash: 'hash',
        type: 'image/jpeg',
      };
    }

    async delete() {}
  }

  class MockToastService extends Service {
    @tracked messages = [];

    show(message) {
      this.messages = [...this.messages, message];
    }
  }

  function registerPhotoExif(owner, capturedAt, description = null) {
    class MockPhotoExifService extends Service {
      readMetadata() {
        return Promise.resolve({ capturedAt, description });
      }

      readLocation() {
        return Promise.resolve(null);
      }
    }
    owner.register('service:photo-exif', MockPhotoExifService);
  }

  function localToday() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  }

  function photoPlace() {
    return {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
  }

  function file(name, contents = 'pixels') {
    return new File([contents], name, { type: 'image/jpeg' });
  }

  async function selectFiles(element, files) {
    const input = element.querySelector('#photo-upload-input');
    Object.defineProperty(input, 'files', {
      value: files,
      configurable: true,
    });
    await triggerEvent(input, 'change');
  }

  async function selectFile(element, singleFile) {
    await selectFiles(element, [singleFile]);
  }

  async function waitForPublishEnabled(element) {
    await waitUntil(() => {
      const button = element.querySelector('.btn-publish');
      return Boolean(button && !button.disabled);
    });
  }

  function uploadResult(hash, url = `https://blossom.test/${hash}.jpg`) {
    return {
      url,
      fallbackUrls: [],
      hash,
      type: 'image/jpeg',
    };
  }

  hooks.beforeEach(function () {
    signerCounter = 0;
    this.owner.register('service:nostrAuth', MockNostrAuthService);
    this.owner.register('service:imageProcessor', MockImageProcessorService);
    this.owner.register('service:blossom', MockBlossomService);
    this.owner.register('service:toast', MockToastService);
    registerPhotoExif(this.owner, null);

    this.blossom = this.owner.lookup('service:blossom');
    this.imageProcessor = this.owner.lookup('service:imageProcessor');
    this.nostrData = this.owner.lookup('service:nostrData');
    this.nostrAuth = this.owner.lookup('service:nostrAuth');
    this.toast = this.owner.lookup('service:toast');
  });

  hooks.afterEach(function () {
    sinon.restore();
  });

  // --- Per-photo editing (existing behaviour, now backed by entries) --------

  test('it shows tag suggestions when they exist after upload selection', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('.photo-tag-suggestions').doesNotExist();

    await selectFile(this.element, file('photo.jpg'));

    assert.dom('.photo-tag-suggestions').exists();
    assert.dom('.photo-tag-chip').exists();
    assert.dom('.photo-tag-chip').includesText('Front');
  });

  test('it only allows one selected tag at a time', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));

    const chips = this.element.querySelectorAll('.photo-tag-chip');
    assert.ok(chips.length > 1, 'multiple tag chips are rendered');

    await click(chips[0]);
    assert.dom('.photo-tag-chip.is-selected').exists({ count: 1 });
    assert.dom(chips[0]).hasClass('is-selected');

    await click(chips[1]);
    assert.dom('.photo-tag-chip.is-selected').exists({ count: 1 });
    assert.dom(chips[1]).hasClass('is-selected');
    assert.dom(chips[0]).doesNotHaveClass('is-selected');
  });

  test('it hides tag suggestions when no tags are suggested', async function (assert) {
    this.place = {
      title: 'Office Beta',
      osmId: '456',
      osmType: 'node',
      osmTags: { office: 'lawyer' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));

    assert.dom('.photo-tag-suggestions').doesNotExist();
  });

  test('it renders an optional alt text input after upload selection', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('#photo-alt-input').doesNotExist();

    await selectFile(this.element, file('photo.jpg'));

    assert.dom('#photo-alt-input').exists();
    assert
      .dom('#photo-alt-input')
      .hasAttribute('placeholder', 'Describe this photo');
  });

  test('it renders a collapsed Date taken section after upload selection', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('.photo-captured-at').doesNotExist();

    await selectFile(this.element, file('photo.jpg'));

    assert.dom('.photo-captured-at').exists();
    assert.dom('#photo-captured-at-input').exists();
    assert
      .dom('#photo-captured-at-input')
      .hasAttribute('type', 'date', 'uses a native date input');
    assert.dom('.photo-captured-at > summary').hasText('Date taken (optional)');
    assert
      .dom('label[for="photo-captured-at-input"]')
      .hasClass('visually-hidden', 'the field label is screen-reader only');
    assert.dom('.photo-captured-at-clear').doesNotExist();
    assert.false(
      this.element.querySelector('.photo-captured-at').open,
      'collapsed by default'
    );
  });

  test('it reflects the chosen date in the summary and clears it', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await click('.photo-captured-at > summary');

    await fillIn('#photo-captured-at-input', '2024-06-14');

    assert
      .dom('.photo-captured-at > summary')
      .includesText('Date taken:', 'summary is labeled with the capture date');
    assert
      .dom('.photo-captured-at > summary')
      .includesText('2024', 'summary shows the chosen year');
    assert
      .dom('.photo-captured-at-hint .photo-captured-at-clear')
      .exists('Clear is inline after the visibility hint');

    await click('.photo-captured-at-clear');

    assert.dom('.photo-captured-at > summary').hasText('Date taken (optional)');
    assert
      .dom('#photo-captured-at-input')
      .hasValue('', 'date input is cleared');
    assert.dom('.photo-captured-at-clear').doesNotExist();
  });

  test('it prefills Date taken from EXIF but keeps the section collapsed', async function (assert) {
    this.place = photoPlace();
    registerPhotoExif(this.owner, '2020-06-14');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await settled();

    assert.false(
      this.element.querySelector('.photo-captured-at').open,
      'section stays collapsed'
    );
    assert.dom('#photo-captured-at-input').hasValue('2020-06-14');
    assert.dom('.photo-captured-at > summary').includesText('Date taken:');
    assert.false(
      this.element.textContent.includes('Detected from the photo'),
      'no metadata byline is shown'
    );
  });

  test('it does not prefill when the EXIF date is today or later', async function (assert) {
    this.place = photoPlace();
    registerPhotoExif(this.owner, localToday());

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await settled();

    assert.dom('.photo-captured-at').doesNotHaveAttribute('open');
    assert.dom('#photo-captured-at-input').hasValue('');
  });

  test('it prefills Description from metadata', async function (assert) {
    this.place = photoPlace();
    registerPhotoExif(this.owner, null, 'A quiet courtyard');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await settled();

    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');
    assert.false(
      this.element.textContent.includes('Detected from the photo'),
      'no metadata byline is shown'
    );

    await fillIn('#photo-alt-input', 'A changed description');

    assert.dom('#photo-alt-input').hasValue('A changed description');
  });

  test('it does not prefill Description when metadata has no text', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await settled();

    assert.dom('#photo-alt-input').hasValue('');
  });

  test('it does not overwrite Description text typed while metadata is read', async function (assert) {
    this.place = photoPlace();

    let resolveMetadata;
    const pendingMetadata = new Promise((resolve) => {
      resolveMetadata = resolve;
    });
    class DeferredPhotoExifService extends Service {
      readMetadata() {
        return pendingMetadata;
      }
    }
    this.owner.register('service:photo-exif', DeferredPhotoExifService);

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));

    const input = this.element.querySelector('#photo-alt-input');
    input.value = 'Typed for this photo';
    await triggerEvent(input, 'input');

    resolveMetadata({
      capturedAt: null,
      description: 'Metadata caption',
    });
    await settled();

    assert
      .dom('#photo-alt-input')
      .hasValue(
        'Typed for this photo',
        'the pre-existing user value is preserved'
      );
  });

  test('it clears a prefilled Description when the file is removed', async function (assert) {
    this.place = photoPlace();
    registerPhotoExif(this.owner, null, 'A quiet courtyard');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await settled();
    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');

    await click('.btn-remove-photo');

    assert.dom('#photo-alt-input').doesNotExist();
    await selectFile(this.element, file('second.jpg'));
    await settled();
    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');
  });

  test('it starts with the initial file from the photo-first flow', async function (assert) {
    this.place = photoPlace();
    registerPhotoExif(this.owner, '2020-06-14', 'A quiet courtyard');
    this.initialFile = file('photo.jpg');

    await render(
      <template>
        <PlacePhotoUpload
          @place={{this.place}}
          @initialFile={{this.initialFile}}
        />
      </template>
    );

    assert.dom('.dropzone').doesNotExist('the dropzone is skipped');
    assert.dom('.photo-upload-item').exists('the upload starts automatically');
    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');
    assert.dom('#photo-captured-at-input').hasValue('2020-06-14');
  });

  test('it does not start an upload twice with the same initial file', async function (assert) {
    this.place = photoPlace();
    this.initialFile = file('photo.jpg');

    await render(
      <template>
        <PlacePhotoUpload
          @place={{this.place}}
          @initialFile={{this.initialFile}}
        />
      </template>
    );

    assert.dom('.photo-upload-item').exists({ count: 1 });
  });

  test('it notifies the owner when the initial file is removed', async function (assert) {
    this.place = photoPlace();
    this.initialFile = file('photo.jpg');
    this.removed = 0;
    this.onFileRemoved = () => {
      this.removed++;
    };

    await render(
      <template>
        <PlacePhotoUpload
          @place={{this.place}}
          @initialFile={{this.initialFile}}
          @onFileRemoved={{this.onFileRemoved}}
        />
      </template>
    );

    await click('.btn-remove-photo');

    assert.strictEqual(this.removed, 1, 'the removal is reported');
    assert.dom('#photo-alt-input').doesNotExist();
  });

  // --- Multi-photo filmstrip -------------------------------------------------

  test('it supports the simple single-photo UI with an Add more photos action', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));

    assert.dom('.photo-filmstrip').doesNotExist();
    assert
      .dom('.photo-upload-position')
      .doesNotExist('no position label for a single photo');
    assert.dom('.photo-upload-add-more').hasText('Add more photos');
    assert.dom('.btn-publish').hasText('Publish Photo');
  });

  test('it appends multiple photos and shows the filmstrip with position and labels', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);

    assert.dom('.photo-filmstrip').exists();
    assert
      .dom('.filmstrip-thumb:not(.filmstrip-add)')
      .exists({ count: 2 }, 'one thumbnail per photo');
    assert.dom('.photo-upload-position').hasText('Photo 1 of 2');
    assert
      .dom('.filmstrip-thumb.is-selected')
      .exists({ count: 1 }, 'the selected photo is marked');
    const firstThumb = this.element.querySelector('.filmstrip-thumb');
    assert.true(
      firstThumb.getAttribute('aria-label').startsWith('Photo 1 of 2'),
      'the thumbnail is labelled with its position'
    );
    assert.dom('.filmstrip-add').hasAttribute('aria-label', 'Add more photos');
  });

  test('it appends photos from a drop', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file('dropped.jpg'));
    const dropEvent = new DragEvent('drop', {
      dataTransfer,
      bubbles: true,
      cancelable: true,
    });
    this.element.querySelector('.dropzone').dispatchEvent(dropEvent);
    await settled();

    await selectFile(this.element, file('picked.jpg'));

    assert.dom('.filmstrip-thumb:not(.filmstrip-add)').exists({ count: 2 });
  });

  test('it moves the selection with the arrow keys and follows focus', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitForPublishEnabled(this.element);

    await triggerKeyEvent('.filmstrip-thumb', 'keydown', 'ArrowRight');

    assert.dom('.photo-upload-position').hasText('Photo 2 of 2');
    assert.strictEqual(
      this.element.querySelector('.filmstrip-thumb.is-selected'),
      document.activeElement,
      'focus follows the selection'
    );
  });

  // --- Publishing ------------------------------------------------------------

  test('publishing advances through the pending photos, then closes once with a single toast', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.closedWith = null;
    this.onClose = (eventId) => {
      this.closeCalls++;
      this.closedWith = eventId;
    };

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitForPublishEnabled(this.element);
    assert.dom('.btn-publish').hasText('Publish & Continue');

    await click('.btn-publish');

    await waitUntil(() =>
      this.element
        .querySelector('.photo-upload-position')
        ?.textContent.includes('2 of 2')
    );
    assert.strictEqual(this.closeCalls, 0, 'stays open while photos remain');
    assert
      .dom('.filmstrip-thumb.is-published')
      .exists({ count: 1 }, 'the published photo is marked in the filmstrip');
    assert.dom('.btn-publish').hasText('Publish Photo');

    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(this.toast.messages.length, 1, 'a single final toast');
    assert.true(this.toast.messages[0].includes('2 photos published'));
    assert.strictEqual(
      typeof this.closedWith,
      'string',
      'closing carries the final event id'
    );
  });

  test('Skip for now only appears on an errored photo and only navigates', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.onClose = () => {
      this.closeCalls++;
    };

    // The second photo fails its main upload; the first and third succeed.
    const upload = sinon.stub(this.blossom, 'upload');
    upload.onCall(0).resolves(uploadResult('main-a'));
    upload.onCall(1).resolves(uploadResult('thumb-a'));
    upload.onCall(2).rejects(new Error('Upload failed (500): broke'));
    upload.onCall(3).resolves(uploadResult('main-c'));
    upload.onCall(4).resolves(uploadResult('thumb-c'));
    upload.resolves(uploadResult('retry-ok'));

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFiles(this.element, [
      file('a.jpg'),
      file('b.jpg'),
      file('c.jpg'),
    ]);
    await waitFor('.filmstrip-error');

    // The selected photo is healthy, so there is nothing to skip away from.
    assert.dom('.photo-upload-position').hasText('Photo 1 of 3');
    assert
      .dom('.photo-upload-skip')
      .doesNotExist('no skip link on a photo without an error');

    // Selecting the failed photo offers skip; it only navigates, leaving the
    // failed photo and its upload untouched.
    await click('.filmstrip-thumb:nth-child(2)');
    await waitFor('.photo-upload-error');
    assert.dom('.photo-upload-skip').exists();

    await click('.photo-upload-skip');
    assert.dom('.photo-upload-position').hasText('Photo 1 of 3');
    assert
      .dom('.photo-upload-error')
      .doesNotExist('no error shown for photo 1');

    // Publishing the healthy photos returns to the failed one last.
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');
    await waitUntil(() =>
      this.element
        .querySelector('.photo-upload-position')
        ?.textContent.includes('3 of 3')
    );

    await waitForPublishEnabled(this.element);
    await click('.btn-publish');
    await waitUntil(() =>
      this.element
        .querySelector('.photo-upload-position')
        ?.textContent.includes('2 of 3')
    );

    // Now only the failed photo is pending: it is still fully retryable and
    // there is nowhere left to skip to.
    assert.dom('.photo-upload-error').exists();
    assert
      .dom('.photo-upload-skip')
      .doesNotExist('skip is hidden with no other pending photo');

    await click('.photo-upload-error-actions .btn');
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');
    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(this.closeCalls, 1);
  });

  test('a date validation error sticks to the photo it belongs to', async function (assert) {
    this.place = photoPlace();

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitForPublishEnabled(this.element);
    await click('.photo-captured-at > summary');
    await fillIn('#photo-captured-at-input', '1800-01-01');

    await click('.btn-publish');
    assert.dom('.photo-upload-validation-error').includesText('1900 or later');

    const thumbs = this.element.querySelectorAll(
      '.filmstrip-thumb:not(.filmstrip-add)'
    );
    await click(thumbs[1]);
    assert
      .dom('.photo-upload-validation-error')
      .doesNotExist('the error does not follow to another photo');

    await click(thumbs[0]);
    assert
      .dom('.photo-upload-validation-error')
      .includesText('1900 or later', 'the error is still on its own photo');
  });

  // --- Failure paths ---------------------------------------------------------

  test('a failed photo is flagged in the filmstrip and reachable by its thumbnail', async function (assert) {
    this.place = photoPlace();
    const upload = sinon.stub(this.blossom, 'upload');
    upload.onCall(0).resolves(uploadResult('main-a'));
    upload.onCall(1).resolves(uploadResult('thumb-a'));
    upload.onCall(2).rejects(new Error('Upload failed (500): broke'));

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitFor('.filmstrip-error');

    assert
      .dom('.filmstrip-error')
      .exists({ count: 1 }, 'the failed photo carries the warning badge');

    await click('.filmstrip-thumb:nth-child(2)');

    assert.dom('.photo-upload-position').hasText('Photo 2 of 2');
    assert.dom('.photo-upload-error').exists();
  });

  test('a rejected publish stays on the photo and retries with the same signed event', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.onClose = () => {
      this.closeCalls++;
    };
    const publishStub = sinon
      .stub(this.nostrData, 'publishEvent')
      .resolves([
        { ok: false, message: 'blocked: spam', from: 'wss://relay.test' },
      ]);

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitFor('.photo-upload-error');
    assert
      .dom('.photo-upload-error-title')
      .includesText('The relay rejected this photo');
    assert.dom('.photo-upload-error-details pre').includesText('blocked: spam');
    assert.strictEqual(this.closeCalls, 0, 'the dialog stays open');
    assert.strictEqual(
      this.nostrAuth.signer.signEvent.callCount,
      1,
      'the event was signed once'
    );

    publishStub.resolves([{ ok: true, from: 'wss://relay.test' }]);
    await click('.photo-upload-error-actions .btn-primary');

    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(
      this.nostrAuth.signer.signEvent.callCount,
      1,
      'the unchanged signed event was reused'
    );
  });

  test('an unconfirmed publish reuses the signed event on retry', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.onClose = () => {
      this.closeCalls++;
    };
    const publishStub = sinon
      .stub(this.nostrData, 'publishEvent')
      .rejects(new Error('network down'));

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitFor('.photo-upload-error');
    assert
      .dom('.photo-upload-error-title')
      .includesText("Publishing couldn't be confirmed");

    publishStub.resolves([{ ok: true, from: 'wss://relay.test' }]);
    await click('.photo-upload-error-actions .btn-primary');

    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(
      this.nostrAuth.signer.signEvent.callCount,
      1,
      'the signed event was reused, so no duplicate can be produced'
    );
  });

  test('a cancelled signature during publishing offers Retry Publishing and recovers', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.onClose = () => {
      this.closeCalls++;
    };
    this.nostrAuth.signer.signEvent = sinon
      .stub()
      .rejects(new Error('User rejected'));

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitFor('.photo-upload-error');
    assert
      .dom('.photo-upload-error-title')
      .includesText('Signing was cancelled');
    // A publish failure always offers Retry Publishing, never Retry Upload.
    assert
      .dom('.photo-upload-error-actions .btn-primary')
      .hasText('Retry Publishing');

    this.nostrAuth.signer.signEvent.callsFake(async (event) => ({
      ...event,
      id: 'retry-event',
      sig: 'sig',
      pubkey: 'a'.repeat(64),
    }));
    await click('.photo-upload-error-actions .btn-primary');

    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(this.closeCalls, 1, 'the retry recovered');
  });

  test('removing the last pending photo after a publish finishes the dialog', async function (assert) {
    this.place = photoPlace();
    this.closeCalls = 0;
    this.onClose = () => {
      this.closeCalls++;
    };

    const upload = sinon.stub(this.blossom, 'upload');
    upload.onCall(0).resolves(uploadResult('main-a'));
    upload.onCall(1).resolves(uploadResult('thumb-a'));
    upload.onCall(2).resolves(uploadResult('main-b'));
    upload.onCall(3).resolves(uploadResult('thumb-b'));

    await render(
      <template>
        <PlacePhotoUpload @place={{this.place}} @onClose={{this.onClose}} />
      </template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitUntil(() =>
      this.element
        .querySelector('.photo-upload-position')
        ?.textContent.includes('2 of 2')
    );

    const deleteStub = sinon.stub(this.blossom, 'delete').resolves();
    await click('.btn-remove-photo');

    await waitUntil(() => this.closeCalls === 1);
    assert.strictEqual(this.closeCalls, 1, 'the dialog finishes');
    assert.true(
      this.toast.messages[0].includes('Photo published successfully'),
      'the published photo is still reported'
    );
    assert.true(
      deleteStub.calledWith('main-b'),
      'the removed upload is deleted'
    );
    assert.true(deleteStub.calledWith('thumb-b'));
    assert.false(
      deleteStub.calledWith('main-a'),
      'the published hash is never deleted'
    );
  });

  test('a thumbnail-only failure retries just the missing thumbnail', async function (assert) {
    this.place = photoPlace();
    const upload = sinon.stub(this.blossom, 'upload');
    upload.onCall(0).resolves(uploadResult('main'));
    upload.onCall(1).rejects(new Error('Upload failed (500): broke'));
    upload.onCall(2).resolves(uploadResult('thumb'));

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitFor('.photo-upload-error');

    assert
      .dom('.photo-upload-error-title')
      .includesText('Thumbnail upload failed');
    assert
      .dom('.photo-upload-error-actions .btn')
      .hasText('Retry Thumbnail Upload');

    await click('.photo-upload-error-actions .btn');
    await waitForPublishEnabled(this.element);

    assert.strictEqual(
      upload.callCount,
      3,
      'only the missing thumbnail was uploaded again'
    );
  });

  test('a processing failure offers a plain upload retry', async function (assert) {
    this.place = photoPlace();
    sinon
      .stub(this.imageProcessor, 'processPhoto')
      .rejects(new Error('Worker crashed'));

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitFor('.photo-upload-error');

    assert
      .dom('.photo-upload-error-title')
      .includesText('Could not process this photo');
    assert.dom('.photo-upload-error-actions .btn').hasText('Retry Upload');
  });

  test('publishing out of order keeps descriptions, dates and tags with their images', async function (assert) {
    this.place = photoPlace();
    const upload = sinon.stub(this.blossom, 'upload');
    ['first', 'small-first', 'second', 'small-second'].forEach((hash, i) => {
      upload.onCall(i).resolves(uploadResult(hash));
    });
    const publish = sinon
      .stub(this.nostrData, 'publishEvent')
      .resolves([{ ok: true }]);
    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );
    await selectFiles(this.element, [file('a.jpg'), file('b.jpg')]);
    await waitForPublishEnabled(this.element);
    await fillIn('#photo-alt-input', 'Exterior');
    await click('.photo-tag-chip');
    await click('.photo-captured-at summary');
    await fillIn('#photo-captured-at-input', '2020-05-01');
    await click('.filmstrip-thumb:nth-child(2)');
    await fillIn('#photo-alt-input', 'Interior');
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');
    await waitFor('.filmstrip-thumb.is-published');
    assert.dom('#photo-alt-input').hasValue('Exterior');
    await click('.btn-publish');
    await waitUntil(() => publish.calledTwice);
    const [second, first] = publish.args.map(([event]) => event.tags);
    assert.true(second.find(([t]) => t === 'imeta').includes('alt Interior'));
    assert.true(second.some(([t, v]) => t === 'x' && v === 'second'));
    assert.false(second.some(([t]) => t === 't' || t === 'captured_at'));
    assert.true(first.find(([t]) => t === 'imeta').includes('alt Exterior'));
    assert.true(first.some(([t, v]) => t === 'x' && v === 'first'));
    assert.true(first.some(([t]) => t === 't'));
    assert.true(first.some(([t]) => t === 'captured_at'));
  });

  // --- Discard / cleanup -----------------------------------------------------

  test('discarding the dialog never deletes a hash shared with a published photo', async function (assert) {
    this.place = photoPlace();
    this.guard = null;
    this.registerGuard = (fn) => {
      this.guard = fn;
    };

    const upload = sinon.stub(this.blossom, 'upload');
    upload
      .onCall(0)
      .resolves(uploadResult('shared-hash', 'https://b.test/a.jpg'));
    upload.onCall(1).resolves(uploadResult('thumb-a'));
    upload
      .onCall(2)
      .resolves(uploadResult('shared-hash', 'https://b.test/a2.jpg'));
    upload.onCall(3).resolves(uploadResult('thumb-b'));

    await render(
      <template>
        <PlacePhotoUpload
          @place={{this.place}}
          @registerCloseGuard={{this.registerGuard}}
        />
      </template>
    );

    await selectFiles(this.element, [file('a.jpg'), file('a-copy.jpg')]);
    await waitForPublishEnabled(this.element);
    await click('.btn-publish');

    await waitUntil(() =>
      this.element
        .querySelector('.photo-upload-position')
        ?.textContent.includes('2 of 2')
    );

    const deleteStub = sinon.stub(this.blossom, 'delete').resolves();

    const allowed = this.guard();
    await waitFor('.photo-upload-discard');
    assert.dom('.photo-upload-discard').includesText('1 unpublished photo');
    assert.strictEqual(
      document.activeElement,
      this.element.querySelector('.photo-upload-discard'),
      'the discard prompt is focused'
    );
    assert
      .dom('.btn-remove-photo')
      .isDisabled('removing is blocked while the prompt is open');
    assert.dom('.filmstrip-add').isDisabled();
    await click('.photo-upload-discard-actions .btn-danger');

    assert.true(await allowed, 'closing is allowed after confirming');
    assert.strictEqual(
      deleteStub.callCount,
      1,
      'only the unique media is deleted'
    );
    assert.strictEqual(deleteStub.firstCall.args[0], 'thumb-b');
    assert.false(deleteStub.calledWith('shared-hash'));
    assert.false(deleteStub.calledWith('thumb-a'));
  });

  test('cancelling the discard confirmation keeps the uploads', async function (assert) {
    this.place = photoPlace();
    this.guard = null;
    this.registerGuard = (fn) => {
      this.guard = fn;
    };

    await render(
      <template>
        <PlacePhotoUpload
          @place={{this.place}}
          @registerCloseGuard={{this.registerGuard}}
        />
      </template>
    );

    await selectFile(this.element, file('photo.jpg'));
    await waitForPublishEnabled(this.element);

    const deleteStub = sinon.stub(this.blossom, 'delete').resolves();

    const allowed = this.guard();
    await waitFor('.photo-upload-discard');
    await click('.photo-upload-discard-actions .btn-outline');

    assert.false(await allowed, 'closing is refused');
    assert.true(deleteStub.notCalled, 'nothing was cleaned up');
  });
});
