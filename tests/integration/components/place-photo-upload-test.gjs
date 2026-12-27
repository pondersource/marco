import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import {
  render,
  click,
  fillIn,
  settled,
  triggerEvent,
} from '@ember/test-helpers';
import Service from '@ember/service';
import PlacePhotoUpload from 'marco/components/place-photo-upload';

module('Integration | Component | place-photo-upload', function (hooks) {
  setupRenderingTest(hooks);

  class MockNostrAuthService extends Service {
    get isConnected() {
      return true;
    }

    get signer() {
      return null;
    }
  }

  function registerPhotoExif(owner, capturedAt, description = null) {
    class MockPhotoExifService extends Service {
      readMetadata() {
        return Promise.resolve({ capturedAt, description });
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

  hooks.beforeEach(function () {
    this.owner.register('service:nostrAuth', MockNostrAuthService);
    registerPhotoExif(this.owner, null);
  });

  async function selectFile(element, file) {
    const input = element.querySelector('#photo-upload-input');
    Object.defineProperty(input, 'files', {
      value: [file],
      configurable: true,
    });
    await triggerEvent(input, 'change');
  }

  test('it shows tag suggestions when they exist after upload selection', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('.photo-tag-suggestions').doesNotExist();

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

    assert.dom('.photo-tag-suggestions').exists();
    assert.dom('.photo-tag-chip').exists();
    assert.dom('.photo-tag-chip').includesText('Front');
  });

  test('it only allows one selected tag at a time', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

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

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

    assert.dom('.photo-tag-suggestions').doesNotExist();
  });

  test('it renders an optional alt text input after upload selection', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('#photo-alt-input').doesNotExist();

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

    assert.dom('#photo-alt-input').exists();
    assert
      .dom('#photo-alt-input')
      .hasAttribute('placeholder', 'Describe this photo');
  });

  test('it renders a collapsed Date taken section after upload selection', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    assert.dom('.photo-captured-at').doesNotExist();

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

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
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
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

  test('it prefills and expands Date taken when EXIF shows an older photo', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, '2020-06-14');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
    await settled();

    assert
      .dom('.photo-captured-at')
      .hasAttribute('open', '', 'section is expanded');
    assert.dom('#photo-captured-at-input').hasValue('2020-06-14');
    assert.dom('.photo-captured-at > summary').includesText('Date taken:');
    assert.false(
      this.element.textContent.includes('Detected from the photo'),
      'no metadata byline is shown'
    );
  });

  test('it does not prefill when the EXIF date is today or later', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, localToday());

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
    await settled();

    assert.dom('.photo-captured-at').doesNotHaveAttribute('open');
    assert.dom('#photo-captured-at-input').hasValue('');
  });

  test('it prefills Description from metadata', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, null, 'A quiet courtyard');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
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
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
    await settled();

    assert.dom('#photo-alt-input').hasValue('');
  });

  test('it does not overwrite Description text typed while metadata is read', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };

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

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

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
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, null, 'A quiet courtyard');

    await render(
      <template><PlacePhotoUpload @place={{this.place}} /></template>
    );

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);
    await settled();
    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');

    await click('.btn-remove-photo');

    assert.dom('#photo-alt-input').doesNotExist();
    await selectFile(
      this.element,
      new File(['test'], 'second.jpg', { type: 'image/jpeg' })
    );
    await settled();
    assert.dom('#photo-alt-input').hasValue('A quiet courtyard');
  });

  test('it starts with the initial file from the photo-first flow', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, '2020-06-14', 'A quiet courtyard');
    this.initialFile = new File(['test'], 'photo.jpg', {
      type: 'image/jpeg',
    });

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
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, null);
    this.initialFile = new File(['test'], 'photo.jpg', {
      type: 'image/jpeg',
    });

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

  test('it notifies the owner when the file is removed', async function (assert) {
    this.place = {
      title: 'Cafe Alpha',
      osmId: '123',
      osmType: 'node',
      osmTags: { amenity: 'cafe' },
    };
    registerPhotoExif(this.owner, null);
    this.initialFile = new File(['test'], 'photo.jpg', {
      type: 'image/jpeg',
    });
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
});
