// Restaurant search.
// Provider order: Geoapify (GEOAPIFY_API_KEY) > Google (GOOGLE_PLACES_KEY) > Nominatim (no key).
// Results are cached in KV (lib/kv.js), keyed by rounded location + radius + cuisine.
import { kvGet, kvSet, kvLock } from "./kv.js";
import { resolve, widerRadius, FEW_EXACT } from "./resolve.js";
import { geoCategories, aliasesOf, similarNames } from "./cuisines.js";
import { getInventory, inventoryMatches, toPlace } from "./inventory.js";

const TTL_SECONDS = 6 * 3600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cacheKey = (provider, lat, lng, radiusKm, what) =>
  `places:${provider}:${lat.toFixed(2)},${lng.toFixed(2)}:${radiusKm}:${what.toLowerCase()}`;

/** Nominatim asks for an identifying User-Agent with contact details. */
function nominatimUserAgent() {
  const contact = process.env.NOMINATIM_CONTACT;
  return contact ? `random-cuisine/1.0 (contact: ${contact})` : "random-cuisine/1.0";
}

/** Waits for a Nominatim slot: at most one request per ~1.1 s across all instances. */
async function nominatimSlot() {
  for (let i = 0; i < 20; i++) {
    if (await kvLock("lock:nominatim", 1100)) return;
    await sleep(300);
  }
  throw new Error("Nominatim is busy, try again shortly");
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function googleSearch(lat, lng, cuisine, radiusM) {
  const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_KEY,
      "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.rating,places.googleMapsUri,places.location"
    },
    body: JSON.stringify({
      textQuery: `${cuisine} restaurant`,
      includedType: "restaurant",
      locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: radiusM } },
      maxResultCount: 10
    })
  });
  if (!r.ok) throw new Error(`Google Places error ${r.status}`);
  const data = await r.json();
  return (data.places ?? []).map((p) => ({
    name: p.displayName?.text, address: p.formattedAddress, rating: p.rating,
    lat: p.location.latitude, lng: p.location.longitude, url: p.googleMapsUri
  }));
}

