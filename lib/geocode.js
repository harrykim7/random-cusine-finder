// Place search (autocomplete) and reverse geocoding, done on the server so the browser never
// depends on a third-party geocoder being reachable (the public Photon instance is often down).
// Order: Geoapify (uses GEOAPIFY_API_KEY) -> Photon -> Nominatim (reverse only: its policy forbids autocomplete).
import { kvGet, kvSet, kvLock } from "./kv.js";

const DAY = 24 * 3600;

/** Normalises address parts from any provider into { primary, secondary, full, short, country }. */
export function describePlace(p) {
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const named = p.name && !/^\d+[a-z]?$/i.test(p.name) ? p.name : null; // "26" is a ref, not a name
  const primary = named || street || p.city || p.county || p.state || p.country || "Unnamed place";
  const area = p.suburb || p.district;
  const city = p.city || p.town || p.village;
  const uniq = (parts) => { const seen = new Set(); return parts.filter((x) => x && !seen.has(x) && seen.add(x)); };
  const full = uniq([primary, named && street ? street : null, area, city, city ? null : p.county, p.state, p.country]);
  return {
    primary, secondary: full.slice(1).join(", "), full: full.join(", "), country: p.country ?? null,
    short: uniq([area, city || p.county, p.country]).join(", ")
  };
}

const fromGeoapify = (f) => ({ lat: f.properties.lat, lng: f.properties.lon, ...describePlace(f.properties) });
const fromPhoton = (f) => ({ lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], ...describePlace({ ...f.properties, suburb: f.properties.district }) });

async function getJson(url, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`geocoder ${new URL(url).hostname} returned ${r.status}`);
  return r.json();
}

/** Autocomplete: up to 6 places matching `q`, biased towards `near` ({lat, lng}) when given. */
export async function searchPlaces(q, near) {
  const bias = near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : "";
  const key = `geo:s:${q.toLowerCase()}:${bias}`;
  const hit = await kvGet(key);
  if (hit) return hit;

  let results = null;
  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (apiKey) {
    try {
      const qs = new URLSearchParams({ text: q, limit: "6", lang: "en", apiKey });
      if (near) qs.set("bias", `proximity:${near.lng},${near.lat}`);
      results = (await getJson("https://api.geoapify.com/v1/geocode/autocomplete?" + qs)).features.map(fromGeoapify);
    } catch (e) { console.warn(e.message); }
  }
  if (!results) {
    const qs = new URLSearchParams({ q, limit: "6", lang: "en" });
    if (near) { qs.set("lat", near.lat.toFixed(3)); qs.set("lon", near.lng.toFixed(3)); }
    results = (await getJson("https://photon.komoot.io/api/?" + qs)).features.map(fromPhoton);
  }
  await kvSet(key, results, DAY);
  return results;
}

/** Reverse geocode a point to a place description, or null when nothing is there (open sea...). */
export async function reversePlace(lat, lng) {
  const key = `geo:r:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = await kvGet(key);
  if (hit) return hit.none ? null : hit;

  let place = null;
  const apiKey = process.env.GEOAPIFY_API_KEY;
  if (apiKey) {
    try {
      const qs = new URLSearchParams({ lat, lon: lng, lang: "en", apiKey });
      const f = (await getJson("https://api.geoapify.com/v1/geocode/reverse?" + qs)).features?.[0];
      place = f ? fromGeoapify(f) : null;
    } catch (e) { console.warn(e.message); }
  }
  if (!place) {
    try {
      const f = (await getJson(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=en`)).features?.[0];
      place = f ? fromPhoton(f) : null;
    } catch (e) { console.warn(e.message); }
  }
  if (!place) {
    // Nominatim: 1 request/s and an identifying User-Agent (see lib/search.js).
    for (let i = 0; i < 20 && !(await kvLock("lock:nominatim", 1100)); i++) await new Promise((r) => setTimeout(r, 300));
    const contact = process.env.NOMINATIM_CONTACT || "unset";
    const j = await getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${lat}&lon=${lng}`,
      { headers: { "User-Agent": `random-cuisine/1.0 (contact: ${contact})` } });
    if (j?.address) {
      const a = j.address;
      place = { lat, lng, ...describePlace({ housenumber: a.house_number, street: a.road, suburb: a.suburb || a.neighbourhood,
        city: a.city || a.town || a.village, county: a.county, state: a.state, country: a.country }) };
    }
  }
  await kvSet(key, place ?? { none: true }, DAY);
  return place;
}
