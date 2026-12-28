import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import {
  render,
  click,
  waitUntil,
  settled,
  findAll,
} from '@ember/test-helpers';
import Service from '@ember/service';
import NostrConnect from 'marco/components/nostr-connect';
import { setupNostrMocks } from 'marco/tests/helpers/mock-nostr';

class MockToastService extends Service {
  show() {}
}

const CONNECT_URI = 'nostrconnect://abc123@wss://relay.test';

module('Integration | Component | nostr-connect', function (hooks) {
  setupRenderingTest(hooks);
  setupNostrMocks(hooks);

  hooks.beforeEach(function () {
    this.owner.register('service:toast', MockToastService);

    this.nostrAuth = this.owner.lookup('service:nostrAuth');
    this.nostrAuth.connectStatus = 'waiting';
    this.nostrAuth.connectUri = CONNECT_URI;

    // Clicking the `nostrconnect://` anchor would attempt a real navigation in
    // the test browser. Prevent only the default action; the component's click
    // listener still runs.
    this.preventNav = (event) => {
      if (event.target.closest?.('a[href^="nostrconnect:"]')) {
        event.preventDefault();
      }
    };
    document.addEventListener('click', this.preventNav, true);
  });

  hooks.afterEach(function () {
    document.removeEventListener('click', this.preventNav, true);
  });

  test('offers a signer app option without calling it mobile-only', async function (assert) {
    await render(<template><NostrConnect /></template>);

    assert
      .dom('.nostr-connect-options')
      .includesText('Signer app (Amber, Regent, etc.)');
    assert
      .dom('.nostr-connect-modal')
      .doesNotIncludeText('Mobile Signer', 'not described as mobile-only');
  });

  test('offers opening the signer app on any device while waiting', async function (assert) {
    await render(<template><NostrConnect /></template>);

    assert.dom('a.btn').hasText('Open signer app');
    assert.dom('a.btn').hasAttribute('href', CONNECT_URI);
    assert
      .dom('.signer-connect-secondary')
      .includesText('Copy connection link');
    assert.dom('.signer-connect-secondary').includesText('Show QR code');
    assert.dom('.qr-code-container').doesNotExist('QR code hidden by default');
  });

  test('toggles the QR code on and off', async function (assert) {
    await render(<template><NostrConnect /></template>);

    const [, toggle] = findAll('.signer-connect-secondary .btn');

    await click(toggle);
    assert.dom('.qr-code-container canvas').exists('QR code shown on demand');
    assert.dom(toggle).hasText('Hide QR code');

    await click(toggle);
    assert.dom('.qr-code-container').doesNotExist('QR code hidden again');
    assert.dom(toggle).hasText('Show QR code');
  });

  test('reveals a fallback hint when the signer app does not open', async function (assert) {
    await render(<template><NostrConnect /></template>);

    assert.dom('.signer-connect-hint').doesNotExist('hint hidden initially');

    await click('a.btn');

    await waitUntil(() => document.querySelector('.signer-connect-hint'), {
      timeout: 4000,
      message: 'fallback hint appears after the launch timeout',
    });

    assert.dom('.signer-connect-hint').includesText('Scan the QR code');
  });

  test('stays quiet when the page is hidden (signer app took over)', async function (assert) {
    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      'visibilityState'
    );

    try {
      await render(<template><NostrConnect /></template>);

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });

      await click('a.btn');
      document.dispatchEvent(new Event('visibilitychange'));

      await new Promise((resolve) => setTimeout(resolve, 2300));
      await settled();

      assert
        .dom('.signer-connect-hint')
        .doesNotExist('no hint when the signer app opened');
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      } else {
        delete document.visibilityState;
      }
    }
  });
});
