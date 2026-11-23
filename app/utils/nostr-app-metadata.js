/**
 * How Marco describes itself to a NIP-46 remote signer.
 *
 * These fields are unauthenticated display hints: signers may show them, but
 * must not use them for authorization. The origin is part of the app name
 * because a signer's connection list usually renders only the app name and
 * icon for a saved session; the canonical `url` is only visible on the
 * approval screen (e.g. Amber >= 6.2.2). Without it, every Marco deployment
 * would look like the same "Marco" session.
 */

/** Event kinds Marco signs, requested up front so signers can pre-approve them. */
export const MARCO_SIGNING_KINDS = [
  5, // NIP-09 deletion (removing a photo)
  360, // Place Photos
  9734, // NIP-57 zap request
  24242, // Blossom authorization (upload/delete)
];

/**
 * Builds the NIP-46 client metadata for the given origin.
 *
 * The host (including a port) is part of the name, so self-hosted instances
 * and dev servers are distinguishable in the signer app. The icon has to be
 * an absolute https URL: signers fetch it from the user's device, so origins
 * the device cannot reach (localhost, LAN) show no icon.
 *
 * @param {string} [origin] Origin of the running app
 * @returns {{name: string, url: string, image: string}}
 */
export function buildNostrAppMetadata(origin = window.location.origin) {
  const { host, origin: canonicalOrigin } = new URL(origin);

  return {
    name: `Marco (${host})`,
    url: canonicalOrigin,
    image: `${canonicalOrigin}/icons/icon-192.png`,
  };
}
