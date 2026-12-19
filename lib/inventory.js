// Local restaurant inventory: one Geoapify request for every restaurant around a
// point (up to 500, nearest first), recording each place's cuisine categories.
// Cached in KV for 24 h, so the home page and the results page share it.
import { kvGet, kvSet } from "./kv.js";
import { geoCategoryIds, nameMatches, KNOWN_CUISINES, countries } from "./cuisines.js";

export const INVENTORY_LIMIT = 500;
const TTL_SECONDS = 24 * 3600;
const PREFIX = "catering.restaurant.";

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Returns { places, saturated, fetchedAt } or null when Geoapify isn't configured.
 * places: [{ id, name, address, lat, lng, cats: ["french", ...], hours }]
 */
export async function getInventory(lat, lng, radiusKm) {
  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (!apiKey) return null;
  const key = `inv:${lat.toFixed(2)},${lng.toFixed(2)}:${radiusKm}`;
  const hit = await kvGet(key);
  if (hit) return hit;

  const params = new URLSearchParams({
    categories: "catering.restaurant",
    filter: `circle:${lng},${lat},${radiusKm * 1000}`,
    bias: `proximity:${lng},${lat}`,
    limit: String(INVENTORY_LIMIT),
    apiKey
  });
  const r = await fetch("https://api.geoapify.com/v2/places?" + params, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Geoapify inventory error ${r.status}`);
  const features = (await r.json()).features ?? [];
  const places = features
    .map((f) => f.properties)
    .filter((p) => p.name)
    .map((p) => ({
      id: p.place_id,
      name: p.name,
      address: p.address_line2 || p.formatted || "",
      lat: p.lat, lng: p.lon,
      cats: (p.categories ?? []).filter((c) => c.startsWith(PREFIX)).map((c) => c.slice(PREFIX.length)),
      hours: p.opening_hours || null
    }));
  const inv = { places, saturated: features.length >= INVENTORY_LIMIT, fetchedAt: Date.now() };
  await kvSet(key, inv, TTL_SECONDS);
  return inv;
}

/** Does an inventory place serve this cuisine? Category match, or a name alias match for untagged places. */
export function placeServes(place, cuisine) {
  const ids = geoCategoryIds(cuisine);
  if (ids.some((id) => place.cats.includes(id))) return true;
  return nameMatches(place.name, cuisine);
}

/** Places from the inventory serving `cuisine`, with distanceKm, within radiusKm, nearest first. */
export function inventoryMatches(inv, cuisine, lat, lng, radiusKm) {
  return inv.places
    .filter((p) => placeServes(p, cuisine))
    .map((p) => ({ ...p, distanceKm: +haversineKm(lat, lng, p.lat, p.lng).toFixed(1) }))
    .filter((p) => p.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

/** Converts an inventory place to the public place shape. */
export function toPlace(p) {
  return {
    name: p.name, address: p.address, rating: null, lat: p.lat, lng: p.lng, distanceKm: p.distanceKm,
    hours: p.hours ?? null,
    url: `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=18/${p.lat}/${p.lng}`
  };
}

/** Summary for the home page: which known cuisines have at least one place nearby. */
export function inventorySummary(inv) {
  const present = KNOWN_CUISINES.filter((c) => inv.places.some((p) => placeServes(p, c)));
  return {
    available: true,
    total: inv.places.length,
    saturated: inv.saturated,
    cuisines: present,
    countryCuisines: countries.length
  };
}
