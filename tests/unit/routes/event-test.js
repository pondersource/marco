import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';

const EVENT_ID =
  '1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb';

module('Unit | Route | event', function (hooks) {
  setupTest(hooks);

  // Registers stubs for `nostr-data` (returns `event`), `toast` (records the
  // last message) and `router` (records the last replaceWith target).
  function setupStubs(owner, { event = null, onToast } = {}) {
    let loadCalled = false;
    let redirect = null;

    class NostrDataStub extends Service {
      async loadEventByPointer() {
        loadCalled = true;
        return event;
      }
    }

    class ToastStub extends Service {
      show(message) {
        onToast?.(message);
      }
    }

    class RouterStub extends Service {
      replaceWith(name, arg, options) {
        redirect = { name, arg, options };
      }
    }

    owner.register('service:nostr-data', NostrDataStub);
    owner.register('service:toast', ToastStub);
    owner.register('service:router', RouterStub);

    return {
      wasLoaded: () => loadCalled,
      getRedirect: () => redirect,
    };
  }

  test('it exists', function (assert) {
    assert.ok(this.owner.lookup('route:event'));
  });

  test('redirects to the place of a photo event', async function (assert) {
    const stubs = setupStubs(this.owner, {
      event: { id: EVENT_ID, kind: 360, tags: [['i', 'osm:node:123']] },
    });

    const route = this.owner.lookup('route:event');
    const model = await route.model({ event_id: EVENT_ID });
    assert.strictEqual(model.placeId, 'osm:node:123');

    route.redirect(model);
    assert.deepEqual(stubs.getRedirect(), {
      name: 'place',
      arg: 'osm:node:123',
      options: { queryParams: { photo: EVENT_ID } },
    });
  });

  test('toasts and returns to the map when the event has no place', async function (assert) {
    let toastMessage;
    const stubs = setupStubs(this.owner, {
      event: { kind: 1, tags: [] },
      onToast: (message) => (toastMessage = message),
    });

    const route = this.owner.lookup('route:event');
    const model = await route.model({ event_id: EVENT_ID });
    assert.ok(model.error, 'model carries an error');

    route.redirect(model);
    assert.strictEqual(stubs.getRedirect().name, 'index');
    assert.ok(toastMessage, 'a toast was shown');
  });

  test('toasts and returns to the map when the event is not found', async function (assert) {
    let toastMessage;
    const stubs = setupStubs(this.owner, {
      event: null,
      onToast: (message) => (toastMessage = message),
    });

    const route = this.owner.lookup('route:event');
    const model = await route.model({ event_id: EVENT_ID });
    assert.ok(model.error, 'model carries an error');

    route.redirect(model);
    assert.strictEqual(stubs.getRedirect().name, 'index');
    assert.ok(toastMessage, 'a toast was shown');
  });

  test('rejects invalid references without loading an event', async function (assert) {
    const stubs = setupStubs(this.owner, { event: null });

    const route = this.owner.lookup('route:event');
    const model = await route.model({ event_id: 'not-a-pointer' });

    assert.ok(model.error, 'model carries an error');
    assert.notOk(stubs.wasLoaded(), 'loadEventByPointer was not called');
  });
});
