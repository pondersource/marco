# Relay Trust in Marco

## Purpose

Marco fetches Nostr content (currently kind 360 place photos, later kind 30360 reviews) from the user's read relays. Because anyone can run a relay and publish spam, Marco only displays content by default when it was seen on a **trusted relay** — a relay the user (or Marco's defaults) treats as sufficiently moderated.

## Trust Model

| Rule                     | Description                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Required relays**      | Always trusted (e.g. `wss://nostr.kosmos.org`). Cannot be untrusted.                                                                                                                              |
| **Custom relays**        | Untrusted by default. Users toggle them to trusted in **Settings → Nostr → Read Relays**.                                                                                                         |
| **Submission relay**     | `wss://submit.nostr.kosmos.org` is a built-in **untrusted** configured read relay. It is never a required relay, so its content is not trusted until it is also seen on `wss://nostr.kosmos.org`. |
| **Own content**          | Events authored by the connected user's pubkey are always trusted.                                                                                                                                |
| **Non-content kinds**    | Kind 5 deletions and metadata always pass through unfiltered.                                                                                                                                     |
| **Provenance upgrades**  | If an event is first seen on an untrusted relay and later on a trusted one, it becomes visible.                                                                                                   |
| **Hiding, not blocking** | Untrusted content is cached and stored; it is filtered at presentation time so it can be revealed on demand.                                                                                      |

## How It Works Under the Hood

### 1. Provenance Capture

- Instead of `pool.request()` (which drops relay origin via an internal `map(m => m.event)`), Marco uses `RelayPool.req()` from `applesauce-relay`.
- Each `EVENT` message includes `from: relayUrl`.
- Every sighting is recorded in an in-memory map: `eventId → Set<relayUrl>`.
- Duplicate deliveries are _not_ deduplicated at the stream level, so full provenance across all responding relays is preserved.

### 2. Persistence

- Provenance is persisted to IndexedDB via `localForage` under the store `event-relay-provenance`.
- On app start, it is hydrated into memory so cached photos render instantly with correct trust state before relay connections are established.

### 3. Trust Evaluation

- `trustedRelays` = required read relays + `settings.nostrTrustedRelays` (user-marked custom relays).
- An event is trusted if any relay URL in its provenance set matches `trustedRelays` (compared via normalized URLs).
- Trust is evaluated when presenting the photo timeline for a place.

### 4. Presentation Filtering

- `NostrDataService.placePhotos` contains only trusted events.
- `untrustedContentCount` tracks how many are hidden.
- A session-only toggle `showUntrustedContent` reveals them via the "Show N hidden photo(s) (untrusted relays)" button in place details.

### 5. Deletions

- When a kind 5 deletion event enters the store, provenance entries for the referenced event IDs are removed from memory and IndexedDB.
- **Author rule (NIP-09):** a deletion is only honored when the kind 5 event's `pubkey` equals the referenced event's author pubkey. A forged cross-author deletion is ignored, in both the store/provenance path (`NostrDataService`) and the contributions grouping (`applyDeletions`). If the referenced event's author cannot be established, the deletion is not treated as effective.

## Submission Relay

Marco publishes new place photos (kind 360) to `wss://submit.nostr.kosmos.org`
(`DEFAULT_WRITE_RELAYS`). A moderation service validates submissions and promotes
approved, author-signed events to `wss://nostr.kosmos.org`.

Because the submission relay is open-write, Marco also reads from it — but as an
**untrusted** configured relay, not a required one:

- `wss://submit.nostr.kosmos.org` is merged into `configuredReadRelays` (so it is
  read) but deliberately kept out of `requiredReadRelays` (which feeds
  `trustedRelays`).
- Submitted content therefore stays hidden by default until it is also observed on
  `wss://nostr.kosmos.org` (the provenance-upgrade rule above), while the user's own
  uploads remain visible immediately (own-content rule).
- Users can remove the relay via `settings.nostrReadRelayExclusions` like any other
  configured read relay.
- `loadProfile` also requests from `activeWriteRelays`, so kind 0 profile lookups
  reach the submission relay too. This is harmless: Marco only reads kind 0 (it never
  publishes it), and an untrusted relay cannot make content trusted.

## Key Code Paths

| File                                         | What it does                                                                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/services/nostr-data.js`                 | `_requestContentWithProvenance()`, `isTrustedEvent()`, `partitionByTrust()`, `trustedRelays` getter, provenance hydration/persistence, kind-5 author check |
| `app/utils/contributions.js`                 | `applyDeletions()` — applies kind 5 deletions with the NIP-09 author rule                                                                                  |
| `app/services/settings.js`                   | `nostrTrustedRelays` setting (null = required relays only)                                                                                                 |
| `app/components/app-menu/settings/nostr.gjs` | Per-relay shield toggle in read-relay list                                                                                                                 |
| `app/components/place-details.gjs`           | Hidden-content reveal link in meta section                                                                                                                 |
| `app/utils/nostr.js`                         | `relayUrlMatches()` normalization/matching helper                                                                                                          |
| `app/utils/icons.js`                         | `shield` icon used for trusted state                                                                                                                       |
| `app/styles/app.css`                         | `.btn-trust-relay` styles in relay settings                                                                                                                |

## Extending the Feature

- **Add kind 30360 reviews:** Add `30360` to `TRUSTED_CONTENT_KINDS` in `app/services/nostr-data.js`. Reuse `partitionByTrust` in the reviews timeline.
- **Followee trust:** Extend `isTrustedEvent()` to also check `event.pubkey` against a contact/follow list.
- **Spam eviction from cache:** Provenance data already supports this; future work can purge cached events from `nostr-idb` if they only appear on relays marked untrusted.
- **Provenance UI:** The stored `eventId → relayUrls` map can power a "Seen on these relays" tooltip or details pane.

## Known Limitations / Future Work

- The kind-5 author map (`_eventAuthors`) is capped at `MAX_TRACKED_EVENT_AUTHORS` (10,000) with FIFO/LRU eviction; an evicted entry just makes a later deletion's authorship unverifiable, which is treated as no-match (fail-safe).
- Provenance store is currently unbounded; add LRU/TTL cleanup.
- Untrusting a relay hides its content immediately, but does not purge the `nostr-idb` event cache.
- Relay settings UI is currently the only way to manage trust; no global "trust all" toggle.
