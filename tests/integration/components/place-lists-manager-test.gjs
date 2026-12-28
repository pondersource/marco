import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import Service from '@ember/service';
import { tracked } from '@glimmer/tracking';
import PlaceListsManager from 'marco/components/place-lists-manager';

module('Integration | Component | place-lists-manager', function (hooks) {
  setupRenderingTest(hooks);

  function listCheckboxes(element) {
    return element.querySelectorAll('.lists-container input[type="checkbox"]');
  }

  function masterCheckbox(element) {
    return element.querySelector('.master-toggle input[type="checkbox"]');
  }

  test('list checkboxes are enabled for an unsaved place', async function (assert) {
    class MockStorage extends Service {
      @tracked lists = [{ id: 'to-go', title: 'Want to go', color: '#2e9e4f' }];
      isPlaceSaved() {
        return false;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await render(
      <template>
        <PlaceListsManager @place={{place}} @isSaved={{false}} />
      </template>
    );

    const [listCheckbox] = listCheckboxes(this.element);
    assert.dom(listCheckbox).isNotDisabled('list checkbox can be used');
    assert.dom(listCheckbox).isNotChecked('not a member yet');
    assert.dom(masterCheckbox(this.element)).isNotChecked();
  });

  test('adding an unsaved place to a list delegates to the storage service', async function (assert) {
    const calls = [];

    class MockStorage extends Service {
      @tracked lists = [{ id: 'to-go', title: 'Want to go', color: '#2e9e4f' }];
      isPlaceSaved() {
        return false;
      }
      async togglePlaceList(place, listId, shouldBeInList) {
        calls.push({ place, listId, shouldBeInList });
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await render(
      <template>
        <PlaceListsManager @place={{place}} @isSaved={{false}} />
      </template>
    );

    await click(listCheckboxes(this.element)[0]);

    assert.strictEqual(calls.length, 1, 'togglePlaceList was called once');
    assert.strictEqual(calls[0].listId, 'to-go');
    assert.true(calls[0].shouldBeInList, 'asks to add the place');
    assert.strictEqual(
      calls[0].place,
      place,
      'passes the original (unsaved) place through'
    );
  });

  test('checking the master toggle saves an unsaved place', async function (assert) {
    let storedPlace = null;

    class MockStorage extends Service {
      @tracked lists = [];
      isPlaceSaved() {
        return false;
      }
      async storePlace(place) {
        storedPlace = place;
        return { ...place, id: 'new-id' };
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await render(
      <template>
        <PlaceListsManager @place={{place}} @isSaved={{false}} />
      </template>
    );

    await click(masterCheckbox(this.element));

    assert.strictEqual(storedPlace, place, 'storePlace was called with place');
  });

  test('reports a partial failure when the place is saved but the list write fails', async function (assert) {
    const toasts = [];

    class MockToast extends Service {
      show(message) {
        toasts.push(message);
      }
    }
    this.owner.register('service:toast', MockToast);

    class MockStorage extends Service {
      @tracked lists = [{ id: 'to-go', title: 'Want to go', color: '#2e9e4f' }];
      isPlaceSaved() {
        return false;
      }
      async togglePlaceList() {
        const error = new Error('list write failed');
        error.placeSaved = true;
        throw error;
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await render(
      <template>
        <PlaceListsManager @place={{place}} @isSaved={{false}} />
      </template>
    );

    await click(listCheckboxes(this.element)[0]);

    assert.strictEqual(toasts.length, 1, 'one toast shown');
    assert.ok(
      toasts[0].includes('Place saved'),
      'message tells the user the place was saved'
    );
    assert.ok(
      toasts[0].includes('Want to go'),
      'message names the list that failed'
    );
  });

  test('disables controls while an operation is pending', async function (assert) {
    let resolveOperation;

    class MockStorage extends Service {
      @tracked lists = [{ id: 'to-go', title: 'Want to go', color: '#2e9e4f' }];
      isPlaceSaved() {
        return false;
      }
      togglePlaceList() {
        return new Promise((resolve) => {
          resolveOperation = resolve;
        });
      }
    }
    this.owner.register('service:storage', MockStorage);

    const place = { title: 'Cafe', lat: 1, lon: 2 };
    await render(
      <template>
        <PlaceListsManager @place={{place}} @isSaved={{false}} />
      </template>
    );

    // Fire the change directly; awaiting click() would wait for the (still
    // pending) operation to settle.
    listCheckboxes(this.element)[0].dispatchEvent(
      new Event('change', { bubbles: true })
    );
    await settled();

    assert.dom(listCheckboxes(this.element)[0]).isDisabled('list is disabled');
    assert.dom(masterCheckbox(this.element)).isDisabled('master is disabled');

    resolveOperation();
    await settled();

    assert.dom(listCheckboxes(this.element)[0]).isNotDisabled('re-enabled');
    assert.dom(masterCheckbox(this.element)).isNotDisabled('master re-enabled');
  });
});
