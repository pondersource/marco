# NIP-XX: Place Photos and Videos

`draft` `optional`

## Abstract

This NIP defines a standardized event format for sharing photos and videos tied to specific real-world locations (e.g., OpenStreetMap POIs). Each event carries exactly one media item.

While [NIP-68](68.md) (Picture-first feeds) caters to general visual feeds, this NIP specifically targets map-based applications, travel logs, and location directories by mandating a strict entity identifier (`i` tag) and spatial indexing (`g` tag).

## Event Kind

`kind: 360`

## Content

The `.content` MUST be either empty or exactly the primary media `url`. Authors are encouraged to leave it empty so that photos do not surface out of context in generic feeds. Detailed place descriptions belong in a separate place-review event (a forthcoming Place Reviews NIP; not yet published). If `.content` is not empty, it MUST equal the primary `url` in the `imeta` tag.

## Tags

This NIP reuses existing Nostr tags to link media (image or video, per the `m` tag) to places and provide inline metadata.

### Required Tags

#### 1. `i` — Entity Identifier

Identifies the exact place using an external content identifier (see [NIP-73](73.md)), whose `osm:<type>:<id>` scheme this NIP uses. OpenStreetMap data is the default:

```json
["i", "osm:node:123456"]
```

- For OSM POIs, `<type>` MUST be one of: `node`, `way`, `relation`. OSM element ids are unique only within a type (`node 123` ≠ `way 123`), which is why `<type>` is required.
- An event has exactly one `i` tag. A media item depicting multiple identifiable places uses the primary subject; this NIP does not define additional `i` tags.

#### 2. `g` — Geohash

The `g` tag was first defined in [NIP-52](52.md) (calendar events) and has since been reused by [NIP-99](99.md) (classified listings) and [NIP-CC](CC.md) (geocaching). This NIP reuses `g` for spatial indexing of place media.

This NIP adds the following requirements: events MUST include at least one high-precision geohash (length ≥ 9), and clients SHOULD include geohashes at multiple resolutions:

- length 4 — coarse (city-scale discovery)
- length 6 — medium (default query level, ~1 km)
- length 7 — fine (neighborhood, ~150 m)
- length 9 — high precision (~5 m, the required minimum)

```json
[
  ["g", "thrr"],
  ["g", "thrrn5"],
  ["g", "thrrn5k"],
  ["g", "thrrn5kxy"]
]
```

#### 3. `imeta` — Inline Media Metadata

An event MUST contain exactly one `imeta` tag representing a single media item. Field definitions are per [NIP-92](92.md) and [NIP-94](94.md).

