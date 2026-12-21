// Google Places (New) Text Search: the primary restaurant source when GOOGLE_PLACES_KEY is set.
// Google ranks places by what they serve ("Korean restaurant"), not by name, so it finds
// restaurants that OpenStreetMap has no cuisine tag for.
//
// Cost control: only Pro-tier fields are requested (about 5,000 free calls a month), and a
// daily call budget (GOOGLE_DAILY_LIMIT, default 150, about 4,500 a month) is counted in KV.
// When the budget is spent the caller falls back to Geoapify. Google's terms don't allow
// storing its place data, so results are never cached.
import { kvIncr } from "./kv.js";

export const DEFAULT_DAILY_LIMIT = 150;
export const MAX_BIAS_RADIUS_M = 50000;
const FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri";

export const googleEnabled = () => Boolean(process.env.GOOGLE_PLACES_KEY);

export function dailyLimit() {
  const n = Number(process.env.GOOGLE_DAILY_LIMIT);
  return process.env.GOOGLE_DAILY_LIMIT !== undefined && process.env.GOOGLE_DAILY_LIMIT !== "" && Number.isFinite(n) && n >= 0
    ? Math.floor(n) : DEFAULT_DAILY_LIMIT;
}

/** Counts one Google call against today's (UTC) budget. Returns false when the budget is spent. */
export async function takeGoogleBudget(now = new Date()) {
  const limit = dailyLimit();
  if (limit === 0) return false;
  const count = await kvIncr(`google:calls:${now.toISOString().slice(0, 10)}`, 2 * 24 * 3600);
  return count <= limit; // a KV outage returns 0, so it fails open
}

/** Maps a Text Search response to the public place shape. */
export function toGooglePlace(p) {
  return {
    name: p.displayName?.text, address: p.formattedAddress ?? "", rating: null,
    lat: p.location.latitude, lng: p.location.longitude, hours: null,
    url: p.googleMapsUri ?? null, source: "google"
  };
}

/**
 * Restaurants for a cuisine around a point, as Google ranks them (not sorted by distance).
 * `radiusKm` is the area to favour; callers filter by distance themselves.
 */
export async function googleSearch(lat, lng, cuisine, radiusKm) {
  const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_KEY,
      "X-Goog-FieldMask": FIELDS
    },
    body: JSON.stringify({
      textQuery: `${cuisine} restaurant`,
      includedType: "restaurant",
      strictTypeFiltering: true,
      languageCode: "en",
      pageSize: 20,
      locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: Math.min(MAX_BIAS_RADIUS_M, radiusKm * 1000) } }
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!r.ok) throw new Error(`Google Places error ${r.status}`);
  return ((await r.json()).places ?? []).filter((p) => p.displayName?.text && p.location).map(toGooglePlace);
}
