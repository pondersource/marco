import { module, test } from 'qunit';
import { setupTest } from 'marco/tests/helpers';
import Service from '@ember/service';
import { BehaviorSubject } from 'rxjs';

import {
  default as NostrRelayAuthService,
  isSignerRefusal,
  AUTH_OVERALL_TIMEOUT_MS,
} from 'marco/services/nostr-relay-auth';

const STORAGE_KEY = 'marco:nostr_relay_auth';
const USER_A = 'a'.repeat(64);
const USER_B = 'b'.repeat(64);
const RELAY = 'wss://relay.example.com';

class FakeRelay {
  constructor(url, behavior = {}) {
    this.url = url;
    this.behavior = behavior;
    this.challenge = behavior.challenge ?? null;
    this.challenge$ = new BehaviorSubject(this.challenge);
    this.authenticateCalls = [];
  }

  isAuthenticated() {
    return !!this.behavior.authenticated;
  }

  authenticate(signer, opts = {}) {
    this.authenticateCalls.push({ signer, opts });
    if (this.behavior.authenticate) {
      return this.behavior.authenticate(signer, opts);
    }
    return Promise.resolve({ ok: true, from: this.url });
  }
}

class MockNostrRelayService extends Service {
  relays$ = new BehaviorSubject(new Map());
  pool = {
    relays$: this.relays$,
    relays: new Map(),
    relay: (url) => {
      const relay = new FakeRelay(url, this.nextRelayBehavior || {});
      this.pool.relays.set(url, relay);
      return relay;
    },
  };
}

class MockNostrAuthService extends Service {
  pubkey = USER_A;
  signer = {
    signEvent: async (template) => ({
      ...template,
      pubkey: this.pubkey,
      id: 'signed',
      sig: 'sig',
    }),
  };
}

function makeContext(relay) {
  return { relay, url: relay.url, reason: 'auth-required: test' };
}