Clients SHOULD include `alt` (accessibility description — also the media's description/caption, see below), `dim` (dimensions), `m` (MIME type, image or video), `x` (SHA-256 of the media, see below), `thumb` (URL to a smaller thumbnail image), and `blurhash` where possible. Clients MAY also include `fallback` URLs if the media is mirrored.

Media SHOULD be sized per Recommended Media Dimensions: a 1920 px primary and a 350 px `thumb`. `thumb` is a smaller derived image sharing the primary's aspect ratio ([NIP-94](94.md)), and `dim` describes the primary only.

`alt` serves as the description of the media (not only accessibility text); clients SHOULD prompt authors for it and MAY display it as the media's caption. Since `.content` cannot carry a caption, `alt` is the only description channel for a kind 360 item. A generic or empty `alt` is little better than none.

Authors MAY set `.content` to the primary `url` so that clients which do not parse `imeta` can still render the media (see Content).

```json
[
  "imeta",
  "url https://blossom.example.com/8e2e28a503fa37482de5b0959ee38b2bb4de4e0a752db24c568981c2ab410260.jpg",
  "m image/jpeg",
  "x 8e2e28a503fa37482de5b0959ee38b2bb4de4e0a752db24c568981c2ab410260",
  "dim 1440x1920",
  "alt A steaming bowl of ramen on a wooden table at the restaurant.",
  "fallback https://mirror.example.com/8e2e28a503fa37482de5b0959ee38b2bb4de4e0a752db24c568981c2ab410260.jpg",
  "thumb https://example.com/7a1f592f6ea8e932b1de9568285b01851e4cf708466b0a03010b91e92c6c8135.jpg",
  "blurhash eVF$^OI:${M{o#*0-nNFxakD-?xVM}WEWB%iNKxvR-oetmo#R-aen$"
]
```

Clients MAY additionally include a top-level `["m", "<mime>"]` tag for `#m` filtering (e.g., photo-only vs video-capable clients). If present, it MUST equal the `imeta`'s `m` value.

**Video.** A kind 360 video is a moving record of a place's appearance — layout, size, and surroundings — serving the same purpose as a photo, for place documentation. It is not short-form or social video content. [NIP-71](71.md) is referenced solely for its `imeta` field definitions: kind 360 videos MAY include NIP-71's video-specific `imeta` fields (`duration`, `bitrate`, `waveform`, `image` preview, `l`/`ov` audio tracks; as applicable). Because an event contains exactly one `imeta` tag, a kind 360 video is single-representation: one URL, no resolution ladders, no multiple audio tracks.

### Optional Tags

- `t`: Hashtags for categorization (e.g., `["t", "food"]`, `["t", "architecture"]`).
- `content-warning`: Optional reason as defined in [NIP-36](36.md); clients MAY hide the media until the user acts. Example: `["content-warning", "nudity"]`.
- `x`: Media hashes. See below.
- `captured_at`: Capture time. See below.

For kind 360, the warning applies to the media (rendering), not `.content`: clients SHOULD hide or blur the media (e.g., via the `blurhash` placeholder) until the user acts.

#### `x` — Media Hashes

Each top-level `x` tag carries the SHA-256 of one distinct file the event references, as 64 lowercase hex characters. There MUST NOT be duplicate `x` values.

```json
[
  ["x", "a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61"],
  ["x", "c5a528e20235e16cc1c18090b8f04179de76288ea4e410b0fcb8d1487e416a2d"]
]
```

The first value above is the primary media's hash; the second is its thumbnail's. The primary's hash SHOULD also appear inside `imeta` (NIP-92) and SHOULD be listed first, but the `imeta` `x` is what identifies the primary — clients MUST NOT infer roles from tag order. If the `imeta` `x` field is present and the event has any top-level `x` tags, one of them MUST equal it. Clients that know a hash (e.g. their own uploads, where the host returns the SHA-256) SHOULD include it; clients that only have a URL and cannot hash the file MAY omit it, and MUST NOT be required to fetch media in order to publish.

Each hash is of the bytes served at the corresponding URL: the primary at `imeta`'s `url` (or a `fallback` URL), derived images at their `imeta` URLs (`thumb`, and NIP-71 `image` previews). If a host serves a transformed file, the hash is of the bytes it serves; the pre-transformation hash MAY be carried as NIP-94's `ox` inside `imeta` (there is no top-level `ox`). `fallback` URLs serve the same bytes as `url` and get no extra `x`; hashes of files the event does not reference MUST NOT be included. See Querying for `#x` filters; [NIP-94](94.md) defines the tag, while the 64-character lowercase-hex format is this NIP's requirement (relay tag matching is exact-string per [NIP-01](01.md)).

#### `captured_at` — Capture Time

Records when the media was captured, which may be well before the event was published (for example, when backfilling old photos). Events are immutable, so `created_at` is effectively the publication time and cannot carry this.

The value is a decimal Unix timestamp in seconds, carried as a string like every other tag value. An optional second value marks its precision — `day` or `second`; when omitted, the timestamp is an exact instant (`second`):

```json
["captured_at", "1655164800", "day"]
```

- An event MUST NOT contain more than one `captured_at` tag. If several are present, clients MAY use the first.
- `captured_at` MUST NOT be required; clients MUST NOT reject events without it.
- Clients MUST NOT publish `captured_at` without the author's explicit consent, and MUST offer the author the option to change or remove it. A value read from media metadata (e.g. EXIF `DateTimeOriginal`) MUST NOT be published silently.
- A `day` value MUST be 00:00:00 UTC of the capture date; consumers MUST NOT treat it as an exact capture time (see Rendering).
- The timestamp MAY be negative for media predating the Unix epoch. Clients SHOULD ignore implausible values (e.g. dates in the future) and fall back to `created_at`.
- `captured_at` is a multi-character tag, so relays are not expected to index it; see Querying.

## Recommended Media Dimensions

NIP-92 and NIP-94 define `dim`, `thumb` and `blurhash` but leave their sizes open, so clients pick arbitrary values for the primary image and its `thumb`. The targets below are what map and gallery UIs actually display, and give clients, indexers and agents a predictable size to produce and expect. They are recommendations, not requirements: a client that cannot produce them does not violate this NIP.

| Field           | Longest edge | Target            |
| --------------- | ------------ | ----------------- |
| primary (`url`) | 1920 px      | SHOULD be 1920 px |
| `thumb`         | 350 px       | SHOULD be 350 px  |

"Longest edge" is the larger of width and height: a 4:3 photo is `1920x1440`, a portrait one `1440x1920`.

- The primary SHOULD be 1920 px on the longest edge. Marco publishes exactly 1920 px at JPEG quality 0.85 (typically ~300-700 KB); much larger files cost upload, storage and relay bandwidth without a visible gain at typical viewing sizes.
- `thumb` SHOULD be 350 px on the longest edge. Marco publishes exactly 350 px at JPEG quality 0.9 (typically ~30-60 KB), enough for grid and list tiles at high pixel density.
- `thumb` SHOULD be a distinct, smaller derived image — not the primary file re-served — and SHOULD keep the primary's aspect ratio, per [NIP-94](94.md).
- `dim` describes the primary media only. Since `thumb` shares its aspect ratio, clients can derive the thumbnail's dimensions from `dim` and reserve layout space before the image loads.
- Clients SHOULD NOT upscale to reach these sizes. A smaller source SHOULD be published as-is, and `thumb` MAY be omitted when the primary is already thumbnail-sized.
- `blurhash`, when included, is a placeholder, so encoding it from a downscale (e.g. ≤ 64 px longest edge, `4x3` components) is sufficient; clients need only decode it at a few dozen pixels (Marco renders `32x18`).
- For video, the NIP-71 `image` preview SHOULD follow the thumbnail target above, and the video SHOULD be 1920 px on the longest edge (1080p).

## Querying

Single-item tags are filterable per [NIP-01](01.md).

**All media for a place.** Filter by kind 360 and `#i` with the full identifier:

```json
{ "kinds": [360], "#i": ["osm:node:123456"] }
```

This returns every media item for the place regardless of geohash presence or precision, and does not require geohash tags.

**Events for a blob.** Filter by kind 360 and `#x` with the media's SHA-256:

```json
{
  "kinds": [360],
  "#x": ["a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61"]
}
```

Dropping `kinds` finds the same blob across other event kinds that use `x` (e.g. 20, 1063). A match may indicate the blob is the event's thumbnail or preview rather than its primary media.

**Spatial discovery.** Filter by kind 360 and `#g`:

```json
{ "kinds": [360], "#g": ["thrrn4", "thrrn5", "thrrn6", "thrrn7"] }
```

Clients SHOULD query a single geohash precision level per request, MAY include multiple geohash values to cover a bounding box, SHOULD limit values per query (e.g., ≤ 30), and MAY reduce precision or split queries when necessary.

Relays MAY not index arbitrary tags; clients SHOULD NOT assume all relays serve `#i`/`#g`/`#x` queries for this kind.

`captured_at` is a multi-character tag and is not indexed by default, so `#captured_at` filters are not portable; it is meant for display, not discovery.

## Client Behavior

**Publishing.** Clients MUST NOT publish events that violate the required tags, the `x`/`m` tag invariants, or the content rule above. When a client generates a thumbnail or resizes media, it SHOULD follow Recommended Media Dimensions.

**Parsing.** Clients SHOULD tolerate missing optional fields and unknown tags, and MAY use the first `imeta` if multiple are present. An event whose `imeta` lacks a `url` has no renderable media. `x` tags are optional; clients MUST NOT require them. The `imeta` `x` value, when present, identifies the primary media's hash. If the `imeta` `x` is present and top-level `x` tags exist but none equals it, clients SHOULD treat the event's hashes as untrusted for verification. With more than one top-level `x`, clients MUST NOT assume which value belongs to the primary media; a fetched file (media, thumbnail, preview) MAY instead be verified by hashing its bytes and testing membership in the `x` values. Clients MAY associate every top-level `x` with the event for blob indexing and lifecycle (e.g. Blossom garbage collection). If the `i` element cannot be resolved (e.g., a deleted OSM element), clients MAY fall back to the `g` geohash for placement, or skip the event. `captured_at` is optional; when present and plausible, clients SHOULD use it in place of `created_at` as the media's capture time.

**Deletion.** When deleting a kind 360 event, clients MAY delete the blobs it references — every top-level `x` hash (for legacy events without `x`, hashes extracted from URLs) — from the author's blob servers ([NIP-B7](B7.md)). Blobs are content-addressed and may be referenced by other events; clients SHOULD first check that a hash is no longer referenced (e.g. an `#x` query) before deleting it.

**Rendering.** Clients MAY skip media they cannot render, SHOULD honor `content-warning` (media, not `.content` — see above), and SHOULD use `thumb`/`blurhash` placeholders while loading. Relays: see Querying for the `#i`/`#g`/`#x` indexing caveat. When a plausible `captured_at` is present, clients SHOULD show it as when the media was taken; a `day` value SHOULD be rendered as a calendar date in UTC, never as a time of day.

## Example Event

```json
{
  "id": "<32-bytes hex>",
  "pubkey": "<32-bytes hex>",
  "created_at": 1713205000,
  "kind": 360,
  "content": "",
  "tags": [
    ["i", "osm:node:987654321"],
    ["g", "xn0m"],
    ["g", "xn0m7h"],
    ["g", "xn0m7hw"],
    ["g", "xn0m7hwkq"],
    ["captured_at", "1655164800", "day"],
    [
      "imeta",
      "url https://blossom.example.com/a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61.jpg",
      "m image/jpeg",
      "x a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61",
      "dim 1920x1920",
      "alt A close-up of spicy miso ramen with chashu pork, soft boiled egg, and scallions.",
      "fallback https://mirror.example.com/a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61.jpg",
      "thumb https://example.com/c5a528e20235e16cc1c18090b8f04179de76288ea4e410b0fcb8d1487e416a2d.jpg",
      "blurhash UHI=0o~q4T-o~q%MozM{x]t7RjRPt7oKkCWB"
    ],
    ["x", "a9c84e183789a74288b8e05d04cc61230e74f386925a953e6b29f957e8cc3a61"],
    ["x", "c5a528e20235e16cc1c18090b8f04179de76288ea4e410b0fcb8d1487e416a2d"],
    ["t", "ramen"],
    ["t", "food"]
  ]
}
```

## Rationale

### Kind 360

Easy to remember as a figurative 360-degree view of places: media giving a comprehensive impression of a place.

### Why not use NIP-68 (Picture-first feeds)?

NIP-68 is designed for general-purpose social feeds (like Instagram). Place media require strict guarantees about what entity is being depicted to be useful for map clients, directories, and review aggregators. By mandating the `i` tag for place linking and the `g` tag for spatial querying, this kind ensures interoperability for geospatial applications without cluttering general picture feeds with everyday place images and videos (footage of what a place looks like — not social or short-form video content).

### Spatial Indexing and the `geo:` Identifier

`g` is used for spatial indexing; the `geo:` identifier form of NIP-73 is not used in `i`, which identifies the entity (`osm:<type>:<id>`), not a location.

### External Content Identifier (`osm:`)

The `osm:<type>:<id>` scheme is defined by [NIP-73](73.md) (External Content IDs). OSM identifiers reference a live database: elements may be moved, retyped, or deleted, so a referenced element can change or disappear. This is why the `g` geohash is also required — it keeps media discoverable and placeable even if the identifier later becomes stale.

### Separation from Place Reviews

Place Reviews (kind 30360) is a work-in-progress companion NIP, not yet published; when it is, reviews and media will interoperate as follows. Reviews and media have different lifecycles and data models. A user might upload 10 photos of a park without writing a review, or write a detailed review without attaching photos. Keeping them as separate events allows clients to query `imeta` attachments for a specific `i` tag to quickly build a media gallery for a place, regardless of whether a review was attached.

### Queryable Media Hashes (`x`)

Blob stores address files by SHA-256, and relays index single-letter tags, but a hash nested only inside `imeta` cannot be filtered on. [NIP-71](71.md) puts the hash in `imeta` alone, which voids queryability of the file; [NIP-68](68.md) puts it at the top level for exactly this reason, and this NIP follows that pattern. Kind 360 carries exactly one media item, so the `imeta` `x` — never tag order — identifies the primary hash among the event's `x` values; the rest are derived images. Including them means `#x` lookups and deletion flows see every blob the event references, not just the primary — NIP-68 lists one top-level `x` per displayed image for the same reason.

The payoff is cross-kind and cross-client: `{"#x": ["<hash>"]}` answers "which events reference this blob?" for clients, media-management UIs (e.g. Blossom blob browsers) and indexers/crawlers, and lets downloaders find mirrors and verify bytes without parsing the URL. Keeping `x` also inside `imeta` serves NIP-92-only readers, which never see top-level tags.

### Single Media Item per Event

Restricting events to a single `imeta` attachment (one media item per event) is an intentional design choice. Batching media into a single event forces all engagement (likes, zaps) to apply to the entire batch, rendering granular tagging and sorting impossible. Single-item events enable per-item engagement, fine-grained categorization (e.g., tagging one photo as "food" and another as "menu"), and richer sorting algorithms based on individual item popularity.

### Media Dimensions

NIP-92 and NIP-94 describe the _fields_ for `dim`, `thumb` and `blurhash` but not the _sizes_ to produce. Without a target, clients tend to err in one of two directions: publishing multi-megapixel originals (slow map loads, high relay and storage bandwidth) or 200 px thumbs that look soft wherever they are shown. Map and gallery UIs in particular render many thumbnails at once, so predictable thumbnail sizing matters more here than in a single-photo feed.

350 px is roughly twice a typical grid tile (~175 px), and 1920 px matches common desktop and lightbox widths and common camera export sizes. The numbers are Marco's production values, chosen as round, broadly useful targets rather than requirements — a client using service-side resizing can hit them without any client-side processing, and a client that cannot is still conformant.

## Security Considerations

- **Unauthenticated place association.** Any key can publish kind 360 media for any place; presence does not imply endorsement by, or connection to, the place or its owner. Media may misrepresent a place (e.g., fake or outdated interior/menu photos).
- **Spam.** Clients SHOULD NOT assume all events are legitimate and SHOULD apply their own moderation/trust mechanisms.
- **Untrusted media.** `url`, `thumb`, and `fallback` point to arbitrary servers; clients SHOULD treat fetched media as untrusted content. Fetching media reveals the viewer's interest in a place to the hosting server.
- **Media metadata.** Uploaded media often carries EXIF metadata; clients SHOULD strip it before uploading. A `captured_at` derived from that metadata is still subject to the consent requirement above.
- **Identifier decay.** Referenced OSM elements may be deleted or retyped; see Client Behavior for parsing fallbacks.
- **Author-asserted hash.** `x` is signed but is not proof of content. Clients SHOULD verify downloaded bytes against it before trusting, re-hosting or treating the media as verified; for large media, verification MAY be lazy/streamed. On mismatch, clients MUST NOT silently substitute other media or drop the event, and SHOULD surface the mismatch to the user.
- **Content fingerprinting.** For files whose URL already embeds the SHA-256 (e.g. Blossom media and thumbnails), `x` discloses nothing new. For other URLs it publishes a content fingerprint that lets relay watchers correlate events referencing identical bytes across hosts or places without fetching the media. This is a verification/convenience trade-off, not a reason to omit `x`.
