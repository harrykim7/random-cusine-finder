import { searchRestaurants } from "../lib/search.js";
import { canonicalCuisine } from "../lib/cuisines.js";

export const MAX_CUISINES = 4;
export const RADIUS = { min: 1, max: 25, default: 8 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Validates query params. Returns { lat, lng, cuisines, radiusKm } or { error }. */
export function parseRequest(searchParams) {
  const lat = Number(searchParams.get("lat"));
  const lng = Number(searchParams.get("lng"));
  const blank = (k) => !(searchParams.get(k) ?? "").trim(); // Number("") would be 0
  if (blank("lat") || blank("lng") || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { error: "lat and lng are required numbers" };
  }
  const raw = (searchParams.get("cuisines") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!raw.length) return { error: "cuisines is required" };
  if (raw.length > MAX_CUISINES) return { error: `At most ${MAX_CUISINES} cuisines per request` };
  const cuisines = [];
  for (const name of raw) {
    const c = canonicalCuisine(name);
    if (!c) return { error: `Unknown cuisine: ${name.slice(0, 40)}` };
    if (!cuisines.includes(c)) cuisines.push(c);
  }
  const r = Number(searchParams.get("radiusKm"));
  const radiusKm = searchParams.get("radiusKm") !== null && Number.isFinite(r) ? clamp(r, RADIUS.min, RADIUS.max) : RADIUS.default;
  return { lat: clamp(lat, -90, 90), lng: clamp(lng, -180, 180), cuisines, radiusKm };
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

// Works as a Vercel serverless function and is reused by server.js locally.
export default async function handler(req, res) {
  const parsed = parseRequest(new URL(req.url, "http://localhost").searchParams);
  if (parsed.error) return send(res, 400, { error: parsed.error });
  try {
    send(res, 200, await searchRestaurants(parsed));
  } catch (e) {
    send(res, 502, { error: e.message });
  }
}
