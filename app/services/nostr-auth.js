import Service, { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import {
  ExtensionSigner,
  NostrConnectSigner,
  PrivateKeySigner,
} from 'applesauce-signers';

import {
  buildNostrAppMetadata,
  MARCO_SIGNING_KINDS,
} from '../utils/nostr-app-metadata';

const STORAGE_KEY = 'marco:nostr_pubkey';
const STORAGE_KEY_TYPE = 'marco:nostr_signer_type'; // 'extension' | 'connect'
const STORAGE_KEY_CONNECT_LOCAL_KEY = 'marco:nostr_connect_local_key';
const STORAGE_KEY_CONNECT_REMOTE_PUBKEY = 'marco:nostr_connect_remote_pubkey';
const STORAGE_KEY_CONNECT_RELAY = 'marco:nostr_connect_relay';

const DEFAULT_CONNECT_RELAY = 'wss://nostr.kosmos.org';

/** How long to wait for a remote signer to acknowledge a NIP-46 logout. */
export const REMOTE_SIGNER_LOGOUT_TIMEOUT = 10000;

export default class NostrAuthService extends Service {
  @service nostrRelay;
  @service nostrData;

  @tracked pubkey = null;
  @tracked signerType = null; // 'extension' or 'connect'

  // Track NostrConnect state for the UI
  @tracked connectStatus = null; // null | 'waiting' | 'connected'
  @tracked connectUri = null; // For displaying a QR code if needed

  _signerInstance = null;

  constructor() {
    super(...arguments);

    // Enable debug logging for applesauce packages
    if (typeof localStorage !== 'undefined') {
      localStorage.debug = 'applesauce:*';
    }

    const saved = localStorage.getItem(STORAGE_KEY);
    const type = localStorage.getItem(STORAGE_KEY_TYPE);
    if (saved) {
      this.pubkey = saved;
      this.signerType = type || 'extension';
      this._verifyPubkey();
    }
  }

  async _verifyPubkey() {
    if (this.signerType === 'extension') {
      if (typeof window.nostr === 'undefined') {
        this.disconnect();
        return;
      }
      try {
        const signer = new ExtensionSigner();
        const extensionPubkey = await signer.getPublicKey();
        if (extensionPubkey !== this.pubkey) {
          this.pubkey = extensionPubkey;
          localStorage.setItem(STORAGE_KEY, this.pubkey);
        }
        this.nostrData.loadProfile(this.pubkey);
      } catch (e) {
        console.warn('Failed to verify extension nostr pubkey, logging out', e);
        this.disconnect();
      }
    } else if (this.signerType === 'connect') {
      try {
        await this._initConnectSigner();
      } catch (e) {
        console.warn('Failed to verify connect nostr pubkey, logging out', e);
        this.disconnect();
      }
    }
  }

  /**
   * NIP-46 client metadata: name/url/image are display hints for the signer
   * app, and the requested permissions let it pre-approve what Marco signs.
   */
  get _appMetadata() {
    return {
      ...buildNostrAppMetadata(),
      permissions:
        NostrConnectSigner.buildSigningPermissions(MARCO_SIGNING_KINDS),
    };
  }

  get isConnected() {
    return (
      !!this.pubkey &&
      (this.signerType === 'extension'
        ? typeof window.nostr !== 'undefined'
        : true)
    );
  }

  get signer() {
    if (this._signerInstance) return this._signerInstance;

    if (
      this.signerType === 'extension' &&
      typeof window.nostr !== 'undefined'
    ) {
      return new ExtensionSigner();
    }

    if (this.signerType === 'connect') {
      // Must be initialized async due to the connect handshakes
      return null;
    }

    return null;
  }

  async connectWithExtension() {
    if (typeof window.nostr === 'undefined') {
      throw new Error('No NIP-07 Nostr extension found (e.g., Alby, nos2x).');
    }

    try {
      this._signerInstance = new ExtensionSigner();
      this.pubkey = await this._signerInstance.getPublicKey();
      this.signerType = 'extension';
      localStorage.setItem(STORAGE_KEY, this.pubkey);
      localStorage.setItem(STORAGE_KEY_TYPE, 'extension');
      this.nostrData.loadProfile(this.pubkey);
      return this.pubkey;
    } catch (error) {
      console.error('Failed to get public key from extension:', error);
      throw error;
    }
  }

  _getLocalSigner() {
    let localKeyHex = localStorage.getItem(STORAGE_KEY_CONNECT_LOCAL_KEY);
    let localSigner;
    if (localKeyHex) {
      localSigner = PrivateKeySigner.fromKey(localKeyHex);
    } else {
      localSigner = new PrivateKeySigner();
      // Store the raw Uint8Array as hex string
      localKeyHex = Array.from(localSigner.key)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      localStorage.setItem(STORAGE_KEY_CONNECT_LOCAL_KEY, localKeyHex);
    }
    return localSigner;
  }

  async connectWithApp() {
    this.connectStatus = 'waiting';

    try {
      const localSigner = this._getLocalSigner();

      // We use a specific relay for the connection handshake.
      const relay = DEFAULT_CONNECT_RELAY;
      localStorage.setItem(STORAGE_KEY_CONNECT_RELAY, relay);

      // NIP-46 client metadata: name/url/image are display hints for the signer
      // app, and the requested permissions let it pre-approve what Marco signs.
      // This flow never sends a `connect` request, so the metadata only travels
      // in the nostrconnect:// URI below.
      const metadata = this._appMetadata;

      this._signerInstance = new NostrConnectSigner({
        pool: this.nostrRelay.pool,
        relays: [relay],
        signer: localSigner,
        // Also the default for getNostrConnectURI(), and used if a future
        // bunker:// flow sends a `connect` request.
        metadata,
        onAuth: async (url) => {
          // NIP-46 auth callback. Normally the signer app does this natively via notification.
          // But if it requires an explicit browser window:
          if (
            confirm(
              `Your signer app requests authentication via a web page. Open it now?\n\nURL: ${url}`
            )
          ) {
            window.open(url, '_blank');
          }
        },
      });

      // Set the uri so the UI can offer to open a signer app or show a QR code
      this.connectUri = this._signerInstance.getNostrConnectURI(metadata);

      // Start listening to the relay
      console.debug('Opening signer connection to relay...');
      await this._signerInstance.open();
      console.debug('Signer connection opened successfully.');

      // Wait for the remote signer to reply with their pubkey
      console.debug('Waiting for remote signer to ack via relay...');
      try {
        await this._signerInstance.waitForSigner();
        console.debug('Remote signer ack received!');
      } catch (waitErr) {
        console.error('Error while waiting for remote signer ack:', waitErr);
        throw waitErr;
      }

      // Once connected, get the actual user pubkey
      this.pubkey = await this._signerInstance.getPublicKey();
      this.signerType = 'connect';
      this.connectStatus = 'connected';

      // Save connection state
      localStorage.setItem(STORAGE_KEY, this.pubkey);
      localStorage.setItem(STORAGE_KEY_TYPE, 'connect');
      localStorage.setItem(
        STORAGE_KEY_CONNECT_REMOTE_PUBKEY,
        this._signerInstance.remote
      );

      this.nostrData.loadProfile(this.pubkey);

      return this.pubkey;
    } catch (error) {
      this.connectStatus = null;
      console.error('Failed to connect via Nostr Connect:', error);
      throw error;
    }
  }

  async _initConnectSigner() {
    const remotePubkey = localStorage.getItem(
      STORAGE_KEY_CONNECT_REMOTE_PUBKEY
    );
    const relay =
      localStorage.getItem(STORAGE_KEY_CONNECT_RELAY) || DEFAULT_CONNECT_RELAY;

    if (!remotePubkey) {
      throw new Error('Missing Nostr Connect remote pubkey.');
    }

    const localSigner = this._getLocalSigner();

    this._signerInstance = new NostrConnectSigner({
      pool: this.nostrRelay.pool,
      relays: [relay],
      signer: localSigner,
      remote: remotePubkey,
      // Kept in sync with connectWithApp(); only used if a `connect` request is
      // sent (bunker:// flow) or a URI is generated for this session.
      metadata: this._appMetadata,
      onAuth: async (url) => {
        if (
          confirm(
            `Your signer app requests authentication via a web page. Open it now?\n\nURL: ${url}`
          )
        ) {
          window.open(url, '_blank');
        }
      },
    });

    await this._signerInstance.open();
    // Validate we can still get the pubkey from the remote signer
    const pubkey = await this._signerInstance.getPublicKey();
    if (pubkey !== this.pubkey) {
      throw new Error('Remote signer pubkey mismatch');
    }
    this.nostrData.loadProfile(this.pubkey);
  }

  async signEvent(event) {
    if (!this.signer) {
      throw new Error(
        'Not connected or extension missing. Please connect Nostr again.'
      );
    }
    return await this.signer.signEvent(event);
  }

  async disconnect() {
    const instance = this._signerInstance;
    const wasConnect = this.signerType === 'connect';

    // Clear local state immediately, regardless of what the remote signer does.
    this.pubkey = null;
    this.nostrData?.loadProfile(null);
    this.signerType = null;
    this.connectStatus = null;
    this.connectUri = null;
    this._signerInstance = null;

    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY_TYPE);
    localStorage.removeItem(STORAGE_KEY_CONNECT_LOCAL_KEY);
    localStorage.removeItem(STORAGE_KEY_CONNECT_REMOTE_PUBKEY);
    localStorage.removeItem(STORAGE_KEY_CONNECT_RELAY);

    if (!instance) return;

    if (wasConnect && typeof instance.logout === 'function') {
      // NIP-46: tell the remote signer to drop the session. logout() also
      // closes the local connection and is a no-op when not connected. It is
      // a courtesy hint, so a failure must not stop the local disconnect.
      try {
        await instance.logout({ timeout: REMOTE_SIGNER_LOGOUT_TIMEOUT });
      } catch (error) {
        console.warn('Failed to send NIP-46 logout to remote signer', error);
      }
    } else if (typeof instance.close === 'function') {
      await instance.close();
    }
  }
}
