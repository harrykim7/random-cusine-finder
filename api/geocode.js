// GET /api/geocode?q=...[&lat&lng]   -> { results: [{ lat, lng, primary, secondary, full, country }] }
// GET /api/geocode?lat=..&lng=..     -> { place: { primary, full, short, country } | null }
import { searchPlaces, reversePlace } from "../lib/geocode.js";

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

const num = (v) => (v !== null && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export default async function handler(req, res) {
  const sp = new URL(req.url, "http://localhost").searchParams;
  const lat = num(sp.get("lat")), lng = num(sp.get("lng"));
  const q = (sp.get("q") ?? "").trim().slice(0, 120);
  try {
    if (q) {
      if (q.length < 2) return send(res, 400, { error: "q must be at least 2 characters" });
      const near = lat !== null && lng !== null ? { lat: clamp(lat, -90, 90), lng: clamp(lng, -180, 180) } : null;
      return send(res, 200, { results: await searchPlaces(q, near) });
    }
    if (lat === null || lng === null) return send(res, 400, { error: "Give q, or lat and lng" });
    return send(res, 200, { place: await reversePlace(clamp(lat, -90, 90), clamp(lng, -180, 180)) });
  } catch (e) {
    send(res, 502, { error: e.message });
  }
}