module('Unit | Service | nostr-relay-auth', function (hooks) {
  setupTest(hooks);

  hooks.beforeEach(function () {
    localStorage.removeItem(STORAGE_KEY);
    // `setupTest` registers a mock relay-auth service; exercise the real one.
    this.owner.register('service:nostrRelayAuth', NostrRelayAuthService);
    this.owner.register('service:nostrRelay', MockNostrRelayService);
    this.owner.register('service:nostrAuth', MockNostrAuthService);
    this.nostrAuth = this.owner.lookup('service:nostrAuth');
    this.nostrRelay = this.owner.lookup('service:nostrRelay');
    // Looked up lazily so a test can seed localStorage before the service
    // hydrates it in its constructor.
    Object.defineProperty(this, 'service', {
      get: () => this.owner.lookup('service:nostrRelayAuth'),
      configurable: true,
    });
  });

  hooks.afterEach(function () {
    localStorage.removeItem(STORAGE_KEY);
  });

  test('isSignerRefusal distinguishes a decline from a transient failure', function (assert) {
    assert.true(isSignerRefusal(new Error('User rejected the request')));
    assert.true(isSignerRefusal(new Error('Request denied')));
    assert.true(isSignerRefusal(new Error('user cancelled')));
    assert.false(isSignerRefusal(new Error('Signer connection timed out')));
    assert.false(isSignerRefusal(new Error('Request aborted')));
    assert.false(isSignerRefusal(new Error('no signer available')));
    assert.false(isSignerRefusal(null));
  });

  test('tracks required, denied and authorized states per account', function (assert) {
    this.service.markRequired(USER_A, RELAY);
    assert.strictEqual(
      this.service.stateFor(USER_A, RELAY).status,
      'required',
      'required recorded'
    );

    this.service.markDenied(USER_A, RELAY);
    assert.true(this.service.isWriteDenied(USER_A, RELAY), 'denied recorded');
    assert.deepEqual(
      this.service.writableRelaysFor(USER_A, [RELAY, 'wss://other.example']),
      ['wss://other.example'],
      'denied relay is filtered out of the writable set'
    );

    this.service.markAuthorized(USER_A, RELAY);
    const state = this.service.stateFor(USER_A, RELAY);
    assert.notOk(state.status, 'status cleared after authorization');
    assert.ok(state.lastAuthorizedAt, 'lastAuthorizedAt recorded');
    assert.false(this.service.isWriteDenied(USER_A, RELAY));
    assert.deepEqual(
      this.service.writableRelaysFor(USER_A, [RELAY]),
      [RELAY],
      'relay is writable again'
    );
  });

  test('denials are scoped to the account', function (assert) {
    this.service.markDenied(USER_A, RELAY);
    assert.true(this.service.isWriteDenied(USER_A, RELAY));
    assert.false(
      this.service.isWriteDenied(USER_B, RELAY),
      'another account is unaffected'
    );
  });

  test('never overwrites a denial with a required mark', function (assert) {
    this.service.markDenied(USER_A, RELAY);
    this.service.markRequired(USER_A, RELAY);
    assert.true(this.service.isWriteDenied(USER_A, RELAY));
  });

  test('clearDecision keeps observation timestamps but drops the denial', function (assert) {
    this.service.markChallenge(USER_A, RELAY);
    this.service.markDenied(USER_A, RELAY);

    this.service.clearDecision(USER_A, RELAY);

    const state = this.service.stateFor(USER_A, RELAY);
    assert.notOk(state.status, 'denial cleared');
    assert.ok(state.lastChallengeAt, 'challenge observation kept');
    assert.false(this.service.isWriteDenied(USER_A, RELAY));
  });

  test('forget removes all state', function (assert) {
    this.service.markDenied(USER_A, RELAY);
    this.service.forget(USER_A, RELAY);
    assert.strictEqual(this.service.stateFor(USER_A, RELAY), null);
  });

  test('persists state to localStorage and rehydrates it', function (assert) {
    this.service.markDenied(USER_A, RELAY);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    assert.strictEqual(stored[`${USER_A}:${RELAY}`].status, 'denied');
  });

  test('rehydrates a persisted denial', function (assert) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [`${USER_B}:${RELAY}`]: { status: 'denied' } })
    );
    const service = this.owner.lookup('service:nostrRelayAuth');
    assert.true(service.isWriteDenied(USER_B, RELAY));
  });

  test('displayStateFor reports the derived state', function (assert) {
    assert.strictEqual(this.service.displayStateFor(USER_A, RELAY), 'unknown');
    this.service.markChallenge(USER_A, RELAY);
    assert.strictEqual(
      this.service.displayStateFor(USER_A, RELAY),
      'challenged'
    );
    this.service.markRequired(USER_A, RELAY);
    assert.strictEqual(this.service.displayStateFor(USER_A, RELAY), 'required');
    this.service.markDenied(USER_A, RELAY);
    assert.strictEqual(this.service.displayStateFor(USER_A, RELAY), 'denied');
    this.service.markAuthorized(USER_A, RELAY);
    assert.strictEqual(
      this.service.displayStateFor(USER_A, RELAY),
      'authorized'
    );
  });

  test('onAuthRequired authenticates via the signer on success', async function (assert) {
    const relay = new FakeRelay(RELAY);
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await handler(makeContext(relay));

    assert.strictEqual(relay.authenticateCalls.length, 1);
    assert.ok(
      this.service.stateFor(USER_A, RELAY).lastAuthorizedAt,
      'authorization recorded'
    );
  });

  test('onAuthRequired fails fast for a denied relay without authenticating', async function (assert) {
    this.service.markDenied(USER_A, RELAY);
    const relay = new FakeRelay(RELAY);
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await assert.rejects(handler(makeContext(relay)));
    assert.strictEqual(
      relay.authenticateCalls.length,
      0,
      'the signer is never asked again'
    );
  });

  test('onAuthRequired records a denial when the signer refuses', async function (assert) {
    this.nostrAuth.signer = {
      signEvent: async () => {
        throw new Error('User rejected');
      },
    };
    const relay = new FakeRelay(RELAY, {
      authenticate: (signer) => signer.signEvent({ kind: 22242 }),
    });
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await assert.rejects(handler(makeContext(relay)));
    assert.true(
      this.service.isWriteDenied(USER_A, RELAY),
      'a signer refusal becomes a persisted denial'
    );
  });

  test('onAuthRequired stays retryable when the relay rejects the AUTH', async function (assert) {
    const relay = new FakeRelay(RELAY, {
      authenticate: () =>
        Promise.resolve({ ok: false, from: RELAY, message: 'restricted:' }),
    });
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await assert.rejects(handler(makeContext(relay)));
    assert.false(
      this.service.isWriteDenied(USER_A, RELAY),
      'a relay rejection is not treated as a user denial'
    );
    assert.strictEqual(this.service.stateFor(USER_A, RELAY).status, 'required');
  });

  test('onAuthRequired stays retryable on a transient signer failure', async function (assert) {
    this.nostrAuth.signer = {
      signEvent: async () => {
        throw new Error('Signer connection timed out');
      },
    };
    const relay = new FakeRelay(RELAY, {
      authenticate: (signer) => signer.signEvent({ kind: 22242 }),
    });
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await assert.rejects(handler(makeContext(relay)));
    assert.false(this.service.isWriteDenied(USER_A, RELAY));
  });

  test('rejects an AUTH event signed by a different account', async function (assert) {
    this.nostrAuth.signer = {
      signEvent: async (template) => ({
        ...template,
        pubkey: USER_B,
        id: 'x',
        sig: 'y',
      }),
    };
    const relay = new FakeRelay(RELAY, {
      authenticate: (signer) => signer.signEvent({ kind: 22242 }),
    });
    const handler = this.service.authOptionsFor(USER_A).onAuthRequired;

    await assert.rejects(handler(makeContext(relay)));
    assert.false(
      this.service.isWriteDenied(USER_A, RELAY),
      'a mismatched account is not a user denial'
    );
  });

  test('authOptionsFor passes the account and timeouts to applesauce', function (assert) {
    const options = this.service.authOptionsFor(USER_A);
    assert.strictEqual(options.waitForAuth, USER_A);
    assert.strictEqual(options.authTimeout, 70_000);
    assert.strictEqual(options.authRetries, 1);
    assert.strictEqual(typeof options.onAuthRequired, 'function');
    assert.deepEqual(this.service.authOptionsFor(null), {});
  });

  test('authorize reports no-challenge when the relay never asks', async function (assert) {
    this.nostrRelay.nextRelayBehavior = {
      authenticate: () => new Promise(() => {}),
    };

    const result = await this.service.authorize(RELAY, { challengeWaitMs: 20 });

    assert.false(result.ok);
    assert.strictEqual(result.reason, 'no-challenge');
  });

  test('authorize authenticates when the relay sends a challenge', async function (assert) {
    this.nostrRelay.nextRelayBehavior = { challenge: 'challenge-1' };

    const result = await this.service.authorize(RELAY, { challengeWaitMs: 20 });

    assert.true(result.ok);
    assert.ok(this.service.stateFor(USER_A, RELAY).lastAuthorizedAt);
  });

  test('authorize reports a decline when the signer refuses', async function (assert) {
    this.nostrAuth.signer = {
      signEvent: async () => {
        throw new Error('User rejected');
      },
    };
    this.nostrRelay.nextRelayBehavior = {
      challenge: 'challenge-1',
      authenticate: (signer) => signer.signEvent({ kind: 22242 }),
    };

    const result = await this.service.authorize(RELAY, { challengeWaitMs: 20 });

    assert.false(result.ok);
    assert.strictEqual(result.reason, 'denied');
    assert.true(this.service.isWriteDenied(USER_A, RELAY));
  });

  test('authOptionsFor uses the configured overall timeout', function (assert) {
    assert.strictEqual(AUTH_OVERALL_TIMEOUT_MS, 65_000);
  });
});
