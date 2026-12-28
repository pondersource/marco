import { module, test } from 'qunit';
import { EventFactory } from 'applesauce-core';
import {
  MARCO_CLIENT_NAME,
  MARCO_HANDLER_POINTER,
  withMarcoClientTag,
} from 'marco/utils/client-tag';

module('Unit | Utility | client-tag', function () {
  test('exposes the Marco name and handler pointer', function (assert) {
    assert.strictEqual(MARCO_CLIENT_NAME, 'Marco');
    assert.deepEqual(MARCO_HANDLER_POINTER, {
      pubkey:
        '1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb',
      identifier: 'marco.earth',
      relays: ['wss://nostr.kosmos.org'],
    });
  });

  test('adds the NIP-89 client tag to an event', async function (assert) {
    const template = await withMarcoClientTag(EventFactory.fromKind(360));

    assert.deepEqual(
      template.tags.find((tag) => tag[0] === 'client'),
      [
        'client',
        'Marco',
        '31990:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:marco.earth',
        'wss://nostr.kosmos.org/',
      ]
    );
  });

  test('does not add the client tag to direct-message kinds', async function (assert) {
    const template = await withMarcoClientTag(EventFactory.fromKind(4));

    assert.notOk(
      template.tags.find((tag) => tag[0] === 'client'),
      'no client tag on a kind 4 event'
    );
  });
});
