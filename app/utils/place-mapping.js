import { getLocalizedName } from './osm';

export function mapToStorageSchema(place) {
  return {
    title: place.title || getLocalizedName(place.osmTags, 'Untitled Place'),
    lat: place.lat,
    lon: place.lon,
    tags: [],
    url: place.osmTags?.website,
    osmId: String(place.osmId || place.id),
    osmType: place.osmType,
    osmTags: place.osmTags || {},
    description: place.description,
  };
}

// Strips the fields a saved bookmark adds, plus the fields only the user can
// change (title and notes), so a place whose bookmark was just deleted renders
// like the bare OSM place it came from instead of keeping the user's own data.
export function revertToUnsavedPlace(place) {
  if (!place) return place;

  return {
    ...place,
    id: undefined,
    createdAt: undefined,
    geohash: undefined,
    title: undefined,
    description: undefined,
  };
}

// Search results are a snapshot. Swaps the saved places in them for their
// current version, and drops the user's own places that are gone.
export function withCurrentPlaces(places, storage) {
  return places
    .map((place) => {
      if (!place.createdAt) return place;
      return storage.findPlaceById(place.id) || revertToUnsavedPlace(place);
    })
    .filter((place) => place.id || place.osmId);
}
