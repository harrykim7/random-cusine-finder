// Pure fallback resolver: decides what the results page shows.
// No I/O here, so it is easy to unit test.

export const FEW_EXACT = 3; // below this many exact matches, also show a fallback group
export const WIDER_FACTOR = 2.5;
export const MAX_RADIUS_KM = 25;

/** The second rung of the distance ladder: 2.5x the chosen radius, at most 25 km. */
export function widerRadius(radiusKm) {
  return Math.min(MAX_RADIUS_KM, Math.round(radiusKm * WIDER_FACTOR * 10) / 10);
}

/**
 * Distance ladder:
 *   1. exact cuisine within radiusKm                       -> tier "exact"
 *   2. exact cuisine within widerRadius(radiusKm)           -> tier "exact-wider"
 *   3. first fallback cuisine with results within radiusKm  -> tier "fallback"
 *   4. nothing                                              -> tier "none"
 * With few exact results (tiers 1-2), the first fallback with results is added as `secondary`.
 *
 * @param {object} o
 * @param {string[]} o.cuisines  [exact, ...fallbacks] in priority order
 * @param {number}   o.radiusKm
 * @param {Record<string, object[]>} o.within  places per cuisine within radiusKm (sorted by distance)
 * @param {object[]} [o.wider]  exact-cuisine places within widerRadius(radiusKm), sorted by distance
 */
export function resolve({ cuisines, radiusKm, within, wider = [] }) {
  const [exact, ...fallbacks] = cuisines;
  const exactPlaces = within[exact] ?? [];
  const fallback = fallbacks.find((c) => within[c]?.length);
  const group = (c, places = within[c]) => (c ? { cuisine: c, places } : null);
  const base = { radiusKm, widerKm: widerRadius(radiusKm), nearestKm: null };

  if (exactPlaces.length) {
    return {
      ...base, tier: "exact",
      nearestKm: exactPlaces[0].distanceKm ?? null,
      primary: group(exact),
      secondary: exactPlaces.length < FEW_EXACT ? group(fallback) : null
    };
  }
  const widerPlaces = base.widerKm > radiusKm ? wider.filter((p) => p.distanceKm <= base.widerKm) : [];
  if (widerPlaces.length) {
    return {
      ...base, tier: "exact-wider",
      nearestKm: widerPlaces[0].distanceKm,
      primary: group(exact, widerPlaces),
      secondary: widerPlaces.length < FEW_EXACT ? group(fallback) : null
    };
  }
  if (fallback) return { ...base, tier: "fallback", primary: group(fallback), secondary: null };
  return { ...base, tier: "none", primary: null, secondary: null };
}
