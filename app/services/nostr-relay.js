import Service from '@ember/service';
import { RelayPool } from 'applesauce-relay';

export default class NostrRelayService extends Service {
  pool = new RelayPool({ enablePing: true });

  async publish(relays, event, options) {
    if (!relays || relays.length === 0) {
      throw new Error('No relays provided to publish the event.');
    }
    // The publish method is a wrapper around the event method that returns a
    // Promise<PublishResponse[]> and automatically handles reconnecting and
    // retrying. It resolves with the per-relay responses even when no relay
    // accepted the event; callers are responsible for checking `ok` so that
    // failed attempts can still be recorded.
    //
    // `options` carries the NIP-42 auth policy (see `nostrRelayAuth`); passing
    // it through is what lets a relay that refuses with `auth-required:` ask
    // the user's signer instead of stalling until the auth phase times out.
    return await this.pool.publish(relays, event, options);
  }
}
