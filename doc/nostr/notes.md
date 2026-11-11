# Notes

- NIP-73 (External Content IDs) is the basis for the `i` tag mechanism, which our
  place NIPs extend with an `osm:` scheme; NIP-73 itself does not define `osm:`.
  https://github.com/nostr-protocol/nips/blob/master/73.md
- Rejected alternative: add an `i` tag to NIP-68 (kind 20) picture events. Chosen: a
  dedicated kind 360. NIP-68/92/94 remain background (92 `imeta` is load-bearing for
  kind 360).
- Places NIP-XX draft PR: https://github.com/nostr-protocol/nips/pull/927 —
  closed/unmerged; useful as prior art / reviewer prehistory, do not cite as
  precedent.
- NPM package for generating multi-resolution geotags:
  https://sandwichfarm.github.io/nostr-geotags/#md:nostr-geotags
- AppleSauce docs for AI agents: https://applesauce.build/introduction/mcp-server.html
- Live data (wss://nostr.kosmos.org, 2026-11-11): 149 kind 360 events, all
  `i`=`osm:<type>:<id>`, none with a `k` tag, all with empty `.content`.
