import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click } from '@ember/test-helpers';
import Service from '@ember/service';
import PendingPhoto from 'marco/components/pending-photo';

module('Integration | Component | pending-photo', function (hooks) {
  setupRenderingTest(hooks);

  function registerService(owner, state = {}) {
    class MockContributionService extends Service {
      hasPendingPhoto = state.hasPendingPhoto ?? true;
      hasLocation = state.hasLocation ?? true;
      isReadingLocation = state.isReadingLocation ?? false;
      locationError = state.locationError ?? false;
      previewUrl = state.previewUrl ?? 'blob:preview';
      cancelCalls = 0;
      cancel() {
        this.cancelCalls++;
      }
    }
    owner.register('service:photo-contribution', MockContributionService);
    return owner.lookup('service:photo-contribution');
  }

  test('shows a "Choose a place" prompt while searching', async function (assert) {
    registerService(this.owner);

    await render(<template><PendingPhoto /></template>);

    assert.dom('.pending-photo-title').hasText('Choose a place');
    assert
      .dom('.pending-photo-hint')
      .includesText('Open a nearby place to add your photo.');
    assert
      .dom('.pending-photo-preview img')
      .hasAttribute('src', 'blob:preview');
    assert.dom('.pending-photo-confirm').doesNotExist();
  });

  test('offers a single primary action on a place page', async function (assert) {
    registerService(this.owner);
    let confirmed = 0;
    this.onConfirm = () => confirmed++;

    await render(
      <template><PendingPhoto @onConfirm={{this.onConfirm}} /></template>
    );

    assert
      .dom('.pending-photo-title')
      .doesNotExist('no heading on the place page');
    assert.dom('.pending-photo-body').doesNotExist('no status text');
    assert
      .dom('.pending-photo-confirm')
      .hasText('Add photo here')
      .hasClass('btn-primary');
    assert.dom('.pending-photo-cancel').hasText('Cancel');

    await click('.pending-photo-confirm');

    assert.strictEqual(confirmed, 1, 'the confirm action is invoked');
  });

  test('shows a reading-location state', async function (assert) {
    registerService(this.owner, {
      isReadingLocation: true,
      hasLocation: false,
    });

    await render(<template><PendingPhoto /></template>);

    assert.dom('.pending-photo-title').includesText('Reading photo location');
  });

  test('explains when the photo has no location', async function (assert) {
    registerService(this.owner, { hasLocation: false, locationError: true });

    await render(<template><PendingPhoto /></template>);

    assert.dom('.pending-photo-title').hasText('No location found');
    assert.dom('.pending-photo-hint').includesText('no GPS coordinates');
  });

  test('cancel clears the pending photo', async function (assert) {
    const contribution = registerService(this.owner);

    await render(<template><PendingPhoto /></template>);
    await click('.pending-photo-cancel');

    assert.strictEqual(contribution.cancelCalls, 1);
  });
});
