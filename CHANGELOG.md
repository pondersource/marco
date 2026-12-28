# Changelog

All notable changes to Marco are documented here. The format follows
[Keep a Changelog], and versions use [SemVer], tagged as `vMAJOR.MINOR.PATCH`
(for example `v1.41.0`).

These notes are the only place release notes are written. The shared release
toolkit (`tools/release`, a pinned submodule) generates the Gitea release body
from this file and ngit extracts the same section for the Nostr (NIP-82)
release. Do not edit release notes in the forge or on Nostr.

[Keep a Changelog]: https://keepachangelog.com/en/1.1.0/
[SemVer]: https://semver.org/spec/v2.0.0.html

## [Unreleased]

### Added

- Open a public profile from an avatar in Activity to browse that user's
  photo contributions and visit the places they shared.
- My Contributions and public profiles now show the total number of distinct
  places and photos in the contribution list.
- Home and Explore now show up to five consecutive photo contributions per
  person, then summarize the remaining photos and distinct places with a
  link to their profile. Incoming zaps stay visible.

### Fixed

- Opening a link to a new place no longer crashes before the map is drawn.

## [1.45.0] - 2026-12-27

### Added

- The known-place photo upload dialog now accepts several photos at once
  (picker or drag & drop) and publishes each one independently. Photos are
  prepared and uploaded in the background as they are added, and a scrollable
  thumbnail filmstrip shows each one's progress, failure and published state,
  with keyboard navigation and the selected photo's position shown over the
  preview. Description, category and capture date are edited per photo.
  Publishing runs one kind 360 event at a time and auto-advances to the next
  photo, with per-photo inline errors, targeted "Retry Upload"/"Retry
  Publishing"/"Skip for now" recovery and a count-aware discard confirmation
  that cleans up unpublished uploads without deleting media a published or
  unconfirmed event still references.
- Nearby search now finds named natural and place features (beaches, islands,
  viewpoints, localities) instead of only shops, amenities and similar
  categories.

### Fixed

- Selecting a search result while adding a photo now keeps the selected place
  in view instead of moving the map back to the photo marker.

## [1.44.0] - 2026-12-27

### Added

- Pick a photo from the header (camera icon) or drop one directly onto the
  desktop map. Marco reads its GPS location on-device, moves the map to
  it, drops a temporary camera marker and runs a nearby search. The photo is
  kept in a compact panel above the results; opening a place swaps the "Add a
  photo" link for that panel, and "Add photo here" opens the existing upload
  form with the photo, capture date, description and suggested tags already
  filled in. Photos without GPS keep the normal manual search flow. Both entry
  points only appear while a Nostr identity is connected.

### Fixed

- Deleted place photos no longer reappear in My Contributions, the Activity
  feed, or briefly in a place gallery after a reload: kind 5 deletion events
  are persisted and replayed before cached photos are read, and deleted photos
  are evicted from the local event cache and filtered out of the Activity feed.
- The mobile bottom-sheet acceptance test no longer races the sheet's
  animation-frame settle, which made the test suite fail intermittently.
- Nearby searches now accept coordinates on the equator or prime meridian
  instead of silently rejecting them (the `0` latitude/longitude checks used
  truthiness). The same fix covers photo search results, the selected pin, map
  bookmarks and the geo/OSM links in place details.
- Picking another photo from the header re-runs the nearby search even on the
  same route, and a stale `selected` place can no longer hijack it.
- Removing a photo in the upload form now also clears the pending contribution
  and its initial file, so the photo cannot reappear when the form is reopened.
  Publishing clears it too.
- A failed search now offers a Retry action, and a failed wider nearby lookup
  keeps the first results instead of discarding them.

## [1.43.0] - 2026-12-26

### Added

- Prefill the photo upload form's description from a photo's embedded title or
  caption metadata (EXIF, XMP or IPTC) when available. The prefilled text stays
  editable and is never replaced over text you already entered.

### Fixed

- On mobile, selecting a place from a fully expanded search results sheet (or
  any open sheet) no longer leaves the marker behind the header: the map waits
  for the place sheet to settle and centers the marker in the visible area
  instead of animating to a stale sheet height.

## [1.42.0] - 2026-12-25

### Changed

- Rename the description field in the saved-place form to "Notes", with the
  placeholder "Personal notes for this place", to make clear it holds your own
  notes rather than an OpenStreetMap description.

### Fixed

- When creating a new place on a rotated map, the map no longer slides away
  from under the crosshair instead of settling on the chosen spot.
- Show only the photographer's name for Wikipedia photos whose Commons author
  field is a custom template: the prose warnings and boilerplate links that such
  templates embed no longer leak into the photo credit.
- Removing a saved place no longer leaves its personal notes (or a custom title)
  on screen: the reverted place now renders like a fresh OpenStreetMap result.
- Show "Unknown" instead of a placeholder name for Wikipedia photos whose
  Commons author is a red-linked single-character account (for example the
  `{{U|X}}` on File:Rosenheim, X, aufgehellt.jpeg).
- Render a photo's BlurHash placeholder at the photo's own aspect ratio, so a
  portrait photo no longer shows a stretched, landscape blur while the full
  image loads in the gallery.

## [1.41.0] - 2026-12-21

### Added

- Record when a place photo was taken: the upload form offers an optional
  "Date taken" field, prefilled from EXIF when the photo was taken on an
  earlier day, and the gallery sorts and shows capture dates, so a photo
  uploaded years later no longer looks new.
- Pinch the gallery photo to magnify the photo itself instead of the whole app,
  pan it with one finger, and tap to reset.
- Show a place's Wikipedia article photos in its photo gallery, after the
  user's own photos, with their author, capture date and license. Only
  photographs of the place itself, from the linked article's lead images, are
  used; every photo now also shows its description below the image.
- Handle relays that require authentication: when a relay refuses a write with
  `auth-required`, Marco now signs a NIP-42 event through the user's signer and
  retries, remembering the outcome per relay and account. Write Relays in the
  settings shows each relay's auth state, and can authenticate or retry a
  denied relay on demand.

### Changed

- The map controls are now large circular buttons, sized from a single
  `--map-control-size` variable, with a permanent attribution credit and a
  proper minus on the zoom-out button; on mobile they match the profile
  button's size.
- Adding an unsaved place to a list now saves the place first and adds it in
  one step. Concurrent writes are serialized and deduplicated, so a place is
  created once and list edits cannot overwrite each other; a failed list write
  keeps the saved place and reports the error.
- Show the specific water body type instead of "Water", so a lake reads "Lake"
  and a reservoir "Reservoir"; water bodies also get the water pin icon instead
  of the default marker.

### Fixed

- Opening a place through a deep link and uploading a photo no longer leaves
  the gallery stale: loading the profile no longer tears down the place's live
  photo subscriptions.

### Documentation

- The place photos NIP now specifies `captured_at` — Unix seconds as a string,
  with an optional `day`/`second` precision element (omitted means an exact
  instant) — replacing its former Future Work entry; photos already published
  under the earlier `taken_at` name still read.
- The place photos NIP now recommends media and thumbnail dimensions (1920 px
  and 350 px on the longest edge) as SHOULD-level targets rather than leaving
  each client to guess.
