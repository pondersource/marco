# Marco as a NIP-89 App Handler

[NIP-89](https://github.com/nostr-protocol/nips/blob/master/89.md) lets clients
discover applications that can handle an otherwise unknown event kind. Marco
declares itself as the handler for the place media kinds it defines:

- `kind 360` — Place Photos and Videos (see
  [`nip-place-photos.md`](./nip-place-photos.md))
- `kind 30360` — Place Reviews (to be added when
  [`nip-place-reviews.md`](./nip-place-reviews.md) ships)

Two events are involved:

| Event          | Kind    | Published by          | Purpose                                             |
| -------------- | ------- | --------------------- | --------------------------------------------------- |
| App handler    | `31990` | the author's **npub** | Describes Marco and where to open each handled kind |
| Recommendation | `31989` | a **user** key        | Recommends Marco's handler to that user's followers |

Both are addressable: re-publishing with the same author and `d` tag replaces
the previous event.

## Identity

Marco's app handler is signed by the author's own npub — the same identity that
authors the NIP specs — so it appears on NostrHub under a real Nostr account
rather than a separate app key:

```
pubkey: 1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb
npub:   npub1raustrrh5gjwt03zdj8syn9vmt2dwsv9t467m8c3gua636uxu89svgdees
naddr:  naddr1qq9k6ctjvdhjuetpwf6xsq3qraustrrh5gjwt03zdj8syn9vmt2dwsv9t467m8c3gua636uxu89sxpqqqp70va9myaa
```

The key itself is never stored in this repository. The publishing scripts sign
through `nak` with an explicit signer from `NOSTR_SECRET_KEY` (an `nsec`/hex
key, or a NIP-46 `bunker://` URL for a desktop signer), and `MARCO_APP_PUBKEY`
in `scripts/nostr-common.sh` guards against signing from any other key. See
[`publishing.md`](./publishing.md) for the shared setup.

## App handler event (`kind 31990`)

```json
{
  "kind": 31990,
  "pubkey": "1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb",
  "content": "{\"name\":\"Marco\",\"about\":\"Unhosted maps app, enhancing OpenStreetMap with decentralized user data and content\",\"picture\":\"https://marco.earth/icons/icon-192.png\",\"website\":\"https://marco.earth\",\"nip05\":\"marco@kosmos.org\"}",
  "tags": [
    ["d", "marco.earth"],
    ["k", "360"],
    ["web", "https://marco.earth/e/<bech32>", "nevent"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/01.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/07.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/09.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/19.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/21.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/46.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/57.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/65.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/73.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/89.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/92.md"],
    ["i", "https://github.com/nostr-protocol/nips/blob/master/B7.md"],
    [
      "a",
      "30817:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:place-photos-and-videos",
      "wss://nostr.kosmos.org",
      "nip"
    ],
    ["t", "maps"],
    [
      "a",
      "30617:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:marco",
      "wss://relay.ngit.dev"
    ]
  ]
}
```

- **`content`** is optional kind-0-style metadata. Because the app key is not an
  account users follow, Marco carries its name/description/icon/website here
  instead of (or in addition to) a `kind 0`.
- **`d`** is `marco.earth`, so the addressable coordinate is
  `31990:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:marco.earth`.
- **`k`** lists every event kind Marco handles. Add `["k", "30360"]` when place
  reviews ship.
- **`web`** is a URL template. Clients replace `<bech32>` with the NIP-19
  encoding of the entity to open, then load the URL. Marco resolves this at
  `/e/:event_id`, reads the event's `i` tag and opens its place. When the event
  is a place photo, it focuses that photo in the place's carousel (the place URL
  gains a `?photo=<event-id>` query param). It accepts a raw 64-hex event id,
  `note1`/`nevent1`/`naddr1` codes (relay hints included), an optional `nostr:`
  prefix, and full permalinks (resolved via the last path segment).
- The second `web` value (`nevent`) makes the tag kind-specific. When reviews
  ship, add an `naddr` template (reviews are addressable) pointing at the same
  route, since an `naddr` resolves to the reviewed place too.