// Free provider: OpenStreetMap Nominatim (no key). Policy: max 1 request/second,
// identify the app via User-Agent, cache results.
async function nominatimSearch(lat, lng, cuisine, radiusKm, query = `${cuisine} restaurant`) {
  const key = cacheKey("nominatim", lat, lng, radiusKm, query);
  const hit = await kvGet(key);
  if (hit) return hit;

  await nominatimSlot();

  const dLat = radiusKm / 111, dLng = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  const params = new URLSearchParams({
    format: "jsonv2", limit: "20", bounded: "1", addressdetails: "1",
    viewbox: [lng - dLng, lat + dLat, lng + dLng, lat - dLat].join(","),
    q: query
  });
  const r = await fetch("https://nominatim.openstreetmap.org/search?" + params, {
    headers: { "User-Agent": nominatimUserAgent() }, signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error(`Nominatim error ${r.status}`);
  const places = (await r.json())
    .filter((x) => x.category === "amenity" && ["restaurant", "fast_food", "cafe"].includes(x.type))
    .map((x) => ({
      name: x.name || x.display_name.split(",")[0],
      address: [x.address?.house_number, x.address?.road, x.address?.city || x.address?.suburb].filter(Boolean).join(" "),
      rating: null, lat: +x.lat, lng: +x.lon,
      url: `https://www.openstreetmap.org/${x.osm_type}/${x.osm_id}`
    }));
  await kvSet(key, places, TTL_SECONDS);
  return places;
}

const finish = (lat, lng, places, radiusKm) => places
  .map((p) => ({ ...p, distanceKm: +haversineKm(lat, lng, p.lat, p.lng).toFixed(1) }))
  .filter((p) => p.distanceKm <= radiusKm)
  .sort((a, b) => a.distanceKm - b.distanceKm)
  .slice(0, 10);

// ---- Geoapify (free key: https://www.geoapify.com, 3,000 credits/day, 1 credit per 20 places) ----
async function geoapifySearch(lat, lng, cuisine, radiusKm) {
  const categories = geoCategories(cuisine);
  if (!categories) return null; // no matching category: caller falls back
  const key = cacheKey("geoapify", lat, lng, radiusKm, categories);
  const hit = await kvGet(key);
  if (hit) return hit;

  const params = new URLSearchParams({
    categories, limit: "20", apiKey: process.env.GEOAPIFY_API_KEY,
    filter: `circle:${lng},${lat},${radiusKm * 1000}`, bias: `proximity:${lng},${lat}`
  });
  const r = await fetch("https://api.geoapify.com/v2/places?" + params, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Geoapify error ${r.status}`);
  const places = ((await r.json()).features ?? [])
    .map((f) => f.properties)
    .filter((p) => p.name)
    .map((p) => ({
      name: p.name, address: p.address_line2 || p.formatted || "", rating: null, lat: p.lat, lng: p.lon,
      hours: p.opening_hours || null,
      url: `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=18/${p.lat}/${p.lon}`
    }));
  await kvSet(key, places, TTL_SECONDS);
  return places;
}

async function findRaw(lat, lng, cuisine, radiusKm) {
  if (process.env.GEOAPIFY_API_KEY) {
    try {
      const places = await geoapifySearch(lat, lng, cuisine, radiusKm);
      if (places) return places;
    } catch (e) { console.warn(e.message, "- falling back to Nominatim"); }
  } else if (process.env.GOOGLE_PLACES_KEY) {
    return googleSearch(lat, lng, cuisine, radiusKm * 1000);
  }
  return nominatimSearch(lat, lng, cuisine, radiusKm);
}

/** Merges place lists, dropping duplicates (within 30 m and a similar name), nearest first. */
export function mergePlaces(...lists) {
  const out = [];
  for (const p of lists.flat()) {
    const dup = out.some((q) => haversineKm(q.lat, q.lng, p.lat, p.lng) < 0.03 && similarNames(q.name, p.name));
    if (!dup) out.push(p);
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Text search for restaurants named after the cuisine's aliases ("plov", "samarkand"...),
 * for places OSM has no cuisine tag for. Nominatim allows 1 request/s, so only the first
 * two aliases are tried, each cached for 6 h. Never throws.
 */
async function nameSearch(lat, lng, cuisine, radiusKm) {
  const found = [];
  for (const alias of aliasesOf(cuisine).slice(0, 2)) {
    try {
      const raw = await nominatimSearch(lat, lng, cuisine, radiusKm, alias);
      found.push(...finish(lat, lng, raw, radiusKm));
    } catch (e) { console.warn("name search:", e.message); break; }
  }
  return found;
}

// cuisines: [exact, ...fallbacks] in priority order. Walks the distance ladder (see resolve.js).
// With Geoapify, every cuisine is filtered from the cached local inventory, plus at most
// one targeted request for the exact cuisine within the wider radius when the inventory
// is full (it holds only the nearest 500 places) or has few exact matches.
// Without Geoapify, cuisines are searched one by one.
export async function searchRestaurants({ lat, lng, cuisines, radiusKm = 8 }) {
  const [exact, ...fallbacks] = cuisines;
  const widerKm = widerRadius(radiusKm);
  const within = {};
  let wider = [];
  let inv = null;
  try { inv = await getInventory(lat, lng, radiusKm); }
  catch (e) { console.warn(e.message, "- falling back to per-cuisine search"); }

  if (inv) {
    for (const c of cuisines) within[c] = inventoryMatches(inv, c, lat, lng, radiusKm).map(toPlace);
    if ((inv.saturated || within[exact].length < FEW_EXACT) && widerKm > radiusKm) {
      try {
        const extra = await geoapifySearch(lat, lng, exact, widerKm); // null if the cuisine has no category
        if (extra) {
          const near = finish(lat, lng, extra, widerKm);
          within[exact] = mergePlaces(within[exact], near.filter((p) => p.distanceKm <= radiusKm));
          wider = near;
        }
      } catch (e) { console.warn(e.message); }
    }
    if (within[exact].length < FEW_EXACT) {
      within[exact] = mergePlaces(within[exact], await nameSearch(lat, lng, exact, radiusKm));
    }
    for (const c of cuisines) within[c] = within[c].slice(0, 10);
  } else {
    within[exact] = finish(lat, lng, await findRaw(lat, lng, exact, radiusKm), radiusKm);
    if (!within[exact].length && widerKm > radiusKm) {
      wider = finish(lat, lng, await findRaw(lat, lng, exact, widerKm), widerKm);
    }
    if (within[exact].length + wider.length < FEW_EXACT) {
      for (const c of fallbacks) {
        within[c] = finish(lat, lng, await findRaw(lat, lng, c, radiusKm), radiusKm);
        if (within[c].length) break;
      }
    }
  }
  return resolve({ cuisines, radiusKm, within, wider });
}
