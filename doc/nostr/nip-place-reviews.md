# NIP-XX: Place Reviews

`draft` `optional`

## Abstract

This NIP defines a standardized event format for decentralized place reviews using Nostr. Reviews are tied to real-world locations (e.g., OpenStreetMap POIs) via tags, and include structured, multi-aspect ratings, a binary recommendation signal, and optional contextual metadata.

The design prioritizes:

- Small event size
- Interoperability across clients
- Flexibility for different place types
- Efficient geospatial querying using geohashes

## Event Kind

`kind: 30360`

## Tags

Additional tags MAY be included by clients but are not defined by this specification.

This NIP reuses and builds upon existing Nostr tag conventions:

- `i` tag: see [NIP-73](73.md) (External Content IDs). This NIP defines the `osm:<type>:<id>` scheme, extending NIP-73's external content ids; it is proposed for inclusion in NIP-73.
- `g` tag: first defined in [NIP-52](52.md) (calendar events) and reused by [NIP-99](99.md) (classified listings) and [NIP-CC](CC.md) (geocaching).

Where conflicts arise, this NIP specifies the behavior for review events.

### Required

#### `d` — Review Identifier

Kind 30360 is an addressable event and MUST include a `d` tag. The `d` value MUST equal the `i` tag value, so the addressable coordinate is `30360:<pubkey>:<i>`. This gives exactly one review per (author, place): republishing replaces the author's previous review.

#### `i` — Entity Identifier

Identifies the reviewed place using an external content identifier (see [NIP-73](73.md)). This NIP defines the `osm:<type>:<id>` scheme, extending NIP-73's external content ids; it is proposed for inclusion in NIP-73. OpenStreetMap data is the default:

```json
["i", "osm:<type>:<id>"]
```

Requirements:

- For OSM POIs, `<type>` MUST be one of: `node`, `way`, `relation`. OSM element ids are unique only within a type (`node 123` ≠ `way 123`), which is why `<type>` is required.
- An event has exactly one `i` tag.

Examples:

```json
["i", "osm:node:123456"]
["i", "osm:way:987654"]
```

### Geospatial Tags

#### `g` — Geohash

The `g` tag was first defined in [NIP-52](52.md) (calendar events) and has since been reused by [NIP-99](99.md) (classified listings) and [NIP-CC](CC.md) (geocaching). This NIP reuses `g` for spatial indexing of reviews.

Events MUST include at least one high-precision geohash (length ≥ 9). Clients SHOULD include geohashes at multiple resolutions:

- length 4 — coarse (city-scale discovery)
- length 6 — medium (default query level, ~1 km)
- length 7 — fine (neighborhood, ~150 m)
- length 9 — high precision (~5 m, the required minimum)

Example:

```json
[
  ["g", "thrr"],
  ["g", "thrrn5"],
  ["g", "thrrn5k"],
  ["g", "thrrn5kxy"]
]
```

## Querying

Single-item tags are filterable per [NIP-01](01.md).

**All reviews for a place.** Filter by kind 30360 and `#i` with the full identifier:

```json
{ "kinds": [30360], "#i": ["osm:node:123456"] }
```

This does not require geohash tags.

**Spatial discovery.** Filter by kind 30360 and `#g`:

```json
{ "kinds": [30360], "#g": ["thrrn4", "thrrn5", "thrrn6", "thrrn7"] }
```

Clients SHOULD query a single geohash precision level per request, MAY include multiple geohash values to cover a bounding box, SHOULD limit values per query (e.g., ≤ 30), and MAY reduce precision or split queries when necessary.

Relays MAY not index arbitrary tags; clients SHOULD NOT assume all relays serve `#i`/`#g` queries for this kind.

## Content (JSON)

The event `content` MUST be valid JSON matching the following schema.

### Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["version", "ratings"],
  "additionalProperties": false,
  "properties": {
    "version": {
      "type": "integer",
      "const": 1
    },
    "ratings": {
      "type": "object",
      "required": ["quality"],
      "additionalProperties": false,
      "properties": {
        "quality": { "$ref": "#/$defs/score" },
        "value": { "$ref": "#/$defs/score" },
        "experience": { "$ref": "#/$defs/score" },
        "accessibility": { "$ref": "#/$defs/score" },
        "aspects": {
          "type": "object",
          "minProperties": 1,
          "maxProperties": 20,
          "additionalProperties": { "$ref": "#/$defs/score" },
          "propertyNames": {
            "pattern": "^[a-z][a-z0-9_]{1,31}$"
          }
        }
      }
    },
    "recommend": {
      "type": "boolean"
    },
    "familiarity": {
      "type": "string",
      "enum": ["low", "medium", "high"],
      "description": "User familiarity: low = first visit; medium = occasional; high = frequent"
    },
    "context": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "visited_at": {
          "type": "integer",
          "minimum": 0
        },
        "duration_minutes": {
          "type": "integer",
          "minimum": 0,
          "maximum": 1440
        },
        "party_size": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100
        }
      }
    },
    "review": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "text": {
          "type": "string",
          "maxLength": 1000
        },
        "language": {
          "type": "string",
          "pattern": "^[a-z]{2}(-[A-Z]{2})?$"
        }
      }
    }
  },
  "$defs": {
    "score": {
      "type": "integer",
      "minimum": 1,
      "maximum": 10
    }
  }
}
```

## Example

### Restaurant Review Event

#### Tags

```json
[
  ["d", "osm:node:123456"],
  ["i", "osm:node:123456"],
  ["g", "thrr"],
  ["g", "thrrn5"],
  ["g", "thrrn5k"],
  ["g", "thrrn5kxy"]
]
```

#### Content

```json
{
  "version": 1,
  "ratings": {
    "quality": 9,
    "value": 8,
    "experience": 9,
    "accessibility": 7,
    "aspects": {
      "food": 9,
      "service": 6,
      "ambience": 8,
      "wait_time": 5
    }
  },
  "recommend": true,
  "familiarity": "medium",
  "context": {
    "visited_at": 1713200000,
    "duration_minutes": 90,
    "party_size": 2
  },
  "review": {
    "text": "Excellent food with bold flavors. Service was a bit slow, but the atmosphere made up for it.",
    "language": "en"
  }
}
```

## Updates and Deletion

Kind 30360 is addressable, so republishing replaces the author's previous review in full; there are no partial updates. To delete a review, publish a [NIP-09](09.md) deletion request (kind 5) with an `a` tag referencing the review's address (`30360:<pubkey>:<i>`).

## Semantics

### Ratings

- Scores are integers from 1 to 10
- `quality` is required and represents the core evaluation of the place
- Other fields are optional and context-dependent

### Aspects

- Free-form keys allow domain-specific ratings
- Clients MAY define and interpret aspect keys
- Clients SHOULD reuse commonly established aspect keys where possible

## Recommendation Signal

The `recommend` field represents a binary verdict:

- `true` → user recommends the place
- `false` → user does not recommend the place

Clients SHOULD strongly encourage users to provide this value.

## Familiarity

Represents user familiarity with the place:

- `low` → first visit or limited exposure
- `medium` → occasional visits
- `high` → frequent or expert-level familiarity

Clients MAY use this signal for weighting during aggregation.

## Context

Optional metadata about the visit.

- `visited_at` is a Unix timestamp
- `duration_minutes` represents time spent
- `party_size` indicates group size

## Interoperability

This specification defines a content payload only.

- In Nostr: place identity is conveyed via tags
- In other protocols (e.g., ActivityPub, AT Protocol): identity MUST be mapped to the equivalent field (e.g., `object`)

Content payloads SHOULD NOT include place identifiers.

## Rationale

### Kind 30360

Pairs with kind 360 (Place Photos and Videos). Easy to remember as a 360-degree review of all aspects of a place.

### Spatial Indexing and the `geo:` Identifier

`g` is used for spatial indexing; the `geo:` identifier form of NIP-73 is not used in `i`, which identifies the entity (`osm:<type>:<id>`), not a location.

### No Place Field in Content

Avoids duplication and inconsistency with tags.

### Multi-Aspect Ratings

Separates concerns (e.g., quality vs service), improving signal quality.

### Recommendation vs Score

Binary recommendation avoids averaging pitfalls and improves ranking.

### Familiarity

Provides a human-friendly proxy for confidence without requiring numeric input.

### Geohash Strategy

Multiple resolutions balance:

- efficient querying
- small event size
- early-stage discoverability

## Future Work

- Standardized aspect vocabularies
- Reputation and weighting models
- Indexing/aggregation services
- Cross-protocol mappings

## Security Considerations

- Clients SHOULD validate all input
- Malicious or spam reviews may require external moderation or reputation systems