- **`i`** tags advertise the official NIPs Marco implements, and one **`a`** tag
  references Marco's own kind-30817 NIP (Place Photos and Videos). See
  [Implemented NIPs](#implemented-nips).
- **`content.nip05`** is the app's NIP-05 identifier.
- **`t`** tags are categories; NostrHub renders them as hashtags.
- The kind-30617 **`a`** tag links Marco's ngit repository (with a relay hint),
  which NostrHub shows as the app's source.

## Implemented NIPs

The handler lists what Marco implements so directories such as NostrHub's app
list can show it. NostrHub reads two shapes:

- official NIPs as `i` tags whose value is the NIP's file URL in
  [nostr-protocol/nips](https://github.com/nostr-protocol/nips), e.g.
  `["i", "https://github.com/nostr-protocol/nips/blob/master/89.md"]`;
- custom NIPs (kind 30817) as an `a` tag marked `nip`, e.g.
  `["a", "30817:<pubkey>:place-photos-and-videos", "wss://nostr.kosmos.org", "nip"]`.

The set (edit `MARCO_NIPS` and `MARCO_NIP_PHOTOS_D` in
`scripts/nostr-common.sh`):

| NIP | What Marco uses it for                    |
| --- | ----------------------------------------- |
| 01  | Base protocol                             |
| 07  | `window.nostr` extension signer           |
| 09  | Photo deletion (kind 5)                   |
| 19  | bech32 entities (`npub`/`nevent`/`naddr`) |
| 21  | `nostr:` URIs                             |
| 46  | Nostr Connect remote signer               |
| 57  | Zaps (kinds 9734/9735)                    |
| 65  | Reading relay lists (kind 10002)          |
| 73  | External content IDs (`osm:`)             |
| 89  | App handlers (this NIP)                   |
| 92  | `imeta` media metadata                    |
| B7  | Blossom blob upload/delete (kind 24242)   |

The [NipId & NIP References](https://nostrhub.io/naddr1qvzqqqrcvypzphm8lxn7gyf9w3wtu7k0hhxsx6ghsrry8hmm44c0t5ss3uk5lssqqqrxu6ts95mnxjpcazr)
extension of NIP-73 defines a more general `["i", "<nipid>", …]` + `["k", "nip"]`
form (`github.com:nostr-protocol/nips:89`, or `30817:<pubkey>:<d>`), but
NostrHub's app directory does not parse it, so the shapes above are used
instead.

## Recommendation event (`kind 31989`)

Published from a _user's_ account (`scripts/publish-app-recommendation.sh`):

```json
{
  "kind": 31989,
  "pubkey": "<user-pubkey>",
  "content": "",
  "tags": [
    ["d", "360"],
    [
      "a",
      "31990:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:marco.earth",
      "wss://nostr.kosmos.org",
      "web"
    ],
    [
      "a",
      "31990:1f79058c77a224e5be226c8f024cacdad4d741855d75ed9f11473ba8eb86e1cb:marco.earth",
      "wss://relay.primal.net",
      "web"
    ]
  ]
}
```

- **`d`** is the supported event kind this recommendation applies to (`360`
  now; publish another with `d = 30360` later).
- Each **`a`** tag is the app-handler coordinate plus a relay hint and the
  platform (`web`). Two tags give clients two places to find the handler.

## Relays

Publishing targets live in `scripts/nostr-relays.txt` (one URL per line; `#`
comments allowed). `scripts/nostr-common.sh` loads them into `NOSTR_RELAYS`;
edit that file to change where events are sent. An explicitly set
`NOSTR_RELAYS` environment variable overrides it.

## Publishing

```sh
# app handler, signed by the author's own npub
NOSTR_SECRET_KEY='bunker://...' ./scripts/publish-app-handler.sh

# recommendation, signed by your own key
NOSTR_SECRET_KEY='<your key or bunker>' ./scripts/publish-app-recommendation.sh

# retire an old handler (only its author key can delete it)
NOSTR_SECRET_KEY='<old app key>' ./scripts/unpublish-app-handler.sh --dry-run
NOSTR_SECRET_KEY='<old app key>' ./scripts/unpublish-app-handler.sh

# add --dry-run to any script to sign and print without publishing
```

`MARCO_APP_PUBKEY` in `scripts/nostr-common.sh` holds the handler's author npub;
the scripts refuse to sign from any other key. `unpublish-app-handler.sh`
targets `MARCO_OLD_APP_PUBKEY` by default (pass a pubkey to override).
