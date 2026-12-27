import Service, { service } from '@ember/service';
import { getDistance } from '../utils/geo';

// Radius (in meters) of a "nearby" search. Matches the historical 50 m used by
// map-click searches.
export const NEARBY_RADIUS_METERS = 50;

// Wider radius used as a single fallback when a photo-derived nearby search is
// too thin to offer a useful choice.
export const WIDER_NEARBY_RADIUS_METERS = 250;

/**
 * Spatial "nearby" search shared by map-click searches and the photo-first
 * contribution flow: OSM POIs within a radius, merged with locally saved places
 * and sorted by distance from the search centre.
 */
export default class NearbySearchService extends Service {
  @service osm;
  @service storage;

  /**
   * @param {number} lat
   * @param {number} lon
   * @param {object} [options]
   * @param {number} [options.radius] Search radius in meters
   * @returns {Promise<Array<object>>} Places with an added `_distance`
   */
  async perform(lat, lon, { radius = NEARBY_RADIUS_METERS } = {}) {
    const pois = await this.osm.getNearbyPois(lat, lon, radius);

    // Merge places the user already saved inside the radius, de-duplicated
    // against OSM results by OSM id or internal id.
    const localMatches = this.storage.savedPlaces.filter(
      (p) => getDistance(lat, lon, p.lat, p.lon) <= radius
    );
    localMatches.forEach((local) => {
      const exists = pois.find(
        (poi) =>
          (local.osmId && poi.osmId === local.osmId) ||
          (poi.id && poi.id === local.id)
      );
      if (!exists) pois.push(local);
    });

    return pois
      .map((p) => ({
        ...p,
        _distance: getDistance(lat, lon, p.lat, p.lon),
      }))
      .sort((a, b) => a._distance - b._distance);
  }

  /**
   * Runs a nearby search and widens it once when the first pass has fewer than
   * `minResults` places. Used for photo-derived searches, where the exact spot
   * a photo was taken can be too tight a radius (a plaza, a beach, a park).
   *
   * If the wider lookup fails, the first (valid) results are kept rather than
   * replacing them with an error.
   *
   * @param {number} lat
   * @param {number} lon
   * @param {object} [options]
   * @param {number} [options.minResults]
   * @returns {Promise<Array<object>>}
   */
  async performWidening(lat, lon, { minResults = 3 } = {}) {
    const results = await this.perform(lat, lon);
    if (results.length >= minResults) return results;

    try {
      const wider = await this.perform(lat, lon, {
        radius: WIDER_NEARBY_RADIUS_METERS,
      });
      return wider.length > results.length ? wider : results;
    } catch {
      // Keep whatever the first (narrow) pass found.
      return results;
    }
  }
}
