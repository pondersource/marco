import Component from '@glimmer/component';
import { action } from '@ember/object';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import { tracked } from '@glimmer/tracking';
import { eq } from 'ember-truth-helpers';
import qrCode from '../modifiers/qr-code';

// How long to wait for the signer app to take over the page (via the OS
// `nostrconnect:` protocol handler) before assuming it did not open.
const SIGNER_LAUNCH_TIMEOUT = 2000;

export default class NostrConnectComponent extends Component {
  @service nostrAuth;
  @service toast;

  @tracked showSignerHint = false;
  @tracked showQrCode = false;

  _launchAttempt = 0;
  _launchTeardown = null;

  get hasExtension() {
    return typeof window !== 'undefined' && typeof window.nostr !== 'undefined';
  }

  @action
  async connectExtension() {
    try {
      await this.nostrAuth.connectWithExtension();
      this.toast.show('Nostr connected successfully');
      if (this.args.onConnect) {
        this.args.onConnect();
      }
    } catch (e) {
      console.error(e);
      alert(e.message);
    }
  }

  @action
  async connectApp() {
    try {
      await this.nostrAuth.connectWithApp();
      this.toast.show('Nostr connected successfully');
      if (this.args.onConnect) {
        this.args.onConnect();
      }
    } catch (e) {
      console.error(e);
      alert(e.message);
    }
  }

  @action
  async copyConnectUri() {
    const text = this.nostrAuth.connectUri;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = text;

        textArea.style.position = 'fixed';
        textArea.style.top = '0';
        textArea.style.left = '0';
        textArea.style.opacity = '0';

        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();

        const successful = document.execCommand('copy');
        document.body.removeChild(textArea);

        if (!successful) {
          throw new Error('Fallback copy failed');
        }
      }
      this.toast.show('Connection link copied to clipboard');
    } catch (err) {
      console.error('Failed to copy text: ', err);
      alert('Failed to copy link');
    }
  }

  @action
  toggleQrCode() {
    this.showQrCode = !this.showQrCode;
  }

  // The anchor's default navigation is what hands the `nostrconnect:` URI to
  // the OS, so we must not preventDefault. We only watch for signs that a
  // signer app actually took over — the page being hidden or blurred, or a
  // navigation error for the `nostrconnect:` scheme (no protocol handler) —
  // and otherwise reveal a hint pointing at the QR code / copy link fallback.
  @action
  openSigner() {
    this.showSignerHint = false;
    this._teardownLaunch();

    const attempt = (this._launchAttempt += 1);
    let launched = false;
    const teardown = [];

    const revealHint = () => {
      if (attempt === this._launchAttempt) this.showSignerHint = true;
    };

    const markLaunched = () => {
      launched = true;
      this._teardownLaunch();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') markLaunched();
    };
    const onBlur = () => markLaunched();
    const onNavigateError = (event) => {
      if (!event.destination?.url?.startsWith('nostrconnect:')) return;
      this._teardownLaunch();
      revealHint();
    };

    document.addEventListener('visibilitychange', onVisibility);
    teardown.push(() =>
      document.removeEventListener('visibilitychange', onVisibility)
    );

    window.addEventListener('blur', onBlur, { once: true });
    teardown.push(() => window.removeEventListener('blur', onBlur));

    if ('navigation' in window) {
      window.navigation.addEventListener('navigateerror', onNavigateError);
      teardown.push(() =>
        window.navigation.removeEventListener('navigateerror', onNavigateError)
      );
    }

    const timer = setTimeout(() => {
      if (launched || attempt !== this._launchAttempt) return;
      this._teardownLaunch();
      revealHint();
    }, SIGNER_LAUNCH_TIMEOUT);
    teardown.push(() => clearTimeout(timer));

    this._launchTeardown = teardown;
  }

  _teardownLaunch() {
    if (!this._launchTeardown) return;
    for (const fn of this._launchTeardown) fn();
    this._launchTeardown = null;
  }

  willDestroy() {
    this._teardownLaunch();
    super.willDestroy(...arguments);
  }

  <template>
    <div class="nostr-connect-modal">
      <h2>Connect with Nostr</h2>

      <div class="nostr-connect-options">
        {{#if this.hasExtension}}
          <button
            class="btn btn-primary"
            type="button"
            {{on "click" this.connectExtension}}
          >
            Browser Extension (nos2x, Alby)
          </button>
        {{else}}
          <button
            class="btn btn-outline"
            type="button"
            disabled
            title="No Nostr extension found in your browser"
          >
            Browser Extension (Not Found)
          </button>
        {{/if}}

        <button
          class="btn btn-primary"
          type="button"
          {{on "click" this.connectApp}}
        >
          Signer app (Amber, Regent, etc.)
        </button>
      </div>

      {{#if (eq this.nostrAuth.connectStatus "waiting")}}
        <div class="nostr-connect-status">
          <p>Approve the connection in your signer app on this device, or scan
            the QR code with a signer app on another device.</p>
          <div class="signer-connect-actions">
            <a
              href={{this.nostrAuth.connectUri}}
              class="btn btn-primary"
              {{on "click" this.openSigner}}
            >
              Open signer app
            </a>
            <div class="signer-connect-secondary">
              <button
                class="btn btn-outline"
                type="button"
                {{on "click" this.copyConnectUri}}
              >
                Copy connection link
              </button>
              <button
                class="btn btn-outline"
                type="button"
                {{on "click" this.toggleQrCode}}
              >
                {{if this.showQrCode "Hide QR code" "Show QR code"}}
              </button>
            </div>
          </div>
          {{#if this.showSignerHint}}
            <p class="signer-connect-hint">
              Didn't open your signer app? Scan the QR code or copy the
              connection link.
            </p>
          {{/if}}
          {{#if this.showQrCode}}
            <div class="qr-code-container">
              <canvas {{qrCode this.nostrAuth.connectUri}}></canvas>
            </div>
          {{/if}}
        </div>
      {{/if}}
    </div>
  </template>
}
