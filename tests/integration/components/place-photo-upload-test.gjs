import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click, fillIn, triggerEvent } from '@ember/test-helpers';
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

  hooks.beforeEach(function () {
    this.owner.register('service:nostrAuth', MockNostrAuthService);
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

    assert.dom('.photo-taken-at').doesNotExist();

    const file = new File(['test'], 'photo.jpg', { type: 'image/jpeg' });
    await selectFile(this.element, file);

    assert.dom('.photo-taken-at').exists();
    assert.dom('#photo-taken-at-input').exists();
    assert
      .dom('#photo-taken-at-input')
      .hasAttribute('type', 'date', 'uses a native date input');
    assert.dom('.photo-taken-at > summary').hasText('Date taken (optional)');
    assert.false(
      this.element.querySelector('.photo-taken-at').open,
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

    await fillIn('#photo-taken-at-input', '2024-06-14');

    assert
      .dom('.photo-taken-at > summary')
      .includesText('Date taken:', 'summary is labeled with the capture date');
    assert
      .dom('.photo-taken-at > summary')
      .includesText('2024', 'summary shows the chosen year');
    assert.dom('.photo-taken-at-clear').exists();

    await click('.photo-taken-at-clear');

    assert.dom('.photo-taken-at > summary').hasText('Date taken (optional)');
    assert.dom('#photo-taken-at-input').hasValue('', 'date input is cleared');
  });
});
