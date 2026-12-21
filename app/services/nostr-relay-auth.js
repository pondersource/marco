import Service, { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';

import { normalizeRelayUrl } from '../utils/nostr';

// NIP-42 relay authentication state.
//
// Marco defers the decision to authenticate with a relay to the user's Nostr
// signer: when a relay refuses a write with `auth-required:`, the signer is
// asked to sign a kind 22242 AUTH event (a NIP-46 signer will prompt the user,
// a NIP-07 extension may too). There is no Marco-authored modal.
//
// The only thing Marco persists is the *outcome* so that a relay the user
// declined to authorize is not written to again until the user changes their
// mind in settings. Entries are scoped per account (`pubkey:relayUrl`).
const STORAGE_KEY = 'marco:nostr_relay_auth';

// Overall budget for one `relay.authenticate()` call: challenge acquisition,
// signing, and the relay's AUTH acknowledgement. Leaves headroom over the 60s
// default request timeout of NIP-46 signers.
export const AUTH_OVERALL_TIMEOUT_MS = 65_000;
// Outer bound applesauce puts around the whole auth phase (handler + wait).
export const AUTH_PHASE_TIMEOUT_MS = 70_000;
// How long the settings "authorize" action waits for a relay to send its AUTH
// challenge before reporting that the relay did not ask for authentication.
// Some relays only challenge in response to a refused write, in which case the
// challenge shows up on the next publish instead.
export const AUTH_CHALLENGE_WAIT_MS = 15_000;

// A signer refusal ("User rejected", "request denied", …). Deliberately broad
// because the two signer implementations throw unstructured errors, but only
// applied to errors thrown by `signer.signEvent` (see `_signerFor`).
const REFUSAL_PATTERN = /reject|deni|declin|refus|cancel/i;
// Phrasing that means a transient failure rather than a decision, so it stays
// retryable instead of permanently suppressing the relay.
const RETRYABLE_PATTERN =
  /timeout|timed out|abort|network|connection|unreachable|offline|not connected|no signer/i;

/**
 * Returns true when `error` looks like the user declining to sign, as opposed
 * to a transport/timeout failure. Only meant for errors thrown by a signer.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isSignerRefusal(error) {
  const text = `${error?.name ?? ''} ${error?.message ?? ''}`.trim();
  if (!text) return false;
  if (RETRYABLE_PATTERN.test(text)) return false;
  return REFUSAL_PATTERN.test(text);
}

export default class NostrRelayAuthService extends Service {
  @service nostrAuth;
  @service nostrRelay;

  // Hydrated from localStorage. Safe to read in the constructor: it touches no
  // injected services, which keeps this service safe to inject into other
  // services despite the nostrAuth <-> nostrData cycle.
  @tracked _entries = null;

  // relay instance -> Map(pubkey -> in-flight authenticate promise). Dedupes
  // concurrent publishes to the same relay so the signer is prompted once.
  _inFlight = new WeakMap();
  // Relays whose `challenge$` we already observe. challenge$ is a
  // BehaviorSubject, so subscribing never opens a connection by itself.
  _observedRelays = new WeakSet();

  constructor() {
    super(...arguments);

    this._entries = this._read();

    this._challengeSub = this.nostrRelay.pool.relays$.subscribe((relays) => {
      for (const [url, relay] of relays) {
        this._observeRelay(relay, url);
      }
    });
  }

  // --- Persisted state ------------------------------------------------------

  get entries() {
    return this._entries;
  }

  _read() {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      console.warn('[nostr-relay-auth] Failed to read relay auth state', e);
      return {};
    }
  }

  _persist(entries) {
    this._entries = entries;
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch (e) {
      console.warn('[nostr-relay-auth] Failed to persist relay auth state', e);
    }
  }

  _key(pubkey, url) {
    return `${pubkey}:${normalizeRelayUrl(url)}`;
  }

  /**
   * The persisted auth state for `(pubkey, url)`, or null when the relay has
   * never refused a write or sent a challenge for this account.
   *
   * @returns {{status?: 'required'|'denied', lastChallengeAt?: number,
   *   lastAuthorizedAt?: number, updatedAt?: number}|null}
   */
  stateFor(pubkey, url) {
    if (!pubkey || !url) return null;
    return this.entries[this._key(pubkey, url)] || null;
  }

  /** True when the user declined to authorize this relay for this account. */
  isWriteDenied(pubkey, url) {
    return this.stateFor(pubkey, url)?.status === 'denied';
  }

  /** Filters `relays` down to the ones the user has not denied writes to. */
  writableRelaysFor(pubkey, relays = []) {
    if (!pubkey) return relays;
    return relays.filter((url) => !this.isWriteDenied(pubkey, url));
  }

  _update(pubkey, url, changes) {
    if (!pubkey || !url) return;
    const key = this._key(pubkey, url);
    const prev = this.entries[key] || {};
    this._persist({
      ...this.entries,
      [key]: { ...prev, ...changes, updatedAt: Date.now() },
    });
  }

  /** Records that a relay refused an operation with `auth-required:`. */
  markRequired(pubkey, url) {
    if (this.isWriteDenied(pubkey, url)) return; // never overwrite a denial
    this._update(pubkey, url, { status: 'required' });
  }

  /** Records a successful AUTH. Never used to bypass a future challenge. */
  markAuthorized(pubkey, url) {
    if (!pubkey || !url) return;
    const key = this._key(pubkey, url);
    const prev = this.entries[key] || {};
    const next = {
      ...prev,
      lastAuthorizedAt: Date.now(),
      updatedAt: Date.now(),
    };
    delete next.status;
    this._persist({ ...this.entries, [key]: next });
  }

  /** Records that the user declined to authorize this relay. */
  markDenied(pubkey, url) {
    this._update(pubkey, url, { status: 'denied' });
  }

  /**
   * Records an observed AUTH challenge without touching the decision. Used to
   * make a relay that merely *asks* for auth observable in settings.
   */
  markChallenge(pubkey, url) {
    if (!pubkey || !url) return;
    const key = this._key(pubkey, url);
    const prev = this.entries[key] || {};
    this._persist({
      ...this.entries,
      [key]: { ...prev, lastChallengeAt: Date.now() },
    });
  }

  /**
   * Clears a denial but keeps the observation timestamps, so the relay is
   * eligible for the next write (which will ask the signer again). This is the
   * escape hatch for a relay that only challenges in response to a refused
   * write and therefore cannot be re-authorized from settings alone.
   */
  clearDecision(pubkey, url) {
    if (!pubkey || !url) return;
    const key = this._key(pubkey, url);
    const prev = this.entries[key];
    if (!prev) return;
    const next = { ...prev };
    delete next.status;
    this._persist({ ...this.entries, [key]: next });
  }

  /** Removes all persisted state for `(pubkey, url)`. */
  forget(pubkey, url) {
    if (!pubkey || !url) return;
    const key = this._key(pubkey, url);
    if (!this.entries[key]) return;
    const next = { ...this.entries };
    delete next[key];
    this._persist(next);
  }

  // --- Auth plumbing --------------------------------------------------------

  /**
   * The applesauce auth options for an operation, bound to `pubkey` so an
   * account switch mid-flight cannot misattribute the result.
   */
  authOptionsFor(pubkey) {
    if (!pubkey) return {};
    return {
      waitForAuth: pubkey,
      onAuthRequired: (context) => this._handleAuthRequired(context, pubkey),
      authTimeout: AUTH_PHASE_TIMEOUT_MS,
      authRetries: 1,
    };
  }

  /**
   * Whether the live connection to `url` is currently authenticated as
   * `pubkey` (NIP-42 auth is per connection, so this is not persisted).
   */
  connectionAuthenticated(pubkey, url) {
    if (!pubkey || !url) return false;
    const relay = this.nostrRelay.pool.relays.get(normalizeRelayUrl(url));
    return relay ? relay.isAuthenticated(pubkey) : false;
  }

  /** Coarse state used by the settings UI. */
  displayStateFor(pubkey, url) {
    if (this.connectionAuthenticated(pubkey, url)) return 'authorized';
    const state = this.stateFor(pubkey, url);
    if (state?.status === 'denied') return 'denied';
    if (state?.status === 'required') return 'required';
    if (state?.lastAuthorizedAt) return 'authorized';
    if (state?.lastChallengeAt) return 'challenged';
    return 'unknown';
  }

  _observeRelay(relay, url) {
    if (this._observedRelays.has(relay)) return;
    this._observedRelays.add(relay);
    relay.challenge$.subscribe((challenge) => {
      if (!challenge) return;
      const pubkey = this.nostrAuth.pubkey;
      if (!pubkey) return;
      this.markChallenge(pubkey, url);
      // No challenge payload in the log.
      console.debug('[nostr-relay-auth] Relay sent a NIP-42 challenge', url);
    });
  }

  /**
   * Wraps the user's signer so that (a) errors from `signEvent` are tagged as
   * refusals vs transient failures, and (b) an AUTH event signed by a different
   * account than expected is rejected (NIP-07 verifies the signature but not
   * the account).
   */
  _signerFor(pubkey) {
    const inner = this.nostrAuth.signer;
    if (!inner) throw new Error('No Nostr signer is available.');

    return {
      signEvent: async (template) => {
        let event;
        try {
          event = await inner.signEvent(template);
        } catch (cause) {
          const error = new Error(
            cause?.message || 'Signer failed to sign the auth event.'
          );
          error.name = 'RelayAuthSignerError';
          error.isRefusal = isSignerRefusal(cause);
          error.cause = cause;
          throw error;
        }
        if (!event?.pubkey || event.pubkey !== pubkey) {
          throw new Error(
            'Signer returned an auth event for a different account.'
          );
        }
        return event;
      },
    };
  }

  async _authenticate(relay, url, pubkey, opts = {}) {
    const signer = this._signerFor(pubkey);

    let response;
    try {
      response = await relay.authenticate(signer, {
        timeout: opts.timeout ?? AUTH_OVERALL_TIMEOUT_MS,
        signal: opts.signal,
        challengeRetries: 1,
      });
    } catch (error) {
      if (error?.isRefusal) this.markDenied(pubkey, url);
      throw error;
    }

    if (!response?.ok) {
      // The relay rejected the AUTH even though the user approved. That is not
      // a user decision, so keep the relay eligible for a retry.
      this.markRequired(pubkey, url);
      const error = new Error(
        response?.message || `Relay ${url} rejected authentication`
      );
      error.isRefusal = false;
      throw error;
    }

    this.markAuthorized(pubkey, url);
    return response;
  }

  _authenticateDeduped(relay, url, pubkey, opts = {}) {
    let byPubkey = this._inFlight.get(relay);
    if (!byPubkey) {
      byPubkey = new Map();
      this._inFlight.set(relay, byPubkey);
    }

    let promise = byPubkey.get(pubkey);
    if (!promise) {
      promise = this._authenticate(relay, url, pubkey, opts).finally(() => {
        if (byPubkey.get(pubkey) === promise) byPubkey.delete(pubkey);
      });
      byPubkey.set(pubkey, promise);
    }
    return promise;
  }

  async _handleAuthRequired(context, pubkey) {
    const url = context.url;
    if (this.nostrAuth.pubkey !== pubkey) {
      throw new Error('Nostr account changed while authenticating.');
    }
    // A denial is final for this account until the user clears it. Throwing
    // makes the auth phase fail fast instead of waiting out its timeout.
    if (this.isWriteDenied(pubkey, url)) {
      throw new Error(`Not authorized to write to ${url}`);
    }

    this.markRequired(pubkey, url);
    await this._authenticateDeduped(context.relay, url, pubkey, {
      timeout: AUTH_OVERALL_TIMEOUT_MS,
    });
  }

  /**
   * Authenticates with `url` on demand (settings action). Returns a result
   * object rather than throwing so the UI can distinguish "the relay never
   * asked for auth" from a decline or an error.
   *
   * @returns {Promise<{ok: boolean, reason?: 'not-connected'|'invalid'|
   *   'no-challenge'|'denied'|'error', error?: Error}>}
   */
  async authorize(url, { challengeWaitMs = AUTH_CHALLENGE_WAIT_MS } = {}) {
    const pubkey = this.nostrAuth.pubkey;
    if (!pubkey) return { ok: false, reason: 'not-connected' };

    const normalized = normalizeRelayUrl(url);
    if (!normalized) return { ok: false, reason: 'invalid' };

    const relay = this.nostrRelay.pool.relay(normalized);

    // A relay may have sent its challenge on connect (challenge$ replays it) or
    // may only challenge in response to a refused write. Give it a short window
    // to produce one; the overall authenticate() timeout stays much larger so a
    // slow signer approval is never mistaken for a missing challenge.
    let challengeSeen = relay.challenge !== null;
    const sub = relay.challenge$.subscribe((challenge) => {
      if (challenge) challengeSeen = true;
    });

    // Shared with the publish path so the signer is only prompted once. The
    // authentication itself is never aborted here: another caller may be
    // awaiting the same promise, so the "no challenge" case only races this
    // caller's wait rather than cancelling the shared work.
    const authPromise = this._authenticateDeduped(relay, normalized, pubkey, {
      timeout: AUTH_OVERALL_TIMEOUT_MS,
    });
    authPromise.catch(() => {}); // avoid an unhandled rejection if we bail early

    const noChallenge = new Promise((resolve) => {
      setTimeout(() => {
        if (!challengeSeen) resolve('no-challenge');
      }, challengeWaitMs);
    });

    try {
      const result = await Promise.race([authPromise, noChallenge]);
      if (result === 'no-challenge')
        return { ok: false, reason: 'no-challenge' };
      return { ok: true };
    } catch (error) {
      if (error?.isRefusal) return { ok: false, reason: 'denied' };
      if (!challengeSeen) return { ok: false, reason: 'no-challenge' };
      return { ok: false, reason: 'error', error };
    } finally {
      sub.unsubscribe();
    }
  }
}
