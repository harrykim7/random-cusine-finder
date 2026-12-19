// Pure fallback resolver: decides what the results page shows.
// No I/O here, so it is easy to unit test.

export const FEW_EXACT = 3; // below this many exact matches, also show a fallback group

/**
 * @param {object} o
 * @param {string[]} o.cuisines  [exact, ...fallbacks] in priority order
 * @param {number}   o.radiusKm
 * @param {Record<string, object[]>} o.within  places per cuisine within radiusKm (sorted by distance)
 * @returns {{ tier: "exact"|"fallback"|"none", radiusKm: number,
 *            primary: {cuisine, places}|null, secondary: {cuisine, places}|null }}
 */
export function resolve({ cuisines, radiusKm, within }) {
  const [exact, ...fallbacks] = cuisines;
  const exactPlaces = within[exact] ?? [];
  const fallback = fallbacks.find((c) => within[c]?.length);
  const group = (c) => (c ? { cuisine: c, places: within[c] } : null);

  if (exactPlaces.length) {
    return {
      tier: "exact", radiusKm,
      primary: group(exact),
      secondary: exactPlaces.length < FEW_EXACT ? group(fallback) : null
    };
  }
  if (fallback) return { tier: "fallback", radiusKm, primary: group(fallback), secondary: null };
  return { tier: "none", radiusKm, primary: null, secondary: null };
}
