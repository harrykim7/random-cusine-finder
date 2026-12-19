// Restaurant search.
// Provider order: Geoapify (GEOAPIFY_API_KEY) > Google (GOOGLE_PLACES_KEY) > Nominatim (no key).
// Results are cached in KV (lib/kv.js), keyed by rounded location + radius + cuisine.
import { kvGet, kvSet, kvLock } from "./kv.js";
import { resolve, FEW_EXACT } from "./resolve.js";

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
async function nominatimSearch(lat, lng, cuisine, radiusKm) {
  const key = cacheKey("nominatim", lat, lng, radiusKm, cuisine);
  const hit = await kvGet(key);
  if (hit) return hit;

  await nominatimSlot();

  const dLat = radiusKm / 111, dLng = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  const params = new URLSearchParams({
    format: "jsonv2", limit: "20", bounded: "1", addressdetails: "1",
    viewbox: [lng - dLng, lat + dLat, lng + dLng, lat - dLat].join(","),
    q: `${cuisine} restaurant`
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
const GEO_CATEGORIES = new Set(("afghan african american arab argentinian asian austrian balkan barbecue bavarian beef_bowl belgian bolivian brazilian burger caribbean chicken chili chinese croatian cuban curry czech danish dumpling ethiopian european filipino fish fish_and_chips french friture georgian german greek hawaiian hungarian indian indonesian international irish italian jamaican japanese kebab korean latin_american lebanese malay malaysian mediterranean mexican moroccan nepalese noodle oriental pakistani persian peruvian pita pizza portuguese ramen regional russian sandwich seafood soup spanish steak_house sushi swedish syrian tacos taiwanese tapas tex-mex thai turkish ukrainian uzbek vietnamese western wings").split(" "));
const GEO_ALIASES = {
  "middle eastern": ["arab", "lebanese", "syrian", "persian", "turkish"],
  "west african": ["african"], "eritrean": ["ethiopian", "african"],
  "bbq": ["barbecue"], "steakhouse": ["steak_house"], "bistro": ["french"],
  "tex-mex": ["tex-mex", "mexican"]
};

function geoCategories(cuisine) {
  const key = cuisine.toLowerCase();
  const ids = GEO_ALIASES[key] ?? [key.replace(/\s+/g, "_")];
  const ok = ids.filter((i) => GEO_CATEGORIES.has(i));
  return ok.length ? ok.map((i) => "catering.restaurant." + i).join(",") : null;
}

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

// cuisines: [exact, ...fallbacks] in priority order.
// Searches the exact cuisine; if it has fewer than FEW_EXACT results, also searches
// fallbacks until one has results. The resolver decides what to show.
export async function searchRestaurants({ lat, lng, cuisines, radiusKm = 8 }) {
  const within = {};
  const [exact, ...fallbacks] = cuisines;
  within[exact] = finish(lat, lng, await findRaw(lat, lng, exact, radiusKm), radiusKm);
  if (within[exact].length < FEW_EXACT) {
    for (const c of fallbacks) {
      within[c] = finish(lat, lng, await findRaw(lat, lng, c, radiusKm), radiusKm);
      if (within[c].length) break;
    }
  }
  return resolve({ cuisines, radiusKm, within });
}
