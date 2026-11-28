import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import sinon from 'sinon';
import NostrAuthService, {
  REMOTE_SIGNER_LOGOUT_TIMEOUT,
} from 'marco/services/nostr-auth';

const STORAGE_KEY_CONNECT_REMOTE_PUBKEY = 'marco:nostr_connect_remote_pubkey';

module('Unit | Service | nostr-auth', function (hooks) {
  setupTest(hooks);

  hooks.beforeEach(function () {
    localStorage.clear();

    this.owner.register('service:nostrAuth', NostrAuthService);
    this.service = this.owner.lookup('service:nostrAuth');
  });

  hooks.afterEach(function () {
    sinon.restore();
    localStorage.clear();
  });

  test('disconnect sends a NIP-46 logout for a remote signer', async function (assert) {
    const logout = sinon.spy(async () => {});
    const close = sinon.spy(async () => {});

    this.service.signerType = 'connect';
    this.service.pubkey = 'a'.repeat(64);
    localStorage.setItem(STORAGE_KEY_CONNECT_REMOTE_PUBKEY, 'b'.repeat(64));
    this.service._signerInstance = { logout, close };

    await this.service.disconnect();

    assert.true(logout.calledOnce, 'sends the logout request');
    assert.deepEqual(
      logout.firstCall.args[0],
      { timeout: REMOTE_SIGNER_LOGOUT_TIMEOUT },
      'waits for the acknowledgement with the configured timeout'
    );
    assert.false(close.called, 'does not close separately (logout does it)');
    assert.strictEqual(this.service.pubkey, null, 'clears the pubkey');
    assert.strictEqual(this.service.signerType, null, 'clears the signer type');
    assert.strictEqual(
      localStorage.getItem(STORAGE_KEY_CONNECT_REMOTE_PUBKEY),
      null,
      'clears the persisted connection state'
    );
  });

  test('disconnect closes the connection for an extension signer', async function (assert) {
    const close = sinon.spy(async () => {});

    this.service.signerType = 'extension';
    this.service.pubkey = 'a'.repeat(64);
    this.service._signerInstance = { close };

    await this.service.disconnect();

    assert.true(close.calledOnce, 'closes the extension connection');
    assert.strictEqual(this.service.pubkey, null, 'clears the pubkey');
  });

  test('disconnect still resolves when the remote signer logout fails', async function (assert) {
    const logout = sinon.spy(async () => {
      throw new Error('signer offline');
    });

    this.service.signerType = 'connect';
    this.service.pubkey = 'a'.repeat(64);
    this.service._signerInstance = { logout };

    await this.service.disconnect();

    assert.true(logout.calledOnce, 'attempts the logout');
    assert.strictEqual(
      this.service.pubkey,
      null,
      'local state is cleared even if the signer is unreachable'
    );
  });
});
