# Shared configuration for Marco's Nostr publishing scripts.
#
# Sourced (not executed) by:
#   scripts/publish-app-handler.sh
#   scripts/publish-app-recommendation.sh
#   scripts/publish-nip.sh
#
# Nothing here is secret. Signing is done through nak with an explicit signer
# from the environment (nsec, hex, ncryptsec or a NIP-46 bunker:// URL).

# Prints an error and exits.
die() {
  echo "error: $*" >&2
  exit 1
}

# Relays every script publishes to. Edit scripts/nostr-relays.txt (one URL per
# line) instead of this file. An explicitly set NOSTR_RELAYS overrides it.
if [ -z "${NOSTR_RELAYS:-}" ]; then
  RELAYS_FILE="${NOSTR_RELAYS_FILE:-$(dirname "$0")/nostr-relays.txt}"
  [ -f "$RELAYS_FILE" ] || die "relay list not found: $RELAYS_FILE (create it or set NOSTR_RELAYS)"
  NOSTR_RELAYS=$(
    tr -d '\r' <"$RELAYS_FILE" |
      sed -e 's/#.*//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d' |
      tr '\n' ' '
  )
  NOSTR_RELAYS=${NOSTR_RELAYS% }
  [ -n "$NOSTR_RELAYS" ] || die "no relays found in $RELAYS_FILE"
fi

# Hex pubkey of the dedicated "Marco app" identity that signs the NIP-89 app
# handler (kind 31990). Leave empty until the key exists; after the first
# successful publish-app-handler.sh run, paste the printed pubkey here so the
# scripts refuse to publish from the wrong identity.
MARCO_APP_PUBKEY=""

# "d" identifier of Marco's NIP-89 app handler (kind 31990).
MARCO_APP_D="marco.earth"

# Author of the published NIP specs (kind 30817, "NIPs on Nostr"). A published
# spec can only be updated by this key; publishing from another key would fork
# the spec instead of replacing it, so the scripts guard against it.
NIP_SPEC_PUBKEY="1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb"

# Requires an explicit signer so we never silently fall back to nak's machine
# default key. Exports NAK_SEC for the nak calls.
require_signer() {
  command -v nak >/dev/null 2>&1 || die "nak is not installed (https://github.com/fiatjaf/nak)"
  [ -n "${NOSTR_SECRET_KEY:-}" ] || die "set NOSTR_SECRET_KEY (nsec, hex, ncryptsec or bunker://...) first"
  NAK_SEC="$NOSTR_SECRET_KEY"
  export NAK_SEC
}

# Reads a signed event (nak prints compact, single-line JSON) on stdin and
# prints its pubkey.
event_pubkey() {
  sed -n 's/.*"pubkey":"\([0-9a-f]\{64\}\)".*/\1/p'
}

# Refuses to continue when the signer is not the expected identity.
# $1 expected pubkey ("" skips the check), $2 actual pubkey.
assert_pubkey() {
  if [ -n "$1" ] && [ "$2" != "$1" ]; then
    die "signer is $2, expected $1 — wrong key for this event"
  fi
}
